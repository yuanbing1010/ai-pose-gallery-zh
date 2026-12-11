-- Add per-user NSFW access override (defaults to 0 = follow global SFW mode).
ALTER TABLE users
  ADD COLUMN allow_nsfw INTEGER NOT NULL DEFAULT 0 CHECK (allow_nsfw IN (0, 1));
