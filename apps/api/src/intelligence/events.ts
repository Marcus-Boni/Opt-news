// N-06: groups a new story with recent coverage of the same occurrence (or its direct follow-ups), following AIHOT
// events/recall.ts + group.ts (MIT, see NOTICE) + entity-overlap recall & black-hole guard (ADR-0019):
// recall candidates of the last two weeks by FTS overlap OR shared technical entities across distinct sources,
// let the model judge each relation, and attach only on a confident SAME_OCCURRENCE/SAME_STORY.
import { type CallContext, callModel } from "./model.ts";
import { entityOverlap, extractEntities, sharedEntities } from "./entities.ts";
import { GROUP_MIN_CONFIDENCE, PROMPT_VERSION, RECALL_DAYS, untrusted } from "./prompts.ts";

interface Candidate {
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
    SELECT id, source_id, headline, summary, sort_at, event_id FROM content.stories WHERE id = ${storyId}`;
  if (!story || story.eventId) return story?.eventId ?? null;

  // Pass 1: FTS lexeme overlap over the headline (any shared term recalls a candidate).
  const ftsCandidates = await sql<Candidate[]>`
    WITH q AS (SELECT replace(plainto_tsquery('portuguese', ${story.headline})::text, '&', '|') AS t)
    SELECT c.id, c.source_id, c.headline, c.summary, c.sort_at, c.event_id
    FROM content.stories c, q
    WHERE q.t <> '' AND c.id <> ${story.id} AND c.status IN ('published', 'under_review')
      AND c.search @@ q.t::tsquery
      AND c.sort_at BETWEEN ${story.sortAt}::timestamptz - make_interval(days => ${RECALL_DAYS})
                        AND ${story.sortAt}::timestamptz + make_interval(days => ${RECALL_DAYS})
    ORDER BY ts_rank(c.search, q.t::tsquery) DESC, c.sort_at DESC LIMIT ${MAX_CANDIDATES}`;

  const candidates: Candidate[] = [...ftsCandidates];
  const seenIds = new Set(candidates.map((c) => c.id));

  // Pass 2 (ADR-0019): cross-source technical entity overlap catches rephrased coverage of the same occurrence.
  if (candidates.length < MAX_CANDIDATES) {
    const storyEntities = extractEntities(`${story.headline} ${(story.summary ?? "").slice(0, 240)}`);
    if (storyEntities.size >= 2) {
      const recent = await sql<Candidate[]>`
        SELECT c.id, c.source_id, c.headline, c.summary, c.sort_at, c.event_id
        FROM content.stories c
        WHERE c.id <> ${story.id} AND c.status IN ('published', 'under_review')
          AND c.sort_at BETWEEN ${story.sortAt}::timestamptz - make_interval(days => ${RECALL_DAYS})
                            AND ${story.sortAt}::timestamptz + make_interval(days => ${RECALL_DAYS})
        ORDER BY c.sort_at DESC LIMIT 60`;
      const rankedByEntity = recent
        .filter((c) => !seenIds.has(c.id) && (!story.sourceId || c.sourceId !== story.sourceId))
        .map((c) => {
          const other = extractEntities(`${c.headline} ${(c.summary ?? "").slice(0, 240)}`);
          const shared = sharedEntities(storyEntities, other);
          return { candidate: c, sharedCount: shared.length, overlap: entityOverlap(storyEntities, other) };
        })
        .filter((r) => r.sharedCount >= 2 && r.overlap >= 0.4)
        .sort((a, b) => b.sharedCount - a.sharedCount || b.overlap - a.overlap);

      for (const hit of rankedByEntity) {
        if (candidates.length >= MAX_CANDIDATES) break;
        candidates.push(hit.candidate);
        seenIds.add(hit.candidate.id);
      }
    }
  }

  if (candidates.length === 0) return null;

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
  const { decisions } = await callModel({ ...ctx, promptVersion: PROMPT_VERSION }, story.id, "group", user);

  const judged = decisions
    .map((d) => ({ ...d, candidate: candidates[Number(d.id.slice(1)) - 1] }))
    .filter((d): d is typeof d & { candidate: Candidate } => d.candidate !== undefined);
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
    let resolvedTarget: Candidate | undefined = target;
    if (resolvedTarget?.eventId) {
      const [cap] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM content.stories WHERE event_id = ${resolvedTarget.eventId} AND status <> 'retracted'`;
      if ((cap?.n ?? 0) >= MAX_EVENT_STORIES) resolvedTarget = undefined;
    }

    for (const d of judged) {
      await tx`INSERT INTO content.event_decisions (story_id, candidate_story_id, relation, confidence, attached, model_version, policy_version)
               VALUES (${story.id}, ${d.candidate.id}, ${d.relation}, ${d.confidence}, ${d.candidate.id === resolvedTarget?.id},
                 ${ctx.provider.name}, ${PROMPT_VERSION})`;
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
    // Heat = distinct sources covering this event (including extra canonical URL sightings).
    await tx`UPDATE content.events e SET last_updated_at = now(),
               heat_score = (
                 SELECT count(DISTINCT src)::int FROM (
                   SELECT s.source_id AS src FROM content.stories s WHERE s.event_id = e.id AND s.status <> 'retracted' AND s.source_id IS NOT NULL
                   UNION
                   SELECT sg.source_id AS src FROM content.story_sightings sg JOIN content.stories s ON s.id = sg.story_id
                   WHERE s.event_id = e.id AND s.status <> 'retracted'
                 ) sources
               )
             WHERE e.id = ${eventId}`;
    return eventId;
  });
}
