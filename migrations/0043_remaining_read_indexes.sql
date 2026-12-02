-- 全盘排查补齐剩余读索引：公开画廊热门/同款排序、后台用户/评论/参考图描述时间排序

-- 1) 公开画廊「最多同款」「最热」排序索引，使全部 4 个排序 Tab 均可零全表排序直出
CREATE INDEX IF NOT EXISTS idx_gallery_items_status_remixes
  ON gallery_items(status, remix_count DESC, is_featured DESC, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_gallery_items_status_popular
  ON gallery_items(status, (like_count * 2 + bookmark_count * 2 + remix_count * 3) DESC, published_at DESC);

-- 2) 后台用户列表按注册时间倒序索引
CREATE INDEX IF NOT EXISTS idx_users_created
  ON users(created_at DESC);

-- 3) 后台评论审核列表按状态与创建时间倒序索引
CREATE INDEX IF NOT EXISTS idx_gallery_comments_status_time
  ON gallery_comments(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gallery_comments_created
  ON gallery_comments(created_at DESC);

-- 4) 参考图描述默认列表按更新时间倒序索引
CREATE INDEX IF NOT EXISTS idx_reference_descriptions_updated
  ON reference_descriptions(updated_at DESC);
