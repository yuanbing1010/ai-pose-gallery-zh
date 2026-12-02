-- P0/P1/P2 读性能优化：消除公开画廊、后台画廊及高频运维查询的全表扫描与临时排序

-- 1) 为 gallery_items 增加持久化 31-bit 随机排序键，支持按 seed 环形游标打散而无需全表排序
ALTER TABLE gallery_items
  ADD COLUMN shuffle_key INTEGER NOT NULL DEFAULT 0;

UPDATE gallery_items
SET shuffle_key = (RANDOM() & 2147483647)
WHERE shuffle_key = 0;

-- 防御性回填：保证所有已发布作品都有 published_at，使 ORDER BY published_at DESC 可直击索引
UPDATE gallery_items
SET published_at = created_at
WHERE status = 'published' AND published_at IS NULL;

-- 2) P0 公开画廊索引（默认随机流、按分类/创作方式筛选、按最新发布）
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_shuffle
  ON gallery_items(status, is_featured DESC, shuffle_key ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_gallery_items_cat_shuffle
  ON gallery_items(status, category, is_featured DESC, shuffle_key ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_gallery_items_kind_shuffle
  ON gallery_items(status, creation_kind, is_featured DESC, shuffle_key ASC, id ASC);

CREATE INDEX IF NOT EXISTS idx_gallery_items_status_latest
  ON gallery_items(status, published_at DESC, created_at DESC);

-- 3) P1 后台画廊待审核置顶队列索引
CREATE INDEX IF NOT EXISTS idx_gallery_items_admin_queue
  ON gallery_items((CASE WHEN status = 'pending' THEN 0 ELSE 1 END), created_at DESC);

-- 4) P2 任务时间线、临时拼图清理与采集来源查询索引
CREATE INDEX IF NOT EXISTS idx_generation_jobs_created
  ON generation_jobs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_uploaded_assets_purpose_created
  ON uploaded_assets(purpose, created_at);

CREATE INDEX IF NOT EXISTS idx_x_sync_sources_handle_platform
  ON x_sync_sources(LOWER(handle), platform);
