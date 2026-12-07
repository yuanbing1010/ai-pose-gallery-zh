-- Align FLUX.3 Klein (flux-3-image-klein) resolution options with official MoArk Serverless API docs
-- (supports 1024*1024 sync/async and 1536*1536 / 2048*2048 async), keeping all Open models at 0 credits.

UPDATE model_profiles
SET
  resolutions_json = '[{"resolution":"1K","enabled":true,"creditCost":0},{"resolution":"1.5K","enabled":true,"creditCost":0},{"resolution":"2K","enabled":true,"creditCost":0}]',
  updated_at = unixepoch() * 1000
WHERE id = 'prof_open_flux3_klein' AND provider_id = 'open';
