import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Sql } from "../src/db/index.ts";
import { FetchHttpError } from "../src/intelligence/health.ts";
import { heuristicProvider } from "../src/intelligence/model.ts";
import { type IngestDeps, runIngest } from "../src/intelligence/pipeline.ts";
import { ANA, as, freshDb, testApp } from "./helpers.ts";

const EMPTY_FEED =
  '<rss version="2.0"><channel><title>Fixture</title><description>Sem novidades</description></channel></rss>';
const ARTICLE_URL = "https://maker.example.test/news/agents";
let sql: Sql;

beforeEach(async () => {
  sql = await freshDb();
});
afterEach(async () => {
  await sql.end();
});

async function addSource(id: string, url: string) {
  await sql`INSERT INTO content.sources (id, name, kind, feed_url, tier, interval_minutes)
    VALUES (${id}, ${id}, 'rss', ${url}, 'T1', 60)`;
}

function feed(id: string, url: string) {
  const published = new Date(Date.now() - 60_000).toUTCString();
  return `<rss version="2.0"><channel><title>Fixture</title><item>
    <guid>${id}</guid><link>${url}</link><pubDate>${published}</pubDate>
    <title>Atlas lança agentes para IA</title><description>Framework de IA para agentes e dados.</description>
  </item></channel></rss>`;
}

test("same-run discoveries survive publication and retries without inflating independent evidence", async () => {
  const first = "https://maker.example.test/rss";
  const mirror = "https://mirror.example.test/rss";
  await addSource("a-maker", first);
  await addSource("b-mirror", mirror);

  let calls = 0;
  let discoveriesBeforeWrite: string[] = [];
  const deps: IngestDeps = {
    sql,
    language: "pt-BR",
    fetchFeed: async (url) => {
      if (url === first) await delay(20);
      return feed(url === first ? "original" : "mirror", ARTICLE_URL);
    },
    model: {
      dailyLimit: 50,
      provider: {
        name: "fixture-discoveries@1",
        async complete(task, system, user) {
          calls++;
          if (task === "write") {
            const rows = await sql<
              { sourceId: string }[]
            >`SELECT source_id FROM content.raw_discoveries ORDER BY source_id`;
            discoveriesBeforeWrite = rows.map((row) => row.sourceId);
          }
          return heuristicProvider.complete(task, system, user);
        },
      },
    },
  };

  const report = await runIngest(deps, { force: true });
  assert.deepEqual(discoveriesBeforeWrite, ["b-mirror"]);
  assert.deepEqual([report.collection.added, report.collection.duplicates, report.outcomes.selected], [1, 1, 1]);
  const raws = await sql<{ sourceId: string }[]>`SELECT source_id FROM content.raw_items`;
  assert.deepEqual(
    raws.map(({ sourceId }) => sourceId),
    ["a-maker"],
  );
  const stories = await sql<{ id: string }[]>`SELECT id FROM content.stories WHERE status = 'published'`;
  assert.equal(stories.length, 1);
  const [story] = stories;
  assert.ok(story);

  const initialCalls = calls;
  const repeated = await runIngest(deps, { force: true });
  assert.equal(repeated.collection.added, 0);
  assert.equal(calls, initialCalls);
  const sightings = await sql<{ sourceId: string }[]>`
    SELECT source_id FROM content.story_sightings WHERE story_id = ${story.id}`;
  assert.deepEqual(
    sightings.map(({ sourceId }) => sourceId),
    ["b-mirror"],
  );

  const app = await testApp(sql);
  try {
    const client = await as(app, ANA);
    const response = await client.get(`/api/v1/stories/${story.id}`);
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().evidence.sourcesCount, 1);
  } finally {
    await app.close();
  }
});

test("collection overlaps three eligible hosts, serializes a shared host, and accounts for source failures", async () => {
  const sources = [
    ["a", "https://one.example.test/first"],
    ["b", "https://one.example.test/second"],
    ["c", "https://two.example.test/rss"],
    ["d", "https://three.example.test/rss"],
    ["e", "https://four.example.test/rss"],
    ["f", "https://five.example.test/rss"],
  ] as const;
  for (const [id, url] of sources) await addSource(id, url);

  const firstBatch = Promise.withResolvers<void>();
  const timeout = setTimeout(() => firstBatch.resolve(), 2_000);
  const working = new Map<string, number>();
  const attempts: string[] = [];
  let peak = 0;
  let sharedHostOverlap = false;
  try {
    const report = await runIngest({
      sql,
      language: "pt-BR",
      model: { dailyLimit: 0, provider: heuristicProvider },
      async fetchFeed(url) {
        const host = new URL(url).hostname;
        working.set(host, (working.get(host) ?? 0) + 1);
        attempts.push(host);
        if (working.get(host) !== 1) sharedHostOverlap = true;
        peak = Math.max(
          peak,
          [...working.values()].reduce((total, count) => total + count, 0),
        );
        if (attempts.length === 3) firstBatch.resolve();
        try {
          await firstBatch.promise;
          if (host === "two.example.test") throw new FetchHttpError("fixture 429", 429, 60_000);
          if (host === "four.example.test") return { notModified: true };
          return EMPTY_FEED;
        } finally {
          working.set(host, (working.get(host) ?? 1) - 1);
        }
      },
    });
    assert.equal(peak, 3);
    assert.equal(sharedHostOverlap, false);
    assert.deepEqual(attempts.slice(0, 3).sort(), ["one.example.test", "three.example.test", "two.example.test"]);
    assert.deepEqual(report.collection, {
      status: "partial",
      due: 6,
      attempted: 6,
      skipped: 0,
      failed: 1,
      partial: 0,
      unchanged: 1,
      empty: 4,
      added: 0,
      duplicates: 0,
    });
    assert.equal(report.collected.find(({ sourceId }) => sourceId === "c")?.healthState, "rate_limited");
  } finally {
    clearTimeout(timeout);
  }
});
