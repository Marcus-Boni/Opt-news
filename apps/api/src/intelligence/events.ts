// N-06: groups a new story with recent coverage of the same occurrence (or its direct follow-ups), following AIHOT
// events/recall.ts + group.ts (MIT, see NOTICE) + entity-overlap recall & black-hole guard (ADR-0019):
// recall candidates of the last two weeks by FTS overlap OR shared technical entities across distinct sources,
// Reject incompatible releases first. Only the ambiguous pairs need a model.
import type { z } from "zod";
import { type CallContext, callModel, type OUTPUTS } from "./model.ts";
import { entityOverlap, extractEntities, sharedEntities } from "./entities.ts";
import { GROUP_MIN_CONFIDENCE, PROMPT_VERSION, RECALL_DAYS, untrusted } from "./prompts.ts";

type Fact = z.infer<typeof OUTPUTS.write>["fact"];
export function supportedFact(fact: Fact, material: string): Fact {
  if (!fact) return null;
  const text = material.toLowerCase();
  if (![fact.subject, fact.product, fact.date].every((value) => !value || text.includes(value.toLowerCase())))
    return null;
  if (fact.version) {
    const versions: string[] = text.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/g) ?? [];
    const expected = fact.version.toLowerCase();
    if (!versions.includes(expected) && !versions.includes(`v${expected}`)) return null;
  }
  return fact;
}

function sameProduct(a: Fact, b: Fact) {
  return Boolean(
    a &&
      b &&
      a.subject.toLowerCase() === b.subject.toLowerCase() &&
      a.product.toLowerCase() === b.product.toLowerCase(),
  );
}

export function conflictingReleases(a: Fact, b: Fact) {
  return Boolean(
    a?.action === "release" &&
      b?.action === "release" &&
      sameProduct(a, b) &&
      a.version &&
      b.version &&
      a.version.toLowerCase().replace(/^v(?=\d)/, "") !== b.version.toLowerCase().replace(/^v(?=\d)/, ""),
  );
}

interface Candidate {
  fact: Fact;
  upstreamRevision: string;
  groupingPending: boolean;
  id: string;
  sourceId: string | null;
  headline: string;
  summary: string | null;
  sortAt: string;
  eventId: string | null;
}

/** Anti-black-hole cap: an event does not absorb unbounded unrelated stories automatically. */
const MAX_EVENT_STORIES = 12;
const MAX_CANDIDATES = 5;

const line = (s: { headline: string; summary: string | null; sortAt: string }) =>
  `${s.headline} | ${(s.summary ?? "").slice(0, 220)} | ${s.sortAt}`;

export async function groupStory(ctx: Omit<CallContext, "promptVersion">, storyId: string): Promise<string | null> {
  const { sql } = ctx;
  const [story] = await sql<Candidate[]>`
    SELECT id, source_id, headline, summary, sort_at, event_id, fact, upstream_revision, grouping_pending FROM content.stories WHERE id = ${storyId} AND status <> 'retracted'`;
  if (!story || (story.eventId && !story.groupingPending)) return story?.eventId ?? null;

  // Pass 1: FTS lexeme overlap over the headline (any shared term recalls a candidate).
  const ftsCandidates = await sql<Candidate[]>`
    WITH q AS (SELECT replace(plainto_tsquery('portuguese', ${story.headline})::text, '&', '|') AS t)
    SELECT c.id, c.source_id, c.headline, c.summary, c.sort_at, c.event_id, c.fact, c.upstream_revision, c.grouping_pending
    FROM content.stories c, q
    WHERE q.t <> '' AND c.id <> ${story.id} AND c.status IN ('published', 'under_review')
      AND c.search @@ q.t::tsquery
      AND c.sort_at BETWEEN ${story.sortAt}::timestamptz - make_interval(days => ${RECALL_DAYS})
                        AND ${story.sortAt}::timestamptz + make_interval(days => ${RECALL_DAYS})
    ORDER BY ts_rank(c.search, q.t::tsquery) DESC, c.sort_at DESC, c.id LIMIT ${MAX_CANDIDATES}`;

  // Give strong entity matches a chance even if every FTS slot is taken.
  const entities = (c: Candidate) =>
    extractEntities([c.headline, c.summary?.slice(0, 240), c.fact?.subject, c.fact?.product].join(" "));
  const own = entities(story);
  const recent =
    own.size >= 2 || story.fact
      ? await sql<Candidate[]>`
    SELECT c.id, c.source_id, c.headline, c.summary, c.sort_at, c.event_id, c.fact, c.upstream_revision, c.grouping_pending
    FROM content.stories c WHERE c.id <> ${story.id} AND c.status IN ('published','under_review')
    AND c.sort_at BETWEEN ${story.sortAt}::timestamptz - make_interval(days => ${RECALL_DAYS})
                      AND ${story.sortAt}::timestamptz + make_interval(days => ${RECALL_DAYS})
    ORDER BY c.sort_at DESC, c.id LIMIT 60`
      : [];
  const hits = recent
    .map((c) => {
      const other = entities(c);
      const overlap = entityOverlap(own, other);
      return {
        c,
        rank: sameProduct(story.fact, c.fact)
          ? 2
          : c.sourceId !== story.sourceId && sharedEntities(own, other).length >= 2 && overlap >= 0.4
            ? overlap
            : 0,
      };
    })
    .filter((h) => h.rank > 0)
    .sort((a, b) => b.rank - a.rank);
  const pool = new Map<string, Candidate>();
  for (let j = 0; j < MAX_CANDIDATES; j++) {
    const byEntity = hits[j]?.c,
      byText = ftsCandidates[j];
    if (byEntity) pool.set(byEntity.id, byEntity);
    if (byText) pool.set(byText.id, byText);
  }
  // Only match directly on a complete release identity and the same headline.
  // A shared topic or a missing version/date always goes to adjudication.
  const exact = [...pool.values()].find(
    (c) =>
      story.fact?.action === "release" &&
      c.fact?.action === "release" &&
      sameProduct(story.fact, c.fact) &&
      story.fact.date &&
      story.fact.date === c.fact.date &&
      story.fact.version &&
      story.fact.version === c.fact.version &&
      story.headline === c.headline,
  );
  const rejected = [...pool.values()].filter((c) => conflictingReleases(story.fact, c.fact));
  const candidates = [...pool.values()].filter((c) => !rejected.includes(c)).slice(0, MAX_CANDIDATES);

  // Headlines and summaries were written by the model from source text: still fenced as untrusted.
  const user = [
    "Notícia nova:",
    untrusted(
      [`Título: ${story.headline}`, `Resumo: ${story.summary ?? "(sem resumo)"}`, `Data: ${story.sortAt}`].join("\n"),
    ),
    "",
    "Candidatas:",
    untrusted(candidates.map((c, i) => `C${i + 1} | ${line(c)}`).join("\n")),
  ].join("\n");
  const { decisions } =
    exact || candidates.length === 0
      ? { decisions: [] }
      : await callModel({ ...ctx, promptVersion: PROMPT_VERSION }, story.id, "group", user);

  const judged = decisions
    .map((d) => ({ ...d, candidate: candidates[Number(d.id.slice(1)) - 1] }))
    .filter((d): d is typeof d & { candidate: Candidate } => d.candidate !== undefined);
  if (exact) judged.push({ candidate: exact, id: exact.id, confidence: 1, relation: "SAME_OCCURRENCE" });
  for (const candidate of rejected) judged.push({ candidate, id: candidate.id, confidence: 1, relation: "UNRELATED" });
  const attachable = judged
    .filter(
      (d) => (d.relation === "SAME_OCCURRENCE" || d.relation === "SAME_STORY") && d.confidence >= GROUP_MIN_CONFIDENCE,
    )
    .sort(
      (a, b) =>
        Number(b.relation === "SAME_OCCURRENCE") - Number(a.relation === "SAME_OCCURRENCE") ||
        b.confidence - a.confidence,
    );
  const target = attachable[0]?.candidate;

  return sql.begin(async (tx) => {
    // Recheck membership and revision after the paid work. A stale result
    // leaves the pending flag intact for the next run.
    await tx`SELECT pg_advisory_xact_lock(4201103)`;
    const [current] = await tx`SELECT id FROM content.stories WHERE id=${story.id}
      AND upstream_revision=${story.upstreamRevision} AND status <> 'retracted'
      AND event_id IS NOT DISTINCT FROM ${story.eventId}::uuid FOR UPDATE`;
    if (!current) return null;
    let resolvedTarget: Candidate | undefined = target;
    if (target) {
      const [latest] = await tx<{ eventId: string | null }[]>`SELECT event_id FROM content.stories WHERE id=${target.id}
        AND upstream_revision=${target.upstreamRevision} AND status <> 'retracted' FOR UPDATE`;
      if (!latest) return null;
      resolvedTarget = { ...target, eventId: latest.eventId };
    }
    if (resolvedTarget?.eventId) {
      const members = await tx<
        { fact: Fact }[]
      >`SELECT fact FROM content.stories WHERE event_id = ${resolvedTarget.eventId}
        AND id<>${story.id} AND status <> 'retracted'`;
      if (members.length >= MAX_EVENT_STORIES || members.some((m) => conflictingReleases(story.fact, m.fact)))
        resolvedTarget = undefined;
    }

    for (const d of judged) {
      await tx`INSERT INTO content.event_decisions (story_id, candidate_story_id, relation, confidence, attached, model_version, policy_version)
               VALUES (${story.id}, ${d.candidate.id}, ${d.relation}, ${d.confidence}, ${d.candidate.id === resolvedTarget?.id},
                 ${d.candidate === exact ? "rule:exact-release-v1" : rejected.includes(d.candidate) ? "rule:release-version-v1" : ctx.provider.name}, ${PROMPT_VERSION})`;
    }
    await tx`UPDATE content.stories SET grouping_pending=false WHERE id=${story.id}`;
    if (story.eventId) {
      if (resolvedTarget?.eventId === story.eventId) return story.eventId;
      await tx`UPDATE content.stories SET event_id=NULL WHERE id=${story.id}`;
      await tx`INSERT INTO content.story_history(story_id,change,snapshot) VALUES (${story.id},'ungrouped',${tx.json({ eventId: story.eventId })})`;
      await tx`UPDATE content.events SET last_updated_at=now(),heat_score=(SELECT count(DISTINCT source_id)
        FROM content.stories WHERE event_id=${story.eventId} AND status='published') WHERE id=${story.eventId}`;
    }
    if (!resolvedTarget) return null;
    let eventId = resolvedTarget.eventId;
    if (!eventId) {
      // Kept for the audit trail: the coverage that came first may still be in review, so readers get the name from
      // the coverage they may see (content/stories.ts), never this column.
      const first = Date.parse(resolvedTarget.sortAt) <= Date.parse(story.sortAt) ? resolvedTarget : story;
      const [created] = await tx<
        { id: string }[]
      >`INSERT INTO content.events (title) VALUES (${first.headline}) RETURNING id`;
      eventId = created?.id ?? null;
      await tx`UPDATE content.stories SET event_id = ${eventId} WHERE id = ${resolvedTarget.id}`;
      await tx`INSERT INTO content.story_history (story_id, change, snapshot) VALUES (${resolvedTarget.id}, 'grouped', ${tx.json({ eventId })})`;
    }
    await tx`UPDATE content.stories SET event_id = ${eventId} WHERE id = ${story.id}`;
    await tx`INSERT INTO content.story_history (story_id, change, snapshot) VALUES (${story.id}, 'grouped', ${tx.json({ eventId, with: resolvedTarget.id })})`;
    // Heat = distinct sources covering this event (mirrors of the same URL do not count).
    await tx`UPDATE content.events e SET last_updated_at = now(),
               heat_score = (
                 SELECT count(DISTINCT src)::int FROM (
                   SELECT s.source_id AS src FROM content.stories s WHERE s.event_id = e.id AND s.status = 'published' AND s.source_id IS NOT NULL
                 ) sources
               )
             WHERE e.id = ${eventId}`;
    return eventId;
  });
}
