// Acontecimento (N-06): every readable coverage of one occurrence, oldest first.
// Briefing (N-07 / NX-13): daily, weekly (7d) and monthly (30d) editions with grounded overview,
// executive/technical registers, topic acceleration deltas and honest empty state.
import type { Briefing, BriefingKind } from "@optnews/contracts";
import { TriangleAlert } from "lucide-react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Link } from "@/link";
import { cn } from "@/lib/utils";
import { useApi } from "../api.ts";
import { BRIEFING_KIND_LABEL, formatDateTime, formatPeriodKey, plural } from "../format.ts";
import { StoryRow, useTopics } from "../story-card.tsx";
import { AiTag, Async, Empty, NextStep, Page, Section, SELECTED } from "../ui.tsx";

export function EventPage() {
  const { id = "" } = useParams();
  const { label } = useTopics();
  const event = useApi("getEvent", { params: { id } });
  return (
    <Async q={event} what="o acontecimento" lines={6} shape="article">
      {(ev) => (
        <Page
          title={ev.title}
          crumbs={[{ to: "/explorar", label: "Explorar" }]}
          subtitle={`Acontecimento · ${plural(ev.stories.length, "cobertura", "coberturas")} · atualizado em ${formatDateTime(ev.lastUpdatedAt)}`}
        >
          <p data-reveal className="mb-8 max-w-[68ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
            Notícias de fontes diferentes sobre a mesma ocorrência ou seus desdobramentos diretos, agrupadas pela
            curadoria automática. Cada uma mantém sua própria fonte, data e discussão.
          </p>
          <Section title="Linha do tempo" className="max-w-3xl">
            <ol className="flex flex-col">
              {ev.stories.map((s, i) => (
                <li key={s.id} className="relative grid grid-cols-[1rem_minmax(0,1fr)] gap-x-4">
                  {/* The rail: the first coverage (where the occurrence surfaced) carries the brand dot. */}
                  <span aria-hidden="true" className="relative flex justify-center">
                    {/* An orange thread links the coverages as the scroll reaches them (CSS, `.thread`). */}
                    {i < ev.stories.length - 1 && (
                      <span className="absolute top-3 -bottom-1 w-0.5 rounded-full bg-border">
                        <span className="thread absolute inset-0 rounded-full bg-brand" />
                      </span>
                    )}
                    <span
                      className={cn(
                        "relative mt-1 size-2.5 rounded-full ring-4 ring-background",
                        i === 0 ? "bg-brand" : "thread-dot bg-brand",
                      )}
                    />
                  </span>
                  <div className="min-w-0 pb-7">
                    <StoryRow story={s} topicLabel={label} inEvent />
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </Page>
      )}
    </Async>
  );
}

/** The overview block shared by the home panel and the briefing page. */
export function BriefingOverview({ briefing }: { briefing: Briefing }) {
  if (briefing.overview) {
    return (
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <AiTag>Panorama gerado por IA a partir das notícias listadas</AiTag>
          <p className="max-w-[68ch] text-lg leading-relaxed text-foreground">{briefing.overview}</p>
        </div>
        {(briefing.meta.executiveSummary || briefing.meta.technicalHighlights.length > 0) && (
          <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
            {briefing.meta.executiveSummary && (
              <div className="rounded-2xl bg-ai-soft/60 px-5 py-4 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ai)_20%,transparent)]">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Visão executiva</h2>
                  <AiTag />
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">{briefing.meta.executiveSummary}</p>
              </div>
            )}
            {briefing.meta.technicalHighlights.length > 0 && (
              <div className="rounded-2xl bg-ai-soft/60 px-5 py-4 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ai)_20%,transparent)]">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold">Destaques técnicos</h2>
                  <AiTag />
                </div>
                <ul className="flex flex-col gap-1.5 text-sm leading-relaxed text-muted-foreground">
                  {briefing.meta.technicalHighlights.map((h) => (
                    <li key={h} className="before:mr-1.5 before:text-ai before:content-['·']">
                      {h}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
  if (briefing.overviewWithdrawn) {
    return (
      <Alert variant="warning">
        <TriangleAlert />
        <AlertDescription className="text-current">
          O panorama deste briefing foi retirado porque uma das notícias que ele resumia saiu do ar. A lista abaixo está
          atualizada.
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

function inferKind(date: string, queryKind: string | null): BriefingKind {
  if (/^\d{4}-W\d{2}$/.test(date)) return "weekly";
  if (/^\d{4}-\d{2}$/.test(date)) return "monthly";
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return "daily";
  if (queryKind === "weekly" || queryKind === "monthly") return queryKind;
  return "daily";
}

export function BriefingPage() {
  const { date = "latest" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { label } = useTopics();
  const kind = inferKind(date, searchParams.get("tipo"));
  const briefing = useApi("getBriefing", { params: { date }, query: { kind } });
  const history = useApi("listBriefings", { query: { kind } });

  const switchKind = (next: string) => {
    if (!next || next === kind) return;
    navigate(next === "daily" ? "/briefings/latest" : `/briefings/latest?tipo=${next}`);
  };

  const switcher = (
    <ToggleGroup
      type="single"
      variant="outline"
      spacing={0}
      value={kind}
      onValueChange={switchKind}
      aria-label="Periodicidade do briefing"
    >
      {(["daily", "weekly", "monthly"] as const).map((k) => (
        <ToggleGroupItem key={k} value={k} className={`h-9 px-3 ${SELECTED}`}>
          {BRIEFING_KIND_LABEL[k]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );

  return (
    <Async q={briefing} what="o briefing" lines={6} shape="rows">
      {(b) => (
        <Page
          title={`Briefing ${BRIEFING_KIND_LABEL[b.kind]?.toLowerCase() ?? ""} · ${formatPeriodKey(b.kind, b.date)}`}
          crumbs={[{ to: "/", label: "Início" }]}
          subtitle={`Gerado em ${formatDateTime(b.generatedAt)} · ${plural(b.meta.distinctSources, "fonte distinta", "fontes distintas")} · ${plural(b.meta.multiSourceEvents, "acontecimento multi-fonte", "acontecimentos multi-fonte")}`}
          actions={switcher}
          rail={
            <>
              {b.meta.topicDeltas.length > 0 && (
                <Section title="Temas no período">
                  <ul className="flex flex-col gap-2 text-sm">
                    {b.meta.topicDeltas.slice(0, 6).map((d) => (
                      <li key={d.topic} className="flex items-center justify-between gap-2">
                        <Link
                          to={`/radar?tema=${encodeURIComponent(d.topic)}&dias=${b.meta.windowDays <= 7 ? 7 : 30}`}
                          className="min-w-0 truncate text-foreground hover:text-brand-text hover:underline"
                        >
                          {d.label}
                        </Link>
                        <Badge
                          variant={d.direction === "up" || d.direction === "new" ? "success" : "secondary"}
                          className="tabular shrink-0"
                        >
                          {d.currentCount}
                          {d.direction === "new"
                            ? " · novo"
                            : d.changePct !== 0
                              ? ` (${d.changePct > 0 ? "+" : ""}${Math.round(d.changePct)}%)`
                              : ""}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              <Section title="Edições anteriores">
                <Async q={history} what="as edições" lines={4}>
                  {(list) => (
                    <ul className="-mx-2 flex flex-col gap-0.5">
                      {list.map((h) => {
                        const current = h.date === b.date && h.kind === b.kind;
                        return (
                          <li key={`${h.kind}-${h.date}`}>
                            <Link
                              to={`/briefings/${h.date}${h.kind === "daily" ? "" : `?tipo=${h.kind}`}`}
                              aria-current={current ? "page" : undefined}
                              className={cn(
                                "flex items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted",
                                current && "bg-brand-soft font-semibold text-brand-text hover:bg-brand-soft",
                              )}
                            >
                              <span className="min-w-0 truncate">{formatPeriodKey(h.kind, h.date)}</span>
                              <span className="tabular shrink-0 text-xs font-normal text-muted-foreground">
                                {plural(h.items, "notícia", "notícias")}
                              </span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Async>
              </Section>
            </>
          }
        >
          <div data-reveal className="mb-10">
            <BriefingOverview briefing={b} />
          </div>
          {b.meta.confidenceFloor === "nothing_solid" ? (
            <Empty action={<NextStep to="/radar">Abrir Radar 30 dias</NextStep>}>
              Nenhuma notícia atingiu o piso mínimo de confiança neste período. Preferimos um estado vazio honesto a
              preencher o briefing com ruído.
              {b.meta.weakSignal && (
                <span className="mt-2 block text-foreground">Sinal fraco mais próximo: “{b.meta.weakSignal}”.</span>
              )}
            </Empty>
          ) : (
            <div className="flex max-w-3xl flex-col gap-10">
              {b.sections.map((s) => (
                <Section
                  key={s.label}
                  title={s.label}
                  action={
                    <span className="tabular text-xs text-muted-foreground">
                      {plural(s.stories.length, "notícia", "notícias")}
                    </span>
                  }
                >
                  <div className="flex flex-col">
                    {s.stories.map((story) => (
                      <StoryRow key={story.id} story={story} topicLabel={label} />
                    ))}
                  </div>
                </Section>
              ))}
            </div>
          )}
        </Page>
      )}
    </Async>
  );
}
