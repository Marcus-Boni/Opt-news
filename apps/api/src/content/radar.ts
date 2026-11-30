// Live 7/14/30-day intelligence radar (E-002, N-06, N-07, K-02, K-06, ADR-0019).
// Combines absolute confidence floor + honest empty state, temporal velocity decay, MMR story diversity,
// period-over-period topic acceleration and internal Optsolv memory ("Já discutido na Optsolv"), all ACL-enforced.
import type { QueryOut, RadarResponse, SourceKind } from "@optnews/contracts";
import type { endpoints } from "@optnews/contracts";
import type { Db } from "../db/index.ts";
import type { Actor } from "../identity/policy.ts";
import { applyConfidenceFloor, computeTopicDeltas, diversifyStories, velocityScore } from "../intelligence/trends.ts";
import { listedStories } from "../targets.ts";
import { findRelatedInternal, representative, STORY_COLUMNS, type StoryRow, storyCard } from "./stories.ts";

export async function getRadar(
  db: Db,
  actor: Actor,
  q: QueryOut<typeof endpoints.radar>,
  now = new Date(),
): Promise<RadarResponse> {
  const windowDays = q.days;
  const nowMs = now.getTime();
  const windowStart = new Date(nowMs - windowDays * 86_400_000);
  const prevStart = new Date(nowMs - 2 * windowDays * 86_400_000);

  const rows = await db<StoryRow[]>`
    SELECT ${STORY_COLUMNS(db)} FROM content.stories s
    WHERE ${listedStories(db, actor)} AND ${representative(db)}
      AND s.sort_at >= ${windowStart.toISOString()}::timestamptz
      AND s.sort_at <= ${now.toISOString()}::timestamptz
      ${q.topic ? db`AND s.topics @> ARRAY[${q.topic}]::text[]` : db``}
      ${q.q ? db`AND s.search @@ websearch_to_tsquery('portuguese', ${q.q})` : db``}
      ${
        q.kind
          ? db`AND (
              EXISTS (SELECT 1 FROM content.sources src WHERE src.id = s.source_id AND src.kind = ${q.kind})
              OR EXISTS (
                SELECT 1 FROM content.story_sightings sg
                JOIN content.sources src2 ON src2.id = sg.source_id
                WHERE sg.story_id = s.id AND src2.kind = ${q.kind}
              )
              OR (s.event_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM content.stories s2
                JOIN content.sources src3 ON src3.id = s2.source_id
                WHERE s2.event_id = s.event_id AND s2.status = 'published' AND src3.kind = ${q.kind}
              ))
            )`
          : db``
      }
    ORDER BY s.editorial_score DESC NULLS LAST, s.sort_at DESC, s.id
    LIMIT 150`;

  const eligibleRows = q.minSources > 1 ? rows.filter((r) => r.distinctSources >= q.minSources) : rows;

  const scored = eligibleRows.map((r) => {
    const internalActivity = r.comments + r.proposals + r.insights;
    return {
      row: r,
      id: r.id,
      headline: r.headline,
      sourceId: r.sourceId,
      editorialScore: r.editorialScore,
      sortAt: r.sortAt,
      distinctSources: r.distinctSources,
      internalActivity,
      inWindow: true,
      velocity: velocityScore(
        {
          editorialScore: r.editorialScore,
          distinctSources: r.distinctSources,
          internalActivity,
          sortAt: r.sortAt,
        },
        nowMs,
      ),
    };
  });

  const floored = applyConfidenceFloor(scored);
  const picked =
    floored.outcome === "ok" ? diversifyStories(floored.solid, { limit: q.limit, maxPerSource: 4, storyCap: 2 }) : [];

  const [curTopics, prevTopics, activeSources, sourceKinds] = await Promise.all([
    db<{ topic: string; label: string; n: number }[]>`
      SELECT s.topics[1] AS topic, coalesce(t.label, s.topics[1]) AS label, count(*)::int AS n
      FROM content.stories s LEFT JOIN content.topics t ON t.slug = s.topics[1]
      WHERE ${listedStories(db, actor)} AND ${representative(db)} AND s.topics[1] IS NOT NULL
        AND s.sort_at >= ${windowStart.toISOString()}::timestamptz AND s.sort_at <= ${now.toISOString()}::timestamptz
        ${q.q ? db`AND s.search @@ websearch_to_tsquery('portuguese', ${q.q})` : db``}
      GROUP BY s.topics[1], t.label`,
    db<{ topic: string; label: string; n: number }[]>`
      SELECT s.topics[1] AS topic, coalesce(t.label, s.topics[1]) AS label, count(*)::int AS n
      FROM content.stories s LEFT JOIN content.topics t ON t.slug = s.topics[1]
      WHERE ${listedStories(db, actor)} AND ${representative(db)} AND s.topics[1] IS NOT NULL
        AND s.sort_at >= ${prevStart.toISOString()}::timestamptz AND s.sort_at < ${windowStart.toISOString()}::timestamptz
        ${q.q ? db`AND s.search @@ websearch_to_tsquery('portuguese', ${q.q})` : db``}
      GROUP BY s.topics[1], t.label`,
    db<{ id: string; name: string; kind: SourceKind; count: number }[]>`
      SELECT src.id, src.name, src.kind, count(*)::int AS count
      FROM content.stories s JOIN content.sources src ON src.id = s.source_id
      WHERE ${listedStories(db, actor)}
        AND s.sort_at >= ${windowStart.toISOString()}::timestamptz AND s.sort_at <= ${now.toISOString()}::timestamptz
        ${q.topic ? db`AND s.topics @> ARRAY[${q.topic}]::text[]` : db``}
        ${q.q ? db`AND s.search @@ websearch_to_tsquery('portuguese', ${q.q})` : db``}
        ${q.kind ? db`AND src.kind = ${q.kind}` : db``}
      GROUP BY src.id, src.name, src.kind
      ORDER BY count DESC, src.name ASC
      LIMIT 16`,
    db<{ kind: SourceKind; count: number }[]>`
      SELECT src.kind, count(*)::int AS count
      FROM content.stories s JOIN content.sources src ON src.id = s.source_id
      WHERE ${listedStories(db, actor)} AND ${representative(db)}
        AND s.sort_at >= ${windowStart.toISOString()}::timestamptz AND s.sort_at <= ${now.toISOString()}::timestamptz
        ${q.topic ? db`AND s.topics @> ARRAY[${q.topic}]::text[]` : db``}
        ${q.q ? db`AND s.search @@ websearch_to_tsquery('portuguese', ${q.q})` : db``}
      GROUP BY src.kind
      ORDER BY count DESC, src.kind ASC`,
  ]);

  const curMap = new Map(curTopics.map((t) => [t.topic, t.n]));
  const prevMap = new Map(prevTopics.map((t) => [t.topic, t.n]));
  const labels = new Map([...prevTopics, ...curTopics].map((t) => [t.topic, t.label]));
  const topicDeltas = computeTopicDeltas(curMap, prevMap, labels, 8);

  const memorySeed = [q.q ?? "", ...picked.slice(0, 6).map((p) => p.headline)].filter(Boolean).join(" ");
  const shownStoryIds = new Set(picked.map((p) => p.id));
  const rawInternal = memorySeed ? await findRelatedInternal(db, actor, memorySeed, { limit: 10 }) : [];
  const relatedInternal = rawInternal.filter((r) => !(r.type === "story" && shownStoryIds.has(r.id))).slice(0, 6);

  return {
    windowDays,
    generatedAt: now.toISOString(),
    outcome: floored.outcome,
    weakSignal: floored.weakSignal,
    summary: {
      totalStories: eligibleRows.length,
      distinctSources: activeSources.length,
      multiSourceEvents: eligibleRows.filter((r) => r.distinctSources >= 2).length,
    },
    topicDeltas,
    items: picked.map((p) => ({
      ...storyCard(p.row),
      velocityScore: p.velocity,
      distinctSources: p.distinctSources,
    })),
    relatedInternal,
    activeSources,
    sourceKinds,
  };
}
