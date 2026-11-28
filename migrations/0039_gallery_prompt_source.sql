-- 区分原帖提示词（original）、无原词成品图的 AI 视觉反推参考词（ai_inferred）与纯图欣赏（none）
ALTER TABLE gallery_items ADD COLUMN prompt_source TEXT NOT NULL DEFAULT 'original';
