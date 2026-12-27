// Content intelligence pipeline (ADR-0003 strategy D, ADR-0019): collect (RSS, web_list, official/BYOK connectors) →
// dedupe (tracking URL mirrors separately from coverage) → prefilter → two independent scores → write → publish → group.
// Model calls happen only here (worker), never in a reader's request.
import { createHash } from "node:crypto";
import type { CreatableSourceKind, SourceConfig, SourceHealthState } from "@optnews/contracts";
import { cleanText, publishStory } from "../content/publish.ts";
import { canonicalUrl } from "../content/url-guard.ts";
import type { Sql, Tx } from "../db/index.ts";
import {
  collectByConnector,
  type ConnectorFetch,
  type ConnectorRuntime,
  DEFAULT_CONNECTOR_BASES,
} from "./connectors.ts";
import { groupStory, supportedFact } from "./events.ts";
import { type FeedEntry, parseFeed } from "./feeds.ts";
import type { FetchResult } from "./fetch.ts";
import { persistAndEnrichTrending } from "./github-trending.ts";
import { classifySourceError } from "./health.ts";
import { listedEntries, type ListingState } from "./listing.ts";
import { adaptiveIdleSince, effectiveInterval } from "./cadence.ts";
import {
  BudgetExceeded,
  type CallContext,
  callModel,
  InvalidModelOutput,
  ProviderUnavailable,
  ReceiptBusy,
} from "./model.ts";
import {
  DISAGREEMENT,
  WRITE_PROMPT_VERSION,
  editorialScore,
  MAX_AGE_HOURS,
  material,
  PROMPT_VERSION,
  thresholdsFor,
  untrusted,
} from "./prompts.ts";
import { type IntakeReport, intakeSubmissions, settleSubmissions } from "./submissions.ts";

export const PROVIDER = "optnews";
const ARTICLE_LABEL = "Texto do artigo (só para análise; não copie frases, escreva com suas palavras):";

/**
 * The selection gate for this run. Reading the article changes the score scale (cred rises), so it has its own key;
 * an uncalibrated key falls back to the AIHOT gates, which were set for models that read the full article.
 */
const gate = (deps: IngestDeps) => thresholdsFor(`${deps.model.provider.name}${deps.readArticle ? "+artigo" : ""}`);
const MAX_ATTEMPTS = 3;

const DEFAULT_CONNECTOR_RUNTIME: ConnectorRuntime = {
  bases: DEFAULT_CONNECTOR_BASES,
  credentials: {},
};

export interface IngestDeps {
  sql: Sql;
  /** A plain string is a full response without validators (fixtures, tests). */
  fetchFeed: (
    url: string,
    validators: {
      etag: string | null;
      lastModified: string | null;
      accept?: "feed" | "html" | "json";
      headers?: Record<string, string>;
      maxBytes?: number;
    },
  ) => Promise<string | FetchResult>;
  model: Omit<CallContext, "sql" | "promptVersion">;
  language: string;
  now?: () => Date;
  /** Article page as HTML, for member submissions (N-11) and listing sources. Without it, both wait. */
  fetchPage?: (url: string) => Promise<string>;
  /**
   * Main text of the article for scoring and writing (ARTICLE_READING, Q-02). Absent = feed excerpt only. The text
   * reaches the model and nothing else: it is never stored or shown.
   */
  readArticle?: (url: string) => Promise<string | null>;
  /** Official/BYOK connector bases and server-env credentials (never stored in the DB). */
  connectors?: ConnectorRuntime;
}

export interface CollectReport {
  sourceId: string;
  added: number;
  changed: number;
  archived: number;
  duplicates: number;
  sightings: number;
  invalid: number;
  /** The feed answered 304: nothing changed since the last full response. */
  notModified: boolean;
  healthState: SourceHealthState;
  error: string | null;
}

interface Source {
  id: string;
  name: string;
  kind: CreatableSourceKind;
  feedUrl: string;
  /** web_list only: article links start with this. */
  linkPrefix: string | null;
  tier: "T1" | "T1_5" | "T2";
  etag: string | null;
  lastModified: string | null;
  config: SourceConfig | null;
  listingState?: ListingState | null;
}

/** Max age before archiving without scoring: 72h for RSS/web_list, up to configured windowDays (max 30d) for 30d connectors. */
function maxAgeHoursFor(source: Source): number {
  const configured = source.config?.windowDays;
  if (typeof configured === "number" && configured >= 1) {
    return Math.min(30, configured) * 24;
  }
  if (source.kind !== "rss" && source.kind !== "web_list") return 30 * 24;
  return MAX_AGE_HOURS;
}

async function linkDiscoveries(tx: Tx, rawId: string) {
  await tx`INSERT INTO content.story_sightings (story_id, source_id, source_name, original_url, observed_at)
    SELECT s.id,d.source_id,d.source_name,d.original_url,d.observed_at
    FROM content.raw_discoveries d JOIN content.raw_items r ON r.id=d.raw_item_id
    JOIN content.stories s ON s.canonical_url=r.canonical_url AND s.source_id IS DISTINCT FROM d.source_id
    WHERE d.raw_item_id=${rawId} AND s.status <> 'retracted' ON CONFLICT DO NOTHING`;
}

export async function collectSource(
  deps: IngestDeps,
  source: Source,
  writeAfter?: Promise<void>,
): Promise<CollectReport> {
  const { sql } = deps;
  const now = deps.now?.() ?? new Date();
  const report: CollectReport = {
    sourceId: source.id,
    added: 0,
    changed: 0,
    archived: 0,
    duplicates: 0,
    sightings: 0,
    invalid: 0,
    notModified: false,
    healthState: "ok",
    error: null,
  };
  await sql`UPDATE content.sources SET last_attempt_at = now() WHERE id = ${source.id}`;
  try {
    let entries: FeedEntry[];
    let listingState: ListingState | null = null;
    let listingPending = false;
    let nextEtag: string | null = null;
    let nextLastModified: string | null = null;

    if (source.kind === "rss" || source.kind === "web_list") {
      const listing = source.kind === "web_list";
      if (listing && !deps.fetchPage) throw new Error("leitura de páginas indisponível neste worker");
      const fetched = await deps.fetchFeed(source.feedUrl, {
        etag: listing ? null : source.etag,
        lastModified: listing ? null : source.lastModified,
        accept: listing ? "html" : "feed",
      });
      const res =
        typeof fetched === "string"
          ? { notModified: false as const, body: fetched, etag: null, lastModified: null }
          : fetched;
      if (res.notModified) {
        report.notModified = true;
        report.healthState = "ok";
        await sql`UPDATE content.sources SET last_success_at = now(), last_error = NULL, health_state = 'ok',
          adaptive_idle_since = ${adaptiveIdleSince(sql, now.toISOString(), true)}, retry_after_at = NULL WHERE id = ${source.id}`;
        return report;
      }
      if (listing && deps.fetchPage) {
        const found = await listedEntries(
          sql,
          deps.fetchPage,
          { ...source, linkPrefix: source.linkPrefix ?? source.feedUrl },
          res.body,
          now,
        );
        listingState = found.state;
        listingPending = found.pending;
        entries = found.entries;
        report.invalid += found.invalid;
      } else {
        entries = parseFeed(res.body);
      }
      nextEtag = listing ? null : res.etag;
      nextLastModified = listing ? null : res.lastModified;
    } else {
      const out = await collectByConnector(
        {
          kind: source.kind,
          feedUrl: source.feedUrl,
          config: source.config ?? {},
          etag: source.etag,
          lastModified: source.lastModified,
        },
        deps.fetchFeed as ConnectorFetch,
        deps.connectors ?? DEFAULT_CONNECTOR_RUNTIME,
        now,
      );
      if (out.notModified) {
        report.notModified = true;
        report.healthState = "ok";
        await sql`UPDATE content.sources SET last_success_at = now(), last_error = NULL, health_state = 'ok', retry_after_at = NULL WHERE id = ${source.id}`;
        return report;
      }
      entries = out.entries;
      nextEtag = out.etag;
      nextLastModified = out.lastModified;
      if (out.trending && out.trending.repos.length > 0) {
        // Persist the structured trending edition alongside raw_items (zero LLM during collect; worker summarizes next).
        await persistAndEnrichTrending({ sql, model: { ...deps.model, dailyLimit: 0 } }, out.trending.repos, {
          period: out.trending.period,
          languageFilter: out.trending.language,
          snapshotDate: out.trending.snapshotDate,
          capturedAt: now,
        });
      }
    }

    const maxAgeMs = maxAgeHoursFor(source) * 3_600_000;
    await writeAfter;
    await sql.begin(async (tx) => {
      // All collectors, including manual refresh, share the short write phase. Network I/O stays outside it.
      await tx`SELECT pg_advisory_xact_lock(4201102)`;
      for (const e of entries) {
        let canonical: string;
        try {
          canonical = canonicalUrl(e.link).toString();
        } catch {
          report.invalid++;
          continue;
        }
        const hash = createHash("sha256")
          .update(`${e.title}\n${e.excerpt ?? ""}`)
          .digest("hex");
        const [other] = await tx<{ id: string; sourceId: string }[]>`
          SELECT id, source_id FROM content.raw_items WHERE canonical_url = ${canonical}
            AND NOT (source_id = ${source.id} AND guid = ${e.guid}) FOR UPDATE`;
        if (other) {
          report.duplicates++;
          if (other.sourceId !== source.id) {
            const inserted =
              await tx`INSERT INTO content.raw_discoveries (raw_item_id, source_id, source_name, original_url)
              VALUES (${other.id}, ${source.id}, ${source.name}, ${e.link}) ON CONFLICT DO NOTHING`;
            if (inserted.count) {
              report.sightings++;
              await linkDiscoveries(tx, other.id);
            }
          }
          continue;
        }
        const old = e.publishedAt !== null && Date.parse(e.publishedAt) < now.getTime() - maxAgeMs;
        const [row] = await tx<{ inserted: boolean }[]>`
          INSERT INTO content.raw_items (source_id, guid, canonical_url, original_url, title, excerpt, published_at, content_hash, status)
          VALUES (${source.id}, ${e.guid}, ${canonical}, ${e.link}, ${e.title}, ${e.excerpt}, ${e.publishedAt}, ${hash},
            ${old ? "archived" : "discovered"})
          ON CONFLICT (source_id, guid) DO UPDATE SET title = EXCLUDED.title, excerpt = EXCLUDED.excerpt,
            published_at = EXCLUDED.published_at, content_hash = EXCLUDED.content_hash, revision = content.raw_items.revision + 1,
            status = CASE WHEN content.raw_items.status = 'archived' THEN 'archived' ELSE 'discovered' END, attempts = 0, error = NULL
          WHERE content.raw_items.content_hash <> EXCLUDED.content_hash
          RETURNING (xmax = 0) AS inserted`;
        if (!row) continue;
        if (!row.inserted) report.changed++;
        else if (old) report.archived++;
        else report.added++;
      }
    });

    const healthState: SourceHealthState = report.invalid > 0 ? "partial" : entries.length === 0 ? "no_results" : "ok";
    const idle = !listingPending && report.invalid === 0 && report.added + report.changed + report.sightings === 0;
    report.healthState = healthState;
    // Validators are kept only after the items are safely stored, so a failed run fetches the full feed again.
    await sql`UPDATE content.sources SET last_success_at = now(), last_error = NULL, health_state = ${healthState},
              listing_state = ${listingState ? sql.json(listingState as never) : null},
              adaptive_idle_since = ${adaptiveIdleSince(sql, now.toISOString(), idle)},
              retry_after_at = NULL, etag = ${nextEtag}, last_modified = ${nextLastModified} WHERE id = ${source.id}`;
  } catch (error) {
    const classified = classifySourceError(error);
    report.error = classified.message;
    report.healthState = classified.state;
    const retryAfterAt =
      classified.retryAfterMs !== null ? new Date(now.getTime() + classified.retryAfterMs).toISOString() : null;
    await sql`UPDATE content.sources
              SET adaptive_idle_since = NULL, last_error = ${classified.message}, health_state = ${classified.state}, retry_after_at = ${retryAfterAt}
              WHERE id = ${source.id}`;
  }
  return report;
}

interface Pending {
  id: string;
  sourceId: string;
  sourceName: string;
  tier: Source["tier"];
  title: string;
  excerpt: string | null;
  originalUrl: string;
  canonicalUrl: string;
  publishedAt: string | null;
  observedAt: string;
  contentHash: string;
  forcedBy: string | null;
}

export type Outcome = "selected" | "under_review" | "not_selected" | "rejected" | "failed" | "deferred";

async function setStatus(sql: Sql, id: string, status: string, extra: { a?: number; b?: number; error?: string } = {}) {
  await sql`UPDATE content.raw_items SET status = ${status}, score_a = coalesce(${extra.a ?? null}, score_a),
            score_b = coalesce(${extra.b ?? null}, score_b), error = ${extra.error ?? null} WHERE id = ${id}`;
}

export async function evaluateItem(
  deps: IngestDeps,
  item: Pending,
  topics: ReadonlySet<string>,
): Promise<Outcome | "busy"> {
  const { sql } = deps;
  const ctx: CallContext = { sql, promptVersion: PROMPT_VERSION, ...deps.model };
  const user = material(item);
  try {
    const pre = await callModel(ctx, item.id, "prefilter", user);
    // A curator's "publicar mesmo assim" passes the prefilter and the gate; the model still scores and writes it.
    const forced = item.forcedBy !== null;
    if (pre.label === "BLOCK" && !forced) {
      await setStatus(sql, item.id, "rejected", { error: `pré-filtro: ${pre.reason}` });
      return "rejected";
    }
    // The prefilter only needs the headline; reading the article is paid once the item may matter.
    const article = deps.readArticle ? await deps.readArticle(item.originalUrl).catch(() => null) : null;
    const full = article ? [user, ARTICLE_LABEL, untrusted(article)].join("\n") : user;
    const a = (await callModel(ctx, item.id, "score_a", full)).attentionScore;
    const b = (await callModel(ctx, item.id, "score_b", full)).attentionScore;
    if (!forced && a + b < 2 * gate(deps)[item.tier]) {
      await setStatus(sql, item.id, "not_selected", { a, b });
      return "not_selected";
    }
    const w = await callModel(
      { ...ctx, promptVersion: WRITE_PROMPT_VERSION },
      item.id,
      "write",
      `${full}\nTópicos permitidos: ${[...topics].join(", ")}`,
    );
    const reviewReason = forced
      ? null
      : !item.publishedAt
        ? "sem data de publicação confiável"
        : Math.abs(a - b) >= DISAGREEMENT
          ? `avaliações divergentes (${a} e ${b})`
          : null;
    const published = await sql.begin(async (tx) => {
      const [current] =
        await tx`SELECT id FROM content.raw_items WHERE id=${item.id} AND content_hash=${item.contentHash} FOR UPDATE`;
      if (!current) return null;
      const result = await publishStory(tx, {
        sourceId: item.sourceId,
        canonicalUrl: item.canonicalUrl,
        originalUrl: item.originalUrl,
        sourceName: item.sourceName,
        originalPublishedAt: item.publishedAt,
        firstSeenAt: item.observedAt,
        headline: cleanText(w.headline, 300) ?? item.title,
        summary: cleanText(w.summary, 2000),
        selectionReason: cleanText(w.reason, 1000),
        language: deps.language,
        topics: w.topic && topics.has(w.topic) ? [w.topic] : [],
        editorialScore: editorialScore(gate(deps), item.tier, a, b),
        evidenceUrls: [item.originalUrl],
        publicationState: reviewReason ? "under_review" : "published",
        reviewReason,
        provenance: {
          provider: PROVIDER,
          upstreamId: item.id,
          modelVersion: deps.model.provider.name,
          policyVersion: `${PROMPT_VERSION}+${WRITE_PROMPT_VERSION}`,
        },
      });
      await tx`UPDATE content.raw_items SET status = 'selected', score_a = ${a}, score_b = ${b}, error = NULL WHERE id = ${item.id}`;
      if (result.id) {
        const fact = supportedFact(w.fact, [item.title, item.excerpt, article].join("\n"));
        await tx`UPDATE content.stories SET fact=${fact ? tx.json(fact) : null}, grouping_pending=true WHERE id=${result.id}`;
      }
      await linkDiscoveries(tx, item.id);
      return result;
    });
    // Grouping failures never undo a selection: the story just stays on its own until the durable pending flag is retried.
    if (!published) return "busy";
    if (published.id) {
      await groupStory({ sql, ...deps.model }, published.id).catch((error: unknown) =>
        console.error(JSON.stringify({ msg: "grouping failed", storyId: published.id, error: String(error) })),
      );
    }
    return reviewReason ? "under_review" : "selected";
  } catch (error) {
    // Budget and in-flight receipts leave the item for a later run; nothing is lost or paid twice.
    if (error instanceof ReceiptBusy) return "busy";
    if (error instanceof BudgetExceeded || error instanceof ProviderUnavailable) return "deferred";
    const message = String((error as Error).message).slice(0, 500);
    // An invalid answer is saved in its receipt and would be reused, so retrying it is pointless.
    const final = error instanceof InvalidModelOutput;
    await sql`UPDATE content.raw_items SET status = 'failed', error = ${message},
              attempts = CASE WHEN ${final} THEN ${MAX_ATTEMPTS} ELSE attempts + 1 END WHERE id = ${item.id}`;
    return "failed";
  }
}

// Schedule one source per host at a time. Independent downloads overlap, while
// committing in launch order keeps the owner of a mirrored URL independent of network latency.
async function collectDue(deps: IngestDeps, sources: Source[], late: () => boolean) {
  const pending = sources.map((source, index) => ({
    source,
    index,
    host: URL.parse(source.feedUrl)?.hostname ?? source.kind,
  }));
  const active = new Set<string>();
  const reports: CollectReport[] = [];
  let tail = Promise.resolve();
  const worker = async () => {
    while (!late()) {
      const next = pending.findIndex((task) => !active.has(task.host));
      if (next < 0) return;
      const [task] = pending.splice(next, 1);
      if (!task) return;
      active.add(task.host);
      const prior = tail;
      const ticket = Promise.withResolvers<void>();
      tail = ticket.promise;
      try {
        reports[task.index] = await collectSource(deps, task.source, prior);
      } finally {
        await prior;
        ticket.resolve();
        active.delete(task.host);
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: 3 }, worker));
  for (const r of results) if (r.status === "rejected") throw r.reason;
  return reports.filter(Boolean);
}

export function collectionSummary(reports: CollectReport[], due: number) {
  const failed = reports.filter((r) => r.error !== null).length;
  const partial = reports.filter((r) => r.healthState === "partial").length;
  const skipped = due - reports.length;
  return {
    status: !reports.length
      ? "not_attempted"
      : failed === reports.length
        ? "failed"
        : failed || partial || skipped
          ? "partial"
          : "ok",
    due,
    attempted: reports.length,
    skipped,
    failed,
    partial,
    unchanged: reports.filter((r) => r.notModified).length,
    empty: reports.filter((r) => r.healthState === "no_results").length,
    added: reports.reduce((n, r) => n + r.added, 0),
    duplicates: reports.reduce((n, r) => n + r.duplicates, 0),
  };
}

export interface IngestReport {
  regrouped: number;
  collection: ReturnType<typeof collectionSummary>;
  collected: CollectReport[];
  submissions: IntakeReport | null;
  outcomes: Record<Outcome, number>;
  /** The time budget ran out: due sources and pending items left over wait for the next run. */
  outOfTime: boolean;
}

/** One run: collect every due active source (respecting Retry-After cooldowns), then evaluate pending items oldest first. */
export async function runIngest(
  deps: IngestDeps,
  options: { force?: boolean; limit?: number; deadline?: number } = {},
): Promise<IngestReport> {
  const { sql } = deps;
  const now = deps.now?.() ?? new Date();
  // Hosted runs have a hard time limit: stop starting new work at the deadline; nothing in flight is cut.
  const late = () => options.deadline !== undefined && Date.now() > options.deadline;
  const sources = await sql<Source[]>`
    SELECT id, name, kind, feed_url, link_prefix, tier, etag, last_modified, listing_state, config FROM content.sources
    WHERE active AND kind <> 'submission'
      AND (${options.force ?? false} OR retry_after_at IS NULL OR retry_after_at <= ${now.toISOString()}::timestamptz)
      AND (${options.force ?? false} OR last_attempt_at IS NULL OR last_attempt_at < ${now.toISOString()}::timestamptz - make_interval(mins => ${effectiveInterval(sql, now.toISOString())}))
    ORDER BY tier, id`;
  const collected = await collectDue(deps, sources, late);
  const submissions = deps.fetchPage && !late() ? await intakeSubmissions(sql, deps.fetchPage) : null;
  const topics = new Set((await sql<{ slug: string }[]>`SELECT slug FROM content.topics`).map((t) => t.slug));
  // Retry a bounded slice of previously unfinished grouping. No selection
  // or writing call is repeated. A provider-wide stop leaves other work pending.
  const unfinished = await sql<{ id: string }[]>`
    SELECT id FROM content.stories WHERE grouping_pending AND status <> 'retracted'
    ORDER BY synced_at, id LIMIT 10`;
  let regrouped = 0;
  for (const { id } of unfinished) {
    if (late()) break;
    try {
      await groupStory({ sql, ...deps.model }, id);
      regrouped++;
    } catch (error) {
      if (error instanceof ProviderUnavailable || error instanceof BudgetExceeded) break;
      console.error(JSON.stringify({ msg: "grouping retry failed", storyId: id, error: String(error) }));
    }
  }
  const pending = await sql<Pending[]>`
    SELECT r.id, r.source_id, s.name AS source_name, s.tier, r.title, r.excerpt, r.original_url, r.canonical_url,
      r.published_at, r.observed_at, r.content_hash, r.forced_by
    FROM content.raw_items r JOIN content.sources s ON s.id = r.source_id
    WHERE r.status = 'discovered' OR (r.status = 'failed' AND r.attempts < ${MAX_ATTEMPTS})
    ORDER BY r.observed_at, r.id LIMIT ${options.limit ?? 50}`;
  const outcomes: Record<Outcome, number> = {
    selected: 0,
    under_review: 0,
    not_selected: 0,
    rejected: 0,
    failed: 0,
    deferred: 0,
  };
  for (const item of pending) {
    if (late()) break;
    const outcome = await evaluateItem(deps, item, topics);
    outcomes[outcome === "busy" ? "deferred" : outcome]++;
    if (outcome === "deferred") break; // A busy individual receipt does not stop the queue.
  }
  await settleSubmissions(sql);
  return {
    collected,
    regrouped,
    collection: collectionSummary(collected, sources.length),
    submissions,
    outcomes,
    outOfTime: late(),
  };
}
