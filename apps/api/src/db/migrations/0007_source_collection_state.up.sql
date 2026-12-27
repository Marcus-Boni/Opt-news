-- Operational state only. Source settings and collected material are unaffected.
ALTER TABLE content.sources ADD COLUMN listing_state jsonb;
ALTER TABLE content.sources ADD COLUMN adaptive_idle_since timestamptz;
