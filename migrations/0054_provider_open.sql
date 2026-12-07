-- Expand provider_configs, provider_channels, model_profiles, and generation_jobs constraints to support 'open' (Open / MoArk open-source models).
-- Preserves all existing columns (including 0026/0029), rows, indexes (0042/0044), and foreign key relationships (0032 gallery_items.source_job_id).

PRAGMA defer_foreign_keys = ON;

CREATE TABLE provider_configs_new (
  provider_id TEXT PRIMARY KEY CHECK (provider_id IN ('gemini', 'gpt', 'grok', 'muse', 'seedream', 'open')),
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  credit_cost INTEGER NOT NULL DEFAULT 10 CHECK (credit_cost >= 0),
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  custom_model TEXT NOT NULL DEFAULT '',
  api_key_encrypted TEXT NOT NULL DEFAULT '',
  api_key_hint TEXT NOT NULL DEFAULT '',
  params_json TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

INSERT INTO provider_configs_new (
  provider_id, enabled, credit_cost, base_url, model, custom_model,
  api_key_encrypted, api_key_hint, params_json, sort_order, updated_at
)
SELECT
  provider_id, enabled, credit_cost, base_url, model, custom_model,
  api_key_encrypted, api_key_hint, params_json, sort_order, updated_at
FROM provider_configs;

DROP TABLE provider_configs;
ALTER TABLE provider_configs_new RENAME TO provider_configs;

CREATE TABLE provider_channels_new (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL CHECK (provider_id IN ('gemini', 'gpt', 'grok', 'muse', 'seedream', 'open')),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  model TEXT NOT NULL,
  custom_model TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 100,
  weight INTEGER NOT NULL DEFAULT 100 CHECK (weight >= 1),
  params_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  profile_id TEXT,
  key_ids_json TEXT NOT NULL DEFAULT '[]'
);

INSERT INTO provider_channels_new (
  id, provider_id, supplier_id, name, enabled, model, custom_model,
  priority, weight, params_json, created_at, updated_at, profile_id, key_ids_json
)
SELECT
  id, provider_id, supplier_id, name, enabled, model, custom_model,
  priority, weight, params_json, created_at, updated_at, profile_id, key_ids_json
FROM provider_channels;

DROP TABLE provider_channels;
ALTER TABLE provider_channels_new RENAME TO provider_channels;

CREATE INDEX IF NOT EXISTS idx_provider_channels_route
  ON provider_channels(provider_id, enabled, priority DESC);
CREATE INDEX IF NOT EXISTS idx_provider_channels_supplier
  ON provider_channels(supplier_id);
CREATE INDEX IF NOT EXISTS idx_provider_channels_profile
  ON provider_channels(profile_id, enabled, priority DESC);

CREATE TABLE model_profiles_new (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL CHECK (provider_id IN ('gemini', 'gpt', 'grok', 'muse', 'seedream', 'open')),
  display_name TEXT NOT NULL,
  badge TEXT NOT NULL DEFAULT '',
  tagline TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  credit_cost INTEGER NOT NULL DEFAULT 10 CHECK (credit_cost >= 0),
  default_resolution TEXT NOT NULL DEFAULT '2K' CHECK (default_resolution IN ('1K', '1.5K', '2K', '4K')),
  resolutions_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  default_model TEXT NOT NULL DEFAULT '',
  default_custom_model TEXT NOT NULL DEFAULT ''
);

INSERT INTO model_profiles_new (
  id, provider_id, display_name, badge, tagline, enabled, is_default,
  credit_cost, default_resolution, resolutions_json, sort_order, created_at, updated_at,
  default_model, default_custom_model
)
SELECT
  id, provider_id, display_name, badge, tagline, enabled, is_default,
  credit_cost, default_resolution, resolutions_json, sort_order, created_at, updated_at,
  default_model, default_custom_model
FROM model_profiles;

DROP TABLE model_profiles;
ALTER TABLE model_profiles_new RENAME TO model_profiles;

CREATE INDEX IF NOT EXISTS idx_model_profiles_provider
  ON model_profiles(provider_id, sort_order ASC, created_at ASC);

CREATE TABLE generation_jobs_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'gpt', 'grok', 'muse', 'seedream', 'open')),
  model TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'succeeded', 'failed', 'cancelled')),
  credits_cost INTEGER NOT NULL CHECK (credits_cost >= 0),
  credits_refunded INTEGER NOT NULL DEFAULT 0 CHECK (credits_refunded >= 0),
  prompt TEXT NOT NULL,
  recipe_summary TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL DEFAULT '3:4',
  style_preset TEXT NOT NULL DEFAULT 'none',
  snapshot_json TEXT NOT NULL,
  result_r2_key TEXT,
  result_mime TEXT,
  result_bytes INTEGER,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  channel_id TEXT,
  channel_name TEXT,
  supplier_id TEXT,
  supplier_name TEXT,
  trace_json TEXT,
  profile_id TEXT,
  profile_name TEXT,
  resolution TEXT,
  queue_payload_json TEXT,
  UNIQUE (user_id, idempotency_key)
);

INSERT INTO generation_jobs_new (
  id, user_id, idempotency_key, provider, model, status,
  credits_cost, credits_refunded, prompt, recipe_summary, aspect_ratio, style_preset,
  snapshot_json, result_r2_key, result_mime, result_bytes, error_message,
  created_at, started_at, finished_at,
  channel_id, channel_name, supplier_id, supplier_name,
  trace_json, profile_id, profile_name, resolution, queue_payload_json
)
SELECT
  id, user_id, idempotency_key, provider, model, status,
  credits_cost, credits_refunded, prompt, recipe_summary, aspect_ratio, style_preset,
  snapshot_json, result_r2_key, result_mime, result_bytes, error_message,
  created_at, started_at, finished_at,
  channel_id, channel_name, supplier_id, supplier_name,
  trace_json, profile_id, profile_name, resolution, queue_payload_json
FROM generation_jobs;

DROP TABLE generation_jobs;
ALTER TABLE generation_jobs_new RENAME TO generation_jobs;

CREATE INDEX IF NOT EXISTS idx_generation_jobs_user_time ON generation_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_queue_fifo ON generation_jobs(status, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_user_status ON generation_jobs(user_id, status);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_created ON generation_jobs(created_at DESC);

-- Seed Open slot & 9 MoArk open-source brush profiles
INSERT OR IGNORE INTO provider_configs (
  provider_id, enabled, credit_cost, base_url, model, custom_model,
  api_key_encrypted, api_key_hint, params_json, sort_order, updated_at
) VALUES (
  'open',
  1,
  2,
  'https://ai.gitee.com',
  'FLUX.2-klein-4B',
  '',
  '',
  '',
  '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
  5,
  unixepoch() * 1000
);

INSERT OR IGNORE INTO model_profiles (
  id, provider_id, display_name, badge, tagline, enabled, is_default,
  credit_cost, default_resolution, resolutions_json, sort_order, created_at, updated_at,
  default_model, default_custom_model
) VALUES
  (
    'prof_open_flux2_klein',
    'open',
    'FLUX.2 Klein',
    '极速',
    '文生图与参考编辑双模极速出图，适合灵感草稿与快速迭代',
    1,
    1,
    2,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":2},{"resolution":"1.5K","enabled":false,"creditCost":2},{"resolution":"2K","enabled":true,"creditCost":3}]',
    0,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'FLUX.2-klein-4B',
    ''
  ),
  (
    'prof_open_flux3_klein',
    'open',
    'FLUX.3 Klein',
    '双模',
    '开源双模进阶档，文生图与多图参考兼顾画面细节',
    1,
    0,
    4,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":4},{"resolution":"1.5K","enabled":false,"creditCost":4},{"resolution":"2K","enabled":false,"creditCost":4}]',
    1,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'flux-3-image-klein',
    ''
  ),
  (
    'prof_open_qwen_edit',
    'open',
    'Qwen Edit',
    '中文改图',
    '中文指令理解精准，支持多图参考编辑与换装重绘',
    1,
    0,
    2,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":2},{"resolution":"1.5K","enabled":false,"creditCost":2},{"resolution":"2K","enabled":false,"creditCost":2}]',
    2,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'Qwen-Image-Edit',
    ''
  ),
  (
    'prof_open_flux_kontext',
    'open',
    'FLUX Kontext',
    '高清改图',
    '支持高清比例输出的参考编辑画笔，主体结构稳定',
    1,
    0,
    3,
    '1.5K',
    '[{"resolution":"1K","enabled":true,"creditCost":2},{"resolution":"1.5K","enabled":true,"creditCost":3},{"resolution":"2K","enabled":true,"creditCost":4}]',
    3,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'FLUX.1-Kontext-dev',
    ''
  ),
  (
    'prof_open_longcat_edit',
    'open',
    'LongCat Edit',
    '轻改图',
    '细腻柔和的参考重绘与单图编辑风格',
    1,
    0,
    2,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":2},{"resolution":"1.5K","enabled":false,"creditCost":2},{"resolution":"2K","enabled":false,"creditCost":2}]',
    4,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'LongCat-Image-Edit',
    ''
  ),
  (
    'prof_open_z_image_turbo',
    'open',
    'Z-Image Turbo',
    '极速文生',
    '轻快高效的文生图画笔，构图与光影响应迅速',
    1,
    0,
    1,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":false,"creditCost":1},{"resolution":"2K","enabled":true,"creditCost":2}]',
    5,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'z-image-turbo',
    ''
  ),
  (
    'prof_open_flux1_schnell',
    'open',
    'FLUX.1 Schnell',
    '高性价比',
    '高性价比文生图画笔，适合大批量构图探索与氛围试色',
    1,
    0,
    1,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":true,"creditCost":2},{"resolution":"2K","enabled":true,"creditCost":2}]',
    6,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'flux-1-schnell',
    ''
  ),
  (
    'prof_open_longcat',
    'open',
    'LongCat',
    '文生图',
    '中文语境友好的文生图画笔，人物与场景表现自然',
    1,
    0,
    1,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":false,"creditCost":1},{"resolution":"2K","enabled":false,"creditCost":1}]',
    7,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'LongCat-Image',
    ''
  ),
  (
    'prof_open_kolors',
    'open',
    'Kolors',
    '写实文生',
    '中文写实与色彩层次突出的经典开源文生图画笔',
    1,
    0,
    1,
    '1K',
    '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":false,"creditCost":1},{"resolution":"2K","enabled":false,"creditCost":1}]',
    8,
    unixepoch() * 1000,
    unixepoch() * 1000,
    'Kolors',
    ''
  );
