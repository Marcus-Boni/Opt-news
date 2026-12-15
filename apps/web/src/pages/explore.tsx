// Explorar: the full feed. One toolbar, one decision per control (filter text, topic, period, order); what is active
// shows as removable chips. Every filter lives in the URL so a view can be shared and the back button works. The
// field filters this feed only; the search page (Busca) covers meetups and insights too.
import type { StoryCard } from "@optnews/contracts";
import { AlignLeft, List, ListFilter, Search, X } from "lucide-react";
import { type CSSProperties, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { IconMotion, SlidersHorizontal } from "@/components/animate-ui/icons";
import { FeedContext } from "@/components/feed-context";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePaged } from "../api.ts";
import { dayHeading, dayKey, plural } from "../format.ts";
import { StoryRow, useTopics } from "../story-card.tsx";
import { Empty, ErrorState, Loading, Page, ProblemNote, SELECTED } from "../ui.tsx";

const PERIOD_DAYS: Record<string, number> = { "24h": 1, "7d": 7, "30d": 30 };
/** Radix Select and ToggleGroup reserve "" for "nothing selected", so "all" needs a value of its own. */
const ALL = "*";
const PERIOD_LABEL: Record<string, string> = {
  "24h": "Últimas 24 horas",
  "7d": "Últimos 7 dias",
  "30d": "Últimos 30 dias",
};

/** Stories grouped by their São Paulo day (published, or first seen when the source gave no date), in feed order. */
function byDay(items: StoryCard[]): [string, StoryCard[]][] {
  const groups = new Map<string, StoryCard[]>();
  for (const s of items) {
    const key = dayKey(s.originalPublishedAt ?? s.firstSeenAt);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups];
}

export function Explore() {
  const [params, setParams] = useSearchParams();
  const { topics, label } = useTopics();
  const compact = params.get("vista") === "manchetes";
  const q = params.get("q") ?? "";
  const topic = params.get("tema") ?? "";
  const sort = params.get("ordem") === "relevancia" ? "relevance" : "recent";
  const period = params.get("periodo") ?? "";
  // Fixed when the period is chosen, so re-renders do not refetch with a new instant.
  const from = useMemo(() => {
    const days = PERIOD_DAYS[period];
    return days ? new Date(Date.now() - days * 86_400_000).toISOString() : undefined;
  }, [period]);
  const feed = usePaged("listStories", {
    query: { q: q || undefined, topic: topic || undefined, sort, from, limit: 20 },
  });

  const set = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    set("q", String(new FormData(e.currentTarget).get("q") ?? "").trim());
  };

  const clearFilters = () => {
    const next = new URLSearchParams(params);
    for (const key of ["q", "tema", "periodo"]) next.delete(key);
    setParams(next, { replace: true });
  };
  const filtered = Boolean(q || topic || period);
  const active = [topic, period, sort === "relevance" ? "x" : ""].filter(Boolean).length;
  // The bar's real height places the day headings right under it (it wraps differently at each width).
  const bar = useRef<HTMLDivElement>(null);
  const [barHeight, setBarHeight] = useState(0);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBarHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const controls = (
    <>
      <Select value={topic || ALL} onValueChange={(v) => set("tema", v === ALL ? "" : v)}>
        <SelectTrigger aria-label="Tema" className="w-full data-[size=default]:h-9 sm:w-48">
          <SelectValue placeholder="Todos os temas…" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={ALL}>Todos os temas</SelectItem>
            {topics.data?.map((t) => (
              <SelectItem key={t.slug} value={t.slug}>
                {t.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select value={period || ALL} onValueChange={(v) => set("periodo", v === ALL ? "" : v)}>
        <SelectTrigger aria-label="Período" className="data-[size=default]:h-9">
          <SelectValue placeholder="Todo o período…" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={ALL}>Todo o período</SelectItem>
            {Object.entries(PERIOD_LABEL).map(([value, text]) => (
              <SelectItem key={value} value={value}>
                {text}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={0}
        value={sort}
        onValueChange={(v) => v && set("ordem", v === "relevance" ? "relevancia" : "")}
        aria-label="Ordenar por"
      >
        <ToggleGroupItem value="recent" className={`h-9 px-3 ${SELECTED}`}>
          Recentes
        </ToggleGroupItem>
        <ToggleGroupItem value="relevance" className={`h-9 px-3 ${SELECTED}`}>
          Relevância
        </ToggleGroupItem>
      </ToggleGroup>
    </>
  );

  return (
    <Page title="Explorar" subtitle="Notícias selecionadas pela curadoria automática, com fontes e datas de coleta.">
      <div
        ref={bar}
        data-reveal
        data-sticky-filters
        className="sticky top-[4.25rem] z-20 mb-6 flex flex-col gap-2 rounded-2xl bg-card/90 p-2 sm:p-3 shadow-elev-1 backdrop-blur-xl backdrop-saturate-150"
      >
        <div className="flex items-center gap-2 sm:flex-wrap sm:gap-3">
          <search className="min-w-0 flex-1 sm:basis-64">
            <form onSubmit={submit} className="flex gap-2">
              <InputGroup className="h-9 min-w-0 flex-1">
                <InputGroupAddon className="max-sm:hidden">
                  <ListFilter aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  key={q}
                  name="q"
                  type="search"
                  defaultValue={q}
                  maxLength={200}
                  aria-label="Filtrar este feed por termo"
                  placeholder="Filtrar…"
                />
              </InputGroup>
              <Button type="submit" variant="secondary" aria-label="Filtrar" className="max-sm:size-9 max-sm:p-0">
                <Search aria-hidden="true" className="sm:hidden" />
                <span className="hidden sm:inline">Filtrar</span>
              </Button>
            </form>
          </search>
          {/* Wide screens: the controls sit in the bar. Phones: one "Filtros" button opens them in a bottom sheet. */}
          <div className="hidden sm:contents">{controls}</div>
          <Sheet>
            <IconMotion tap>
              <SheetTrigger asChild>
                <Button type="button" variant="outline" className="px-2 sm:hidden">
                  <SlidersHorizontal data-icon="inline-start" />
                  Filtros{active > 0 ? ` (${active})` : ""}
                </Button>
              </SheetTrigger>
            </IconMotion>
            <SheetContent
              side="bottom"
              className="max-h-[90dvh] gap-0 overflow-y-auto rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
            >
              <SheetHeader>
                <SheetTitle>Filtros</SheetTitle>
                <SheetDescription>Tema, período e ordem do feed.</SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-3 px-4 pb-4 [&_[data-slot=select-trigger]]:w-full">
                {controls}
                <SheetClose asChild>
                  <Button type="button">Ver notícias</Button>
                </SheetClose>
              </div>
            </SheetContent>
          </Sheet>
        </div>
        {filtered && (
          <ul aria-label="Filtros ativos" className="flex flex-wrap items-center gap-2">
            {[
              q && { key: "q", text: `Termo: “${q}”` },
              topic && { key: "tema", text: `Tema: ${label(topic)}` },
              period && { key: "periodo", text: PERIOD_LABEL[period] ?? period },
            ]
              .filter((c): c is { key: string; text: string } => Boolean(c))
              .map((c) => (
                <li key={c.key} className="min-w-0 max-w-full">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-9 max-w-full rounded-full pr-2 pl-3 font-normal"
                    onClick={() => set(c.key, "")}
                    aria-label={`Remover filtro ${c.text}`}
                  >
                    <span className="truncate">{c.text}</span>
                    <X data-icon="inline-end" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            <li>
              <Button type="button" variant="link" size="sm" className="h-9 px-1 text-xs" onClick={clearFilters}>
                Limpar filtros
              </Button>
            </li>
          </ul>
        )}
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_18rem] xl:gap-10">
        {feed.items && feed.items.length > 0 && (
          <FeedContext
            items={feed.items}
            label={label}
            current={topic}
            select={(value) => {
              set("tema", value);
              document.getElementById("resultados")?.focus({ preventScroll: true });
            }}
          />
        )}
        <section
          aria-labelledby="resultados"
          className="min-w-0 xl:col-start-1 xl:row-start-1"
          style={{ "--filters-h": `${barHeight}px` } as CSSProperties}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-44 wrap-anywhere">
              <h2 id="resultados" tabIndex={-1} className="text-base font-semibold tracking-[-0.015em]">
                {q ? "Resultados da busca" : topic ? label(topic) : "Todas as notícias"}
              </h2>
              <p className="tabular mt-1 text-xs text-muted-foreground" aria-live="polite">
                {feed.items &&
                  `${plural(feed.items.length, "notícia carregada", "notícias carregadas")}${feed.hasMore ? "; há mais" : ""}`}
              </p>
            </div>
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={0}
              aria-label="Visualização das notícias"
              value={compact ? "manchetes" : "resumos"}
              onValueChange={(value) => value && set("vista", value === "manchetes" ? value : "")}
            >
              <ToggleGroupItem
                value="resumos"
                aria-label="Com resumos"
                title="Com resumos"
                className={`size-9 sm:w-auto ${SELECTED}`}
              >
                <AlignLeft aria-hidden="true" />
                <span className="hidden sm:inline">Resumos</span>
              </ToggleGroupItem>
              <ToggleGroupItem
                value="manchetes"
                aria-label="Só manchetes"
                title="Só manchetes"
                className={`size-9 sm:w-auto ${SELECTED}`}
              >
                <List aria-hidden="true" />
                <span className="hidden sm:inline">Manchetes</span>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          {feed.items === undefined ? (
            feed.error ? (
              <ErrorState error={feed.error} what="o feed" onRetry={feed.reload} />
            ) : (
              <Loading lines={4} shape="rows" label="Carregando notícias…" />
            )
          ) : feed.items.length === 0 ? (
            <Empty>
              Nenhuma notícia com esses filtros.{" "}
              {filtered && (
                <Button variant="link" className="h-auto p-0" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              )}
            </Empty>
          ) : (
            <div className="flex flex-col">
              {sort === "recent"
                ? byDay(feed.items).map(([key, items]) => (
                    // Newest first, so the feed reads by day; the heading stays under the filters while its day scrolls.
                    <section key={key} className="flex flex-col">
                      <h3 className="sticky top-[calc(4.25rem+var(--filters-h))] z-[5] -mx-4 mt-4 mb-1 bg-background px-4 flex items-center gap-3 pt-3 pb-2 text-xs font-semibold text-muted-foreground after:h-px after:flex-1 after:bg-border first:mt-0">
                        {dayHeading(`${key}T12:00:00-03:00`)}
                      </h3>
                      {items.map((s) => (
                        <StoryRow key={s.id} story={s} topicLabel={label} compact={compact} grouped />
                      ))}
                    </section>
                  ))
                : feed.items.map((s) => <StoryRow key={s.id} story={s} topicLabel={label} compact={compact} />)}
            </div>
          )}
          {feed.items && feed.error && (
            <div className="mt-3">
              <ProblemNote error={feed.error} />
            </div>
          )}
          {feed.hasMore && (
            <Button variant="outline" className="mt-6" disabled={feed.pending} onClick={feed.loadMore}>
              {feed.pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {feed.pending ? "Carregando…" : "Carregar mais notícias"}
            </Button>
          )}
        </section>
      </div>
    </Page>
  );
}
