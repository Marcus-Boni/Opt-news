import assert from "node:assert/strict";
import { canonicalUrl } from "../apps/api/src/content/url-guard.ts";
import { DISAGREEMENT, MAX_AGE_HOURS, THRESHOLDS } from "../apps/api/src/intelligence/prompts.ts";
import { ITEMS, SOURCES } from "./fixtures/feeds.ts";

/** Compares prescribed scores. It makes no inference about score distributions from a live model. */
export function evaluateSecondVote() {
  const seen = new Set<string>();
  let evaluated = 0;
  let skipped = 0;
  const changes = new Map<string, { fixed: string; conditional: string }>();
  for (const source of [...SOURCES].sort((a, b) => a.id.localeCompare(b.id))) {
    const cutoff = THRESHOLDS[source.tier];
    for (const fixture of ITEMS.filter((item) => item.source === source.id)) {
      let url: string;
      try {
        url = canonicalUrl(fixture.url).toString();
      } catch {
        continue;
      }
      if (seen.has(url)) continue;
      seen.add(url);
      if ((fixture.ageHours ?? 0) > MAX_AGE_HOURS || fixture.prefilter === "BLOCK") continue;
      const [a, b] = fixture.scores;
      if ([a, b].some((n) => !Number.isInteger(n) || n < 0 || n > 100)) continue;
      const verdict = (second: number) => {
        if (a + second < 2 * cutoff) return "not_selected";
        return fixture.ageHours === null || Math.abs(a - second) >= DISAGREEMENT ? "under_review" : "published";
      };
      const skip = Math.abs(a - cutoff) > 12;
      const fixed = verdict(b);
      const conditional = verdict(skip ? a : b);
      if (skip) skipped++;
      evaluated++;
      if (fixed !== conditional) changes.set(fixture.id, { fixed, conditional });
    }
  }
  // This gate preserves a counterexample against enabling the optimization in production.
  assert.deepEqual(changes.get("fx-rumor"), { fixed: "under_review", conditional: "published" });
  return { evaluated, fixed: evaluated * 2, conditional: evaluated * 2 - skipped, changed: changes.size };
}

type Vector = Float32Array<ArrayBuffer> | Int8Array<ArrayBuffer>;
type IndexedVector = { vector: Vector; norm: number };
function index(vector: Vector): IndexedVector {
  return { vector, norm: Math.hypot(...vector) };
}
function quantize(v: Float32Array<ArrayBuffer>) {
  const peak = Math.max(...v.map(Math.abs));
  return Int8Array.from(v, (value) => Math.round((127 * value) / peak));
}
function cosine(a: IndexedVector, b: IndexedVector): number {
  let dot = 0;
  for (const [i, value] of a.vector.entries()) dot += value * (b.vector[i] ?? 0);
  return dot / (a.norm * b.norm);
}
function topFive(query: IndexedVector, indexed: IndexedVector[]) {
  return indexed
    .map((value, id) => ({ id, similarity: cosine(query, value) }))
    .sort((a, b) => b.similarity - a.similarity || a.id - b.id)
    .slice(0, 5)
    .map(({ id }) => id);
}

/** Compares retrieval and raw payload size on seeded, correlated synthetic vectors. */
export function evaluateCompactVectors() {
  let state = 17;
  const sample = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000 - 0.5;
  };
  const dimension = 256;
  const randomVector = () => Float32Array.from({ length: dimension }, sample);
  const centers = Array.from({ length: 8 }, randomVector);
  const around = (center: Float32Array<ArrayBuffer>) => center.map((value) => value + sample() * 0.55);
  const corpus = centers.flatMap((center) => Array.from({ length: 32 }, () => around(center)));
  const queries = centers.flatMap((center) => Array.from({ length: 4 }, () => around(center)));
  const indexedFloat = corpus.map(index);
  const indexedInt8 = corpus.map((v) => index(quantize(v)));
  let retained = 0;
  for (const query of queries) {
    const exact = new Set(topFive(index(query), indexedFloat));
    retained += topFive(index(quantize(query)), indexedInt8).filter((id) => exact.has(id)).length;
  }
  const recallAt5 = retained / (queries.length * 5);
  const floatBytes = corpus.length * dimension * Float32Array.BYTES_PER_ELEMENT;
  const int8Bytes = corpus.length * dimension * Int8Array.BYTES_PER_ELEMENT;
  assert.ok(recallAt5 >= 0.95, `synthetic INT8 recall@5 ${recallAt5} below 0.95`);
  return { corpus: corpus.length, queries: queries.length, dimension, recallAt5, floatBytes, int8Bytes };
}
