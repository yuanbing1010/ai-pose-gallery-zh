-- User private visual reference assets across extensible dimensions
-- (pose | costume | portrait | scene | prop | style | camera)
CREATE TABLE IF NOT EXISTS user_assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  dimension TEXT NOT NULL,
  asset_format TEXT NOT NULL DEFAULT 'image',
  sub_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  r2_key TEXT,
  image_url TEXT,
  prompt_payload TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  palette_json TEXT NOT NULL DEFAULT '[]',
  source_job_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_user_assets_user_dim_updated
  ON user_assets (user_id, dimension, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_assets_user_updated
  ON user_assets (user_id, updated_at DESC);
