-- Preserve mirrors even when the first copy has not yet been evaluated.
CREATE TABLE content.raw_discoveries (
  raw_item_id uuid NOT NULL REFERENCES content.raw_items(id) ON DELETE CASCADE,
  source_id text NOT NULL REFERENCES content.sources(id),
  source_name text NOT NULL,
  original_url text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (raw_item_id, source_id)
);
INSERT INTO content.raw_discoveries
SELECT r.id, sg.source_id, sg.source_name, sg.original_url, sg.observed_at
FROM content.story_sightings sg JOIN content.stories s ON s.id = sg.story_id
JOIN content.raw_items r ON r.id::text = s.upstream_id AND s.provider = 'optnews'
ON CONFLICT DO NOTHING;
