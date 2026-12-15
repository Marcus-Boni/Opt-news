import type { StoryCard } from "@optnews/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, ChartNoAxesColumn, ChevronDown, MessageSquare } from "lucide-react";
import { feedOverview } from "@/feed-overview";
import { plural } from "@/format";
import { Link } from "@/link";
import { Section } from "@/ui";

export function FeedContext({
  items,
  label,
  current,
  select,
}: {
  items: StoryCard[];
  label: (topic: string) => string;
  current: string;
  select: (topic: string) => void;
}) {
  const { topics, conversations } = feedOverview(items);
  const [expanded, setExpanded] = useState(false);
  if (!topics.length && !conversations.length) return null;
  return (
    <aside aria-label="Nesta seleção" className="min-w-0 xl:col-start-2 xl:row-start-1">
      <Button
        type="button"
        variant="ghost"
        className="group w-full justify-start px-0 text-sm xl:hidden"
        aria-controls="contexto-feed"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <ChartNoAxesColumn data-icon="inline-start" aria-hidden="true" />
        {topics.length && conversations.length
          ? "Temas e discussões"
          : topics.length
            ? "Temas em destaque"
            : "Em discussão"}
        <ChevronDown
          aria-hidden="true"
          data-icon="inline-end"
          className="ml-auto transition-transform group-aria-expanded:rotate-180"
        />
      </Button>
      <div
        id="contexto-feed"
        data-rail
        className={`${expanded ? "flex" : "hidden"} flex-col gap-5 max-xl:pt-2 xl:flex`}
      >
        {topics.length > 0 && (
          <Section title="Temas em destaque">
            <p className="-mt-1 mb-2 text-xs leading-relaxed text-muted-foreground">
              {plural(items.length, "notícia carregada", "notícias carregadas")}. Selecione um tema para filtrar.
            </p>
            <ul>
              {topics.map(([slug, count]) => (
                <li key={slug}>
                  <button
                    type="button"
                    aria-pressed={current === slug}
                    className="group/topic flex min-h-12 w-full cursor-pointer flex-col justify-center gap-2 rounded-md py-2 text-left text-sm font-medium transition-colors hover:text-brand-text aria-pressed:text-brand-text"
                    onClick={() => {
                      setExpanded(false);
                      select(current === slug ? "" : slug);
                    }}
                  >
                    <span className="flex w-full items-center justify-between gap-3">
                      <span className="min-w-0 wrap-anywhere">{label(slug)}</span>
                      <span className="tabular font-mono text-xs">{count}</span>
                    </span>
                    <span aria-hidden="true" className="h-1 w-full overflow-hidden rounded-full bg-muted">
                      <span
                        className="block h-full origin-left rounded-full bg-brand/75 transition-[scale,background-color] duration-200 group-hover/topic:bg-brand group-aria-pressed/topic:bg-brand"
                        style={{ scale: `${count / items.length} 1` }}
                      />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {conversations.length > 0 && (
          <Section title="Em discussão">
            <ul className="divide-y divide-border/70">
              {conversations.map((story) => (
                <li key={story.id}>
                  <Link
                    to={`/noticias/${story.id}#discussao`}
                    className="group/discussion block wrap-anywhere py-3 text-sm leading-snug font-semibold hover:text-brand-text"
                  >
                    <span className="line-clamp-3">{story.headline}</span>
                    <span className="mt-2 flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                      <MessageSquare aria-hidden="true" className="size-3.5" />
                      {plural(story.counts.comments, "comentário", "comentários")}
                      <ArrowUpRight
                        aria-hidden="true"
                        className="ml-auto size-4 transition-transform group-hover/discussion:-translate-y-0.5 group-hover/discussion:translate-x-0.5"
                      />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </aside>
  );
}
