// 7/14/30-day intelligence ranking: confidence floor with honest empty state, temporal decay velocity,
// MMR story diversity, evidence confidence badges and period-over-period topic deltas (E-002, N-07, NX-13, ADR-0019).
import type { EvidenceSignal, TopicDelta } from "@optnews/contracts";
import { tokenSimilarity, titleTokens } from "./entities.ts";

/** Objective confidence classification shown on stories and radar cards (X-05). */
export function evidenceSignal(sourcesCount: number, editorialScore: number | null): EvidenceSignal {
  const count = Math.max(1, Math.trunc(sourcesCount));
  if (count >= 2) return { sourcesCount: count, confidence: "corroborated" };
  if (editorialScore !== null && editorialScore < 65) return { sourcesCount: count, confidence: "thin_evidence" };
  return { sourcesCount: count, confidence: "single_source" };
}

export interface RankableStory {
  id: string;
  headline: string;
  sourceId: string | null;
  editorialScore: number | null;
  sortAt: string;
  distinctSources: number;
  internalActivity: number;
  inWindow: boolean;
}

/**
 * Absolute confidence floor evaluated BEFORE relative ranking (prevents ranking noise in quiet periods).
 * Clears via independent multi-source corroboration OR strong editorial score / team signal.
 */
export const FLOOR_MIN_SOURCES = 2;
export const FLOOR_SINGLE_SOURCE_SCORE = 70;
export const FLOOR_INTERNAL_ACTIVITY_SCORE = 62;

export function passesConfidenceFloor(
  item: Pick<RankableStory, "distinctSources" | "editorialScore" | "internalActivity" | "inWindow">,
): boolean {
  if (!item.inWindow) return false;
  if (item.distinctSources >= FLOOR_MIN_SOURCES) return true;
  const score = item.editorialScore ?? 0;
  if (score >= FLOOR_SINGLE_SOURCE_SCORE) return true;
  if (item.internalActivity > 0 && score >= FLOOR_INTERNAL_ACTIVITY_SCORE) return true;
  return false;
}

/**
 * Editorial velocity score over a sliding window (7/14/30 days):
 * combines editorial priority, independent cross-source corroboration and internal team engagement,
 * weighted by recency `1 / sqrt(ageDays + 1)` with a first-week boost.
 */
export function velocityScore(
  item: Pick<RankableStory, "editorialScore" | "distinctSources" | "internalActivity" | "sortAt">,
  asOfMs = Date.now(),
): number {
  const base = item.editorialScore ?? 55;
  const parsed = Date.parse(item.sortAt);
  const ageDays = Number.isFinite(parsed) ? Math.max(0, (asOfMs - parsed) / 86_400_000) : 30;
  let recency = 1 / Math.sqrt(ageDays + 1);
  if (ageDays < 7) recency *= 1.35;
  const corroboration = 1 + 0.25 * Math.max(0, item.distinctSources - 1);
  const teamBoost = 1 + Math.min(0.25, item.internalActivity * 0.05);
  return Math.round(base * corroboration * teamBoost * recency * 10) / 10;
}

export interface DiversifyOptions {
  limit: number;
  maxPerSource?: number;
  /** Max near-duplicate headline stories allowed in the top window (MMR story cap). */
  storyCap?: number;
  nearDuplicateSimilarity?: number;
  duplicatePenalty?: number;
}

/**
 * MMR + source-cap + story-cap reordering with strict window partitioning:
 * out-of-window items never outrank in-window items, and similar headlines share a single story cap.
 */
export function diversifyStories<T extends RankableStory & { velocity: number }>(
  candidates: readonly T[],
  options: DiversifyOptions,
): T[] {
  const { limit, maxPerSource = 3, storyCap = 2, nearDuplicateSimilarity = 0.35, duplicatePenalty = 0.6 } = options;
  if (candidates.length === 0 || limit <= 0) return [];

  // Partition in-window ahead of out-of-window, sorted by velocity desc.
  const ordered = [...candidates].sort((a, b) => {
    if (a.inWindow !== b.inWindow) return a.inWindow ? -1 : 1;
    return b.velocity - a.velocity || Date.parse(b.sortAt) - Date.parse(a.sortAt) || a.id.localeCompare(b.id);
  });

  // The chosen prefix grows by exactly one item per iteration. Keep each
  // candidate's maximum and matching groups instead of rescanning that prefix.
  const remaining = ordered.map((item) => ({
    item,
    tokens: titleTokens(item.headline),
    maxSim: 0,
    matched: new Set<number>(),
  }));

  const chosen: T[] = [];
  const sourceCounts = new Map<string, number>();

  const groupCounts = new Map<number, number>();
  let nextGroup = 1;

  while (remaining.length > 0 && chosen.length < limit) {
    let bestIdx = -1;
    let bestAdjusted = -Infinity;
    let bestInWindow = false;
    let bestMatchedGroups: number[] = [];

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];
      if (!candidate) continue;
      const { item: c, maxSim, matched } = candidate;
      if (c.sourceId && (sourceCounts.get(c.sourceId) ?? 0) >= maxPerSource) continue;
      const existingInStories = [...matched].reduce((n, g) => n + (groupCounts.get(g) ?? 0), 0);
      if (1 + existingInStories > storyCap) continue;

      const penalty = maxSim >= nearDuplicateSimilarity ? 1 - duplicatePenalty * maxSim : 1;
      const adjusted = c.velocity * penalty;
      // Strict window partition: never pick an out-of-window item while any in-window item is eligible.
      if (bestIdx === -1 || (c.inWindow && !bestInWindow) || (c.inWindow === bestInWindow && adjusted > bestAdjusted)) {
        bestIdx = i;
        bestAdjusted = adjusted;
        bestInWindow = c.inWindow;
        bestMatchedGroups = [...matched];
      }
    }

    if (bestIdx === -1) break;
    const [selected] = remaining.splice(bestIdx, 1);
    const picked = selected?.item;
    if (!picked || !selected) break;
    chosen.push(picked);
    if (picked.sourceId) sourceCounts.set(picked.sourceId, (sourceCounts.get(picked.sourceId) ?? 0) + 1);
    const groupId = bestMatchedGroups[0] ?? nextGroup++;
    if (chosen.length < limit)
      for (const candidate of remaining) {
        const sim = tokenSimilarity(candidate.tokens, selected.tokens);
        candidate.maxSim = Math.max(candidate.maxSim, sim);
        if (sim >= nearDuplicateSimilarity) candidate.matched.add(groupId);
      }
    groupCounts.set(groupId, (groupCounts.get(groupId) ?? 0) + 1);
  }

  return chosen;
}

/** Computes period-over-period topic acceleration (e.g. last 7d vs previous 7d, or last 30d vs previous 30d). */
export function computeTopicDeltas(
  current: ReadonlyMap<string, number>,
  previous: ReadonlyMap<string, number>,
  labels: ReadonlyMap<string, string>,
  limit = 8,
): TopicDelta[] {
  const topics = new Set([...current.keys(), ...previous.keys()]);
  const deltas: TopicDelta[] = [];
  for (const topic of topics) {
    const cur = current.get(topic) ?? 0;
    const prev = previous.get(topic) ?? 0;
    if (cur === 0 && prev === 0) continue;
    let changePct: number;
    let direction: TopicDelta["direction"];
    if (prev === 0 && cur > 0) {
      changePct = 100;
      direction = "new";
    } else if (cur === prev) {
      changePct = 0;
      direction = "flat";
    } else {
      changePct = Math.round(((cur - prev) / prev) * 1000) / 10;
      direction = cur > prev ? "up" : "down";
    }
    deltas.push({
      topic,
      label: labels.get(topic) ?? topic,
      currentCount: cur,
      previousCount: prev,
      changePct,
      direction,
    });
  }
  return deltas
    .sort((a, b) => b.currentCount - a.currentCount || b.changePct - a.changePct || a.topic.localeCompare(b.topic))
    .slice(0, limit);
}

/**
 * Evaluates a list of scored candidates against the absolute confidence floor, returning solid items or an honest
 * `nothing_solid` outcome naming the strongest sub-floor weak signal.
 */
export function applyConfidenceFloor<T extends RankableStory & { velocity: number }>(
  items: readonly T[],
): { outcome: "ok" | "nothing_solid"; solid: T[]; weakSignal: string | null } {
  const solid: T[] = [];
  let bestWeak: T | null = null;
  for (const item of items) {
    if (passesConfidenceFloor(item)) {
      solid.push(item);
    } else if (item.inWindow && (!bestWeak || item.velocity > bestWeak.velocity)) {
      bestWeak = item;
    }
  }
  if (solid.length > 0) return { outcome: "ok", solid, weakSignal: null };
  return { outcome: "nothing_solid", solid: [], weakSignal: bestWeak?.headline ?? null };
}
