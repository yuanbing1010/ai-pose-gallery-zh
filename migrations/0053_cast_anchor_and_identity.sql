-- Cast Passport upgrade:
-- 1. Separate display cover (cover_url) from generation anchor (anchor_item_id / anchor_url / anchor_r2_key),
--    prioritizing turnaround/character sheets when available.
-- 2. Add optional identity_prompt for cross-style character trait reinforcement.

ALTER TABLE user_characters ADD COLUMN anchor_item_id TEXT;
ALTER TABLE user_characters ADD COLUMN anchor_url TEXT;
ALTER TABLE user_characters ADD COLUMN anchor_r2_key TEXT;
ALTER TABLE user_characters ADD COLUMN identity_prompt TEXT NOT NULL DEFAULT '';

-- Backfill existing characters that already have a character sheet item.
UPDATE user_characters
SET
  anchor_item_id = (
    SELECT i.id
    FROM user_character_items i
    WHERE i.character_id = user_characters.id AND i.kind = 'sheet'
    ORDER BY i.created_at DESC
    LIMIT 1
  ),
  anchor_url = (
    SELECT i.image_url
    FROM user_character_items i
    WHERE i.character_id = user_characters.id AND i.kind = 'sheet'
    ORDER BY i.created_at DESC
    LIMIT 1
  ),
  anchor_r2_key = (
    SELECT i.r2_key
    FROM user_character_items i
    WHERE i.character_id = user_characters.id AND i.kind = 'sheet'
    ORDER BY i.created_at DESC
    LIMIT 1
  )
WHERE EXISTS (
  SELECT 1
  FROM user_character_items i
  WHERE i.character_id = user_characters.id AND i.kind = 'sheet'
);
