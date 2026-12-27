// Intelligence v2 (ADR-0019, NX-13, N-01, N-06, N-07, K-02, K-06):
// Typed source health & Retry-After HTTP-date, cross-origin auth stripping, official & BYOK multi-source connectors
// (HN, arXiv, GitHub Releases, Reddit RSS, YouTube Atom, X API v2, ScrapeCreators TikTok/Instagram/LinkedIn),
// extra URL sightings, entity-overlap grouping recall, 7/14/30d Radar, weekly/monthly briefings & Optsolv memory.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { publishStory } from "../src/content/publish.ts";
import type { Sql } from "../src/db/index.ts";
import { generatePeriodBriefing, monthKey, weekKey } from "../src/intelligence/briefing.ts";
import { type ConnectorRuntime, sanitizeTechQuery } from "../src/intelligence/connectors.ts";
import { extractEntities, sharedEntities, titleSimilarity } from "../src/intelligence/entities.ts";
import { groupStory } from "../src/intelligence/events.ts";
import { guardedFetch } from "../src/intelligence/fetch.ts";
import {
  classifySourceError,
  FetchHttpError,
  MissingCredentialError,
  parseRetryAfter,
  SchemaDriftError,
} from "../src/intelligence/health.ts";
import { heuristicProvider, type ModelProvider } from "../src/intelligence/model.ts";
import { collectSource, runIngest } from "../src/intelligence/pipeline.ts";
import {
  applyConfidenceFloor,
  computeTopicDeltas,
  diversifyStories,
  evidenceSignal,
  velocityScore,
} from "../src/intelligence/trends.ts";
import { ANA, as, BRUNO, CARLA, DIEGO, EVA, FABIO, fakeLookup, freshDb, TEST_URL, testApp } from "./helpers.ts";

describe("health, Retry-After HTTP-date and cross-origin auth stripping", () => {
  test("parseRetryAfter handles seconds, ms, RFC 7231 HTTP-date, asctime, RFC 850 and epoch reset", () => {
    const now = Date.UTC(2026, 10, 29, 20, 0, 0);
    assert.equal(parseRetryAfter({ "retry-after": "42" }, now), 42_000);
    assert.equal(parseRetryAfter({ "retry-after-ms": "1500" }, now), 1_500);
    assert.equal(parseRetryAfter({ "retry-after": "Sun, 29 Nov 2026 20:01:30 GMT" }, now), 90_000);
    assert.equal(parseRetryAfter({ "retry-after": "Sun Nov 29 20:00:45 2026" }, now), 45_000);
    assert.equal(parseRetryAfter({ "retry-after": "Sunday, 29-Nov-26 20:02:00 GMT" }, now), 120_000);
    assert.equal(parseRetryAfter({ "x-ratelimit-reset": String(Math.floor(now / 1000) + 75) }, now), 75_000);
    assert.equal(parseRetryAfter({ "x-rate-limit-retry-after-seconds": "18" }, now), 18_000);
    assert.equal(parseRetryAfter({ "retry-after": "99999" }, now, 30_000), 30_000);
    assert.equal(parseRetryAfter({ "retry-after": "Sun, 29 Nov 2026 19:59:00 GMT" }, now), null);
    assert.equal(parseRetryAfter({ "retry-after": "not-a-date" }, now), null);
  });

  test("classifySourceError maps every operational failure accurately", () => {
    assert.equal(classifySourceError(new FetchHttpError("429", 429, 60_000)).state, "rate_limited");
    assert.equal(classifySourceError(new FetchHttpError("401", 401)).state, "auth_failed");
    assert.equal(classifySourceError(new FetchHttpError("402", 402)).state, "payment_required");
    assert.equal(classifySourceError(new FetchHttpError("503", 503)).state, "unreachable");
    assert.equal(classifySourceError(new MissingCredentialError("sem token")).state, "auth_failed");
    assert.equal(classifySourceError(new SchemaDriftError("mudou")).state, "schema_drift");
    const timeoutErr = new Error("The operation was aborted due to timeout");
    timeoutErr.name = "TimeoutError";
    assert.equal(classifySourceError(timeoutErr).state, "timeout");
  });

  test("guardedFetch strips Authorization and x-api-key on cross-origin redirects and parses 429 HTTP-date", async () => {
    let seenHeaders: Record<string, string | string[] | undefined> = {};
    const target = createServer((req, res) => {
      seenHeaders = req.headers;
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
    });
    await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
    const targetAddr = target.address();
    const targetPort = typeof targetAddr === "object" && targetAddr ? targetAddr.port : 0;

    const origin = createServer((req, res) => {
      if (req.url === "/bounce") {
        res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/dest` });
        return res.end();
      }
      if (req.url === "/rate-limited") {
        const retryAt = new Date(Date.now() + 90_000).toUTCString();
        res.writeHead(429, { "retry-after": retryAt });
        return res.end("too many requests");
      }
      res.writeHead(200);
      res.end("ok");
    });
    await new Promise<void>((r) => origin.listen(0, "127.0.0.1", r));
    const originAddr = origin.address();
    const originPort = typeof originAddr === "object" && originAddr ? originAddr.port : 0;

    try {
      const ok = await guardedFetch(`http://127.0.0.1:${originPort}/bounce`, {
        privateHosts: ["127.0.0.1"],
        accept: "json",
        headers: { authorization: "Bearer segredo-123", "x-api-key": "chave-456", "x-custom": "mantido" },
      });
      assert.equal(ok.notModified, false);
      assert.equal(seenHeaders.authorization, undefined, "Authorization stripped across origins");
      assert.equal(seenHeaders["x-api-key"], undefined, "x-api-key stripped across origins");
      assert.equal(seenHeaders["x-custom"], "mantido");

      await assert.rejects(
        () => guardedFetch(`http://127.0.0.1:${originPort}/rate-limited`, { privateHosts: ["127.0.0.1"] }),
        (err: unknown) =>
          err instanceof FetchHttpError &&
          err.status === 429 &&
          err.healthState === "rate_limited" &&
          err.retryAfterMs !== null &&
          err.retryAfterMs > 30_000,
      );
    } finally {
      await new Promise<void>((r) => origin.close(() => r()));
      await new Promise<void>((r) => target.close(() => r()));
    }
  });
});

describe("entities, confidence floor, MMR diversity and topic deltas", () => {
  test("extractEntities and sanitizeTechQuery keep C++, C#, .NET, Node.js, GPT-4o and drop generic domain noise", () => {
    assert.equal(sanitizeTechQuery('"C++", .NET, C# and Node.js?'), "C++ .NET C# and Node.js");
    const a = extractEntities("Atlas AI lança AgentCore 2.5 com SDK para C++ e .NET");
    const b = extractEntities("Teste prático do AgentCore 2.5 da Atlas em produção com .NET");
    const shared = sharedEntities(a, b);
    assert.ok(shared.includes("atlas"), `expected atlas in ${shared.join(",")}`);
    assert.ok(shared.includes("agentcore"), `expected agentcore in ${shared.join(",")}`);
    assert.ok(shared.includes("2.5"), `expected 2.5 in ${shared.join(",")}`);
    assert.ok(!a.has("ia") && !a.has("ai"), "generic domain words excluded");
  });

  test("confidence floor rejects noise with honest empty state naming the nearest weak signal", () => {
    const now = Date.now();
    const noise = [1, 2, 3].map((i) => ({
      id: `n-${i}`,
      headline: `Post fraco de fonte única ${i}`,
      sourceId: `s-${i}`,
      editorialScore: 52 + i,
      sortAt: new Date(now - i * 3_600_000).toISOString(),
      distinctSources: 1,
      internalActivity: 0,
      inWindow: true,
      velocity: velocityScore(
        {
          editorialScore: 52 + i,
          distinctSources: 1,
          internalActivity: 0,
          sortAt: new Date(now - i * 3_600_000).toISOString(),
        },
        now,
      ),
    }));
    const empty = applyConfidenceFloor(noise);
    assert.equal(empty.outcome, "nothing_solid");
    assert.equal(empty.solid.length, 0);
    assert.equal(empty.weakSignal, "Post fraco de fonte única 1");

    // Corroborated story with modest score clears the floor.
    const third = noise[2];
    assert.ok(third);
    const corroborated = { ...third, id: "corr", distinctSources: 2 };
    const ok = applyConfidenceFloor([...noise, corroborated]);
    assert.equal(ok.outcome, "ok");
    assert.deepEqual(
      ok.solid.map((s) => s.id),
      ["corr"],
    );
  });

  test("MMR diversity enforces storyCap, source cap and strict window partitioning", () => {
    const now = Date.now();
    const iso = (h: number) => new Date(now - h * 3_600_000).toISOString();
    const items = [
      {
        id: "1",
        headline: "Atlas lança AgentCore 2.5 com filas seguras",
        sourceId: "a",
        editorialScore: 95,
        sortAt: iso(2),
        distinctSources: 3,
        internalActivity: 2,
        inWindow: true,
        velocity: 120,
      },
      {
        id: "2",
        headline: "Atlas lança AgentCore 2.5 com filas seguras hoje",
        sourceId: "b",
        editorialScore: 93,
        sortAt: iso(3),
        distinctSources: 2,
        internalActivity: 0,
        inWindow: true,
        velocity: 115,
      },
      {
        id: "3",
        headline: "Atlas lança AgentCore 2.5 com filas seguras para times",
        sourceId: "c",
        editorialScore: 91,
        sortAt: iso(4),
        distinctSources: 2,
        internalActivity: 0,
        inWindow: true,
        velocity: 112,
      },
      {
        id: "4",
        headline: "Lumen publica pesos abertos de modelo 8B em português",
        sourceId: "d",
        editorialScore: 86,
        sortAt: iso(5),
        distinctSources: 2,
        internalActivity: 1,
        inWindow: true,
        velocity: 90,
      },
      {
        id: "old",
        headline: "Notícia muito antiga fora da janela",
        sourceId: "e",
        editorialScore: 99,
        sortAt: iso(1000),
        distinctSources: 5,
        internalActivity: 5,
        inWindow: false,
        velocity: 500,
      },
    ];
    const first = items[0];
    const second = items[1];
    assert.ok(first && second);
    assert.ok(titleSimilarity(first.headline, second.headline) >= 0.35);
    const out = diversifyStories(items, { limit: 4, storyCap: 2, maxPerSource: 2 });
    // In-window stories come strictly before out-of-window; item 4 overtakes near-duplicates;
    // item 3 ("para times") adds a new token over exact duplicate 2 ("hoje" is a stopword); storyCap=2 drops the 3rd copy.
    assert.deepEqual(
      out.map((x) => x.id),
      ["1", "4", "3", "old"],
    );
  });

  test("evidenceSignal and computeTopicDeltas produce clear objective signals", () => {
    assert.deepEqual(evidenceSignal(3, 75), { sourcesCount: 3, confidence: "corroborated" });
    assert.deepEqual(evidenceSignal(1, 78), { sourcesCount: 1, confidence: "single_source" });
    assert.deepEqual(evidenceSignal(1, 60), { sourcesCount: 1, confidence: "thin_evidence" });

    const deltas = computeTopicDeltas(
      new Map([
        ["agentes", 6],
        ["dados-rag", 2],
        ["seguranca", 3],
      ]),
      new Map([
        ["agentes", 3],
        ["dados-rag", 4],
      ]),
      new Map([
        ["agentes", "Agentes"],
        ["dados-rag", "RAG"],
        ["seguranca", "Segurança"],
      ]),
    );
    assert.deepEqual(
      deltas.map((d) => [d.topic, d.direction, d.changePct]),
      [
        ["agentes", "up", 100],
        ["seguranca", "new", 100],
        ["dados-rag", "down", -50],
      ],
    );
  });
});

describe("multi-source connectors, sightings, entity recall, Radar 30d and period briefings", () => {
  let sql: Sql;
  let app: FastifyInstance;
  let server: Server;
  let base = "";
  let xHits = 0;
  let scHits = 0;
  let scReturn402 = false;
  let hnReturn429 = false;
  let scBrokenPayload = false;

  before(async () => {
    sql = await freshDb();
    app = await testApp(sql);
    const nowIso = new Date().toISOString();
    const recentIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const tenDaysAgoIso = new Date(Date.now() - 10 * 86_400_000).toISOString();

    server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (url.pathname === "/api/v1/search") {
        if (hnReturn429) {
          res.writeHead(429, { "retry-after": "120" });
          return res.end("rate limit");
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            hits: [
              {
                objectID: "9001",
                title: "AgentCore 2.5 open source AI agents with C++ runtime",
                url: "https://atlas.example.com/agentcore-25",
                points: 240,
                num_comments: 85,
                author: "eng_hn",
                created_at: recentIso,
              },
              {
                objectID: "9002",
                title: "Low points AI post filtered client-side",
                url: "https://low.example.com/post",
                points: 5,
                num_comments: 1,
                author: "nobody",
                created_at: recentIso,
              },
            ],
          }),
        );
      }

      if (url.pathname === "/api/query") {
        const searchQuery = url.searchParams.get("search_query") ?? "";
        assert.match(
          searchQuery,
          /submittedDate:\[\d{12} TO \d{12}\]/,
          "arXiv applies submittedDate before max_results",
        );
        res.writeHead(200, { "content-type": "application/atom+xml" });
        return res.end(`<?xml version="1.0" encoding="utf-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>http://arxiv.org/abs/2611.12345v1</id>
              <title>Evaluating LLM Agents on Long-Horizon Coding Tasks</title>
              <link rel="alternate" href="https://arxiv.org/abs/2611.12345"/>
              <published>${tenDaysAgoIso}</published>
              <summary>A new benchmark for LLM agents evaluating multi-step coding reliability.</summary>
            </entry>
          </feed>`);
      }

      if (url.pathname === "/repos/atlas-org/agentcore/releases") {
        res.writeHead(200, { "content-type": "application/json", etag: '"rel-v1"' });
        return res.end(
          JSON.stringify([
            {
              id: 77,
              tag_name: "v2.5.0",
              name: "AgentCore v2.5.0",
              html_url: "https://github.com/atlas-org/agentcore/releases/tag/v2.5.0",
              body: "Adds deterministic AI agent approval checkpoints and C++ bindings.",
              published_at: recentIso,
              draft: false,
            },
            {
              id: 78,
              tag_name: "v2.6.0-draft",
              name: "Draft release ignored",
              html_url: "https://github.com/atlas-org/agentcore/releases/tag/v2.6.0-draft",
              body: "Internal draft",
              published_at: nowIso,
              draft: true,
            },
          ]),
        );
      }

      if (url.pathname.startsWith("/r/LocalLLaMA/")) {
        res.writeHead(200, { "content-type": "application/atom+xml" });
        return res.end(`<?xml version="1.0" encoding="utf-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>t3_abc123</id>
              <title>Benchmark real de LLM local 8B rodando em GPU de 16GB</title>
              <link rel="alternate" href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/benchmark/"/>
              <published>${recentIso}</published>
              <summary>Comparação prática de throughput de modelos LLM locais em produção.</summary>
            </entry>
          </feed>`);
      }

      if (url.pathname === "/feeds/videos.xml") {
        res.writeHead(200, { "content-type": "application/atom+xml" });
        return res.end(`<?xml version="1.0" encoding="utf-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
            <entry>
              <id>yt:video:xyz987</id>
              <title>Arquitetura de agentes de IA em produção com MCP</title>
              <link rel="alternate" href="https://www.youtube.com/watch?v=xyz987"/>
              <published>${recentIso}</published>
              <media:group>
                <media:description>Resumo técnico sobre agentes de IA, MCP e segurança de ferramentas.</media:description>
              </media:group>
            </entry>
          </feed>`);
      }

      if (url.pathname === "/2/tweets/search/recent") {
        xHits++;
        if (req.headers.authorization !== "Bearer test-x-token") {
          res.writeHead(401);
          return res.end("unauthorized");
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            data: [
              {
                id: "1899001",
                author_id: "u1",
                text: "Lançamos suporte a MCP e agentes de IA com aprovação humana no AgentCore 2.5.",
                created_at: recentIso,
              },
            ],
            includes: { users: [{ id: "u1", username: "atlas_eng", name: "Atlas Engineering" }] },
          }),
        );
      }

      if (
        (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/v2/")) &&
        (url.pathname.endsWith("/search") ||
          url.pathname.endsWith("/search/keyword") ||
          url.pathname.endsWith("/search/posts"))
      ) {
        scHits++;
        if (req.headers["x-api-key"] !== "test-sc-key") {
          res.writeHead(401);
          return res.end("unauthorized");
        }
        if (scReturn402) {
          res.writeHead(402);
          return res.end("credits exhausted");
        }
        if (scBrokenPayload) {
          res.writeHead(200, { "content-type": "application/json" });
          return res.end('{"unexpected":true}');
        }
        res.writeHead(200, { "content-type": "application/json" });
        if (url.pathname.includes("/tiktok/")) {
          return res.end(
            JSON.stringify({
              search_item_list: [
                {
                  aweme_info: {
                    aweme_id: "tk-55",
                    desc: "Demonstração rápida de agentes de IA rodando RAG em tempo real",
                    create_time: Math.floor(Date.now() / 1000) - 3600,
                    author: { unique_id: "dev_ai" },
                  },
                },
              ],
            }),
          );
        }
        if (url.pathname.includes("/instagram/")) {
          return res.end(
            JSON.stringify({
              reels: [
                {
                  id: "ig-77",
                  caption: "Como times usam LLM e benchmarks para avaliar modelos de IA",
                  permalink: "https://www.instagram.com/reel/ig-77/",
                  taken_at: Math.floor(Date.now() / 1000) - 3600,
                  username: "ia_pratica",
                },
              ],
            }),
          );
        }
        return res.end(
          JSON.stringify({
            posts: [
              {
                urn: "li-99",
                text: "Arquitetura corporativa de agentes de IA com governança e auditoria",
                url: "https://www.linkedin.com/feed/update/urn:li:activity:99",
                created_at: recentIso,
                author_name: "Liderança Tech",
              },
            ],
          }),
        );
      }

      res.writeHead(404);
      res.end("not found");
    });

    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  });

  after(async () => {
    await app.close();
    await new Promise<void>((r) => server.close(() => r()));
    await sql.end();
  });

  const runtime = (creds: ConnectorRuntime["credentials"] = {}): ConnectorRuntime => ({
    bases: {
      hnBaseUrl: base,
      arxivBaseUrl: base,
      githubBaseUrl: base,
      githubTrendingBaseUrl: base,
      redditBaseUrl: base,
      youtubeBaseUrl: base,
      xBaseUrl: base,
      scrapecreatorsBaseUrl: base,
    },
    credentials: creds,
  });

  const fetchLocal = (url: string, validators: Parameters<typeof guardedFetch>[1]) =>
    guardedFetch(url, { privateHosts: ["127.0.0.1"], ...validators });

  test("all official & BYOK connectors collect safely, respect missing keys, 402 and 429 cooldowns", async () => {
    const sourcesToCreate = [
      {
        id: "hn-ai",
        name: "HN IA",
        kind: "hackernews",
        feedUrl: `${base}/api/v1/search`,
        tier: "T2",
        config: { query: "AI agents C++", minPoints: 20, windowDays: 30 },
      },
      {
        id: "arxiv-ai",
        name: "arXiv cs.AI",
        kind: "arxiv",
        feedUrl: `${base}/api/query`,
        tier: "T1",
        config: { category: "cs.AI", query: "LLM agents", windowDays: 30 },
      },
      {
        id: "gh-agentcore",
        name: "GitHub AgentCore",
        kind: "github_releases",
        feedUrl: `${base}/repos/atlas-org/agentcore/releases`,
        tier: "T1",
        config: { repo: "atlas-org/agentcore", windowDays: 30 },
      },
      {
        id: "reddit-llm",
        name: "Reddit LocalLLaMA",
        kind: "reddit",
        feedUrl: `${base}/r/LocalLLaMA/top.rss?t=month`,
        tier: "T2",
        config: { subreddit: "LocalLLaMA", windowDays: 30 },
      },
      {
        id: "yt-ai",
        name: "YouTube IA",
        kind: "youtube",
        feedUrl: `${base}/feeds/videos.xml?channel_id=UC123456`,
        tier: "T1_5",
        config: { channelId: "UC123456", windowDays: 30 },
      },
      {
        id: "x-ai",
        name: "X API IA",
        kind: "x_api",
        feedUrl: `${base}/2/tweets/search/recent`,
        tier: "T2",
        config: { query: "AgentCore", windowDays: 7 },
      },
      {
        id: "sc-tiktok",
        name: "TikTok IA",
        kind: "scrapecreators",
        feedUrl: `${base}/v1/tiktok/search`,
        tier: "T2",
        config: { platform: "tiktok", query: "AI agents", windowDays: 30 },
      },
      {
        id: "sc-ig",
        name: "Instagram IA",
        kind: "scrapecreators",
        feedUrl: `${base}/v1/instagram/search`,
        tier: "T2",
        config: { platform: "instagram", query: "LLM", windowDays: 30 },
      },
      {
        id: "sc-li",
        name: "LinkedIn IA",
        kind: "scrapecreators",
        feedUrl: `${base}/v1/linkedin/search`,
        tier: "T1_5",
        config: { platform: "linkedin", query: "agentes IA", windowDays: 30 },
      },
    ] as const;

    for (const s of sourcesToCreate) {
      await sql`INSERT INTO content.sources (id, name, kind, feed_url, tier, config)
                VALUES (${s.id}, ${s.name}, ${s.kind}, ${s.feedUrl}, ${s.tier}, ${sql.json(s.config as never)})`;
    }

    // 1) Without BYOK keys: X API and ScrapeCreators fail cleanly with auth_failed and ZERO HTTP calls!
    xHits = 0;
    scHits = 0;
    const withoutKeys = await runIngest(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({}),
      },
      { force: true, limit: 0 },
    );
    assert.equal(xHits, 0, "X API never called without X_BEARER_TOKEN");
    assert.equal(scHits, 0, "ScrapeCreators never called without SCRAPECREATORS_API_KEY");
    assert.equal(withoutKeys.collected.find((c) => c.sourceId === "x-ai")?.healthState, "auth_failed");
    assert.equal(withoutKeys.collected.find((c) => c.sourceId === "sc-tiktok")?.healthState, "auth_failed");
    // Keyless official connectors succeeded (including 10-day-old arXiv paper within its 30d window!).
    assert.equal(withoutKeys.collected.find((c) => c.sourceId === "hn-ai")?.added, 1, "low-points HN post filtered");
    assert.equal(
      withoutKeys.collected.find((c) => c.sourceId === "arxiv-ai")?.added,
      1,
      "10-day arXiv paper kept in 30d window",
    );
    assert.equal(
      withoutKeys.collected.find((c) => c.sourceId === "gh-agentcore")?.added,
      1,
      "draft GitHub release ignored",
    );
    assert.equal(withoutKeys.collected.find((c) => c.sourceId === "reddit-llm")?.added, 1);
    assert.equal(withoutKeys.collected.find((c) => c.sourceId === "yt-ai")?.added, 1);

    // 2) ScrapeCreators HTTP 402 → payment_required, broken JSON → schema_drift.
    scReturn402 = true;
    const payReport = await collectSource(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({ scrapecreatorsApiKey: "test-sc-key" }),
      },
      {
        id: "sc-tiktok",
        name: "TikTok IA",
        kind: "scrapecreators",
        feedUrl: `${base}/v1/tiktok/search`,
        linkPrefix: null,
        tier: "T2",
        etag: null,
        lastModified: null,
        config: { platform: "tiktok", query: "AI agents", windowDays: 30 },
      },
    );
    assert.equal(payReport.healthState, "payment_required");
    scReturn402 = false;

    scBrokenPayload = true;
    const driftReport = await collectSource(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({ scrapecreatorsApiKey: "test-sc-key" }),
      },
      {
        id: "sc-ig",
        name: "Instagram IA",
        kind: "scrapecreators",
        feedUrl: `${base}/v1/instagram/search`,
        linkPrefix: null,
        tier: "T2",
        etag: null,
        lastModified: null,
        config: { platform: "instagram", query: "LLM", windowDays: 30 },
      },
    );
    assert.equal(driftReport.healthState, "schema_drift");
    scBrokenPayload = false;

    // 3) With valid BYOK keys: X API v2 and ScrapeCreators (TikTok/Instagram/LinkedIn) all collect cleanly!
    const withKeys = await runIngest(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({ xBearerToken: "test-x-token", scrapecreatorsApiKey: "test-sc-key" }),
      },
      { force: true, limit: 0 },
    );
    assert.equal(withKeys.collected.find((c) => c.sourceId === "x-ai")?.added, 1);
    assert.equal(withKeys.collected.find((c) => c.sourceId === "sc-tiktok")?.added, 1);
    assert.equal(withKeys.collected.find((c) => c.sourceId === "sc-ig")?.added, 1);
    assert.equal(withKeys.collected.find((c) => c.sourceId === "sc-li")?.added, 1);

    // 4) 429 cooldown: records retry_after_at and skips the source on subsequent non-forced runs.
    hnReturn429 = true;
    const rl = await collectSource(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({}),
      },
      {
        id: "hn-ai",
        name: "HN IA",
        kind: "hackernews",
        feedUrl: `${base}/api/v1/search`,
        linkPrefix: null,
        tier: "T2",
        etag: null,
        lastModified: null,
        config: { query: "AI agents C++", minPoints: 20, windowDays: 30 },
      },
    );
    assert.equal(rl.healthState, "rate_limited");
    hnReturn429 = false;
    const [hnRow] = await sql<{ healthState: string; retryAfterAt: string | null }[]>`
      SELECT health_state, retry_after_at FROM content.sources WHERE id = 'hn-ai'`;
    assert.equal(hnRow?.healthState, "rate_limited");
    assert.ok(hnRow?.retryAfterAt !== null);

    // Backdate last_attempt_at so only retry_after_at blocks collection.
    await sql`UPDATE content.sources SET last_attempt_at = now() - interval '2 hours' WHERE id = 'hn-ai'`;
    const skippedCooldown = await runIngest(
      {
        sql,
        fetchFeed: fetchLocal,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
        connectors: runtime({}),
      },
      { force: false, limit: 0 },
    );
    assert.equal(
      skippedCooldown.collected.find((c) => c.sourceId === "hn-ai"),
      undefined,
      "skipped during 429 cooldown",
    );
  });

  test("second source seeing same URL records sighting, entity recall groups rephrased coverage, and Radar/Briefings/Memory work with ACL", async () => {
    const now = new Date();
    const recentIso = new Date(now.getTime() - 2 * 3_600_000).toISOString();

    await sql`INSERT INTO content.sources (id, name, kind, feed_url, tier, active)
              VALUES ('src-oficial', 'Atlas Oficial', 'rss', 'https://atlas.example.com/rss', 'T1', false),
                     ('src-mirror', 'Agregador Tech', 'rss', 'https://mirror.example.com/rss', 'T2', false),
                     ('src-analise', 'Análise Engenharia', 'rss', 'https://analise.example.com/rss', 'T1_5', false)
              ON CONFLICT (id) DO NOTHING`;

    // Publish first story from official source.
    await sql`INSERT INTO content.raw_items (source_id, guid, canonical_url, original_url, title, excerpt, published_at, content_hash, status)
              VALUES ('src-oficial', 'g-1', 'https://atlas.example.com/agentcore-25', 'https://atlas.example.com/agentcore-25',
                      'Atlas libera AgentCore 2.5 com runtime aberto', 'Detalhes do AgentCore 2.5', ${recentIso}, 'h1', 'selected')
              ON CONFLICT (canonical_url) DO NOTHING`;
    const p1 = await publishStory(sql, {
      sourceId: "src-oficial",
      canonicalUrl: "https://atlas.example.com/agentcore-25",
      originalUrl: "https://atlas.example.com/agentcore-25",
      sourceName: "Atlas Oficial",
      originalPublishedAt: recentIso,
      firstSeenAt: recentIso,
      headline: "Atlas libera AgentCore 2.5 em código aberto",
      summary: "A Atlas publicou o AgentCore 2.5 com suporte a C++ e aprovação humana para agentes corporativos.",
      selectionReason: "Lançamento oficial relevante.",
      language: "pt-BR",
      topics: ["agentes"],
      editorialScore: 88,
      evidenceUrls: ["https://atlas.example.com/agentcore-25"],
      publicationState: "published",
      reviewReason: null,
      provenance: { provider: "teste", upstreamId: "p1", modelVersion: "sim@1", policyVersion: "v1" },
    });
    assert.ok(p1.id);

    // Second source collects the exact same canonical URL → records sighting, zero extra LLM calls!
    const mirrorReport = await collectSource(
      {
        sql,
        fetchFeed: async () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Mirror</title>
          <item><guid>m-1</guid><title>Espelho AgentCore</title><link>https://atlas.example.com/agentcore-25?utm_source=mirror</link>
          <pubDate>${now.toUTCString()}</pubDate><description>Cobertura espelhada.</description></item></channel></rss>`,
        model: { provider: heuristicProvider, dailyLimit: 500 },
        language: "pt-BR",
      },
      {
        id: "src-mirror",
        name: "Agregador Tech",
        kind: "rss",
        feedUrl: "https://mirror.example.com/rss",
        linkPrefix: null,
        tier: "T2",
        etag: null,
        lastModified: null,
        config: {},
      },
    );
    assert.equal(mirrorReport.duplicates, 1);
    assert.equal(mirrorReport.sightings, 1);

    // Rephrased follow-up from a third source sharing entities ("Atlas", "AgentCore 2.5") without overlapping common words.
    const p2 = await publishStory(sql, {
      sourceId: "src-analise",
      canonicalUrl: "https://analise.example.com/review-agentcore",
      originalUrl: "https://analise.example.com/review-agentcore",
      sourceName: "Análise Engenharia",
      originalPublishedAt: new Date(now.getTime() - 3_600_000).toISOString(),
      firstSeenAt: now.toISOString(),
      headline: "Benchmark prático do AgentCore 2.5 da Atlas em produção",
      summary: "Engenheiros testaram o AgentCore 2.5 da Atlas sob carga com resultados de latência.",
      selectionReason: "Avaliação técnica independente.",
      language: "pt-BR",
      topics: ["agentes"],
      editorialScore: 81,
      evidenceUrls: ["https://analise.example.com/review-agentcore"],
      publicationState: "published",
      reviewReason: null,
      provenance: { provider: "teste", upstreamId: "p2", modelVersion: "sim@1", policyVersion: "v1" },
    });
    assert.ok(p2.id);

    const groupModel: ModelProvider = {
      name: "group-entity-test@1",
      complete: async () => ({ decisions: [{ id: "C1", relation: "SAME_STORY", confidence: 0.92 }] }),
    };
    const eventId = await groupStory({ sql, provider: groupModel, dailyLimit: 500 }, p2.id);
    assert.ok(eventId, "rephrased story grouped via FTS/entity recall");

    // Add an under_review story that must NEVER leak into Radar or relatedInternal for members/visitors!
    await publishStory(sql, {
      sourceId: "src-analise",
      canonicalUrl: "https://analise.example.com/restrita-agentcore",
      originalUrl: "https://analise.example.com/restrita-agentcore",
      sourceName: "Análise Engenharia",
      originalPublishedAt: recentIso,
      firstSeenAt: recentIso,
      headline: "Rumor restrito sobre AgentCore 2.5 em revisão",
      summary: "Texto restrito apenas para curadores.",
      selectionReason: null,
      language: "pt-BR",
      topics: ["agentes"],
      editorialScore: 95,
      evidenceUrls: ["https://analise.example.com/restrita-agentcore"],
      publicationState: "under_review",
      reviewReason: "divergência",
      provenance: { provider: "teste", upstreamId: "p-secret", modelVersion: "sim@1", policyVersion: "v1" },
    });

    // Seed internal Optsolv memory (meetup + insight about AgentCore / agentes).
    const ana = await as(app, ANA);
    const carla = await as(app, CARLA);
    const diego = await as(app, DIEGO);
    const eva = await as(app, EVA);
    const fabio = await as(app, FABIO);

    await carla.post("/api/v1/meetups", {
      title: "Arquitetura de agentes com AgentCore na Optsolv",
      description: "Discussão interna sobre governança e checkpoints de aprovação humana em agentes.",
      scheduledStart: new Date(now.getTime() + 5 * 86_400_000).toISOString(),
      responsibleId: BRUNO,
    });
    await ana.post("/api/v1/insights", {
      title: "Padrão de aprovação humana em agentes corporativos",
      hypothesis: "Separar planejamento e execução no AgentCore reduz risco operacional em produção.",
      references: [{ type: "story", id: p1.id, relation: "inspired_by" }],
    });

    // Check StoryDetail: sightings + corroborated evidence + "Já discutido na Optsolv" (relatedInternal).
    const detail = (await ana.get(`/api/v1/stories/${p1.id}`)).json();
    assert.equal(detail.evidence.confidence, "corroborated");
    assert.ok(detail.evidence.sourcesCount >= 2);
    assert.equal(detail.sightings.length, 1);
    assert.equal(detail.sightings[0].sourceName, "Agregador Tech");
    assert.ok(
      detail.relatedInternal.some((r: { type: string }) => r.type === "insight" || r.type === "meetup"),
      "internal Optsolv memory surfaced on story detail",
    );
    assert.ok(
      !detail.relatedInternal.some((r: { title: string }) => r.title.includes("Rumor restrito")),
      "under_review story never leaks into relatedInternal for member",
    );

    // Check GET /api/v1/radar (30d): ACL-safe, corroborated, includes topicDeltas, activeSources and Optsolv memory!
    const radarMember = (await ana.get("/api/v1/radar?days=30")).json();
    assert.equal(radarMember.outcome, "ok");
    assert.equal(radarMember.windowDays, 30);
    assert.ok(radarMember.items.length >= 1);
    assert.ok(!radarMember.items.some((i: { headline: string }) => i.headline.includes("Rumor restrito")));
    assert.ok(radarMember.topicDeltas.some((d: { topic: string }) => d.topic === "agentes"));
    assert.ok(radarMember.relatedInternal.length >= 1);
    assert.ok(radarMember.activeSources.length >= 1);
    assert.ok(
      radarMember.sourceKinds.some((sk: { kind: string; count: number }) => sk.kind === "rss" && sk.count >= 1),
    );

    // Filter Radar by channel kind and minSources=2 (corroboration filter).
    const radarCorroborated = (await ana.get("/api/v1/radar?days=30&minSources=2")).json();
    assert.equal(radarCorroborated.outcome, "ok");
    assert.ok(radarCorroborated.items.every((i: { distinctSources: number }) => i.distinctSources >= 2));

    const radarByKindEmpty = (await ana.get("/api/v1/radar?days=30&kind=arxiv")).json();
    assert.equal(radarByKindEmpty.outcome, "nothing_solid");
    assert.equal(radarByKindEmpty.items.length, 0);
    // Channel breakdown stays populated for the whole window so users can switch channels.
    assert.ok(radarByKindEmpty.sourceKinds.length >= 1);

    // Visitor can also read radar (read-only) without seeing under_review.
    const radarVisitor = (await fabio.get("/api/v1/radar?days=7")).json();
    assert.equal(radarVisitor.outcome, "ok");
    assert.ok(!radarVisitor.items.some((i: { headline: string }) => i.headline.includes("Rumor restrito")));

    // Generate weekly and monthly (30d) briefings and verify grounded synthesis + API routes.
    const wk = weekKey(now);
    const mo = monthKey(now);
    const wkRes = await generatePeriodBriefing({ sql, provider: heuristicProvider, dailyLimit: 500 }, "weekly", wk, {
      force: true,
      now,
    });
    const moRes = await generatePeriodBriefing({ sql, provider: heuristicProvider, dailyLimit: 500 }, "monthly", mo, {
      force: true,
      now,
    });
    assert.equal(wkRes?.outcome, "ok");
    assert.equal(moRes?.outcome, "ok");

    const moBrief = (await ana.get("/api/v1/briefings/latest?kind=monthly")).json();
    assert.equal(moBrief.kind, "monthly");
    assert.equal(moBrief.date, mo);
    assert.equal(moBrief.meta.confidenceFloor, "ok");
    assert.ok(moBrief.overview && moBrief.meta.executiveSummary);
    assert.ok(moBrief.meta.technicalHighlights.length >= 1);

    const wkList = (await ana.get("/api/v1/briefings?kind=weekly")).json();
    assert.equal(wkList.length, 1);
    assert.equal(wkList[0].kind, "weekly");

    // Admin source registration for new typed connectors (RBAC + auto-derived URL + SSRF check).
    assert.equal(
      (
        await diego.post("/api/v1/admin/sources", {
          name: "HN Novo",
          kind: "hackernews",
          tier: "T2",
          config: { query: "MCP" },
        })
      ).statusCode,
      403,
    );
    const createdHn = await eva.post("/api/v1/admin/sources", {
      name: "Hacker News MCP",
      kind: "hackernews",
      tier: "T2",
      config: { query: "MCP", minPoints: 30, windowDays: 30 },
    });
    assert.equal(createdHn.statusCode, 201);
    assert.equal(createdHn.json().kind, "hackernews");
    assert.equal(createdHn.json().healthState, "idle");
    assert.equal(createdHn.json().config.minPoints, 30);

    const createdSc = await eva.post("/api/v1/admin/sources", {
      name: "TikTok IA BYOK",
      kind: "scrapecreators",
      tier: "T2",
      config: { platform: "tiktok", query: "AI agents", windowDays: 30 },
    });
    assert.equal(createdSc.statusCode, 201);
    assert.equal(createdSc.json().config.platform, "tiktok");

    // Missing required connector config field returns 422.
    assert.equal(
      (await eva.post("/api/v1/admin/sources", { name: "GitHub Sem Repo", kind: "github_releases", tier: "T1" }))
        .statusCode,
      422,
    );

    // Connector readiness endpoint: members get 403; curators/admins get boolean readiness without ever exposing secrets.
    assert.equal((await ana.get("/api/v1/admin/connectors")).statusCode, 403);
    const readinessRes = await diego.get("/api/v1/admin/connectors");
    assert.equal(readinessRes.statusCode, 200);
    const readiness = readinessRes.json() as { kind: string; configured: boolean; requiresKey: boolean }[];
    assert.equal(readiness.length, 10);
    assert.equal(readiness.find((c) => c.kind === "github_trending")?.configured, true);
    assert.equal(readiness.find((c) => c.kind === "hackernews")?.configured, true);
    assert.equal(readiness.find((c) => c.kind === "x_api")?.configured, false);
    assert.equal(readiness.find((c) => c.kind === "scrapecreators")?.configured, false);

    // On-demand single-source collection endpoint: RBAC, local server collection, BYOK auth_failed, cooldown & audit.
    const localApp = await buildApp({
      sql,
      config: loadConfig({
        DATABASE_URL: TEST_URL,
        NODE_ENV: "test",
        AUTH_MODE: "dev",
        INGEST_PRIVATE_HOSTS: "127.0.0.1",
        HN_API_BASE_URL: base,
        SCRAPECREATORS_BASE_URL: base,
      }),
      logger: false,
      lookup: fakeLookup,
    });
    try {
      const anaLocal = await as(localApp, ANA);
      const diegoLocal = await as(localApp, DIEGO);
      assert.equal((await anaLocal.post("/api/v1/admin/sources/hn-ai/collect")).statusCode, 403);

      // Clear previous retry_after_at and run on-demand collection on hn-ai.
      hnReturn429 = false;
      await sql`UPDATE content.sources SET retry_after_at = NULL WHERE id = 'hn-ai'`;
      const collectedNow = await diegoLocal.post("/api/v1/admin/sources/hn-ai/collect");
      assert.equal(collectedNow.statusCode, 200);
      assert.equal(collectedNow.json().healthState, "ok");

      // Trigger 429 on-demand: returns rate_limited with retryAfterAt; immediate second call respects cooldown.
      hnReturn429 = true;
      const hit429 = await diegoLocal.post("/api/v1/admin/sources/hn-ai/collect");
      assert.equal(hit429.statusCode, 200);
      assert.equal(hit429.json().healthState, "rate_limited");
      assert.ok(hit429.json().retryAfterAt);
      hnReturn429 = false;
      const inCooldown = await diegoLocal.post("/api/v1/admin/sources/hn-ai/collect");
      assert.equal(inCooldown.statusCode, 200);
      assert.equal(inCooldown.json().healthState, "rate_limited");

      // BYOK source without env key returns auth_failed with zero external hits.
      const scBefore = scHits;
      const scCollect = await diegoLocal.post(`/api/v1/admin/sources/${createdSc.json().id}/collect`);
      assert.equal(scCollect.statusCode, 200);
      assert.equal(scCollect.json().healthState, "auth_failed");
      assert.equal(scHits, scBefore);

      // Manual collection is audited.
      const audits = await sql<{ action: string }[]>`
        SELECT action FROM ops.audit WHERE action = 'content.source.collected_manual' AND target_id = 'hn-ai'`;
      assert.ok(audits.length >= 1);
    } finally {
      await localApp.close();
    }
  });
});
