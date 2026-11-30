-- Intelligence v2 (ADR-0019, NX-13, N-01, N-06, N-07):
-- 1) Typed source connectors (official/documented APIs and BYOK providers, summary_link only),
--    typed health state, Retry-After cooldown and structured non-secret connector config.
-- 2) Extra sightings for the same canonical URL from other sources (closes pipeline.ts shortcut).
-- 3) Weekly and monthly (30-day) briefings with structured metadata (confidence floor, topic deltas, registers).
-- Strictly additive.

ALTER TABLE content.sources
  ADD COLUMN health_state text NOT NULL DEFAULT 'idle'
    CHECK (health_state IN (
      'idle', 'ok', 'no_results', 'partial', 'rate_limited',
      'auth_failed', 'payment_required', 'timeout', 'unreachable', 'schema_drift', 'error'
    )),
  ADD COLUMN retry_after_at timestamptz,
  ADD COLUMN config jsonb NOT NULL DEFAULT '{}';

ALTER TABLE content.sources DROP CONSTRAINT sources_kind_check;
ALTER TABLE content.sources ADD CONSTRAINT sources_kind_check CHECK (
  kind IN (
    'rss', 'submission', 'web_list',
    'hackernews', 'arxiv', 'github_releases', 'reddit', 'youtube', 'x_api', 'scrapecreators'
  )
);

-- Second and subsequent sources that observed the same canonical URL as an existing story.
CREATE TABLE content.story_sightings (
  story_id uuid NOT NULL REFERENCES content.stories (id) ON DELETE CASCADE,
  source_id text NOT NULL REFERENCES content.sources (id),
  source_name text NOT NULL,
  original_url text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (story_id, source_id)
);
CREATE INDEX story_sightings_story ON content.story_sightings (story_id, observed_at);

-- N-07 / NX-13: daily, weekly and monthly (30-day) briefings with structured metadata.
ALTER TABLE content.briefings DROP CONSTRAINT briefings_kind_check;
ALTER TABLE content.briefings ADD CONSTRAINT briefings_kind_check CHECK (kind IN ('daily', 'weekly', 'monthly'));
ALTER TABLE content.briefings ADD COLUMN meta jsonb NOT NULL DEFAULT '{}';
