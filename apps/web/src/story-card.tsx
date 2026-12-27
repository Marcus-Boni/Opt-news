// A story in a list: source facts first (topic, source, time), the headline, the AI summary marked as such, then what
// the team did with it. The editorial score is the one orange datum on the row.
import type { StoryCard as Story } from "@optnews/contracts";
import { ArrowUpRight, CalendarDays, Layers, Lightbulb, MessageSquare } from "lucide-react";
import { Link } from "@/link";
import { useViewTransitionState } from "react-router";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useApi } from "./api.ts";
import { formatScore, plural } from "./format.ts";
import { AiTag, Dot, Hint, Time } from "./ui.tsx";

/** The taxonomy and a slug → label lookup (falls back to the slug while loading). */
export function useTopics() {
  const topics = useApi("topics");
  const labels = new Map(topics.data?.map((t) => [t.slug, t.label]));
  return { topics, label: (slug: string) => labels.get(slug) ?? slug };
}

export function StatusPill({ status }: { status: Story["status"] }) {
  if (status === "under_review") return <Badge variant="warning">Em revisão editorial</Badge>;
  if (status === "retracted") return <Badge variant="destructive">Retirada</Badge>;
  return null;
}

/** Editorial score as a quiet datum: a neutral number over a hairline meter in brand orange of the same value (0–100), the
 * meaning in its tooltip. */
export function ScoreMark({ score }: { score: number | null }) {
  if (score === null) return null;
  const pct = Math.max(0, Math.min(100, score));
  return (
    <Hint label="Pontuação editorial automática (0–100): prioridade de leitura, não certeza dos fatos">
      <span className="relative z-10 inline-flex h-7 min-w-9 shrink-0 cursor-default flex-col items-stretch justify-center gap-1 rounded-md bg-muted px-1.5 font-mono text-xs leading-none font-medium text-foreground">
        <span className="text-center">
          {formatScore(score)}
          <span className="sr-only"> de 100 de pontuação editorial</span>
        </span>
        <span aria-hidden="true" className="h-0.5 overflow-hidden rounded-full bg-brand/20">
          <span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </span>
      </span>
    </Hint>
  );
}

export function EvidenceBadge({ evidence }: { evidence: Story["evidence"] }) {
  if (evidence.confidence === "corroborated") {
    return (
      <Hint label="Acontecimento coberto por várias fontes. Isso não garante confirmação independente.">
        <Badge variant="success" className="relative z-10 cursor-default">
          {plural(evidence.sourcesCount, "fonte", "fontes")}
        </Badge>
      </Hint>
    );
  }
  if (evidence.confidence === "thin_evidence") {
    return (
      <Hint label="Fonte única com nota próxima ao corte editorial; confira o original antes de citar">
        <Badge variant="warning" className="relative z-10 cursor-default">
          Evidência fraca
        </Badge>
      </Hint>
    );
  }
  return (
    <Hint label="Relatado por uma única fonte até o momento">
      <span className="relative z-10 cursor-default text-muted-foreground">Fonte única</span>
    </Hint>
  );
}

export function StoryRow({
  story,
  topicLabel,
  lead = false,
  inEvent = false,
  compact = false,
  grouped = false,
}: {
  story: Story;
  topicLabel: (slug: string) => string;
  lead?: boolean;
  /** Inside the event page the coverage link would point at the page itself. */
  inEvent?: boolean;
  compact?: boolean;
  grouped?: boolean;
}) {
  const { counts } = story;
  const coverage = !inEvent && story.event && story.event.coverage > 1 ? story.event : null;
  const activity = [
    { n: counts.comments, icon: MessageSquare, anchor: "discussao", one: "comentário", many: "comentários" },
    { n: counts.proposals, icon: CalendarDays, anchor: "caminho", one: "pauta", many: "pautas" },
    { n: counts.insights, icon: Lightbulb, anchor: "caminho", one: "insight", many: "insights" },
  ].filter((a) => a.n > 0);
  const Heading = lead ? "h2" : grouped ? "h4" : "h3";
  // Only the row being opened carries the shared name, so its headline morphs into the story page's title.
  const opening = useViewTransitionState(`/noticias/${story.id}`);
  return (
    // Rows rise as the scroll brings them in (CSS scroll-driven, `data-row-in`); rows already on screen are just there.
    <article
      data-row-in
      data-spotlight={lead ? undefined : "fill"}
      className={cn(
        "group/row relative rounded-xl",
        lead ? "pb-2" : "-mx-4 border-b border-border/60 px-4 last:border-b-0",
        !lead && (compact ? "py-3" : "py-5"),
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <p className="flex min-w-0 flex-wrap items-center wrap-anywhere gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {story.topics[0] && <span className="font-semibold text-foreground/80">{topicLabel(story.topics[0])}</span>}
          {story.topics[0] && <Dot />}
          <span className="font-medium text-foreground/80">{story.source.name}</span>
          <Dot />
          <Time iso={story.originalPublishedAt ?? story.firstSeenAt} />
          <Dot />
          <EvidenceBadge evidence={story.evidence} />
          <StatusPill status={story.status} />
        </p>
        <ScoreMark score={story.editorialScore} />
      </div>
      <Heading
        className={cn(
          "mt-2 font-bold tracking-[-0.025em] wrap-anywhere text-balance text-foreground",
          opening && "vt-story-title",
          compact
            ? "mt-1 text-[1.0625rem] leading-snug font-semibold"
            : lead
              ? "text-[2rem] leading-[1.08] tracking-[-0.035em] sm:text-[2.75rem]"
              : "text-[1.1875rem] leading-snug",
        )}
      >
        <Link
          to={`/noticias/${story.id}`}
          className="decoration-brand decoration-2 underline-offset-4 after:absolute after:inset-0 hover:underline focus-visible:underline"
        >
          {story.headline}
        </Link>
        {!lead && (
          <ArrowUpRight
            aria-hidden="true"
            className="ml-1 inline size-4 -translate-x-1 translate-y-[-1px] text-brand opacity-0 transition-[opacity,transform] duration-200 ease-out group-hover/row:translate-x-0 group-hover/row:opacity-100"
          />
        )}
      </Heading>
      {story.summary && !compact ? (
        <div className="mt-2.5 flex flex-col items-start gap-1.5">
          {story.aiGenerated && <AiTag>Resumo</AiTag>}
          <p
            className={cn(
              "max-w-[68ch] text-muted-foreground",
              lead ? "text-[1.0625rem] leading-relaxed" : "line-clamp-2 text-[0.9375rem] leading-relaxed",
            )}
          >
            {story.summary}
          </p>
        </div>
      ) : story.status === "retracted" ? (
        <p className="mt-2 text-sm text-muted-foreground">Resumo retirado junto com a notícia.</p>
      ) : null}
      {(activity.length > 0 || coverage) && (
        <div className="relative z-10 mt-2 flex flex-wrap items-center gap-x-4 gap-y-0 text-xs text-muted-foreground">
          {coverage && (
            <Link
              to={`/acontecimentos/${coverage.id}`}
              className="inline-flex min-h-9 items-center gap-1.5 font-medium text-brand-text hover:underline"
            >
              <Layers className="size-3.5" aria-hidden="true" />
              {plural(coverage.coverage, "cobertura", "coberturas")} deste acontecimento
            </Link>
          )}
          {activity.map((a) => (
            <Link
              key={a.one}
              to={`/noticias/${story.id}#${a.anchor}`}
              className="tabular inline-flex min-h-9 items-center gap-1.5 hover:text-brand-text hover:underline"
            >
              <a.icon className="size-3.5" aria-hidden="true" />
              {plural(a.n, a.one, a.many)}
            </Link>
          ))}
        </div>
      )}
    </article>
  );
}
