-- Daily check-in rewards, announcements/notifications, and user feedback loop.
-- Also expands credit_ledger.type CHECK constraint to allow 'daily_checkin'.

CREATE TABLE credit_ledger_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (
    type IN ('register_bonus', 'redeem_code', 'admin_adjust', 'generate_deduct', 'generate_refund', 'daily_checkin')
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

CREATE TABLE IF NOT EXISTS daily_checkins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  checkin_date TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK (credits > 0),
  streak_days INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, checkin_date)
);

CREATE INDEX IF NOT EXISTS idx_daily_checkins_user_date
  ON daily_checkins(user_id, checkin_date DESC);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('system_update', 'service_notice')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_announcements_pub_order
  ON announcements(published, pinned DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS announcement_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, announcement_id)
);

CREATE TABLE IF NOT EXISTS user_feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('feature', 'bug')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  admin_reply TEXT,
  replied_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  replied_at INTEGER,
  reply_read_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_feedback_user_time
  ON user_feedback(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_feedback_status_time
  ON user_feedback(status, created_at DESC);
