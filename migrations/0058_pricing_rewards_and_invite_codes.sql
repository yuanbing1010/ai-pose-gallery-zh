-- 1) Registration invite codes & claims (atomic D1 batch redemption via NOT NULL + CHECK)
CREATE TABLE IF NOT EXISTS invite_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invite_codes_created ON invite_codes(created_at DESC);

CREATE TABLE IF NOT EXISTS invite_claims (
  id TEXT PRIMARY KEY,
  code_id TEXT NOT NULL REFERENCES invite_codes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invite_claims_code ON invite_claims(code_id, created_at DESC);

-- 2) Update existing platform_config reward credits (x10, wechat bind = 0) and enable invite-code registration
UPDATE system_settings
SET
  value_json = json_set(
    value_json,
    '$.registerBonusCredits', 500,
    '$.dailyCheckinCredits', 100,
    '$.wechatBindRewardCredits', 0,
    '$.firstCastRewardCredits', 50,
    '$.galleryPublishRewardCredits', 20,
    '$.galleryRemixRewardCredits', 10,
    '$.feedbackRewardCredits', 20,
    '$.requireInviteCode', json('true')
  ),
  updated_at = unixepoch() * 1000
WHERE key = 'platform_config' AND json_valid(value_json);

-- 3) Align provider_configs base credit_cost with 0..10 pricing tiers (1 credit = 0.05 RMB)
UPDATE provider_configs
SET
  credit_cost = CASE provider_id
    WHEN 'open' THEN 0
    WHEN 'seedream' THEN 4
    WHEN 'muse' THEN 4
    WHEN 'gemini' THEN 6
    WHEN 'grok' THEN 6
    WHEN 'gpt' THEN 7
    ELSE credit_cost
  END,
  updated_at = unixepoch() * 1000;

-- 4) Align model_profiles pricing with 0..10 tiers (1K/1.5K/2K)
UPDATE model_profiles
SET
  credit_cost = CASE id
    WHEN 'prof_open_flux3_klein' THEN 1
    ELSE 0
  END,
  resolutions_json = CASE id
    WHEN 'prof_open_flux3_klein' THEN '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":true,"creditCost":1},{"resolution":"2K","enabled":true,"creditCost":2}]'
    WHEN 'prof_open_flux2_klein' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":1}]'
    WHEN 'prof_open_flux_kontext' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":true,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":1}]'
    WHEN 'prof_open_z_image_turbo' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":1}]'
    WHEN 'prof_open_flux1_schnell' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":true,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":1}]'
    WHEN 'prof_open_qwen_edit' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":1}]'
    WHEN 'prof_open_longcat_edit' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":1}]'
    WHEN 'prof_open_longcat' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":1}]'
    WHEN 'prof_open_kolors' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":1}]'
    ELSE resolutions_json
  END,
  updated_at = unixepoch() * 1000
WHERE provider_id = 'open';

UPDATE model_profiles
SET
  credit_cost = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%5.0-pro%' OR display_name LIKE '%Pro%' THEN 5
    ELSE 4
  END,
  resolutions_json = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%5.0-pro%' OR display_name LIKE '%Pro%'
      THEN '[{"resolution":"1K","enabled":true,"creditCost":4},{"resolution":"1.5K","enabled":true,"creditCost":5},{"resolution":"2K","enabled":true,"creditCost":6}]'
    ELSE '[{"resolution":"1K","enabled":true,"creditCost":3},{"resolution":"1.5K","enabled":true,"creditCost":4},{"resolution":"2K","enabled":true,"creditCost":5}]'
  END,
  updated_at = unixepoch() * 1000
WHERE provider_id = 'seedream';

UPDATE model_profiles
SET
  credit_cost = 4,
  resolutions_json = '[]',
  updated_at = unixepoch() * 1000
WHERE provider_id = 'muse';

UPDATE model_profiles
SET
  credit_cost = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%pro%' OR lower(display_name) LIKE '%pro%' THEN 10
    WHEN lower(COALESCE(default_model, '')) LIKE '%lite%' OR lower(display_name) LIKE '%lite%' THEN 3
    WHEN lower(COALESCE(default_model, '')) LIKE '%3.1-flash%' OR trim(lower(display_name)) = 'nano banana 2' THEN 8
    ELSE 6
  END,
  default_resolution = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%pro%' OR lower(display_name) LIKE '%pro%' THEN '2K'
    WHEN lower(COALESCE(default_model, '')) LIKE '%lite%' OR lower(display_name) LIKE '%lite%' THEN '1K'
    ELSE default_resolution
  END,
  resolutions_json = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%pro%' OR lower(display_name) LIKE '%pro%'
      THEN '[{"resolution":"1K","enabled":false,"creditCost":10},{"resolution":"2K","enabled":true,"creditCost":10}]'
    WHEN lower(COALESCE(default_model, '')) LIKE '%lite%' OR lower(display_name) LIKE '%lite%'
      THEN '[{"resolution":"1K","enabled":true,"creditCost":3},{"resolution":"2K","enabled":false,"creditCost":3}]'
    WHEN lower(COALESCE(default_model, '')) LIKE '%3.1-flash%' OR trim(lower(display_name)) = 'nano banana 2'
      THEN '[{"resolution":"1K","enabled":true,"creditCost":6},{"resolution":"2K","enabled":true,"creditCost":8}]'
    ELSE '[{"resolution":"1K","enabled":true,"creditCost":4},{"resolution":"2K","enabled":true,"creditCost":6}]'
  END,
  updated_at = unixepoch() * 1000
WHERE provider_id = 'gemini';

UPDATE model_profiles
SET
  credit_cost = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%quality%' OR display_name LIKE '%精%' THEN 8
    ELSE 6
  END,
  resolutions_json = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%quality%' OR display_name LIKE '%精%'
      THEN '[{"resolution":"1K","enabled":true,"creditCost":6},{"resolution":"2K","enabled":true,"creditCost":8}]'
    ELSE '[{"resolution":"1K","enabled":true,"creditCost":4},{"resolution":"2K","enabled":true,"creditCost":6}]'
  END,
  updated_at = unixepoch() * 1000
WHERE provider_id = 'grok';

UPDATE model_profiles
SET
  credit_cost = CASE
    WHEN lower(COALESCE(default_model, '')) LIKE '%sunburst%' OR lower(display_name) LIKE '%sunburst%' OR display_name LIKE '%精%' THEN 10
    ELSE 7
  END,
  resolutions_json = '[]',
  updated_at = unixepoch() * 1000
WHERE provider_id = 'gpt';
