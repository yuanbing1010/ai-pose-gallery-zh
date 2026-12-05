import {
  GALLERY_CATEGORIES,
  mergeVisionFallbackConfig,
  resolveGalleryModelBadge,
  type AiParsePostResult,
  type AiParsedGalleryWork,
  type GalleryAssetTarget,
  type GalleryCategory,
  type GalleryItemStatus,
  type GallerySourcePlatform,
  type RawPostBundle,
  type RawPostImageInput,
  type StaticSiteSyncResult,
} from '../shared/studio'
import { runMultiImageVisionPrompt } from './aiProviders'
import { base64ToBytes, bytesToBase64, detectImageFormat } from './crypto'
import { getPlatformConfig, resolveVisionFallbackTargets } from './db'
import {
  cleanTweetTextToPrompt,
  downloadExternalImageToGalleryR2,
  fetchXTweetPreview,
  findGalleryItemByImageSha256,
  inferAspectRatioFromDims,
  normalizeGalleryCategory,
  parseXTweetUrl,
  resolveAndCacheAuthorAvatar,
  storeGalleryImageToR2,
  type StoredGalleryReferenceImage,
  type XSyncSourceRow,
} from './galleryService'
import { logError } from './logger'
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
}

const AI_PARSER_SYSTEM_PROMPT = `You are a precision multimodal curator for an AI image generation prompt gallery.
You receive a raw external post consisting of:
- Main post text
- Optional author self-replies (often where the actual prompt is placed, e.g. "Prompt ↓" or "see reply")
- Optional quoted post text (someone else's post — DO NOT copy quoted text as the prompt unless the author explicitly states they used the quoted prompt)
- Numbered images [IMG_0], [IMG_1], ...
- List of AI image models enabled on this website ("ENABLED MODELS ON THIS SITE")
- Optional creator habit hints (typical patterns for this creator as a soft default — NEVER blindly override clear visual/text evidence when a specific post deviates, e.g. an edit/reference-redraw post from a normally T2I creator)

Your task is to analyze BOTH the text AND the actual visual content of every image, and output a single strict JSON object (no markdown fences, no commentary outside JSON):
{
  "isValidArtPost": true,
  "skipReason": "",
  "sharedPrompt": "可选：若本帖多张成品图共用同一份原帖提示词，只需在此处完整填写一次，下方各条 works 的 promptOriginal 留空或填 @shared 即可，避免重复输出超长文本导致截断",
  "works": [
    {
      "creationKind": "t2i" | "i2i_redraw",
      "assetTarget": "gallery" | "pose" | "costume",
      "materialCategory": "仅当 assetTarget 为 pose 或 costume 时填写精炼中文分类（姿势如：站姿/坐姿/跪蹲/躺卧/动态/双人互动/半身特写；服装如：日常穿搭/礼服裙装/制服职业/国风汉服/运动休闲/泳装私房/二次元服装）；gallery 时留空",
      "resultImageIndex": 0,
      "referenceImageIndices": [],
      "title": "简短有质感的中文作品标题（6~24字）",
      "promptSource": "original" | "ai_inferred",
      "promptOriginal": "若已填写 sharedPrompt 且本图复用该词则填 @shared；若原帖针对本图提供独立提示词则填提纯后的原始提示词（保留英文或中文原貌，剔除寒暄/感叹/Prompt↓/#hashtag/n=6/水印指令）；若原帖未附提示词但图片为高质量成品图或参考卡，则根据画面视觉内容反推一份可直接复现的高精度简体中文结构化提示词（120~240字，涵盖主体、姿态、穿搭、构图景别、光影氛围与画面质感），并把 promptSource 设为 ai_inferred",
      "modelName": "若可从正文、自回评论、图片标注或博主习惯中推断出该作品所用生图模型，填最具体的模型名（如 GPT Image / Grok Imagine / Nano Banana / Seedream / Muse / Midjourney）；无法判断填空字符串",
      "category": "必须从允许分类中选一个"
    }
  ]
}

General classification rules (apply automatically to any creator or source):
1. Artwork quality gate, text-only prompts & promptless artwork reverse-engineering (IMPORTANT):
   - Text-only prompt posts (Total images provided: 0): If the post has NO images but DOES contain a genuine, reusable AI image generation prompt (detailed visual scene/portrait/style prompt), KEEP it! Set "isValidArtPost": true, "assetTarget": "gallery", "resultImageIndex": null, "referenceImageIndices": [], "creationKind": "t2i", "promptSource": "original", and put the cleaned prompt in "promptOriginal". Set "isValidArtPost": false only if a text-only post is plain chatter/news/opinions with no reusable image generation prompt.
   - Set "isValidArtPost": false when the images are NOT high-value visual artworks or pose/costume reference cards, including:
     * software/UI screenshots, error popups, parameter panels, chat screenshots, plain text announcements, or empty/broken images;
     * infographics, educational/encyclopedia charts, timelines, algorithm/monetization/ops guides (e.g. X/Blue-check tips, traffic/engagement charts), or text-heavy knowledge posters;
     * follower-milestone thank-you/celebration posters (e.g. "4000+ followers", brand-logo banners) or standalone anniversary number graphics;
     * political/geopolitical/social satire comics, low-effort memes/stickers, or cute anthropomorphic cartoon-animal office/holiday gag illustrations (e.g. capybara/donkey/frog/hamster office-worker memes).
   - If the post has NO written prompt and the images ARE genuine high-quality visual artworks or pose/costume reference cards, keep them, set "promptSource": "ai_inferred", and reverse-engineer a reusable prompt in "promptOriginal" describing THAT specific image.
   - If the post DOES provide a usable prompt for valid artwork, set "promptSource": "original" and faithfully preserve the author's prompt without summarizing or truncating it.
   - Do NOT reject valid art/fashion/cosplay/portrait works for stylistic or maturity preferences.
   - Routing pose cards & costume cards (IMPORTANT):
     * Set "assetTarget": "pose" ONLY when the image is explicitly a POSE REFERENCE CARD / pose sheet / multi-angle pose template / stick-figure or mannequin pose chart / titled "姿势卡 / Pose Ref / Pose Sheet" intended as a reusable body pose reference.
     * Set "assetTarget": "costume" ONLY when the image is explicitly a COSTUME / OUTFIT REFERENCE CARD / clothing breakdown sheet / flatlay outfit card / character outfit turnaround / titled "服装卡 / 穿搭卡 / Outfit Ref / Costume Sheet" intended as a reusable wardrobe reference.
     * Normal finished portraits/illustrations/fashion photos (even with nice clothes or poses) MUST keep "assetTarget": "gallery".
2. AUTO-DETECT multi-model comparison posts (e.g. text lists "Image 1: Model A / Image 2: Model B ..."):
   - These are ALWAYS "t2i" with "referenceImageIndices": [] — NEVER treat other model outputs as reference images!
   - Check "ENABLED MODELS ON THIS SITE": output ONE separate entry in "works" for EVERY image whose model matches one of the enabled models on this site (skipping unsupported models), and record that image's model name in "modelName". If none explicitly match, keep all valid finished artwork images.
3. Distinguishing "t2i" vs "i2i_redraw" & multi-image collection (LOOK AT THE IMAGES AND LABELS!):
   - Choose "i2i_redraw" ONLY when at least one image is clearly a SOURCE REFERENCE image (original real photo, raw portrait, sketch/lineart, or explicitly labeled 原图/参考图/Before/垫图/Face Ref/Outfit Ref/Figure 1 reference) paired with the stylized/edited REDRAW result, OR when the prompt explicitly instructs editing/overlaying an uploaded photo (e.g. "在图片上方加上...", "keep the person in the photo and change..."). Never classify a standalone text-to-image scene/portrait prompt with no reference image as "i2i_redraw".
   - Choose "t2i" when multiple images are variations/outputs of the SAME prompt (e.g. n=4 / n=6 / n=9 batches, multiple poses/looks in one post, or multi-image showcases). By DEFAULT, collect ALL distinct high-quality finished artwork images (at most ONE entry in "works" per distinct resultImageIndex, up to 12 images; NEVER emit multiple works pointing to the same resultImageIndex even if one image is a multi-panel grid/collage; give each image an accurate specific title matching what is in THAT image, and set referenceImageIndices: []). Skip only obvious duplicates, broken images, or non-artwork screenshots.
   - NEVER put resultImageIndex inside referenceImageIndices.
4. Prompt hygiene & quoted-prompt responses:
   - If the main post explicitly directs readers to the quoted original post for the prompt (e.g. "click the original post button"), extract the clean prompt from QUOTED POST; otherwise prefer AUTHOR SELF-REPLIES or MAIN POST TEXT and never duplicate the same prompt twice.
   - Strip conversational intros/outros ("我靠！！", "绝了！！", "不要用gpt", "期待返图", "最终效果：...", hashtags, "Prompt ↓", "Image generation prompt:", model-list headings, and @mentions/thank-yous).
   - Strip batch generation flags (e.g. "n=4", "n=6", "--v 6", "--ar 3:4") and personal signature/watermark instructions when clearly an author brand overlay.
   - Keep the FULL detailed structured prompt (including Negative Prompt if present, separated by a blank line) without truncating or summarizing it.
5. Allowed categories (choose EXACT string using this strict top-down priority, no other values): ${GALLERY_CATEGORIES.join(' / ')}:
   - "动漫次元": Non-photorealistic anime, game character art, manga, cel-shaded, illustration, comic, or painterly styles.
   - "创意艺术": Surreal/concept visual art, graphic posters, typography/papercraft/porcelain/embossing/miniature/tilt-shift/tiny-planet, pixel/retro game art, experimental design, OR pure scenery/architecture/animals/food/still-life with NO human subject.
   - "古风国潮": Hanfu, Tang/Song/Ming/Qing historical attire, wuxia/xianxia, qipao/neo-Chinese, traditional Eastern classical aesthetic.
   - "制服角色": Photorealistic person wearing distinct uniform, cosplay, or themed role attire (OL/office uniform, nurse, flight attendant, school/sailor/JK uniform, maid, bunny girl, real-life cosplay, fantasy creature/character like fox spirit/demon, swimsuit/bikini).
   - "日常抓拍": Photorealistic candid everyday life, smartphone/iPhone selfie, bedroom/home casual, street candid, cafe/park casual moment, documentary travel snapshot.
   - "时尚写真": All other photorealistic human portraits (commercial editorial fashion, magazine shoot, couture/gown styling, luxury indoor portrait, studio/cinematic portrait).
6. Output valid JSON only.`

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
): Promise<{ mime: string; base64: string } | null> {
  if (img.base64 && img.base64.trim()) {
    const clean = img.base64.replace(/^data:[^;]+;base64,/, '').trim()
    try {
      const bytes = base64ToBytes(clean)
      const detected = detectImageFormat(bytes)
      if (!detected || bytes.byteLength === 0 || bytes.byteLength > MAX_VISION_IMAGE_BYTES) {
        return null
      }
      return { mime: detected.mime, base64: clean }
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
        return { mime: detected.mime, base64: bytesToBase64(bytes) }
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
): Promise<{ parserRule: string; autoPublish: boolean }> {
  const cleanHandle = (authorHandle || '').replace(/^@+/, '').trim()
  if (!cleanHandle) return { parserRule: '', autoPublish: true }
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
  if (!row) return { parserRule: '', autoPublish: true }
  return {
    parserRule: (row.parser_rule || '').trim(),
    autoPublish: row.auto_publish === 1,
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
  const targets = await resolveVisionFallbackTargets(env, visionCfg)
  if (targets.length === 0) {
    throw new Error('尚未在管理后台「图转文视觉模型」中配置可用的多模态模型，无法执行 AI 智能拆解')
  }

  const enabledModelLines = (enabledProvidersRes.results || [])
    .map((r) => PROVIDER_MODEL_ALIASES[r.provider_id] || r.provider_id)
    .filter(Boolean)

  const creatorMeta =
    bundle.parserRule && bundle.parserRule.trim()
      ? { parserRule: bundle.parserRule.trim(), autoPublish: true }
      : await lookupCreatorParserRule(env.DB, bundle.platform, bundle.authorHandle)

  const cappedImages = (bundle.images || []).slice(0, MAX_VISION_IMAGE_COUNT)
  const loadedEntries = await Promise.all(
    cappedImages.map(async (img, idx) => {
      const loaded = await loadImageForVision(img, env)
      return loaded
        ? {
            index: idx,
            mime: loaded.mime,
            base64: loaded.base64,
            alt: (img.alt || '').trim(),
            width: img.width,
            height: img.height,
          }
        : null
    })
  )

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
  promptSections.push(`MAIN POST TEXT:\n${(bundle.mainText || '').trim().slice(0, 8000)}`)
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
  const sharedPrompt = cleanTweetTextToPrompt(
    typeof rawObj.sharedPrompt === 'string' ? rawObj.sharedPrompt : ''
  ).slice(0, 8000)

  if (!isValidArtPost) {
    return {
      isValidArtPost: false,
      skipReason: skipReason || 'AI 判定该帖不含可用的生图提示词',
      works: [],
      visionModel: aiResp.visionModel,
    }
  }

  const rawWorks = Array.isArray(rawObj.works) ? rawObj.works : []
  const works: AiParsedGalleryWork[] = []
  const seenResultIndices = new Set<number>()
  const seenTextPrompts = new Set<string>()

  for (const rw of rawWorks.slice(0, MAX_VISION_IMAGE_COUNT)) {
    if (!rw || typeof rw !== 'object') continue
    const rec = rw as Record<string, unknown>

    const isTextOnly = cappedImages.length === 0 || rec.resultImageIndex === null
    let resultImageIndex: number | null = null
    if (!isTextOnly) {
      const rawResultIdx = typeof rec.resultImageIndex === 'number' ? Math.trunc(rec.resultImageIndex) : 0
      resultImageIndex = Math.min(cappedImages.length - 1, Math.max(0, rawResultIdx))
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
    const resolvedItemPrompt =
      !rawItemPrompt || /^@?shared$/i.test(rawItemPrompt) ? sharedPrompt : rawItemPrompt
    const promptOriginal = cleanTweetTextToPrompt(resolvedItemPrompt).slice(0, 8000)
    const promptZh =
      typeof rec.promptZh === 'string' ? rec.promptZh.trim().slice(0, 8000) : ''
    const finalPrompt = promptOriginal || promptZh
    if (!finalPrompt) continue
    if (resultImageIndex === null) {
      const dedupKey = finalPrompt.slice(0, 180).toLowerCase()
      if (seenTextPrompts.has(dedupKey)) continue
      seenTextPrompts.add(dedupKey)
    }

    const title = (
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : bundle.title?.trim() ||
          promptOriginal.split('\n')[0]?.trim() ||
          'AI 灵感作品'
    ).slice(0, 80)

    const resultImgMeta = resultImageIndex !== null ? cappedImages[resultImageIndex] : undefined
    const assetTarget: GalleryAssetTarget =
      resultImageIndex !== null && (rec.assetTarget === 'pose' || rec.assetTarget === 'costume')
        ? rec.assetTarget
        : 'gallery'
    const materialCategory =
      assetTarget !== 'gallery' && typeof rec.materialCategory === 'string'
        ? rec.materialCategory.trim().slice(0, 24)
        : ''
    const category = normalizeGalleryCategory(typeof rec.category === 'string' ? rec.category : '')
    const rawModelHint = typeof rec.modelName === 'string' ? rec.modelName.trim() : ''
    const profileName = resolveProfileNameFromModelHint(rawModelHint)
    const promptSource =
      resultImageIndex === null
        ? 'original'
        : rec.promptSource === 'ai_inferred'
          ? 'ai_inferred'
          : 'original'
    works.push({
      creationKind,
      assetTarget,
      materialCategory: materialCategory || undefined,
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
    })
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
  const targets = await resolveVisionFallbackTargets(options.env, visionCfg)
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
  promptSource: 'original' | 'ai_inferred'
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
  const promptSource: 'original' | 'ai_inferred' = rawPrompt ? 'original' : 'ai_inferred'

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
  const res = await devProxyAwareFetch(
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
  return null
}

export async function syncStaticSiteGallerySource(
  env: Env,
  options: {
    siteUrl: string
    sourceId?: string | null
    limit?: number
    aiInferCap?: number
    publishNow?: boolean
    isFeatured?: boolean
    reviewedBy?: string | null
    allowEmptyPrompt?: boolean
    defaultAuthorName?: string
    excludeExternalIds?: string[]
  }
): Promise<StaticSiteSyncResult> {
  const siteUrl = options.siteUrl.trim()
  const limit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 20)))
  const aiInferCap =
    typeof options.aiInferCap === 'number' && options.aiInferCap > 0
      ? Math.trunc(options.aiInferCap)
      : limit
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

  // 在单轮内限制总量与 AI 反推次数，避免单次 Worker 定时触发超时
  const batch: StaticGalleryWorkEntry[] = []
  let aiInferredInBatch = 0
  for (const entry of pendingEntries) {
    if (batch.length >= limit) break
    if (!entry.promptText && !entry.noteApiUrl) {
      if (aiInferredInBatch >= aiInferCap) continue
      aiInferredInBatch += 1
    }
    batch.push(entry)
  }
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
  // 无视觉反推条目启用 5 并发（贴合 Cloudflare Workers 6 并发连接限制），大幅加速大批量图库冷启动
  const concurrency = aiInferredInBatch > 0 ? 1 : Math.min(5, Math.max(1, batch.length))

  const processEntry = async (entry: StaticGalleryWorkEntry) => {
    const itemId = crypto.randomUUID()
    let uploadedKey: string | null = null
    const uploadedRefKeys: string[] = []
    try {
      let effectiveImageUrl = entry.imageUrl
      let promptText = entry.promptText
      let promptSource: 'original' | 'ai_inferred' = entry.promptSource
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

      let stored: { r2Key: string; mime: string; bytes: number; sha256: string } | null = null
      if (effectiveImageUrl) {
        try {
          stored = await downloadExternalImageToGalleryR2(effectiveImageUrl, itemId, env)
          uploadedKey = stored.r2Key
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
        const r2Obj = await env.BUCKET.get(stored.r2Key)
        if (!r2Obj) {
          throw new Error('无法读取已转存图片以执行 AI 提示词反推')
        }
        const imgBytes = new Uint8Array(await r2Obj.arrayBuffer())
        const inferred = await inferPromptFromGalleryImage({
          imageBase64: bytesToBase64(imgBytes),
          imageMime: stored.mime,
          includeOriginalPrompt: false,
          title: entry.title,
          env,
        })
        promptText = inferred.prompt.trim().slice(0, 8000)
        if (!promptText) {
          throw new Error('AI 反推提示词为空')
        }
        promptSource = 'ai_inferred'
        if (category === '时尚写真') {
          category = mapStaticCategory('', '', `${entry.title} ${promptText.slice(0, 400)}`)
        }
      }

      const aspectRatio = inferAspectRatioFromDims(entry.width, entry.height)
      const normalizedCategory = normalizeGalleryCategory(category)
      const creationKind =
        storedRefs.length > 0 || entry.hintedCreationKind === 'i2i_redraw' ? 'i2i_redraw' : 't2i'
      const normalizedTags = entry.tags.filter(Boolean).slice(0, 6)
      await env.DB.prepare(
        `INSERT INTO gallery_items (
          id, source_type, creation_kind, source_platform, status, author_name,
          x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
          external_id, external_url, reference_images_json,
          title, prompt_text, prompt_zh, prompt_public, prompt_source,
          aspect_ratio, width, height, profile_name,
          image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
          tags_json, category, is_featured,
          reviewed_by, reviewed_at, created_at, updated_at, published_at, shuffle_key
        ) VALUES (?, 'x_sync', ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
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
          entry.width ?? null,
          entry.height ?? null,
          entry.profileName || noteModelHint || tweetMeta?.profileName || null,
          stored?.r2Key ?? '',
          stored?.r2Key ?? '',
          stored?.mime ?? '',
          stored?.bytes ?? 0,
          stored?.sha256 ?? null,
          JSON.stringify(normalizedTags),
          normalizedCategory,
          isFeatured ? 1 : 0,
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

/** Worker 定时任务：按站点轮转增量同步已启用的公开作品站（单轮只排空 1 个有积压站点，避免撞 Worker 子请求上限） */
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
        limit: 50,
        aiInferCap: 8,
        publishNow: src.auto_publish === 1,
        allowEmptyPrompt: true,
        defaultAuthorName: src.display_name || undefined,
      })
      // 若本站点实际发生了同步（或仍有积压），结束本轮把子请求预算留给下一个 5 分钟轮转其他站点
      if (result.created > 0 || result.failed > 0 || result.remaining > 0) {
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
