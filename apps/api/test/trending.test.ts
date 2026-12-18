// PostgreSQL & Fastify integration tests for "Código em alta" (GitHub Trending snapshots, dossiers, RBAC & pillars, ADR-0021).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import { scriptedModel } from "../../../tools/fixtures/feeds.ts";
import {
  renderTrendingHtml,
  TRENDING_FIXTURE_REPOS,
  yesterdayTrendingRepos,
} from "../../../tools/fixtures/trending.ts";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { publishStory } from "../src/content/publish.ts";
import type { Sql } from "../src/db/index.ts";
import { dayKey } from "../src/intelligence/briefing.ts";
import { syncGithubTrending } from "../src/intelligence/github-trending.ts";
import { ANA, as, DIEGO, EVA, FABIO, fakeLookup, freshDb, TEST_URL } from "./helpers.ts";

describe("Código em alta — snapshots, rank deltas, ACL cross-links and RBAC", () => {
  let sql: Sql;
  let app: FastifyInstance;
  let server: ReturnType<typeof createServer>;
  let port = 0;

  before(async () => {
    sql = await freshDb();
    server = createServer((req, res) => {
      if (req.url?.startsWith("/trending")) {
        const since = new URL(req.url, "http://127.0.0.1").searchParams.get("since");
        const period = since === "weekly" || since === "monthly" ? since : "daily";
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(renderTrendingHtml(TRENDING_FIXTURE_REPOS, period));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    port = typeof addr === "object" && addr ? addr.port : 0;

    const config = loadConfig({
      DATABASE_URL: TEST_URL,
      NODE_ENV: "test",
      AUTH_MODE: "dev",
      INGEST_PRIVATE_HOSTS: "127.0.0.1",
      GITHUB_TRENDING_BASE_URL: `http://127.0.0.1:${port}`,
    });
    app = await buildApp({ sql, config, logger: false, lookup: fakeLookup });
  });

  after(async () => {
    await app.close();
    await new Promise<void>((r) => server.close(() => r()));
    await sql.end();
  });

  test("persists multi-day editions idempotently, reuses receipts, computes rankDelta/streaks and respects ACL", async () => {
    const model = scriptedModel();
    const today = new Date("2026-12-13T15:00:00Z");
    const yesterday = new Date("2026-12-12T15:00:00Z");

    const day1 = await syncGithubTrending(
      {
        sql,
        trendingBaseUrl: "https://github.com",
        fetchHtml: async () => renderTrendingHtml(yesterdayTrendingRepos(), "daily"),
        model: { provider: model, dailyLimit: 500 },
        now: () => yesterday,
      },
      { period: "daily", snapshotDate: dayKey(yesterday) },
    );
    assert.equal(day1.captured, 6);
    assert.equal(day1.summarized, 6);
    assert.equal(day1.overviewGenerated, true);
    const callsAfterDay1 = model.calls;

    // Day 2: 6 repos carry over (reusing existing dossiers) and 2 new repos enter.
    const day2 = await syncGithubTrending(
      {
        sql,
        trendingBaseUrl: "https://github.com",
        fetchHtml: async () => renderTrendingHtml(TRENDING_FIXTURE_REPOS, "daily"),
        model: { provider: model, dailyLimit: 500 },
        now: () => today,
      },
      { period: "daily", snapshotDate: dayKey(today) },
    );
    assert.equal(day2.captured, 8);
    assert.equal(day2.summarized, 2);
    assert.equal(day2.overviewGenerated, true);

    // Repeating the same day's sync costs zero new LLM calls (receipts reused + summarized_at kept).
    const callsBeforeRepeat = model.calls;
    await syncGithubTrending(
      {
        sql,
        trendingBaseUrl: "https://github.com",
        fetchHtml: async () => renderTrendingHtml(TRENDING_FIXTURE_REPOS, "daily"),
        model: { provider: model, dailyLimit: 500 },
        now: () => today,
      },
      { period: "daily", snapshotDate: dayKey(today) },
    );
    assert.equal(model.calls, callsBeforeRepeat, "idempotent repeat should reuse receipts");
    assert.ok(callsAfterDay1 > 0);

    // Publish an under_review story for repo #1 and a published story for repo #2 to verify ACL cross-linking.
    await sql`INSERT INTO content.sources (id, name, kind, feed_url, tier)
              VALUES ('gh-test', 'GitHub Test', 'github_trending', 'https://github.com/trending?since=daily', 'T1_5')
              ON CONFLICT (id) DO NOTHING`;
    await publishStory(sql, {
      sourceId: "gh-test",
      canonicalUrl: "https://github.com/atlas-labs/agent-sandbox",
      originalUrl: "https://github.com/atlas-labs/agent-sandbox",
      sourceName: "GitHub Test",
      originalPublishedAt: today.toISOString(),
      firstSeenAt: today.toISOString(),
      headline: "Atlas Agent Sandbox em revisão",
      summary: "Resumo em revisão editorial.",
      selectionReason: "Em revisão",
      language: "pt-BR",
      topics: ["agentes"],
      editorialScore: 72,
      evidenceUrls: ["https://github.com/atlas-labs/agent-sandbox"],
      publicationState: "under_review",
      reviewReason: "aguardando revisão",
      provenance: { provider: "optnews", upstreamId: "review-1", modelVersion: null, policyVersion: "test" },
    });
    await publishStory(sql, {
      sourceId: "gh-test",
      canonicalUrl: "https://github.com/lumen-ai/rag-bench-br",
      originalUrl: "https://github.com/lumen-ai/rag-bench-br",
      sourceName: "GitHub Test",
      originalPublishedAt: today.toISOString(),
      firstSeenAt: today.toISOString(),
      headline: "Lumen RAG Bench BR publicado",
      summary: "Benchmark de busca híbrida.",
      selectionReason: "Relevante para dados",
      language: "pt-BR",
      topics: ["dados-rag"],
      editorialScore: 84,
      evidenceUrls: ["https://github.com/lumen-ai/rag-bench-br"],
      publicationState: "published",
      reviewReason: null,
      provenance: { provider: "optnews", upstreamId: "pub-2", modelVersion: null, policyVersion: "test" },
    });

    const ana = await as(app, ANA);
    const diego = await as(app, DIEGO);
    const fabio = await as(app, FABIO);

    // Unauthenticated request is rejected.
    const anon = await app.inject({ method: "GET", url: "/api/v1/trending" });
    assert.equal(anon.statusCode, 401);

    // Visitor can read.
    const visitorRes = await fabio.get("/api/v1/trending?period=daily");
    assert.equal(visitorRes.statusCode, 200);

    // Member sees full edition with rank deltas, streaks, languages, persistent repos, and ACL-safe linkedStory.
    const memberRes = await ana.get("/api/v1/trending?period=daily");
    assert.equal(memberRes.statusCode, 200);
    const data = memberRes.json();
    assert.equal(data.date, "2026-12-13");
    assert.equal(data.availableDates.length, 2);
    assert.equal(data.items.length, 8);
    assert.equal(data.summary.newEntries, 2);
    assert.ok(data.overview);
    assert.ok(data.languages.length >= 4);
    assert.ok(data.persistentRepos.length >= 4);

    const sandbox = data.items.find((i: { fullName: string }) => i.fullName === "atlas-labs/agent-sandbox");
    assert.equal(sandbox.rank, 1);
    assert.equal(sandbox.previousRank, 2);
    assert.equal(sandbox.rankDelta, 1);
    assert.equal(sandbox.isNew, false);
    assert.equal(sandbox.streakDays, 2);
    assert.equal(sandbox.linkedStory, null, "member must not see under_review story");
    assert.ok(sandbox.dossier.bestPractices.length >= 2);

    const ragBench = data.items.find((i: { fullName: string }) => i.fullName === "lumen-ai/rag-bench-br");
    assert.equal(ragBench.isNew, true);
    assert.equal(ragBench.streakDays, 1);
    assert.equal(ragBench.linkedStory?.headline, "Lumen RAG Bench BR publicado");

    // Curator sees the under_review story cross-link too.
    const curatorRes = await diego.get("/api/v1/trending?period=daily");
    const curatorSandbox = curatorRes
      .json()
      .items.find((i: { fullName: string }) => i.fullName === "atlas-labs/agent-sandbox");
    assert.equal(curatorSandbox.linkedStory?.headline, "Atlas Agent Sandbox em revisão");

    // Filtering by language keeps the full edition's language bar navigable.
    const pyRes = await ana.get("/api/v1/trending?period=daily&language=Python");
    assert.equal(pyRes.statusCode, 200);
    assert.equal(pyRes.json().items.length, 2);
    assert.ok(pyRes.json().languages.length >= 4);

    // Historical date navigation works.
    const oldRes = await ana.get("/api/v1/trending?period=daily&date=2026-12-12");
    assert.equal(oldRes.statusCode, 200);
    assert.equal(oldRes.json().items.length, 6);
    assert.equal(oldRes.json().items[0].fullName, "forge-rs/mcp-gateway");
  });

  test("enforces RBAC on POST /api/v1/trending/collect and supports github_trending admin sources", async () => {
    const ana = await as(app, ANA);
    const diego = await as(app, DIEGO);
    const eva = await as(app, EVA);
    const fabio = await as(app, FABIO);

    assert.equal((await fabio.post("/api/v1/trending/collect", { period: "weekly" })).statusCode, 403);
    assert.equal((await ana.post("/api/v1/trending/collect", { period: "weekly" })).statusCode, 403);

    const ok = await diego.post("/api/v1/trending/collect", { period: "weekly" });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().healthState, "ok");
    assert.equal(ok.json().captured, 8);
    assert.equal(ok.json().overviewGenerated, true);

    // Admin can register a github_trending source without manually typing a URL.
    const created = await eva.post("/api/v1/admin/sources", {
      name: "GitHub Trending Mensal",
      kind: "github_trending",
      config: { since: "monthly" },
      tier: "T1_5",
      intervalMinutes: 360,
    });
    assert.equal(created.statusCode, 201);
    assert.equal(created.json().kind, "github_trending");
    assert.ok(created.json().feedUrl.includes("/trending?since=monthly"));
  });
});
