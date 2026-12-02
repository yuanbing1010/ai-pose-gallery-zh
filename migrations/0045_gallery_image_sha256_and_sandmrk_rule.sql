-- Add content SHA-256 column on gallery_items for exact cross-post / same-post duplicate image rejection,
-- and tighten @sandmrk parser_rule to reject cartoon animal memes, X-ops infographics, and satire posters.

ALTER TABLE gallery_items ADD COLUMN image_sha256 TEXT;

CREATE INDEX IF NOT EXISTS idx_gallery_items_image_sha256
  ON gallery_items(image_sha256)
  WHERE image_sha256 IS NOT NULL;

UPDATE x_sync_sources
SET parser_rule = '优先收录高质量古风、写实人像、电影感角色与国风艺术作品（creationKind 为 t2i），剔除开头感叹与剧情文案，完整保留 Image generation prompt 后的提示词及 Negative Prompt。严格跳过（设 isValidArtPost: false）所有卡通拟人动物/水果头动物段子（如水豚/卡皮巴拉/芭蕉驴/葡萄蛙/草莓鼠/奶龙/小鸭/老马职场等）、X平台运营/蓝V/变现/风控科普信息图、时政或社会讽刺漫画、纯数字周年纪念海报以及无艺术价值的日常水贴配图。',
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 'seed-x-sandmrk' OR (platform = 'x' AND LOWER(handle) = 'sandmrk');
