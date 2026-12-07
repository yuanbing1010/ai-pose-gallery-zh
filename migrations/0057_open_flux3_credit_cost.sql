-- Set FLUX.3 Klein (paid MoArk key) to 1 credit across all resolution tiers and mark badge as 进阶,
-- keeping the other 8 free-pool Open brushes at 0 credits (default remains 0-credit FLUX.2 Klein).

UPDATE model_profiles
SET
  badge = '进阶',
  credit_cost = 1,
  resolutions_json = '[{"resolution":"1K","enabled":true,"creditCost":1},{"resolution":"1.5K","enabled":true,"creditCost":1},{"resolution":"2K","enabled":true,"creditCost":1}]',
  updated_at = unixepoch() * 1000
WHERE id = 'prof_open_flux3_klein' AND provider_id = 'open';
