-- GitHub Trending curated snapshots & technical dossiers (ADR-0021, N-01, N-05, N-09, K-02):
-- 1) Canonical trending repositories catalog with structured pt-BR AI dossier (summary_link policy, ADR-0008: never full README).
-- 2) Dated ranked snapshots (daily/weekly/monthly) preserving rank movement and multi-day streaks.
-- 3) Edition metadata & strictly grounded AI overview per (period, snapshot_date, language_filter).
-- 4) Extends content.sources kind check with 'github_trending'.
-- Strictly additive.

ALTER TABLE content.sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE content.sources ADD CONSTRAINT sources_kind_check CHECK (
  kind IN (
    'rss', 'submission', 'web_list',
    'hackernews', 'arxiv', 'github_releases', 'github_trending',
    'reddit', 'youtube', 'x_api', 'scrapecreators'
  )
);

CREATE TABLE content.trending_repos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL UNIQUE,
  owner text NOT NULL,
  name text NOT NULL,
  url text NOT NULL,
  canonical_url text NOT NULL UNIQUE,
  github_description text,
  language text,
  language_color text,
  license text,
  repo_topics text[] NOT NULL DEFAULT '{}',
  stars_total int NOT NULL DEFAULT 0,
  forks_total int NOT NULL DEFAULT 0,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  -- Structured pt-BR dossier produced by the curation model (always marked as AI in the UI).
  summary_headline text,
  summary_what_it_does text,
  summary_why_trending text,
  summary_when_to_use text,
  best_practices text[] NOT NULL DEFAULT '{}',
  category_topic text,
  ai_tags text[] NOT NULL DEFAULT '{}',
  ai_generated boolean NOT NULL DEFAULT false,
  model_version text,
  policy_version text,
  summarized_at timestamptz,
  content_hash text NOT NULL,
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('portuguese', full_name), 'A') ||
    setweight(to_tsvector('portuguese', coalesce(summary_headline, '') || ' ' || coalesce(github_description, '')), 'B') ||
    setweight(to_tsvector('portuguese', coalesce(summary_what_it_does, '') || ' ' || coalesce(summary_when_to_use, '')), 'C')
  ) STORED
);
CREATE INDEX trending_repos_search ON content.trending_repos USING gin (search);
CREATE INDEX trending_repos_language ON content.trending_repos (lower(language)) WHERE language IS NOT NULL;

CREATE TABLE content.trending_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period text NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  -- São Paulo calendar day (YYYY-MM-DD) when this edition was captured.
  snapshot_date text NOT NULL,
  language_filter text NOT NULL DEFAULT '',
  repo_id uuid NOT NULL REFERENCES content.trending_repos (id) ON DELETE CASCADE,
  rank int NOT NULL CHECK (rank >= 1),
  stars_in_period int NOT NULL DEFAULT 0,
  stars_total int NOT NULL DEFAULT 0,
  forks_total int NOT NULL DEFAULT 0,
  built_by text[] NOT NULL DEFAULT '{}',
  captured_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period, snapshot_date, language_filter, repo_id)
);
CREATE INDEX trending_snapshots_edition ON content.trending_snapshots (period, language_filter, snapshot_date DESC, rank ASC);
CREATE INDEX trending_snapshots_repo ON content.trending_snapshots (repo_id, period, snapshot_date DESC);

CREATE TABLE content.trending_editions (
  period text NOT NULL CHECK (period IN ('daily', 'weekly', 'monthly')),
  snapshot_date text NOT NULL,
  language_filter text NOT NULL DEFAULT '',
  overview text,
  model_version text,
  policy_version text,
  repo_count int NOT NULL DEFAULT 0,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period, snapshot_date, language_filter)
);
