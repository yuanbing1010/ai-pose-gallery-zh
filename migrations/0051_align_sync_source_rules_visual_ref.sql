-- 将全部 X 创作者与静态作品站的解析规则与备注对齐至最新策略：
-- 1）有原始提示词：一字不改完整保留（不删参数、不改格式），同帖多张成品图统一共用；
-- 2）无原始提示词：按「纯图参考」收录（仅生成 20~45 字简短中文画面检索词供站内搜索，不再反推长提示词）。

UPDATE x_sync_sources
SET note = 'Alex · Selin (@Alexvhyn) 写实人像作品站（JSON 源，自动同步含原词与无词纯图参考）',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-static-alexselin';

UPDATE x_sync_sources
SET note = 'YLL·Hara (@GenRyoma) 公开作品站（417 组 / 565 图，含原词与无词纯图参考）',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-static-yanlvlab';

UPDATE x_sync_sources
SET parser_rule = 'AI 视觉与提示词创作者。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；有完整提示词无配图按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume；跳过纯无作品水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-0xkyne';

UPDATE x_sync_sources
SET parser_rule = '高质量 AI 视觉艺术与角色提示词创作者。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图按 resultImageIndex null 收录。姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯转发广告。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-94vanai';

UPDATE x_sync_sources
SET parser_rule = '写实人像与胶片氛围创作者。无论原帖是否附提示词均收录：有原词一字不改完整保留；仅有图无提示词时按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有完整提示词无配图时也按纯文提示词收录（resultImageIndex 设 null）。若某帖为姿势参考卡则设 assetTarget 为 pose，若为服装穿搭参考卡则设 assetTarget 为 costume；跳过纯日常闲聊无作品/无提示词水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-alexvhyn';

UPDATE x_sync_sources
SET parser_rule = 'AI 时尚影像、夜拍、新中式与城市日常人像创作者。有原词一字不改完整保留；仅有图无词时按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有纯提示词无图时也按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装/穿搭卡设 assetTarget 为 costume；跳过无作品无提示词的纯观点/新闻讨论帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-genryoma';

UPDATE x_sync_sources
SET parser_rule = '古风汉服与东方幻想美学提示词创作者（画廊分类优先考虑 古风国潮）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图按 resultImageIndex null 收录。若发汉服/古风服装参考卡设 assetTarget 为 costume（分类填 国风汉服），姿势参考卡设 assetTarget 为 pose。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-graynotelab';

UPDATE x_sync_sources
SET parser_rule = 'AI 视觉创作者（AI Muse），主推发布高质量 AI 美图，完整提示词常在作者一楼自回评论区（如 Prompt in the reply below）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；有完整提示词无配图也按纯文收录（resultImageIndex 设 null）。若为姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯科技新闻或无作品无提示词水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-kunda623270';

UPDATE x_sync_sources
SET parser_rule = '写实人像与 AI 造梦创作者（提示词自取）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图也收录（resultImageIndex 设 null）。姿势卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume；跳过纯视频帖与无作品闲聊。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-leviaimuse';

UPDATE x_sync_sources
SET parser_rule = 'True JPEG 作者，分享高质量 AI 写真/动漫/海报作品与完整提示词。有原词一字不改完整保留；仅有图无词时按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有纯提示词无图时按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装/穿搭卡设 assetTarget 为 costume；跳过纯转发广告与无作品水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-rtjldr';

UPDATE x_sync_sources
SET parser_rule = '日系 AI 写实女性与创意提示词创作者（Note 站同步历史文章）。有原词一字不改完整保留日/英提示词；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图也收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯视频与无关日常。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-tomosaburoa1kf';

UPDATE x_sync_sources
SET parser_rule = 'Vibe Quirk Labs AI 角色艺术实验创作者，常分享角色设定、姿势参考卡、服装卡与提示词。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；有纯提示词无图也收录（resultImageIndex 设 null）。姿势卡/多视角动作表务必设 assetTarget 为 pose 并填动作分类；服装拆解卡/穿搭参考卡务必设 assetTarget 为 costume 并填服装分类。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-vibequirklabs';

UPDATE x_sync_sources
SET parser_rule = '角色美学与风格化系统提示词创作者。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图按 resultImageIndex null 收录。若发姿势参考卡设 assetTarget 为 pose，服装设定卡设 assetTarget 为 costume。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-voxcatai';

UPDATE x_sync_sources
SET parser_rule = 'AI 生图与绘图提示词创作者。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有完整提示词无图按纯文收录（resultImageIndex 设 null）。姿势参考卡设 assetTarget 为 pose，服装参考卡设 assetTarget 为 costume；跳过纯工具推广广告与无提示词水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-alanblogsooooo';

UPDATE x_sync_sources
SET parser_rule = '仅收录 AI 生图作品与绘图提示词帖子（有原词一字不改完整保留；有图无词按纯图参考收录，promptSource 设 ai_inferred 且仅填 20~45 字简短中文检索词；纯提示词无图按 resultImageIndex null 收录；姿势卡设 pose，服装卡设 costume）。严格跳过（isValidArtPost 设 false）所有币圈行情、交易所推广、辩论赛事与纯加密货币讨论帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-bqxbbbtc';

UPDATE x_sync_sources
SET parser_rule = '常见为同一提示词生成的多张文生图变体（此时多张配图统一共用该原始提示词，作为 t2i 成品图全部收集）；若具体某帖的正文或配图明显属于垫图换装、局部改图或原图对照（如提及图1/图2、原图、去掉/替换某元素等），按实际图文判为 i2i_redraw 并挂载参考原图。忽略引用推文正文；有原始提示词时一字不改完整保留，无提示词时按纯图参考收录（仅填 20~45 字简短中文检索词）。',
    note = '多变体文生图，同词多图统一保留原词',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-deepbluex0';

UPDATE x_sync_sources
SET parser_rule = '重点关注服装与穿搭参考帖！凡是服装参考卡、穿搭拆分板、服设三视图、角色服装设定或明确以展示服装穿搭为主的素材图，务必设 assetTarget 为 costume 并填写精准中文服装分类（如 日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡设 assetTarget 为 pose；常规 AI 插画/写实成图与纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。严格跳过纯美股观察与无作品水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-hnrr163487';

UPDATE x_sync_sources
SET parser_rule = 'AI 图片与提示词免费分享创作者（历史合集同步自 huahuanook.com）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有完整图片生成提示词无图也按纯文收录（resultImageIndex 设 null）。姿势卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume；跳过纯视频生成提示词与纯群公告。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-huahuansfw1';

UPDATE x_sync_sources
SET parser_rule = 'ChatGPT / GPT Image 写实人像与日常提示词创作者（模型默认优先推断 GPT Image，若正文另有说明以正文为准）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；纯提示词无图也收录。姿势卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-jiwooteasing';

UPDATE x_sync_sources
SET parser_rule = '分享 AI 人像提示词与成图。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；有完整提示词无配图也按纯文收录（resultImageIndex 设 null）。若为姿势参考卡设 assetTarget 为 pose 并标注动作分类；若为服装参考卡设 assetTarget 为 costume 并标注服装分类；跳过纯股票/新闻/无提示词日常闲聊。',
    note = 'X 创作者（含纯文提示词、纯图参考及姿势/服装卡自动分流）',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-kanamilinda';

UPDATE x_sync_sources
SET parser_rule = 'AI 视觉档案创作者（写实/动漫/奇幻/科幻），提示词帖子非常多。务必一字不改完整保留英文/日文原始提示词（包括纯文字无配图的提示词帖，设 resultImageIndex 为 null 照常收录）；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；若遇姿势卡设 assetTarget 为 pose，服装卡设 assetTarget 为 costume。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-plane-frontier';

UPDATE x_sync_sources
SET parser_rule = '重点关注服装与穿搭参考帖！凡是展示服装穿搭设计、服设拆分卡、多视角服装参考图、穿搭图鉴或明确标注服装/衣装/コーデ/Outfit 的帖子，务必设 assetTarget 为 costume 并填写精准中文服装分类（如 日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡设 assetTarget 为 pose；常规 AI 艺术成图或纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。严格跳过纯美股讨论与无作品闲聊。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-qshen001234';

UPDATE x_sync_sources
SET parser_rule = 'Grok 幻想情景、姿势与服装创作者（未明确写其他模型时优先推断为 Grok Imagine）。务必精准分流三类内容：1）奇抜姿势/多动作参考卡设 assetTarget 为 pose 并填准确动作分类；2）服装/穿搭参考卡设 assetTarget 为 costume 并填准确服装分类；3）常规场景/角色成图与纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-rexxarbpk';

UPDATE x_sync_sources
SET parser_rule = '优先收录高质量古风、写实人像、电影感角色与国风艺术作品（creationKind 为 t2i），仅排除正文外独立寒暄与剧情文案，一字不改完整保留 Image generation prompt 后的原始提示词及 Negative Prompt；无提示词时按纯图参考收录（仅填 20~45 字简短中文检索词）。严格跳过（设 isValidArtPost: false）所有卡通拟人动物/水果头动物段子（如水豚/卡皮巴拉/芭蕉驴/葡萄蛙/草莓鼠/奶龙/小鸭/老马职场等）、X平台运营/蓝V/变现/风控科普信息图、时政或社会讽刺漫画、纯数字周年纪念海报以及无艺术价值的日常水贴配图。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-sandmrk';

UPDATE x_sync_sources
SET parser_rule = 'AI 写实人像提示词创作者（生活感、纯欲写真）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有纯提示词无配图时也收录（resultImageIndex 设 null）。若发姿势参考卡设 assetTarget 为 pose，服装穿搭参考卡设 assetTarget 为 costume；跳过纯无图无词水帖。',
    note = 'X 创作者（写实人像/纯文提示词/纯图参考/姿势服装卡分流）',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-sdjn-wgc';

UPDATE x_sync_sources
SET parser_rule = '仅收录包含高质量 AI 生图成图或完整绘图提示词的帖子（有原词一字不改完整保留；有图无词按纯图参考收录，promptSource 设 ai_inferred 且仅填 20~45 字简短中文检索词；纯提示词无图按 resultImageIndex null 收录；姿势卡设 pose，服装卡设 costume）。严格跳过（isValidArtPost 设 false）所有币圈撸毛、空投教程、行情讨论、普通搞笑 meme 与无关水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-waiwainiu2002';

UPDATE x_sync_sources
SET parser_rule = 'AI 视觉与提示词拆解创作者（常实测 GPT Image / Grok）。有原词一字不改完整保留；有图无词按纯图参考收录（promptSource 设 ai_inferred，仅填 20~45 字简短中文检索词，不写长反推提示词）；仅有完整生图提示词无配图也按纯文收录（resultImageIndex 设 null）。若遇姿势参考卡设 assetTarget 为 pose，服装穿搭卡设 assetTarget 为 costume。严格跳过纯 X 平台运营踩坑、流量复盘与无提示词暴论水帖。',
    updated_at = unixepoch() * 1000
WHERE id = 'seed-x-ziyouzhixu';
