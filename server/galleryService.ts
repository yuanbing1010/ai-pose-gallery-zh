import {
  GALLERY_CATEGORIES,
  normalizeCostumeMaterialCategory,
  normalizePoseMaterialCategory,
  type GalleryAssetTarget,
  type GalleryCreationKind,
  type GalleryItemDTO,
  type GalleryItemSourceType,
  type GalleryItemStatus,
  type GalleryPromptSource,
  type GalleryPublicRecipeRef,
  type GalleryReferenceImageDTO,
  type GallerySourcePlatform,
  type GenerationSnapshot,
  type ParsedExternalPostPreview,
  type ParsedXTweetPreview,
  type StudioAspectRatio,
  type XSyncSourceDTO,
} from '../shared/studio'
import { base64ToBytes, decryptSecret, detectImageFormat, encryptSecret, timingSafeEqualText } from './crypto'
import { deleteThumbIfExists } from './thumbnail'
import type { Env } from './types'
import { devProxyAwareFetch, safeExternalFetch } from './upstreamFetch'
import { readResponseBodyWithLimit, readResponseTextWithLimit, validateExternalImageUrl } from './validation'

export interface StoredGalleryReferenceImage {
  r2Key: string
  width?: number | null
  height?: number | null
  label?: string
}

export interface GalleryItemRow {
  id: string
  asset_target?: GalleryAssetTarget | null
  source_type: 'user_t2i' | 'user_recipe' | 'x_sync'
  creation_kind?: GalleryCreationKind | null
  source_platform?: GallerySourcePlatform | null
  status: GalleryItemStatus
  author_user_id: string | null
  author_name: string
  source_job_id: string | null
  x_tweet_id: string | null
  x_author_handle: string | null
  x_author_name: string | null
  x_author_avatar: string | null
  x_tweet_url: string | null
  external_id?: string | null
  external_url?: string | null
  title: string
  prompt_text: string
  prompt_zh: string
  prompt_public: number
  prompt_source?: GalleryPromptSource | null
  recipe_public_json: string | null
  reference_images_json?: string | null
  aspect_ratio: string
  width: number | null
  height: number | null
  profile_name: string | null
  style_preset: string
  image_r2_key: string
  thumb_r2_key: string | null
  image_mime: string
  image_bytes: number
  tags_json: string
  category: string
  like_count: number
  bookmark_count: number
  comment_count: number
  remix_count: number
  is_featured: number
  is_nsfw?: number | null
  review_note: string
  reviewed_by: string | null
  reviewed_at: number | null
  created_at: number
  updated_at: number
  published_at: number | null
}

export interface XSyncSourceRow {
  id: string
  platform?: 'x' | 'linux_do' | 'static_site' | null
  handle: string
  display_name: string
  source_url?: string | null
  parser_rule?: string | null
  auto_publish: number
  default_nsfw?: number | null
  enabled: number
  note: string
  last_tweet_id: string | null
  oldest_tweet_id?: string | null
  backfill_done?: number | null
  last_synced_at: number | null
  last_error: string | null
  created_at: number
  updated_at: number
}

const VALID_RATIOS = new Set<StudioAspectRatio>(['3:4', '1:1', '4:3', '9:16', '16:9'])
const VALID_CATEGORIES = new Set<string>(GALLERY_CATEGORIES)
const MAX_INGEST_IMAGE_BYTES = 18 * 1024 * 1024

const GALLERY_INGEST_KEY_SETTING = 'gallery_ingest_key'

function generateRandomIngestKey(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `cd_ingest_${hex}`
}

/** 读取或自动生成并加密保存画廊采集密钥（已轮换的 D1 托管密钥优先，未轮换时回退环境变量 GALLERY_INGEST_KEY） */
export async function getOrCreateGalleryIngestKey(
  env: Env,
  options: { rotate?: boolean; createIfMissing?: boolean } = {}
): Promise<{ key: string; source: 'env' | 'db' | 'none' }> {
  if (!options.rotate) {
    const row = await env.DB.prepare(
      `SELECT value_json FROM system_settings WHERE key = ? LIMIT 1`
    )
      .bind(GALLERY_INGEST_KEY_SETTING)
      .first<{ value_json: string }>()
    if (row?.value_json) {
      try {
        const parsed = JSON.parse(row.value_json) as { encrypted?: string }
        if (parsed?.encrypted) {
          const plain = await decryptSecret(parsed.encrypted, env.APP_ENCRYPTION_KEY)
          if (plain.trim()) {
            return { key: plain.trim(), source: 'db' }
          }
        }
      } catch {
        // ignore corrupted row and fallback/regenerate below
      }
    }

    const envKey = (env.GALLERY_INGEST_KEY || '').trim()
    if (envKey) {
      return { key: envKey, source: 'env' }
    }
  }

  if (options.createIfMissing === false) {
    return { key: '', source: 'none' }
  }

  const nextKey = generateRandomIngestKey()
  const encrypted = await encryptSecret(nextKey, env.APP_ENCRYPTION_KEY)
  await env.DB.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  )
    .bind(GALLERY_INGEST_KEY_SETTING, JSON.stringify({ encrypted }), Date.now())
    .run()

  return { key: nextKey, source: 'db' }
}

/** 校验画廊采集请求密钥（以当前生效密钥为准；一旦在后台轮换为 D1 密钥，旧环境变量密钥立即失效） */
export async function verifyGalleryIngestKey(env: Env, suppliedKey: string): Promise<boolean> {
  const clean = suppliedKey.trim()
  if (!clean) return false
  const active = await getOrCreateGalleryIngestKey(env, { createIfMissing: false })
  if (active.key && (await timingSafeEqualText(clean, active.key))) {
    return true
  }
  return false
}

const NSFW_TEXT_PATTERN =
  /(?:nsfw|\b(?:lingerie|bikini|swimsuit|panties|erotic|boudoir|topless|hentai|bdsm|bondage|upskirt|ahegao|nipple|naked|cleavage|sideboob|underboob|bunny\s*girl|playboy\s*bunny|garter\s*belt)\b|情趣|全裸|半裸|裸体|露点|乳头|露胸|露乳|乳沟|事业线|爆乳|巨乳|走光|浴巾|内衣|文胸|内裤|吊带袜|丁字裤|比基尼|泳装|泳衣|兔女郎|私房|束缚|调教|情色|色情|肉欲|色孽|性自由|バスタオル|水着|下着|ランジェリー|ビキニ|パンティ|ブラジャー|谷間)/i

/** 基于标题、提示词与标签的明确 NSFW 关键词检测（供采集入库兜底，与历史迁移规则一致） */
export function detectGalleryNsfwFromText(text: string | null | undefined): boolean {
  if (!text) return false
  return NSFW_TEXT_PATTERN.test(text)
}

export function normalizeGalleryAspectRatio(raw?: string | null): StudioAspectRatio {
  if (raw && VALID_RATIOS.has(raw as StudioAspectRatio)) {
    return raw as StudioAspectRatio
  }
  return '3:4'
}

export function inferAspectRatioFromDims(width?: number, height?: number): StudioAspectRatio {
  if (!width || !height || width <= 0 || height <= 0) return '3:4'
  const r = width / height
  const candidates: Array<{ ratio: StudioAspectRatio; val: number }> = [
    { ratio: '1:1', val: 1 },
    { ratio: '3:4', val: 3 / 4 },
    { ratio: '4:3', val: 4 / 3 },
    { ratio: '9:16', val: 9 / 16 },
    { ratio: '16:9', val: 16 / 9 },
  ]
  let best = candidates[0]
  let bestDiff = Math.abs(r - best.val)
  for (const c of candidates.slice(1)) {
    const diff = Math.abs(r - c.val)
    if (diff < bestDiff) {
      best = c
      bestDiff = diff
    }
  }
  return best.ratio
}

const LEGACY_CATEGORY_MAP: Record<string, string> = {
  写实人像: '时尚写真',
  时尚穿搭: '时尚写真',
  光影氛围: '时尚写真',
  二次元: '动漫次元',
  场景建筑: '创意艺术',
  风景静物: '创意艺术',
  其他: '创意艺术',
}

export function normalizeGalleryCategory(raw?: string | null): string {
  const clean = (raw || '').trim()
  if (clean && VALID_CATEGORIES.has(clean)) return clean
  if (clean && LEGACY_CATEGORY_MAP[clean]) return LEGACY_CATEGORY_MAP[clean]
  return '时尚写真'
}

/** 按入库去向规范化分类：画廊收敛至 6 大类，服装库/姿势库均严格收敛至既有正交分类表 */
export function normalizeCategoryForAssetTarget(
  assetTarget: GalleryAssetTarget,
  raw?: string | null,
  contextText?: string | null
): string {
  if (assetTarget === 'gallery') return normalizeGalleryCategory(raw)
  if (assetTarget === 'costume') return normalizeCostumeMaterialCategory(raw, contextText)
  return normalizePoseMaterialCategory(raw, contextText)
}

/** 构造与 mapGalleryItemRow 一致的 SQL 作品类型条件（零迁移按原词存在性区分文生图与纯图参考） */
export function buildGalleryKindFilterSql(rawKind: string): {
  clause: string
  binds: string[]
} | null {
  const hasPublicOriginalPromptSql =
    "(COALESCE(prompt_source, 'original') = 'original' AND (TRIM(COALESCE(prompt_text, '')) != '' OR TRIM(COALESCE(prompt_zh, '')) != '') AND (source_type != 'user_t2i' OR prompt_public = 1))"
  if (rawKind === 'visual_ref') {
    return {
      clause: `(creation_kind = 't2i' AND source_type != 'user_recipe' AND NOT ${hasPublicOriginalPromptSql})`,
      binds: [],
    }
  }
  if (rawKind === 't2i') {
    return {
      clause: `(creation_kind = 't2i' AND source_type != 'user_recipe' AND ${hasPublicOriginalPromptSql})`,
      binds: [],
    }
  }
  if (rawKind === 'i2i_redraw' || rawKind === 'recipe') {
    return { clause: `creation_kind = ?`, binds: [rawKind] }
  }
  return null
}

/** 构造与 normalizeGalleryCategory 完全一致的 SQL 分类条件（兼容历史旧分类与默认回退项） */
export function buildGalleryCategoryFilterSql(rawCategory: string): {
  clause: string
  binds: string[]
} {
  const canonical = normalizeGalleryCategory(rawCategory)
  if (canonical === '时尚写真') {
    const otherValues: string[] = []
    for (const cat of VALID_CATEGORIES) {
      if (cat !== '时尚写真') otherValues.push(cat)
    }
    for (const [legacy, target] of Object.entries(LEGACY_CATEGORY_MAP)) {
      if (target !== '时尚写真') otherValues.push(legacy)
    }
    const placeholders = otherValues.map(() => '?').join(', ')
    return {
      clause: `(category IS NULL OR category NOT IN (${placeholders}))`,
      binds: otherValues,
    }
  }
  const matches = [canonical]
  for (const [legacy, target] of Object.entries(LEGACY_CATEGORY_MAP)) {
    if (target === canonical) matches.push(legacy)
  }
  if (matches.length === 1) {
    return { clause: `category = ?`, binds: matches }
  }
  const placeholders = matches.map(() => '?').join(', ')
  return { clause: `category IN (${placeholders})`, binds: matches }
}

export function toGalleryMediaUrl(r2Key: string | null | undefined): string {
  if (!r2Key) return ''
  const filename = r2Key.replace(/^gallery\/public\//, '')
  return `/api/gallery/media/${encodeURIComponent(filename)}`
}

export function toGalleryThumbUrl(r2Key: string | null | undefined): string {
  if (!r2Key) return ''
  const filename = r2Key.replace(/^gallery\/public\//, '')
  if (!filename || filename.includes('/')) {
    return toGalleryMediaUrl(r2Key)
  }
  return `/api/gallery/thumb/${encodeURIComponent(filename)}`
}

export function parseStoredReferenceImages(rawJson: string | null | undefined): StoredGalleryReferenceImage[] {
  if (!rawJson) return []
  try {
    const parsed = JSON.parse(rawJson)
    if (!Array.isArray(parsed)) return []
    const out: StoredGalleryReferenceImage[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const r2Key = typeof rec.r2Key === 'string' ? rec.r2Key.trim() : ''
      if (!r2Key) continue
      out.push({
        r2Key,
        width: typeof rec.width === 'number' && Number.isFinite(rec.width) ? rec.width : null,
        height: typeof rec.height === 'number' && Number.isFinite(rec.height) ? rec.height : null,
        label: typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 40) : undefined,
      })
      if (out.length >= 4) break
    }
    return out
  } catch {
    return []
  }
}

export async function deleteGalleryReferenceImagesFromR2(
  rawJson: string | null | undefined,
  bucket: R2Bucket
): Promise<void> {
  const refs = parseStoredReferenceImages(rawJson)
  for (const ref of refs) {
    if (ref.r2Key) {
      await bucket.delete(ref.r2Key).catch(() => {})
      await deleteThumbIfExists(bucket, ref.r2Key)
    }
  }
}

export function mapGalleryItemRow(
  row: GalleryItemRow,
  options: { viewerUserId?: string | null; isAdmin?: boolean; exposeInferredPrompt?: boolean } = {}
): GalleryItemDTO {
  const isOwner = Boolean(options.viewerUserId && row.author_user_id === options.viewerUserId)
  const isAdmin = Boolean(options.isAdmin)
  const promptPublic = row.prompt_public === 1

  const sourcePlatform: GallerySourcePlatform =
    row.source_platform === 'x' ||
    row.source_platform === 'linux_do' ||
    row.source_platform === 'editorial' ||
    row.source_platform === 'community'
      ? row.source_platform
      : row.source_type === 'x_sync'
        ? 'x'
        : 'community'

  const effectiveSourceType: GalleryItemSourceType =
    sourcePlatform === 'linux_do' ? 'linux_do' : row.source_type

  const storedRefs = parseStoredReferenceImages(row.reference_images_json)
  const referenceImages: GalleryReferenceImageDTO[] = storedRefs.map((ref) => ({
    r2Key: ref.r2Key,
    url: toGalleryMediaUrl(ref.r2Key),
    thumbUrl: toGalleryThumbUrl(ref.r2Key),
    width: ref.width ?? null,
    height: ref.height ?? null,
    label: ref.label,
  }))

  const rawCreationKind: 't2i' | 'i2i_redraw' | 'recipe' =
    row.creation_kind === 't2i' ||
    row.creation_kind === 'i2i_redraw' ||
    row.creation_kind === 'recipe'
      ? row.creation_kind
      : row.source_type === 'user_recipe'
        ? 'recipe'
        : referenceImages.length > 0
          ? 'i2i_redraw'
          : 't2i'

  const hasPublicOriginalPrompt =
    row.prompt_source !== 'ai_inferred' &&
    row.prompt_source !== 'none' &&
    Boolean((row.prompt_text || row.prompt_zh || '').trim()) &&
    (row.source_type !== 'user_t2i' || promptPublic)

  const creationKind: GalleryCreationKind =
    rawCreationKind === 't2i' && !hasPublicOriginalPrompt ? 'visual_ref' : rawCreationKind

  // 严格遵守安全边界：user_recipe 绝不暴露内部编译指令；ai_inferred 仅留库作搜索索引，用户端不对外展示
  const hideInferredPrompt = row.prompt_source === 'ai_inferred' && !options.exposeInferredPrompt
  const canExposePrompt =
    !hideInferredPrompt &&
    (row.source_type === 'x_sync' ||
      sourcePlatform === 'linux_do' ||
      sourcePlatform === 'x' ||
      (row.source_type === 'user_t2i' && (promptPublic || isOwner || isAdmin)))

  // 标签功能已废弃，统一返回空数组
  const tags: string[] = []

  let recipePublic: GalleryPublicRecipeRef | null = null
  if (row.recipe_public_json) {
    try {
      recipePublic = JSON.parse(row.recipe_public_json) as GalleryPublicRecipeRef
    } catch {
      recipePublic = null
    }
  }

  const externalUrl = row.external_url || row.x_tweet_url || null
  const externalId =
    row.external_id ||
    (row.x_tweet_id ? `${sourcePlatform === 'linux_do' ? 'linux_do' : 'x'}:${row.x_tweet_id}` : null)

  const assetTarget: GalleryAssetTarget =
    row.asset_target === 'pose' || row.asset_target === 'costume' ? row.asset_target : 'gallery'

  return {
    id: row.id,
    assetTarget,
    sourceType: effectiveSourceType,
    creationKind,
    sourcePlatform,
    status: row.status,
    authorUserId: isAdmin || isOwner ? row.author_user_id : undefined,
    authorName:
      sourcePlatform === 'linux_do'
        ? row.x_author_name || row.author_name || (row.x_author_handle ? `@${row.x_author_handle}` : '社区创作者')
        : row.source_type === 'x_sync'
          ? row.x_author_name || (row.x_author_handle ? `@${row.x_author_handle}` : '外部创作者')
          : row.author_name || '站内创作者',
    sourceJobId: isAdmin || isOwner ? row.source_job_id : undefined,
    xTweetId: row.x_tweet_id,
    xAuthorHandle: row.x_author_handle,
    xAuthorName: row.x_author_name,
    xAuthorAvatar: row.x_author_avatar,
    xTweetUrl: externalUrl,
    externalId,
    externalUrl,
    title: row.title || '',
    promptText: canExposePrompt ? row.prompt_text || '' : '',
    // 已有原始提示词时不对外返回 prompt_zh（早期同步源曾将中文宣传语/摘要写入该列）
    promptZh: canExposePrompt && !row.prompt_text?.trim() ? row.prompt_zh || '' : '',
    promptPublic,
    promptSource: hideInferredPrompt
      ? 'none'
      : row.prompt_source === 'ai_inferred' || row.prompt_source === 'none'
        ? row.prompt_source
        : (row.prompt_text || row.prompt_zh || '').trim()
          ? 'original'
          : 'none',
    recipePublic,
    referenceImages,
    aspectRatio: normalizeGalleryAspectRatio(row.aspect_ratio),
    width: row.width,
    height: row.height,
    profileName: row.profile_name || null,
    stylePreset: row.style_preset || 'none',
    imageUrl: toGalleryMediaUrl(row.image_r2_key),
    thumbUrl:
      row.thumb_r2_key && row.thumb_r2_key !== row.image_r2_key
        ? toGalleryMediaUrl(row.thumb_r2_key)
        : toGalleryThumbUrl(row.image_r2_key),
    imageMime: row.image_mime || 'image/webp',
    imageBytes: Number(row.image_bytes || 0),
    tags,
    category: normalizeCategoryForAssetTarget(assetTarget, row.category),
    likeCount: Number(row.like_count || 0),
    bookmarkCount: Number(row.bookmark_count || 0),
    commentCount: Number(row.comment_count || 0),
    remixCount: Number(row.remix_count || 0),
    isFeatured: row.is_featured === 1,
    isNsfw: row.is_nsfw === 1,
    ...(isAdmin || isOwner
      ? {
          reviewNote: row.review_note || '',
          reviewedAt: row.reviewed_at ?? null,
        }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at ?? null,
  }
}

export function mapXSyncSourceRow(row: XSyncSourceRow): XSyncSourceDTO {
  const platform =
    row.platform === 'linux_do' || row.platform === 'static_site' ? row.platform : 'x'
  return {
    id: row.id,
    platform,
    handle: row.handle,
    displayName: row.display_name || (platform === 'x' ? `@${row.handle}` : row.handle),
    sourceUrl: row.source_url || '',
    parserRule: row.parser_rule || '',
    autoPublish: row.auto_publish === 1,
    defaultNsfw: row.default_nsfw === 1,
    enabled: row.enabled === 1,
    note: row.note || '',
    lastTweetId: row.last_tweet_id,
    oldestTweetId: row.oldest_tweet_id ?? null,
    backfillDone: row.backfill_done === 1,
    lastSyncedAt: row.last_synced_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * 将用户的配方快照脱敏为可安全公开到画廊的配方引用：
 * - 绝不包含系统编译后的 prompt
 * - 绝不包含用户私有上传图片（source === 'upload' 或含 r2Key）
 */
export function buildSanitizedPublicRecipe(snapshot: GenerationSnapshot): GalleryPublicRecipeRef {
  const recipe = snapshot.recipe || { portrait: null, costume: null, pose: null }
  let hasPrivateUploads = false

  const isPrivateItem = (item: { source?: string; r2Key?: string } | null | undefined) =>
    Boolean(item && (item.source === 'upload' || item.r2Key))

  const pose =
    recipe.pose && !isPrivateItem(recipe.pose)
      ? {
          id: recipe.pose.id,
          name: recipe.pose.姿势名称 || recipe.pose.分类 || '动作姿势',
          thumb: recipe.pose.缩略图 || recipe.pose.原图 || '',
          item: recipe.pose,
        }
      : null
  if (isPrivateItem(recipe.pose)) hasPrivateUploads = true

  const costume =
    recipe.costume && !isPrivateItem(recipe.costume)
      ? {
          id: recipe.costume.id,
          name: recipe.costume.服装名称 || recipe.costume.分类 || '服装穿搭',
          thumb: recipe.costume.缩略图 || recipe.costume.原图 || '',
          item: recipe.costume,
        }
      : null
  if (isPrivateItem(recipe.costume)) hasPrivateUploads = true

  const portrait =
    recipe.portrait && !isPrivateItem(recipe.portrait)
      ? {
          id: recipe.portrait.id,
          name: recipe.portrait.发型名称 || recipe.portrait.标题 || '人像参考',
          thumb: recipe.portrait.缩略图 || recipe.portrait.原图 || '',
          item: recipe.portrait,
        }
      : null
  if (isPrivateItem(recipe.portrait)) hasPrivateUploads = true

  if (Array.isArray(recipe.extraImages) && recipe.extraImages.length > 0) {
    hasPrivateUploads = true
  }

  return {
    pose,
    costume,
    portrait,
    stylePreset: snapshot.stylePreset || 'none',
    sceneNote: (snapshot.sceneNote || '').trim() || undefined,
    hasPrivateUploads,
  }
}

/** 从 X/Twitter 链接中提取 tweetId 与可选 handle */
export function parseXTweetUrl(rawUrl: string): {
  tweetId: string
  handle: string | null
  canonicalUrl: string
} | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  if (/^\d{10,25}$/.test(trimmed)) {
    return {
      tweetId: trimmed,
      handle: null,
      canonicalUrl: `https://x.com/i/status/${trimmed}`,
    }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (
    host !== 'x.com' &&
    host !== 'twitter.com' &&
    host !== 'mobile.twitter.com' &&
    host !== 'mobile.x.com' &&
    host !== 'fxtwitter.com' &&
    host !== 'vxtwitter.com'
  ) {
    return null
  }
  const match = parsed.pathname.match(/^\/([^/]+)\/status(?:es)?\/(\d{10,25})/i)
  if (!match) return null
  const rawHandle = match[1]
  const handle = rawHandle && rawHandle.toLowerCase() !== 'i' ? rawHandle : null
  const tweetId = match[2]
  return {
    tweetId,
    handle,
    canonicalUrl: handle
      ? `https://x.com/${handle}/status/${tweetId}`
      : `https://x.com/i/status/${tweetId}`,
  }
}

/** 轻量清洗推文文本：解码常见 HTML 实体、去除 t.co 短链与多余空行 */
export function cleanTweetTextToPrompt(rawText: string): string {
  return rawText
    .replace(/&#x20;|&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/https?:\/\/t\.co\/\S+/gi, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 通过 fxtwitter 公共只读接口抓取单条 X 推文元信息与配图列表（用于管理员一键导入） */
export async function fetchXTweetPreview(
  rawUrl: string,
  env: Env
): Promise<ParsedXTweetPreview> {
  const parsed = parseXTweetUrl(rawUrl)
  if (!parsed) {
    throw new Error('请输入有效的 X / Twitter 推文链接（例如 https://x.com/user/status/123456...）')
  }

  const endpoint = parsed.handle
    ? `https://api.fxtwitter.com/${encodeURIComponent(parsed.handle)}/status/${parsed.tweetId}`
    : `https://api.fxtwitter.com/status/${parsed.tweetId}`

  const res = await devProxyAwareFetch(
    endpoint,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ai-pose-gallery-zh/2.0',
      },
      signal: AbortSignal.timeout(18_000),
    },
    env,
    18_000
  )

  if (!res.ok) {
    throw new Error(`抓取 X 推文失败（HTTP ${res.status}），可稍后重试或手动填写提示词与图片链接`)
  }

  const rawJsonText = await readResponseTextWithLimit(res, 1_048_576)
  const data = JSON.parse(rawJsonText) as {
    code?: number
    message?: string
    tweet?: {
      id?: string
      url?: string
      text?: string
      author?: {
        name?: string
        screen_name?: string
        avatar_url?: string
      }
      media?: {
        photos?: Array<{ url?: string; width?: number; height?: number }>
        all?: Array<{ type?: string; url?: string; width?: number; height?: number }>
      }
    }
  }

  const tweet = data?.tweet
  if (!tweet) {
    throw new Error(data?.message || '未解析到该推文内容，请确认推文为公开状态')
  }

  const photosRaw =
    Array.isArray(tweet.media?.photos) && tweet.media!.photos.length > 0
      ? tweet.media!.photos
      : Array.isArray(tweet.media?.all)
        ? tweet.media!.all.filter((m) => m.type === 'photo' && m.url)
        : []

  const images = photosRaw
    .filter((p): p is { url: string; width?: number; height?: number } => Boolean(p?.url))
    .map((p) => ({
      url: p.url,
      width: typeof p.width === 'number' ? p.width : undefined,
      height: typeof p.height === 'number' ? p.height : undefined,
    }))

  const authorHandle = (tweet.author?.screen_name || parsed.handle || '').replace(/^@+/, '')
  const authorName = tweet.author?.name || (authorHandle ? `@${authorHandle}` : 'X 博主')
  const rawText = (tweet.text || '').trim()
  const suggestedPrompt = cleanTweetTextToPrompt(rawText)
  const firstLine = suggestedPrompt.split('\n')[0]?.trim() || ''
  const suggestedTitle = firstLine
    ? `${firstLine.slice(0, 36)}${firstLine.length > 36 ? '…' : ''}`
    : `${authorName} 提示词作品`
  const firstImg = images[0]
  const suggestedAspectRatio = inferAspectRatioFromDims(firstImg?.width, firstImg?.height)

  const existing = await env.DB.prepare(
    `SELECT id FROM gallery_items WHERE x_tweet_id = ? LIMIT 1`
  )
    .bind(parsed.tweetId)
    .first<{ id: string }>()

  return {
    tweetId: parsed.tweetId,
    tweetUrl: authorHandle
      ? `https://x.com/${authorHandle}/status/${parsed.tweetId}`
      : parsed.canonicalUrl,
    authorHandle,
    authorName,
    authorAvatar: tweet.author?.avatar_url || null,
    rawText,
    suggestedPrompt,
    suggestedTitle,
    images,
    suggestedAspectRatio,
    alreadyExists: Boolean(existing),
  }
}

async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function findGalleryItemByImageSha256(
  db: D1Database,
  sha256: string
): Promise<{ id: string } | null> {
  if (!sha256) return null
  return db
    .prepare(`SELECT id FROM gallery_items WHERE image_sha256 = ? LIMIT 1`)
    .bind(sha256)
    .first<{ id: string }>()
}

/** 下载公网安全 HTTPS 图片（防 SSRF + 魔数校验）并存入 R2 公共画廊前缀 */
export async function downloadExternalImageToGalleryR2(
  imageUrl: string,
  itemId: string,
  env: Env
): Promise<{ r2Key: string; mime: string; bytes: number; sha256: string }> {
  const validUrl = validateExternalImageUrl(imageUrl)
  if (!validUrl) {
    throw new Error('图片地址无效，仅允许公网 HTTPS 图片链接')
  }

  const res = await safeExternalFetch(
    validUrl.toString(),
    {
      method: 'GET',
      headers: {
        Accept: 'image/*,*/*;q=0.8',
        'User-Agent': 'ai-pose-gallery-zh/2.0',
      },
      signal: AbortSignal.timeout(25_000),
    },
    env,
    25_000
  )

  if (!res.ok) {
    throw new Error(`下载外部图片失败（HTTP ${res.status}）`)
  }

  const bytes = await readResponseBodyWithLimit(res, MAX_INGEST_IMAGE_BYTES)
  if (bytes.byteLength === 0) {
    throw new Error('外部图片体积为空或超过 18MB 限制')
  }

  const detected = detectImageFormat(bytes)
  if (!detected) {
    throw new Error('下载的文件不是有效的 PNG / JPEG / WebP / GIF 图片')
  }

  const sha256 = await sha256HexBytes(bytes)
  const r2Key = `gallery/public/${itemId}.${detected.ext}`
  await env.BUCKET.put(r2Key, bytes, {
    httpMetadata: { contentType: detected.mime },
    customMetadata: { galleryItemId: itemId, source: 'external_ingest', sha256 },
  })

  return {
    r2Key,
    mime: detected.mime,
    bytes: bytes.byteLength,
    sha256,
  }
}

/** 将 HTTPS 外链或 base64 图片存入 R2 公共画廊前缀（支持成品图与转绘参考原图） */
export async function storeGalleryImageToR2(
  input: { imageUrl?: string; imageBase64?: string },
  keyStem: string,
  env: Env,
  meta?: Record<string, string>
): Promise<{ r2Key: string; mime: string; bytes: number; sha256: string }> {
  const b64 = (input.imageBase64 || '').trim()
  if (b64) {
    const cleanB64 = b64.replace(/^data:[^;]+;base64,/, '').trim()
    const bytes = base64ToBytes(cleanB64)
    const detected = detectImageFormat(bytes)
    if (!detected || bytes.byteLength === 0 || bytes.byteLength > MAX_INGEST_IMAGE_BYTES) {
      throw new Error('上传图片格式无效或超过 18MB 限制（仅支持 PNG / JPEG / WebP / GIF）')
    }
    const sha256 = await sha256HexBytes(bytes)
    const r2Key = `gallery/public/${keyStem}.${detected.ext}`
    await env.BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: detected.mime },
      customMetadata: { source: 'gallery_upload_base64', sha256, ...meta },
    })
    return { r2Key, mime: detected.mime, bytes: bytes.byteLength, sha256 }
  }

  const url = (input.imageUrl || '').trim()
  if (!url) {
    throw new Error('请提供有效的图片 HTTPS 地址或本地上传图片')
  }
  return downloadExternalImageToGalleryR2(url, keyStem, env)
}

const MAX_AVATAR_BYTES = 2 * 1024 * 1024

/**
 * 将外部创作者头像缓存到 R2 公共目录（gallery/public/avatar_<platform>_<handle>.<ext>），
 * 并优先复用 D1 中已为同一创作者缓存过的站内头像地址，彻底避免浏览器直连 X/外站链接失效。
 */
export async function resolveAndCacheAuthorAvatar(options: {
  platform: 'x' | 'linux_do' | 'editorial'
  authorHandle?: string | null
  avatarUrl?: string | null
  env: Env
}): Promise<string | null> {
  const rawUrl = (options.avatarUrl || '').trim()
  if (rawUrl.startsWith('/api/gallery/media/')) {
    return rawUrl.slice(0, 400)
  }

  const handleSlug = (options.authorHandle || '')
    .replace(/^@+/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 60)

  if (handleSlug) {
    // 使用覆盖索引 idx_gallery_items_author_avatar_lookup 范围定位（ASCII '/'=47 < '0'=48），避免全表扫描
    const cached = await options.env.DB.prepare(
      `SELECT x_author_avatar
       FROM gallery_items
       WHERE LOWER(x_author_handle) = ?
         AND source_platform = ?
         AND x_author_avatar >= '/api/gallery/media/'
         AND x_author_avatar < '/api/gallery/media0'
       LIMIT 1`
    )
      .bind(handleSlug, options.platform)
      .first<{ x_author_avatar: string | null }>()
    if (cached?.x_author_avatar) {
      return cached.x_author_avatar
    }
  }

  if (!rawUrl.startsWith('https://')) {
    return null
  }
  const validUrl = validateExternalImageUrl(rawUrl)
  if (!validUrl) return null

  try {
    const res = await safeExternalFetch(
      validUrl.toString(),
      {
        method: 'GET',
        headers: {
          Accept: 'image/*,*/*;q=0.8',
          'User-Agent': 'ai-pose-gallery-zh/2.0',
        },
        signal: AbortSignal.timeout(8_000),
      },
      options.env,
      8_000
    )
    if (!res.ok) return null
    const bytes = await readResponseBodyWithLimit(res, MAX_AVATAR_BYTES)
    const detected = detectImageFormat(bytes)
    if (!detected || bytes.byteLength === 0) return null
    const stem = `avatar_${options.platform}_${handleSlug || crypto.randomUUID().slice(0, 10)}`
    const r2Key = `gallery/public/${stem}.${detected.ext}`
    await options.env.BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: detected.mime },
      customMetadata: {
        role: 'author_avatar',
        platform: options.platform,
        handle: handleSlug || '',
      },
    })
    return toGalleryMediaUrl(r2Key)
  } catch {
    return null
  }
}

/** 从 Linux.do Discourse 链接解析 topicId 与可选楼层号 */
export function parseLinuxDoTopicUrl(rawUrl: string): {
  topicId: string
  postNumber: number
  canonicalUrl: string
  jsonUrl: string
  externalId: string
} | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  if (host !== 'linux.do') return null

  // 匹配 /t/topic-slug/123456 或 /t/topic-slug/123456/3 或 /t/123456 或 /t/123456/3
  const mWithSlug = parsed.pathname.match(/^\/t\/[^/]+\/(\d+)(?:\/(\d+))?\/?$/i)
  const mDirect = parsed.pathname.match(/^\/t\/(\d+)(?:\/(\d+))?\/?$/i)
  const match = mWithSlug || mDirect
  if (!match) return null

  const topicId = match[1]
  const postNumber = match[2] ? Math.max(1, Number(match[2]) || 1) : 1
  const canonicalUrl =
    postNumber > 1
      ? `https://linux.do/t/topic/${topicId}/${postNumber}`
      : `https://linux.do/t/topic/${topicId}`
  const jsonUrl = `https://linux.do/t/${topicId}.json`
  const externalId = postNumber > 1 ? `linux_do:${topicId}:${postNumber}` : `linux_do:${topicId}`
  return { topicId, postNumber, canonicalUrl, jsonUrl, externalId }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num)
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : ''
    })
}

function htmlToCleanText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|blockquote|pre|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function extractLinuxDoCookedAssets(cookedHtml: string): {
  images: Array<{ url: string; width?: number; height?: number; alt?: string }>
  suggestedPrompt: string
  plainText: string
} {
  const images: Array<{ url: string; width?: number; height?: number; alt?: string }> = []
  const seenUrls = new Set<string>()

  // 优先收集 Discourse lightbox 原图链接 (<a class="lightbox" href="...">)
  const lightboxRegex = /<a\b[^>]*class="[^"]*lightbox[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let lbMatch: RegExpExecArray | null
  while ((lbMatch = lightboxRegex.exec(cookedHtml)) !== null) {
    const rawHref = decodeHtmlEntities(lbMatch[1] || '').trim()
    const inner = lbMatch[2] || ''
    const resolved = rawHref.startsWith('/') ? `https://linux.do${rawHref}` : rawHref
    if (!/^https:\/\//i.test(resolved) || seenUrls.has(resolved)) continue
    seenUrls.add(resolved)
    const wMatch = inner.match(/\bwidth="(\d+)"/i)
    const hMatch = inner.match(/\bheight="(\d+)"/i)
    const altMatch = inner.match(/\balt="([^"]*)"/i)
    images.push({
      url: resolved,
      width: wMatch ? Number(wMatch[1]) || undefined : undefined,
      height: hMatch ? Number(hMatch[1]) || undefined : undefined,
      alt: altMatch ? decodeHtmlEntities(altMatch[1]).trim() || undefined : undefined,
    })
  }

  // 补充普通 <img> 标签（跳过 emoji / avatar / site-icon）
  const imgRegex = /<img\b([^>]+)>/gi
  let imgMatch: RegExpExecArray | null
  while ((imgMatch = imgRegex.exec(cookedHtml)) !== null) {
    const attrs = imgMatch[1] || ''
    if (/class="[^"]*(emoji|avatar|site-icon|thumbnail)[^"]*"/i.test(attrs)) continue
    const srcMatch = attrs.match(/\bsrc="([^"]+)"/i)
    if (!srcMatch) continue
    const rawSrc = decodeHtmlEntities(srcMatch[1]).trim()
    if (!rawSrc || /\/images\/emoji\/|\/user_avatar\/|\/letter_avatar/i.test(rawSrc)) continue
    const resolved = rawSrc.startsWith('/') ? `https://linux.do${rawSrc}` : rawSrc
    if (!/^https:\/\//i.test(resolved) || seenUrls.has(resolved)) continue
    seenUrls.add(resolved)
    const wMatch = attrs.match(/\bwidth="(\d+)"/i)
    const hMatch = attrs.match(/\bheight="(\d+)"/i)
    const altMatch = attrs.match(/\balt="([^"]*)"/i)
    images.push({
      url: resolved,
      width: wMatch ? Number(wMatch[1]) || undefined : undefined,
      height: hMatch ? Number(hMatch[1]) || undefined : undefined,
      alt: altMatch ? decodeHtmlEntities(altMatch[1]).trim() || undefined : undefined,
    })
  }

  // 优先提取 <pre><code> 代码块作为提示词（Linux.do 创作者常把 Prompt 放在代码块里）
  const codeBlocks: string[] = []
  const preRegex = /<pre\b[^>]*><code\b[^>]*>([\s\S]*?)<\/code><\/pre>/gi
  let preMatch: RegExpExecArray | null
  while ((preMatch = preRegex.exec(cookedHtml)) !== null) {
    const text = decodeHtmlEntities(preMatch[1].replace(/<[^>]+>/g, '')).trim()
    if (text.length >= 12) codeBlocks.push(text)
  }

  const plainText = htmlToCleanText(cookedHtml)
  const suggestedPrompt = (codeBlocks.length > 0 ? codeBlocks.join('\n\n') : plainText).slice(0, 8000)

  return { images: images.slice(0, 12), suggestedPrompt, plainText }
}

/** 抓取并解析 Linux.do 公开帖子（若帖子受权限或人机校验限制，则提示使用下方手动/本地上传模式） */
export async function fetchLinuxDoTopicPreview(
  rawUrl: string,
  env: Env
): Promise<ParsedExternalPostPreview> {
  const parsed = parseLinuxDoTopicUrl(rawUrl)
  if (!parsed) {
    throw new Error('请输入有效的 Linux.do 帖子链接（例如 https://linux.do/t/topic/123456）')
  }

  const res = await devProxyAwareFetch(
    parsed.jsonUrl,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ai-pose-gallery-zh/2.0',
      },
      signal: AbortSignal.timeout(18_000),
    },
    env,
    18_000
  )

  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  if (!res.ok || !contentType.includes('json')) {
    throw new Error(
      `Linux.do 帖子暂无法直接拉取（HTTP ${res.status}，可能需登录或受站点访问保护），请直接使用下方「手动填写 / 本地上传图片」完成导入`
    )
  }

  const rawJsonText = await readResponseTextWithLimit(res, 2 * 1024 * 1024)
  const data = JSON.parse(rawJsonText) as {
    id?: number
    title?: string
    post_stream?: {
      posts?: Array<{
        post_number?: number
        username?: string
        name?: string
        avatar_template?: string
        cooked?: string
      }>
    }
  }

  const posts = Array.isArray(data.post_stream?.posts) ? data.post_stream!.posts : []
  const targetPost =
    posts.find((p) => p.post_number === parsed.postNumber) || posts[0]
  if (!targetPost) {
    throw new Error('未在帖子 JSON 中找到对应楼层内容，请使用下方手动录入')
  }

  const { images, suggestedPrompt, plainText } = extractLinuxDoCookedAssets(targetPost.cooked || '')
  const authorHandle = (targetPost.username || '').trim()
  const authorName = (targetPost.name || '').trim() || (authorHandle ? `@${authorHandle}` : 'Linux.do 创作者')
  const rawAvatar = (targetPost.avatar_template || '').replace('{size}', '120').trim()
  const authorAvatar = rawAvatar
    ? rawAvatar.startsWith('https://')
      ? rawAvatar
      : rawAvatar.startsWith('/')
        ? `https://linux.do${rawAvatar}`
        : null
    : null

  const suggestedTitle = (data.title || '').trim().slice(0, 80) || `${authorName} 创作分享`
  const lastImg = images[images.length - 1]
  const suggestedAspectRatio = inferAspectRatioFromDims(lastImg?.width, lastImg?.height)

  const existing = await env.DB.prepare(
    `SELECT id FROM gallery_items WHERE external_id = ? LIMIT 1`
  )
    .bind(parsed.externalId)
    .first<{ id: string }>()

  return {
    platform: 'linux_do',
    externalId: parsed.externalId,
    postUrl: parsed.canonicalUrl,
    authorHandle,
    authorName,
    authorAvatar,
    rawText: plainText,
    suggestedPrompt,
    suggestedTitle,
    images,
    suggestedAspectRatio,
    suggestedCreationKind: images.length >= 2 ? 'i2i_redraw' : 't2i',
    alreadyExists: Boolean(existing),
  }
}

/** 统一解析 X / Twitter 或 Linux.do 帖子链接 */
export async function fetchExternalPostPreview(
  rawUrl: string,
  env: Env
): Promise<ParsedExternalPostPreview> {
  if (parseLinuxDoTopicUrl(rawUrl)) {
    return fetchLinuxDoTopicPreview(rawUrl, env)
  }
  if (parseXTweetUrl(rawUrl)) {
    const x = await fetchXTweetPreview(rawUrl, env)
    return {
      platform: 'x',
      externalId: `x:${x.tweetId}`,
      postUrl: x.tweetUrl,
      authorHandle: x.authorHandle,
      authorName: x.authorName,
      authorAvatar: x.authorAvatar ?? null,
      rawText: x.rawText,
      suggestedPrompt: x.suggestedPrompt,
      suggestedTitle: x.suggestedTitle,
      images: x.images,
      suggestedAspectRatio: x.suggestedAspectRatio,
      suggestedCreationKind: x.images.length >= 2 ? 'i2i_redraw' : 't2i',
      alreadyExists: x.alreadyExists,
    }
  }
  throw new Error('请输入有效的 X (x.com) 推文链接或 Linux.do (linux.do/t/...) 帖子链接')
}
