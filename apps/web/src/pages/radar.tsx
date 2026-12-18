// Radar dos últimos 30 dias (E-002, N-06, N-07, K-02, K-06, ADR-0019):
// Live 7/14/30-day synthesis across official, technical and social sources with an absolute confidence floor
// (honest empty state naming the nearest weak signal), MMR story diversity, channel breakdown, topic acceleration,
// grounded Markdown export and Optsolv memory.
import type { RadarResponse, SourceKind, TopicDelta } from "@optnews/contracts";
import { Check, Copy, ListFilter, Minus, ShieldCheck, TrendingDown, TrendingUp } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import CountUp from "@/components/CountUp";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, MotionButton } from "@/components/animate-ui/icons";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Link } from "@/link";
import { cn } from "@/lib/utils";
import { useApi } from "../api.ts";
import { formatDateTime, hrefFor, plural, REF_LABEL, relativeTime, SOURCE_KIND_LABEL } from "../format.ts";
import { StoryRow, useTopics } from "../story-card.tsx";
import { Async, Empty, NextStep, Page, Section, SELECTED, Trail } from "../ui.tsx";

const ALL = "*";
const WINDOWS = [
  { value: "7", label: "7 dias" },
  { value: "14", label: "14 dias" },
  { value: "30", label: "30 dias" },
] as const;

const FILTER_KINDS: SourceKind[] = [
  "rss",
  "web_list",
  "hackernews",
  "arxiv",
  "github_releases",
  "github_trending",
  "reddit",
  "youtube",
  "x_api",
  "scrapecreators",
  "submission",
];

function buildRadarMarkdown(
  r: RadarResponse,
  filters: { topic?: string; kind?: string; q?: string; minSources: number },
) {
  const lines: string[] = [
    `# Opt News — Radar dos últimos ${r.windowDays} dias`,
    `Gerado em ${formatDateTime(r.generatedAt)} · ${r.summary.totalStories} notícias em ${r.summary.distinctSources} fontes distintas (${r.summary.multiSourceEvents} multi-fonte).`,
  ];
  const activeFilters = [
    filters.topic && `tema: ${filters.topic}`,
    filters.kind && `canal: ${SOURCE_KIND_LABEL[filters.kind] ?? filters.kind}`,
    filters.minSources > 1 && `mínimo ${filters.minSources} fontes`,
    filters.q && `termo: "${filters.q}"`,
  ].filter(Boolean);
  if (activeFilters.length > 0) lines.push(`Filtros: ${activeFilters.join(" · ")}.`);

  if (r.topicDeltas.length > 0) {
    lines.push("", "## Aceleração por tema");
    for (const d of r.topicDeltas.slice(0, 6)) {
      const tag = d.direction === "new" ? "novo" : `${d.changePct > 0 ? "+" : ""}${Math.round(d.changePct)}%`;
      lines.push(`- **${d.label}**: ${d.currentCount} notícias (${tag} vs. ${d.previousCount} antes)`);
    }
  }

  lines.push("", "## Principais sinais (fatos com fontes)");
  if (r.outcome === "nothing_solid") {
    lines.push("Nenhuma notícia atingiu o piso mínimo de confiança nesta janela.");
    if (r.weakSignal) lines.push(`Sinal fraco mais próximo: "${r.weakSignal}".`);
  } else {
    for (const item of r.items) {
      const sources = item.distinctSources >= 2 ? `${item.distinctSources} fontes` : "fonte única";
      const score = item.editorialScore !== null ? ` · nota ${Math.round(item.editorialScore)}` : "";
      lines.push(`- **${item.headline}** (${item.source.name} · ${sources}${score}) — ${item.originalUrl}`);
      if (item.summary) lines.push(`  - [Resumo IA] ${item.summary}`);
    }
  }

  if (r.relatedInternal.length > 0) {
    lines.push("", "## Memória interna da Optsolv");
    for (const ref of r.relatedInternal) {
      lines.push(`- [${REF_LABEL[ref.type] ?? ref.type}] ${ref.title}`);
    }
  }
  return lines.join("\n");
}

function DeltaPill({ delta }: { delta: TopicDelta }) {
  if (delta.direction === "new") return <Badge variant="brand">Novo</Badge>;
  if (delta.direction === "up") {
    return (
      <Badge variant="success" className="tabular gap-1">
        <TrendingUp className="size-3" aria-hidden="true" />+{Math.round(delta.changePct)}%
      </Badge>
    );
  }
  if (delta.direction === "down") {
    return (
      <Badge variant="secondary" className="tabular gap-1">
        <TrendingDown className="size-3" aria-hidden="true" />
        {Math.round(delta.changePct)}%
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="tabular gap-1">
      <Minus className="size-3" aria-hidden="true" />
      0%
    </Badge>
  );
}

export function RadarPage() {
  const [params, setParams] = useSearchParams();
  const [copied, setCopied] = useState(false);
  const { topics, label } = useTopics();
  const rawDays = Number(params.get("dias") ?? "30");
  const days = rawDays === 7 || rawDays === 14 || rawDays === 30 ? rawDays : 30;
  const topic = params.get("tema") ?? "";
  const rawKind = params.get("canal") ?? "";
  const kind = FILTER_KINDS.includes(rawKind as SourceKind) ? (rawKind as SourceKind) : "";
  const onlyCorroborated = params.get("corroboradas") === "1";
  const minSources = onlyCorroborated ? 2 : 1;
  const q = params.get("q") ?? "";

  const radar = useApi("radar", {
    query: {
      days,
      topic: topic || undefined,
      kind: kind || undefined,
      minSources,
      q: q || undefined,
      limit: 15,
    },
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

  const data = radar.data;

  const copyMarkdown = async () => {
    if (!data) return;
    const md = buildRadarMarkdown(data, {
      topic: topic ? label(topic) : undefined,
      kind: kind || undefined,
      q: q || undefined,
      minSources,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      toast.success("Resumo copiado em Markdown", { description: "Pronto para colar no Teams, Confluence ou e-mail." });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Não foi possível acessar a área de transferência neste navegador.");
    }
  };

  const rail = (
    <>
      <Section
        title="Memória da Optsolv"
        action={
          <Button asChild variant="link" size="sm" className="text-xs">
            <Link to="/conhecimento">Conhecimento</Link>
          </Button>
        }
      >
        {data ? (
          data.relatedInternal.length > 0 ? (
            <>
              <p className="mb-3 text-xs text-muted-foreground">
                Contexto histórico interno: meetups, insights e debates do time ligados aos temas desta janela.
              </p>
              <Trail
                label="Conteúdo interno relacionado aos temas da janela"
                items={data.relatedInternal.map((r) => ({
                  key: `${r.type}-${r.id}`,
                  title: r.title,
                  to: hrefFor(r.type, r.id),
                  meta: `${REF_LABEL[r.type] ?? r.type} · ${relativeTime(r.at)}`,
                }))}
              />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Ainda não há insights ou meetups internos ligados aos temas desta janela.
            </p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">Carregando contexto interno…</p>
        )}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-border/60 pt-3">
          <Button asChild variant="outline" size="sm">
            <Link to="/meetups">Propor meetup</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/conhecimento">Registrar aprendizado</Link>
          </Button>
        </div>
      </Section>

      {data && data.activeSources.length > 0 && (
        <Section title="Fontes na janela">
          <ul className="flex flex-col gap-2.5 text-sm">
            {data.activeSources.map((src) => (
              <li key={src.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-foreground">{src.name}</span>
                  <span className="block text-xs text-muted-foreground">{SOURCE_KIND_LABEL[src.kind] ?? src.kind}</span>
                </span>
                <span className="tabular shrink-0 text-xs text-muted-foreground">{src.count}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );

  return (
    <Page
      title={`Últimos ${days} dias`}
      subtitle="Sinais mais fortes de IA e tecnologia por corroboração entre fontes, recência e diversidade de histórias."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={copyMarkdown} disabled={!data}>
            {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
            {copied ? "Copiado" : "Copiar resumo"}
          </Button>
          <MotionButton asChild variant="outline" size="sm">
            <Link to="/briefings/latest?tipo=monthly">
              Briefing mensal
              <ArrowRight data-icon="inline-end" />
            </Link>
          </MotionButton>
        </div>
      }
      rail={rail}
    >
      <div
        data-reveal
        className="mb-8 flex flex-wrap items-end gap-3 rounded-2xl bg-card/80 p-3 shadow-elev-1 backdrop-blur-xl backdrop-saturate-150"
      >
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={String(days)}
          onValueChange={(v) => v && set("dias", v)}
          aria-label="Janela de tempo"
        >
          {WINDOWS.map((w) => (
            <ToggleGroupItem key={w.value} value={w.value} className={`h-9 px-3 ${SELECTED}`}>
              {w.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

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

        <Select value={kind || ALL} onValueChange={(v) => set("canal", v === ALL ? "" : v)}>
          <SelectTrigger aria-label="Canal de coleta" className="w-full data-[size=default]:h-9 sm:w-48">
            <SelectValue placeholder="Todos os canais…" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={ALL}>Todos os canais</SelectItem>
              {FILTER_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {SOURCE_KIND_LABEL[k] ?? k}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Button
          type="button"
          variant={onlyCorroborated ? "default" : "outline"}
          size="sm"
          className="h-9"
          aria-pressed={onlyCorroborated}
          onClick={() => set("corroboradas", onlyCorroborated ? "" : "1")}
        >
          <ShieldCheck data-icon="inline-start" aria-hidden="true" />
          2+ fontes
        </Button>

        <search className="min-w-0 flex-1 basis-56">
          <form onSubmit={submit} className="flex gap-2">
            <InputGroup className="h-9 flex-1">
              <InputGroupAddon>
                <ListFilter aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                key={q}
                name="q"
                type="search"
                defaultValue={q}
                maxLength={200}
                aria-label="Filtrar radar por termo"
                placeholder="Filtrar por assunto, empresa ou tecnologia…"
              />
            </InputGroup>
            <Button type="submit" variant="secondary">
              Filtrar
            </Button>
          </form>
        </search>
      </div>

      <Async q={radar} what="o radar dos últimos dias" lines={6} shape="rows">
        {(r) => (
          <div className="flex flex-col gap-10">
            <dl className="grid grid-cols-3 gap-3">
              {[
                { label: `Notícias (${r.windowDays}d)`, value: r.summary.totalStories },
                { label: "Fontes distintas", value: r.summary.distinctSources },
                { label: "Multi-fonte", value: r.summary.multiSourceEvents },
              ].map((fig) => (
                <div key={fig.label} className="surface flex flex-col gap-1.5 rounded-2xl px-4 py-4">
                  <dt className="text-xs text-muted-foreground">{fig.label}</dt>
                  <dd className="tabular text-[1.75rem] leading-none font-bold tracking-[-0.03em] sm:text-[2.25rem]">
                    <CountUp to={fig.value} separator="." duration={1} />
                  </dd>
                </div>
              ))}
            </dl>

            {r.sourceKinds.length > 0 && (
              <section className="flex flex-wrap items-center gap-2" aria-label="Distribuição por canal">
                <span className="text-xs font-medium text-muted-foreground">Canais na janela:</span>
                {r.sourceKinds.map((sk) => {
                  const active = kind === sk.kind;
                  return (
                    <button
                      key={sk.kind}
                      type="button"
                      onClick={() => set("canal", active ? "" : sk.kind)}
                      aria-pressed={active}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
                        active
                          ? "border-brand bg-brand/15 font-medium text-brand-text"
                          : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                      )}
                    >
                      <span>{SOURCE_KIND_LABEL[sk.kind] ?? sk.kind}</span>
                      <span className="tabular opacity-75">{sk.count}</span>
                    </button>
                  );
                })}
              </section>
            )}

            {r.topicDeltas.length > 0 && (
              <Section
                title="Aceleração por tema"
                action={<span className="text-xs text-muted-foreground">vs. {r.windowDays} dias anteriores</span>}
              >
                <ul className="grid gap-2.5 sm:grid-cols-2">
                  {r.topicDeltas.map((d) => (
                    <li
                      key={d.topic}
                      className={cn("surface flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm")}
                    >
                      <button
                        type="button"
                        onClick={() => set("tema", topic === d.topic ? "" : d.topic)}
                        className="min-w-0 text-left font-medium text-foreground hover:text-brand-text hover:underline"
                      >
                        <span className="block truncate">{d.label}</span>
                        <span className="tabular block text-xs font-normal text-muted-foreground">
                          {plural(d.currentCount, "notícia", "notícias")} (antes: {d.previousCount})
                        </span>
                      </button>
                      <DeltaPill delta={d} />
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Section
              title={r.outcome === "ok" ? "Principais sinais da janela" : "Sem sinal sólido nesta janela"}
              action={
                r.items.length > 0 && (
                  <span className="tabular text-xs text-muted-foreground">
                    {plural(r.items.length, "história diversa", "histórias diversas")}
                  </span>
                )
              }
            >
              {r.outcome === "nothing_solid" ? (
                <Empty action={<NextStep to="/explorar">Abrir o feed completo</NextStep>}>
                  Nenhuma notícia atingiu o piso mínimo de confiança (corroboração entre fontes ou nota editorial forte)
                  nos últimos {r.windowDays} dias com estes filtros. Preferimos não ranquear ruído.
                  {r.weakSignal && (
                    <span className="mt-2 block text-foreground">Sinal fraco mais próximo: “{r.weakSignal}”.</span>
                  )}
                </Empty>
              ) : (
                <div className="flex flex-col">
                  {r.items.map((story) => (
                    <StoryRow key={story.id} story={story} topicLabel={label} />
                  ))}
                </div>
              )}
            </Section>
          </div>
        )}
      </Async>
    </Page>
  );
}
