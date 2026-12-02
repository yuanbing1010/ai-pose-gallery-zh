-- Add asset_target routing column (gallery | pose | costume) to gallery_items,
-- seed portfolio static sites (truejpeg.com, yanlvlab.github.io) and 7 X creators
-- with pre-seeded cursors for creators whose portfolio sites cover historical works.

ALTER TABLE gallery_items
  ADD COLUMN asset_target TEXT NOT NULL DEFAULT 'gallery'
  CHECK (asset_target IN ('gallery', 'pose', 'costume'));

CREATE INDEX IF NOT EXISTS idx_gallery_items_asset_target_status
  ON gallery_items(asset_target, status, published_at DESC)
  WHERE asset_target != 'gallery';

-- 1. 公开作品站静态源（历史全量同步，支持带原词与无词 AI 反推）
INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule, auto_publish, enabled, note, created_at, updated_at
) VALUES
  (
    'seed-static-truejpeg',
    'static_site',
    'truejpeg.com',
    'TJ · True JPEG',
    'https://truejpeg.com/works.js',
    '',
    1,
    1,
    'TJ (@RTJLDR) 公开作品站（460 组带提示词/模型参数作品，支持增量同步）',
    1796191000000,
    1796191000000
  ),
  (
    'seed-static-yanlvlab',
    'static_site',
    'yanlvlab.github.io',
    'YLL·Hara · 作品站',
    'https://yanlvlab.github.io/data/posts.json',
    '',
    1,
    1,
    'YLL·Hara (@GenRyoma) 公开作品站（417 组 / 565 图，含原词与无词 AI 反推）',
    1796191000000,
    1796191000000
  );

-- 2. X 创作者日更白名单（已有作品站者预置游标 backfill_done=1，后续仅由 Grok 追新帖）
INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule,
  auto_publish, enabled, note, last_tweet_id, oldest_tweet_id, backfill_done, created_at, updated_at
) VALUES
  (
    'seed-x-alexvhyn',
    'x',
    'Alexvhyn',
    'Alex · Selin',
    'https://www.alexselin.com/',
    '写实人像与胶片氛围创作者。无论原帖是否附提示词均收录：有原词完整保留；仅有图无提示词时看图反推高精度简体中文提示词（promptSource 设 ai_inferred）；仅有完整提示词无配图时也按纯文提示词收录（resultImageIndex 设 null）。若某帖为姿势参考卡则设 assetTarget 为 pose，若为服装穿搭参考卡则设 assetTarget 为 costume；跳过纯日常闲聊无作品/无提示词水帖。',
    1,
    1,
    '历史作品由 alexselin.com 同步，Grok 仅追 2026-11-30 之后新帖',
    '2127428758886105425',
    '2120698098079109339',
    1,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-genryoma',
    'x',
    'GenRyoma',
    'YLL·Hara',
    'https://yanlvlab.github.io/',
    'AI 时尚影像、夜拍、新中式与城市日常人像创作者。有原词完整保留；仅有图无词时看图反推提示词；仅有纯提示词无图时也按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装/穿搭卡设 assetTarget 为 costume；跳过无作品无提示词的纯观点/新闻讨论帖。',
    1,
    1,
    '历史作品由 yanlvlab.github.io 同步，Grok 仅追 2026-12-01 之后新帖',
    '2127620386842149316',
    '2106399777705652417',
    1,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-rtjldr',
    'x',
    'RTJLDR',
    'TJ',
    'https://truejpeg.com/',
    'True JPEG 作者，分享高质量 AI 写真/动漫/海报作品与完整提示词。有原词完整保留；仅有图无词时看图反推；仅有纯提示词无图时按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装/穿搭卡设 assetTarget 为 costume；跳过纯转发广告与无作品水帖。',
    1,
    1,
    '历史作品由 truejpeg.com 同步，Grok 追新帖',
    '2115960373216227445',
    '2112420169175728386',
    1,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-kanamilinda',
    'x',
    'kanamilinda',
    '暴走的舟舟',
    '',
    '分享 AI 人像提示词与成图。有词有图正常收录；有图无词看图反推提示词（promptSource 设 ai_inferred）；有完整提示词无配图也按纯文收录（resultImageIndex 设 null）。若为姿势参考卡设 assetTarget 为 pose 并标注动作分类；若为服装参考卡设 assetTarget 为 costume 并标注服装分类；跳过纯股票/新闻/无提示词日常闲聊。',
    1,
    1,
    'X 创作者（含纯文提示词、无词反推及姿势/服装卡自动分流）',
    NULL,
    NULL,
    0,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-vibequirklabs',
    'x',
    'VIBEQUIRKLABS',
    'Nailai7981',
    '',
    'Vibe Quirk Labs AI 角色艺术实验创作者，常分享角色设定、姿势参考卡、服装卡与提示词。有词有图正常收录；有图无词看图反推；有纯提示词无图也收录（resultImageIndex 设 null）。姿势卡/多视角动作表务必设 assetTarget 为 pose 并填动作分类；服装拆解卡/穿搭参考卡务必设 assetTarget 为 costume 并填服装分类。',
    1,
    1,
    'X 创作者（角色艺术/姿势卡/服装卡自动分流）',
    NULL,
    NULL,
    0,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-sdjn-wgc',
    'x',
    'sdjn_wgc',
    'DD.Cherry',
    '',
    'AI 写实人像提示词创作者（生活感、纯欲写真）。有词有图正常收录；有图无词看图反推提示词；仅有纯提示词无配图时也收录（resultImageIndex 设 null）。若发姿势参考卡设 assetTarget 为 pose，服装穿搭参考卡设 assetTarget 为 costume；跳过纯无图无词水帖。',
    1,
    1,
    'X 创作者（写实人像/纯文提示词/无词反推/姿势服装卡分流）',
    NULL,
    NULL,
    0,
    1796191000000,
    1796191000000
  ),
  (
    'seed-x-kunda623270',
    'x',
    'Kunda623270',
    'Kunda623270',
    '',
    'AI 提示词与人像/素材创作者。有词有图正常收录；有图无词看图反推；有完整提示词无配图也收录（resultImageIndex 设 null）。若为姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯无作品无提示词水帖。',
    1,
    1,
    '注意：入库检查时 fxtwitter 返回 404，若该账号已改名或拼写不同请在管理端修改 handle',
    NULL,
    NULL,
    0,
    1796191000000,
    1796191000000
  );
