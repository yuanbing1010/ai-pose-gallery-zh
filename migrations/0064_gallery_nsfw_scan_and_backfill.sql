-- Track vision-based NSFW scanning progress and backfill missed creator/JP/CN/EN NSFW items.

ALTER TABLE gallery_items
  ADD COLUMN nsfw_scanned_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_gallery_items_nsfw_scan
  ON gallery_items(status, is_nsfw, nsfw_scanned_at, is_featured DESC, published_at DESC)
  WHERE status = 'published' AND is_nsfw = 0 AND nsfw_scanned_at IS NULL;

-- 1) Catch any newly synced items from known NSFW sources/creators
UPDATE gallery_items
SET is_nsfw = 1
WHERE is_nsfw = 0
  AND (
    (source_platform = 'linux_do' AND LOWER(COALESCE(x_author_handle, '')) = 'sunall')
    OR LOWER(COALESCE(x_author_handle, '')) LIKE '%nsfw%'
    OR author_name LIKE '%花花AI性自由%'
    OR author_name LIKE '%花花要AI性自由%'
    OR LOWER(COALESCE(external_url, '')) LIKE '%huahuanook.com%'
  );

-- 2) Backfill extended Japanese, Chinese, and English suggestive/NSFW keywords
UPDATE gallery_items
SET is_nsfw = 1
WHERE is_nsfw = 0
  AND (
    LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%cleavage%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%sideboob%'
    OR LOWER(COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%underboob%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%浴巾%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%乳沟%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%事业线%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%爆乳%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%巨乳%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%露胸%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%露乳%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%半裸%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%走光%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%抖胸%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%胸部大幅度抖动%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%性自由%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%バスタオル%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%水着%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%下着%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%ランジェリー%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%ビキニ%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%グラビア%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%パンティ%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%ブラジャー%'
    OR (COALESCE(title, '') || ' ' || COALESCE(prompt_text, '') || ' ' || COALESCE(prompt_zh, '') || ' ' || COALESCE(tags_json, '')) LIKE '%谷間%'
  );

-- Already flagged NSFW items do not need vision re-scanning
UPDATE gallery_items
SET nsfw_scanned_at = COALESCE(nsfw_scanned_at, updated_at)
WHERE is_nsfw = 1 AND nsfw_scanned_at IS NULL;
