-- Extend gallery_items for multi-platform external sources (X + Linux.do) and reference-image redraw workflows.
-- Uses additive ALTER TABLE statements to avoid dropping gallery_items and breaking foreign keys in gallery_likes / gallery_bookmarks / gallery_comments.

ALTER TABLE gallery_items
  ADD COLUMN creation_kind TEXT NOT NULL DEFAULT 't2i'
  CHECK (creation_kind IN ('t2i', 'i2i_redraw', 'recipe'));

ALTER TABLE gallery_items
  ADD COLUMN source_platform TEXT NOT NULL DEFAULT 'community'
  CHECK (source_platform IN ('community', 'x', 'linux_do', 'editorial'));

ALTER TABLE gallery_items
  ADD COLUMN reference_images_json TEXT NOT NULL DEFAULT '[]';

ALTER TABLE gallery_items
  ADD COLUMN external_url TEXT;

ALTER TABLE gallery_items
  ADD COLUMN external_id TEXT;

-- Backfill existing rows cleanly
UPDATE gallery_items
SET creation_kind = 'recipe'
WHERE source_type = 'user_recipe';

UPDATE gallery_items
SET
  source_platform = 'x',
  external_url = COALESCE(external_url, x_tweet_url),
  external_id = CASE
    WHEN x_tweet_id IS NOT NULL AND TRIM(x_tweet_id) != '' THEN 'x:' || x_tweet_id
    ELSE external_id
  END
WHERE source_type = 'x_sync';

CREATE UNIQUE INDEX IF NOT EXISTS idx_gallery_items_external_id
  ON gallery_items(external_id)
  WHERE external_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gallery_items_platform_kind_status
  ON gallery_items(source_platform, creation_kind, status, created_at DESC);
