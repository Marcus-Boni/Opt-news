// Pure helpers for "Código em alta" (GitHub Trending curated snapshots, ADR-0021):
// star formatting, rank movement, language distribution shares, pillar prefill links and grounded Markdown exports.
import type { TrendingLanguageStat, TrendingPeriod, TrendingRepoItem, TrendingResponse } from "@optnews/contracts";
import { formatDateTime, formatDay, plural, REF_LABEL } from "./format.ts";

const intFmt = new Intl.NumberFormat("pt-BR");

export const TRENDING_PERIOD_LABEL: Record<TrendingPeriod, string> = {
  daily: "Hoje",
  weekly: "Esta semana",
  monthly: "Este mês",
};

export const TRENDING_STAR_SUFFIX: Record<TrendingPeriod, string> = {
  daily: "hoje",
  weekly: "na semana",
  monthly: "no mês",
};

/** Compact pt-BR number for dense star/fork counters (e.g. 14.820 → "14,8 mil", 860 → "860"). */
export function formatCompactCount(n: number): string {
  if (n >= 100_000) return `${Math.round(n / 1000)} mil`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1).replace(".", ",")} mil`;
  return intFmt.format(n);
}

export function formatExactCount(n: number): string {
  return intFmt.format(n);
}

export interface RankMovement {
  kind: "new" | "up" | "down" | "steady" | "none";
  label: string;
  delta: number;
}

export function rankMovement(item: Pick<TrendingRepoItem, "isNew" | "rankDelta">): RankMovement {
  if (item.isNew) return { kind: "new", label: "Novo", delta: 0 };
  if (item.rankDelta === null) return { kind: "none", label: "", delta: 0 };
  if (item.rankDelta > 0) return { kind: "up", label: `+${item.rankDelta}`, delta: item.rankDelta };
  if (item.rankDelta < 0) return { kind: "down", label: String(item.rankDelta), delta: item.rankDelta };
  return { kind: "steady", label: "Estável", delta: 0 };
}

export interface LanguageShare extends TrendingLanguageStat {
  sharePct: number;
}

/** Proportional share (0–100) of each language in the edition for the interactive language bar. */
export function languageShares(languages: readonly TrendingLanguageStat[]): LanguageShare[] {
  const total = languages.reduce((acc, l) => acc + l.count, 0);
  if (total === 0) return [];
  return languages.map((l) => ({
    ...l,
    sharePct: Math.round((l.count / total) * 1000) / 10,
  }));
}

/** Relative velocity ratio (0–100) against the edition leader for the row's hairline orange bar. */
export function velocityPercent(starsInPeriod: number, leaderStars: number): number {
  if (leaderStars <= 0 || starsInPeriod <= 0) return 0;
  return Math.max(8, Math.min(100, Math.round((starsInPeriod / leaderStars) * 100)));
}

/** Formats a São Paulo edition date key (`YYYY-MM-DD`) in pt-BR ("Quinta-feira, 13 de dezembro"). */
export function formatEditionDate(dateKey: string): string {
  const text = formatDay(`${dateKey}T12:00:00-03:00`);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Deep link to Meetups with pre-filled proposal title & rationale derived from a trending repo. */
export function meetupPrefillHref(repo: TrendingRepoItem): string {
  const title = `Explorar ${repo.name} (${repo.language ?? "open source"}) na prática`.slice(0, 155);
  const summary = repo.dossier?.whatItDoes ?? repo.githubDescription ?? "Repositório em alta no GitHub Trending.";
  const useCase = repo.dossier?.whenToUse ? ` Aplicação: ${repo.dossier.whenToUse}` : "";
  const rationale = `${summary}${useCase} Referência: ${repo.url}`.slice(0, 1800);
  const qs = new URLSearchParams({ aba: "propostas", nova: "1", titulo: title, motivo: rationale });
  return `/meetups?${qs.toString()}`;
}

/** Deep link to Knowledge ("Registrar insight") pre-filled from a trending repo's dossier. */
export function insightPrefillHref(repo: TrendingRepoItem): string {
  const title = `Avaliação técnica: ${repo.fullName}`.slice(0, 155);
  const contextParts = [
    `Repositório em alta no GitHub (#${repo.rank}, +${formatExactCount(repo.starsInPeriod)} estrelas): ${repo.url}`,
    repo.dossier?.headline ? `Resumo IA: ${repo.dossier.headline}` : null,
  ].filter(Boolean);
  const applicability = repo.dossier?.whenToUse ?? "";
  const qs = new URLSearchParams({
    titulo: title,
    contexto: contextParts.join("\n").slice(0, 1800),
    ...(applicability ? { aplicacao: applicability.slice(0, 1200) } : {}),
    ...(repo.linkedStory ? { story: repo.linkedStory.id } : {}),
  });
  return `/conhecimento/novo?${qs.toString()}`;
}

/** Grounded Markdown card for a single repository (clearly distinguishes GitHub facts from AI summary). */
export function buildRepoMarkdown(repo: TrendingRepoItem, period: TrendingPeriod): string {
  const suffix = TRENDING_STAR_SUFFIX[period];
  const meta = [
    `#${repo.rank}`,
    repo.language,
    repo.license,
    `+${formatExactCount(repo.starsInPeriod)} estrelas ${suffix}`,
    `${formatExactCount(repo.starsTotal)} estrelas no total`,
    `${formatExactCount(repo.forksTotal)} forks`,
  ]
    .filter(Boolean)
    .join(" · ");

  const lines: string[] = [`### ${repo.fullName}`, `${meta}`, `Link: ${repo.url}`];
  if (repo.githubDescription) {
    lines.push("", `**Descrição original (GitHub):** ${repo.githubDescription}`);
  }
  if (repo.dossier) {
    lines.push(
      "",
      `**Resumo (IA):** ${repo.dossier.headline}`,
      `- **O que faz:** ${repo.dossier.whatItDoes}`,
      ...(repo.dossier.whyTrending ? [`- **Por que está em alta:** ${repo.dossier.whyTrending}`] : []),
      ...(repo.dossier.whenToUse ? [`- **Onde aplicar:** ${repo.dossier.whenToUse}`] : []),
    );
    if (repo.dossier.bestPractices.length > 0) {
      lines.push("- **Boas práticas e cuidados:**");
      for (const tip of repo.dossier.bestPractices) lines.push(`  - ${tip}`);
    }
  }
  return lines.join("\n");
}

/** Full Markdown digest of the current Trending edition for Teams, Confluence or engineering notes. */
export function buildTrendingEditionMarkdown(
  data: TrendingResponse,
  filters: { language?: string; q?: string } = {},
): string {
  const periodTitle = TRENDING_PERIOD_LABEL[data.period].toLowerCase();
  const suffix = TRENDING_STAR_SUFFIX[data.period];
  const lines: string[] = [
    `# Opt News — Código em alta (${periodTitle}${data.date ? ` · ${data.date}` : ""})`,
    data.capturedAt
      ? `Capturado em ${formatDateTime(data.capturedAt)} · ${plural(data.summary.totalRepos, "repositório", "repositórios")} · +${formatExactCount(data.summary.totalStarsInPeriod)} estrelas ${suffix}.`
      : `${plural(data.summary.totalRepos, "repositório", "repositórios")}.`,
  ];

  const active = [filters.language && `linguagem: ${filters.language}`, filters.q && `busca: "${filters.q}"`].filter(
    Boolean,
  );
  if (active.length > 0) lines.push(`Filtros: ${active.join(" · ")}.`);

  if (data.overview) {
    lines.push("", `> **[Resumo gerado por IA]** ${data.overview}`);
  }

  lines.push("", "## Repositórios em destaque");
  for (const repo of data.items) {
    lines.push(
      "",
      `${repo.rank}. **${repo.fullName}** (${[repo.language, `+${formatExactCount(repo.starsInPeriod)} ${suffix}`, `${formatExactCount(repo.starsTotal)} total`].filter(Boolean).join(" · ")}) — ${repo.url}`,
    );
    if (repo.dossier) {
      lines.push(`   - **[IA]** ${repo.dossier.headline}`);
      if (repo.dossier.whenToUse) lines.push(`   - **Onde aplicar:** ${repo.dossier.whenToUse}`);
      if (repo.dossier.bestPractices[0]) lines.push(`   - **Boa prática:** ${repo.dossier.bestPractices[0]}`);
    } else if (repo.githubDescription) {
      lines.push(`   - ${repo.githubDescription}`);
    }
  }

  if (data.relatedInternal.length > 0) {
    lines.push("", "## Memória interna da Optsolv");
    for (const ref of data.relatedInternal) {
      lines.push(`- [${REF_LABEL[ref.type] ?? ref.type}] ${ref.title}`);
    }
  }
  return lines.join("\n");
}
