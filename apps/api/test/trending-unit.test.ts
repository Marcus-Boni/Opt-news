// Pure unit tests for GitHub Trending parser, connector, streak math and deterministic AI outputs (ADR-0021).
// Runs offline with zero database or network calls.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, test } from "node:test";
import { renderTrendingHtml, TRENDING_FIXTURE_REPOS } from "../../../tools/fixtures/trending.ts";
import { computeStreak } from "../src/content/trending.ts";
import { grounded } from "../src/intelligence/briefing.ts";
import { collectByConnector, DEFAULT_CONNECTOR_BASES, resolveConnectorUrl } from "../src/intelligence/connectors.ts";
import { guardedFetch } from "../src/intelligence/fetch.ts";
import {
  parseGithubTrendingHtml,
  trendingEntriesForPipeline,
  trendingUrl,
} from "../src/intelligence/github-trending.ts";
import { SchemaDriftError } from "../src/intelligence/health.ts";
import { OUTPUTS, repoBriefFromMaterial, trendingDigestFromList } from "../src/intelligence/model.ts";

describe("GitHub Trending HTML parser & URL builder", () => {
  test("parses realistic Box-row HTML with stars, forks, language color, builtBy and license", () => {
    const html = renderTrendingHtml(TRENDING_FIXTURE_REPOS, "daily");
    const parsed = parseGithubTrendingHtml(html);

    assert.equal(parsed.length, TRENDING_FIXTURE_REPOS.length);
    const first = parsed[0];
    assert.ok(first);
    assert.equal(first.rank, 1);
    assert.equal(first.fullName, "atlas-labs/agent-sandbox");
    assert.equal(first.owner, "atlas-labs");
    assert.equal(first.name, "agent-sandbox");
    assert.equal(first.url, "https://github.com/atlas-labs/agent-sandbox");
    assert.equal(first.language, "TypeScript");
    assert.equal(first.languageColor, "#3178c6");
    assert.equal(first.license, "MIT");
    assert.equal(first.starsTotal, 14820);
    assert.equal(first.forksTotal, 1140);
    assert.equal(first.starsInPeriod, 1420);
    assert.deepEqual(first.builtBy, ["mcosta", "lin-dev", "rpaiva"]);
  });

  test("parses weekly and monthly star labels and falls back to Linguist colors", () => {
    const html = `<article class="Box-row">
      <h2 class="h3"><a href="/acme-org/rust-indexer?ref=trending">acme-org / rust-indexer</a></h2>
      <p>Fast &amp; safe &lt;b&gt;indexer&lt;/b&gt;<script>alert(1)</script> with \u202ebidi guard.</p>
      <div>
        <span itemprop="programmingLanguage">Rust</span>
        <a href="/acme-org/rust-indexer/stargazers">4,210</a>
        <a href="/acme-org/rust-indexer/forks">312</a>
        <span>1,280 stars this week</span>
      </div>
    </article>`;
    const parsed = parseGithubTrendingHtml(html);
    assert.equal(parsed.length, 1);
    const repo = parsed[0];
    assert.ok(repo);
    assert.equal(repo.fullName, "acme-org/rust-indexer");
    assert.equal(repo.language, "Rust");
    assert.equal(repo.languageColor, "#dea584");
    assert.equal(repo.starsTotal, 4210);
    assert.equal(repo.forksTotal, 312);
    assert.equal(repo.starsInPeriod, 1280);
    assert.equal(repo.githubDescription?.includes("script"), false);
    assert.equal(repo.githubDescription?.includes("\u202e"), false);
    assert.equal(repo.githubDescription?.includes("<b>"), false);
    assert.ok(repo.githubDescription?.includes("Fast & safe"));
  });

  test("deduplicates repeated repos, skips reserved paths and throws SchemaDriftError on empty/broken markup", () => {
    const html = `
      <article class="Box-row"><h2><a href="/login/oauth">login</a></h2></article>
      <article class="Box-row"><h2><a href="/org-a/tool-1">org-a / tool-1</a></h2><span>50 stars today</span></article>
      <article class="Box-row"><h2><a href="/ORG-A/tool-1">ORG-A / tool-1</a></h2><span>50 stars today</span></article>
    `;
    const parsed = parseGithubTrendingHtml(html);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.fullName, "org-a/tool-1");

    assert.throws(
      () => parseGithubTrendingHtml("<html><body><div>layout changed</div></body></html>"),
      SchemaDriftError,
    );
  });

  test("builds canonical trending URLs and pipeline FeedEntry adapters", () => {
    assert.equal(trendingUrl("https://github.com/", "daily"), "https://github.com/trending?since=daily");
    assert.equal(
      trendingUrl("https://github.com", "weekly", "C++"),
      "https://github.com/trending/c%2B%2B?since=weekly",
    );
    assert.equal(
      resolveConnectorUrl("github_trending", { since: "monthly", language: "TypeScript" }),
      "https://github.com/trending/typescript?since=monthly",
    );

    const parsed = parseGithubTrendingHtml(renderTrendingHtml(TRENDING_FIXTURE_REPOS.slice(0, 2), "daily"));
    const entries = trendingEntriesForPipeline(parsed, "daily", "2026-12-13", new Date("2026-12-13T15:00:00Z"));
    assert.equal(entries.length, 2);
    assert.equal(entries[0]?.guid, "gh-trending:daily:2026-12-13:atlas-labs/agent-sandbox");
    assert.equal(entries[0]?.link, "https://github.com/atlas-labs/agent-sandbox");
    assert.ok(entries[0]?.excerpt?.includes("GitHub Trending #1"));
  });
});

describe("Streak calculation, simulated AI schemas and loopback connector", () => {
  test("computeStreak counts consecutive appearances across available edition dates", () => {
    const editions = ["2026-12-13", "2026-12-12", "2026-12-10", "2026-12-09"];
    assert.equal(computeStreak(new Set(["2026-12-13", "2026-12-12", "2026-12-10"]), editions), 3);
    assert.equal(computeStreak(new Set(["2026-12-13", "2026-12-10"]), editions), 1);
    assert.equal(computeStreak(new Set(["2026-12-13"]), editions), 1);
  });

  test("simulated repo_brief and trending_digest pass strict Zod schemas and grounded() verification", () => {
    const material = [
      "Repositório: atlas-labs/agent-sandbox",
      "Descrição original: Deterministic execution sandbox for AI agents with human approval gates.",
      "Linguagem: TypeScript",
      "Licença: MIT",
      "Estrelas no período: +1420 hoje",
      "Estrelas totais: 14820",
      "Forks: 1140",
    ].join("\n");

    const brief = OUTPUTS.repo_brief.parse(repoBriefFromMaterial(material));
    assert.equal(brief.categoryTopic, "agentes");
    assert.ok(brief.bestPractices.length >= 2);
    assert.ok(brief.bestPractices.some((p) => p.includes("MIT")));

    const digestInput = [
      "- atlas-labs/agent-sandbox | TypeScript | +1420 estrelas hoje | Sandbox para agentes",
      "- lumen-ai/rag-bench-br | Python | +1085 estrelas hoje | Benchmark de busca híbrida",
    ].join("\n");
    const digest = OUTPUTS.trending_digest.parse({ overview: trendingDigestFromList(digestInput) });
    assert.ok(grounded(digest.overview, digestInput));
  });

  test("collectByConnector('github_trending') reads loopback HTML and emits both FeedEntry[] and structured repos", async () => {
    const server = createServer((req, res) => {
      if (req.url?.startsWith("/trending")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(renderTrendingHtml(TRENDING_FIXTURE_REPOS.slice(0, 3), "weekly"));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const out = await collectByConnector(
        {
          kind: "github_trending",
          feedUrl: `http://127.0.0.1:${port}/trending?since=weekly`,
          config: { since: "weekly" },
          etag: null,
          lastModified: null,
        },
        (url, opts) => guardedFetch(url, { privateHosts: ["127.0.0.1"], ...opts }),
        {
          bases: { ...DEFAULT_CONNECTOR_BASES, githubTrendingBaseUrl: `http://127.0.0.1:${port}` },
          credentials: {},
        },
        new Date("2026-12-13T15:00:00Z"),
      );
      assert.equal(out.entries.length, 3);
      assert.equal(out.trending?.period, "weekly");
      assert.equal(out.trending?.repos.length, 3);
      assert.equal(out.trending?.repos[0]?.starsInPeriod, 4860);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
