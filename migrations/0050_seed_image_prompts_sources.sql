-- Seed 7 curated open-source image-prompt libraries from yukkcat/image-prompts (Schema v1)
-- into x_sync_sources as static_site feeds (auto_publish = 1, enabled = 1).
-- Dead cover links automatically degrade to text-only prompt entries in galleryAiParser.

INSERT OR IGNORE INTO x_sync_sources (
  id, platform, handle, display_name, source_url, parser_rule,
  auto_publish, enabled, note, created_at, updated_at
) VALUES
  (
    'seed-static-ip-banana-quicker',
    'static_site',
    'image-prompts/banana-prompt-quicker',
    'Banana Prompt Quicker',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/banana-prompt-quicker.json',
    '',
    1,
    1,
    '开源社区提示词库（经 yukkcat/image-prompts 标准化聚合，约 323 条，含参考图示例）',
    1796340000001,
    1796340000001
  ),
  (
    'seed-static-ip-davidwu-gpt2',
    'static_site',
    'image-prompts/davidwu-gpt-image2-prompts',
    'DavidWu GPT Image 2',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/davidwu-gpt-image2-prompts.json',
    '',
    1,
    1,
    '开源社区提示词库（经 yukkcat/image-prompts 标准化聚合，约 494 条）',
    1796340000002,
    1796340000002
  ),
  (
    'seed-static-ip-freestylefly-gpt2',
    'static_site',
    'image-prompts/freestylefly-gpt-image-2',
    'Freestylefly GPT Image 2',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/freestylefly-gpt-image-2.json',
    '',
    1,
    1,
    '开源社区提示词库（经 yukkcat/image-prompts 标准化聚合，约 546 条）',
    1796340000003,
    1796340000003
  ),
  (
    'seed-static-ip-awesome-gpt-image',
    'static_site',
    'image-prompts/awesome-gpt-image',
    'Awesome GPT Image',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/awesome-gpt-image.json',
    '',
    1,
    1,
    '开源社区提示词库（ZeroLu/awesome-gpt-image，经 yukkcat/image-prompts 聚合，约 53 条）',
    1796340000004,
    1796340000004
  ),
  (
    'seed-static-ip-awesome-gpt4o',
    'static_site',
    'image-prompts/awesome-gpt4o-image-prompts',
    'Awesome GPT-4o Prompts',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/awesome-gpt4o-image-prompts.json',
    '',
    1,
    1,
    '开源社区提示词库（ImgEdify/Awesome-GPT4o-Image-Prompts，经 yukkcat/image-prompts 聚合，约 76 条）',
    1796340000005,
    1796340000005
  ),
  (
    'seed-static-ip-youmind-gpt2',
    'static_site',
    'image-prompts/youmind-gpt-image-2',
    'YouMind GPT Image 2',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/youmind-gpt-image-2.json',
    '',
    1,
    1,
    '开源社区提示词库（YouMind-OpenLab/awesome-gpt-image-2，经 yukkcat/image-prompts 聚合，约 126 条）',
    1796340000006,
    1796340000006
  ),
  (
    'seed-static-ip-youmind-banana',
    'static_site',
    'image-prompts/youmind-nano-banana-pro',
    'YouMind Nano Banana Pro',
    'https://raw.githubusercontent.com/yukkcat/image-prompts/main/dist/sources/youmind-nano-banana-pro.json',
    '',
    1,
    1,
    '开源社区提示词库（YouMind-OpenLab/awesome-nano-banana-pro-prompts，经 yukkcat/image-prompts 聚合，约 129 条）',
    1796340000007,
    1796340000007
  );
