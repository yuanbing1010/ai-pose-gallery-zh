import {
  GALLERY_CATEGORIES,
  mergeVisionFallbackConfig,
  resolveGalleryModelBadge,
  type AiParsePostResult,
  type AiParsedGalleryWork,
  type GalleryCategory,
  type GallerySourcePlatform,
  type RawPostBundle,
  type RawPostImageInput,
} from '../shared/studio'
import { runMultiImageVisionPrompt } from './aiProviders'
import { base64ToBytes, bytesToBase64, detectImageFormat } from './crypto'
import { getPlatformConfig, resolveVisionFallbackTargets } from './db'
import {
  cleanTweetTextToPrompt,
  inferAspectRatioFromDims,
  normalizeGalleryCategory,
  parseXTweetUrl,
  type XSyncSourceRow,
} from './galleryService'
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
  "works": [
    {
      "creationKind": "t2i" | "i2i_redraw",
      "resultImageIndex": 0,
      "referenceImageIndices": [],
      "title": "简短有质感的中文作品标题（6~24字）",
      "promptSource": "original" | "ai_inferred",
      "promptOriginal": "若原帖提供提示词则填提纯后的原始提示词（保留英文或中文原貌，剔除寒暄/感叹/Prompt↓/#hashtag/n=6/水印指令）；若原帖未附提示词但图片为高质量成品图，则根据画面视觉内容反推一份可直接复现的高精度简体中文结构化提示词（120~260字，涵盖主体、姿态、穿搭、构图景别、光影氛围与画面质感），并把 promptSource 设为 ai_inferred",
      "modelName": "若可从正文、自回评论、图片标注或博主习惯中推断出该作品所用生图模型，填最具体的模型名（如 GPT Image 2.6 / GPT / Grok / Nano Banana Pro / Gemini / Seedream / Muse / Midjourney）；无法判断填空字符串",
      "category": "必须从允许分类中选一个"
    }
  ]
}

General classification rules (apply automatically to any creator or source):
1. Artwork quality gate & promptless artwork reverse-engineering (IMPORTANT):
   - Set "isValidArtPost": false ONLY when the images are NOT finished creative artworks (e.g. software/UI screenshots, error popups, parameter panels, chat screenshots, plain text announcements, low-effort memes/stickers, or empty/broken images).
   - If the post has NO written prompt (e.g. author only shared finished AI artwork, photography, or illustration without a prompt, or posted follow-up showcase images in a thread), DO NOT reject it! Keep every high-quality finished artwork image, set "promptSource": "ai_inferred", and faithfully reverse-engineer a reusable prompt in "promptOriginal" describing THAT specific image.
   - If the post DOES provide a usable prompt, set "promptSource": "original" and faithfully preserve the author's prompt without summarizing or truncating it.
   - Do NOT reject valid art/fashion/cosplay/portrait works for stylistic or maturity preferences.
2. AUTO-DETECT multi-model comparison posts (e.g. text lists "Image 1: Model A / Image 2: Model B ..."):
   - These are ALWAYS "t2i" with "referenceImageIndices": [] — NEVER treat other model outputs as reference images!
   - Check "ENABLED MODELS ON THIS SITE": output ONE separate entry in "works" for EVERY image whose model matches one of the enabled models on this site (skipping unsupported models), and record that image's model name in "modelName". If none explicitly match, keep all valid finished artwork images.
3. Distinguishing "t2i" vs "i2i_redraw" & multi-image collection (LOOK AT THE IMAGES AND LABELS!):
   - Choose "i2i_redraw" ONLY when at least one image is clearly a SOURCE REFERENCE image (original real photo, raw portrait, sketch/lineart, or explicitly labeled 原图/参考图/Before/垫图/Face Ref/Outfit Ref/Figure 1 reference) paired with the stylized/edited REDRAW result, OR when the prompt explicitly instructs editing/overlaying an uploaded photo (e.g. "在图片上方加上...", "keep the person in the photo and change..."). Never classify a standalone text-to-image scene/portrait prompt with no reference image as "i2i_redraw".
   - Choose "t2i" when multiple images are variations/outputs of the SAME prompt (e.g. n=4 / n=6 / n=9 batches, multiple poses/looks in one post, or multi-image showcases). By DEFAULT, collect ALL distinct high-quality finished artwork images (one entry in "works" per finished artwork image, up to 12 images; give each image an accurate specific title matching what is in THAT image, and set referenceImageIndices: []). Skip only obvious duplicates, broken images, or non-artwork screenshots.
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

function extractJsonObjectFromModelText(raw: string): Record<string, unknown> {
  const trimmed = raw.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : trimmed
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('多模态解析模型未返回合法的 JSON 结构')
  }
  const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1))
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
         AND COALESCE(platform, 'x') = ?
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

  const rawObj = extractJsonObjectFromModelText(aiResp.text)
  const isValidArtPost = rawObj.isValidArtPost !== false
  const skipReason = typeof rawObj.skipReason === 'string' ? rawObj.skipReason.trim().slice(0, 200) : ''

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

  for (const rw of rawWorks.slice(0, MAX_VISION_IMAGE_COUNT)) {
    if (!rw || typeof rw !== 'object') continue
    const rec = rw as Record<string, unknown>

    const rawResultIdx = typeof rec.resultImageIndex === 'number' ? Math.trunc(rec.resultImageIndex) : 0
    const resultImageIndex =
      cappedImages.length > 0
        ? Math.min(cappedImages.length - 1, Math.max(0, rawResultIdx))
        : 0

    const refIndicesRaw = Array.isArray(rec.referenceImageIndices) ? rec.referenceImageIndices : []
    const referenceImageIndices: number[] = []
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

    const creationKind: 't2i' | 'i2i_redraw' =
      referenceImageIndices.length > 0 || rec.creationKind === 'i2i_redraw'
        ? 'i2i_redraw'
        : 't2i'

    const promptOriginal = cleanTweetTextToPrompt(
      typeof rec.promptOriginal === 'string' ? rec.promptOriginal : ''
    ).slice(0, 8000)
    const promptZh =
      typeof rec.promptZh === 'string' ? rec.promptZh.trim().slice(0, 8000) : ''
    if (!promptOriginal && !promptZh) continue

    const title = (
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : bundle.title?.trim() ||
          promptOriginal.split('\n')[0]?.trim() ||
          'AI 灵感作品'
    ).slice(0, 80)

    const resultImgMeta = cappedImages[resultImageIndex]
    const category = normalizeGalleryCategory(typeof rec.category === 'string' ? rec.category : '')
    const rawModelHint = typeof rec.modelName === 'string' ? rec.modelName.trim() : ''
    const profileName = resolveProfileNameFromModelHint(rawModelHint)
    const promptSource = rec.promptSource === 'ai_inferred' ? 'ai_inferred' : 'original'
    works.push({
      creationKind,
      resultImageIndex,
      referenceImageIndices,
      title,
      promptOriginal: promptOriginal || promptZh,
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
  width?: number
  height?: number
  promptText: string
  promptZh: string
  category: GalleryCategory
  tags: string[]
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
  if (/古风|国潮|唐风|宋制|汉服|仙侠|武侠|国风|剑器|长安|水墨|丹青|旗袍|新中式|hanfu|qipao|tang dynasty/.test(combined)) {
    return '古风国潮'
  }
  if (/制服|职场|\bol\b|护士|空姐|水手服|\bjk\b|校服|女仆|兔女郎|cosplay|泳装|比基尼|狐妖|恶魔|\buniform\b|\bmaid\b|\bbunny\b|\bswimsuit\b|\bbikini\b|\bnurse\b|\bsailor\b/.test(combined)) {
    return '制服角色'
  }
  if (/抓拍|自拍|日常|居家|卧室|手机|生活感|街拍|咖啡馆|随拍|iphone|candid|selfie|casual|everyday|snapshot/.test(combined)) {
    return '日常抓拍'
  }
  return '时尚写真'
}

function stripLeadingPromptHeading(raw: string): string {
  return raw
    .replace(/^\s*(?:image\s+generation\s+prompt|prompt)\s*[:：]\s*\n*/i, '')
    .trim()
}

function buildStaticWorkEntry(
  rawObj: Record<string, unknown>,
  siteBaseUrl: string,
  siteHostSlug: string
): StaticGalleryWorkEntry | null {
  const str = (...keys: string[]) => {
    for (const k of keys) {
      const v = rawObj[k]
      if (typeof v === 'string' && v.trim()) return v.trim()
    }
    return ''
  }
  const num = (...keys: string[]) => {
    for (const k of keys) {
      const n = Number(rawObj[k])
      if (Number.isFinite(n) && n > 0) return Math.trunc(n)
    }
    return undefined
  }

  const rawSrc = str('imageUrl', 'image', 'src', 'img', 'coverUrl')
  const rawPrompt = stripLeadingPromptHeading(str('prompt', 'promptText', 'positivePrompt'))
  if (!rawSrc || !rawPrompt) return null

  const originBase = siteBaseUrl.endsWith('/') ? siteBaseUrl : `${siteBaseUrl}/`
  let imageUrl = rawSrc
  if (!/^https?:\/\//i.test(rawSrc)) {
    try {
      imageUrl = new URL(rawSrc.replace(/^\/+/, ''), originBase).toString()
    } catch {
      return null
    }
  }

  const postUrl = str('post', 'postUrl', 'sourceUrl', 'url', 'link') || originBase
  const parsedTweet = parseXTweetUrl(postUrl)
  const rawAuthorHandle = str('authorHandle', 'handle', 'author', 'creator').replace(/^@+/, '')
  const authorHandle = (parsedTweet?.handle || rawAuthorHandle || siteHostSlug).slice(0, 60)
  const rawAuthorName = str('authorName', 'displayName', 'creatorName')
  const authorName = (rawAuthorName || authorHandle).slice(0, 80)
  const srcSlug = rawSrc.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
  const externalId = parsedTweet?.tweetId
    ? `x:${parsedTweet.tweetId}:${srcSlug}`
    : `static:${siteHostSlug}:${srcSlug}`

  const width = num('width', 'w')
  const height = num('height', 'h')
  const title = str('title', 'name').slice(0, 80) || 'AI 灵感作品'
  const extraMeta = [str('alt'), str('desc', 'description')].filter(Boolean).join(' ')
  const category = mapStaticCategory(
    str('category', 'cat'),
    str('catName', 'categoryName'),
    `${title} ${extraMeta} ${rawPrompt.slice(0, 400)}`
  )

  return {
    externalId,
    tweetId: parsedTweet?.tweetId || null,
    sourcePlatform: parsedTweet ? 'x' : 'editorial',
    postUrl: parsedTweet?.canonicalUrl || postUrl,
    authorHandle,
    authorName,
    title,
    imageUrl,
    width,
    height,
    promptText: rawPrompt.slice(0, 8000),
    promptZh: '',
    category,
    tags: [],
  }
}

/**
 * 零 eval 解析公开静态作品页中的嵌入式 JS 作品数组（支持 WORKS / ITEMS / GALLERY_DATA / ARTWORKS 等常见变量名）。
 */
export function parseEmbeddedJsGalleryHtml(
  html: string,
  siteBaseUrl: string
): StaticGalleryWorkEntry[] {
  const markerMatch = html.match(
    /(?:var|let|const|window\.)\s*(?:WORKS|GALLERY_WORKS|GALLERY_DATA|ITEMS|ARTWORKS|PROMPTS)\s*=\s*\[/i
  )
  if (!markerMatch || markerMatch.index === undefined) return []

  const arrayStart = html.indexOf('[', markerMatch.index)
  if (arrayStart === -1) return []

  const siteHostSlug = new URL(siteBaseUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase() || 'site'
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

      const built = buildStaticWorkEntry(obj, siteBaseUrl, siteHostSlug)
      if (built) entries.push(built)
      continue
    }
    i += 1
  }

  return entries
}

function parseJsonGalleryFeed(text: string, siteBaseUrl: string): StaticGalleryWorkEntry[] {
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
    for (const key of ['works', 'items', 'data', 'gallery', 'prompts', 'artworks']) {
      if (Array.isArray(rec[key])) {
        list = rec[key] as unknown[]
        break
      }
    }
  }
  if (list.length === 0) return []

  const siteHostSlug = new URL(siteBaseUrl).hostname.replace(/[^a-zA-Z0-9.-]/g, '').toLowerCase() || 'site'
  const entries: StaticGalleryWorkEntry[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const built = buildStaticWorkEntry(item as Record<string, unknown>, siteBaseUrl, siteHostSlug)
    if (built) entries.push(built)
  }
  return entries
}

export async function fetchStaticSiteGalleryWorks(
  siteUrl: string,
  env: Env
): Promise<StaticGalleryWorkEntry[]> {
  const valid = validateExternalImageUrl(siteUrl)
  if (!valid) {
    throw new Error('请输入有效的公网 HTTPS 公开作品站或 JSON 数据源地址')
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
      ? parseJsonGalleryFeed(bodyText, valid.toString())
      : parseEmbeddedJsGalleryHtml(bodyText, valid.toString())

  if (works.length === 0) {
    throw new Error('未能从该地址解析出作品列表（支持标准 JSON 数据源或含作品数组的公开静态画廊页）')
  }
  return works
}
