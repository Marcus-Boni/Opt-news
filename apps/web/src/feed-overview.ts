import type { StoryCard } from "@optnews/contracts";

/** A snapshot of the loaded pages only. A story can contribute to several topics, once per topic. */
export function feedOverview(stories: Pick<StoryCard, "id" | "headline" | "topics" | "counts">[]) {
  const totals = new Map<string, number>();
  for (const story of stories) {
    for (const topic of new Set(story.topics)) totals.set(topic, (totals.get(topic) ?? 0) + 1);
  }
  return {
    topics: [...totals].sort((a, b) => b[1] - a[1]).slice(0, 5),
    conversations: stories
      .filter((s) => s.counts.comments > 0)
      .sort((a, b) => b.counts.comments - a.counts.comments)
      .slice(0, 3),
  };
}
