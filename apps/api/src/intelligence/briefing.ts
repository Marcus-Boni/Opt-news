// N-07 / NX-13 / ADR-0019: daily, weekly and monthly (30-day) briefings.
// Items, order and sections are decided by rule (one story per event, source cap, MMR diversity and absolute
// confidence floor for period digests); each model-written claim is checked against its one cited item.
import type { BriefingMeta } from "@optnews/contracts";
import { representative } from "../content/stories.ts";
import { type CallContext, callModel } from "./model.ts";
import { BRIEFING_PROMPT_VERSION, untrusted } from "./prompts.ts";
import { applyConfidenceFloor, computeTopicDeltas, diversifyStories, velocityScore } from "./trends.ts";

const MAX_DAILY_ITEMS = 10;
/** Source diversity (docs/14): a prolific source cannot fill the day; its other stories stay in the feed. */
const MAX_DAILY_PER_SOURCE = 3;
// Brazil has had no daylight saving time since 2019, so São Paulo is a fixed UTC−3.
const SP_OFFSET_MS = 3 * 3_600_000;

/** The São Paulo calendar day of an instant, as YYYY-MM-DD. */
export const dayKey = (at: Date) => new Date(at.getTime() - SP_OFFSET_MS).toISOString().slice(0, 10);

/** The São Paulo ISO week key of an instant, as YYYY-Www. */
export function weekKey(at: Date): string {
  const sp = new Date(at.getTime() - SP_OFFSET_MS);
  const d = new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

/** The São Paulo calendar month key of an instant, as YYYY-MM. */
export const monthKey = (at: Date) => new Date(at.getTime() - SP_OFFSET_MS).toISOString().slice(0, 7);

/**
 * Whether written text names only what the items name (port of AIHOT `grounded`, adapted to Portuguese): every word
 * with a digit or an inner capital (GPT-4o, RAG), every capitalised word that does not open a sentence, and every
 * figure of three or more digits or with a decimal or percent must appear in the items' own words.
 */
export function grounded(text: string, corpus: string): boolean {
  const known = corpus.toLowerCase();
  for (const sentence of text.split(/(?<=[.!?;:])\s+/)) {
    const words = sentence.match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*/gu) ?? [];
    for (const [i, raw] of words.entries()) {
      const w = raw.replace(/[.+-]+$/, "");
      const named = /\d/.test(w) || /\p{Lu}/u.test(w.slice(1)) || (i > 0 && /^\p{Lu}/u.test(w));
      if (named && !known.includes(w.toLowerCase())) return false;
    }
  }
  const figures = (text.match(/\d+(?:[.,]\d+)?%?/g) ?? []).filter((f) => f.length >= 3 || /[.,%]/.test(f));
  return figures.every((f) => known.includes(f));
}

interface BriefingClaim {
  ref: string;
  text: string;
}

interface BriefingEvidence {
  storyId: string;
  headline: string;
  excerpt: string;
}

const normalizeLine = (text: string) => text.replace(/\s+/g, " ").trim();
const wordTokens = (text: string) => text.match(/[\p{L}\p{N}]+(?:[.,][\p{L}\p{N}]+)*[+#%]*/gu) ?? [];
const numberTokens = (text: string) => text.match(/[+-]?\d+(?:[.,]\d+)*(?:\s*%)?/g) ?? [];
const SENTENCE_ARTICLES = new Set(["A", "O", "As", "Os", "Um", "Uma", "No", "Na", "Em"]);

/** Lexical guard against mixing evidence across items. It does not check entailment within a source. */
export function citedClaims(claims: readonly BriefingClaim[], evidence: ReadonlyMap<string, BriefingEvidence>) {
  return claims.flatMap(({ ref, text }) => {
    const item = evidence.get(ref);
    if (!item) return [];
    const corpus = `${item.headline} ${item.excerpt}`;
    const knownWords = new Set(wordTokens(corpus).map((word) => word.toLowerCase()));
    const knownNumbers = new Set(numberTokens(corpus).map((number) => number.replace(/\s+/g, "")));
    const knownNames = wordTokens(text).every(
      (word, index) =>
        (index === 0 && SENTENCE_ARTICLES.has(word)) ||
        (!/\p{Lu}/u.test(word) && !/\d/.test(word)) ||
        knownWords.has(word.toLowerCase()),
    );
    const groundedNumbers = numberTokens(text).every((number) => knownNumbers.has(number.replace(/\s+/g, "")));
    return knownNames && groundedNumbers ? [{ storyId: item.storyId, text }] : [];
  });
}

function briefingInput(items: readonly DailyItem[], excerptLimit: number) {
  const evidence = new Map<string, BriefingEvidence>();
  const sections = new Map<string, string[]>();
  for (const [i, item] of items.entries()) {
    const ref = `B${i + 1}`;
    const headline = normalizeLine(item.headline).replaceAll("|", " ");
    const excerpt = normalizeLine(item.summary ?? "").slice(0, excerptLimit);
    const section = item.label ?? "Outros";
    const lines = sections.get(section) ?? [];
    lines.push(`- ${ref} | ${headline} | ${excerpt}`);
    sections.set(section, lines);
    evidence.set(ref, { storyId: item.id, headline, excerpt });
  }
  const user = [...sections].map(([label, lines]) => `[${label}]\n${untrusted(lines.join("\n"))}`).join("\n");
  return { user, evidence };
}

function composeClaims(claims: readonly { text: string }[]): string | null {
  return claims.map(({ text }) => (/[.!?]$/.test(text) ? text : `${text}.`)).join(" ") || null;
}

interface DailyItem {
  id: string;
  sourceId: string | null;
  eventId: string | null;
  headline: string;
  summary: string | null;
  topic: string | null;
  label: string | null;
  distinctSources: number;
}

interface PeriodCandidateRow {
  id: string;
  sourceId: string | null;
  eventId: string | null;
  headline: string;
  summary: string | null;
  topic: string | null;
  label: string | null;
  editorialScore: number | null;
  sortAt: string;
  distinctSources: number;
  internalActivity: number;
}

function periodBounds(
  kind: "weekly" | "monthly",
  key: string,
  now: Date,
): { start: Date; end: Date; windowDays: number } {
  if (kind === "weekly") {
    const match = /^(\d{4})-W(\d{2})$/.exec(key);
    if (!match) throw new Error(`chave semanal inválida: ${key}`);
    const year = Number(match[1]);
    const week = Number(match[2]);
    // ISO week 1 always contains Jan 4; compute Monday 00:00 São Paulo.
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const jan4Day = jan4.getUTCDay() || 7;
    const mondayUtc = new Date(Date.UTC(year, 0, 4 - (jan4Day - 1) + (week - 1) * 7));
    const start = new Date(mondayUtc.getTime() + SP_OFFSET_MS);
    const end = new Date(start.getTime() + 7 * 86_400_000);
    return { start, end, windowDays: 7 };
  }
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) throw new Error(`chave mensal inválida: ${key}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const monthStart = new Date(Date.UTC(year, month - 1, 1) + SP_OFFSET_MS);
  const nextMonthStart = new Date(Date.UTC(year, month, 1) + SP_OFFSET_MS);
  // For the current month, use a rolling 30-day window ending now (or month end for past months) so early days
  // of a month still surface the last 30 days of AI & technology news.
  if (key === monthKey(now)) {
    const end = now;
    const start = new Date(end.getTime() - 30 * 86_400_000);
    return { start, end, windowDays: 30 };
  }
  const days = Math.max(28, Math.round((nextMonthStart.getTime() - monthStart.getTime()) / 86_400_000));
  return { start: monthStart, end: nextMonthStart, windowDays: Math.min(31, days) };
}

async function topicCountsInRange(
  sql: CallContext["sql"],
  start: Date,
  end: Date,
): Promise<{ counts: Map<string, number>; labels: Map<string, string> }> {
  const rows = await sql<{ topic: string; label: string; n: number }[]>`
    SELECT s.topics[1] AS topic, coalesce(t.label, s.topics[1]) AS label, count(*)::int AS n
    FROM content.stories s LEFT JOIN content.topics t ON t.slug = s.topics[1]
    WHERE s.status = 'published' AND s.topics[1] IS NOT NULL
      AND s.sort_at >= ${start.toISOString()}::timestamptz AND s.sort_at < ${end.toISOString()}::timestamptz
      AND ${representative(sql)}
    GROUP BY s.topics[1], t.label`;
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const r of rows) {
    counts.set(r.topic, r.n);
    labels.set(r.topic, r.label);
  }
  return { counts, labels };
}

export async function generateDailyBriefing(
  ctx: Omit<CallContext, "promptVersion">,
  key: string,
  options: { force?: boolean } = {},
): Promise<{ key: string; items: number; overview: boolean } | null> {
  const { sql } = ctx;
  const [existing] = await sql`SELECT 1 FROM content.briefings WHERE kind = 'daily' AND period_key = ${key}`;
  if (existing && !options.force) return null;
  const start = new Date(Date.parse(`${key}T00:00:00Z`) + SP_OFFSET_MS);
  const end = new Date(start.getTime() + 86_400_000);
  const items = await sql<DailyItem[]>`
    SELECT id, source_id, event_id, headline, summary, topic, label, distinct_sources FROM (
      SELECT s.id, s.source_id, s.event_id, s.headline, s.summary, s.topics[1] AS topic, t.label, s.editorial_score, s.sort_at,
        greatest(
          1,
          coalesce((SELECT count(DISTINCT src)::int FROM (
            SELECT es.source_id AS src FROM content.stories es WHERE s.event_id IS NOT NULL AND es.event_id = s.event_id AND es.status = 'published' AND es.source_id IS NOT NULL
            UNION
            SELECT s.source_id AS src WHERE s.source_id IS NOT NULL
          ) u), 1)
        ) AS distinct_sources,
        row_number() OVER (PARTITION BY s.source_id ORDER BY s.editorial_score DESC NULLS LAST, s.sort_at DESC, s.id) AS rank
      FROM content.stories s LEFT JOIN content.topics t ON t.slug = s.topics[1]
      WHERE s.status = 'published' AND s.sort_at >= ${start.toISOString()}::timestamptz AND s.sort_at < ${end.toISOString()}::timestamptz
        AND ${representative(sql)}
    ) ranked
    WHERE rank <= ${MAX_DAILY_PER_SOURCE}
    ORDER BY editorial_score DESC NULLS LAST, sort_at DESC, id LIMIT ${MAX_DAILY_ITEMS}`;
  // A quiet day publishes no empty briefing.
  if (items.length === 0) return null;

  const { user, evidence } = briefingInput(items, 140);
  let overviewClaims: ReturnType<typeof citedClaims> = [];
  try {
    const written = await callModel(
      { ...ctx, promptVersion: BRIEFING_PROMPT_VERSION },
      `briefing:daily:${key}`,
      "briefing",
      user,
    );
    overviewClaims = citedClaims(written.overview, evidence);
  } catch (error) {
    console.error(JSON.stringify({ msg: "briefing overview failed", key, error: String(error) }));
  }
  const overview = composeClaims(overviewClaims);

  const prevStart = new Date(start.getTime() - 86_400_000);
  const [curTopics, prevTopics] = await Promise.all([
    topicCountsInRange(sql, start, end),
    topicCountsInRange(sql, prevStart, start),
  ]);
  const allLabels = new Map([...prevTopics.labels, ...curTopics.labels]);
  const meta: BriefingMeta = {
    windowDays: 1,
    confidenceFloor: "ok",
    weakSignal: null,
    topicDeltas: computeTopicDeltas(curTopics.counts, prevTopics.counts, allLabels, 6),
    executiveSummary: null,
    technicalHighlights: [],
    distinctSources: new Set(items.map((i) => i.sourceId).filter(Boolean)).size,
    multiSourceEvents: items.filter((i) => i.distinctSources >= 2).length,
  };

  const stored = items.map((i) => ({ storyId: i.id, section: i.label ?? "Outros", topic: i.topic }));
  await sql`
    INSERT INTO content.briefings (kind, period_key, overview, items, meta, model_version, policy_version)
    VALUES ('daily', ${key}, ${overview}, ${sql.json(stored)}, ${sql.json({ ...meta, citations: { overview: overviewClaims } })}, ${overview ? ctx.provider.name : null}, ${BRIEFING_PROMPT_VERSION})
    ON CONFLICT (kind, period_key) DO UPDATE SET overview = EXCLUDED.overview, items = EXCLUDED.items,
      meta = EXCLUDED.meta, model_version = EXCLUDED.model_version, policy_version = EXCLUDED.policy_version, generated_at = now()`;
  return { key, items: items.length, overview: overview !== null };
}

/**
 * Generates a weekly (7-day) or monthly (30-day) intelligence briefing (NX-13 / ADR-0019):
 * applies absolute confidence floor + honest empty state, MMR story diversity, period-over-period topic deltas,
 * and strictly grounded executive + technical registers.
 */
export async function generatePeriodBriefing(
  ctx: Omit<CallContext, "promptVersion">,
  kind: "weekly" | "monthly",
  key: string,
  options: { force?: boolean; now?: Date } = {},
): Promise<{
  key: string;
  kind: "weekly" | "monthly";
  items: number;
  outcome: "ok" | "nothing_solid";
  overview: boolean;
} | null> {
  const { sql } = ctx;
  const now = options.now ?? new Date();
  const [existing] = await sql`SELECT 1 FROM content.briefings WHERE kind = ${kind} AND period_key = ${key}`;
  if (existing && !options.force) return null;

  const { start, end, windowDays } = periodBounds(kind, key, now);
  const rows = await sql<PeriodCandidateRow[]>`
    SELECT s.id, s.source_id, s.event_id, s.headline, s.summary, s.topics[1] AS topic, t.label,
      s.editorial_score, s.sort_at,
      greatest(
        1,
        coalesce((SELECT count(DISTINCT src)::int FROM (
          SELECT es.source_id AS src FROM content.stories es WHERE s.event_id IS NOT NULL AND es.event_id = s.event_id AND es.status = 'published' AND es.source_id IS NOT NULL
          UNION
          SELECT s.source_id AS src WHERE s.source_id IS NOT NULL
        ) u), 1)
      ) AS distinct_sources,
      (
        (SELECT count(*)::int FROM community.comments c WHERE c.target_type = 'story' AND c.target_id = s.id AND c.status = 'visible') +
        (SELECT count(*)::int FROM meetups.proposals p WHERE p.origin_story_id = s.id) +
        (SELECT count(DISTINCT l.from_id)::int FROM knowledge.links l WHERE l.to_type = 'story' AND l.to_id = s.id)
      ) AS internal_activity
    FROM content.stories s LEFT JOIN content.topics t ON t.slug = s.topics[1]
    WHERE s.status = 'published'
      AND s.sort_at >= ${start.toISOString()}::timestamptz AND s.sort_at < ${end.toISOString()}::timestamptz
      AND ${representative(sql)}
    ORDER BY s.editorial_score DESC NULLS LAST, s.sort_at DESC, s.id
    LIMIT 120`;

  if (rows.length === 0) return null;

  const scored = rows.map((r) => ({
    ...r,
    inWindow: true,
    velocity: velocityScore(r, end.getTime()),
  }));

  const floored = applyConfidenceFloor(scored);
  const prevStart = new Date(start.getTime() - (end.getTime() - start.getTime()));
  const [curTopics, prevTopics] = await Promise.all([
    topicCountsInRange(sql, start, end),
    topicCountsInRange(sql, prevStart, start),
  ]);
  const allLabels = new Map([...prevTopics.labels, ...curTopics.labels]);
  const topicDeltas = computeTopicDeltas(curTopics.counts, prevTopics.counts, allLabels, 8);

  if (floored.outcome === "nothing_solid") {
    const meta: BriefingMeta = {
      windowDays,
      confidenceFloor: "nothing_solid",
      weakSignal: floored.weakSignal,
      topicDeltas,
      executiveSummary: null,
      technicalHighlights: [],
      distinctSources: new Set(rows.map((r) => r.sourceId).filter(Boolean)).size,
      multiSourceEvents: 0,
    };
    await sql`
      INSERT INTO content.briefings (kind, period_key, overview, items, meta, model_version, policy_version)
      VALUES (${kind}, ${key}, NULL, ${sql.json([])}, ${sql.json(meta as never)}, NULL, ${BRIEFING_PROMPT_VERSION})
      ON CONFLICT (kind, period_key) DO UPDATE SET overview = NULL, items = EXCLUDED.items,
        meta = EXCLUDED.meta, model_version = NULL, policy_version = EXCLUDED.policy_version, generated_at = now()`;
    return { key, kind, items: 0, outcome: "nothing_solid", overview: false };
  }

  const items = diversifyStories(floored.solid, {
    limit: kind === "weekly" ? 15 : 20,
    maxPerSource: kind === "weekly" ? 4 : 5,
    storyCap: 2,
  });

  const { user, evidence } = briefingInput(items, 160);
  let citations: Record<"overview" | "executiveSummary" | "technicalHighlights", ReturnType<typeof citedClaims>> = {
    overview: [],
    executiveSummary: [],
    technicalHighlights: [],
  };

  try {
    const written = await callModel(
      { ...ctx, promptVersion: BRIEFING_PROMPT_VERSION },
      `briefing:${kind}:${key}`,
      "period_briefing",
      `Período: ${kind === "weekly" ? "últimos 7 dias" : "últimos 30 dias"} (${key})\n${user}`,
    );
    citations = {
      overview: citedClaims(written.overview, evidence),
      executiveSummary: citedClaims(written.executiveSummary, evidence),
      technicalHighlights: citedClaims(written.technicalHighlights, evidence),
    };
  } catch (error) {
    console.error(JSON.stringify({ msg: "period briefing synthesis failed", kind, key, error: String(error) }));
  }

  const overview = composeClaims(citations.overview);
  const executiveSummary = composeClaims(citations.executiveSummary);
  const technicalHighlights = citations.technicalHighlights.map(({ text }) => text);
  const meta: BriefingMeta = {
    windowDays,
    confidenceFloor: "ok",
    weakSignal: null,
    topicDeltas,
    executiveSummary,
    technicalHighlights,
    distinctSources: new Set(items.map((i) => i.sourceId).filter(Boolean)).size,
    multiSourceEvents: items.filter((i) => i.distinctSources >= 2).length,
  };
  const stored = items.map((i) => ({ storyId: i.id, section: i.label ?? "Outros", topic: i.topic }));
  const usedModel = overview || executiveSummary || technicalHighlights.length > 0;
  await sql`
    INSERT INTO content.briefings (kind, period_key, overview, items, meta, model_version, policy_version)
    VALUES (${kind}, ${key}, ${overview}, ${sql.json(stored)}, ${sql.json({ ...meta, citations })}, ${usedModel ? ctx.provider.name : null}, ${BRIEFING_PROMPT_VERSION})
    ON CONFLICT (kind, period_key) DO UPDATE SET overview = EXCLUDED.overview, items = EXCLUDED.items,
      meta = EXCLUDED.meta, model_version = EXCLUDED.model_version, policy_version = EXCLUDED.policy_version, generated_at = now()`;
  return { key, kind, items: items.length, outcome: "ok", overview: overview !== null };
}
