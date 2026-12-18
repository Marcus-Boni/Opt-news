// Read API & curator on-demand collection for "Código em alta" (GitHub Trending curated snapshots, ADR-0021).
// Never calls paid LLMs on a reader request: reads persisted snapshots, computes rank deltas & multi-day streaks,
// cross-links existing Opt News stories (ACL-safe) and pulls internal Optsolv memory at zero LLM cost.
import type {
  BodyOut,
  QueryOut,
  TrendingCollectResult,
  TrendingLanguageStat,
  TrendingPersistentRepo,
  TrendingRepoItem,
  TrendingResponse,
} from "@optnews/contracts";
import type { endpoints } from "@optnews/contracts";
import type { Db, Sql } from "../db/index.ts";
import { type Actor, authorize } from "../identity/policy.ts";
import { dayKey } from "../intelligence/briefing.ts";
import { guardedFetch } from "../intelligence/fetch.ts";
import { syncGithubTrending } from "../intelligence/github-trending.ts";
import { classifySourceError } from "../intelligence/health.ts";
import { heuristicProvider, type ModelProvider } from "../intelligence/model.ts";
import { audit } from "../ops/record.ts";
import { listedStories } from "../targets.ts";
import { findRelatedInternal } from "./stories.ts";

interface SnapshotRow {
  id: string;
  fullName: string;
  owner: string;
  name: string;
  url: string;
  githubDescription: string | null;
  language: string | null;
  languageColor: string | null;
  license: string | null;
  repoTopics: string[];
  rank: number;
  starsTotal: number;
  starsInPeriod: number;
  forksTotal: number;
  builtBy: string[];
  firstSeenAt: string;
  capturedAt: string;
  summaryHeadline: string | null;
  summaryWhatItDoes: string | null;
  summaryWhyTrending: string | null;
  summaryWhenToUse: string | null;
  bestPractices: string[];
  categoryTopic: string | null;
  aiTags: string[];
  aiGenerated: boolean;
  modelVersion: string | null;
  policyVersion: string | null;
  summarizedAt: string | null;
  storyId: string | null;
  storyHeadline: string | null;
  storyComments: number | null;
  storyProposals: number | null;
  storyInsights: number | null;
}

/**
 * Counts consecutive appearances ending at `targetDate` (working backwards across the available edition dates),
 * so weekend/holiday gaps between captures do not falsely break a repo's multi-edition streak.
 */
export function computeStreak(repoDates: ReadonlySet<string>, orderedEditionDatesDesc: readonly string[]): number {
  let streak = 0;
  for (const d of orderedEditionDatesDesc) {
    if (repoDates.has(d)) streak++;
    else break;
  }
  return Math.max(1, streak);
}

export async function getTrending(
  db: Db,
  actor: Actor,
  q: QueryOut<typeof endpoints.trending>,
): Promise<TrendingResponse> {
  const period = q.period;
  const editionFilter = "";

  const availableDates = await db<{ date: string; repoCount: number; capturedAt: string }[]>`
    SELECT snapshot_date AS date, repo_count, captured_at
    FROM content.trending_editions
    WHERE period = ${period} AND language_filter = ${editionFilter} AND repo_count > 0
    ORDER BY snapshot_date DESC
    LIMIT 30`;

  const targetDate = q.date ?? availableDates[0]?.date ?? null;
  if (!targetDate) {
    return {
      period,
      date: null,
      capturedAt: null,
      overview: null,
      overviewModelVersion: null,
      overviewPolicyVersion: null,
      summary: { totalRepos: 0, totalStarsInPeriod: 0, newEntries: 0, topLanguage: null, leaderStarsInPeriod: 0 },
      languages: [],
      items: [],
      persistentRepos: [],
      relatedInternal: [],
      availableDates,
    };
  }

  const [edition] = await db<
    { overview: string | null; modelVersion: string | null; policyVersion: string | null; capturedAt: string }[]
  >`
    SELECT overview, model_version, policy_version, captured_at
    FROM content.trending_editions
    WHERE period = ${period} AND snapshot_date = ${targetDate} AND language_filter = ${editionFilter}`;

  const [prevEdition] = await db<{ snapshotDate: string }[]>`
    SELECT snapshot_date FROM content.trending_editions
    WHERE period = ${period} AND language_filter = ${editionFilter} AND snapshot_date < ${targetDate} AND repo_count > 0
    ORDER BY snapshot_date DESC LIMIT 1`;

  const allRows = await db<SnapshotRow[]>`
    SELECT r.id, r.full_name, r.owner, r.name, r.url, r.github_description, r.language, r.language_color,
      r.license, r.repo_topics, ts.rank, ts.stars_total, ts.stars_in_period, ts.forks_total, ts.built_by,
      r.first_seen_at, ts.captured_at, r.summary_headline, r.summary_what_it_does, r.summary_why_trending,
      r.summary_when_to_use, r.best_practices, r.category_topic, r.ai_tags, r.ai_generated, r.model_version,
      r.policy_version, r.summarized_at,
      st.id AS story_id, st.headline AS story_headline,
      st.comments AS story_comments, st.proposals AS story_proposals, st.insights AS story_insights
    FROM content.trending_snapshots ts
    JOIN content.trending_repos r ON r.id = ts.repo_id
    LEFT JOIN LATERAL (
      SELECT s.id, s.headline,
        (SELECT count(*)::int FROM community.comments c WHERE c.target_type = 'story' AND c.target_id = s.id AND c.status = 'visible') AS comments,
        (SELECT count(*)::int FROM meetups.proposals p WHERE p.origin_story_id = s.id) AS proposals,
        (SELECT count(DISTINCT l.from_id)::int FROM knowledge.links l WHERE l.to_type = 'story' AND l.to_id = s.id) AS insights
      FROM content.stories s
      WHERE s.canonical_url = r.canonical_url AND ${listedStories(db, actor)}
      ORDER BY (s.status = 'published') DESC, s.sort_at DESC LIMIT 1
    ) st ON true
    WHERE ts.period = ${period} AND ts.snapshot_date = ${targetDate} AND ts.language_filter = ${editionFilter}
    ORDER BY ts.rank ASC`;

  const repoIds = allRows.map((r) => r.id);

  const [prevRanksRows, historyRows, persistentRows] = await Promise.all([
    prevEdition && repoIds.length > 0
      ? db<{ repoId: string; rank: number }[]>`
          SELECT repo_id, rank FROM content.trending_snapshots
          WHERE period = ${period} AND snapshot_date = ${prevEdition.snapshotDate}
            AND language_filter = ${editionFilter} AND repo_id = ANY(${repoIds}::uuid[])`
      : Promise.resolve([]),
    repoIds.length > 0
      ? db<{ repoId: string; snapshotDate: string }[]>`
          SELECT repo_id, snapshot_date FROM content.trending_snapshots
          WHERE period = ${period} AND language_filter = ${editionFilter}
            AND snapshot_date <= ${targetDate} AND repo_id = ANY(${repoIds}::uuid[])
          ORDER BY snapshot_date DESC`
      : Promise.resolve([]),
    db<TrendingPersistentRepo[]>`
      WITH recent_dates AS (
        SELECT snapshot_date FROM content.trending_editions
        WHERE period = ${period} AND language_filter = ${editionFilter} AND snapshot_date <= ${targetDate}
        ORDER BY snapshot_date DESC LIMIT 14
      )
      SELECT r.id, r.full_name, r.url, r.language, r.language_color,
        coalesce(r.summary_headline, r.github_description) AS headline,
        count(*)::int AS appearances,
        min(ts.rank)::int AS best_rank,
        (SELECT ts2.stars_in_period FROM content.trending_snapshots ts2
         WHERE ts2.repo_id = r.id AND ts2.period = ${period} AND ts2.language_filter = ${editionFilter}
           AND ts2.snapshot_date <= ${targetDate}
         ORDER BY ts2.snapshot_date DESC LIMIT 1)::int AS latest_stars_in_period
      FROM content.trending_snapshots ts
      JOIN recent_dates rd ON rd.snapshot_date = ts.snapshot_date
      JOIN content.trending_repos r ON r.id = ts.repo_id
      WHERE ts.period = ${period} AND ts.language_filter = ${editionFilter}
      GROUP BY r.id, r.full_name, r.url, r.language, r.language_color, r.summary_headline, r.github_description
      HAVING count(*) >= 2
      ORDER BY appearances DESC, best_rank ASC, latest_stars_in_period DESC
      LIMIT 6`,
  ]);

  const prevRankByRepo = new Map(prevRanksRows.map((p) => [p.repoId, p.rank]));
  const hasPreviousEdition = Boolean(prevEdition);
  const datesUpToTarget = availableDates.map((d) => d.date).filter((d) => d <= targetDate);
  const datesByRepo = new Map<string, Set<string>>();
  for (const h of historyRows) {
    let set = datesByRepo.get(h.repoId);
    if (!set) {
      set = new Set();
      datesByRepo.set(h.repoId, set);
    }
    set.add(h.snapshotDate);
  }

  // Compute full-edition language distribution before applying language/text filters so filter pills remain navigable.
  const langMap = new Map<string, TrendingLanguageStat>();
  for (const r of allRows) {
    if (!r.language) continue;
    const existing = langMap.get(r.language);
    if (existing) {
      existing.count++;
      existing.totalStarsInPeriod += r.starsInPeriod;
    } else {
      langMap.set(r.language, {
        language: r.language,
        color: r.languageColor,
        count: 1,
        totalStarsInPeriod: r.starsInPeriod,
      });
    }
  }
  const languages = [...langMap.values()].sort(
    (a, b) => b.count - a.count || b.totalStarsInPeriod - a.totalStarsInPeriod || a.language.localeCompare(b.language),
  );

  // Apply optional client filters (language & text search across repo name, description, dossier and tags).
  const langNeedle = q.language?.trim().toLowerCase() ?? "";
  const queryNeedle = q.q?.trim().toLowerCase() ?? "";
  const filteredRows = allRows.filter((r) => {
    if (langNeedle && (r.language ?? "").toLowerCase() !== langNeedle) return false;
    if (queryNeedle) {
      const hay = [
        r.fullName,
        r.githubDescription ?? "",
        r.language ?? "",
        r.summaryHeadline ?? "",
        r.summaryWhatItDoes ?? "",
        r.summaryWhenToUse ?? "",
        ...r.bestPractices,
        ...r.aiTags,
      ]
        .join(" ")
        .toLowerCase();
      return queryNeedle.split(/\s+/).every((tok) => hay.includes(tok));
    }
    return true;
  });

  const items: TrendingRepoItem[] = filteredRows.slice(0, q.limit).map((r) => {
    const previousRank = prevRankByRepo.get(r.id) ?? null;
    const rankDelta = previousRank !== null ? previousRank - r.rank : null;
    const isNew = hasPreviousEdition && previousRank === null;
    const repoDates = datesByRepo.get(r.id) ?? new Set([targetDate]);
    const streakDays = computeStreak(repoDates, datesUpToTarget);
    const appearances30d = Math.max(1, repoDates.size);

    return {
      id: r.id,
      fullName: r.fullName,
      owner: r.owner,
      name: r.name,
      url: r.url,
      githubDescription: r.githubDescription,
      language: r.language,
      languageColor: r.languageColor,
      license: r.license,
      repoTopics: r.repoTopics,
      rank: r.rank,
      previousRank,
      rankDelta,
      isNew,
      streakDays,
      appearances30d,
      starsTotal: r.starsTotal,
      starsInPeriod: r.starsInPeriod,
      forksTotal: r.forksTotal,
      builtBy: r.builtBy,
      firstSeenAt: r.firstSeenAt,
      capturedAt: r.capturedAt,
      dossier:
        r.summaryHeadline && r.summaryWhatItDoes
          ? {
              headline: r.summaryHeadline,
              whatItDoes: r.summaryWhatItDoes,
              whyTrending: r.summaryWhyTrending ?? "",
              whenToUse: r.summaryWhenToUse ?? "",
              bestPractices: r.bestPractices,
              categoryTopic: r.categoryTopic,
              tags: r.aiTags,
              aiGenerated: r.aiGenerated,
              modelVersion: r.modelVersion,
              policyVersion: r.policyVersion,
              summarizedAt: r.summarizedAt,
            }
          : null,
      linkedStory:
        r.storyId && r.storyHeadline
          ? {
              id: r.storyId,
              headline: r.storyHeadline,
              counts: {
                comments: r.storyComments ?? 0,
                proposals: r.storyProposals ?? 0,
                insights: r.storyInsights ?? 0,
              },
            }
          : null,
    };
  });

  const newEntries = hasPreviousEdition ? allRows.filter((r) => !prevRankByRepo.has(r.id)).length : 0;
  const totalStarsInPeriod = allRows.reduce((sum, r) => sum + r.starsInPeriod, 0);
  const leaderStarsInPeriod = allRows.reduce((max, r) => Math.max(max, r.starsInPeriod), 0);

  const memorySeed = [
    q.q ?? "",
    ...items.slice(0, 8).map((i) => `${i.name} ${i.dossier?.headline ?? i.githubDescription ?? ""}`),
  ]
    .filter(Boolean)
    .join(" ");
  const relatedInternal = memorySeed ? await findRelatedInternal(db, actor, memorySeed, { limit: 6 }) : [];

  return {
    period,
    date: targetDate,
    capturedAt: edition?.capturedAt ?? allRows[0]?.capturedAt ?? null,
    overview: edition?.overview ?? null,
    overviewModelVersion: edition?.modelVersion ?? null,
    overviewPolicyVersion: edition?.policyVersion ?? null,
    summary: {
      totalRepos: allRows.length,
      totalStarsInPeriod,
      newEntries,
      topLanguage: languages[0]?.language ?? null,
      leaderStarsInPeriod,
    },
    languages,
    items,
    persistentRepos: persistentRows,
    relatedInternal,
    availableDates,
  };
}

export interface CollectTrendingDeps {
  privateHosts: readonly string[];
  trendingBaseUrl: string;
  /** Real provider runs only in worker; synchronous HTTP collect uses simulated provider (0 cost) or skips LLM (dailyLimit 0). */
  allowSimulatedSummarize: boolean;
  provider?: ModelProvider;
  now?: () => Date;
}

/**
 * Curator/admin on-demand refresh of the GitHub Trending edition (zero paid LLM calls on HTTP request).
 * Respects SSRF guard and records an audit trail entry.
 */
export async function collectTrendingNow(
  sql: Sql,
  actor: Actor,
  input: BodyOut<typeof endpoints.collectTrending>,
  deps: CollectTrendingDeps,
  requestId: string,
): Promise<TrendingCollectResult> {
  authorize(actor, "moderate");
  const now = deps.now?.() ?? new Date();
  const snapshotDate = dayKey(now);
  try {
    const res = await syncGithubTrending(
      {
        sql,
        trendingBaseUrl: deps.trendingBaseUrl,
        fetchHtml: (url) =>
          guardedFetch(url, { privateHosts: deps.privateHosts, accept: "html", maxBytes: 4 * 1024 * 1024 }),
        model: {
          provider: deps.provider ?? heuristicProvider,
          dailyLimit: deps.allowSimulatedSummarize ? 100 : 0,
        },
        now: () => now,
      },
      { period: input.period, language: input.language, snapshotDate },
    );

    await audit(sql, {
      actorId: actor.id,
      action: "content.trending.collected_manual",
      targetType: "trending_edition",
      targetId: `${input.period}:${snapshotDate}`,
      detail: {
        period: input.period,
        language: input.language ?? null,
        captured: res.captured,
        summarized: res.summarized,
        overviewGenerated: res.overviewGenerated,
      },
      requestId,
    });

    return {
      period: res.period,
      snapshotDate: res.snapshotDate,
      captured: res.captured,
      summarized: res.summarized,
      overviewGenerated: res.overviewGenerated,
      healthState: "ok",
      error: null,
    };
  } catch (error) {
    const classified = classifySourceError(error);
    await audit(sql, {
      actorId: actor.id,
      action: "content.trending.collect_failed",
      targetType: "trending_edition",
      targetId: `${input.period}:${snapshotDate}`,
      detail: { period: input.period, state: classified.state, error: classified.message },
      requestId,
    });
    return {
      period: input.period,
      snapshotDate,
      captured: 0,
      summarized: 0,
      overviewGenerated: false,
      healthState: classified.state,
      error: classified.message,
    };
  }
}
