-- Reverts 0005_github_trending.up.sql cleanly without breaking rows that still reference github_trending sources.
DROP TABLE IF EXISTS content.trending_editions;
DROP TABLE IF EXISTS content.trending_snapshots;
DROP TABLE IF EXISTS content.trending_repos;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM content.sources WHERE kind = 'github_trending') THEN
    ALTER TABLE content.sources DROP CONSTRAINT sources_kind_check;
    ALTER TABLE content.sources ADD CONSTRAINT sources_kind_check CHECK (
      kind IN (
        'rss', 'submission', 'web_list',
        'hackernews', 'arxiv', 'github_releases', 'reddit', 'youtube', 'x_api', 'scrapecreators'
      )
    );
  END IF;
END $$;
