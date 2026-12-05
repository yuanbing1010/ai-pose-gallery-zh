-- Seed 16 curated X creators (skipping kanamilinda which already exists as seed-x-kanamilinda)
-- plus 2 creator portfolio/prompt sites: huahuanook.com (huahuansfw1) and note.com/jazzy_gerbil3312 (Tomosaburoa1kf).

-- 1. 新增公开作品站 / Note 提示词站数据源
INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule, auto_publish, enabled, note, created_at, updated_at
) VALUES
  (
    'seed-static-huahuanook',
    'static_site',
    'huahuanook.com',
    '花花AI性自由小栈',
    'https://huahuanook.com/api/prompts',
    '',
    1,
    1,
    '花花 (@huahuansfw1) 提示词共创站（109 条图片提示词，含纯文提示词，自动跳过视频条目）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-static-note-tomosaburo',
    'static_site',
    'note.com/jazzy_gerbil3312',
    'Tomosaburo · Note',
    'https://note.com/jazzy_gerbil3312',
    '',
    1,
    1,
    'Tomosaburo (@Tomosaburoa1kf) Note 公开免费提示词文章站（51 篇带样例图与完整提示词）',
    1796258000000,
    1796258000000
  );

-- 2. 新增 16 位精选 X 创作者（kanamilinda 已由 0047 迁移登记，此处不再重复）
INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule,
  auto_publish, enabled, note, created_at, updated_at
) VALUES
  (
    'seed-x-ziyouzhixu',
    'x',
    'ziyouzhixu',
    'Ssr_404',
    '',
    'AI 视觉与提示词拆解创作者（常实测 GPT Image / Grok）。有词有图正常收录；有图无词看图反推（promptSource 设 ai_inferred）；仅有完整生图提示词无配图也按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume。严格跳过纯 X 平台运营踩坑、流量复盘与无提示词暴论水帖。',
    1,
    1,
    'X 精选创作者（GPT Image / Grok 提示词拆解）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-0xkyne',
    'x',
    '0xkyne',
    '0xkyne',
    '',
    'AI 视觉与提示词创作者。有词有图正常收录；有图无词看图反推；有完整提示词无配图按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume；跳过纯无作品水帖。',
    1,
    1,
    '注意：入库检查时 fxtwitter 连续返回 404，请核对 X 用户名拼写或是否已改名',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-alanblogsooooo',
    'x',
    'alanblogsooooo',
    '十豆加',
    'https://yooai.site',
    'AI 生图与绘图提示词创作者。有词有图正常收录；有图无词看图反推；仅有完整提示词无图按纯文收录（resultImageIndex 设 null）。姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯工具推广广告与无提示词水帖。',
    1,
    1,
    'X 精选创作者（多模型生图与提示词）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-jiwooteasing',
    'x',
    'jiwooteasing',
    'Hana | 지우티징',
    '',
    'ChatGPT / GPT Image 写实人像与日常提示词创作者（模型默认优先推断 GPT Image，若正文另有说明以正文为准）。有词有图完整保留；有图无词看图反推；纯提示词无图也收录。姿势卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume。',
    1,
    1,
    'X 精选创作者（ChatGPT 写实人像与提示词）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-waiwainiu2002',
    'x',
    'waiwainiu2002',
    '哈基牛🔶',
    '',
    '仅收录包含高质量 AI 生图成图或完整绘图提示词的帖子（有图无词看图反推，纯提示词无图按 resultImageIndex null 收录；姿势卡设 pose，服装卡设 costume）。严格跳过（isValidArtPost 设 false）所有币圈撸毛、空投教程、行情讨论、普通搞笑 meme 与无关水帖。',
    1,
    1,
    'X 精选创作者（仅收 AI 生图与提示词，过滤撸毛/meme 水帖）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-leviaimuse',
    'x',
    'LeviAIMuse',
    'Levi ｜ AI Muses',
    '',
    '写实人像与 AI 造梦创作者（提示词自取）。有词有图完整保留；有图无词看图反推；纯提示词无图也收录（resultImageIndex 设 null）。姿势卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume；跳过纯视频帖与无作品闲聊。',
    1,
    1,
    'X 精选创作者（日更人像与提示词）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-qshen001234',
    'x',
    'qshen001234',
    '香風AI（フレンド）',
    '',
    '重点关注服装与穿搭参考帖！凡是展示服装穿搭设计、服设拆分卡、多视角服装参考图、穿搭图鉴或明确标注服装/衣装/コーデ/Outfit 的帖子，务必设 assetTarget 为 costume 并填写精准中文服装分类（如 日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡设 assetTarget 为 pose；常规 AI 艺术成图或纯提示词帖入 gallery（有图无词看图反推，纯词无图也收录）。严格跳过纯美股讨论与无作品闲聊。',
    1,
    1,
    'X 精选创作者（重点收录服装参考卡填充服装库）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-hnrr163487',
    'x',
    'hnrr163487',
    '韩尔Ai',
    '',
    '重点关注服装与穿搭参考帖！凡是服装参考卡、穿搭拆分板、服设三视图、角色服装设定或明确以展示服装穿搭为主的素材图，务必设 assetTarget 为 costume 并填写精准中文服装分类（如 日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡设 assetTarget 为 pose；常规 AI 插画/写实成图与纯提示词帖入 gallery（有图无词看图反推，纯词无图也收录）。严格跳过纯美股观察与无作品水帖。',
    1,
    1,
    'X 精选创作者（重点收录服装参考卡填充服装库）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-plane-frontier',
    'x',
    'plane_frontier',
    'ぷらね',
    '',
    'AI 视觉档案创作者（写实/动漫/奇幻/科幻），提示词帖子非常多。务必完整保留英文/日文原始提示词（包括纯文字无配图的提示词帖，设 resultImageIndex 为 null 照常收录）；有图无词则看图反推；若遇姿势卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume。',
    1,
    1,
    'X 精选创作者（高密度提示词帖，含纯文提示词收录）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-huahuansfw1',
    'x',
    'huahuansfw1',
    '花花要AI性自由',
    'https://huahuanook.com/',
    'AI 图片与提示词免费分享创作者（历史合集同步自 huahuanook.com）。有词有图完整保留；有图无词看图反推；仅有完整图片生成提示词无图也按纯文收录（resultImageIndex 设 null）。姿势卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume；跳过纯视频生成提示词与纯群公告。',
    1,
    1,
    '历史作品同步自 huahuanook.com，Grok 追 X 最新帖',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-graynotelab',
    'x',
    'GrayNoteLab',
    '灰度笔记',
    '',
    '古风汉服与东方幻想美学提示词创作者（画廊分类优先考虑 古风国潮）。有词有图完整保留；有图无词看图反推；纯提示词无图按 resultImageIndex null 收录。若发汉服/古风服装参考卡设 assetTarget 为 costume（分类填 国风汉服），姿势参考卡设 assetTarget 为 pose。',
    1,
    1,
    'X 精选创作者（古风汉服幻想美学提示词）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-tomosaburoa1kf',
    'x',
    'Tomosaburoa1kf',
    'Tomosaburoのアトリエ',
    'https://note.com/jazzy_gerbil3312',
    '日系 AI 写实女性与创意提示词创作者（Note 站同步历史文章）。有词有图完整保留日/英提示词；有图无词看图反推；纯提示词无图也收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯视频与无关日常。',
    1,
    1,
    '历史文章同步自 note.com/jazzy_gerbil3312，Grok 追 X 最新帖',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-voxcatai',
    'x',
    'VoxcatAI',
    'VoxCat',
    '',
    '角色美学与风格化系统提示词创作者。有词有图完整保留；有图无词看图反推；纯提示词无图按 resultImageIndex null 收录。若发姿势参考卡设 assetTarget 为 pose，服装设定卡设 assetTarget 为 costume。',
    1,
    1,
    'X 精选创作者（角色美学与风格化提示词）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-rexxarbpk',
    'x',
    'rexxarbpk',
    '巴卡虾卡',
    '',
    'Grok 幻想情景、姿势与服装创作者（未明确写其他模型时优先推断为 Grok Imagine）。务必精准分流三类内容：1）奇抜姿势/多动作参考卡设 assetTarget 为 pose 并填准确动作分类；2）服装/穿搭参考卡设 assetTarget 为 costume 并填准确服装分类；3）常规场景/角色成图与纯提示词帖入 gallery（有图无词看图反推，纯词无图也收录）。',
    1,
    1,
    'X 精选创作者（常规提示词 + 姿势卡 + 服装卡三路分流）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-bqxbbbtc',
    'x',
    'bqxbbBTC',
    '币圈小白白',
    '',
    '仅收录 AI 生图作品与绘图提示词帖子（有词有图完整保留；有图无词看图反推；纯提示词无图按 resultImageIndex null 收录；姿势卡设 pose，服装卡设 costume）。严格跳过（isValidArtPost 设 false）所有币圈行情、交易所推广、辩论赛事与纯加密货币讨论帖。',
    1,
    1,
    'X 精选创作者（仅收 AI 生图与提示词，严格过滤币圈水帖）',
    1796258000000,
    1796258000000
  ),
  (
    'seed-x-94vanai',
    'x',
    '94vanAI',
    '94 PLAYFORGE',
    '',
    '高质量 AI 视觉艺术与角色提示词创作者。有词有图完整保留；有图无词看图反推；纯提示词无图按 resultImageIndex null 收录。姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯转发广告。',
    1,
    1,
    'X 精选创作者（AI 视觉艺术与角色提示词）',
    1796258000000,
    1796258000000
  );
