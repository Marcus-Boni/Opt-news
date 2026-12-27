import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Sql } from "../src/db/index.ts";
import { adaptiveIdleSince, effectiveInterval } from "../src/intelligence/cadence.ts";
import { FetchHttpError } from "../src/intelligence/health.ts";
import { listedEntries, type ListingState } from "../src/intelligence/listing.ts";
import { heuristicProvider } from "../src/intelligence/model.ts";
import { collectSource } from "../src/intelligence/pipeline.ts";
import { freshDb } from "./helpers.ts";

let sql: Sql;
before(async () => {
  sql = await freshDb();
});
after(async () => sql.end());

const now = new Date("2026-12-27T12:00:00Z");
const feedUrl = "https://fixture.example/news";
const linkPrefix = `${feedUrl}/`;
const url = (id: number) => `${linkPrefix}${id}`;
const listing = (length: number) => Array.from({ length }, (_, i) => `<a href="${url(i)}">Artigo</a>`).join("");
const article =
  '<title>Notícia fictícia</title><meta property="article:published_time" content="2026-12-27T09:00:00Z">';

test("retoma lista depois de dez páginas inválidas e respeita o prazo de nova tentativa", async () => {
  const source = { id: "fixture-listing", feedUrl, linkPrefix };
  const reads: string[] = [];
  const fetch = async (link: string) => {
    reads.push(link);
    if (link === url(0)) throw new FetchHttpError("rate limit", 429, 60 * 60_000);
    return link === url(10) ? article : "<title>Sem data</title>";
  };
  const initial = await listedEntries(sql, fetch, source, listing(11), now);
  assert.equal(initial.entries.length, 0);
  assert.equal(initial.invalid, 10);
  assert.equal(initial.pending, true);
  assert.equal(initial.state.after, url(9));
  assert.equal(initial.state.failures[url(0)]?.retryAt, now.getTime() + 60 * 60_000);

  reads.length = 0;
  const next = await listedEntries(sql, fetch, { ...source, listingState: initial.state }, listing(11), now);
  assert.deepEqual(reads, [url(10)]);
  assert.equal(next.entries[0]?.link, url(10));
  assert.equal(next.invalid, 10);
});

test("a coleta salva a posição e retoma a listagem usando o estado do banco", async () => {
  const source = {
    id: "fixture-resume",
    name: "Listagem",
    kind: "web_list" as const,
    tier: "T2" as const,
    feedUrl: `${feedUrl}/muitas-noticias`,
    linkPrefix,
    etag: null,
    lastModified: null,
    config: null,
  };
  await sql`INSERT INTO content.sources (id, name, kind, feed_url, link_prefix, tier, interval_minutes)
    VALUES (${source.id}, ${source.name}, ${source.kind}, ${source.feedUrl}, ${source.linkPrefix}, ${source.tier}, 60)`;
  const run = async () => {
    const [stored] = await sql<{ listingState: ListingState | null }[]>`
      SELECT listing_state FROM content.sources WHERE id = ${source.id}`;
    assert.ok(stored);
    return collectSource(
      {
        sql,
        now: () => now,
        fetchFeed: async () => listing(11),
        fetchPage: async (link) => (link === url(10) ? article : "<title>Sem data</title>"),
        model: { provider: heuristicProvider, dailyLimit: 0 },
        language: "pt-BR",
      },
      { ...source, listingState: stored.listingState },
    );
  };
  const first = await run();
  assert.equal(first.healthState, "partial");
  assert.equal(first.added, 0);
  const second = await run();
  assert.equal(second.added, 1);
  const [raw] = await sql<{ originalUrl: string }[]>`
    SELECT original_url FROM content.raw_items WHERE source_id = ${source.id}`;
  assert.equal(raw?.originalUrl, url(10));
});

test("registra descoberta da URL já conhecida sem buscar novamente a página", async () => {
  await sql`INSERT INTO content.sources (id, name, kind, feed_url, link_prefix, tier, interval_minutes)
    VALUES ('fixture-origin', 'Origem', 'rss', 'https://fixture.example/rss', NULL, 'T2', 60),
           ('fixture-mirror', 'Espelho', 'web_list', ${feedUrl}, ${linkPrefix}, 'T2', 60)`;
  const [raw] = await sql<{ id: string }[]>`INSERT INTO content.raw_items
    (source_id, guid, canonical_url, original_url, title, published_at, content_hash)
    VALUES ('fixture-origin', 'guid', ${url(0)}, ${url(0)}, 'Original', ${now.toISOString()}, 'hash') RETURNING id`;
  assert.ok(raw);
  const fetch = () => Promise.reject(new Error("uma URL já conhecida não deve ser consultada"));
  const source = { id: "fixture-mirror", feedUrl, linkPrefix };
  const first = await listedEntries(sql, fetch, source, listing(1), now);
  assert.deepEqual(
    first.entries.map(({ guid, title }) => [guid, title]),
    [[url(0), "Original"]],
  );
  assert.equal(first.pending, false);

  await sql`INSERT INTO content.raw_discoveries (raw_item_id, source_id, original_url, source_name)
    VALUES (${raw.id}, ${source.id}, ${url(0)}, 'Espelho')`;
  const next = await listedEntries(sql, fetch, source, listing(1), now);
  assert.equal(next.entries.length, 0);
});

test("cadência reduz frequência depois de 14 e 30 dias e volta ao intervalo manual após atividade", async () => {
  await sql`INSERT INTO content.sources (id, name, kind, feed_url, tier, interval_minutes, config, adaptive_idle_since)
    VALUES ('cadence', 'Cadência', 'rss', 'https://fixture.example/cadence', 'T2', 60, '{"adaptiveCadence":true}', '2026-11-27'),
           ('cadence-off', 'Manual', 'rss', 'https://fixture.example/manual', 'T2', 60, '{}', '2026-11-27'),
           ('cadence-t1', 'Oficial', 'rss', 'https://fixture.example/official', 'T1', 60, '{"adaptiveCadence":true}', '2026-11-27')`;
  const intervals = async (date: string) =>
    (
      await sql<{ minutes: number }[]>`SELECT ${effectiveInterval(sql, date)} AS minutes
        FROM content.sources WHERE id LIKE 'cadence%' ORDER BY id`
    ).map(({ minutes }) => minutes);
  assert.deepEqual(await intervals("2026-12-10T12:00:00Z"), [60, 60, 60]);
  assert.deepEqual(await intervals("2026-12-11T12:00:00Z"), [180, 60, 60]);
  assert.deepEqual(await intervals(now.toISOString()), [1440, 60, 60]);
  await sql`UPDATE content.sources SET adaptive_idle_since = ${adaptiveIdleSince(sql, now.toISOString(), false)}
    WHERE id = 'cadence'`;
  assert.deepEqual(await intervals(now.toISOString()), [60, 60, 60]);
});
