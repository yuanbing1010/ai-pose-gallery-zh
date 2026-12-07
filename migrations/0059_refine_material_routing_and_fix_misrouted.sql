-- 细化服装/姿势主题帖的博主解析规则，并将已核验误入公共画廊的服装/姿势素材帖迁移至对应素材库

UPDATE x_sync_sources
SET parser_rule = '重点关注服装与穿搭参考帖！无论是九宫格合集还是单图多张展示，凡是无脸/透明假人模特试衣、试衣间/試着室/コーデ选/换装素材/服设三视图/服装平铺或明确以展示服装穿搭为主的帖子，每张服装图均务必设 assetTarget 为 costume 并填写精准中文服装分类（日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡/人偶动作图设 assetTarget 为 pose；常规带真实五官的 AI 插画/写实成图与纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。严格跳过纯美股观察与无作品水帖。',
    updated_at = unixepoch() * 1000
WHERE LOWER(handle) = 'hnrr163487' AND platform = 'x';

UPDATE x_sync_sources
SET parser_rule = '重点关注服装与穿搭参考帖！无论是九宫格还是单图展示，凡是无脸/白色假人模特展示服设、服装拆分卡、多视角服装参考图、试衣/試着/コーデ/セットアップ/衣装/Outfit 主题帖，服装图务必设 assetTarget 为 costume 并填写精准中文服装分类（日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；姿势参考卡设 assetTarget 为 pose；常规 AI 艺术成图或纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。严格跳过纯美股讨论与无作品闲聊。',
    updated_at = unixepoch() * 1000
WHERE LOWER(handle) = 'qshen001234' AND platform = 'x';

UPDATE x_sync_sources
SET parser_rule = 'Grok 幻想情景、姿势与服装创作者（未明确写其他模型时优先推断为 Grok Imagine）。务必精准分流三类内容：1）奇抜姿势/多动作参考卡，以及单图白色人体模特/无脸白色人偶动作演示图，务必设 assetTarget 为 pose 并填准确动作分类（站姿/坐姿/跪蹲/躺卧/动态/双人互动/半身特写）；2）服装/穿搭参考卡与无脸模特服装展示图设 assetTarget 为 costume 并填准确服装分类；3）常规带真实面孔的场景/角色成图与纯提示词帖入 gallery（有原词一字不改完整保留；有图无词按纯图参考收录，仅填 20~45 字简短中文检索词；纯词无图也收录）。',
    updated_at = unixepoch() * 1000
WHERE LOWER(handle) = 'rexxarbpk' AND platform = 'x';

-- 1. @hnrr163487 试衣间无脸假人模特 20 选穿搭帖（误入 gallery 的 10 张图迁入服装库）
UPDATE gallery_items
SET asset_target = 'costume',
    category = '二次元服装',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND (external_url = 'https://x.com/hnrr163487/status/2126949744832634976'
    OR external_id LIKE 'x:2126949744832634976%');

-- 2. @qshen001234 白色无脸假人模特粉缎抹胸短裙穿搭图迁入服装库
UPDATE gallery_items
SET asset_target = 'costume',
    category = '泳装私房',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND (external_url = 'https://x.com/qshen001234/status/2127610423642128557'
    OR external_id LIKE 'x:2127610423642128557%');

-- 3. @alanblogsooooo 乌贼高定内衣平铺陈列（仅平铺图 w0 迁入服装库，真人演绎图 w1 保留在画廊）
UPDATE gallery_items
SET asset_target = 'costume',
    category = '泳装私房',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND external_id = 'x:2117632166150733854:w0';

-- 4. @rexxarbpk 白色无脸人体模特仰卧抬腿姿势图迁入姿势库
UPDATE gallery_items
SET asset_target = 'pose',
    category = '躺卧',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND (external_url = 'https://x.com/rexxarbpk/status/2127195102867329335'
    OR external_id LIKE 'x:2127195102867329335%');

-- 5. @rexxarbpk 白色无脸人偶足底特写坐姿图迁入姿势库
UPDATE gallery_items
SET asset_target = 'pose',
    category = '坐姿',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND (external_url = 'https://x.com/rexxarbpk/status/2128131035468579289'
    OR external_id LIKE 'x:2128131035468579289%');

-- 6. @sandmrk 少女日常 16 宫格编号动作姿势参考线稿迁入姿势库
UPDATE gallery_items
SET asset_target = 'pose',
    category = '姿势参考',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'gallery'
  AND (external_url = 'https://x.com/sandmrk/status/2108957253177139408'
    OR external_id LIKE 'x:2108957253177139408%');
