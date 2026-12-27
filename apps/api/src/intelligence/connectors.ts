// Official and documented BYOK source connectors (ADR-0019, N-01, N-09).
// Every connector stays behind this ACL and emits only FeedEntry (summary_link policy, ADR-0008):
// title, short sanitized excerpt and canonical URL — never full article text, full transcripts or browser cookies.
import type { CreatableSourceKind, SourceConfig } from "@optnews/contracts";
import { dayKey } from "./briefing.ts";
import { type FeedEntry, parseFeed, plainText } from "./feeds.ts";
import type { FetchResult } from "./fetch.ts";
import {
  type ParsedTrendingRepo,
  parseGithubTrendingHtml,
  trendingEntriesForPipeline,
  trendingUrl,
} from "./github-trending.ts";
import { FetchHttpError, MissingCredentialError, SchemaDriftError } from "./health.ts";

export interface ConnectorBases {
  hnBaseUrl: string;
  arxivBaseUrl: string;
  githubBaseUrl: string;
  githubTrendingBaseUrl: string;
  redditBaseUrl: string;
  youtubeBaseUrl: string;
  xBaseUrl: string;
  scrapecreatorsBaseUrl: string;
}

export interface ConnectorCredentials {
  xBearerToken?: string;
  githubToken?: string;
  scrapecreatorsApiKey?: string;
}

export interface ConnectorRuntime {
  bases: ConnectorBases;
  credentials: ConnectorCredentials;
}

export const DEFAULT_CONNECTOR_BASES: ConnectorBases = {
  hnBaseUrl: "https://hn.algolia.com",
  arxivBaseUrl: "https://export.arxiv.org",
  githubBaseUrl: "https://api.github.com",
  githubTrendingBaseUrl: "https://github.com",
  redditBaseUrl: "https://www.reddit.com",
  youtubeBaseUrl: "https://www.youtube.com",
  xBaseUrl: "https://api.x.com",
  scrapecreatorsBaseUrl: "https://api.scrapecreators.com",
};

export type ConnectorFetch = (
  url: string,
  options: {
    etag: string | null;
    lastModified: string | null;
    accept?: "feed" | "html" | "json";
    headers?: Record<string, string>;
    maxBytes?: number;
  },
) => Promise<string | FetchResult>;

export interface ConnectorSource {
  kind: Exclude<CreatableSourceKind, "rss" | "web_list">;
  feedUrl: string;
  config: SourceConfig;
  etag: string | null;
  lastModified: string | null;
}

export interface ConnectorOutput {
  entries: FeedEntry[];
  notModified: boolean;
  etag: string | null;
  lastModified: string | null;
  /** Structured GitHub Trending snapshot emitted alongside FeedEntry[] when kind === 'github_trending'. */
  trending?: {
    period: "daily" | "weekly" | "monthly";
    language: string;
    snapshotDate: string;
    repos: ParsedTrendingRepo[];
  };
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** Clean technical query tokens while keeping symbol-edged terms like C++, C#, F#, .NET. */
export function sanitizeTechQuery(raw: string): string {
  return raw
    .replace(/,/g, " ")
    .split(/\s+/)
    .map((tok) => tok.replace(/^["'?!;:()[\]{}]+/, "").replace(/["'?!.;:()[\]{}]+$/, ""))
    .filter((tok) => tok.length > 0 && tok !== ".")
    .join(" ")
    .trim();
}

/** Format a UTC Date into arXiv submittedDate format YYYYMMDDHHMM. */
function arxivTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}`;
}

function toIsoDate(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isFinite(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof value === "string" && value.trim()) {
    const num = Number(value.trim());
    if (Number.isFinite(num) && /^\d+(\.\d+)?$/.test(value.trim())) return toIsoDate(num);
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

function parseJsonObject(body: string, label: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new SchemaDriftError(`${label}: resposta JSON inválida`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new SchemaDriftError(`${label}: formato inesperado na resposta`);
  }
  return data as Record<string, unknown>;
}

function parseJsonArray(body: string, label: string): Record<string, unknown>[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new SchemaDriftError(`${label}: resposta JSON inválida`);
  }
  if (!Array.isArray(data)) throw new SchemaDriftError(`${label}: lista JSON esperada`);
  return data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
}

async function fetchFull(
  fetchFn: ConnectorFetch,
  url: string,
  opts: {
    etag?: string | null;
    lastModified?: string | null;
    accept?: "feed" | "html" | "json";
    headers?: Record<string, string>;
    maxBytes?: number;
  } = {},
): Promise<FetchResult> {
  const res = await fetchFn(url, {
    etag: opts.etag ?? null,
    lastModified: opts.lastModified ?? null,
    accept: opts.accept,
    headers: opts.headers,
    maxBytes: opts.maxBytes,
  });
  return typeof res === "string" ? { notModified: false, body: res, etag: null, lastModified: null } : res;
}

/**
 * Computes the canonical reference URL for a typed connector source when an admin registers it without a manual URL.
 * Validates required connector fields up front so misconfigured sources never enter the database.
 */
export function resolveConnectorUrl(
  kind: Exclude<CreatableSourceKind, "rss" | "web_list">,
  config: SourceConfig,
  bases: ConnectorBases = DEFAULT_CONNECTOR_BASES,
): string {
  switch (kind) {
    case "hackernews": {
      const q = sanitizeTechQuery(config.query ?? "AI");
      const params = new URLSearchParams({ query: q || "AI", tags: "story" });
      return `${trimSlash(bases.hnBaseUrl)}/api/v1/search?${params.toString()}`;
    }
    case "arxiv": {
      const cat = config.category ?? "cs.AI";
      const params = new URLSearchParams({ search_query: `cat:${cat}` });
      return `${trimSlash(bases.arxivBaseUrl)}/api/query?${params.toString()}`;
    }
    case "github_releases": {
      if (!config.repo) throw new Error("Fontes GitHub Releases exigem o repositório no formato org/repo.");
      return `${trimSlash(bases.githubBaseUrl)}/repos/${config.repo}/releases`;
    }
    case "github_trending": {
      const since = config.since ?? "daily";
      return trendingUrl(bases.githubTrendingBaseUrl, since, config.language);
    }
    case "reddit": {
      if (config.subreddit) {
        return `${trimSlash(bases.redditBaseUrl)}/r/${config.subreddit}/top.rss?t=month`;
      }
      const q = sanitizeTechQuery(config.query ?? "AI");
      const params = new URLSearchParams({ q: q || "AI", sort: "top", t: "month" });
      return `${trimSlash(bases.redditBaseUrl)}/search.rss?${params.toString()}`;
    }
    case "youtube": {
      if (!config.channelId) throw new Error("Fontes YouTube exigem o channelId oficial do canal.");
      return `${trimSlash(bases.youtubeBaseUrl)}/feeds/videos.xml?channel_id=${encodeURIComponent(config.channelId)}`;
    }
    case "x_api": {
      const q = sanitizeTechQuery(config.query ?? "AI");
      const params = new URLSearchParams({ query: q || "AI" });
      return `${trimSlash(bases.xBaseUrl)}/2/tweets/search/recent?${params.toString()}`;
    }
    case "scrapecreators": {
      const platform = config.platform;
      if (!platform) throw new Error("Fontes ScrapeCreators exigem a plataforma (tiktok, instagram ou linkedin).");
      const q = sanitizeTechQuery(config.query ?? "AI");
      const params = new URLSearchParams({ query: q || "AI" });
      return `${trimSlash(bases.scrapecreatorsBaseUrl)}/v1/${platform}/search?${params.toString()}`;
    }
  }
}

/** Hacker News via Algolia Search API v1 (public, keyless; client-side points gate). */
async function collectHackerNews(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
  now: Date,
): Promise<ConnectorOutput> {
  const windowDays = source.config.windowDays ?? 30;
  const minPoints = source.config.minPoints ?? 20;
  const query = sanitizeTechQuery(source.config.query ?? "AI LLM agents");
  const fromSec = Math.floor((now.getTime() - windowDays * 86_400_000) / 1000);
  const toSec = Math.floor(now.getTime() / 1000) + 3600;
  const params = new URLSearchParams({
    query,
    tags: "story",
    numericFilters: `created_at_i>${fromSec},created_at_i<${toSec}`,
    hitsPerPage: "40",
  });
  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) params.set("optionalWords", tokens.slice(1).join(" "));

  const base = trimSlash(runtime.bases.hnBaseUrl);
  const res = await fetchFull(fetchFn, `${base}/api/v1/search?${params.toString()}`, { accept: "json" });
  if (res.notModified) return { entries: [], notModified: true, etag: null, lastModified: null };

  const data = parseJsonObject(res.body, "Hacker News");
  const hits = data.hits;
  if (!Array.isArray(hits)) throw new SchemaDriftError("Hacker News: campo hits ausente");

  const entries: FeedEntry[] = [];
  for (const raw of hits) {
    if (!raw || typeof raw !== "object") continue;
    const h = raw as Record<string, unknown>;
    const points = typeof h.points === "number" && Number.isFinite(h.points) ? h.points : 0;
    if (points < minPoints) continue;
    const objectId = typeof h.objectID === "string" ? h.objectID.trim() : "";
    const title = typeof h.title === "string" ? h.title.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    const hnDiscussion = objectId ? `https://news.ycombinator.com/item?id=${objectId}` : "";
    const externalUrl = typeof h.url === "string" && h.url.trim() ? h.url.trim() : hnDiscussion;
    if (!objectId || !title || !externalUrl) continue;
    const comments = typeof h.num_comments === "number" && Number.isFinite(h.num_comments) ? h.num_comments : 0;
    const author = typeof h.author === "string" ? h.author : "comunidade";
    const storyExcerpt = typeof h.story_text === "string" ? plainText(h.story_text, 480) : null;
    const meta = `Hacker News · ${points} pontos · ${comments} comentários · por ${author}${hnDiscussion && externalUrl !== hnDiscussion ? ` · discussão: ${hnDiscussion}` : ""}`;
    entries.push({
      guid: `hn:${objectId}`,
      title,
      link: externalUrl,
      excerpt: plainText(storyExcerpt ? `${storyExcerpt} — ${meta}` : meta, 700),
      publishedAt: toIsoDate(h.created_at ?? h.created_at_i),
    });
  }
  return { entries, notModified: false, etag: null, lastModified: null };
}

/** arXiv Atom API (public, keyless; date window applied BEFORE max_results per v4.7.0 fix). */
async function collectArxiv(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
  now: Date,
): Promise<ConnectorOutput> {
  const windowDays = source.config.windowDays ?? 30;
  const from = new Date(now.getTime() - windowDays * 86_400_000);
  const dateClause = `submittedDate:[${arxivTimestamp(from)} TO ${arxivTimestamp(now)}]`;
  const cat = source.config.category;
  const query = sanitizeTechQuery(source.config.query ?? "");
  const buildSearch = (quoted: boolean) => {
    const parts: string[] = [];
    if (cat) parts.push(`cat:${cat}`);
    if (query) {
      parts.push(
        quoted
          ? `all:"${query.replace(/"/g, " ").trim()}"`
          : query
              .split(/\s+/)
              .map((t) => `all:"${t.replace(/"/g, "")}"`)
              .join(" AND "),
      );
    }
    parts.push(dateClause);
    return parts.join(" AND ");
  };

  const base = trimSlash(runtime.bases.arxivBaseUrl);
  const run = async (quoted: boolean) => {
    const params = new URLSearchParams({
      search_query: buildSearch(quoted),
      sortBy: "submittedDate",
      sortOrder: "descending",
      max_results: "25",
    });
    const res = await fetchFull(fetchFn, `${base}/api/query?${params.toString()}`, { accept: "feed" });
    return res.notModified ? [] : parseFeed(res.body);
  };

  let entries = await run(true);
  if (entries.length === 0 && query && query.includes(" ")) {
    entries = await run(false);
  }
  return { entries, notModified: false, etag: null, lastModified: null };
}

/** GitHub Releases official REST API (public; optional GITHUB_TOKEN from server env for higher rate limits). */
async function collectGithubReleases(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
): Promise<ConnectorOutput> {
  const repo = source.config.repo;
  if (!repo) throw new SchemaDriftError("GitHub Releases: repositório ausente na configuração");
  const base = trimSlash(runtime.bases.githubBaseUrl);
  const headers: Record<string, string> = {};
  if (runtime.credentials.githubToken) {
    headers.authorization = `Bearer ${runtime.credentials.githubToken}`;
  }
  const res = await fetchFull(fetchFn, `${base}/repos/${repo}/releases?per_page=20`, {
    etag: source.etag,
    lastModified: source.lastModified,
    accept: "json",
    headers,
  });
  if (res.notModified) return { entries: [], notModified: true, etag: source.etag, lastModified: source.lastModified };

  const releases = parseJsonArray(res.body, "GitHub Releases");
  const entries: FeedEntry[] = [];
  for (const rel of releases) {
    if (rel.draft === true) continue;
    const id = rel.id != null ? String(rel.id) : "";
    const tag = typeof rel.tag_name === "string" ? rel.tag_name.trim() : "";
    const name = typeof rel.name === "string" && rel.name.trim() ? rel.name.trim() : tag;
    const link = typeof rel.html_url === "string" ? rel.html_url.trim() : "";
    if (!link || !name) continue;
    const bodyExcerpt = typeof rel.body === "string" ? plainText(rel.body, 600) : null;
    const title = name.toLowerCase().includes(repo.split("/")[1]?.toLowerCase() ?? "") ? name : `${repo} ${name}`;
    entries.push({
      guid: `gh-release:${repo}:${id || tag}`,
      title: title.slice(0, 300),
      link,
      excerpt: bodyExcerpt ?? `Release ${tag || name} publicada no repositório ${repo}.`,
      publishedAt: toIsoDate(rel.published_at ?? rel.created_at),
    });
  }
  return { entries, notModified: false, etag: res.etag, lastModified: res.lastModified };
}

/** Reddit official public RSS/Atom feed, with automatic ScrapeCreators BYOK fallback on 403/404/429. */
async function collectReddit(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
): Promise<ConnectorOutput> {
  const url = source.feedUrl || resolveConnectorUrl("reddit", source.config, runtime.bases);
  try {
    const res = await fetchFull(fetchFn, url, {
      etag: source.etag,
      lastModified: source.lastModified,
      accept: "feed",
    });
    if (res.notModified)
      return { entries: [], notModified: true, etag: source.etag, lastModified: source.lastModified };
    return { entries: parseFeed(res.body), notModified: false, etag: res.etag, lastModified: res.lastModified };
  } catch (err) {
    const status = err instanceof FetchHttpError ? err.status : null;
    const scKey = runtime.credentials.scrapecreatorsApiKey;
    if (!scKey || (status !== 403 && status !== 404 && status !== 429)) throw err;
    return collectRedditViaScrapeCreators(source, fetchFn, runtime, scKey);
  }
}

async function collectRedditViaScrapeCreators(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
  apiKey: string,
): Promise<ConnectorOutput> {
  const base = trimSlash(runtime.bases.scrapecreatorsBaseUrl);
  const sub = source.config.subreddit;
  const endpoint = sub
    ? `${base}/v1/reddit/subreddit?${new URLSearchParams({ subreddit: sub, sort: "top", timeframe: "month" }).toString()}`
    : `${base}/v1/reddit/search?${new URLSearchParams({ query: sanitizeTechQuery(source.config.query ?? "AI"), sort: "top", timeframe: "month" }).toString()}`;
  const res = await fetchFull(fetchFn, endpoint, {
    accept: "json",
    headers: { "x-api-key": apiKey },
    maxBytes: 10 * 1024 * 1024,
  });
  if (res.notModified) return { entries: [], notModified: true, etag: null, lastModified: null };
  const payload = parseJsonObject(res.body, "Reddit (ScrapeCreators)");
  const posts =
    (Array.isArray(payload.posts) && payload.posts) || (Array.isArray(payload.data) && payload.data) || null;
  if (!posts) throw new SchemaDriftError("Reddit (ScrapeCreators): lista de posts ausente no JSON");

  const entries: FeedEntry[] = [];
  for (const raw of posts) {
    if (!raw || typeof raw !== "object") continue;
    const post = raw as Record<string, unknown>;
    const id = String(post.id ?? post.name ?? "").trim();
    const title = plainText(String(post.title ?? ""), 300);
    const permalink = typeof post.permalink === "string" ? post.permalink.trim() : "";
    const link = permalink
      ? permalink.startsWith("http")
        ? permalink
        : `https://www.reddit.com${permalink}`
      : typeof post.url === "string"
        ? post.url.trim()
        : "";
    if (!id || !title || !link) continue;
    const bodyText = typeof post.selftext === "string" ? plainText(post.selftext, 450) : null;
    const score = typeof post.score === "number" ? post.score : typeof post.ups === "number" ? post.ups : null;
    const comments = typeof post.num_comments === "number" ? post.num_comments : null;
    const meta = [
      sub ? `r/${sub}` : typeof post.subreddit === "string" ? `r/${post.subreddit}` : null,
      score !== null ? `${score} votos` : null,
      comments !== null ? `${comments} comentários` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    entries.push({
      guid: `reddit:${id}`,
      title,
      link,
      excerpt: bodyText ? `${bodyText}${meta ? ` (${meta})` : ""}`.slice(0, 600) : meta || null,
      publishedAt: toIsoDate(post.created_at_iso ?? post.created_utc ?? post.created),
    });
  }
  return { entries, notModified: false, etag: null, lastModified: null };
}

/** YouTube official channel Atom feed (summary + link only; no video download or full transcript storage). */
async function collectYoutube(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
): Promise<ConnectorOutput> {
  const url = source.feedUrl || resolveConnectorUrl("youtube", source.config, runtime.bases);
  const res = await fetchFull(fetchFn, url, {
    etag: source.etag,
    lastModified: source.lastModified,
    accept: "feed",
  });
  if (res.notModified) return { entries: [], notModified: true, etag: source.etag, lastModified: source.lastModified };
  return { entries: parseFeed(res.body), notModified: false, etag: res.etag, lastModified: res.lastModified };
}

/** X API v2 official recent search (requires X_BEARER_TOKEN in server env; never reads browser cookies). */
async function collectXApi(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
): Promise<ConnectorOutput> {
  const token = runtime.credentials.xBearerToken;
  if (!token) {
    throw new MissingCredentialError("X_BEARER_TOKEN não configurado no ambiente do servidor (X API v2)");
  }
  const query = sanitizeTechQuery(source.config.query ?? "AI");
  const fullQuery = `${query} -is:retweet`;
  const params = new URLSearchParams({
    query: fullQuery,
    max_results: "25",
    "tweet.fields": "created_at,author_id,public_metrics",
    expansions: "author_id",
    "user.fields": "username,name",
  });
  const base = trimSlash(runtime.bases.xBaseUrl);
  const res = await fetchFull(fetchFn, `${base}/2/tweets/search/recent?${params.toString()}`, {
    accept: "json",
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.notModified) return { entries: [], notModified: true, etag: null, lastModified: null };

  const payload = parseJsonObject(res.body, "X API v2");
  const rows = payload.data;
  if (rows !== undefined && !Array.isArray(rows)) {
    throw new SchemaDriftError("X API v2: campo data fora do formato esperado");
  }
  const users = new Map<string, string>();
  const includes = payload.includes as Record<string, unknown> | undefined;
  if (Array.isArray(includes?.users)) {
    for (const u of includes.users) {
      if (u && typeof u === "object") {
        const rec = u as Record<string, unknown>;
        if (typeof rec.id === "string" && typeof rec.username === "string") {
          users.set(rec.id, rec.username);
        }
      }
    }
  }

  const entries: FeedEntry[] = [];
  for (const raw of (rows as unknown[]) ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    const id = typeof t.id === "string" ? t.id.trim() : "";
    const text = typeof t.text === "string" ? plainText(t.text, 500) : null;
    if (!id || !text) continue;
    const authorId = typeof t.author_id === "string" ? t.author_id : "";
    const username = users.get(authorId) ?? "i";
    const link = `https://x.com/${username}/status/${id}`;
    const label = username === "i" ? "Publicação no X" : `@${username} no X`;
    entries.push({
      guid: `x:${id}`,
      title: `${label}: ${text.slice(0, 140)}`.slice(0, 300),
      link,
      excerpt: text,
      publishedAt: toIsoDate(t.created_at),
    });
  }
  return { entries, notModified: false, etag: null, lastModified: null };
}

/**
 * ScrapeCreators documented BYOK API for TikTok, Instagram and LinkedIn (ADR-0019).
 * Requires SCRAPECREATORS_API_KEY in server env; keeps only short public metadata + link (summary_link).
 */
async function collectScrapeCreators(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
): Promise<ConnectorOutput> {
  const apiKey = runtime.credentials.scrapecreatorsApiKey;
  if (!apiKey) {
    throw new MissingCredentialError(
      "SCRAPECREATORS_API_KEY não configurada no ambiente do servidor (TikTok/Instagram/LinkedIn)",
    );
  }
  const platform = source.config.platform;
  if (!platform) throw new SchemaDriftError("ScrapeCreators: plataforma não informada na configuração");
  const query = sanitizeTechQuery(source.config.query ?? "AI");
  const endpointByPlatform: Record<"tiktok" | "instagram" | "linkedin", string> = {
    tiktok: "/v1/tiktok/search/keyword",
    instagram: "/v2/instagram/reels/search",
    linkedin: "/v1/linkedin/search/posts",
  };
  const params = new URLSearchParams({ query });
  const base = trimSlash(runtime.bases.scrapecreatorsBaseUrl);
  const res = await fetchFull(fetchFn, `${base}${endpointByPlatform[platform]}?${params.toString()}`, {
    accept: "json",
    headers: { "x-api-key": apiKey },
    // Social search envelopes (especially TikTok) embed verbose media metadata even for 10-20 posts.
    maxBytes: 10 * 1024 * 1024,
  });
  if (res.notModified) return { entries: [], notModified: true, etag: null, lastModified: null };

  const payload = parseJsonObject(res.body, `ScrapeCreators (${platform})`);
  const rawItems =
    (Array.isArray(payload.search_item_list) && payload.search_item_list) ||
    (Array.isArray(payload.items) && payload.items) ||
    (Array.isArray(payload.posts) && payload.posts) ||
    (Array.isArray(payload.reels) && payload.reels) ||
    (Array.isArray(payload.data) && payload.data);
  if (!rawItems) {
    throw new SchemaDriftError(`ScrapeCreators (${platform}): lista de resultados ausente no JSON`);
  }

  const entries: FeedEntry[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== "object") continue;
    const outer = entry as Record<string, unknown>;
    const item =
      outer.aweme_info && typeof outer.aweme_info === "object" ? (outer.aweme_info as Record<string, unknown>) : outer;
    const id = String(
      item.aweme_id ?? item.id ?? item.shortcode ?? item.activityUrn ?? item.contentUrn ?? item.urn ?? "",
    ).trim();
    const caption = plainText(
      String(item.desc ?? item.caption ?? item.description ?? item.text ?? item.title ?? ""),
      500,
    );
    const authorObj =
      item.author && typeof item.author === "object"
        ? (item.author as Record<string, unknown>)
        : item.owner && typeof item.owner === "object"
          ? (item.owner as Record<string, unknown>)
          : null;
    const author = String(
      authorObj?.unique_id ??
        authorObj?.username ??
        authorObj?.handle ??
        authorObj?.full_name ??
        authorObj?.name ??
        item.author_name ??
        item.username ??
        "",
    ).trim();
    const rawUrl = String(item.share_url ?? item.url ?? item.permalink ?? "").trim();
    const fallbackUrl =
      platform === "tiktok" && id
        ? `https://www.tiktok.com/@${author || "creator"}/video/${id}`
        : platform === "instagram" && id
          ? `https://www.instagram.com/reel/${id}/`
          : "";
    const link = rawUrl || fallbackUrl;
    if (!id || !link || !caption) continue;
    const platformLabel = platform === "tiktok" ? "TikTok" : platform === "instagram" ? "Instagram" : "LinkedIn";
    const prefix = author ? `${author} (${platformLabel})` : platformLabel;
    entries.push({
      guid: `sc:${platform}:${id}`,
      title: `${prefix}: ${caption.slice(0, 140)}`.slice(0, 300),
      link,
      excerpt: caption,
      publishedAt: toIsoDate(
        item.create_time ??
          item.created_at ??
          item.created_at_iso ??
          item.taken_at ??
          item.datePublished ??
          item.published_at,
      ),
    });
  }
  return { entries, notModified: false, etag: null, lastModified: null };
}

/** GitHub Trending public listing (ADR-0021; summary + link only, never full README). */
async function collectGithubTrending(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
  now: Date,
): Promise<ConnectorOutput> {
  const period = source.config.since ?? "daily";
  const language = source.config.language?.trim() ?? "";
  const url = source.feedUrl || trendingUrl(runtime.bases.githubTrendingBaseUrl, period, language || undefined);
  const res = await fetchFull(fetchFn, url, { accept: "html", maxBytes: 4 * 1024 * 1024 });
  if (res.notModified) return { entries: [], notModified: true, etag: null, lastModified: null };
  const repos = parseGithubTrendingHtml(res.body);
  const snapshotDate = dayKey(now);
  return {
    entries: trendingEntriesForPipeline(repos, period, snapshotDate, now),
    notModified: false,
    etag: null,
    lastModified: null,
    trending: { period, language, snapshotDate, repos },
  };
}

export async function collectByConnector(
  source: ConnectorSource,
  fetchFn: ConnectorFetch,
  runtime: ConnectorRuntime,
  now: Date,
): Promise<ConnectorOutput> {
  switch (source.kind) {
    case "hackernews":
      return collectHackerNews(source, fetchFn, runtime, now);
    case "arxiv":
      return collectArxiv(source, fetchFn, runtime, now);
    case "github_releases":
      return collectGithubReleases(source, fetchFn, runtime);
    case "github_trending":
      return collectGithubTrending(source, fetchFn, runtime, now);
    case "reddit":
      return collectReddit(source, fetchFn, runtime);
    case "youtube":
      return collectYoutube(source, fetchFn, runtime);
    case "x_api":
      return collectXApi(source, fetchFn, runtime);
    case "scrapecreators":
      return collectScrapeCreators(source, fetchFn, runtime);
  }
}
