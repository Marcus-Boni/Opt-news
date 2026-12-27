// Código em alta (/trending, ADR-0021):
// Curated GitHub Trending editions persisted by São Paulo calendar day, with structured pt-BR AI dossiers
// (always marked as IA and separated from raw GitHub descriptions), rank deltas, multi-day persistence,
// interactive language breakdown, Optsolv internal memory and 1-click bridges into News, Meetups and Knowledge.
import type { TrendingPeriod, TrendingRepoItem, TrendingResponse } from "@optnews/contracts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  CalendarPlus,
  Check,
  ChevronDown,
  Copy,
  Flame,
  GitFork,
  ListFilter,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { ArrowRight, MotionButton } from "@/components/animate-ui/icons";
import { OptsolvSymbol } from "@/components/brand/optsolv";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Link } from "@/link";
import { cn } from "@/lib/utils";
import { api, useAction, useApi } from "../api.ts";
import { formatDateTime, hrefFor, plural, REF_LABEL, relativeTime } from "../format.ts";
import { useMe } from "../session.tsx";
import { useTopics } from "../story-card.tsx";
import {
  buildRepoMarkdown,
  buildTrendingEditionMarkdown,
  formatCompactCount,
  formatEditionDate,
  formatExactCount,
  insightPrefillHref,
  languageShares,
  meetupPrefillHref,
  rankMovement,
  TRENDING_PERIOD_LABEL,
  TRENDING_STAR_SUFFIX,
  velocityPercent,
} from "../trending-format.ts";
import { AiTag, Async, Dot, Empty, Hint, NextStep, Page, Section, SELECTED, Time, Trail } from "../ui.tsx";

const LATEST = "__latest__";

const PERIODS: { value: TrendingPeriod; label: string }[] = [
  { value: "daily", label: "Hoje" },
  { value: "weekly", label: "Semana" },
  { value: "monthly", label: "Mês" },
];

const VIEWS = [
  { value: "relance", label: "Relance" },
  { value: "dossie", label: "Dossiê" },
] as const;

/** The one orange datum per row: period star velocity over a hairline bar proportional to the edition leader. */
function VelocityMark({
  starsInPeriod,
  leaderStars,
  period,
}: {
  starsInPeriod: number;
  leaderStars: number;
  period: TrendingPeriod;
}) {
  const pct = velocityPercent(starsInPeriod, leaderStars);
  const suffix = TRENDING_STAR_SUFFIX[period];
  return (
    <Hint
      label={`+${formatExactCount(starsInPeriod)} estrelas ganhas ${suffix} (barra proporcional ao líder da edição)`}
    >
      <span className="relative z-10 inline-flex h-8 min-w-22 shrink-0 cursor-default flex-col items-stretch justify-center gap-1 rounded-md bg-muted px-2 font-mono text-xs leading-none font-medium text-foreground">
        <span className="tabular flex items-center justify-center gap-1 whitespace-nowrap">
          <Star className="size-3 text-brand" aria-hidden="true" />+{formatCompactCount(starsInPeriod)}
          <span className="sr-only"> estrelas {suffix}</span>
        </span>
        <span aria-hidden="true" className="h-0.5 overflow-hidden rounded-full bg-brand/20">
          <span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </span>
      </span>
    </Hint>
  );
}

function MovementPill({ item }: { item: TrendingRepoItem }) {
  const mv = rankMovement(item);
  if (mv.kind === "none") return null;
  if (mv.kind === "new") return <Badge variant="brand">Novo</Badge>;
  if (mv.kind === "up") {
    return (
      <Hint label={`Subiu ${plural(mv.delta, "posição", "posições")} desde a edição anterior (#${item.previousRank})`}>
        <Badge variant="success" className="tabular cursor-default gap-0.5">
          <ArrowUp className="size-3" aria-hidden="true" />
          {mv.delta}
        </Badge>
      </Hint>
    );
  }
  if (mv.kind === "down") {
    return (
      <Hint
        label={`Caiu ${plural(Math.abs(mv.delta), "posição", "posições")} desde a edição anterior (#${item.previousRank})`}
      >
        <Badge variant="secondary" className="tabular cursor-default gap-0.5">
          <ArrowDown className="size-3" aria-hidden="true" />
          {Math.abs(mv.delta)}
        </Badge>
      </Hint>
    );
  }
  return <span className="text-xs text-muted-foreground">Estável</span>;
}

function EditionPulse({ data }: { data: TrendingResponse }) {
  const suffix = TRENDING_STAR_SUFFIX[data.period];
  const dateLabel = data.date ? formatEditionDate(data.date) : TRENDING_PERIOD_LABEL[data.period];

  return (
    <section
      aria-labelledby="pulso-titulo"
      data-reveal
      className="relative isolate overflow-hidden rounded-3xl bg-depth px-6 py-6 text-depth-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.08)] sm:px-8 sm:py-8"
    >
      <span aria-hidden="true" className="aurora" />
      <OptsolvSymbol
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -bottom-16 -z-10 h-64 w-auto text-depth-foreground opacity-[0.07]"
      />
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <h2 id="pulso-titulo" className="text-sm font-semibold">
          Pulso de {dateLabel}
        </h2>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-depth-foreground/12 px-2.5 py-1 text-xs font-medium">
          <Sparkles className="size-3.5" aria-hidden="true" />
          Escrito por IA a partir dos {plural(data.summary.totalRepos, "repositório listado", "repositórios listados")}
        </span>
      </div>
      <p className="mt-4 max-w-[54ch] text-[1.1875rem] leading-[1.45] font-semibold tracking-[-0.02em] sm:text-[1.375rem]">
        {data.overview}
      </p>
      <p className="tabular mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-depth-foreground/85">
        <span>{plural(data.summary.totalRepos, "repositório", "repositórios")}</span>
        <span aria-hidden="true">·</span>
        <span>
          +{formatExactCount(data.summary.totalStarsInPeriod)} estrelas {suffix}
        </span>
        {data.summary.newEntries > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span>{plural(data.summary.newEntries, "novidade na edição", "novidades na edição")}</span>
          </>
        )}
        {data.summary.topLanguage && (
          <>
            <span aria-hidden="true">·</span>
            <span>Mais frequente: {data.summary.topLanguage}</span>
          </>
        )}
      </p>
    </section>
  );
}

function LanguageMap({
  data,
  activeLanguage,
  onToggleLanguage,
}: {
  data: TrendingResponse;
  activeLanguage: string;
  onToggleLanguage: (language: string) => void;
}) {
  const shares = languageShares(data.languages);
  if (shares.length === 0) return null;
  const suffix = TRENDING_STAR_SUFFIX[data.period];

  return (
    <section aria-labelledby="ecossistema-titulo" data-reveal className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="ecossistema-titulo" className="text-sm font-semibold text-foreground">
          Mapa de linguagens da edição
        </h2>
        <p className="tabular text-xs text-muted-foreground">
          {plural(data.summary.totalRepos, "repositório", "repositórios")} · +
          {formatExactCount(data.summary.totalStarsInPeriod)} estrelas {suffix}
          {data.summary.newEntries > 0 ? ` · ${plural(data.summary.newEntries, "novidade", "novidades")}` : ""}
        </p>
      </div>
      <div aria-hidden="true" className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
        {shares.map((s) => (
          <span
            key={s.language}
            className="h-full border-r border-background/80 last:border-r-0 transition-opacity duration-200"
            style={{
              width: `${s.sharePct}%`,
              backgroundColor: s.color ?? "var(--chart-3)",
              opacity: activeLanguage && activeLanguage.toLowerCase() !== s.language.toLowerCase() ? 0.3 : 1,
            }}
          />
        ))}
      </div>
      <fieldset className="flex flex-wrap items-center gap-2 border-0 p-0">
        <legend className="sr-only">Filtrar por linguagem</legend>
        {shares.map((s) => {
          const active = activeLanguage.toLowerCase() === s.language.toLowerCase();
          return (
            <button
              key={s.language}
              type="button"
              aria-pressed={active}
              onClick={() => onToggleLanguage(active ? "" : s.language)}
              className={cn(
                "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors active:scale-[0.97]",
                active
                  ? "border-foreground bg-foreground font-medium text-background"
                  : "border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: s.color ?? "var(--muted-foreground)" }}
              />
              <span>{s.language}</span>
              <span className="tabular opacity-75">{s.count}</span>
            </button>
          );
        })}
        {activeLanguage && (
          <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => onToggleLanguage("")}>
            <X data-icon="inline-start" aria-hidden="true" />
            Limpar linguagem
          </Button>
        )}
      </fieldset>
    </section>
  );
}

function TrendingRepoRow({
  repo,
  period,
  leaderStars,
  defaultExpanded,
  canContribute,
  topicLabel,
  onSubmitted,
}: {
  repo: TrendingRepoItem;
  period: TrendingPeriod;
  leaderStars: number;
  defaultExpanded: boolean;
  canContribute: boolean;
  topicLabel: (slug: string) => string;
  onSubmitted: (repoId: string, storyId: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [copied, setCopied] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const submit = useAction();

  // Keep local expand toggle responsive while respecting explicit mode switches from parent key.
  const isOpen = expanded;

  const copyCard = async () => {
    try {
      await navigator.clipboard.writeText(buildRepoMarkdown(repo, period));
      setCopied(true);
      toast.success(`Ficha de ${repo.fullName} copiada`, { description: "Markdown pronto para colar no Teams ou PR." });
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Não foi possível acessar a área de transferência neste navegador.");
    }
  };

  const suggestToNews = async () => {
    const note = repo.dossier?.headline
      ? `GitHub Trending #${repo.rank} (+${formatExactCount(repo.starsInPeriod)} estrelas): ${repo.dossier.headline}`
      : `GitHub Trending #${repo.rank} (+${formatExactCount(repo.starsInPeriod)} estrelas)`;
    const res = await submit.run(() => api("submitStory", { body: { url: repo.url, note: note.slice(0, 480) } }));
    if (res.ok) {
      setSubmitted(true);
      onSubmitted(repo.id, res.value.storyId);
      if (res.value.status === "duplicate") {
        toast.info(`${repo.fullName} já está no Opt News`, {
          description: "A curadoria já possui um registro para este repositório.",
        });
      } else {
        toast.success(`${repo.fullName} indicado para Notícias`, {
          description: "Entrou na fila da curadoria editorial para avaliação.",
        });
      }
    } else {
      toast.error("Não foi possível indicar este repositório agora.");
    }
  };

  return (
    <article
      data-row-in
      data-spotlight="fill"
      className="group/row relative -mx-4 rounded-xl border-b border-border/60 px-4 py-5 last:border-b-0"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
          <span className="tabular font-mono font-semibold text-foreground">#{repo.rank}</span>
          <MovementPill item={repo} />
          {repo.streakDays >= 2 && (
            <Hint label={`Presente em ${repo.streakDays} edições consecutivas deste ranking`}>
              <span className="tabular inline-flex cursor-default items-center gap-1 font-medium text-foreground/85">
                <Flame className="size-3.5 text-brand" aria-hidden="true" />
                {plural(repo.streakDays, "dia seguido", "dias seguidos")}
              </span>
            </Hint>
          )}
          {repo.language && (
            <>
              <Dot />
              <span className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: repo.languageColor ?? "var(--muted-foreground)" }}
                />
                {repo.language}
              </span>
            </>
          )}
          {repo.license && (
            <>
              <Dot />
              <span className="font-mono text-[0.6875rem]">{repo.license}</span>
            </>
          )}
          <Dot />
          <Hint label={`${formatExactCount(repo.starsTotal)} estrelas acumuladas no GitHub`}>
            <span className="tabular inline-flex cursor-default items-center gap-1">
              <Star className="size-3" aria-hidden="true" />
              {formatCompactCount(repo.starsTotal)}
            </span>
          </Hint>
          {repo.forksTotal > 0 && (
            <Hint label={`${formatExactCount(repo.forksTotal)} forks no GitHub`}>
              <span className="tabular inline-flex cursor-default items-center gap-1">
                <GitFork className="size-3" aria-hidden="true" />
                {formatCompactCount(repo.forksTotal)}
              </span>
            </Hint>
          )}
          {repo.dossier?.categoryTopic && (
            <>
              <Dot />
              <span className="font-medium text-foreground/75">{topicLabel(repo.dossier.categoryTopic)}</span>
            </>
          )}
        </div>
        <VelocityMark starsInPeriod={repo.starsInPeriod} leaderStars={leaderStars} period={period} />
      </div>

      <h3 className="mt-2 text-[1.1875rem] leading-snug font-bold tracking-[-0.025em] wrap-anywhere text-foreground">
        <a
          href={repo.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex flex-wrap items-baseline gap-x-1 decoration-brand decoration-2 underline-offset-4 hover:underline"
        >
          <span className="font-medium text-muted-foreground">{repo.owner} /</span>
          <span>{repo.name}</span>
          <ArrowUpRight
            aria-hidden="true"
            className="ml-0.5 inline size-4 -translate-x-0.5 translate-y-[-1px] text-brand opacity-70 transition-[opacity,transform] duration-200 ease-out group-hover/row:translate-x-0 group-hover/row:opacity-100"
          />
          <span className="sr-only">(abre repositório no GitHub em nova aba)</span>
        </a>
      </h3>

      {repo.dossier ? (
        <div className="mt-2.5 flex flex-col items-start gap-1.5">
          <AiTag>Resumo</AiTag>
          <p className="max-w-[68ch] text-[0.9375rem] leading-relaxed text-foreground/90">{repo.dossier.headline}</p>
        </div>
      ) : repo.githubDescription ? (
        <p className="mt-2 max-w-[68ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
          {repo.githubDescription}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={isOpen}
          onClick={() => setExpanded((v) => !v)}
          className="-ml-2 h-8 px-2 text-xs font-medium text-foreground"
        >
          <ChevronDown
            data-icon="inline-start"
            aria-hidden="true"
            className={cn("transition-transform duration-200 ease-out", isOpen && "rotate-180")}
          />
          {isOpen ? "Recolher dossiê" : "Ver dossiê e boas práticas"}
        </Button>

        {repo.linkedStory && (
          <Link
            to={`/noticias/${repo.linkedStory.id}`}
            className="inline-flex min-h-8 items-center gap-1.5 font-medium text-brand-text hover:underline"
          >
            <MessageSquare className="size-3.5" aria-hidden="true" />
            Em discussão no Opt News
            {repo.linkedStory.counts.comments > 0 && (
              <span className="tabular text-muted-foreground">({repo.linkedStory.counts.comments})</span>
            )}
          </Link>
        )}

        {repo.dossier && repo.dossier.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {repo.dossier.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="font-mono text-[0.6875rem] font-normal">
                {tag}
              </Badge>
            ))}
          </div>
        )}
      </div>

      {isOpen && (
        <div className="mt-4 flex flex-col gap-4 rounded-2xl border border-border/70 bg-muted/35 p-4 sm:p-5">
          {repo.dossier ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">Dossiê técnico em português</p>
                {repo.dossier.aiGenerated && <AiTag>Gerado por IA a partir dos metadados do GitHub</AiTag>}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-semibold text-foreground">O que faz</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">{repo.dossier.whatItDoes}</p>
                </div>
                {repo.dossier.whenToUse && (
                  <div className="flex flex-col gap-1">
                    <p className="text-xs font-semibold text-foreground">Onde aplicar</p>
                    <p className="text-sm leading-relaxed text-muted-foreground">{repo.dossier.whenToUse}</p>
                  </div>
                )}
              </div>

              {repo.dossier.whyTrending && (
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-semibold text-foreground">Por que está em alta</p>
                  <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
                    {repo.dossier.whyTrending}
                  </p>
                </div>
              )}

              {repo.dossier.bestPractices.length > 0 && (
                <div className="rounded-xl bg-ai-soft/50 p-3.5 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--ai)_18%,transparent)]">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <ShieldCheck className="size-3.5 text-ai" aria-hidden="true" />
                      Boas práticas e cuidados de adoção
                    </p>
                    <AiTag>Síntese</AiTag>
                  </div>
                  <ul className="flex flex-col gap-2 text-sm leading-relaxed text-foreground/90">
                    {repo.dossier.bestPractices.map((tip) => (
                      <li key={tip} className="flex items-start gap-2">
                        <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-ai" />
                        <span>{tip}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Dossiê em português aguardando a próxima execução do worker de curadoria. Os metadados originais do GitHub
              já estão disponíveis abaixo.
            </p>
          )}

          <div className="flex flex-col gap-1 border-t border-border/60 pt-3 text-xs text-muted-foreground">
            <p className="font-medium text-foreground/80">Fato original no GitHub</p>
            <p className="leading-relaxed">
              {repo.githubDescription ?? "Sem descrição cadastrada no repositório original."}
            </p>
            <p className="tabular mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                Capturado <Time iso={repo.capturedAt} />
              </span>
              {repo.builtBy.length > 0 && (
                <>
                  <Dot />
                  <span>Contribuidores em destaque: {repo.builtBy.map((u) => `@${u}`).join(", ")}</span>
                </>
              )}
              {repo.dossier?.modelVersion && (
                <>
                  <Dot />
                  <span className="font-mono text-[0.6875rem]">{repo.dossier.modelVersion}</span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
            <Button asChild variant="outline" size="sm">
              <a href={repo.url} target="_blank" rel="noopener noreferrer">
                Abrir no GitHub
                <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
                <span className="sr-only">(abre em nova aba)</span>
              </a>
            </Button>

            {repo.linkedStory ? (
              <Button asChild variant="outline" size="sm">
                <Link to={`/noticias/${repo.linkedStory.id}`}>
                  <MessageSquare data-icon="inline-start" aria-hidden="true" />
                  Ver notícia no Opt News
                </Link>
              </Button>
            ) : canContribute ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submit.pending || submitted}
                onClick={suggestToNews}
              >
                {submit.pending ? (
                  <Spinner data-icon="inline-start" aria-hidden="true" />
                ) : submitted ? (
                  <Check data-icon="inline-start" aria-hidden="true" />
                ) : (
                  <Send data-icon="inline-start" aria-hidden="true" />
                )}
                {submitted ? "Indicado" : "Indicar para Notícias"}
              </Button>
            ) : null}

            {canContribute && (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link to={meetupPrefillHref(repo)}>
                    <CalendarPlus data-icon="inline-start" aria-hidden="true" />
                    Propor meetup
                  </Link>
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link to={insightPrefillHref(repo)}>
                    <BookOpen data-icon="inline-start" aria-hidden="true" />
                    Registrar insight
                  </Link>
                </Button>
              </>
            )}

            <Button type="button" variant="ghost" size="sm" onClick={copyCard} className="ml-auto">
              {copied ? (
                <Check data-icon="inline-start" aria-hidden="true" />
              ) : (
                <Copy data-icon="inline-start" aria-hidden="true" />
              )}
              {copied ? "Copiado" : "Copiar ficha"}
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

export function TrendingPage() {
  const me = useMe();
  const { label } = useTopics();
  const [params, setParams] = useSearchParams();
  const [copiedEdition, setCopiedEdition] = useState(false);
  const collect = useAction();

  const rawPeriod = params.get("periodo");
  const period: TrendingPeriod = rawPeriod === "weekly" || rawPeriod === "monthly" ? rawPeriod : "daily";
  const date = params.get("data") ?? "";
  const language = params.get("linguagem") ?? "";
  const q = params.get("q") ?? "";
  const view = params.get("vista") === "dossie" ? "dossie" : "relance";

  const trending = useApi("trending", {
    query: {
      period,
      date: date || undefined,
      language: language || undefined,
      q: q || undefined,
      limit: 25,
    },
  });

  const set = (updates: Record<string, string>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(updates)) {
          if (v) next.set(k, v);
          else next.delete(k);
        }
        return next;
      },
      { replace: true },
    );

  const submitSearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    set({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() });
  };

  const data = trending.data;

  const copyEdition = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(
        buildTrendingEditionMarkdown(data, { language: language || undefined, q: q || undefined }),
      );
      setCopiedEdition(true);
      toast.success("Boletim copiado em Markdown", {
        description: "Pronto para compartilhar no Teams, Confluence ou notas de engenharia.",
      });
      setTimeout(() => setCopiedEdition(false), 2000);
    } catch {
      toast.error("Não foi possível acessar a área de transferência neste navegador.");
    }
  };

  const triggerCollect = async () => {
    const res = await collect.run(() => api("collectTrending", { body: { period } }));
    if (!res.ok) {
      toast.error("Falha ao disparar a coleta do GitHub Trending.");
      return;
    }
    if (res.value.error) {
      toast.error("Coleta não concluída", { description: res.value.error });
      return;
    }
    toast.success(`Edição atualizada (${plural(res.value.captured, "repositório", "repositórios")})`, {
      description:
        res.value.summarized > 0
          ? `${plural(res.value.summarized, "dossiê atualizado", "dossiês atualizados")} em português.`
          : "Metadados registrados; novos dossiês entram na próxima execução do worker.",
    });
    set({ data: "" });
    trending.reload();
  };

  const rail = (
    <>
      <Section title="Persistentes na semana">
        {data ? (
          data.persistentRepos.length > 0 ? (
            <>
              <p className="mb-3 text-xs text-muted-foreground">
                Repositórios que se mantêm no ranking em várias edições — ajudam a separar sinal consistente de pico de
                um dia.
              </p>
              <ul className="flex flex-col divide-y divide-border/60 text-sm">
                {data.persistentRepos.map((repo) => (
                  <li key={repo.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <a
                        href={repo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate font-medium text-foreground hover:text-brand-text hover:underline"
                      >
                        {repo.fullName}
                      </a>
                      <span className="tabular shrink-0 font-mono text-xs text-muted-foreground">
                        {repo.appearances}×
                      </span>
                    </div>
                    <p className="tabular flex items-center gap-2 text-xs text-muted-foreground">
                      {repo.language && (
                        <span className="inline-flex items-center gap-1">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full"
                            style={{ backgroundColor: repo.languageColor ?? "var(--muted-foreground)" }}
                          />
                          {repo.language}
                        </span>
                      )}
                      <span>melhor #{repo.bestRank}</span>
                      <span>+{formatCompactCount(repo.latestStarsInPeriod)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Assim que houver duas ou mais edições registradas, os repositórios recorrentes aparecem aqui.
            </p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">Carregando histórico…</p>
        )}
      </Section>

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
                Meetups, insights e debates do time relacionados aos temas dos repositórios desta edição.
              </p>
              <Trail
                label="Conteúdo interno relacionado aos repositórios em alta"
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
              Ainda não há meetups ou insights ligados diretamente aos temas desta edição.
            </p>
          )
        ) : (
          <p className="text-sm text-muted-foreground">Consultando memória interna…</p>
        )}
        <div className="mt-4 flex flex-wrap gap-2 border-t border-border/60 pt-3">
          <Button asChild variant="outline" size="sm">
            <Link to="/meetups">Propor meetup</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/conhecimento/novo">Registrar insight</Link>
          </Button>
        </div>
      </Section>

      <Section title="Como funciona">
        <p className="text-xs leading-relaxed text-muted-foreground">
          Capturamos apenas metadados públicos do GitHub Trending (nome, descrição curta, linguagem e estrelas) sem
          armazenar READMEs integrais. Cada edição fica arquivada por data no horário de Brasília, e os dossiês em
          português levam marca de IA para separar resumo automático dos fatos do repositório.
        </p>
        {data?.capturedAt && (
          <p className="tabular mt-2.5 text-xs text-muted-foreground">
            Última captura: <time dateTime={data.capturedAt}>{formatDateTime(data.capturedAt)}</time>
          </p>
        )}
      </Section>
    </>
  );

  const hasFilters = Boolean(language || q);

  return (
    <Page
      title="Código em alta"
      subtitle="Repositórios em ascensão no GitHub — registrados por edição, resumidos em português com boas práticas e ligados ao Opt News."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={copyEdition}
            disabled={!data || data.items.length === 0}
          >
            {copiedEdition ? (
              <Check data-icon="inline-start" aria-hidden="true" />
            ) : (
              <Copy data-icon="inline-start" aria-hidden="true" />
            )}
            {copiedEdition ? "Copiado" : "Copiar boletim"}
          </Button>
          {me.can.moderate && (
            <Button type="button" size="sm" onClick={triggerCollect} disabled={collect.pending}>
              {collect.pending ? (
                <Spinner data-icon="inline-start" aria-hidden="true" />
              ) : (
                <RefreshCw data-icon="inline-start" aria-hidden="true" />
              )}
              {collect.pending ? "Atualizando…" : "Atualizar coleta"}
            </Button>
          )}
        </div>
      }
      rail={rail}
    >
      <div
        data-reveal
        data-sticky-filters
        className="mb-8 flex flex-wrap items-end gap-3 rounded-2xl bg-card/80 p-3 shadow-elev-1 backdrop-blur-xl backdrop-saturate-150"
      >
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={period}
          onValueChange={(v) => v && set({ periodo: v, data: "" })}
          aria-label="Janela do GitHub Trending"
        >
          {PERIODS.map((p) => (
            <ToggleGroupItem key={p.value} value={p.value} className={`h-9 px-3 ${SELECTED}`}>
              {p.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        {data && data.availableDates.length > 0 && (
          <Select value={date || LATEST} onValueChange={(v) => set({ data: v === LATEST ? "" : v })}>
            <SelectTrigger aria-label="Edição registrada" className="w-full data-[size=default]:h-9 sm:w-52">
              <SelectValue placeholder="Última edição…" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value={LATEST}>Mais recente ({data.availableDates[0]?.date})</SelectItem>
                {data.availableDates.slice(1).map((ed) => (
                  <SelectItem key={ed.date} value={ed.date}>
                    {ed.date} ({ed.repoCount})
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}

        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={view}
          onValueChange={(v) => v && set({ vista: v === "dossie" ? "dossie" : "" })}
          aria-label="Modo de leitura"
        >
          {VIEWS.map((v) => (
            <ToggleGroupItem key={v.value} value={v.value} className={`h-9 px-3 ${SELECTED}`}>
              {v.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <search className="min-w-0 flex-1 basis-52">
          <form onSubmit={submitSearch} className="flex gap-2">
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
                aria-label="Filtrar repositórios por nome, linguagem ou tema"
                placeholder="Filtrar por repo, stack ou assunto…"
              />
            </InputGroup>
            <Button type="submit" variant="secondary">
              Filtrar
            </Button>
          </form>
        </search>
      </div>

      <Async q={trending} what="os repositórios em alta" lines={6} shape="rows">
        {(r) =>
          !r.date ? (
            <Empty
              title="Nenhuma edição registrada ainda"
              action={
                me.can.moderate ? (
                  <Button type="button" onClick={triggerCollect} disabled={collect.pending}>
                    {collect.pending ? (
                      <Spinner data-icon="inline-start" aria-hidden="true" />
                    ) : (
                      <RefreshCw data-icon="inline-start" aria-hidden="true" />
                    )}
                    Coletar primeira edição
                  </Button>
                ) : (
                  <NextStep to="/radar">Abrir o Radar dos últimos 30 dias</NextStep>
                )
              }
            >
              Ainda não há capturas do GitHub Trending para esta janela ({TRENDING_PERIOD_LABEL[r.period].toLowerCase()}
              ). Quando o worker rodar ou a curadoria disparar a coleta, o histórico diário com resumos aparecerá aqui.
            </Empty>
          ) : (
            <div className="flex flex-col gap-9">
              {r.overview && <EditionPulse data={r} />}

              <LanguageMap data={r} activeLanguage={language} onToggleLanguage={(lang) => set({ linguagem: lang })} />

              <Section
                title={
                  language ? `Repositórios em ${language}` : `Ranking ${TRENDING_PERIOD_LABEL[r.period].toLowerCase()}`
                }
                action={
                  <div className="flex items-center gap-3">
                    {hasFilters && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() => set({ linguagem: "", q: "" })}
                      >
                        Limpar filtros
                      </Button>
                    )}
                    <span className="tabular text-xs text-muted-foreground">
                      {plural(r.items.length, "repositório", "repositórios")}
                    </span>
                  </div>
                }
              >
                {r.items.length === 0 ? (
                  <Empty
                    action={
                      <Button type="button" variant="outline" onClick={() => set({ linguagem: "", q: "" })}>
                        Ver todos os repositórios da edição
                      </Button>
                    }
                  >
                    Nenhum repositório corresponde aos filtros aplicados nesta edição.
                  </Empty>
                ) : (
                  <div className="flex flex-col">
                    {r.items.map((repo) => (
                      <TrendingRepoRow
                        key={`${repo.id}-${view}`}
                        repo={repo}
                        period={r.period}
                        leaderStars={r.summary.leaderStarsInPeriod}
                        defaultExpanded={view === "dossie"}
                        canContribute={me.can.contribute}
                        topicLabel={label}
                        onSubmitted={(repoId, storyId) => {
                          if (!storyId) return;
                          trending.setData((cur) => ({
                            ...cur,
                            items: cur.items.map((item) =>
                              item.id === repoId
                                ? {
                                    ...item,
                                    linkedStory: {
                                      id: storyId,
                                      headline: item.dossier?.headline ?? item.fullName,
                                      counts: { comments: 0, proposals: 0, insights: 0 },
                                    },
                                  }
                                : item,
                            ),
                          }));
                        }}
                      />
                    ))}
                  </div>
                )}
              </Section>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-5 text-xs text-muted-foreground">
                <span>Quer acompanhar também releases oficiais, papers e discussões dos últimos 30 dias?</span>
                <MotionButton asChild variant="outline" size="sm">
                  <Link to="/radar">
                    Abrir Radar dos últimos 30 dias
                    <ArrowRight data-icon="inline-end" />
                  </Link>
                </MotionButton>
              </div>
            </div>
          )
        }
      </Async>
    </Page>
  );
}
