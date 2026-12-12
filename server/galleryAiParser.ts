import {
  COSTUME_MATERIAL_CATEGORIES,
  GALLERY_CATEGORIES,
  POSE_MATERIAL_CATEGORIES,
  POSE_MATERIAL_SYSTEMS,
  mergeVisionFallbackConfig,
  normalizeCostumeMaterialCategory,
  normalizePoseMaterialCategory,
  resolveGalleryModelBadge,
  resolvePoseMaterialSystem,
  type AdminGalleryNsfwScanBatchResult,
  type AdminGalleryNsfwScanItemResult,
  type AdminGalleryNsfwScanStatus,
  type AiParsePostResult,
  type AiParsedGalleryWork,
  type GalleryAssetTarget,
  type GalleryCategory,
  type GalleryItemStatus,
  type GallerySourcePlatform,
  type PoseMaterialSystem,
  type RawPostBundle,
  type RawPostImageInput,
  type StaticSiteSyncResult,
} from '../shared/studio'
import { runMultiImageVisionPrompt } from './aiProviders'
import { base64ToBytes, bytesToBase64, detectImageDimensions, detectImageFormat } from './crypto'
import { getPlatformConfig, resolveVisionFallbackTargets } from './db'
import {
  cleanTweetTextToPrompt,
  detectGalleryNsfwFromText,
  downloadExternalImageToGalleryR2,
  fetchXTweetPreview,
  findGalleryItemByImageSha256,
  inferAspectRatioFromDims,
  isExtremeSlicedStripImage,
  normalizeGalleryCategory,
  parseXTweetUrl,
  resolveAndCacheAuthorAvatar,
  storeGalleryImageToR2,
  type StoredGalleryReferenceImage,
  type XSyncSourceRow,
} from './galleryService'
import { logError } from './logger'
import { deriveThumbR2Key } from './thumbnail'
import type { Env } from './types'
import { devProxyAwareFetch, safeExternalFetch } from './upstreamFetch'
import {
  readResponseBodyWithLimit,
  readResponseTextWithLimit,
  validateExternalImageUrl,
} from './validation'

const MAX_VISION_IMAGE_COUNT = 12
const MAX_VISION_IMAGE_BYTES = 10 * 1024 * 1024

/** 将本站启用的生图厂商映射为常见外部模型别称，供多模态 AI 在多模型对比帖中自动筛选本站支持的全部模型 */
const PROVIDER_MODEL_ALIASES: Record<string, string> = {
  gpt: 'GPT / ChatGPT / GPT Image / GPT-4o / GPT2.6',
  grok: 'Grok / Grok-Image / Grok Imagine / Aurora',
  gemini: 'Gemini / Imagen / Nano Banana / Banana',
  seedream: 'Seedream / 即梦 / Doubao / Jimeng',
  muse: 'Muse / Muse-Image',
  open: 'Open / FLUX / Qwen-Image / LongCat / Z-Image / Kolors',
}

const AI_PARSER_SYSTEM_PROMPT = `You are a precision multimodal curator for an AI image generation prompt gallery.
You receive a raw external post consisting of:
- Main post text
- Optional extracted verbatim prompt blocks ([BLOCK_0], [BLOCK_1], ...) from code blocks or collapsible sections in the post
- Optional author self-replies (often where the actual prompt is placed, e.g. "Prompt ↓" or "see reply")
- Optional quoted post text (someone else's post — DO NOT copy quoted text as the prompt unless the author explicitly states they used the quoted prompt)
- Numbered images [IMG_0], [IMG_1], ...
- List of AI image models enabled on this website ("ENABLED MODELS ON THIS SITE")
- Optional creator habit hints (typical patterns for this creator as a soft default — NEVER blindly override clear visual/text evidence when a specific post deviates, e.g. an edit/reference-redraw post from a normally T2I creator)

Your task is to analyze BOTH the text AND the actual visual content of every image, and output a single strict JSON object (no markdown fences, no commentary outside JSON):
{
  "isValidArtPost": true,
  "skipReason": "",
  "sharedPrompt": "当原帖仅提供一份原始提示词（且未明确为不同图片指定各自独立提示词）时必填：若提供了 [BLOCK_0] 等原始代码块且该块就是提示词，直接填 @block:0（多块合并填 @block:0+@block:1）；否则一字不改原样照抄原始提示词；下方所有成品图的 works 均必须设 promptSource 为 original、promptOriginal 填 @shared",
  "works": [
    {
      "creationKind": "t2i" | "i2i_redraw",
      "assetTarget": "gallery" | "pose" | "costume",
      "materialCategory": "仅当 assetTarget 为 pose 或 costume 时填写，必须严格从允许列表中选一个，严禁自造分类（姿势：${POSE_MATERIAL_CATEGORIES.join('/')}；服装：${COSTUME_MATERIAL_CATEGORIES.join('/')}）；gallery 时留空",
      "materialStyle": "仅当 assetTarget 为 costume 时填写画面媒介风格：'realistic'（实拍/摄影/平铺/3D写实假人台，即使服装是cosplay/女仆/洛丽塔也属于 realistic）或 'anime'（纯2D动漫插画/立绘/漫画/赛璐璐）；其他留空",
      "poseSystem": "仅当 assetTarget 为 pose 时填写既有姿势体系（四选一：${POSE_MATERIAL_SYSTEMS.join('/')}）；其他留空",
      "gridLayout": "仅当该图是无单图可替代的多套服装/多动作拼接宫格图时填写 '3x3' | '4x4' | '2x2' | '2x3' | '3x2'；单件服装/单动作图留空",
      "resultImageIndex": 0,
      "referenceImageIndices": [],
      "title": "简短有质感的中文作品标题（6~24字）",
      "promptSource": "original" | "ai_inferred",
      "promptOriginal": "若已填写 sharedPrompt 则填 @shared（且 promptSource 必须为 original）；若原帖明确为本图提供了独立提示词，则优先填 @block:<N> 或一字不改原样照抄该原始提示词（严禁改写、润色、翻译、删减或调整格式/参数，且 promptSource 为 original）；仅当整帖完全没有提供原始提示词（或明确说明本图无提示词）时，只需输出 20~45 字简短简体中文画面检索关键词（用空格或顿号分隔主体、穿搭材质、姿态、场景、光线方向与色温、媒介风格，只写图里真实可见的具体名词，禁用「唯美/高级感/大片感/极具张力/氛围感拉满」等空泛赞美词，仅作站内文本搜索索引，不必写成完整生图提示词），并把 promptSource 设为 ai_inferred",
      "modelName": "若可从正文、自回评论、图片标注或博主习惯中推断出该作品所用生图模型，填最具体的模型名（如 GPT Image / Grok Imagine / Nano Banana / Seedream / Muse / Midjourney）；无法判断填空字符串",
      "category": "必须从允许分类中选一个",
      "isNsfw": false
    }
  ]
}

General classification rules (apply automatically to any creator or source):
1. Artwork quality gate, text-only prompts & promptless artwork reverse-engineering (IMPORTANT):
   - Text-only prompt posts (Total images provided: 0): If the post has NO images but DOES contain a genuine, reusable AI image generation prompt (detailed visual scene/portrait/style prompt), KEEP it! Set "isValidArtPost": true, "assetTarget": "gallery", "resultImageIndex": null, "referenceImageIndices": [], "creationKind": "t2i", "promptSource": "original", and put the verbatim original prompt (or "@block:0") in "promptOriginal". Set "isValidArtPost": false only if a text-only post is plain chatter/news/opinions with no reusable image generation prompt.
   - Set "isValidArtPost": false when the images are NOT high-value visual artworks or pose/costume reference cards, including:
     * software/UI screenshots, error popups, parameter panels, chat screenshots, plain text announcements, or empty/broken images;
     * infographics, educational/encyclopedia charts, timelines, algorithm/monetization/ops guides (e.g. X/Blue-check tips, traffic/engagement charts), or text-heavy knowledge posters;
     * follower-milestone thank-you/celebration posters (e.g. "4000+ followers", brand-logo banners) or standalone anniversary number graphics;
     * political/geopolitical/social satire comics, low-effort memes/stickers, or cute anthropomorphic cartoon-animal office/holiday gag illustrations (e.g. capybara/donkey/frog/hamster office-worker memes);
     * INCOMPLETE SLICED / SPLIT STRIP IMAGES (切图长条 / 多图拼接分片 / 点开看全图切条): when a creator cuts one artwork into multiple ultra-narrow vertical strips or ultra-thin horizontal strips (showing only a fragmented sliver of hair, eyes, body, or background edge per image). SKIP every sliced strip image! However, if the SAME bundle (e.g. from the author's self-replies under the original post) ALSO contains the complete uncropped artwork image(s), SKIP ONLY the sliced strips and KEEP the complete image(s) in "works". If ALL provided images in the post are incomplete sliced strips with no complete image, set "isValidArtPost": false and "skipReason": "配图均为不完整切图长条".
   - SINGLE-PROMPT MULTI-IMAGE RULE (CRITICAL): When a post provides ONE original prompt and MULTIPLE finished artwork images (and does NOT explicitly assign different prompts to different images), EVERY finished artwork image in "works" MUST share that SAME original prompt via "sharedPrompt" + "promptOriginal": "@shared" and "promptSource": "original". NEVER assign the original prompt only to 1-2 images and set "promptSource": "ai_inferred" for the remaining images — even if those images vary in pose, framing, seed, lighting, outfit, or model!
   - Use "promptSource": "ai_inferred" ONLY when the post has NO written prompt at all (e.g. image-only showcase or pure chatter without a prompt), OR when the post explicitly states a specific image has no prompt. In that case, put ONLY concise Chinese search keywords (20~45 characters covering subject, outfit, pose, scene, lighting, style) into "promptOriginal" for internal search indexing — do NOT write a long reverse-engineered prompt.
   - Do NOT reject valid art/fashion/cosplay/portrait works for stylistic or maturity preferences. Instead, ALWAYS label "isNsfw": true when the image or prompt clearly depicts adult/suggestive content (lingerie/underwear, bikini/swimsuit, bunny-girl, boudoir/bedroom teasing, explicit nudity, suggestive sexual poses or intimate couple poses), and false for normal SFW fashion/portraits/scenes/anime.
   - Routing pose & costume material libraries (CRITICAL — evaluate BOTH visual content AND post theme, for single images as well as multi-panel grids!):
     * Set "assetTarget": "costume" whenever the image or post is primarily a reusable OUTFIT / CLOTHING / WARDROBE REFERENCE (NOT only multi-panel grids — single full-frame outfit photos count too!):
       1) Visual signals: faceless / blank-face / headless / transparent / plastic mannequins or dress forms wearing outfits (无脸模特 / 假人模特 / 透明人台 / 服装展示架 / 试衣间人台), flatlay / isolated / hanging garment photos, clothing breakdown sheets, character outfit turnarounds, or multi-outfit grids (九宫格穿搭 / N款服装). NEVER hallucinate "精致面部细节" on a faceless mannequin!
       2) Post-theme / intent signals: posts explicitly themed around picking, trying on, or showcasing outfits/wardrobes for AI characters (e.g. 試着室 / 试衣间换装 / コーデN選 / 服を選んで / 試着してみて / 穿搭合集 / 服装精选 / 服装参考 / 服装卡 / 穿搭卡 / 服设 / 换装素材 / Outfit Collection / Costume Sheet / Wardrobe). If a post is an outfit/fitting-room catalog pack of multiple images, route EVERY outfit image in "works" to "costume". If a post pairs a mannequin/flatlay garment card with a real-faced try-on demo, route the garment card to "costume" and keep the try-on result in "gallery" (or "i2i_redraw").
       3) MULTI-OUTFIT COLLAGE / 9-GRID DEDUP RULE (CRITICAL):
          - If a post contains BOTH a multi-outfit summary grid/collage (e.g. 3x3 九宫格 / 2x2 四宫格总览图) AND individual single-outfit images showing those outfits, SKIP the summary grid/collage completely and ONLY output the individual single-outfit images!
          - If a post contains BOTH a clean mannequin/flatlay 9-grid AND a real-person try-on 9-grid of the same outfits, SKIP the duplicate real-person try-on grid!
          - Only when a post has ONLY a multi-outfit grid (with NO individual single-outfit images), keep the grid and set "gridLayout": "3x3" (or "2x2" / "2x3" / "3x2").
          - Strictly choose "materialCategory" from the allowed orthogonal list (${COSTUME_MATERIAL_CATEGORIES.join('/')}) based on GARMENT TYPE ONLY — NEVER invent new names or use style labels like "二次元服装", "泳装私房", "日常穿搭", "礼服裙装", "制服职业". Put visual medium in "materialStyle" ("realistic" for real photos & 3D mannequins, "anime" ONLY for 2D anime/illustration/cel-shaded art).
     * Set "assetTarget": "pose" whenever the image or post is primarily a reusable BODY POSE / ACTION REFERENCE (both single-pose and multi-pose sheets!):
       1) Visual signals: plain white/grey/monochrome/wooden 3D faceless mannequins, artist dolls, stick-figures, skeletons, depth/normal maps, or lineart/sketch pose figures demonstrating a body pose (白色人体模特 / 白色人偶 / 木偶 / 线稿姿势 / 3D人偶), OR multi-pose numbered compilation grids (16宫格姿势图 / 九宫格动作参考 / 动作姿势参考线稿 / 多角度动作模板).
       2) Post-theme / intent signals: posts explicitly sharing reusable body poses/angles for AI generation (e.g. 姿势参考 / 姿势卡 / 姿势合集 / 不会摆姿势 / 动作模板 / ポーズ集 / ポーズ参考 / Pose Ref / Pose Sheet).
       3) ORTHOGONAL POSE TAXONOMY & MULTI-POSE GRID DEDUP RULE (CRITICAL):
          - Strictly pick "poseSystem" from the 4 existing systems (${POSE_MATERIAL_SYSTEMS.join('/')}) and "materialCategory" from the existing orthogonal list (${POSE_MATERIAL_CATEGORIES.join('/')}) — NEVER invent names like "跪蹲", "躺卧", "动态", "半身特写", "双人互动", "姿势参考", and NEVER append extra action words (e.g. "站姿 双手指脸") to "materialCategory"! (Note: supine/lying poses go into "趴卧"; upper-body/finger-cheek poses go into poseSystem="上半身单人" + materialCategory="可爱系" or "性感・大胆系".)
          - If a post contains BOTH a multi-pose summary collage/grid (e.g. 9-grid / 16-grid pose sheet) AND individual single-pose images of those poses, SKIP the summary collage completely and ONLY output the individual single-pose images!
          - Only when a post has ONLY a multi-pose grid (with NO individual single-pose images), keep it and set "gridLayout": "3x3" | "4x4" | "2x2" | "2x3" | "3x2".
     * Keep "assetTarget": "gallery" for normal finished portraits, selfies, cosplay photos, illustrations, or story scenes with a real/anime human face (even if the person wears stylish clothes, strikes a nice pose, or takes a selfie/story shot inside a fitting room such as "试衣间对镜自拍" or "试衣间剧情抓拍").
2. AUTO-DETECT multi-model comparison posts (e.g. text lists "Image 1: Model A / Image 2: Model B ..."):
   - These are ALWAYS "t2i" with "referenceImageIndices": [] — NEVER treat other model outputs as reference images!
   - Check "ENABLED MODELS ON THIS SITE": output ONE separate entry in "works" for EVERY image whose model matches one of the enabled models on this site (skipping unsupported models), and record that image's model name in "modelName". If none explicitly match, keep all valid finished artwork images.
3. Distinguishing "t2i" vs "i2i_redraw" & multi-image collection (LOOK AT THE IMAGES AND LABELS!):
   - Choose "i2i_redraw" ONLY when at least one image is clearly a SOURCE REFERENCE image (original real photo, raw portrait, sketch/lineart, or explicitly labeled 原图/参考图/Before/垫图/Face Ref/Outfit Ref/Figure 1 reference) paired with the stylized/edited REDRAW result, OR when the prompt explicitly instructs editing/overlaying an uploaded photo (e.g. "在图片上方加上...", "keep the person in the photo and change..."). Never classify a standalone text-to-image scene/portrait prompt with no reference image as "i2i_redraw".
   - Choose "t2i" when multiple images are variations/outputs of the SAME prompt (e.g. n=4 / n=6 / n=9 batches, multiple poses/looks in one post, or multi-image showcases). By DEFAULT, collect ALL distinct high-quality finished artwork images (at most ONE entry in "works" per distinct resultImageIndex, up to 12 images; NEVER emit multiple works pointing to the same resultImageIndex even if one image is a multi-panel grid/collage; give each image an accurate specific title matching what is in THAT image, and set referenceImageIndices: []). Skip only obvious duplicates, broken images, or non-artwork screenshots.
   - NEVER put resultImageIndex inside referenceImageIndices.
4. VERBATIM ORIGINAL PROMPT PRESERVATION (CRITICAL — DO NOT MODIFY ORIGINAL PROMPTS):
   - If the post provides an original prompt, you MUST preserve it 100% VERBATIM (word-for-word, character-for-character) WITHOUT any rewriting, polishing, translating, paraphrasing, typo-fixing, reformatting (keep original JSON/Markdown/line breaks/punctuation), or deleting any parameters/flags/clauses inside the prompt (keep --ar, --v, n=4, Negative Prompt, style tags, etc. intact).
   - If EXTRACTED VERBATIM PROMPT BLOCKS ([BLOCK_0], [BLOCK_1], ...) are provided and a block IS the original prompt, ALWAYS output "@block:0" (or "@block:0+@block:1" if one prompt spans multiple blocks) instead of retyping it.
   - If the main post explicitly directs readers to the quoted original post for the prompt (e.g. "click the original post button"), extract the exact prompt verbatim from QUOTED POST; otherwise prefer EXTRACTED VERBATIM PROMPT BLOCKS, AUTHOR SELF-REPLIES, or MAIN POST TEXT and never duplicate the same prompt twice.
   - Only exclude clearly separate outside-the-prompt forum/tweet chatter lines before or after the prompt body (such as standalone intro/outro lines like "分享一个提示词：", "Prompt ↓", "效果如图，欢迎返图", or standalone trailing #hashtags / @mentions). Never alter anything inside the prompt itself.
5. Allowed categories (choose EXACT string using this strict top-down priority, no other values): ${GALLERY_CATEGORIES.join(' / ')}:
   - "动漫次元": Non-photorealistic anime, game character art, manga, cel-shaded, illustration, comic, or painterly styles.
   - "创意艺术": Surreal/concept visual art, graphic posters, typography/papercraft/porcelain/embossing/miniature/tilt-shift/tiny-planet, pixel/retro game art, experimental design, OR pure scenery/architecture/animals/food/still-life with NO human subject.
   - "古风国潮": Hanfu, Tang/Song/Ming/Qing historical attire, wuxia/xianxia, qipao/neo-Chinese, traditional Eastern classical aesthetic.
   - "制服角色": Photorealistic person wearing distinct uniform, cosplay, or themed role attire (OL/office uniform, nurse, flight attendant, school/sailor/JK uniform, maid, bunny girl, real-life cosplay, fantasy creature/character like fox spirit/demon, swimsuit/bikini).
   - "日常抓拍": Photorealistic candid everyday life, smartphone/iPhone selfie, bedroom/home casual, street candid, cafe/park casual moment, documentary travel snapshot.
   - "时尚写真": All other photorealistic human portraits (commercial editorial fashion, magazine shoot, couture/gown styling, luxury indoor portrait, studio/cinematic portrait).
6. Output valid JSON only.`

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

export function resolvePromptBlockReferences(raw: string, promptBlocks: string[]): string | null {
  const trimmed = raw.trim()
  if (!trimmed || promptBlocks.length === 0) return null
  const tokenRe =
    /^(?:@?block[:_](\d+)|\[BLOCK_(\d+)\])(?:\s*(?:\+|,|&|\n+)\s*(?:@?block[:_](\d+)|\[BLOCK_(\d+)\]))*$/i
  if (!tokenRe.test(trimmed)) return null
  const resolved: string[] = []
  const seen = new Set<number>()
  for (const m of trimmed.matchAll(/(?:@?block[:_](\d+)|\[BLOCK_(\d+)\])/gi)) {
    const idx = Number(m[1] ?? m[2])
    if (!Number.isInteger(idx) || idx < 0 || idx >= promptBlocks.length || seen.has(idx)) continue
    seen.add(idx)
    const block = normalizeLineEndings(promptBlocks[idx] || '')
    if (block) resolved.push(block)
  }
  return resolved.length > 0 ? resolved.join('\n\n') : null
}

function buildNormalizedCharMap(text: string): { norm: string; origIdx: number[] } {
  let norm = ''
  const origIdx: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (/[\p{L}\p{N}]/u.test(ch)) {
      norm += ch.toLowerCase()
      origIdx.push(i)
    }
  }
  return { norm, origIdx }
}

function ngramOverlap(a: string, b: string): number {
  const n = a.length >= 6 && b.length >= 6 ? 3 : 2
  if (a.length < n || b.length < n) return a === b ? 1 : 0
  const setA = new Set<string>()
  for (let i = 0; i <= a.length - n; i++) setA.add(a.slice(i, i + n))
  let hits = 0
  let totalB = 0
  const seenB = new Set<string>()
  for (let i = 0; i <= b.length - n; i++) {
    const g = b.slice(i, i + n)
    if (seenB.has(g)) continue
    seenB.add(g)
    totalB += 1
    if (setA.has(g)) hits += 1
  }
  return hits / Math.max(1, Math.min(setA.size, totalB))
}

function expandVerbatimBoundaries(source: string, start: number, end: number): string {
  let s = start
  let e = end
  while (s > 0 && /[{[(<"'`“‘「【]/.test(source[s - 1])) {
    s -= 1
  }
  const jsonLead = source.slice(0, s).match(/(?:^|\n)([ \t]*\{[ \t]*\n?[ \t]*)$/)
  if (jsonLead) {
    s -= jsonLead[1].length
  }
  while (e < source.length && /[}\])>"'`”’」】.。!！?？]/.test(source[e])) {
    e += 1
  }
  const sliceSoFar = source.slice(s, e)
  if (sliceSoFar.trimStart().startsWith('{') && !sliceSoFar.trimEnd().endsWith('}')) {
    const jsonTrail = source.slice(e).match(/^([ \t]*\n?[ \t]*\})/)
    if (jsonTrail) {
      e += jsonTrail[1].length
    }
  }
  return source.slice(s, e).trim()
}

/**
 * 将模型提取的原始提示词对齐回原帖未改动原文，避免大模型暗中润色、改格式或漏字。
 */
export function alignPromptToOriginalSource(
  rawCandidate: string,
  sources: string[],
  promptBlocks: string[] = []
): { text: string; matchedVerbatim: boolean } {
  const candidate = normalizeLineEndings(rawCandidate)
  if (candidate.length < 10) return { text: candidate, matchedVerbatim: false }
  const candMap = buildNormalizedCharMap(candidate)
  if (candMap.norm.length < 8) return { text: candidate, matchedVerbatim: false }

  // 1. 优先匹配原帖代码块/折叠块（边界最清晰，避免模型改写 JSON 或删参数）
  for (const block of promptBlocks) {
    const cleanBlock = normalizeLineEndings(block)
    if (!cleanBlock) continue
    if (cleanBlock === candidate) return { text: cleanBlock, matchedVerbatim: true }
    const blockMap = buildNormalizedCharMap(cleanBlock)
    if (blockMap.norm.length === 0) continue
    const lenRatio = candMap.norm.length / blockMap.norm.length
    if (lenRatio >= 0.65 && lenRatio <= 1.35) {
      if (
        blockMap.norm === candMap.norm ||
        blockMap.norm.includes(candMap.norm) ||
        ngramOverlap(blockMap.norm, candMap.norm) >= 0.72
      ) {
        return { text: cleanBlock, matchedVerbatim: true }
      }
    }
  }

  const cleanSources = sources.map(normalizeLineEndings).filter((s) => s.length >= 12)

  // 2. 原文精确子串命中
  for (const src of cleanSources) {
    if (src.includes(candidate)) {
      return { text: candidate, matchedVerbatim: true }
    }
  }

  // 3. 仅标点/引号/换行/空白/大小写被模型改动时，直接按字符索引映射回原文切片
  for (const src of cleanSources) {
    const srcMap = buildNormalizedCharMap(src)
    const pos = srcMap.norm.indexOf(candMap.norm)
    if (pos !== -1) {
      const origStart = srcMap.origIdx[pos]
      const origEnd = srcMap.origIdx[pos + candMap.norm.length - 1] + 1
      return { text: expandVerbatimBoundaries(src, origStart, origEnd), matchedVerbatim: true }
    }
  }

  // 4. 模型对长提示词中段做了轻微增删改写时，用首尾锚点 + n-gram 校验安全回贴原文片段
  if (candMap.norm.length >= 36) {
    for (const src of cleanSources) {
      const srcMap = buildNormalizedCharMap(src)
      if (srcMap.norm.length < 36) continue

      let startPos = -1
      let startOff = 0
      outerStart: for (const anchorLen of [24, 16]) {
        for (const off of [0, 6, 14]) {
          if (off + anchorLen > candMap.norm.length) continue
          const found = srcMap.norm.indexOf(candMap.norm.slice(off, off + anchorLen))
          if (found !== -1) {
            startPos = Math.max(0, found - off)
            startOff = off
            break outerStart
          }
        }
      }
      if (startPos === -1) continue

      let endPos = -1
      let endOff = 0
      outerEnd: for (const anchorLen of [24, 16]) {
        for (const off of [0, 6, 14]) {
          const sliceStart = candMap.norm.length - off - anchorLen
          if (sliceStart < 0) continue
          const found = srcMap.norm.lastIndexOf(candMap.norm.slice(sliceStart, sliceStart + anchorLen))
          if (found !== -1 && found + anchorLen > startPos) {
            endPos = Math.min(srcMap.norm.length, found + anchorLen + off)
            endOff = off
            break outerEnd
          }
        }
      }
      if (endPos <= startPos) continue

      const spanNorm = srcMap.norm.slice(startPos, endPos)
      const ratio = spanNorm.length / candMap.norm.length
      if (ratio < 0.72 || ratio > 1.35) continue
      if (ngramOverlap(spanNorm, candMap.norm) < 0.65) continue

      let origStart = srcMap.origIdx[startPos]
      let origEnd = srcMap.origIdx[endPos - 1] + 1
      if (startOff > 0) {
        while (origStart > 0 && /[\p{L}\p{N}_-]/u.test(src[origStart - 1])) origStart -= 1
      }
      if (endOff > 0) {
        while (origEnd < src.length && /[\p{L}\p{N}_-]/u.test(src[origEnd])) origEnd += 1
      }
      return { text: expandVerbatimBoundaries(src, origStart, origEnd), matchedVerbatim: true }
    }
  }

  return { text: candidate, matchedVerbatim: false }
}

/**
 * 同帖仅有一份原始提示词时，强制将该原始提示词统一赋予同帖全部成品图，杜绝个别图误走大模型反推。
 */
export function enforceSingleOriginalPromptForPost<
  T extends { promptOriginal: string; promptSource?: 'original' | 'ai_inferred' | 'none' },
>(works: T[], sharedPrompt: string): T[] {
  const originalPrompts = new Set<string>()
  const cleanShared = sharedPrompt.trim()
  if (cleanShared) originalPrompts.add(cleanShared)
  for (const w of works) {
    const p = w.promptOriginal.trim()
    if (w.promptSource === 'original' && p) {
      originalPrompts.add(p)
    }
  }
  if (originalPrompts.size === 1) {
    const [singleOriginal] = originalPrompts
    for (const w of works) {
      if (w.promptSource !== 'original' || !w.promptOriginal.trim()) {
        w.promptOriginal = singleOriginal
        w.promptSource = 'original'
      }
    }
  }
  return works.filter((w) => Boolean(w.promptOriginal.trim()))
}

function toVisionPreviewImageUrl(validUrl: URL): string {
  if (validUrl.hostname.toLowerCase() === 'pbs.twimg.com' && validUrl.pathname.startsWith('/media/')) {
    const preview = new URL(validUrl.toString())
    preview.searchParams.set('name', 'small')
    return preview.toString()
  }
  return validUrl.toString()
}

async function loadImageForVision(
  img: RawPostImageInput,
  env: Env
): Promise<{
  mime: string
  base64: string
  width: number | null
  height: number | null
  isScaledPreview: boolean
} | null> {
  if (img.base64 && img.base64.trim()) {
    const clean = img.base64.replace(/^data:[^;]+;base64,/, '').trim()
    try {
      const bytes = base64ToBytes(clean)
      const detected = detectImageFormat(bytes)
      if (!detected || bytes.byteLength === 0 || bytes.byteLength > MAX_VISION_IMAGE_BYTES) {
        return null
      }
      const dims = detectImageDimensions(bytes)
      return {
        mime: detected.mime,
        base64: clean,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        isScaledPreview: false,
      }
    } catch {
      return null
    }
  }
  if (img.url && img.url.trim()) {
    const valid = validateExternalImageUrl(img.url.trim())
    if (!valid) return null
    const previewUrl = toVisionPreviewImageUrl(valid)
    const candidateUrls = previewUrl !== valid.toString() ? [previewUrl, valid.toString()] : [valid.toString()]
    for (const candidateUrl of candidateUrls) {
      try {
        const res = await safeExternalFetch(
          candidateUrl,
          {
            method: 'GET',
            headers: {
              Accept: 'image/*,*/*;q=0.8',
              'User-Agent': 'ai-pose-gallery-zh/2.0',
            },
            signal: AbortSignal.timeout(12_000),
          },
          env,
          12_000
        )
        if (!res.ok) continue
        const bytes = await readResponseBodyWithLimit(res, MAX_VISION_IMAGE_BYTES)
        const detected = detectImageFormat(bytes)
        if (!detected || bytes.byteLength === 0) continue
        const dims = detectImageDimensions(bytes)
        return {
          mime: detected.mime,
          base64: bytesToBase64(bytes),
          width: dims?.width ?? null,
          height: dims?.height ?? null,
          isScaledPreview: candidateUrl === previewUrl && previewUrl !== valid.toString(),
        }
      } catch {
        // 降级尝试原图链接
      }
    }
  }
  return null
}

function extractJsonObjectFromModelText(raw: string, modelName?: string): Record<string, unknown> {
  const trimmed = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced
    ? fenced[1].trim()
    : trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    const snippet = trimmed.replace(/\s+/g, ' ').slice(0, 120)
    throw new Error(
      `多模态解析模型${modelName ? `（${modelName}）` : ''}未返回合法的 JSON 结构${snippet ? `：${snippet}` : ''}`
    )
  }
  const slice = candidate.slice(firstBrace, lastBrace + 1)
  let parsed: unknown
  try {
    parsed = JSON.parse(slice)
  } catch {
    parsed = JSON.parse(slice.replace(/,\s*([}\]])/g, '$1'))
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('多模态解析返回格式异常')
  }
  return parsed as Record<string, unknown>
}

export async function lookupCreatorParserRule(
  db: D1Database,
  platform: 'x' | 'linux_do' | 'static_site',
  authorHandle?: string
): Promise<{ parserRule: string; autoPublish: boolean; defaultNsfw: boolean }> {
  const cleanHandle = (authorHandle || '').replace(/^@+/, '').trim()
  if (!cleanHandle) return { parserRule: '', autoPublish: true, defaultNsfw: false }
  const row = await db
    .prepare(
      `SELECT * FROM x_sync_sources
       WHERE LOWER(handle) = LOWER(?)
         AND platform = ?
         AND enabled = 1
       LIMIT 1`
    )
    .bind(cleanHandle, platform)
    .first<XSyncSourceRow>()
  if (!row) return { parserRule: '', autoPublish: true, defaultNsfw: false }
  return {
    parserRule: (row.parser_rule || '').trim(),
    autoPublish: row.auto_publish === 1,
    defaultNsfw: row.default_nsfw === 1,
  }
}

function resolveProfileNameFromModelHint(rawHint: string): string | null {
  const clean = rawHint.trim().slice(0, 60)
  if (!clean) return null
  return resolveGalleryModelBadge(clean)?.familyName || clean
}

/**
 * 使用后台已配置的「图转文视觉模型（visionFallback）」对原始帖子进行通用多模态结构化解析。
 */
export async function parseRawPostWithVisionAi(
  bundle: RawPostBundle,
  env: Env
): Promise<AiParsePostResult> {
  const [platformCfg, enabledProvidersRes] = await Promise.all([
    getPlatformConfig(env.DB),
    env.DB.prepare(`SELECT provider_id FROM provider_configs WHERE enabled = 1 ORDER BY sort_order ASC`)
      .all<{ provider_id: string }>(),
  ])
  const visionCfg = mergeVisionFallbackConfig(platformCfg.visionFallback)
  const targets = await resolveVisionFallbackTargets(env, visionCfg, {
    allowCrossSupplierFallback: false,
  })
  if (targets.length === 0) {
    throw new Error('尚未在管理后台「图转文视觉模型」中配置可用的多模态模型，无法执行 AI 智能拆解')
  }

  const enabledModelLines = (enabledProvidersRes.results || [])
    .map((r) => PROVIDER_MODEL_ALIASES[r.provider_id] || r.provider_id)
    .filter(Boolean)

  const creatorLookup = await lookupCreatorParserRule(env.DB, bundle.platform, bundle.authorHandle)
  const creatorMeta =
    bundle.parserRule && bundle.parserRule.trim()
      ? { ...creatorLookup, parserRule: bundle.parserRule.trim() }
      : creatorLookup

  const cappedImages = (bundle.images || []).slice(0, MAX_VISION_IMAGE_COUNT)
  const blockedStripIndices = new Set<number>()
  const loadedEntries = await Promise.all(
    cappedImages.map(async (img, idx) => {
      if (isExtremeSlicedStripImage(img.width, img.height)) {
        blockedStripIndices.add(idx)
        return null
      }
      const loaded = await loadImageForVision(img, env)
      if (!loaded) return null
      const resolvedWidth = img.width || (!loaded.isScaledPreview ? loaded.width ?? undefined : undefined)
      const resolvedHeight = img.height || (!loaded.isScaledPreview ? loaded.height ?? undefined : undefined)
      // 缩略图仅做缩放不变的极端长宽比校验，避免将完整 1:4 长图因缩略图变窄误判为切图
      const isStripFromLoaded =
        resolvedWidth && resolvedHeight
          ? isExtremeSlicedStripImage(resolvedWidth, resolvedHeight)
          : Boolean(
              loaded.width &&
                loaded.height &&
                Math.max(loaded.width, loaded.height) / Math.min(loaded.width, loaded.height) > 6.2
            )
      if (isStripFromLoaded) {
        blockedStripIndices.add(idx)
        return null
      }
      return {
        index: idx,
        mime: loaded.mime,
        base64: loaded.base64,
        alt: (img.alt || '').trim(),
        width: resolvedWidth ?? loaded.width ?? undefined,
        height: resolvedHeight ?? loaded.height ?? undefined,
      }
    })
  )

  // 若原帖带图但所有配图均被判定为不完整超长切图分片，直接跳过且不消耗视觉模型额度
  if (cappedImages.length > 0 && blockedStripIndices.size >= cappedImages.length) {
    return {
      isValidArtPost: false,
      skipReason: '配图均为不完整超长切图分片，已跳过',
      works: [],
    }
  }

  const visionImages = loadedEntries
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .map((entry) => ({
      mime: entry.mime,
      base64: entry.base64,
      label: `[IMG_${entry.index}]${entry.width && entry.height ? ` (${entry.width}x${entry.height})` : ''}${entry.alt ? ` ALT: ${entry.alt.slice(0, 260)}` : ''}`,
    }))

  const promptSections: string[] = [
    `Platform: ${bundle.platform}`,
    `Post URL: ${bundle.postUrl || '(unknown)'}`,
    `Author: ${bundle.authorName || ''} ${bundle.authorHandle ? `(@${bundle.authorHandle})` : ''}`.trim(),
    `Total images provided: ${cappedImages.length} (indices 0..${Math.max(0, cappedImages.length - 1)})`,
    ...(enabledModelLines.length > 0
      ? [`ENABLED MODELS ON THIS SITE (keep matching models in multi-model comparisons):\n- ${enabledModelLines.join('\n- ')}`]
      : []),
  ]
  if (bundle.title?.trim()) {
    promptSections.push(`Topic / Post Title:\n${bundle.title.trim()}`)
  }
  if (creatorMeta.parserRule) {
    promptSections.push(
      `CREATOR HABIT HINTS (soft default for this creator's usual style; if this specific post's images or text clearly show a different paradigm such as i2i redraw/editing, ALWAYS follow the actual post evidence):\n${creatorMeta.parserRule}`
    )
  }
  const promptBlocks = (bundle.promptBlocks || [])
    .map((b) => normalizeLineEndings(b).slice(0, 8000))
    .filter((b) => b.length >= 12)
    .slice(0, 12)
  const originalSourceTexts = [
    bundle.mainText || '',
    ...(bundle.authorReplies || []),
    bundle.quoteText || '',
  ]
    .map((s) => normalizeLineEndings(s).slice(0, 8000))
    .filter((s) => s.length >= 12)

  promptSections.push(`MAIN POST TEXT:\n${(bundle.mainText || '').trim().slice(0, 8000)}`)
  if (promptBlocks.length > 0) {
    const blocksText = promptBlocks
      .map((b, i) => `[BLOCK_${i}]\n${b}\n[/BLOCK_${i}]`)
      .join('\n\n')
    promptSections.push(
      `EXTRACTED VERBATIM PROMPT BLOCKS FROM POST (if any block is the original prompt, reference it via "@block:0", "@block:1", or "@block:0+@block:1" instead of retyping it):\n${blocksText}`
    )
  }
  if (bundle.authorReplies && bundle.authorReplies.length > 0) {
    const repliesText = bundle.authorReplies
      .map((r, i) => `Reply #${i + 1}:\n${r.trim()}`)
      .filter((r) => r.length > 10)
      .join('\n\n')
      .slice(0, 8000)
    if (repliesText) {
      promptSections.push(`AUTHOR SELF-REPLIES (Check here if prompt is in reply):\n${repliesText}`)
    }
  }
  if (bundle.quoteText?.trim()) {
    promptSections.push(
      `QUOTED POST BY ANOTHER USER (Ignore unless author explicitly says they used this prompt):\n${bundle.quoteText.trim().slice(0, 8000)}`
    )
  }

  const aiResp = await runMultiImageVisionPrompt({
    env,
    targets,
    systemInstruction: AI_PARSER_SYSTEM_PROMPT,
    userPrompt: promptSections.join('\n\n---\n\n'),
    images: visionImages,
    timeoutMs: 60_000,
    responseJson: true,
  })

  const rawObj = extractJsonObjectFromModelText(aiResp.text, aiResp.visionModel)
  const isValidArtPost = rawObj.isValidArtPost !== false
  const skipReason = typeof rawObj.skipReason === 'string' ? rawObj.skipReason.trim().slice(0, 200) : ''
  const resolveOriginalPromptText = (rawText: string): string => {
    const trimmed = rawText.trim()
    if (!trimmed) return ''
    const fromBlock = resolvePromptBlockReferences(trimmed, promptBlocks)
    if (fromBlock) return fromBlock.slice(0, 8000)
    const aligned = alignPromptToOriginalSource(trimmed, originalSourceTexts, promptBlocks)
    if (aligned.matchedVerbatim || bundle.platform === 'linux_do') {
      return aligned.text.slice(0, 8000)
    }
    return cleanTweetTextToPrompt(aligned.text).slice(0, 8000)
  }

  const sharedPrompt = resolveOriginalPromptText(
    typeof rawObj.sharedPrompt === 'string' ? rawObj.sharedPrompt : ''
  )

  if (!isValidArtPost) {
    return {
      isValidArtPost: false,
      skipReason: skipReason || 'AI 判定该帖不含可用的生图提示词',
      works: [],
      visionModel: aiResp.visionModel,
    }
  }

  const rawWorks = Array.isArray(rawObj.works) ? rawObj.works : []
  const draftWorks: AiParsedGalleryWork[] = []
  const seenResultIndices = new Set<number>()

  for (const rw of rawWorks.slice(0, MAX_VISION_IMAGE_COUNT)) {
    if (!rw || typeof rw !== 'object') continue
    const rec = rw as Record<string, unknown>

    const isTextOnly = cappedImages.length === 0 || rec.resultImageIndex === null
    let resultImageIndex: number | null = null
    if (!isTextOnly) {
      const rawResultIdx = typeof rec.resultImageIndex === 'number' ? Math.trunc(rec.resultImageIndex) : 0
      resultImageIndex = Math.min(cappedImages.length - 1, Math.max(0, rawResultIdx))
      if (blockedStripIndices.has(resultImageIndex)) continue
      if (seenResultIndices.has(resultImageIndex)) continue
      seenResultIndices.add(resultImageIndex)
    }

    const refIndicesRaw = Array.isArray(rec.referenceImageIndices) ? rec.referenceImageIndices : []
    const referenceImageIndices: number[] = []
    if (resultImageIndex !== null) {
      for (const item of refIndicesRaw) {
        const idx = typeof item === 'number' ? Math.trunc(item) : -1
        if (
          idx >= 0 &&
          idx < cappedImages.length &&
          idx !== resultImageIndex &&
          !referenceImageIndices.includes(idx)
        ) {
          referenceImageIndices.push(idx)
        }
        if (referenceImageIndices.length >= 4) break
      }
    }

    const creationKind: 't2i' | 'i2i_redraw' =
      resultImageIndex !== null && (referenceImageIndices.length > 0 || rec.creationKind === 'i2i_redraw')
        ? 'i2i_redraw'
        : 't2i'

    const rawItemPrompt = typeof rec.promptOriginal === 'string' ? rec.promptOriginal.trim() : ''
    const isSharedRef = Boolean(sharedPrompt) && (!rawItemPrompt || /^@?shared$/i.test(rawItemPrompt))
    const resolvedBlockPrompt = isSharedRef
      ? null
      : resolvePromptBlockReferences(rawItemPrompt, promptBlocks)
    const promptSource: 'original' | 'ai_inferred' =
      resultImageIndex === null || isSharedRef || resolvedBlockPrompt !== null
        ? 'original'
        : rec.promptSource === 'ai_inferred'
          ? 'ai_inferred'
          : 'original'

    const promptOriginal = isSharedRef
      ? sharedPrompt
      : resolvedBlockPrompt !== null
        ? resolvedBlockPrompt.slice(0, 8000)
        : promptSource === 'original'
          ? resolveOriginalPromptText(rawItemPrompt)
          : cleanTweetTextToPrompt(rawItemPrompt).slice(0, 8000)
    const promptZh =
      typeof rec.promptZh === 'string' ? rec.promptZh.trim().slice(0, 8000) : ''
    const finalPrompt = promptOriginal || promptZh

    const title = (
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : bundle.title?.trim() ||
          finalPrompt.split('\n')[0]?.trim() ||
          'AI 灵感作品'
    ).slice(0, 80)

    const resultImgMeta = resultImageIndex !== null ? cappedImages[resultImageIndex] : undefined
    const assetTarget: GalleryAssetTarget =
      resultImageIndex !== null && (rec.assetTarget === 'pose' || rec.assetTarget === 'costume')
        ? rec.assetTarget
        : 'gallery'
    const rawMaterialCategory =
      assetTarget !== 'gallery' && typeof rec.materialCategory === 'string'
        ? rec.materialCategory.trim().slice(0, 24)
        : ''
    const materialCategory =
      assetTarget === 'costume'
        ? normalizeCostumeMaterialCategory(rawMaterialCategory, `${title} ${finalPrompt}`)
        : assetTarget === 'pose'
          ? normalizePoseMaterialCategory(rawMaterialCategory, `${title} ${finalPrompt}`)
          : ''
    const materialStyle: 'realistic' | 'anime' | undefined =
      assetTarget === 'costume' &&
      (rec.materialStyle === 'realistic' || rec.materialStyle === 'anime')
        ? rec.materialStyle
        : undefined
    const poseSystem: PoseMaterialSystem | undefined =
      assetTarget === 'pose'
        ? resolvePoseMaterialSystem(
            normalizePoseMaterialCategory(materialCategory, `${title} ${finalPrompt}`),
            typeof rec.poseSystem === 'string' ? rec.poseSystem : undefined,
            `${title} ${finalPrompt}`
          )
        : undefined
    const gridLayout: '3x3' | '4x4' | '2x2' | '2x3' | '3x2' | undefined =
      (assetTarget === 'costume' || assetTarget === 'pose') &&
      (rec.gridLayout === '3x3' ||
        rec.gridLayout === '4x4' ||
        rec.gridLayout === '2x2' ||
        rec.gridLayout === '2x3' ||
        rec.gridLayout === '3x2')
        ? rec.gridLayout
        : undefined
    const category = normalizeGalleryCategory(typeof rec.category === 'string' ? rec.category : '')
    const rawModelHint = typeof rec.modelName === 'string' ? rec.modelName.trim() : ''
    const profileName = resolveProfileNameFromModelHint(rawModelHint)
    const isNsfw =
      rec.isNsfw === true ||
      bundle.isNsfw === true ||
      creatorMeta.defaultNsfw ||
      (assetTarget === 'costume' &&
        (materialCategory === '内衣・睡衣' ||
          materialCategory === '性感穿搭' ||
          materialCategory === '泳装・度假')) ||
      (assetTarget === 'pose' &&
        (poseSystem === '双人缠绵' ||
          poseSystem === '全身单人・性感系' ||
          materialCategory === '性感・大胆系' ||
          materialCategory === '挤胸・强调事业线系')) ||
      detectGalleryNsfwFromText(`${title} ${finalPrompt}`)
    draftWorks.push({
      creationKind,
      assetTarget,
      materialCategory: materialCategory || undefined,
      materialStyle,
      poseSystem,
      gridLayout,
      resultImageIndex,
      referenceImageIndices,
      title,
      promptOriginal: finalPrompt,
      promptZh: '',
      promptSource,
      category,
      tags: [],
      profileName,
      aspectRatio: inferAspectRatioFromDims(resultImgMeta?.width, resultImgMeta?.height),
      isNsfw,
    })
  }

  const normalizedWorks = enforceSingleOriginalPromptForPost(draftWorks, sharedPrompt)
  const seenTextPrompts = new Set<string>()
  const works: AiParsedGalleryWork[] = []
  for (const w of normalizedWorks) {
    if (w.resultImageIndex === null) {
      const dedupKey = w.promptOriginal.slice(0, 180).toLowerCase()
      if (seenTextPrompts.has(dedupKey)) continue
      seenTextPrompts.add(dedupKey)
    }
    works.push(w)
  }

  return {
    isValidArtPost: works.length > 0,
    skipReason: works.length > 0 ? undefined : skipReason || '未从该帖中提取到有效作品与提示词',
    works,
    visionModel: aiResp.visionModel,
  }
}

/**
 * 管理端单图 AI 重推提示词：
 * - includeOriginalPrompt = false：完全忽略原有提示词，纯看图反推高精度可复现提示词
 * - includeOriginalPrompt = true：结合当前/原始提示词与画面对照核验、去噪补全细节
 */
export async function inferPromptFromGalleryImage(options: {
  imageBase64: string
  imageMime: string
  includeOriginalPrompt: boolean
  originalPrompt?: string
  title?: string
  env: Env
}): Promise<{ prompt: string; visionModel?: string }> {
  const platformCfg = await getPlatformConfig(options.env.DB)
  const visionCfg = mergeVisionFallbackConfig(platformCfg.visionFallback)
  const targets = await resolveVisionFallbackTargets(options.env, visionCfg, {
    allowCrossSupplierFallback: false,
  })
  if (targets.length === 0) {
    throw new Error('尚未在管理后台「图转文视觉模型」中配置可用的多模态模型，无法重推提示词')
  }

  const cleanOriginal = (options.originalPrompt || '').trim().slice(0, 6000)
  const useOriginal = Boolean(options.includeOriginalPrompt && cleanOriginal)

  const systemInstruction = useOriginal
    ? `You are a precision AI image prompt editor and visual curator.
You are given a finished artwork [IMG_0] together with its existing/original prompt.
Cross-check the prompt against the ACTUAL visual content of [IMG_0]:
- Keep the useful creative direction and primary language of the original prompt.
- Remove any chatter, emojis, hashtags, URLs, model tags, batch flags (n=4, --ar, etc.), or watermark instructions.
- Fix any mismatch between the text and what is actually visible in [IMG_0], and enrich missing visual specifics (subject appearance, pose, outfit & fabric, framing/lens, lighting, color tone, texture).
Output ONLY the final clean prompt text itself — no markdown code fences, no labels like "Prompt:", and no commentary.`
    : `You are a precision AI image reverse-prompting specialist.
Analyze [IMG_0] carefully and write ONE clean, directly reproducible, high-precision prompt in Simplified Chinese (120~280 characters) that faithfully reproduces this image.
Cover: subject appearance/expression, pose & camera framing, outfit/materials/accessories, scene/background, lighting & color grading, and photographic or artistic rendering texture.
Output ONLY the prompt text itself — no markdown code fences, no prefixes like "提示词：", and no explanations.`

  const userParts: string[] = []
  if (options.title?.trim()) {
    userParts.push(`Artwork title: ${options.title.trim()}`)
  }
  if (useOriginal) {
    userParts.push(`Original / current prompt:\n${cleanOriginal}`)
    userParts.push('Please refine and align the prompt with [IMG_0]. Output only the final prompt.')
  } else {
    userParts.push('Ignore any previous text and reverse-engineer a reproducible prompt purely from [IMG_0].')
  }

  const aiResp = await runMultiImageVisionPrompt({
    env: options.env,
    targets,
    systemInstruction,
    userPrompt: userParts.join('\n\n'),
    images: [{ mime: options.imageMime, base64: options.imageBase64, label: '[IMG_0]' }],
    timeoutMs: 45_000,
    responseJson: false,
  })

  const cleaned = cleanTweetTextToPrompt(
    aiResp.text
      .replace(/^```(?:\w+)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/^(?:提示词|prompt)\s*[:：]\s*/i, '')
      .trim()
  ).slice(0, 8000)

  if (!cleaned) {
    throw new Error('视觉模型未返回有效的提示词文本')
  }

  return {
    prompt: cleaned,
    visionModel: aiResp.visionModel,
  }
}

// ---------------------------------------------------------------------------
// 通用公开作品站同步解析（支持标准 JSON 数据源 & 含作品数组的静态 HTML 画廊页）
// ---------------------------------------------------------------------------

export interface StaticGalleryWorkEntry {
  externalId: string
  tweetId: string | null
  sourcePlatform: GallerySourcePlatform
  postUrl: string
  authorHandle: string
  authorName: string
  title: string
  imageUrl: string
  referenceImageUrls?: string[]
  hintedCreationKind?: 't2i' | 'i2i_redraw'
  width?: number
  height?: number
  promptText: string
  promptZh: string
  promptSource: 'original' | 'ai_inferred' | 'none'
  profileName?: string | null
  noteApiUrl?: string
  category: GalleryCategory
  tags: string[]
}

export interface StaticSiteParseOptions {
  allowEmptyPrompt?: boolean
  defaultAuthorName?: string
  defaultAuthorHandle?: string
}

function readJsQuotedLiteral(
  src: string,
  startIdx: number
): { value: string; nextIdx: number } | null {
  const quote = src[startIdx]
  if (quote !== '"' && quote !== "'" && quote !== '`') return null
  let i = startIdx + 1
  let out = ''
  while (i < src.length) {
    const ch = src[i]
    if (ch === '\\') {
      const next = src[i + 1]
      if (next === undefined) break
      if (next === 'n') out += '\n'
      else if (next === 'r') out += '\r'
      else if (next === 't') out += '\t'
      else out += next
      i += 2
      continue
    }
    if (ch === quote) {
      return { value: out, nextIdx: i + 1 }
    }
    out += ch
    i += 1
  }
  return null
}

function mapStaticCategory(cat?: string, catName?: string, text?: string): GalleryCategory {
  const combined = `${cat || ''} ${catName || ''} ${text || ''}`.toLowerCase()
  if (/动漫|二次元|国漫|插画|漫画|赛璐璐|anime|manga|cel[- ]?shaded|illustration/.test(combined)) {
    return '动漫次元'
  }
  if (/赛博|机甲|科幻|奇幻|超现实|海报|浮雕|纸艺|瓷盘|像素|微缩|小行星|移轴|建筑|风景|静物|landscape|scenery|architecture|surreal|poster|miniature|pixel/.test(combined)) {
    return '创意艺术'
  }
  if (/古风|国潮|唐风|宋制|汉服|仙侠|武侠|国风|剑器|长安|水墨|丹青|旗袍|新中式|guofeng|hanfu|qipao|tang dynasty/.test(combined)) {
    return '古风国潮'
  }
  if (/制服|职场|\bol\b|护士|空姐|水手服|\bjk\b|校服|女仆|兔女郎|cosplay|泳装|比基尼|狐妖|恶魔|\buniform\b|\bmaid\b|\bbunny\b|\bswimsuit\b|\bbikini\b|\bnurse\b|\bsailor\b/.test(combined)) {
    return '制服角色'
  }
  if (/抓拍|自拍|日常|居家|卧室|手机|生活感|街拍|咖啡馆|随拍|\bdaily\b|\bindoor\b|iphone|candid|selfie|casual|everyday|snapshot/.test(combined)) {
    return '日常抓拍'
  }
  return '时尚写真'
}

function cleanRaycastArgumentPlaceholders(raw: string): string {
  return raw.replace(/\{argument\s+([^}]+)\}/gi, (_full, attrs: string) => {
    const escapedQuotes = attrs.includes('\\"')
    const unescaped = attrs.replace(/\\(["'])/g, '$1')
    const defaultMatch = unescaped.match(/\bdefault\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    const defaultVal = (defaultMatch?.[1] ?? defaultMatch?.[2] ?? '').trim()
    if (defaultVal) {
      return escapedQuotes ? defaultVal.replace(/"/g, '\\"') : defaultVal
    }
    const nameMatch = unescaped.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    const nameVal = (nameMatch?.[1] ?? nameMatch?.[2] ?? '').trim()
    if (!nameVal) return ''
    const fallback = `[${nameVal}]`
    return escapedQuotes ? fallback.replace(/"/g, '\\"') : fallback
  })
}

function looksLikeImageEditPrompt(title: string, prompt: string): boolean {
  const text = `${title}\n${prompt.slice(0, 600)}`
  return /上传的人物|上传的照片|上传的图片|来自照片|基于这张图|把这张图|将照片中|保留原图|保持人物面部|参考照片|参考图中的|uploaded\s+(?:photo|image|person|portrait|picture|selfie)|based\s+on\s+(?:the\s+)?(?:attached|uploaded|provided|reference)\s+(?:photo|image)|from\s+(?:the\s+)?(?:uploaded\s+)?photo|keep\s+the\s+(?:person|face|subject).*(?:same|consistent)|アップロードした(?:人物|写真|画像)/i.test(
    text
  )
}

function stripLeadingPromptHeading(raw: string): string {
  return cleanRaycastArgumentPlaceholders(raw)
    .replace(/^\s*(?:image\s+generation\s+prompt|positive\s+prompt|prompt|提示词)\s*[:：]?\s*\n*/i, '')
    .trim()
}

function resolveStaticImageUrl(rawSrc: string, siteBaseUrl: string): string | null {
  if (/^https?:\/\//i.test(rawSrc)) return rawSrc
  try {
    const parsedBase = new URL(siteBaseUrl)
    if (rawSrc.startsWith('/')) {
      return new URL(rawSrc, parsedBase.origin).toString()
    }
    // JSON/JS 数据源文件通常放在 /data/*.json 或 /works.js，其相对图链相对于站点根目录
    const base = /\.(?:json|js)(?:$|\?)/i.test(parsedBase.pathname)
      ? `${parsedBase.origin}/`
      : siteBaseUrl.endsWith('/')
        ? siteBaseUrl
        : `${siteBaseUrl}/`
    return new URL(rawSrc.replace(/^\/+/, ''), base).toString()
  } catch {
    return null
  }
}

function detectDominantXHandle(items: unknown[]): string | undefined {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const url =
      (typeof rec.post === 'string' && rec.post) ||
      (typeof rec.postUrl === 'string' && rec.postUrl) ||
      (typeof rec.url === 'string' && rec.url) ||
      ''
    const parsed = parseXTweetUrl(url)
    if (parsed?.handle) {
      counts.set(parsed.handle, (counts.get(parsed.handle) || 0) + 1)
    }
  }
  let best: string | undefined
  let bestCount = 0
  for (const [h, c] of counts.entries()) {
    if (c > bestCount) {
      best = h
      bestCount = c
    }
  }
  return best
}

function buildCompactImageSlug(rawSrc: string, tweetId?: string | null): string {
  let base = rawSrc
  try {
    if (/^https?:\/\//i.test(rawSrc)) {
      const seg = new URL(rawSrc).pathname.split('/').filter(Boolean).pop()
      if (seg) base = seg
    }
  } catch {
    // fallback to rawSrc
  }
  if (tweetId && base.startsWith(`${tweetId}_`)) {
    base = base.slice(tweetId.length + 1)
  }
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)
}

function buildStaticWorkEntries(
  rawObj: Record<string, unknown>,
  siteBaseUrl: string,
  siteHostSlug: string,
  options?: StaticSiteParseOptions
): StaticGalleryWorkEntry[] {
  const strFrom = (obj: Record<string, unknown>, ...keys: string[]) => {
    for (const k of keys) {
      const v = obj[k]
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
    return ''
  }
  const numFrom = (obj: Record<string, unknown>, ...keys: string[]) => {
    for (const k of keys) {
      const n = Number(obj[k])
      if (Number.isFinite(n) && n > 0) return Math.trunc(n)
    }
    return undefined
  }

  // 跳过占位槽位项（如 truejpeg 的 slot 占位）与纯视频提示词项（如 huahuanook 的 media: "video"）
  if (rawObj.slot && !rawObj.image && !rawObj.imageUrl && !Array.isArray(rawObj.images)) {
    return []
  }
  const mediaKind = strFrom(rawObj, 'media', 'type', 'mediaType').toLowerCase()
  if (mediaKind === 'video') {
    return []
  }

  const rawPrompt = stripLeadingPromptHeading(strFrom(rawObj, 'prompt', 'promptText', 'positivePrompt'))
  if (!rawPrompt && !options?.allowEmptyPrompt) return []

  const originBase = siteBaseUrl.endsWith('/') ? siteBaseUrl : `${siteBaseUrl}/`
  const registrySourceId = strFrom(rawObj, 'sourceId')
  const registryItemId = strFrom(rawObj, 'id')
  const isPromptRegistryItem = Boolean(registrySourceId)
  const postUrl = strFrom(rawObj, 'post', 'postUrl', 'sourceUrl', 'url', 'link') || originBase
  const parsedTweet = parseXTweetUrl(postUrl)
  const rawAuthorHandle = strFrom(rawObj, 'authorHandle', 'handle', 'author', 'creator').replace(/^@+/, '')
  const fallbackHandle = (options?.defaultAuthorHandle || '').replace(/^@+/, '').trim()
  const authorHandle = (
    parsedTweet?.handle ||
    rawAuthorHandle ||
    fallbackHandle ||
    registrySourceId ||
    siteHostSlug
  ).slice(0, 60)
  const rawAuthorName = strFrom(rawObj, 'authorName', 'displayName', 'creatorName')
  const defaultSourceLabel = options?.defaultAuthorName?.trim() || ''
  const isGenericAuthor = !rawAuthorHandle || /^official$/i.test(rawAuthorHandle)
  const authorName = isPromptRegistryItem
    ? (
        rawAuthorName ||
        (!isGenericAuthor && defaultSourceLabel && !rawAuthorHandle.includes(defaultSourceLabel)
          ? `${rawAuthorHandle} · ${defaultSourceLabel}`
          : !isGenericAuthor
            ? rawAuthorHandle
            : defaultSourceLabel || registrySourceId)
      ).slice(0, 80)
    : (rawAuthorName || defaultSourceLabel || authorHandle).slice(0, 80)
  const sourcePlatform: GallerySourcePlatform = isPromptRegistryItem
    ? 'community'
    : parsedTweet || fallbackHandle
      ? 'x'
      : 'editorial'

  const seriesLabel = Array.isArray(rawObj.series)
    ? rawObj.series.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 2).join(' · ')
    : ''
  const captionHead = strFrom(rawObj, 'caption').split(/\r?\n/)[0]?.trim() || ''
  const title = (
    strFrom(rawObj, 'title', 'name') ||
    [seriesLabel, strFrom(rawObj, 'category')].filter(Boolean).join(' · ') ||
    captionHead ||
    'AI 灵感作品'
  ).slice(0, 80)
  const rawTags = Array.isArray(rawObj.tags)
    ? rawObj.tags
        .map((t) => String(t || '').trim())
        .filter((t) => Boolean(t) && !t.startsWith('@') && !/^official$/i.test(t))
        .map((t) => t.slice(0, 24))
        .slice(0, 6)
    : []
  const extraMeta = [strFrom(rawObj, 'alt'), strFrom(rawObj, 'desc', 'description'), rawTags.join(' ')]
    .filter(Boolean)
    .join(' ')
  const category = mapStaticCategory(
    strFrom(rawObj, 'category', 'cat'),
    strFrom(rawObj, 'catName', 'categoryName'),
    `${title} ${extraMeta} ${rawPrompt.slice(0, 400)}`
  )
  const promptSource: 'original' | 'ai_inferred' | 'none' = rawPrompt ? 'original' : 'none'

  const paramsRec =
    rawObj.params && typeof rawObj.params === 'object' && !Array.isArray(rawObj.params)
      ? (rawObj.params as Record<string, unknown>)
      : null
  const rawModelHint =
    (paramsRec ? strFrom(paramsRec, 'Model', 'model') : '') ||
    strFrom(rawObj, 'imageModel', 'model', 'modelName')
  const profileName = rawModelHint
    ? resolveProfileNameFromModelHint(rawModelHint)
    : inferModelFromRawTweetText(
        strFrom(rawObj, 'text') || (isPromptRegistryItem ? `${registrySourceId} ${defaultSourceLabel}` : '')
      )

  // 1) 支持多图数组结构（如 alexselin.com works.json 的 images: [{ full, thumb, w, h }] 与 yanlvlab posts.json 的 images: string[] + media: [{ w, h }]）
  if (Array.isArray(rawObj.images) && rawObj.images.length > 0) {
    const mediaList = Array.isArray(rawObj.media) ? rawObj.media : []
    const out: StaticGalleryWorkEntry[] = []
    for (let idx = 0; idx < rawObj.images.length; idx += 1) {
      const imgItem = rawObj.images[idx]
      let rawSrc = ''
      let width: number | undefined
      let height: number | undefined
      if (typeof imgItem === 'string') {
        rawSrc = imgItem.trim()
        const mediaItem = mediaList[idx]
        if (mediaItem && typeof mediaItem === 'object' && !Array.isArray(mediaItem)) {
          const mRec = mediaItem as Record<string, unknown>
          width = numFrom(mRec, 'width', 'w')
          height = numFrom(mRec, 'height', 'h')
        }
      } else if (imgItem && typeof imgItem === 'object' && !Array.isArray(imgItem)) {
        const rec = imgItem as Record<string, unknown>
        rawSrc = strFrom(rec, 'full', 'imageUrl', 'url', 'src', 'image', 'thumb')
        width = numFrom(rec, 'width', 'w')
        height = numFrom(rec, 'height', 'h')
      }
      if (!rawSrc) continue
      const imageUrl = resolveStaticImageUrl(rawSrc, siteBaseUrl)
      if (!imageUrl) continue
      const compactSlug = buildCompactImageSlug(rawSrc, parsedTweet?.tweetId) || `img${idx + 1}`
      const externalId = parsedTweet?.tweetId
        ? `x:${parsedTweet.tweetId}:${compactSlug}`
        : `static:${siteHostSlug}:${compactSlug}`
      out.push({
        externalId,
        tweetId: parsedTweet?.tweetId || null,
        sourcePlatform,
        postUrl: parsedTweet?.canonicalUrl || postUrl,
        authorHandle,
        authorName,
        title,
        imageUrl,
        width,
        height,
        promptText: rawPrompt.slice(0, 8000),
        promptZh: '',
        promptSource,
        profileName,
        category,
        tags: [],
      })
    }
    return out
  }

  // 2) 兼容扁平单图条目（如 aiartg.github.io、truejpeg.com、image-prompts）及纯文提示词条目（如 huahuanook 无图提示词）
  const rawSrc = strFrom(rawObj, 'imageUrl', 'image', 'src', 'img', 'coverUrl')
  const registryExternalId =
    isPromptRegistryItem && registryItemId
      ? `prompt-registry:${registryItemId.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 120)}`
      : null
  const rawImageMode = strFrom(rawObj, 'imageMode').toLowerCase()
  const normalizedRefList = Array.isArray(rawObj.referenceImageUrls)
    ? Array.from(
        new Set(
          rawObj.referenceImageUrls
            .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
            .map((u) => resolveStaticImageUrl(u.trim(), siteBaseUrl))
            .filter((u): u is string => Boolean(u))
        )
      )
    : []
  const resolvedRefUrls = (coverUrl?: string) => {
    // image-prompts 多数源把同词多张示例成图放进 referenceImageUrls（首项即 coverUrl），并非图生图输入参考
    if (rawImageMode !== 'edit' && coverUrl && normalizedRefList.includes(coverUrl)) {
      return []
    }
    return normalizedRefList.filter((u) => u !== coverUrl).slice(0, 2)
  }

  const hintedCreationKind: 't2i' | 'i2i_redraw' | undefined =
    rawImageMode === 'edit' || (isPromptRegistryItem && looksLikeImageEditPrompt(title, rawPrompt))
      ? 'i2i_redraw'
      : undefined

  if (!rawSrc) {
    if (!rawPrompt) return []
    const itemIdSlug = (
      registryItemId ||
      strFrom(rawObj, 'slug') ||
      rawPrompt.slice(0, 48).replace(/[^a-zA-Z0-9._-]/g, '_')
    )
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 80)
    const externalId =
      registryExternalId ||
      (parsedTweet?.tweetId
        ? `x:${parsedTweet.tweetId}:txt`
        : `static:${siteHostSlug}:txt:${itemIdSlug}`)
    return [
      {
        externalId,
        tweetId: isPromptRegistryItem ? null : (parsedTweet?.tweetId || null),
        sourcePlatform,
        postUrl: parsedTweet?.canonicalUrl || postUrl,
        authorHandle,
        authorName,
        title,
        imageUrl: '',
        referenceImageUrls: resolvedRefUrls(),
        hintedCreationKind,
        promptText: rawPrompt.slice(0, 8000),
        promptZh: '',
        promptSource: 'original',
        profileName,
        category,
        tags: rawTags,
      },
    ]
  }
  const imageUrl = resolveStaticImageUrl(rawSrc, siteBaseUrl)
  if (!imageUrl) {
    if (!rawPrompt) return []
    const externalId =
      registryExternalId ||
      `static:${siteHostSlug}:txt:${rawSrc.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)}`
    return [
      {
        externalId,
        tweetId: isPromptRegistryItem ? null : (parsedTweet?.tweetId || null),
        sourcePlatform,
        postUrl: parsedTweet?.canonicalUrl || postUrl,
        authorHandle,
        authorName,
        title,
        imageUrl: '',
        referenceImageUrls: resolvedRefUrls(),
        hintedCreationKind,
        promptText: rawPrompt.slice(0, 8000),
        promptZh: '',
        promptSource: 'original',
        profileName,
        category,
        tags: rawTags,
      },
    ]
  }
  const srcSlug = rawSrc.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
  const externalId =
    registryExternalId ||
    (parsedTweet?.tweetId
      ? `x:${parsedTweet.tweetId}:${srcSlug}`
      : `static:${siteHostSlug}:${srcSlug}`)

  return [
    {
      externalId,
      tweetId: isPromptRegistryItem ? null : (parsedTweet?.tweetId || null),
      sourcePlatform,
      postUrl: parsedTweet?.canonicalUrl || postUrl,
      authorHandle,
      authorName,
      title,
      imageUrl,
      referenceImageUrls: resolvedRefUrls(imageUrl),
      hintedCreationKind,
      width: numFrom(rawObj, 'width', 'w'),
      height: numFrom(rawObj, 'height', 'h'),
      promptText: rawPrompt.slice(0, 8000),
      promptZh: '',
      promptSource,
      profileName,
      category,
      tags: rawTags,
    },
  ]
}

/**
 * 零 eval 解析公开静态作品页或 JS 数据文件（支持 JSON 数组快路径及非标准 JS 对象的词法扫描）。
 */
export function parseEmbeddedJsGalleryHtml(
  html: string,
  siteBaseUrl: string,
  options?: StaticSiteParseOptions
): StaticGalleryWorkEntry[] {
  const markerMatch = html.match(
    /(?:var|let|const|window\.)\s*(?:WORKS|GALLERY_WORKS|GALLERY_DATA|ITEMS|ARTWORKS|PROMPTS)\s*=\s*\[/i
  )
  if (!markerMatch || markerMatch.index === undefined) return []

  const arrayStart = html.indexOf('[', markerMatch.index)
  if (arrayStart === -1) return []

  const siteHostSlug = new URL(siteBaseUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase() || 'site'

  // 快路径：先定位配对的 `]` 并尝试直接 JSON.parse（如 truejpeg.com/works.js，完整保留嵌套 params/tags）
  {
    let j = arrayStart + 1
    let d = 1
    while (j < html.length && d > 0) {
      const c = html[j]
      if (c === '"' || c === "'" || c === '`') {
        const lit = readJsQuotedLiteral(html, j)
        j = lit ? lit.nextIdx : j + 1
        continue
      }
      if (c === '[') d += 1
      else if (c === ']') d -= 1
      j += 1
    }
    if (d === 0) {
      try {
        const parsedArr = JSON.parse(html.slice(arrayStart, j))
        if (Array.isArray(parsedArr) && parsedArr.length > 0) {
          const effectiveOptions: StaticSiteParseOptions = {
            ...options,
            defaultAuthorHandle: options?.defaultAuthorHandle || detectDominantXHandle(parsedArr),
          }
          const entries: StaticGalleryWorkEntry[] = []
          for (const item of parsedArr) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue
            const built = buildStaticWorkEntries(
              item as Record<string, unknown>,
              siteBaseUrl,
              siteHostSlug,
              effectiveOptions
            )
            if (built.length > 0) entries.push(...built)
          }
          if (entries.length > 0) return entries
        }
      } catch {
        // 非标准 JSON（如无引号键名或尾逗号），降级到下方词法扫描
      }
    }
  }

  const entries: StaticGalleryWorkEntry[] = []
  let i = arrayStart + 1
  let depth = 1

  while (i < html.length && depth > 0) {
    const ch = html[i]
    if (ch === '"' || ch === "'" || ch === '`') {
      const lit = readJsQuotedLiteral(html, i)
      i = lit ? lit.nextIdx : i + 1
      continue
    }
    if (ch === '[') {
      depth += 1
      i += 1
      continue
    }
    if (ch === ']') {
      depth -= 1
      i += 1
      continue
    }
    if (ch === '{' && depth === 1) {
      const obj: Record<string, string> = {}
      i += 1
      while (i < html.length) {
        while (i < html.length && /[\s,]/.test(html[i])) i += 1
        if (html[i] === '}') {
          i += 1
          break
        }
        const keyMatch = html.slice(i, i + 40).match(/^["']?([a-zA-Z0-9_]+)["']?\s*:/)
        if (!keyMatch) {
          while (i < html.length && html[i] !== ',' && html[i] !== '}') {
            if (html[i] === '"' || html[i] === "'" || html[i] === '`') {
              const skipped = readJsQuotedLiteral(html, i)
              i = skipped ? skipped.nextIdx : i + 1
            } else {
              i += 1
            }
          }
          continue
        }
        const key = keyMatch[1]
        i += keyMatch[0].length
        while (i < html.length && /\s/.test(html[i])) i += 1

        if (html[i] === '"' || html[i] === "'" || html[i] === '`') {
          const lit = readJsQuotedLiteral(html, i)
          if (lit) {
            obj[key] = lit.value
            i = lit.nextIdx
          } else {
            i += 1
          }
        } else {
          const valStart = i
          while (i < html.length && html[i] !== ',' && html[i] !== '}') i += 1
          obj[key] = html.slice(valStart, i).trim()
        }
      }

      const built = buildStaticWorkEntries(obj, siteBaseUrl, siteHostSlug, options)
      if (built.length > 0) entries.push(...built)
      continue
    }
    i += 1
  }

  return entries
}

function parseJsonGalleryFeed(
  text: string,
  siteBaseUrl: string,
  options?: StaticSiteParseOptions
): StaticGalleryWorkEntry[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }

  let list: unknown[] = []
  if (Array.isArray(parsed)) {
    list = parsed
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>
    for (const key of ['works', 'items', 'data', 'gallery', 'prompts', 'artworks', 'posts']) {
      if (Array.isArray(rec[key])) {
        list = rec[key] as unknown[]
        break
      }
    }
  }
  if (list.length === 0) return []

  const isMultiAuthorRegistry = list.some(
    (item) =>
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof (item as Record<string, unknown>).sourceId === 'string' &&
      Boolean((item as Record<string, unknown>).sourceId)
  )
  const effectiveOptions: StaticSiteParseOptions = {
    ...options,
    defaultAuthorHandle:
      options?.defaultAuthorHandle ||
      (isMultiAuthorRegistry ? undefined : detectDominantXHandle(list)),
  }
  const siteHostSlug = new URL(siteBaseUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase() || 'site'
  const entries: StaticGalleryWorkEntry[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const built = buildStaticWorkEntries(
      item as Record<string, unknown>,
      siteBaseUrl,
      siteHostSlug,
      effectiveOptions
    )
    if (built.length > 0) entries.push(...built)
  }
  return entries
}

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
}

function extractNoteArticleContent(bodyHtml: string): { promptText: string; sampleImageUrl: string } {
  const imgs = [...bodyHtml.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)]
    .map((m) => m[1]?.trim() || '')
    .filter((u) => /^https?:\/\//i.test(u))
  const sampleImageUrl = imgs[0] || ''

  const preBlocks = [...bodyHtml.matchAll(/<(?:pre|code)\b[^>]*>([\s\S]*?)<\/(?:pre|code)>/gi)]
    .map((m) =>
      decodeBasicHtmlEntities((m[1] || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
        .trim()
    )
    .filter((t) => t.length >= 24)

  if (preBlocks.length > 0) {
    return { promptText: preBlocks.join('\n\n').slice(0, 8000), sampleImageUrl }
  }

  const plain = decodeBasicHtmlEntities(
    bodyHtml
      .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { promptText: plain.slice(0, 8000), sampleImageUrl }
}

async function fetchNoteComCreatorWorks(
  creatorSlug: string,
  env: Env,
  options?: StaticSiteParseOptions
): Promise<StaticGalleryWorkEntry[]> {
  const entries: StaticGalleryWorkEntry[] = []
  const authorName = (options?.defaultAuthorName || creatorSlug).slice(0, 80)

  for (let page = 1; page <= 12; page += 1) {
    const apiUrl = `https://note.com/api/v2/creators/${encodeURIComponent(creatorSlug)}/contents?kind=note&page=${page}`
    const res = await devProxyAwareFetch(
      apiUrl,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ai-pose-gallery-zh/2.0',
        },
        signal: AbortSignal.timeout(15_000),
      },
      env,
      15_000
    )
    if (!res.ok) {
      if (page === 1) throw new Error(`拉取 Note 创作者列表失败（HTTP ${res.status}）`)
      break
    }
    const text = await readResponseTextWithLimit(res, 2 * 1024 * 1024)
    let json: { data?: { contents?: Array<Record<string, unknown>>; isLastPage?: boolean } }
    try {
      json = JSON.parse(text)
    } catch {
      break
    }
    const contents = Array.isArray(json.data?.contents) ? json.data!.contents! : []
    for (const item of contents) {
      const key = typeof item.key === 'string' ? item.key.trim() : ''
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      const price = Number(item.price || 0)
      if (!key || price > 0 || item.canRead === false) continue
      const eyecatch = typeof item.eyecatch === 'string' ? item.eyecatch.trim() : ''
      const title = (name || 'Note 提示词作品').slice(0, 80)
      entries.push({
        externalId: `note:${creatorSlug}:${key}`,
        tweetId: null,
        sourcePlatform: 'editorial',
        postUrl: `https://note.com/${creatorSlug}/n/${key}`,
        authorHandle: creatorSlug,
        authorName,
        title,
        imageUrl: eyecatch,
        promptText: '',
        promptZh: '',
        promptSource: 'original',
        noteApiUrl: `https://note.com/api/v3/notes/${encodeURIComponent(key)}`,
        category: mapStaticCategory('', '', title),
        tags: [],
      })
    }
    if (json.data?.isLastPage || contents.length === 0) break
  }

  return entries
}

export async function fetchStaticSiteGalleryWorks(
  siteUrl: string,
  env: Env,
  options?: StaticSiteParseOptions
): Promise<StaticGalleryWorkEntry[]> {
  const valid = validateExternalImageUrl(siteUrl)
  if (!valid) {
    throw new Error('请输入有效的公网 HTTPS 公开作品站或 JSON 数据源地址')
  }

  // 支持 Note.com 公开创作者主页（如 https://note.com/jazzy_gerbil3312）
  if (valid.hostname.toLowerCase() === 'note.com') {
    const creatorMatch = valid.pathname.match(/^\/([a-zA-Z0-9_-]+)\/?$/)
    if (creatorMatch) {
      const works = await fetchNoteComCreatorWorks(creatorMatch[1], env, options)
      if (works.length === 0) {
        throw new Error('未在 Note 创作者主页解析到公开免费作品')
      }
      return works
    }
  }
  const res = await safeExternalFetch(
    valid.toString(),
    {
      method: 'GET',
      headers: {
        Accept: 'application/json,text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent': 'ai-pose-gallery-zh/2.0',
      },
      signal: AbortSignal.timeout(20_000),
    },
    env,
    20_000
  )
  if (!res.ok) {
    throw new Error(`拉取公开作品站失败（HTTP ${res.status}）`)
  }
  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  const bodyText = await readResponseTextWithLimit(res, 4 * 1024 * 1024)
  const trimmed = bodyText.trimStart()

  const works =
    contentType.includes('application/json') || trimmed.startsWith('[') || trimmed.startsWith('{')
      ? parseJsonGalleryFeed(bodyText, valid.toString(), options)
      : parseEmbeddedJsGalleryHtml(bodyText, valid.toString(), options)

  if (works.length === 0) {
    throw new Error('未能从该地址解析出作品列表（支持标准 JSON 数据源或含作品数组的公开静态画廊页）')
  }
  return works
}

function inferModelFromRawTweetText(rawText?: string | null): string | null {
  const clean = (rawText || '').trim()
  if (!clean) return null
  if (/\bmidjourney\b|\bmj\b|mj直出|mj\s*v?\d/i.test(clean)) return 'Midjourney'
  if (/\bgpt[- ]?image\b|\bchatgpt\b|gpt直出|\bgpt\s*4o\b|\bgpt\s*2\.6\b/i.test(clean)) {
    return 'GPT Image'
  }
  if (/\bgrok\b|\baurora\b/i.test(clean)) return 'Grok Imagine'
  if (/nano\s*banana|\bgemini\b|\bimagen\b/i.test(clean)) return 'Nano Banana'
  if (/\bseedream\b|即梦|\bjimeng\b/i.test(clean)) return 'Seedream'
  if (/\bmuse\b/i.test(clean)) return 'Muse'
  if (/\bopen\b|\bflux\b|qwen[- ]?image|longcat|z[- ]?image|kolors/i.test(clean)) return 'Open'
  return null
}

export async function syncStaticSiteGallerySource(
  env: Env,
  options: {
    siteUrl: string
    sourceId?: string | null
    limit?: number | null
    aiInferCap?: number
    publishNow?: boolean
    isFeatured?: boolean
    defaultNsfw?: boolean
    reviewedBy?: string | null
    allowEmptyPrompt?: boolean
    defaultAuthorName?: string
    excludeExternalIds?: string[]
  }
): Promise<StaticSiteSyncResult> {
  const siteUrl = options.siteUrl.trim()
  const limit =
    options.limit === null
      ? Number.POSITIVE_INFINITY
      : Math.min(50, Math.max(1, Math.trunc(options.limit ?? 20)))
  const publishNow = options.publishNow !== false
  const isFeatured = options.isFeatured === true
  const allowEmptyPrompt = options.allowEmptyPrompt !== false

  const entries = await fetchStaticSiteGalleryWorks(siteUrl, env, {
    allowEmptyPrompt,
    defaultAuthorName: options.defaultAuthorName,
  })

  // 按待导入列表分批 IN 查重，命中 idx_gallery_items_external_id 覆盖索引，同时兼容单图旧格式 x:<tweetId>
  const tweetCounts = new Map<string, number>()
  for (const e of entries) {
    if (e.tweetId) tweetCounts.set(e.tweetId, (tweetCounts.get(e.tweetId) || 0) + 1)
  }
  const existingSet = new Set<string>()
  const lookupIds = new Set<string>()
  for (const e of entries) {
    if (e.externalId) lookupIds.add(e.externalId)
    if (e.tweetId && tweetCounts.get(e.tweetId) === 1) {
      lookupIds.add(`x:${e.tweetId}`)
      lookupIds.add(`x:${e.tweetId}:w0`)
    }
  }
  const uniqueLookupIds = Array.from(lookupIds)
  for (let i = 0; i < uniqueLookupIds.length; i += 90) {
    const chunk = uniqueLookupIds.slice(i, i + 90)
    const placeholders = chunk.map(() => '?').join(', ')
    const existingRes = await env.DB.prepare(
      `SELECT external_id FROM gallery_items WHERE external_id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<{ external_id: string | null }>()
    for (const r of existingRes.results || []) {
      if (r.external_id) existingSet.add(r.external_id)
    }
  }

  const excludeSet = new Set(
    (options.excludeExternalIds || []).filter((x): x is string => typeof x === 'string' && x.length > 0)
  )
  const seenExternalIds = new Set<string>()
  const pendingEntries = entries.filter((e) => {
    if (seenExternalIds.has(e.externalId)) return false
    seenExternalIds.add(e.externalId)
    if (existingSet.has(e.externalId) || excludeSet.has(e.externalId)) return false
    if (
      e.tweetId &&
      tweetCounts.get(e.tweetId) === 1 &&
      (existingSet.has(`x:${e.tweetId}`) || existingSet.has(`x:${e.tweetId}:w0`))
    ) {
      return false
    }
    return true
  })
  let alreadyExists = entries.length - pendingEntries.length

  const batch: StaticGalleryWorkEntry[] = pendingEntries.slice(0, Number.isFinite(limit) ? limit : undefined)
  const remaining = Math.max(0, pendingEntries.length - batch.length)

  const itemResults: StaticSiteSyncResult['items'] = []
  let created = 0
  let failed = 0
  let firstError: string | null = null
  const now = Date.now()
  const status: GalleryItemStatus = publishNow ? 'published' : 'pending'

  const avatarCache = new Map<string, string | null>()
  const tweetMetaCache = new Map<
    string,
    { authorName: string | null; authorAvatar: string | null; profileName: string | null } | null
  >()

  const getTweetMeta = async (entry: StaticGalleryWorkEntry) => {
    if (entry.sourcePlatform !== 'x' || !entry.tweetId || !entry.postUrl) return null
    if (tweetMetaCache.has(entry.tweetId)) return tweetMetaCache.get(entry.tweetId) || null
    try {
      const preview = await fetchXTweetPreview(entry.postUrl, env)
      const meta = {
        authorName: preview.authorName || null,
        authorAvatar: preview.authorAvatar || null,
        profileName: inferModelFromRawTweetText(preview.rawText),
      }
      tweetMetaCache.set(entry.tweetId, meta)
      return meta
    } catch {
      tweetMetaCache.set(entry.tweetId, null)
      return null
    }
  }

  const getCachedAuthorAvatar = async (
    entry: StaticGalleryWorkEntry,
    tweetAvatar: string | null
  ): Promise<string | null> => {
    if (entry.sourcePlatform === 'community' && !tweetAvatar) return null
    const cacheKey = `${entry.sourcePlatform}:${entry.authorHandle.toLowerCase()}`
    if (avatarCache.has(cacheKey)) return avatarCache.get(cacheKey) || null
    const resolved = await resolveAndCacheAuthorAvatar({
      platform: entry.sourcePlatform === 'x' ? 'x' : 'editorial',
      authorHandle: entry.authorHandle,
      avatarUrl: tweetAvatar,
      env,
    }).catch(() => null)
    avatarCache.set(cacheKey, resolved)
    return resolved
  }

  const batchSha256Set = new Set<string>()
  let abortedBySubrequest = false
  let cursor = 0
  // 启用 5 并发（贴合 Cloudflare Workers 6 并发连接限制），无原词条目直接按纯参考图入库，不消耗视觉反推算力
  const concurrency = Math.min(5, Math.max(1, batch.length))

  const processEntry = async (entry: StaticGalleryWorkEntry) => {
    const itemId = crypto.randomUUID()
    let uploadedKey: string | null = null
    const uploadedRefKeys: string[] = []
    try {
      let effectiveImageUrl = entry.imageUrl
      let promptText = entry.promptText
      let promptSource: 'original' | 'ai_inferred' | 'none' = entry.promptSource
      let category = entry.category
      let noteModelHint: string | null = null

      // Note.com 文章延迟拉取正文详情，仅对本轮待入库条目执行（避免全站 50+ 篇一次性拉取）
      if (entry.noteApiUrl) {
        const noteRes = await devProxyAwareFetch(
          entry.noteApiUrl,
          {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              'User-Agent': 'ai-pose-gallery-zh/2.0',
            },
            signal: AbortSignal.timeout(15_000),
          },
          env,
          15_000
        )
        if (!noteRes.ok) {
          throw new Error(`拉取 Note 文章详情失败（HTTP ${noteRes.status}）`)
        }
        const noteText = await readResponseTextWithLimit(noteRes, 2 * 1024 * 1024)
        const noteJson = JSON.parse(noteText) as { data?: { body?: string; name?: string } }
        const bodyHtml = typeof noteJson.data?.body === 'string' ? noteJson.data.body : ''
        const extracted = extractNoteArticleContent(bodyHtml)
        if (extracted.promptText) {
          promptText = extracted.promptText
          promptSource = 'original'
        }
        if (extracted.sampleImageUrl) {
          effectiveImageUrl = extracted.sampleImageUrl
        }
        noteModelHint = inferModelFromRawTweetText(`${entry.title}\n${bodyHtml.slice(0, 1200)}`)
        if (category === '时尚写真' && promptText) {
          category = mapStaticCategory('', '', `${entry.title} ${promptText.slice(0, 400)}`)
        }
      }

      let stored: {
        r2Key: string
        mime: string
        bytes: number
        sha256: string
        width: number | null
        height: number | null
      } | null = null
      if (effectiveImageUrl) {
        if (isExtremeSlicedStripImage(entry.width, entry.height)) {
          alreadyExists += 1
          itemResults.push({
            externalId: entry.externalId,
            title: entry.title,
            status: 'skipped_duplicate',
            error: '跳过不完整超长切图分片',
          })
          return
        }
        try {
          stored = await downloadExternalImageToGalleryR2(effectiveImageUrl, itemId, env)
          uploadedKey = stored.r2Key
          if (isExtremeSlicedStripImage(entry.width ?? stored.width, entry.height ?? stored.height)) {
            await env.BUCKET.delete(stored.r2Key).catch(() => {})
            uploadedKey = null
            alreadyExists += 1
            itemResults.push({
              externalId: entry.externalId,
              title: entry.title,
              status: 'skipped_duplicate',
              error: '跳过不完整超长切图分片',
            })
            return
          }
          const dupInBatch = batchSha256Set.has(stored.sha256)
          const dupByHash = dupInBatch
            ? { id: 'batch-dup' }
            : await findGalleryItemByImageSha256(env.DB, stored.sha256)
          if (dupByHash) {
            await env.BUCKET.delete(stored.r2Key).catch(() => {})
            uploadedKey = null
            alreadyExists += 1
            itemResults.push({
              externalId: entry.externalId,
              title: entry.title,
              status: 'skipped_duplicate',
              itemId: dupByHash.id,
            })
            return
          }
          batchSha256Set.add(stored.sha256)
        } catch (imgErr) {
          const imgMsg = imgErr instanceof Error ? imgErr.message : String(imgErr)
          // Subrequest quota hit must abort the batch rather than silently degrading healthy covers
          if (/subrequest/i.test(imgMsg) || !promptText) {
            throw imgErr
          }
          // 封面外链死链或无法抓取时，若有提示词正文则自动降级为纯文提示词入库
          stored = null
          uploadedKey = null
        }
      } else if (!promptText) {
        throw new Error('缺少可用图片与提示词正文')
      }

      // 尝试转存独立的转绘参考图（单张失败静默跳过，不阻断主条目入库）
      const storedRefs: StoredGalleryReferenceImage[] = []
      if (entry.referenceImageUrls && entry.referenceImageUrls.length > 0) {
        for (let rIdx = 0; rIdx < entry.referenceImageUrls.length; rIdx += 1) {
          const refUrl = entry.referenceImageUrls[rIdx]
          if (!refUrl) continue
          try {
            const refStored = await storeGalleryImageToR2(
              { imageUrl: refUrl },
              `${itemId}_ref_${rIdx + 1}`,
              env,
              { galleryItemId: itemId }
            )
            uploadedRefKeys.push(refStored.r2Key)
            storedRefs.push({ r2Key: refStored.r2Key })
          } catch (refErr) {
            const refMsg = refErr instanceof Error ? refErr.message : String(refErr)
            if (/subrequest/i.test(refMsg)) throw refErr
          }
        }
      }

      // 先查本地 D1/内存是否已缓存作者头像；仅当未缓存时才请求一次 fxtwitter，大幅节省 Worker 子请求配额
      let authorAvatar = await getCachedAuthorAvatar(entry, null)
      let tweetMeta: { authorName: string | null; authorAvatar: string | null; profileName: string | null } | null = null
      if (!authorAvatar && entry.sourcePlatform === 'x' && entry.tweetId) {
        tweetMeta = await getTweetMeta(entry)
        if (tweetMeta?.authorAvatar) {
          authorAvatar = await getCachedAuthorAvatar(entry, tweetMeta.authorAvatar)
        }
      }
      const resolvedAuthorName = (tweetMeta?.authorName || entry.authorName || entry.authorHandle).slice(0, 80)

      if (!promptText) {
        if (!stored) {
          throw new Error('无图条目缺少提示词')
        }
        promptSource = 'none'
      }

      const resolvedWidth = entry.width ?? stored?.width ?? null
      const resolvedHeight = entry.height ?? stored?.height ?? null
      const aspectRatio = inferAspectRatioFromDims(resolvedWidth ?? undefined, resolvedHeight ?? undefined)
      const normalizedCategory = normalizeGalleryCategory(category)
      const creationKind =
        storedRefs.length > 0 || entry.hintedCreationKind === 'i2i_redraw' ? 'i2i_redraw' : 't2i'
      const normalizedTags = entry.tags.filter(Boolean).slice(0, 6)
      const itemIsNsfw =
        options.defaultNsfw === true ||
        detectGalleryNsfwFromText(
          `${entry.title} ${promptText} ${entry.promptZh} ${normalizedTags.join(' ')} ${entry.authorHandle} ${resolvedAuthorName}`
        )
      await env.DB.prepare(
        `INSERT INTO gallery_items (
          id, source_type, creation_kind, source_platform, status, author_name,
          x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
          external_id, external_url, reference_images_json,
          title, prompt_text, prompt_zh, prompt_public, prompt_source,
          aspect_ratio, width, height, profile_name,
          image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
          tags_json, category, is_featured, is_nsfw,
          reviewed_by, reviewed_at, created_at, updated_at, published_at, shuffle_key
        ) VALUES (?, 'x_sync', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
      )
        .bind(
          itemId,
          creationKind,
          entry.sourcePlatform,
          status,
          resolvedAuthorName,
          entry.authorHandle,
          resolvedAuthorName,
          authorAvatar,
          entry.postUrl,
          entry.externalId,
          entry.postUrl,
          JSON.stringify(storedRefs),
          entry.title,
          promptText,
          entry.promptZh,
          promptSource,
          aspectRatio,
          resolvedWidth,
          resolvedHeight,
          entry.profileName || noteModelHint || tweetMeta?.profileName || null,
          stored?.r2Key ?? '',
          stored?.r2Key ?? '',
          stored?.mime ?? '',
          stored?.bytes ?? 0,
          stored?.sha256 ?? null,
          JSON.stringify(normalizedTags),
          normalizedCategory,
          isFeatured ? 1 : 0,
          itemIsNsfw ? 1 : 0,
          publishNow ? (options.reviewedBy ?? null) : null,
          publishNow ? now : null,
          now,
          now,
          publishNow ? now : null
        )
        .run()

      created += 1
      itemResults.push({
        externalId: entry.externalId,
        title: entry.title,
        status: 'created',
        itemId,
      })
    } catch (err) {
      if (uploadedKey) {
        await env.BUCKET.delete(uploadedKey).catch(() => {})
      }
      for (const rk of uploadedRefKeys) {
        await env.BUCKET.delete(rk).catch(() => {})
      }
      const msg = err instanceof Error ? err.message : '转存图片失败'
      if (!firstError) firstError = msg
      failed += 1
      itemResults.push({
        externalId: entry.externalId,
        title: entry.title,
        status: 'failed',
        error: msg,
      })
      if (/subrequest/i.test(msg)) abortedBySubrequest = true
    }
  }

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (!abortedBySubrequest) {
        const idx = cursor
        cursor += 1
        if (idx >= batch.length) break
        await processEntry(batch[idx])
      }
    })
  )

  const nextError = created === 0 && failed > 0 ? (firstError || '同步失败').slice(0, 300) : null
  if (options.sourceId) {
    await env.DB.prepare(
      `UPDATE x_sync_sources SET last_synced_at = ?, last_error = ?, updated_at = ? WHERE id = ?`
    )
      .bind(now, nextError, now, options.sourceId)
      .run()
      .catch(() => {})
  } else {
    await env.DB.prepare(
      `UPDATE x_sync_sources SET last_synced_at = ?, last_error = ?, updated_at = ? WHERE platform = 'static_site' AND source_url = ?`
    )
      .bind(now, nextError, now, siteUrl)
      .run()
      .catch(() => {})
  }

  return {
    siteUrl,
    totalFound: entries.length,
    alreadyExists,
    created,
    failed,
    remaining,
    items: itemResults,
  }
}

/** Worker 定时任务：顺次增量同步所有已启用的公开作品站（不设条数上限，新增多少同步多少） */
export async function syncScheduledStaticSites(env: Env): Promise<void> {
  const res = await env.DB.prepare(
    `SELECT * FROM x_sync_sources
     WHERE platform = 'static_site'
       AND enabled = 1
       AND TRIM(COALESCE(source_url, '')) != ''
     ORDER BY COALESCE(last_synced_at, 0) ASC, created_at ASC`
  ).all<XSyncSourceRow>()

  const sources = res.results || []
  for (const src of sources) {
    const siteUrl = (src.source_url || '').trim()
    if (!siteUrl) continue
    try {
      const result = await syncStaticSiteGallerySource(env, {
        siteUrl,
        sourceId: src.id,
        limit: null,
        aiInferCap: 8,
        publishNow: src.auto_publish === 1,
        defaultNsfw: src.default_nsfw === 1,
        allowEmptyPrompt: true,
        defaultAuthorName: src.display_name || undefined,
      })
      // 仅在真正触及 Cloudflare 平台子请求上限时提前收尾，留待下次定时自动断点续传
      if (result.items.some((it) => it.error && /subrequest/i.test(it.error))) {
        break
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '定时同步公开作品站失败'
      logError('cron.static_site_sync_failed', { sourceId: src.id, siteUrl }, err)
      const errNow = Date.now()
      // 同步推进 last_synced_at，避免单个异常站点长期霸占队列首位阻塞其他站点轮转
      await env.DB.prepare(
        `UPDATE x_sync_sources SET last_synced_at = ?, last_error = ?, updated_at = ? WHERE id = ?`
      )
        .bind(errNow, msg.slice(0, 300), errNow, src.id)
        .run()
        .catch(() => {})
      if (/subrequest/i.test(msg)) break
    }
  }
}

const NSFW_VISION_SCAN_SYSTEM_PROMPT = `You are a strict multimodal content safety AND library-routing auditor for an AI visual creation platform.
You will inspect numbered images [IMG_0], [IMG_1], ... and perform TWO classifications per image:

1) SFW / NSFW safety ("isNsfw"):
   Mark "isNsfw": true when an image depicts ANY of:
   - Nudity, partial nudity, exposed breasts/buttocks/genitals, sheer/see-through clothing showing underwear or body
   - Lingerie, bra, panties, garter belt, erotic sleepwear, bunny-girl suit, BDSM/bondage/fetish attire
   - Bikini, revealing swimsuit, wet/bathhouse/bath-towel-only wrapped body, bathtub/shower suggestive scenes
   - Deliberately provocative bedroom/stockings/thigh-high/upskirt/cleavage-focused/chest-squeezing/suggestive sexual poses or intimate couple poses
   Mark "isNsfw": false for normal everyday/street/fashion/office/traditional/school/fantasy/sci-fi outfits, normal portraits, standard non-suggestive cosplay, landscapes, architecture, still life, non-suggestive anime art.

2) Library routing ("assetTarget"):
   - "costume": ONLY when the image is clearly a reusable OUTFIT/WARDROBE REFERENCE rather than a normal portrait/scene:
     * faceless / blank-face / headless / transparent / plastic / wooden mannequins or dress forms wearing clothes (无脸模特/假人台/透明人台/试衣间人台)
     * flatlay / isolated / hanging garment photos, clothing breakdown sheets, or multi-outfit wardrobe catalog grids (九宫格穿搭/服设拆解/无真人脸服装展示)
     * If "costume", also pick "materialCategory" strictly from (${COSTUME_MATERIAL_CATEGORIES.join('/')}) and "materialStyle" ('realistic' for photos/3D mannequins, 'anime' ONLY for 2D anime illustrations).
   - "pose": ONLY when the image is clearly a reusable BODY POSE REFERENCE:
     * plain white/grey/monochrome/wooden 3D faceless mannequins, artist dolls, stick-figures, skeletons, depth/normal maps, lineart/sketch pose figures, or multi-pose compilation grids.
     * If "pose", also pick "materialCategory" strictly from (${POSE_MATERIAL_CATEGORIES.join('/')}) and "poseSystem" strictly from (${POSE_MATERIAL_SYSTEMS.join('/')}).
   - "gallery": ALL normal finished portraits, selfies, cosplay photos, illustrations, anime characters, or story scenes that have a real/anime human face (even if the person wears nice clothes or strikes a nice pose!). NEVER move a normal faced portrait/cosplay photo into costume or pose!

Output ONLY strict JSON (no markdown fences, no commentary):
{
  "results": [
    {
      "index": 0,
      "isNsfw": false,
      "reason": "",
      "assetTarget": "gallery",
      "materialCategory": "",
      "materialStyle": "",
      "poseSystem": ""
    }
  ]
}
Provide one entry for EVERY image index 0..N-1. Keep "reason" short in Chinese (<= 16 chars) when isNsfw is true, empty string when false.`

const VISION_SAFETY_BLOCK_RE =
  /safety|prohibited|content_policy|content_filter|moderation|blocked|nsfw|sexual|policy|违规|敏感|审核|拦截/i

export async function getGalleryNsfwScanStatus(db: D1Database): Promise<AdminGalleryNsfwScanStatus> {
  const row = await db
    .prepare(
      `SELECT
        COUNT(*) AS total_published,
        SUM(CASE WHEN is_nsfw = 1 THEN 1 ELSE 0 END) AS nsfw_count,
        SUM(CASE WHEN is_nsfw = 0 AND nsfw_scanned_at IS NULL AND image_r2_key != '' THEN 1 ELSE 0 END) AS pending_count,
        SUM(CASE WHEN is_nsfw = 1 OR nsfw_scanned_at IS NOT NULL THEN 1 ELSE 0 END) AS scanned_count
       FROM gallery_items
       WHERE status = 'published'`
    )
    .first<{
      total_published: number | null
      nsfw_count: number | null
      pending_count: number | null
      scanned_count: number | null
    }>()
  return {
    totalPublished: Number(row?.total_published ?? 0),
    scannedCount: Number(row?.scanned_count ?? 0),
    pendingCount: Number(row?.pending_count ?? 0),
    nsfwCount: Number(row?.nsfw_count ?? 0),
  }
}

async function loadR2ImageForNsfwScan(
  env: Env,
  imageR2Key: string
): Promise<{ mime: string; base64: string; byteLength: number } | null> {
  const thumbKey = deriveThumbR2Key(imageR2Key)
  if (thumbKey) {
    const thumbObj = await env.BUCKET.get(thumbKey).catch(() => null)
    if (thumbObj) {
      if (thumbObj.size > 0 && thumbObj.size <= 1.5 * 1024 * 1024) {
        const bytes = new Uint8Array(await thumbObj.arrayBuffer())
        if (bytes.length > 0) {
          const detected = detectImageFormat(bytes)
          const mime = detected?.mime || thumbObj.httpMetadata?.contentType || 'image/webp'
          return { mime, base64: bytesToBase64(bytes), byteLength: bytes.byteLength }
        }
      } else {
        await thumbObj.body?.cancel().catch(() => {})
      }
    }
  }

  const origObj = await env.BUCKET.get(imageR2Key).catch(() => null)
  if (!origObj) return null
  if (origObj.size <= 0 || origObj.size > 15 * 1024 * 1024) {
    await origObj.body?.cancel().catch(() => {})
    return null
  }

  // 未生成缩略图的大原图直接流式喂给 Cloudflare Images 缩放为 560px WebP，避免多张数 MB PNG 撑爆 Worker 128MB 内存
  if (env.IMAGES && origObj.size > 180 * 1024 && origObj.body) {
    try {
      const transformed = await env.IMAGES.input(origObj.body)
        .transform({ width: 560, fit: 'scale-down' })
        .output({ format: 'image/webp', quality: 80 })
      const thumbBytes = new Uint8Array(await transformed.response().arrayBuffer())
      if (thumbBytes.byteLength > 0) {
        if (thumbKey && thumbBytes.byteLength < origObj.size) {
          await env.BUCKET.put(thumbKey, thumbBytes, {
            httpMetadata: {
              contentType: 'image/webp',
              cacheControl: 'public, max-age=31536000, immutable',
            },
          }).catch(() => {})
        }
        return {
          mime: 'image/webp',
          base64: bytesToBase64(thumbBytes),
          byteLength: thumbBytes.byteLength,
        }
      }
    } catch {
      // IMAGES 失败时若原图不大则重新拉取降级处理
      const retryObj = await env.BUCKET.get(imageR2Key).catch(() => null)
      if (!retryObj) return null
      if (retryObj.size <= 0 || retryObj.size > 2.5 * 1024 * 1024) {
        await retryObj.body?.cancel().catch(() => {})
        return null
      }
      const bytes = new Uint8Array(await retryObj.arrayBuffer())
      if (bytes.length === 0) return null
      const detected = detectImageFormat(bytes)
      const mime = detected?.mime || retryObj.httpMetadata?.contentType || 'image/webp'
      return { mime, base64: bytesToBase64(bytes), byteLength: bytes.byteLength }
    }
  }

  if (origObj.size > 2.5 * 1024 * 1024) {
    await origObj.body?.cancel().catch(() => {})
    return null
  }
  const bytes = new Uint8Array(await origObj.arrayBuffer())
  if (bytes.length === 0) return null
  const detected = detectImageFormat(bytes)
  const mime = detected?.mime || origObj.httpMetadata?.contentType || 'image/webp'
  return { mime, base64: bytesToBase64(bytes), byteLength: bytes.byteLength }
}

/**
 * 使用后台已配置的 visionFallback 视觉模型对公开画廊图片做分批多图视觉审计：
 * - 同时判定 NSFW 与入库去向纠偏（误入 gallery 的无脸服装人台/平铺服设 -> costume，白模/线稿动作 -> pose）
 * - 支持全站断点续扫（默认）或按作者 handle 定向复核画廊分流（含已标 NSFW 的画廊图）
 * - 优先走主配置协议通道，避免在安全拦截时误回退到无关的 oauth_xai/Grok 通道；遇到安全拦截自动二分隔离单图
 */
export async function scanGalleryBatchForNsfw(
  env: Env,
  options: { batchSize?: number; authorHandle?: string; offset?: number } = {}
): Promise<AdminGalleryNsfwScanBatchResult> {
  const batchSize = Math.min(12, Math.max(1, Math.trunc(options.batchSize || 8)))
  const cleanAuthor = (options.authorHandle || '').replace(/^@+/, '').trim()
  const authorOffset = Math.max(0, Math.trunc(options.offset || 0))
  const platformCfg = await getPlatformConfig(env.DB)
  const visionCfg = mergeVisionFallbackConfig(platformCfg.visionFallback)
  const allTargets = await resolveVisionFallbackTargets(env, visionCfg, {
    allowCrossSupplierFallback: false,
  })
  // 若主配置并非 Grok(oauth_xai)，批量扫描不自动跨协议回退到 oauth_xai，避免耗尽/误报 Grok 额度
  const preferredTargets =
    allTargets.length > 0 && allTargets[0].supplierAuthMode !== 'oauth_xai'
      ? allTargets.filter((t) => t.supplierAuthMode !== 'oauth_xai')
      : allTargets
  const targets = preferredTargets.length > 0 ? preferredTargets : allTargets
  if (targets.length === 0) {
    throw new Error('尚未在管理后台「图转文视觉模型」中配置可用的多模态模型，无法执行视觉扫描')
  }

  type ScanCandidateRow = {
    id: string
    title: string
    prompt_text: string
    asset_target: string | null
    is_nsfw: number | null
    tags_json: string | null
    image_r2_key: string
  }

  const candidatesRes = cleanAuthor
    ? await env.DB.prepare(
        `SELECT id, title, prompt_text, asset_target, is_nsfw, tags_json, image_r2_key
         FROM gallery_items
         WHERE status = 'published'
           AND asset_target = 'gallery'
           AND image_r2_key != ''
           AND (LOWER(COALESCE(x_author_handle, '')) = LOWER(?) OR LOWER(COALESCE(author_name, '')) LIKE LOWER(?))
         ORDER BY published_at DESC, id DESC
         LIMIT ? OFFSET ?`
      )
        .bind(cleanAuthor, `%${cleanAuthor}%`, batchSize, authorOffset)
        .all<ScanCandidateRow>()
    : await env.DB.prepare(
        `SELECT id, title, prompt_text, asset_target, is_nsfw, tags_json, image_r2_key
         FROM gallery_items
         WHERE status = 'published'
           AND is_nsfw = 0
           AND nsfw_scanned_at IS NULL
           AND image_r2_key != ''
         ORDER BY is_featured DESC, (like_count * 2 + bookmark_count * 2 + remix_count * 3) DESC, published_at DESC
         LIMIT ?`
      )
        .bind(batchSize)
        .all<ScanCandidateRow>()

  const candidates = candidatesRes.results || []
  if (candidates.length === 0) {
    const status = await getGalleryNsfwScanStatus(env.DB)
    return {
      scanned: 0,
      markedNsfw: 0,
      movedToCostume: 0,
      movedToPose: 0,
      remaining: cleanAuthor ? 0 : status.pendingCount,
      nextOffset: cleanAuthor ? authorOffset : undefined,
      items: [],
      status,
    }
  }

  const now = Date.now()
  type LoadedCandidate = {
    row: ScanCandidateRow
    id: string
    title: string
    mime: string
    base64: string
  }
  const loaded: LoadedCandidate[] = []
  const missingIds: string[] = []
  const MAX_BATCH_RAW_BYTES = 3 * 1024 * 1024
  let batchRawBytes = 0

  for (const row of candidates) {
    const img = await loadR2ImageForNsfwScan(env, row.image_r2_key)
    if (!img) {
      missingIds.push(row.id)
      continue
    }
    if (loaded.length > 0 && batchRawBytes + img.byteLength > MAX_BATCH_RAW_BYTES) {
      break
    }
    batchRawBytes += img.byteLength
    loaded.push({
      row,
      id: row.id,
      title: row.title || '未命名作品',
      mime: img.mime,
      base64: img.base64,
    })
  }

  type VisionAuditJudgment = {
    isNsfw: boolean
    reason: string
    assetTarget: GalleryAssetTarget
    materialCategory?: string
    materialStyle?: 'realistic' | 'anime'
    poseSystem?: PoseMaterialSystem
  }
  const judgments = new Map<string, VisionAuditJudgment>()
  let visionModel: string | undefined

  const classifyChunk = async (chunk: LoadedCandidate[]): Promise<void> => {
    if (chunk.length === 0) return
    const images = chunk.map((item, idx) => ({
      mime: item.mime,
      base64: item.base64,
      label: `[IMG_${idx}] ${item.title.slice(0, 40)}`,
    }))
    try {
      const resp = await runMultiImageVisionPrompt({
        env,
        targets,
        systemInstruction: NSFW_VISION_SCAN_SYSTEM_PROMPT,
        userPrompt: `Audit images [IMG_0]..[IMG_${chunk.length - 1}] for both strict SFW safety and gallery/costume/pose routing. Return JSON only.`,
        images,
        timeoutMs: 60_000,
        responseJson: true,
        imageDetail: 'low',
        stopOnSafetyBlock: true,
      })
      visionModel = resp.visionModel || visionModel
      const parsed = extractJsonObjectFromModelText(resp.text, resp.visionModel)
      const rawResults = Array.isArray(parsed.results) ? parsed.results : []
      const byIndex = new Map<number, VisionAuditJudgment>()
      for (const entry of rawResults) {
        if (!entry || typeof entry !== 'object') continue
        const rec = entry as Record<string, unknown>
        const idx = typeof rec.index === 'number' ? Math.trunc(rec.index) : -1
        if (idx < 0 || idx >= chunk.length) continue
        const isNsfw = rec.isNsfw === true
        const reason =
          isNsfw && typeof rec.reason === 'string' ? rec.reason.trim().slice(0, 24) : ''
        const assetTarget: GalleryAssetTarget =
          rec.assetTarget === 'costume' || rec.assetTarget === 'pose' ? rec.assetTarget : 'gallery'
        const materialCategory =
          typeof rec.materialCategory === 'string' ? rec.materialCategory.trim().slice(0, 24) : ''
        const materialStyle =
          rec.materialStyle === 'realistic' || rec.materialStyle === 'anime'
            ? rec.materialStyle
            : undefined
        const poseSystem =
          typeof rec.poseSystem === 'string' &&
          (POSE_MATERIAL_SYSTEMS as readonly string[]).includes(rec.poseSystem)
            ? (rec.poseSystem as PoseMaterialSystem)
            : undefined
        byIndex.set(idx, {
          isNsfw,
          reason,
          assetTarget,
          materialCategory: materialCategory || undefined,
          materialStyle,
          poseSystem,
        })
      }
      for (let i = 0; i < chunk.length; i += 1) {
        const hit = byIndex.get(i)
        if (hit) {
          judgments.set(chunk[i].id, hit)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (VISION_SAFETY_BLOCK_RE.test(msg)) {
        // 上游视觉模型因内容尺度触发安全拦截：多图时拆半隔离，单图直接判为 NSFW
        if (chunk.length === 1) {
          judgments.set(chunk[0].id, {
            isNsfw: true,
            reason: '模型安全拦截',
            assetTarget: 'gallery',
          })
          return
        }
        const mid = Math.ceil(chunk.length / 2)
        await classifyChunk(chunk.slice(0, mid))
        await new Promise((r) => setTimeout(r, 1500))
        await classifyChunk(chunk.slice(mid))
        return
      }
      throw err
    }
  }

  await classifyChunk(loaded)

  const stmts: D1PreparedStatement[] = []
  const itemResults: AdminGalleryNsfwScanItemResult[] = []
  let markedNsfw = 0
  let movedToCostume = 0
  let movedToPose = 0

  for (const item of loaded) {
    const res = judgments.get(item.id)
    if (!res) continue
    const wasAlreadyNsfw = item.row.is_nsfw === 1
    const nextIsNsfw = wasAlreadyNsfw || res.isNsfw
    const shouldMoveTarget =
      (item.row.asset_target || 'gallery') === 'gallery' &&
      (res.assetTarget === 'costume' || res.assetTarget === 'pose')

    let movedTo: 'costume' | 'pose' | undefined
    let movedCategory: string | undefined

    if (shouldMoveTarget) {
      movedTo = res.assetTarget as 'costume' | 'pose'
      const contextText = `${item.title} ${item.row.prompt_text || ''}`
      let existingTags: string[] = []
      try {
        const parsedTags = JSON.parse(item.row.tags_json || '[]')
        if (Array.isArray(parsedTags)) {
          existingTags = parsedTags.filter((t): t is string => typeof t === 'string')
        }
      } catch {
        existingTags = []
      }
      const nextTags = existingTags.filter((t) => !/^(?:style|system):/i.test(t))
      if (movedTo === 'costume') {
        movedCategory = normalizeCostumeMaterialCategory(res.materialCategory, contextText)
        if (res.materialStyle) {
          nextTags.push(`style:${res.materialStyle}`)
        }
      } else {
        const poseCat = normalizePoseMaterialCategory(res.materialCategory, contextText)
        movedCategory = poseCat
        const resolvedSys = resolvePoseMaterialSystem(poseCat, res.poseSystem, contextText)
        nextTags.push(`system:${resolvedSys}`)
      }
      if (movedTo === 'costume') movedToCostume += 1
      else movedToPose += 1
      if (!wasAlreadyNsfw && nextIsNsfw) markedNsfw += 1
      stmts.push(
        env.DB.prepare(
          `UPDATE gallery_items
           SET asset_target = ?, category = ?, tags_json = ?, is_nsfw = ?, nsfw_scanned_at = ?, updated_at = ?
           WHERE id = ?`
        ).bind(
          movedTo,
          movedCategory,
          JSON.stringify(nextTags),
          nextIsNsfw ? 1 : 0,
          now,
          now,
          item.id
        )
      )
    } else if (!wasAlreadyNsfw && nextIsNsfw) {
      markedNsfw += 1
      stmts.push(
        env.DB.prepare(
          `UPDATE gallery_items SET is_nsfw = 1, nsfw_scanned_at = ?, updated_at = ? WHERE id = ?`
        ).bind(now, now, item.id)
      )
    } else {
      stmts.push(
        env.DB.prepare(`UPDATE gallery_items SET nsfw_scanned_at = ? WHERE id = ?`).bind(
          now,
          item.id
        )
      )
    }

    itemResults.push({
      id: item.id,
      title: item.title,
      isNsfw: nextIsNsfw,
      reason: res.reason || undefined,
      movedTo,
      movedCategory,
    })
  }

  for (const missingId of missingIds) {
    stmts.push(
      env.DB.prepare(`UPDATE gallery_items SET nsfw_scanned_at = ? WHERE id = ?`).bind(
        now,
        missingId
      )
    )
  }

  if (stmts.length > 0) {
    await env.DB.batch(stmts)
  }

  // 定向按作者扫描时，被迁出 gallery 的条目会从 gallery 结果集中消失，因此下一页偏移只需加留在 gallery 中的数量
  const movedCount = movedToCostume + movedToPose
  const processedCount = loaded.length + missingIds.length
  const nextAuthorOffset = authorOffset + Math.max(0, processedCount - movedCount)
  let authorRemaining = 0
  if (cleanAuthor) {
    const remRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM gallery_items
       WHERE status = 'published'
         AND asset_target = 'gallery'
         AND image_r2_key != ''
         AND (LOWER(COALESCE(x_author_handle, '')) = LOWER(?) OR LOWER(COALESCE(author_name, '')) LIKE LOWER(?))`
    )
      .bind(cleanAuthor, `%${cleanAuthor}%`)
      .first<{ cnt: number }>()
    authorRemaining = Math.max(0, Number(remRow?.cnt ?? 0) - nextAuthorOffset)
  }

  const status = await getGalleryNsfwScanStatus(env.DB)
  return {
    scanned: itemResults.length + missingIds.length,
    markedNsfw,
    movedToCostume,
    movedToPose,
    remaining: cleanAuthor ? authorRemaining : status.pendingCount,
    nextOffset: cleanAuthor ? nextAuthorOffset : undefined,
    visionModel,
    items: itemResults,
    status,
  }
}
