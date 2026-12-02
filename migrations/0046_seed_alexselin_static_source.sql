-- Seed Alex · Selin (@Alexvhyn) public portfolio static JSON source into x_sync_sources.
-- Synced automatically by Worker scheduled cron (including promptless works via AI reverse-prompting).

INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule, auto_publish, enabled, note, created_at, updated_at
) VALUES (
  'seed-static-alexselin',
  'static_site',
  'alexselin.com',
  'Alex · Selin',
  'https://media.alexselin.com/data/works.json',
  '',
  1,
  1,
  'Alex · Selin (@Alexvhyn) 写实人像作品站（JSON 源，自动同步含原词与无词 AI 反推）',
  1796190000000,
  1796190000000
);
