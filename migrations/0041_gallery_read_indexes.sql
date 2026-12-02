-- 覆盖索引：加速 resolveAndCacheAuthorAvatar 按创作者句柄与平台查找已缓存的站内头像，避免全表扫描 gallery_items
CREATE INDEX IF NOT EXISTS idx_gallery_items_author_avatar_lookup
  ON gallery_items(LOWER(x_author_handle), source_platform, x_author_avatar);
