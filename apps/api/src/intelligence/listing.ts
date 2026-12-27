// Sources without a feed (AIHOT "web_list", ADR-0015): the listing page gives the article links, and each new article
// page gives what a link preview shows (headline, description, date; page.ts). Nothing else from the page is kept.
import { canonicalUrl } from "../content/url-guard.ts";
import type { Sql } from "../db/index.ts";
import type { FeedEntry } from "./feeds.ts";
import { classifySourceError, SchemaDriftError } from "./health.ts";
import { pageMetadata } from "./page.ts";

/**
 * Article pages read per run and source: a first collection catches up over a few runs instead of one burst. There is
 * no early stop on old articles: listings open with featured cards of any age (anthropic.com/news), so page order says
 * little about dates. Old articles are stored archived and never read again.
 */
const MAX_PAGES = 10;
const MINUTE_MS = 60_000;
const MAX_DELAY_MINUTES = 24 * 60;

interface FailedPage {
  attempts: number;
  retryAt: number;
}

export interface ListingState {
  after: string | null;
  failures: Record<string, FailedPage>;
}

/** Article links of a listing, in page order: absolute http(s), under the prefix, without the fragment. */
export function listingLinks(html: string, base: string, prefix: string): string[] {
  const links = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?\shref\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    let url: URL;
    try {
      url = new URL((m[1] ?? "").replace(/&amp;/g, "&"), base);
    } catch {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    url.hash = "";
    const href = url.toString();
    // The prefix itself is the listing (or its index), not an article.
    if (href.startsWith(prefix) && href.replace(/\/$/, "") !== prefix.replace(/\/$/, "")) links.add(href);
  }
  return [...links];
}

export interface ListingReport {
  entries: FeedEntry[];
  /** Links still awaiting a successful read after one or more failed attempts. */
  invalid: number;
  /** There is unfinished detail work, including pages waiting for their retry time. */
  pending: boolean;
  state: ListingState;
}

export async function listedEntries(
  sql: Sql,
  fetchPage: (url: string) => Promise<string>,
  source: { id: string; feedUrl: string; linkPrefix: string; listingState?: ListingState | null },
  html: string,
  now = new Date(),
): Promise<ListingReport> {
  const unique = new Map<string, string>();
  for (const link of listingLinks(html, source.feedUrl, source.linkPrefix)) {
    try {
      const canonical = canonicalUrl(link).toString();
      if (!unique.has(canonical)) unique.set(canonical, link);
    } catch {
      // The connection guard still validates the URL and redirects before any I/O.
    }
  }
  const links = [...unique].map(([canonical, link]) => ({ canonical, link }));
  // A listing always shows recent articles: none under the prefix means the layout or the prefix changed, and the
  // source must read as failing, not as having nothing new.
  if (links.length === 0)
    throw new SchemaDriftError("a página da listagem não tem links de artigo com o prefixo configurado");
  const known = new Map(
    (
      await sql<
        {
          canonicalUrl: string;
          title: string;
          excerpt: string | null;
          publishedAt: string | null;
          alreadySeen: boolean;
        }[]
      >`
        SELECT r.canonical_url, r.title, r.excerpt, r.published_at,
          (r.source_id = ${source.id} OR EXISTS (
            SELECT 1 FROM content.raw_discoveries d WHERE d.raw_item_id = r.id AND d.source_id = ${source.id}
          )) AS already_seen
        FROM content.raw_items r WHERE r.canonical_url = ANY(${links.map((l) => l.canonical)})`
    ).map((r) => [r.canonicalUrl, r]),
  );
  const previous = source.listingState;
  const after = links.findIndex(({ canonical }) => canonical === previous?.after) + 1;
  const remaining = [...links.slice(after), ...links.slice(0, after)].filter(({ canonical }) => !known.has(canonical));
  const failures = new Map(
    remaining.flatMap(({ canonical }) => {
      const failure = previous?.failures[canonical];
      return failure ? [[canonical, failure] as const] : [];
    }),
  );
  const entries: FeedEntry[] = links.flatMap(({ canonical, link }) => {
    const raw = known.get(canonical);
    return raw && !raw.alreadySeen
      ? [{ guid: canonical, link, title: raw.title, excerpt: raw.excerpt, publishedAt: raw.publishedAt }]
      : [];
  });
  const knownEntries = entries.length;
  let cursor = previous?.after ?? null;
  const time = now.getTime();
  let read = 0;
  for (const { link, canonical } of remaining) {
    if (read >= MAX_PAGES) break;
    const failure = failures.get(canonical);
    if (failure && failure.retryAt > time) continue;
    read++;
    cursor = canonical;
    let retryAfterMs = 0;
    const meta = await fetchPage(link)
      .then(pageMetadata)
      .catch((error: unknown) => {
        retryAfterMs = classifySourceError(error).retryAfterMs ?? 0;
        return null;
      });
    if (!meta?.title || !meta.publishedAt) {
      const attempts = Math.min(9, (failure?.attempts ?? 0) + 1);
      const delay = Math.min(MAX_DELAY_MINUTES, 5 * 2 ** (attempts - 1)) * MINUTE_MS;
      failures.set(canonical, { attempts, retryAt: time + Math.max(delay, retryAfterMs) });
      continue;
    }
    failures.delete(canonical);
    entries.push({
      guid: canonical,
      link,
      title: meta.title,
      excerpt: meta.description,
      publishedAt: meta.publishedAt,
    });
  }
  const pending = remaining.length > entries.length - knownEntries;
  return {
    entries,
    invalid: failures.size,
    pending,
    state: { after: pending ? cursor : null, failures: Object.fromEntries(failures) },
  };
}
