-- Disable @aijee_tpe sync source because the X account is no longer accessible (suspended/unavailable).
-- Preserves existing cursors, parser_rule, and archived gallery items in D1/R2.

UPDATE x_sync_sources
SET enabled = 0,
    note = CASE
      WHEN note LIKE '%账号已封/失效%' THEN note
      WHEN TRIM(note) = '' THEN '原 X 账号已封/失效，暂已停用采集'
      ELSE note || '（原 X 账号已封/失效，暂已停用采集）'
    END,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 'seed-x-aijee-tpe' OR (platform = 'x' AND LOWER(handle) = 'aijee_tpe');
