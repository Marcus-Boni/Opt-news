import assert from "node:assert/strict";
import { test } from "node:test";
import { groupStory, supportedFact, conflictingReleases } from "../src/intelligence/events.ts";
import { type ModelProvider, heuristicProvider } from "../src/intelligence/model.ts";
import { runIngest } from "../src/intelligence/pipeline.ts";
import { diversifyStories } from "../src/intelligence/trends.ts";
import { freshDb } from "./helpers.ts";

const release = { subject: "Atlas", product: "Photon", action: "release", version: "3.1", date: null } as const;

test("facts require source evidence and only incompatible launches are vetoed", () => {
  assert.deepEqual(supportedFact(release, "Atlas lança Photon 3.1"), release);
  assert.equal(supportedFact(release, "Atlas lança Photon 3.10"), null);
  assert.equal(supportedFact({ ...release, date: "2026-12-20" }, "Atlas lança Photon 3.1"), null);
  assert.equal(conflictingReleases(release, { ...release, version: "v3.1" }), false);
  assert.equal(conflictingReleases(release, { ...release, version: "3.2" }), true);
  assert.equal(conflictingReleases(release, { ...release, action: "evaluation", version: "3.2" }), false);
});

test("Radar tokenizes 150 candidates once while selecting 15 distinct stories", () => {
  let reads = 0;
  const rows = Array.from({ length: 150 }, (_, j) => ({
    id: String(j),
    sourceId: `s${j % 25}`,
    sortAt: "2026-12-27T15:00:00Z",
    editorialScore: 80,
    distinctSources: 1,
    internalActivity: 0,
    get headline() {
      reads++;
      return `Produto${j} Plataforma${j} Projeto${j}`;
    },
    inWindow: true,
    velocity: 150 - j,
  }));
  const ranked = diversifyStories(rows, { limit: 15, maxPerSource: 4 });
  assert.deepEqual(
    ranked.map((r) => r.id),
    rows.slice(0, 15).map((r) => r.id),
  );
  assert.equal(reads, 150);
});

test("a corrected release is detached on conflicting versions without a model call, and the decision is auditable", async () => {
  const sql = await freshDb();
  try {
    const now = new Date();
    let version = "3.1";
    const date = now.toISOString().slice(0, 10);
    let groupCalls = 0;
    await sql`INSERT INTO content.sources(id,name,kind,feed_url,tier) VALUES
 ('a','Atlas','rss','https://atlas.example/feed','T1'),
 ('b','Review','rss','https://review.example/feed','T2')`;
    const provider: ModelProvider = {
      name: "facts-test",
      async complete(task, system, user) {
        if (task === "write") {
          const v = user.includes("Photon 3.2") ? "3.2" : "3.1";
          return {
            headline: `Atlas lança Photon ${v}`,
            summary: `A Atlas apresentou Photon ${v} para testes.`,
            topic: null,
            reason: "Uma versão relevante.",
            fact: { ...release, version: v, date },
          };
        }
        if (task === "group") {
          groupCalls++;
          return { decisions: [{ id: "C1", relation: "SAME_OCCURRENCE", confidence: 0.97 }] };
        }
        if (task === "prefilter") return { label: "PASS", reason: "fixture" };
        if (task.startsWith("score")) return { attentionScore: 95 };
        return heuristicProvider.complete(task, system, user);
      },
    };
    const run = () =>
      runIngest(
        {
          sql,
          language: "pt-BR",
          model: { provider, dailyLimit: 100 },
          fetchFeed: async (url) => {
            const v = url.includes("atlas") ? "3.1" : version;
            return `<rss><channel><title>Teste</title><item><title>Atlas lança Photon ${v}</title><description>Data do lançamento: ${date}</description><link>${url}/news</link><pubDate>${now.toUTCString()}</pubDate><guid>1</guid></item></channel></rss>`;
          },
        },
        { force: true },
      );
    assert.equal((await run()).outcomes.selected, 2);
    const first = await sql`SELECT event_id, fact FROM content.stories ORDER BY source_id`;
    assert.deepEqual(first[0]?.fact, { ...release, date });
    assert.ok(first[0]?.eventId && first[0].eventId === first[1]?.eventId);
    version = "3.2";
    assert.equal((await run()).outcomes.selected, 1);
    const [updated] = await sql`SELECT event_id,grouping_pending FROM content.stories WHERE source_id='b'`;
    assert.equal(updated?.eventId, null);
    assert.equal(updated?.groupingPending, false);
    assert.equal(groupCalls, 0);
    assert.equal(
      (await sql`SELECT 1 FROM content.event_decisions WHERE model_version='rule:exact-release-v1' AND attached`).count,
      1,
    );
    assert.equal(
      (await sql`SELECT 1 FROM content.event_decisions WHERE model_version='rule:release-version-v1' AND NOT attached`)
        .count,
      1,
    );
  } finally {
    await sql.end();
  }
});

test("entity recall competes with a full text shortlist and retries a pending story", async () => {
  const sql = await freshDb();
  try {
    await sql`INSERT INTO content.sources(id,name,kind,feed_url,tier,active) VALUES
    ('one','Atlas','rss','https://one.example/feed','T1',false),('two','Review','rss','https://two.example/feed','T2',false)`;
    for (let j = 0; j < 7; j++) {
      const headline = j === 0 ? "Tecnologia pioneira" : `Integração de agentes em nuvem ${j}`;
      const summary = j === 0 || j === 6 ? "Atlas Photon UltraStack HyperTools" : "Outro conteúdo";
      await sql`INSERT INTO content.stories (source_id,provider,upstream_id,headline,summary,canonical_url,original_url,source_name,language,first_seen_at,status,upstream_revision,grouping_pending)
      VALUES (${j === 6 ? "one" : "two"},'test',${String(j)},${headline},${summary},${`https://one.example/${j}`},${`https://one.example/${j}`},'Teste','pt-BR',now(),'published','rev1',${j === 6})`;
    }
    const provider: ModelProvider = {
      name: "recall-test",
      async complete(task, _system, user) {
        assert.equal(task, "group");
        const ref = /^(C\d+) \| Tecnologia pioneira/m.exec(user)?.[1];
        assert.ok(ref);
        return { decisions: [{ id: ref, relation: "SAME_STORY", confidence: 0.97 }] };
      },
    };
    const [row] = await sql`SELECT id FROM content.stories WHERE grouping_pending`;
    assert.ok(row);
    await assert.rejects(groupStory({ sql, provider, dailyLimit: 0 }, row.id));
    const report = await runIngest({
      sql,
      language: "pt-BR",
      model: { provider, dailyLimit: 10 },
      fetchFeed: async () => {
        throw Error("No sources due");
      },
    });
    assert.equal(report.regrouped, 1);
    assert.equal(
      (
        await sql`SELECT 1 FROM content.stories WHERE event_id IS NOT NULL AND upstream_id IN ('0','6') AND NOT grouping_pending`
      ).count,
      2,
    );
  } finally {
    await sql.end();
  }
});
