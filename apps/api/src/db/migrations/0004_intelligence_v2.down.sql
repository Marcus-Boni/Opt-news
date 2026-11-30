-- Reverts 0004. Drops story sightings, briefing metadata and source health/config columns.
-- Existing rows of newer source kinds or briefing kinds remain traceable when present.

ALTER TABLE content.briefings DROP COLUMN meta;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM content.briefings WHERE kind NOT IN ('daily')) THEN
    ALTER TABLE content.briefings DROP CONSTRAINT briefings_kind_check;
    ALTER TABLE content.briefings ADD CONSTRAINT briefings_kind_check CHECK (kind IN ('daily'));
  END IF;
END $$;

DROP TABLE content.story_sightings;

ALTER TABLE content.sources
  DROP COLUMN config,
  DROP COLUMN retry_after_at,
  DROP COLUMN health_state;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM content.sources WHERE kind NOT IN ('rss', 'submission', 'web_list')) THEN
    ALTER TABLE content.sources DROP CONSTRAINT sources_kind_check;
    ALTER TABLE content.sources ADD CONSTRAINT sources_kind_check CHECK (kind IN ('rss', 'submission', 'web_list'));
  END IF;
END $$;
