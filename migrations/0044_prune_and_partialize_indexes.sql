-- 精简冗余索引并将热点公开索引改为部分索引，降低 gallery_items 与 generation_jobs 写入放大（D1 rows_written）

-- 1) 删除 gallery_items 上 4 条被新索引覆盖或低频冗余的历史索引
DROP INDEX IF EXISTS idx_gallery_items_status_published;
DROP INDEX IF EXISTS idx_gallery_items_category_status;
DROP INDEX IF EXISTS idx_gallery_items_source_status;
DROP INDEX IF EXISTS idx_gallery_items_platform_kind_status;

-- 2) 将 author_time 与 author_avatar_lookup 转为部分索引（跳过 NULL / 非站内头像，采集入库少写 1-2 条索引行）
DROP INDEX IF EXISTS idx_gallery_items_author_time;
CREATE INDEX IF NOT EXISTS idx_gallery_items_author_time
  ON gallery_items(author_user_id, created_at DESC)
  WHERE author_user_id IS NOT NULL;

DROP INDEX IF EXISTS idx_gallery_items_author_avatar_lookup;
CREATE INDEX IF NOT EXISTS idx_gallery_items_author_avatar_lookup
  ON gallery_items(LOWER(x_author_handle), source_platform, x_author_avatar)
  WHERE x_author_avatar >= '/api/gallery/media/' AND x_author_avatar < '/api/gallery/media0';

-- 3) 将 6 条仅服务公开已发布画廊的索引改为 WHERE status = 'published' 部分索引（体积更小，非 published 行 0 写入）
DROP INDEX IF EXISTS idx_gallery_items_status_shuffle;
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_shuffle
  ON gallery_items(is_featured DESC, shuffle_key ASC, id ASC)
  WHERE status = 'published';

DROP INDEX IF EXISTS idx_gallery_items_cat_shuffle;
CREATE INDEX IF NOT EXISTS idx_gallery_items_cat_shuffle
  ON gallery_items(category, is_featured DESC, shuffle_key ASC, id ASC)
  WHERE status = 'published';

DROP INDEX IF EXISTS idx_gallery_items_kind_shuffle;
CREATE INDEX IF NOT EXISTS idx_gallery_items_kind_shuffle
  ON gallery_items(creation_kind, is_featured DESC, shuffle_key ASC, id ASC)
  WHERE status = 'published';

DROP INDEX IF EXISTS idx_gallery_items_status_latest;
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_latest
  ON gallery_items(published_at DESC, created_at DESC)
  WHERE status = 'published';

DROP INDEX IF EXISTS idx_gallery_items_status_popular;
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_popular
  ON gallery_items((like_count * 2 + bookmark_count * 2 + remix_count * 3) DESC, published_at DESC)
  WHERE status = 'published';

DROP INDEX IF EXISTS idx_gallery_items_status_remixes;
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_remixes
  ON gallery_items(remix_count DESC, is_featured DESC, published_at DESC)
  WHERE status = 'published';

-- 4) 删除 generation_jobs 上与 idx_generation_jobs_queue_fifo(status, created_at ASC, id ASC) 逆向扫描等价的冗余索引
DROP INDEX IF EXISTS idx_generation_jobs_status_time;
