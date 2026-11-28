-- Pre-seed initial public gallery site and creator AI parser rules as normal editable rows in x_sync_sources.
-- Uses INSERT OR IGNORE so existing custom edits are preserved and users can freely add, edit, disable, or delete any entry.

INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule, auto_publish, enabled, note, created_at, updated_at
) VALUES
  (
    'seed-static-aiartg',
    'static_site',
    'aiartg.github.io',
    'AIArtG 公开作品站',
    'https://aiartg.github.io/',
    '',
    1,
    1,
    '公开静态画廊站，支持按原帖去重增量同步',
    1764200000000,
    1764200000000
  ),
  (
    'seed-x-aijee-tpe',
    'x',
    'aijee_tpe',
    'jee chen',
    'https://x.com/AIjee_tpe',
    '该博主通常用多种模型画同一提示词对比（属于纯文生图 t2i，referenceImageIndices 必须为空）。请对照本站已启用模型列表，将所有命中本站支持模型的成品图分别拆成独立作品收录并在标签中标注短模型名，忽略本站未启用的模型；完整提示词通常在作者一楼自回评论区中。',
    1,
    1,
    '多模型同题对比，提示词常在自回一楼',
    1764200000001,
    1764200000001
  ),
  (
    'seed-x-sandmrk',
    'x',
    'sandmrk',
    'sandmrk',
    'https://x.com/sandmrk',
    '文生图作品（creationKind 为 t2i），剔除开头感叹与剧情文案，完整保留 Image generation prompt 后的提示词及 Negative Prompt。',
    1,
    1,
    '中式古风与电影感人像，另有公开作品站',
    1764200000002,
    1764200000002
  ),
  (
    'seed-x-deepbluex0',
    'x',
    'deepbluex0',
    'DeepBlueX0',
    'https://x.com/DeepBlueX0',
    '多张配图均为同一提示词生成的文生图变体（creationKind 为 t2i，referenceImageIndices 为空），只挑选视觉表现最佳的 1 张作为成品图；忽略引用推文正文；提取提示词时剔除末尾 n=6 等批量参数及左下角个人署名水印指令。',
    1,
    1,
    '多变体文生图，注意去批量参数与个人水印',
    1764200000003,
    1764200000003
  ),
  (
    'seed-x-aimi-kute',
    'x',
    'aimi_kute',
    'Aimi_kute',
    'https://x.com/Aimi_kute',
    '主推发布文生图成品（creationKind 为 t2i，referenceImageIndices 为空），完整提示词通常在作者评论区第一条自回中。',
    1,
    1,
    '主推发成品图，提示词常在评论区自回',
    1764200000004,
    1764200000004
  );
