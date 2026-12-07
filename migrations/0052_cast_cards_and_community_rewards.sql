-- P0 Retention & Stickiness Migration:
-- 1. Expand credit_ledger.type CHECK constraint to support 'gallery_reward' with unique idempotency index.
-- 2. Add user_notifications table for gallery review / like / comment / remix inbox notifications.
-- 3. Add user_characters & user_character_items tables for OC / Cast Deck character archives.

CREATE TABLE credit_ledger_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (
    type IN (
      'register_bonus',
      'redeem_code',
      'admin_adjust',
      'generate_deduct',
      'generate_refund',
      'daily_checkin',
      'gallery_reward'
    )
  ),
  ref_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  operator_id TEXT,
  created_at INTEGER NOT NULL
);

INSERT INTO credit_ledger_new (
  id, user_id, delta, balance_after, type, ref_id, note, operator_id, created_at
)
SELECT
  id, user_id, delta, balance_after, type, ref_id, note, operator_id, created_at
FROM credit_ledger;

DROP TABLE credit_ledger;
ALTER TABLE credit_ledger_new RENAME TO credit_ledger;

CREATE INDEX IF NOT EXISTS idx_credit_ledger_user_time ON credit_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credit_ledger_time ON credit_ledger(created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_unique_refund
  ON credit_ledger(type, ref_id)
  WHERE type = 'generate_refund';
CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_ledger_unique_gallery_reward
  ON credit_ledger(type, ref_id)
  WHERE type = 'gallery_reward';

CREATE TABLE IF NOT EXISTS user_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN (
      'gallery_approved',
      'gallery_rejected',
      'gallery_like',
      'gallery_comment',
      'gallery_remix'
    )
  ),
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  link_path TEXT,
  ref_id TEXT,
  actor_id TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_notifications_user_time
  ON user_notifications(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_notifications_dedupe
  ON user_notifications(user_id, kind, ref_id, actor_id)
  WHERE ref_id IS NOT NULL AND actor_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS user_characters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  cover_r2_key TEXT,
  cover_url TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_characters_user_updated
  ON user_characters(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS user_character_items (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES user_characters(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('portrait', 'sheet', 'costume', 'sticker', 'work', 'other')),
  title TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  r2_key TEXT,
  source_job_id TEXT,
  source_asset_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_character_items_char_time
  ON user_character_items(character_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_character_items_unique_url
  ON user_character_items(character_id, image_url);
