-- Refine pre-seeded AI parser rule for @aijee_tpe based on real post patterns:
-- supports both multi-model T2I comparisons and [Face Ref]/[Outfit ref] i2i redraws, plus quoted-original prompt responses.

UPDATE x_sync_sources
SET parser_rule = '该博主常见三类发帖：1）多模型同题对比（如 Image 1: GPT / Image 3: Grok 等）：属于纯文生图 t2i，referenceImageIndices 必须为空，对照本站已启用模型列表把所有命中的模型图分别拆成独立作品并标注短模型名，完整提示词通常在作者一楼自回评论区；2）明确标注了 [Face Ref] / [Outfit ref] / Figure 1 reference image 等原图对照的帖子：属于参考图转绘 i2i_redraw，将标注为 Ref/参考原图的图片放入 referenceImageIndices，生成结果图作 resultImageIndex；3）Popular Prompt Response 引用他人热帖：从 QUOTED POST 中提取纯净提示词并剔除情绪感叹与非提示词寒暄；若原帖已删或无实际画面提示词则跳过。',
    updated_at = 1764267000000
WHERE id = 'seed-x-aijee-tpe';
