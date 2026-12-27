// GitHub Trending curated collector & pt-BR technical dossier pipeline (ADR-0021, ADR-0008):
// 1) Pure HTML parser for https://github.com/trending (<article class="Box-row">), zero new dependencies.
// 2) Strictly summary_link policy: keeps only public ranking metadata and the 1-line GitHub description — never full README.
// 3) Persists dated snapshots (daily/weekly/monthly) in São Paulo calendar to preserve rank movement and multi-day streaks.
// 4) Produces structured pt-BR dossiers and grounded edition overviews via model receipts with daily budget cap.
import { createHash } from "node:crypto";
import type { TrendingPeriod } from "@optnews/contracts";
import { cleanText } from "../content/publish.ts";
import { canonicalUrl } from "../content/url-guard.ts";
import type { Sql } from "../db/index.ts";
import { dayKey, grounded } from "./briefing.ts";
import type { FeedEntry } from "./feeds.ts";
import type { FetchResult } from "./fetch.ts";
import { SchemaDriftError } from "./health.ts";
import {
  BudgetExceeded,
  type CallContext,
  callModel,
  InvalidModelOutput,
  ProviderUnavailable,
  ReceiptBusy,
} from "./model.ts";
import { decodeEntities } from "./page.ts";
import { TRENDING_PROMPT_VERSION, untrusted } from "./prompts.ts";

export interface ParsedTrendingRepo {
  rank: number;
  fullName: string;
  owner: string;
  name: string;
  url: string;
  githubDescription: string | null;
  language: string | null;
  languageColor: string | null;
  license: string | null;
  repoTopics: string[];
  starsTotal: number;
  forksTotal: number;
  starsInPeriod: number;
  builtBy: string[];
}

/** Curated GitHub Linguist hex colors used as fallback when inline swatch markup is absent. */
export const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572a5",
  Rust: "#dea584",
  Go: "#00add8",
  "C++": "#f34b7d",
  C: "#555555",
  "C#": "#178600",
  Java: "#b07219",
  Kotlin: "#a97bff",
  Swift: "#f05138",
  Ruby: "#701516",
  PHP: "#4f5d95",
  Shell: "#89e051",
  "Jupyter Notebook": "#da5b0b",
  Zig: "#ec915c",
  Dart: "#00b4ab",
  Elixir: "#6e4a7e",
  HTML: "#e34c26",
  CSS: "#663399",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Lua: "#000080",
  SQL: "#e38c00",
};

const HEX_COLOR = /^#[0-9a-fA-F]{3,8}$/;
const REPO_PATH = /^\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})(?:\/?$)/;
const RESERVED_OWNERS = new Set([
  "login",
  "signup",
  "sponsors",
  "explore",
  "topics",
  "collections",
  "trending",
  "orgs",
]);

const stripTags = (raw: string): string =>
  decodeEntities(raw)
    .replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const parseIntMetric = (raw: string | undefined): number => {
  if (!raw) return 0;
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return 0;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Builds the official public GitHub Trending listing URL for a period and optional language slug. */
export function trendingUrl(baseUrl: string, period: TrendingPeriod, language?: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const cleanLang = language?.trim().toLowerCase();
  const path = cleanLang ? `/trending/${encodeURIComponent(cleanLang)}` : "/trending";
  return `${base}${path}?since=${period}`;
}

/**
 * Parses public GitHub Trending HTML (`<article class="Box-row">`) into plain, sanitized repository metadata.
 * Throws `SchemaDriftError` when no repository rows are recognized, distinguishing markup drift from empty runs.
 */
export function parseGithubTrendingHtml(html: string): ParsedTrendingRepo[] {
  const blocks = [...html.matchAll(/<article\b([^>]*\bBox-row\b[^>]*)>([\s\S]*?)<\/article>/gi)];
  const seen = new Set<string>();
  const repos: ParsedTrendingRepo[] = [];

  for (const match of blocks) {
    const openAttrs = match[1] ?? "";
    const block = match[2] ?? "";
    const headingHref = /<h2\b[^>]*>[\s\S]*?<a\b[^>]*\shref\s*=\s*["']([^"']+)["']/i.exec(block)?.[1]?.trim() ?? "";
    const pathOnly = headingHref.split(/[?#]/)[0] ?? "";
    const repoMatch = REPO_PATH.exec(pathOnly);
    if (!repoMatch) continue;
    const owner = repoMatch[1] ?? "";
    const name = repoMatch[2] ?? "";
    if (!owner || !name || RESERVED_OWNERS.has(owner.toLowerCase())) continue;

    const fullName = `${owner}/${name}`;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const rawDesc = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1];
    const githubDescription = rawDesc ? cleanText(stripTags(rawDesc), 500) : null;

    const rawLang = /<span\b[^>]*itemprop\s*=\s*["']programmingLanguage["'][^>]*>([\s\S]*?)<\/span>/i.exec(block)?.[1];
    const language = rawLang ? cleanText(stripTags(rawLang), 60) : null;

    const rawColor =
      /repo-language-color[^>]*style\s*=\s*["'][^"']*background-color\s*:\s*(#[0-9a-fA-F]{3,8})/i.exec(block)?.[1] ??
      /style\s*=\s*["'][^"']*background-color\s*:\s*(#[0-9a-fA-F]{3,8})[^"']*["'][^>]*repo-language-color/i.exec(
        block,
      )?.[1];
    const languageColor =
      rawColor && HEX_COLOR.test(rawColor) ? rawColor : language ? (LANGUAGE_COLORS[language] ?? null) : null;

    const starsLink = /<a\b[^>]*href\s*=\s*["'][^"']+\/stargazers["'][^>]*>([\s\S]*?)<\/a>/i.exec(block)?.[1];
    const forksLink = /<a\b[^>]*href\s*=\s*["'][^"']+\/(?:forks|network\/members)["'][^>]*>([\s\S]*?)<\/a>/i.exec(
      block,
    )?.[1];
    const starsTotal = parseIntMetric(starsLink ? stripTags(starsLink) : undefined);
    const forksTotal = parseIntMetric(forksLink ? stripTags(forksLink) : undefined);

    const plainBlock = stripTags(block);
    const periodMatch = /\b(\d[\d,]*)\s+stars?\s+(?:today|this\s+week|this\s+month)/i.exec(plainBlock);
    const starsInPeriod = parseIntMetric(periodMatch?.[1]);

    const builtBySet = new Set<string>();
    for (const img of block.matchAll(/<img\b[^>]*\balt\s*=\s*["']@([A-Za-z0-9_-]{1,39})["']/gi)) {
      const handle = img[1];
      if (handle) builtBySet.add(handle);
      if (builtBySet.size >= 5) break;
    }

    const licenseRaw = /data-license\s*=\s*["']([^"']{1,60})["']/i.exec(openAttrs)?.[1];
    const license = licenseRaw ? cleanText(decodeEntities(licenseRaw), 60) : null;

    repos.push({
      rank: repos.length + 1,
      fullName,
      owner,
      name,
      url: `https://github.com/${owner}/${name}`,
      githubDescription,
      language,
      languageColor,
      license,
      repoTopics: [],
      starsTotal,
      forksTotal,
      starsInPeriod,
      builtBy: [...builtBySet],
    });
    if (repos.length >= 30) break;
  }

  if (repos.length === 0) {
    throw new SchemaDriftError("GitHub Trending: nenhum repositório encontrado no HTML (layout alterado)");
  }
  return repos;
}

const PERIOD_LABEL_PT: Record<TrendingPeriod, string> = {
  daily: "hoje",
  weekly: "esta semana",
  monthly: "este mês",
};

/** Adapts trending repos into standard pipeline FeedEntry objects when registered as a `github_trending` source. */
export function trendingEntriesForPipeline(
  repos: ParsedTrendingRepo[],
  period: TrendingPeriod,
  snapshotDate: string,
  capturedAt: Date,
): FeedEntry[] {
  const periodLabel = PERIOD_LABEL_PT[period];
  return repos.map((r) => {
    const stats = [
      r.language,
      r.starsInPeriod > 0 ? `+${r.starsInPeriod.toLocaleString("pt-BR")} estrelas ${periodLabel}` : null,
      r.starsTotal > 0 ? `${r.starsTotal.toLocaleString("pt-BR")} estrelas no total` : null,
      r.forksTotal > 0 ? `${r.forksTotal.toLocaleString("pt-BR")} forks` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const excerpt = cleanText(
      r.githubDescription
        ? `${r.githubDescription} — GitHub Trending #${r.rank} (${stats})`
        : `GitHub Trending #${r.rank} (${stats})`,
      700,
    );
    return {
      guid: `gh-trending:${period}:${snapshotDate}:${r.fullName.toLowerCase()}`,
      title: `${r.fullName}${r.githubDescription ? ` — ${r.githubDescription}` : ""}`.slice(0, 300),
      link: r.url,
      excerpt,
      publishedAt: capturedAt.toISOString(),
    };
  });
}

export interface TrendingSyncDeps {
  sql: Sql;
  fetchHtml: (url: string) => Promise<string | FetchResult>;
  trendingBaseUrl: string;
  model: Omit<CallContext, "sql" | "promptVersion">;
  now?: () => Date;
}

export interface TrendingSyncResult {
  period: TrendingPeriod;
  snapshotDate: string;
  captured: number;
  summarized: number;
  overviewGenerated: boolean;
  repos: ParsedTrendingRepo[];
}

function repoMetadataHash(r: ParsedTrendingRepo): string {
  return createHash("sha256")
    .update([r.fullName.toLowerCase(), r.githubDescription ?? "", r.language ?? "", r.license ?? ""].join("|"))
    .digest("hex")
    .slice(0, 32);
}

/**
 * Persists a parsed GitHub Trending list into `trending_repos`, `trending_snapshots` and `trending_editions`,
 * then generates missing pt-BR dossiers and a grounded edition overview (subject to model budget & receipts).
 */
export async function persistAndEnrichTrending(
  deps: Pick<TrendingSyncDeps, "sql" | "model">,
  repos: ParsedTrendingRepo[],
  options: {
    period: TrendingPeriod;
    languageFilter?: string;
    snapshotDate: string;
    capturedAt: Date;
    summarizeLimit?: number;
  },
): Promise<TrendingSyncResult> {
  const { sql } = deps;
  const languageFilter = (options.languageFilter ?? "").trim().toLowerCase();
  const capturedIso = options.capturedAt.toISOString();
  const repoIds: string[] = [];

  await sql.begin(async (tx) => {
    for (const r of repos) {
      const canonical = canonicalUrl(r.url).toString();
      const hash = repoMetadataHash(r);
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO content.trending_repos (
          full_name, owner, name, url, canonical_url, github_description, language, language_color,
          license, repo_topics, stars_total, forks_total, first_seen_at, last_seen_at, content_hash
        )
        VALUES (
          ${r.fullName}, ${r.owner}, ${r.name}, ${r.url}, ${canonical}, ${r.githubDescription},
          ${r.language}, ${r.languageColor}, ${r.license}, ${r.repoTopics}, ${r.starsTotal}, ${r.forksTotal},
          ${capturedIso}::timestamptz, ${capturedIso}::timestamptz, ${hash}
        )
        ON CONFLICT (full_name) DO UPDATE SET
          url = EXCLUDED.url,
          github_description = coalesce(EXCLUDED.github_description, content.trending_repos.github_description),
          language = coalesce(EXCLUDED.language, content.trending_repos.language),
          language_color = coalesce(EXCLUDED.language_color, content.trending_repos.language_color),
          license = coalesce(EXCLUDED.license, content.trending_repos.license),
          repo_topics = CASE WHEN array_length(EXCLUDED.repo_topics, 1) > 0 THEN EXCLUDED.repo_topics ELSE content.trending_repos.repo_topics END,
          stars_total = greatest(EXCLUDED.stars_total, content.trending_repos.stars_total),
          forks_total = greatest(EXCLUDED.forks_total, content.trending_repos.forks_total),
          last_seen_at = greatest(EXCLUDED.last_seen_at, content.trending_repos.last_seen_at),
          content_hash = EXCLUDED.content_hash,
          -- Invalidate cached dossier only when upstream metadata meaningfully changed.
          summarized_at = CASE WHEN content.trending_repos.content_hash <> EXCLUDED.content_hash THEN NULL ELSE content.trending_repos.summarized_at END
        RETURNING id`;
      if (!row) continue;
      repoIds.push(row.id);

      await tx`
        INSERT INTO content.trending_snapshots (
          period, snapshot_date, language_filter, repo_id, rank, stars_in_period, stars_total, forks_total, built_by, captured_at
        )
        VALUES (
          ${options.period}, ${options.snapshotDate}, ${languageFilter}, ${row.id}, ${r.rank},
          ${r.starsInPeriod}, ${r.starsTotal}, ${r.forksTotal}, ${r.builtBy}, ${capturedIso}::timestamptz
        )
        ON CONFLICT (period, snapshot_date, language_filter, repo_id) DO UPDATE SET
          rank = EXCLUDED.rank,
          stars_in_period = EXCLUDED.stars_in_period,
          stars_total = EXCLUDED.stars_total,
          forks_total = EXCLUDED.forks_total,
          built_by = EXCLUDED.built_by,
          captured_at = EXCLUDED.captured_at`;
    }

    await tx`
      INSERT INTO content.trending_editions (period, snapshot_date, language_filter, repo_count, captured_at)
      VALUES (${options.period}, ${options.snapshotDate}, ${languageFilter}, ${repoIds.length}, ${capturedIso}::timestamptz)
      ON CONFLICT (period, snapshot_date, language_filter) DO UPDATE SET
        repo_count = EXCLUDED.repo_count,
        captured_at = EXCLUDED.captured_at`;
  });

  const summarized =
    deps.model.dailyLimit > 0
      ? await summarizePendingTrendingRepos(
          { sql, ...deps.model },
          { repoIds, period: options.period, snapshotDate: options.snapshotDate, limit: options.summarizeLimit ?? 25 },
        )
      : 0;

  const overviewGenerated =
    deps.model.dailyLimit > 0
      ? await generateTrendingEditionOverview(
          { sql, ...deps.model },
          { period: options.period, snapshotDate: options.snapshotDate, languageFilter },
        )
      : false;

  return {
    period: options.period,
    snapshotDate: options.snapshotDate,
    captured: repoIds.length,
    summarized,
    overviewGenerated,
    repos,
  };
}

/** Fetches the public GitHub Trending HTML page, parses it, persists the edition and enriches pt-BR dossiers. */
export async function syncGithubTrending(
  deps: TrendingSyncDeps,
  options: {
    period?: TrendingPeriod;
    language?: string;
    snapshotDate?: string;
    summarizeLimit?: number;
  } = {},
): Promise<TrendingSyncResult> {
  const period = options.period ?? "daily";
  const now = deps.now?.() ?? new Date();
  const snapshotDate = options.snapshotDate ?? dayKey(now);
  const url = trendingUrl(deps.trendingBaseUrl, period, options.language);
  const fetched = await deps.fetchHtml(url);
  const body = typeof fetched === "string" ? fetched : fetched.notModified ? "" : fetched.body;
  const repos = parseGithubTrendingHtml(body);
  return persistAndEnrichTrending(deps, repos, {
    period,
    languageFilter: options.language,
    snapshotDate,
    capturedAt: now,
    summarizeLimit: options.summarizeLimit,
  });
}

function repoMaterial(r: {
  fullName: string;
  githubDescription: string | null;
  language: string | null;
  license: string | null;
  starsTotal: number;
  forksTotal: number;
  starsInPeriod: number;
  period: TrendingPeriod;
  topics: string[];
}): string {
  const periodLabel = PERIOD_LABEL_PT[r.period];
  return [
    untrusted(
      [
        `Repositório: ${r.fullName}`,
        `Descrição original: ${r.githubDescription ?? "(sem descrição)"}`,
        `Linguagem: ${r.language ?? "não informada"}`,
        `Licença: ${r.license ?? "não informada"}`,
        `Estrelas no período: +${r.starsInPeriod} ${periodLabel}`,
        `Estrelas totais: ${r.starsTotal}`,
        `Forks: ${r.forksTotal}`,
      ].join("\n"),
    ),
    `Tópicos permitidos: ${r.topics.join(", ")}`,
  ].join("\n");
}

/** Generates structured pt-BR technical dossiers for trending repos without an up-to-date summary. */
export async function summarizePendingTrendingRepos(
  ctx: Omit<CallContext, "promptVersion">,
  options: {
    repoIds?: string[];
    period?: TrendingPeriod;
    snapshotDate?: string;
    limit?: number;
    deadline?: number | undefined;
  } = {},
): Promise<number> {
  const { sql } = ctx;
  const topicsRows = await sql<{ slug: string }[]>`SELECT slug FROM content.topics ORDER BY position`;
  const topicSlugs = topicsRows.map((t) => t.slug);
  const topicSet = new Set(topicSlugs);
  const period = options.period ?? "daily";

  const rows = await sql<
    {
      id: string;
      fullName: string;
      githubDescription: string | null;
      language: string | null;
      license: string | null;
      starsTotal: number;
      forksTotal: number;
      starsInPeriod: number;
    }[]
  >`
    SELECT r.id, r.full_name, r.github_description, r.language, r.license, r.stars_total, r.forks_total,
      coalesce(
        (SELECT s.stars_in_period FROM content.trending_snapshots s
         WHERE s.repo_id = r.id
         ORDER BY s.captured_at DESC LIMIT 1),
        0
      ) AS stars_in_period
    FROM content.trending_repos r
    WHERE r.summarized_at IS NULL
      ${options.repoIds && options.repoIds.length > 0 ? sql`AND r.id = ANY(${options.repoIds}::uuid[])` : sql``}
    ORDER BY r.last_seen_at DESC, r.stars_total DESC
    LIMIT ${options.limit ?? 25}`;

  let done = 0;
  for (const r of rows) {
    if (options.deadline !== undefined && Date.now() > options.deadline) break;
    try {
      const user = repoMaterial({ ...r, period, topics: topicSlugs });
      const brief = await callModel(
        { ...ctx, promptVersion: TRENDING_PROMPT_VERSION },
        `trending-repo:${r.id}`,
        "repo_brief",
        user,
      );
      const category = brief.categoryTopic && topicSet.has(brief.categoryTopic) ? brief.categoryTopic : null;
      const tags = brief.tags
        .map((t) => cleanText(t.toLowerCase(), 32))
        .filter((t): t is string => Boolean(t))
        .slice(0, 4);
      const practices = brief.bestPractices
        .map((p) => cleanText(p, 220))
        .filter((p): p is string => Boolean(p))
        .slice(0, 4);

      await sql`
        UPDATE content.trending_repos SET
          summary_headline = ${cleanText(brief.headline, 180)},
          summary_what_it_does = ${cleanText(brief.whatItDoes, 450)},
          summary_why_trending = ${cleanText(brief.whyTrending, 320)},
          summary_when_to_use = ${cleanText(brief.whenToUse, 320)},
          best_practices = ${practices},
          category_topic = ${category},
          ai_tags = ${tags},
          ai_generated = true,
          model_version = ${ctx.provider.name},
          policy_version = ${TRENDING_PROMPT_VERSION},
          summarized_at = now()
        WHERE id = ${r.id}`;
      done++;
    } catch (error) {
      if (error instanceof BudgetExceeded || error instanceof ReceiptBusy || error instanceof ProviderUnavailable) {
        break;
      }
      if (error instanceof InvalidModelOutput) {
        console.error(JSON.stringify({ msg: "trending repo brief invalid", repo: r.fullName, error: error.message }));
        continue;
      }
      console.error(JSON.stringify({ msg: "trending repo brief failed", repo: r.fullName, error: String(error) }));
    }
  }
  return done;
}

/** Writes a grounded pt-BR overview for one trending edition, discarding any text naming unlisted repos/numbers. */
export async function generateTrendingEditionOverview(
  ctx: Omit<CallContext, "promptVersion">,
  options: { period: TrendingPeriod; snapshotDate: string; languageFilter?: string },
): Promise<boolean> {
  const { sql } = ctx;
  const languageFilter = (options.languageFilter ?? "").trim().toLowerCase();
  const rows = await sql<
    {
      rank: number;
      fullName: string;
      language: string | null;
      starsInPeriod: number;
      starsTotal: number;
      summaryHeadline: string | null;
      githubDescription: string | null;
    }[]
  >`
    SELECT s.rank, r.full_name, r.language, s.stars_in_period, s.stars_total, r.summary_headline, r.github_description
    FROM content.trending_snapshots s
    JOIN content.trending_repos r ON r.id = s.repo_id
    WHERE s.period = ${options.period} AND s.snapshot_date = ${options.snapshotDate} AND s.language_filter = ${languageFilter}
    ORDER BY s.rank ASC
    LIMIT 12`;

  if (rows.length === 0) return false;
  const periodLabel = PERIOD_LABEL_PT[options.period];
  const lines = rows.map(
    (r) =>
      `- ${r.fullName} | ${r.language ?? "Multi"} | +${r.starsInPeriod} estrelas ${periodLabel} | ${(r.summaryHeadline ?? r.githubDescription ?? "").slice(0, 140)}`,
  );
  const user = [`Período: ${periodLabel} (${options.snapshotDate})`, untrusted(lines.join("\n"))].join("\n");

  // Build corpus with both raw and pt-BR/en-US formatted star counts so grounded() allows natural numerals.
  const corpus = rows
    .map((r) =>
      [
        r.fullName,
        r.fullName.replace("/", " "),
        r.language ?? "",
        String(r.starsInPeriod),
        r.starsInPeriod.toLocaleString("pt-BR"),
        r.starsInPeriod.toLocaleString("en-US"),
        String(r.starsTotal),
        r.starsTotal.toLocaleString("pt-BR"),
        r.summaryHeadline ?? "",
        r.githubDescription ?? "",
      ].join(" "),
    )
    .join("\n");

  try {
    const written = await callModel(
      { ...ctx, promptVersion: TRENDING_PROMPT_VERSION },
      `trending-edition:${options.period}:${options.snapshotDate}:${languageFilter || "all"}`,
      "trending_digest",
      user,
    );
    const clean = cleanText(written.overview, 600);
    const overview = clean && grounded(clean, corpus) ? clean : null;
    await sql`
      UPDATE content.trending_editions
      SET overview = ${overview}, model_version = ${overview ? ctx.provider.name : null},
          policy_version = ${TRENDING_PROMPT_VERSION}
      WHERE period = ${options.period} AND snapshot_date = ${options.snapshotDate} AND language_filter = ${languageFilter}`;
    return overview !== null;
  } catch (error) {
    if (!(error instanceof BudgetExceeded || error instanceof ReceiptBusy || error instanceof ProviderUnavailable)) {
      console.error(JSON.stringify({ msg: "trending edition overview failed", options, error: String(error) }));
    }
    return false;
  }
}
