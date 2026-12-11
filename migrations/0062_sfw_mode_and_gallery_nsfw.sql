-- Restore site-wide SFW mode support:
-- 1) Add explicit is_nsfw flag on gallery_items and default_nsfw flag on x_sync_sources.
-- 2) Backfill NSFW flags for Linux.do sunall, huahuansfw1 / huahuanook.com, and explicit NSFW/lingerie/swimwear works.

ALTER TABLE gallery_items
  ADD COLUMN is_nsfw INTEGER NOT NULL DEFAULT 0 CHECK (is_nsfw IN (0, 1));

ALTER TABLE x_sync_sources
  ADD COLUMN default_nsfw INTEGER NOT NULL DEFAULT 0 CHECK (default_nsfw IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_gallery_items_nsfw
  ON gallery_items(is_nsfw, status, created_at DESC)
  WHERE is_nsfw = 1;

-- Known NSFW sync sources default to NSFW on future syncs
UPDATE x_sync_sources
SET default_nsfw = 1
WHERE id IN ('seed-linuxdo-sunall', 'seed-static-huahuanook', 'seed-x-huahuansfw1')
   OR (platform = 'linux_do' AND LOWER(handle) = 'sunall')
   OR LOWER(handle) IN ('huahuansfw1', 'huahuanook.com');

-- 1) Creator-level backfill: Linux.do sunall + huahuansfw1 / huahuanook.com
UPDATE gallery_items
SET is_nsfw = 1
WHERE (source_platform = 'linux_do' AND LOWER(COALESCE(x_author_handle, '')) = 'sunall')
   OR LOWER(COALESCE(x_author_handle, '')) = 'huahuansfw1'
   OR author_name LIKE '%花花AI性自由%'
   OR author_name LIKE '%花花要AI性自由%'
   OR LOWER(COALESCE(external_url, '')) LIKE '%huahuanook.com%';

-- 2) Item-level backfill: explicit NSFW, lingerie, swimwear, bunny-girl, boudoir, or explicit nudity terms
UPDATE gallery_items
SET is_nsfw = 1
WHERE is_nsfw = 0
  AND (
    (asset_target = 'costume' AND category IN ('内衣・睡衣', '性感穿搭', '泳装・度假', '泳装'))
    OR (asset_target = 'pose' AND category IN ('双人缠绵', '性感・大胆系', '挤胸・强调事业线系'))
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%nsfw%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%lingerie%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%bikini%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%swimsuit%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%panties%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%erotic%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%boudoir%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%topless%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%hentai%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%bdsm%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%bondage%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%upskirt%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%ahegao%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%nipple%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%naked%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%bunny girl%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%playboy bunny%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%garter belt%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%情趣%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%全裸%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%裸体%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%露点%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%乳头%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%内衣%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%文胸%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%内裤%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%吊带袜%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%丁字裤%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%比基尼%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%泳装%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%泳衣%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%兔女郎%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%私房%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%束缚%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%调教%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%情色%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%色情%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%肉欲%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%色孽%'
  );
