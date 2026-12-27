// N-01: curators see source health and failures, pause/resume sources and change their cadence; admins register
// sources and change name, feed URL, connector config and tier (docs/09 RBAC). Every change is audited with
// before/after. A source is never deleted: pausing keeps its items and stories traceable.
import {
  type BodyOut,
  type CollectNowResult,
  type ConnectorReadiness,
  type CreatableSourceKind,
  type endpoints,
  SourceConfig,
  type SourceHealthState,
  type SourceKind,
} from "@optnews/contracts";
import type { Config } from "../config.ts";
import type { Db, Sql } from "../db/index.ts";
import { assertPublicUrl, type Lookup } from "../content/url-guard.ts";
import { conflict, invalid, notFound } from "../http/problem.ts";
import { type Actor, authorize } from "../identity/policy.ts";
import { audit } from "../ops/record.ts";
import {
  type ConnectorBases,
  type ConnectorRuntime,
  DEFAULT_CONNECTOR_BASES,
  resolveConnectorUrl,
} from "./connectors.ts";
import { guardedFetch } from "./fetch.ts";
import type { ListingState } from "./listing.ts";
import { heuristicProvider } from "./model.ts";
import { collectSource } from "./pipeline.ts";
import { thresholdsFor } from "./prompts.ts";

type Tier = "T1" | "T1_5" | "T2";

interface Row {
  id: string;
  name: string;
  tier: Tier;
  kind: SourceKind;
  active: boolean;
  feedUrl: string;
  linkPrefix: string | null;
  intervalMinutes: number;
  licensePolicy: "summary_link";
  healthState: SourceHealthState;
  retryAfterAt: string | null;
  config: unknown;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  pending: number;
  selected: number;
  notSelected: number;
  rejected: number;
  archived: number;
  failed: number;
  published: number;
  underReview: number;
  week: number[];
}

const count = (db: Db, status: string) =>
  db`(SELECT count(*)::int FROM content.raw_items r WHERE r.source_id = s.id AND r.status = ${status})`;

const SELECT = (db: Db) => db`
  SELECT s.id, s.name, s.tier, s.kind, s.active, s.feed_url, s.link_prefix, s.interval_minutes, s.license_policy,
    s.health_state, s.retry_after_at, s.config,
    s.last_attempt_at, s.last_success_at, s.last_error,
    ${count(db, "discovered")} AS pending, ${count(db, "selected")} AS selected, ${count(db, "not_selected")} AS not_selected,
    ${count(db, "rejected")} AS rejected, ${count(db, "archived")} AS archived, ${count(db, "failed")} AS failed,
    (SELECT count(*)::int FROM content.stories st WHERE st.source_id = s.id AND st.status = 'published') AS published,
    (SELECT count(*)::int FROM content.stories st WHERE st.source_id = s.id AND st.status = 'under_review') AS under_review,
    (SELECT array_agg(
        (SELECT count(*)::int FROM content.raw_items r
          WHERE r.source_id = s.id AND (r.observed_at AT TIME ZONE ${TZ})::date = d.day)
        ORDER BY d.day)
      FROM (SELECT (now() AT TIME ZONE ${TZ})::date - k AS day FROM generate_series(0, 6) k) d) AS week
  FROM content.sources s`;

const TZ = "America/Sao_Paulo";

/** One row per day of the last 12 weeks: published stories (by first sighting), comments and proposals. */
export async function activity(db: Db, actor: Actor) {
  authorize(actor, "moderate");
  const days = await db<{ date: string; stories: number; comments: number; proposals: number }[]>`
    WITH d AS (SELECT ((now() AT TIME ZONE ${TZ})::date - k) AS day FROM generate_series(0, 83) k)
    SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
      (SELECT count(*)::int FROM content.stories st
        WHERE st.status = 'published' AND (st.first_seen_at AT TIME ZONE ${TZ})::date = d.day) AS stories,
      (SELECT count(*)::int FROM community.comments c
        WHERE c.status = 'visible' AND (c.created_at AT TIME ZONE ${TZ})::date = d.day) AS comments,
      (SELECT count(*)::int FROM meetups.proposals p WHERE (p.created_at AT TIME ZONE ${TZ})::date = d.day) AS proposals
    FROM d ORDER BY d.day`;
  return { days };
}

/** The gate shown is the one the active model is held to. */
function view({ pending, selected, notSelected, rejected, archived, failed, config, ...s }: Row, model: string) {
  const parsed = SourceConfig.safeParse(config ?? {});
  return {
    ...s,
    config: parsed.success ? parsed.data : {},
    threshold: thresholdsFor(model)[s.tier],
    items: { pending, selected, notSelected, rejected, archived, failed },
  };
}

export async function listSources(db: Db, actor: Actor, model: string) {
  authorize(actor, "moderate");
  const rows = await db<Row[]>`${SELECT(db)} ORDER BY s.active DESC, s.name`;
  return rows.map((r) => view(r, model));
}

export async function getSource(db: Db, actor: Actor, id: string, model: string) {
  authorize(actor, "moderate");
  const [row] = await db<Row[]>`${SELECT(db)} WHERE s.id = ${id}`;
  if (!row) throw notFound();
  const recent = await db<
    {
      id: string;
      title: string;
      url: string;
      status: "discovered" | "archived" | "rejected" | "not_selected" | "selected" | "failed";
      error: string | null;
      scoreA: number | null;
      scoreB: number | null;
      publishedAt: string | null;
      observedAt: string;
      storyId: string | null;
    }[]
  >`
    SELECT r.id, r.title, r.original_url AS url, r.status, r.error, r.score_a, r.score_b, r.published_at, r.observed_at,
      (SELECT st.id FROM content.stories st WHERE st.upstream_id = r.id::text) AS story_id
    FROM content.raw_items r WHERE r.source_id = ${id} ORDER BY r.observed_at DESC, r.id LIMIT 30`;
  return {
    ...view(row, model),
    recent: recent.map(({ scoreA, scoreB, ...r }) => ({
      ...r,
      scores: scoreA === null || scoreB === null ? null : ([scoreA, scoreB] as [number, number]),
    })),
  };
}

export interface SourceDeps {
  /** Dev-only hosts that may be private (local fake feeds); empty in every shared environment. */
  privateHosts: readonly string[];
  lookup?: Lookup;
  /** Name of the active model provider, whose selection gates the views show. */
  model: string;
  /** Base URLs for typed connectors when deriving canonical feed URLs. */
  connectorBases?: ConnectorBases;
}

/** Feed URLs pass the same guard as submitted links, except the dev-only private hosts. */
async function checkedFeedUrl(raw: string, deps: SourceDeps): Promise<string> {
  try {
    if (deps.privateHosts.includes(new URL(raw).hostname)) return new URL(raw).toString();
  } catch {
    // Malformed: let the guard produce the 422.
  }
  return (await assertPublicUrl(raw, deps.lookup)).toString();
}

/**
 * Article links of a listing must stay on the listing's own site, so a page full of ads or partner links cannot feed
 * the pipeline from elsewhere. Defaults to everything under the listing address.
 */
function checkedPrefix(raw: string | undefined, listing: string): string {
  const prefix = raw ?? (listing.endsWith("/") ? listing : `${listing}/`);
  let url: URL;
  try {
    url = new URL(prefix);
  } catch {
    throw invalid("O prefixo dos links precisa ser um endereço completo (https://…).");
  }
  if (url.host !== new URL(listing).host) throw invalid("O prefixo dos links precisa ser do mesmo site da listagem.");
  return url.toString();
}

const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);

function deriveFeedUrl(
  kind: BodyOut<typeof endpoints.createSource>["kind"],
  explicitUrl: string | undefined,
  config: SourceConfig,
  deps: SourceDeps,
): string {
  if (kind === "rss" || kind === "web_list") {
    if (!explicitUrl) throw invalid("Informe o endereço do feed ou da listagem.");
    return explicitUrl;
  }
  try {
    const derived = resolveConnectorUrl(kind, config, deps.connectorBases ?? DEFAULT_CONNECTOR_BASES);
    return explicitUrl ?? derived;
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : "Configuração do conector inválida.");
  }
}

export async function createSource(
  db: Db,
  actor: Actor,
  input: BodyOut<typeof endpoints.createSource>,
  deps: SourceDeps,
  requestId: string,
) {
  authorize(actor, "administer");
  const config = SourceConfig.parse(input.config ?? {});
  const rawUrl = deriveFeedUrl(input.kind, input.feedUrl, config, deps);
  const feedUrl = await checkedFeedUrl(rawUrl, deps);
  const linkPrefix = input.kind === "web_list" ? checkedPrefix(input.linkPrefix, feedUrl) : null;
  const id = input.id ?? slug(input.name);
  if (id.length < 2) throw conflict("Não foi possível derivar um identificador do nome; informe um id.");
  const [sameUrl] = await db<{ id: string }[]>`SELECT id FROM content.sources WHERE feed_url = ${feedUrl}`;
  if (sameUrl) throw conflict(`Este feed já está cadastrado como "${sameUrl.id}".`);
  const inserted = await db`
    INSERT INTO content.sources (id, name, kind, feed_url, link_prefix, tier, interval_minutes, config)
    VALUES (${id}, ${input.name}, ${input.kind}, ${feedUrl}, ${linkPrefix}, ${input.tier}, ${input.intervalMinutes}, ${db.json(config as never)})
    ON CONFLICT (id) DO NOTHING RETURNING id`;
  if (inserted.length === 0) throw conflict(`Já existe uma fonte com o identificador "${id}".`);
  await audit(db, {
    actorId: actor.id,
    action: "content.source.created",
    targetType: "source",
    targetId: id,
    detail: {
      after: {
        name: input.name,
        kind: input.kind,
        feedUrl,
        linkPrefix,
        tier: input.tier,
        intervalMinutes: input.intervalMinutes,
        config,
      },
    },
    requestId,
  });
  return getSource(db, actor, id, deps.model);
}

export async function updateSource(
  db: Db,
  actor: Actor,
  id: string,
  input: BodyOut<typeof endpoints.updateSource>,
  deps: SourceDeps,
  requestId: string,
) {
  authorize(actor, "moderate");
  if (
    input.name !== undefined ||
    input.feedUrl !== undefined ||
    input.linkPrefix !== undefined ||
    input.tier !== undefined ||
    input.config !== undefined
  ) {
    authorize(actor, "administer");
  }
  const [current] = await db<
    {
      kind: Row["kind"];
      name: string;
      feedUrl: string;
      linkPrefix: string | null;
      tier: Tier;
      active: boolean;
      intervalMinutes: number;
      config: unknown;
    }[]
  >`SELECT kind, name, feed_url, link_prefix, tier, active, interval_minutes, config FROM content.sources WHERE id = ${id} FOR UPDATE`;
  if (!current) throw notFound();
  const prevConfigParsed = SourceConfig.safeParse(current.config ?? {});
  const prevConfig = prevConfigParsed.success ? prevConfigParsed.data : {};
  const nextConfig = input.config === undefined ? prevConfig : SourceConfig.parse(input.config);
  const { kind, config: _, ...beforeBase } = current;
  const before = { ...beforeBase, config: prevConfig };

  let feedUrl = before.feedUrl;
  if (input.feedUrl !== undefined) {
    feedUrl = await checkedFeedUrl(input.feedUrl, deps);
  } else if (input.config !== undefined && kind !== "rss" && kind !== "web_list" && kind !== "submission") {
    feedUrl = await checkedFeedUrl(deriveFeedUrl(kind, undefined, nextConfig, deps), deps);
  }

  if (feedUrl !== before.feedUrl) {
    const [other] = await db<
      { id: string }[]
    >`SELECT id FROM content.sources WHERE feed_url = ${feedUrl} AND id <> ${id}`;
    if (other) throw conflict(`Este feed já está cadastrado como "${other.id}".`);
  }
  if (input.linkPrefix !== undefined && kind !== "web_list")
    throw invalid("Só fontes de listagem têm prefixo de links.");
  const after = {
    name: input.name ?? before.name,
    feedUrl,
    linkPrefix:
      kind === "web_list" && (input.linkPrefix !== undefined || feedUrl !== before.feedUrl)
        ? checkedPrefix(input.linkPrefix ?? before.linkPrefix ?? undefined, feedUrl)
        : before.linkPrefix,
    tier: input.tier ?? before.tier,
    active: input.active ?? before.active,
    intervalMinutes: input.intervalMinutes ?? before.intervalMinutes,
    config: nextConfig,
  };
  const changed = Object.fromEntries(
    Object.entries(after).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k as keyof typeof before])),
  ) as Partial<typeof after>;
  if (Object.keys(changed).length > 0) {
    // A cadence preference must not bypass Retry-After or discard a listing cursor.
    const { adaptiveCadence: oldCadence, ...oldConnector } = prevConfig;
    const { adaptiveCadence: newCadence, ...newConnector } = nextConfig;
    const resetErrors =
      changed.feedUrl !== undefined ||
      changed.linkPrefix !== undefined ||
      JSON.stringify(oldConnector) !== JSON.stringify(newConnector);
    const collectSoon = resetErrors || changed.active === true;
    const resetQuiet =
      oldCadence !== newCadence || collectSoon || changed.tier !== undefined || changed.intervalMinutes !== undefined;
    await db`
      UPDATE content.sources SET name = ${after.name}, feed_url = ${after.feedUrl}, link_prefix = ${after.linkPrefix},
        tier = ${after.tier}, active = ${after.active}, interval_minutes = ${after.intervalMinutes},
        config = ${db.json(after.config as never)},
        last_attempt_at = CASE WHEN ${collectSoon} THEN NULL ELSE last_attempt_at END,
        retry_after_at = CASE WHEN ${collectSoon} THEN NULL ELSE retry_after_at END,
        listing_state = CASE WHEN ${resetErrors} THEN NULL ELSE listing_state END,
        adaptive_idle_since = CASE WHEN ${resetQuiet} THEN NULL ELSE adaptive_idle_since END,
        last_error = CASE WHEN ${resetErrors} THEN NULL ELSE last_error END,
        health_state = CASE WHEN ${resetErrors} THEN 'idle' ELSE health_state END,
        etag = CASE WHEN ${resetErrors} THEN NULL ELSE etag END,
        last_modified = CASE WHEN ${resetErrors} THEN NULL ELSE last_modified END
      WHERE id = ${id}`;
    const old = Object.fromEntries(Object.keys(changed).map((k) => [k, before[k as keyof typeof before]]));
    await audit(db, {
      actorId: actor.id,
      action:
        changed.active === false
          ? "content.source.paused"
          : changed.active
            ? "content.source.resumed"
            : "content.source.updated",
      targetType: "source",
      targetId: id,
      detail: { before: old, after: changed },
      requestId,
    });
  }
  return getSource(db, actor, id, deps.model);
}

/** Reports which connectors are ready on this server (booleans only; never leaks secret values). */
export function connectorReadiness(actor: Actor, config: Config): ConnectorReadiness[] {
  authorize(actor, "moderate");
  return [
    {
      kind: "rss",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Feeds RSS 2.0 e Atom oficiais de blogs, newsletters e perfis públicos (incl. Bluesky RSS).",
    },
    {
      kind: "web_list",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Páginas de listagem sem feed (ex.: Anthropic/Claude), lendo só metadados de prévia.",
    },
    {
      kind: "hackernews",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Algolia HN Search API oficial, com filtro de janela (até 30d) e pontos mínimos.",
    },
    {
      kind: "arxiv",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "API Atom oficial do arXiv com filtro submittedDate aplicado antes de max_results.",
    },
    {
      kind: "github_releases",
      configured: true,
      requiresKey: false,
      envVar: "GITHUB_TOKEN",
      mode: "official_free",
      note: config.GITHUB_TOKEN
        ? "GitHub REST API autenticada com GITHUB_TOKEN (5.000 req/h)."
        : "GitHub REST API pública (60 req/h). Configure GITHUB_TOKEN para ampliar o limite.",
    },
    {
      kind: "github_trending",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Página pública GitHub Trending (diário, semanal ou mensal): alimenta Código em alta e o radar sem baixar README integral.",
    },
    {
      kind: "reddit",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Feed RSS oficial do Reddit por subreddit ou busca, sem cookies nem sessão pessoal.",
    },
    {
      kind: "youtube",
      configured: true,
      requiresKey: false,
      envVar: null,
      mode: "official_free",
      note: "Feed Atom oficial por canal (título, descrição curta e link; nunca baixa transcrições).",
    },
    {
      kind: "x_api",
      configured: Boolean(config.X_BEARER_TOKEN),
      requiresKey: true,
      envVar: "X_BEARER_TOKEN",
      mode: "official_byok",
      note: config.X_BEARER_TOKEN
        ? "X API v2 oficial ativa via X_BEARER_TOKEN."
        : "Defina X_BEARER_TOKEN no servidor para ativar busca oficial no X (nunca usa cookies).",
    },
    {
      kind: "scrapecreators",
      configured: Boolean(config.SCRAPECREATORS_API_KEY),
      requiresKey: true,
      envVar: "SCRAPECREATORS_API_KEY",
      mode: "partner_byok",
      note: config.SCRAPECREATORS_API_KEY
        ? "ScrapeCreators BYOK ativo para TikTok, Instagram e LinkedIn (summary + link)."
        : "Defina SCRAPECREATORS_API_KEY no servidor para ativar TikTok, Instagram e LinkedIn.",
    },
  ];
}

/**
 * Triggers one on-demand collection pass for a single source (collection only, zero LLM cost).
 * Respects SSRF guard, Retry-After cooldowns, and writes an audit event.
 */
export async function collectSourceNow(
  sql: Sql,
  actor: Actor,
  id: string,
  deps: SourceDeps & { connectors: ConnectorRuntime; language: string },
  requestId: string,
): Promise<CollectNowResult> {
  authorize(actor, "moderate");
  const [source] = await sql<
    {
      id: string;
      name: string;
      kind: SourceKind;
      feedUrl: string;
      linkPrefix: string | null;
      tier: Tier;
      etag: string | null;
      lastModified: string | null;
      listingState: ListingState | null;
      config: unknown;
      retryAfterAt: string | null;
    }[]
  >`SELECT id, name, kind, feed_url, link_prefix, tier, etag, last_modified, listing_state, config, retry_after_at
    FROM content.sources WHERE id = ${id}`;
  if (!source) throw notFound();
  if (source.kind === "submission") throw invalid("Indicações da comunidade não têm feed para coleta.");

  if (source.retryAfterAt && new Date(source.retryAfterAt).getTime() > Date.now()) {
    return {
      sourceId: source.id,
      healthState: "rate_limited",
      added: 0,
      changed: 0,
      sightings: 0,
      archived: 0,
      duplicates: 0,
      notModified: false,
      error: "Fonte em espera após HTTP 429 (respeitando Retry-After).",
      retryAfterAt: source.retryAfterAt,
    };
  }

  const parsedConfig = SourceConfig.safeParse(source.config ?? {});
  const fetchPage = async (url: string) => {
    const res = await guardedFetch(url, {
      privateHosts: deps.privateHosts,
      accept: "html",
      maxBytes: 4 * 1024 * 1024,
    });
    return res.notModified ? "" : res.body;
  };

  const report = await collectSource(
    {
      sql,
      fetchFeed: (url, validators) => guardedFetch(url, { privateHosts: deps.privateHosts, ...validators }),
      fetchPage,
      model: { provider: heuristicProvider, dailyLimit: 0 },
      language: deps.language,
      connectors: deps.connectors,
    },
    {
      id: source.id,
      name: source.name,
      kind: source.kind as CreatableSourceKind,
      feedUrl: source.feedUrl,
      linkPrefix: source.linkPrefix,
      tier: source.tier,
      etag: source.etag,
      lastModified: source.lastModified,
      listingState: source.listingState,
      config: parsedConfig.success ? parsedConfig.data : {},
    },
  );

  const [after] = await sql<{ retryAfterAt: string | null }[]>`
    SELECT retry_after_at FROM content.sources WHERE id = ${id}`;

  await audit(sql, {
    actorId: actor.id,
    action: "content.source.collected_manual",
    targetType: "source",
    targetId: id,
    detail: {
      healthState: report.healthState,
      added: report.added,
      changed: report.changed,
      sightings: report.sightings,
      notModified: report.notModified,
      error: report.error,
    },
    requestId,
  });

  return {
    sourceId: report.sourceId,
    healthState: report.healthState,
    added: report.added,
    changed: report.changed,
    sightings: report.sightings,
    archived: report.archived,
    duplicates: report.duplicates,
    notModified: report.notModified,
    error: report.error,
    retryAfterAt: after?.retryAfterAt ?? null,
  };
}
