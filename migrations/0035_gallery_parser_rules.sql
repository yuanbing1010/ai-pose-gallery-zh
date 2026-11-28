-- Extend x_sync_sources into a general creator/site sync source config with per-blogger natural-language AI parser rules.
-- Additive ALTER TABLE only (safe on existing local and remote D1 instances).

ALTER TABLE x_sync_sources
  ADD COLUMN platform TEXT NOT NULL DEFAULT 'x'
  CHECK (platform IN ('x', 'linux_do', 'static_site'));

ALTER TABLE x_sync_sources
  ADD COLUMN source_url TEXT NOT NULL DEFAULT '';

ALTER TABLE x_sync_sources
  ADD COLUMN parser_rule TEXT NOT NULL DEFAULT '';
