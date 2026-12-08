-- 统一线上同步姿势为 data/pose-zh.json 既有 4 大体系与 26 个正交动作分类（0 新建分类、废除「姿势参考卡」体系与「跪蹲/躺卧/动态/半身特写/双人互动/自由拼接词」），并同步更新博主解析规则

UPDATE x_sync_sources
SET parser_rule = 'Grok 幻想情景、姿势与服装创作者（未明确写其他模型时优先推断为 Grok Imagine）。精准分流三类内容：1）奇抜姿势/多动作参考卡及单图白色无脸人体模特动作演示图设 assetTarget 为 pose，poseSystem 严格四选一（全身单人・标准系/上半身单人/全身单人・性感系/双人缠绵），materialCategory 严格复用既有分类（站姿/坐姿/趴卧/跪立/跪立・四肢着地/侧坐・女孩坐/蹲姿/前倾/后仰・挺背/扭身/特殊/可爱系/性感・大胆系/挤胸・强调事业线系/立位/坐位/面对面坐位/背向坐位/侧卧位/贴脸系/贴身/立位贴身/坐位贴身/正常位（传教士）/后入位/骑乘位），严禁自造分类或拼接动作描述词；若同帖同时含多动作宫格总览图与单动作独立图，跳过宫格图只收单图；2）服装/穿搭参考卡与无脸模特服装展示图设 assetTarget 为 costume，materialCategory 严格从既有正交分类选取（春季穿搭/夏季穿搭/秋季穿搭/冬季穿搭/通勤与职场/制服与校园风/职业与角色扮演/洛丽塔与地雷系/派对・礼服/性感穿搭/内衣・睡衣/泳装・度假/运动/奇幻/军事与科幻/偶像与舞台/和服/汉服・旗袍），写实假人台与平铺图 materialStyle 填 realistic；3）常规带真实面孔的场景/角色成图与纯提示词帖入 gallery。',
    updated_at = unixepoch() * 1000
WHERE LOWER(handle) = 'rexxarbpk' AND platform = 'x';

-- 1. 隐藏同帖重复构图（w1 与 w0 几乎同一动作视角，保留 external_id 与 sha256 防重复抓取）
UPDATE gallery_items
SET status = 'hidden',
    review_note = '同帖重复姿势视角（已保留主图 w0）',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose'
  AND external_id = 'x:2121479764343193668:w1';

-- 2. 将存量线上姿势逐条正交归位到 data/pose-zh.json 既有体系（tags_json 写入 system:*）与既有动作分类
-- @LeviAIMuse 3D 白模
UPDATE gallery_items
SET category = '跪立',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2121475755968442559:w1';

UPDATE gallery_items
SET category = '坐姿',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2122179966209306799:w0';

UPDATE gallery_items
SET category = '坐姿',
    title = '白模女性开腿坐姿参考',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2122179966209306799:w1';

-- @rexxarbpk 白模/人偶单图姿势
UPDATE gallery_items
SET category = '跪立',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2121479764343193668:w0';

UPDATE gallery_items
SET category = '跪立・四肢着地',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2122619176397271041';

UPDATE gallery_items
SET category = '可爱系',
    tags_json = '["system:上半身单人"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id IN ('x:2123076537423732797:w0', 'x:2123076537423732797:w1');

UPDATE gallery_items
SET category = '站姿',
    tags_json = '["system:全身单人・标准系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2123948138407026703:w1';

UPDATE gallery_items
SET category = '趴卧',
    tags_json = '["system:全身单人・标准系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2127195102867329335';

UPDATE gallery_items
SET category = '坐姿',
    tags_json = '["system:全身单人・性感系"]',
    updated_at = unixepoch() * 1000
WHERE asset_target = 'pose' AND external_id = 'x:2128131035468579289';
