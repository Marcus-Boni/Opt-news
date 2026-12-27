ALTER TABLE content.stories ADD COLUMN fact jsonb, ADD COLUMN grouping_pending boolean NOT NULL DEFAULT false;
CREATE INDEX stories_grouping_pending ON content.stories (synced_at) WHERE grouping_pending;
