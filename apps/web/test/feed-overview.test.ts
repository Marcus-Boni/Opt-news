import assert from "node:assert/strict";
import test from "node:test";
import { feedOverview } from "../src/feed-overview.ts";

const story = (id: string, comments: number, ...topics: string[]) => ({
  id,
  headline: id,
  counts: { comments, proposals: 0, insights: 0 },
  topics,
});

test("topic frequency counts each loaded story once per topic and keeps feed order on ties", () => {
  const items = [story("one", 0, "a", "a", "b"), story("two", 0, "b", "c", "d", "e", "f"), story("three", 0)];
  assert.deepEqual(feedOverview(items).topics, [
    ["b", 2],
    ["a", 1],
    ["c", 1],
    ["d", 1],
    ["e", 1],
  ]);
  assert.deepEqual(feedOverview(items).conversations, []);
});

test("the three busiest conversations are selected without changing the order of the news", () => {
  const items = [story("a", 1), story("b", 3), story("c", 3), story("d", 8), story("e", 0)];
  assert.deepEqual(
    feedOverview(items).conversations.map((s) => s.id),
    ["d", "b", "c"],
  );
  assert.deepEqual(
    items.map((s) => s.id),
    ["a", "b", "c", "d", "e"],
  );
  assert.deepEqual(feedOverview([]), { topics: [], conversations: [] });
});
