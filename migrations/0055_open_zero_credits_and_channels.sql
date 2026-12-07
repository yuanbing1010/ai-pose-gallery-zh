-- Set all Open provider & 9 brush profiles to 0 credits, and auto-bind each of the 9 Open brush profiles
-- to its dedicated MoArk channel using the existing MoArk supplier (moark.com / ai.gitee.com) in D1.

UPDATE provider_configs
SET
  credit_cost = 0,
  base_url = COALESCE(
    (
      SELECT base_url FROM suppliers
      WHERE lower(base_url) LIKE '%moark.com%' OR lower(base_url) LIKE '%ai.gitee.com%'
      ORDER BY enabled DESC, created_at ASC
      LIMIT 1
    ),
    base_url
  ),
  updated_at = unixepoch() * 1000
WHERE provider_id = 'open';

UPDATE model_profiles
SET
  credit_cost = 0,
  resolutions_json = CASE id
    WHEN 'prof_open_flux2_klein' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":0}]'
    WHEN 'prof_open_flux3_klein' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":0}]'
    WHEN 'prof_open_qwen_edit' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":0}]'
    WHEN 'prof_open_flux_kontext' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":true,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":0}]'
    WHEN 'prof_open_longcat_edit' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":0}]'
    WHEN 'prof_open_z_image_turbo' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":0}]'
    WHEN 'prof_open_flux1_schnell' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":true,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":0}]'
    WHEN 'prof_open_longcat' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":0}]'
    WHEN 'prof_open_kolors' THEN '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":false,"creditCost":0},{"resolution":"2K","enabled":false,"creditCost":0}]'
    ELSE resolutions_json
  END,
  updated_at = unixepoch() * 1000
WHERE provider_id = 'open';

-- Auto-seed the 9 dedicated 1-to-1 MoArk channels when a MoArk supplier exists and the profile has no channel yet
WITH moark_supplier AS (
  SELECT id
  FROM suppliers
  WHERE lower(base_url) LIKE '%moark.com%' OR lower(base_url) LIKE '%ai.gitee.com%'
  ORDER BY enabled DESC, created_at ASC
  LIMIT 1
),
open_channel_specs(channel_id, profile_id, channel_name, model_id, params_json, pin_paid_key) AS (
  VALUES
    (
      'ch_open_flux2_klein',
      'prof_open_flux2_klein',
      'MoArk · FLUX.2-klein-4B',
      'FLUX.2-klein-4B',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_flux3_klein',
      'prof_open_flux3_klein',
      'MoArk · flux-3-image-klein',
      'flux-3-image-klein',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":true,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      1
    ),
    (
      'ch_open_qwen_edit',
      'prof_open_qwen_edit',
      'MoArk · Qwen-Image-Edit',
      'Qwen-Image-Edit',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_flux_kontext',
      'prof_open_flux_kontext',
      'MoArk · FLUX.1-Kontext-dev',
      'FLUX.1-Kontext-dev',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1.5k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_longcat_edit',
      'prof_open_longcat_edit',
      'MoArk · LongCat-Image-Edit',
      'LongCat-Image-Edit',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_z_image_turbo',
      'prof_open_z_image_turbo',
      'MoArk · z-image-turbo',
      'z-image-turbo',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_flux1_schnell',
      'prof_open_flux1_schnell',
      'MoArk · flux-1-schnell',
      'flux-1-schnell',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_longcat',
      'prof_open_longcat',
      'MoArk · LongCat-Image',
      'LongCat-Image',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    ),
    (
      'ch_open_kolors',
      'prof_open_kolors',
      'MoArk · Kolors',
      'Kolors',
      '{"endpointMode":"moark","aspectRatio":"3:4","resolution":"1k","responseFormat":"url","moarkAsyncMode":false,"moarkRefMode":"auto","moarkFailoverEnabled":true,"moarkResponseFormat":"url"}',
      0
    )
)
INSERT OR IGNORE INTO provider_channels (
  id, provider_id, supplier_id, name, enabled, model, custom_model,
  priority, weight, params_json, created_at, updated_at, profile_id, key_ids_json
)
SELECT
  spec.channel_id,
  'open',
  ms.id,
  spec.channel_name,
  1,
  spec.model_id,
  '',
  100,
  100,
  spec.params_json,
  unixepoch() * 1000,
  unixepoch() * 1000,
  spec.profile_id,
  CASE
    WHEN spec.pin_paid_key = 1 THEN
      COALESCE(
        (
          SELECT json_group_array(k.id)
          FROM supplier_keys k
          WHERE k.supplier_id = ms.id
            AND k.enabled = 1
            AND (k.label LIKE '%付费%' OR lower(k.label) LIKE '%paid%')
        ),
        '[]'
      )
    ELSE '[]'
  END
FROM open_channel_specs spec
JOIN moark_supplier ms
WHERE EXISTS (SELECT 1 FROM model_profiles p WHERE p.id = spec.profile_id)
  AND NOT EXISTS (
    SELECT 1 FROM provider_channels c
    WHERE c.provider_id = 'open' AND c.profile_id = spec.profile_id
  );
