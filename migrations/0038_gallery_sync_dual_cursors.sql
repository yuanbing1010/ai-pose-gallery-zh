-- Add low-water cursor (oldest_tweet_id) and backfill_done flag to x_sync_sources
-- so external crawlers (e.g. Grok Bot Routine) can maintain a closed covered interval [oldest_tweet_id, last_tweet_id]
-- for both forward incremental sync (since_id) and historical backfill (until_id) without re-scanning skipped tweets.

ALTER TABLE x_sync_sources
  ADD COLUMN oldest_tweet_id TEXT;

ALTER TABLE x_sync_sources
  ADD COLUMN backfill_done INTEGER NOT NULL DEFAULT 0 CHECK (backfill_done IN (0, 1));
