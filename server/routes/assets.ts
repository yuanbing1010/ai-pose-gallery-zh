import { Hono } from 'hono'
import {
  mergeVisionFallbackConfig,
  type CameraAngleKind,
  type CameraShotSize,
  type PrototypeAnalysisResult,
  type PrototypeDiscoveryItem,
  type UserAssetDimension,
  type UserAssetDTO,
  type UserAssetFormat,
} from '../../shared/studio'
import { describeLoadedImageViaVision } from '../aiProviders'
import { bytesToBase64, detectImageFormat } from '../crypto'
import { getPlatformConfig, resolveVisionFallbackTargets } from '../db'
import { requireAuth } from '../middleware'
import type { AppEnv } from '../types'

const ALLOWED_DIMENSIONS = new Set<UserAssetDimension>([
  'pose',
  'costume',
  'portrait',
  'scene',
  'prop',
  'style',
  'camera',
])

const ALLOWED_DISCOVERY_DIMENSIONS = new Set<PrototypeDiscoveryItem['dimension']>([
  'pose',
  'costume',
  'portrait',
  'scene',
  'prop',
])

const ALLOWED_SHOT_SIZES = new Set<CameraShotSize>([
  'closeup',
  'halfbody',
  'threequarter',
  'fullbody',
  'wide',
])

const ALLOWED_ANGLES = new Set<CameraAngleKind>(['low', 'eye', 'high', 'dutch'])

const MAX_ASSETS_PER_USER = 300
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
// shortcut: per-isolate in-memory sliding window rate limit + r2Key cache; upgrade to Durable Object or KV if multi-region abuse appears
const ANALYZE_LIMIT_PER_MIN = 3
const ANALYZE_LIMIT_PER_HOUR = 20
const ANALYZE_CACHE_TTL_MS = 20 * 60 * 1000
const ANALYZE_CACHE_MAX_ENTRIES = 120
const NAME_EXTRACT_LIMIT_PER_MIN = 10
const NAME_EXTRACT_LIMIT_PER_HOUR = 60
const analyzeHitsByUser = new Map<string, number[]>()
const analyzeCacheByKey = new Map<string, { analysis: PrototypeAnalysisResult; expiresAt: number }>()

type ExtractNameKey = 'pose' | 'costume' | 'portrait' | 'scene'
type ExtractNameMap = Partial<Record<ExtractNameKey, string>>
const nameHitsByUser = new Map<string, number[]>()
const extractNameCacheByKey = new Map<string, { titles: ExtractNameMap; expiresAt: number }>()

const EXTRACT_NAMING_PROMPT = `你是视觉素材库编目编辑，请根据这张参考图，为即将拆解出的四个独立素材维度各起一个像专业参考库词条那样具体、好记的简体中文名称。严格只输出 JSON（不要代码块标记，不要解释）。

JSON 格式：
{
  "pose": "动作姿态名（6-14字，参考：S形站姿・胯部侧顶、背部后仰・双手撩发、回眸侧坐・屈膝抱腿；只描述体态与手脚动作，禁止出现'姿势/白模/深度/线稿/3D'）",
  "costume": "服饰穿搭名（8-20字，参考：象牙白荷叶边针织衫・牛仔迷你裙、黑色长风衣・高领毛衣・短靴；写出主色与核心单品，用'・'分隔，禁止出现'服装/穿搭/人台/平铺'）",
  "portrait": "人像发型气质名（6-14字，参考：短发・空气刘海、微卷黑长发・清冷淡妆、金发双马尾・元气笑颜；写出发色发型与气质神态，禁止出现'人像/定妆/正脸'）",
  "scene": "场景空间名（6-16字，参考：落日天台・城市天际线、复古木质咖啡馆・暖光窗边、雨夜霓虹街巷；写出地点与光影氛围，禁止出现'场景/空景/透视'）"
}

要求：
1. 每个名称都要忠实于画面实际内容，避免空泛词；
2. 若画面中某一维度确实不存在或完全看不清（例如纯静物无人像），对应字段留空字符串 ""；
3. 段落之间统一使用全角间隔号「・」。`

const GENERIC_EXTRACT_NAME_RE = /^(?:姿势|服装|人像|场景)(?:[・·\-_\s]|$)/

function sanitizeExtractTitle(raw: unknown, dim: ExtractNameKey): string | undefined {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw
    .trim()
    .replace(/^["'「『【]+|["'」』】]+$/g, '')
    .replace(/^(?:姿势|服装|人像|场景)[：:\s]+/, '')
    .replace(/[·•|｜/]+/g, '・')
    .replace(/\s+/g, '・')
    .replace(/・{2,}/g, '・')
    .replace(/^・+|・+$/g, '')
    .slice(0, 28)
  if (cleaned.length < 2) return undefined
  if (GENERIC_EXTRACT_NAME_RE.test(cleaned)) return undefined
  if (
    dim === 'pose' &&
    /白模|深度骨骼|结构线稿/.test(cleaned)
  ) {
    return undefined
  }
  return cleaned
}

function checkNameRateLimit(userId: string): boolean {
  const now = Date.now()
  const hourAgo = now - 60 * 60 * 1000
  const minAgo = now - 60 * 1000
  const recent = (nameHitsByUser.get(userId) || []).filter((ts) => ts > hourAgo)
  const lastMinCount = recent.filter((ts) => ts > minAgo).length
  if (lastMinCount >= NAME_EXTRACT_LIMIT_PER_MIN || recent.length >= NAME_EXTRACT_LIMIT_PER_HOUR) {
    nameHitsByUser.set(userId, recent)
    return false
  }
  recent.push(now)
  nameHitsByUser.set(userId, recent)
  return true
}

function getCachedAnalyzeResult(r2Key: string): PrototypeAnalysisResult | null {
  const entry = analyzeCacheByKey.get(r2Key)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    analyzeCacheByKey.delete(r2Key)
    return null
  }
  return entry.analysis
}

function setCachedAnalyzeResult(r2Key: string, analysis: PrototypeAnalysisResult): void {
  const now = Date.now()
  if (analyzeCacheByKey.size >= ANALYZE_CACHE_MAX_ENTRIES) {
    for (const [k, v] of analyzeCacheByKey) {
      if (v.expiresAt <= now) analyzeCacheByKey.delete(k)
    }
    if (analyzeCacheByKey.size >= ANALYZE_CACHE_MAX_ENTRIES) {
      const oldestKey = analyzeCacheByKey.keys().next().value
      if (oldestKey) analyzeCacheByKey.delete(oldestKey)
    }
  }
  analyzeCacheByKey.set(r2Key, { analysis, expiresAt: now + ANALYZE_CACHE_TTL_MS })
}

function checkAnalyzeRateLimit(userId: string): { ok: true } | { ok: false; message: string } {
  const now = Date.now()
  const hourAgo = now - 60 * 60 * 1000
  const minAgo = now - 60 * 1000
  const recent = (analyzeHitsByUser.get(userId) || []).filter((ts) => ts > hourAgo)
  const lastMinCount = recent.filter((ts) => ts > minAgo).length
  if (lastMinCount >= ANALYZE_LIMIT_PER_MIN) {
    analyzeHitsByUser.set(userId, recent)
    return { ok: false, message: '识别请求过于频繁，请 1 分钟后再试' }
  }
  if (recent.length >= ANALYZE_LIMIT_PER_HOUR) {
    analyzeHitsByUser.set(userId, recent)
    return { ok: false, message: '本小时识别次数已达上限，请稍后再试' }
  }
  recent.push(now)
  analyzeHitsByUser.set(userId, recent)
  return { ok: true }
}

interface UserAssetRow {
  id: string
  user_id: string
  dimension: string
  asset_format: string
  sub_type: string
  title: string
  r2_key: string | null
  image_url: string | null
  prompt_payload: string
  tags_json: string
  palette_json: string
  source_job_id: string | null
  created_at: number
  updated_at: number
}

function parseJsonStringArray(raw: string, maxLen = 8): string[] {
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 32))
      .slice(0, maxLen)
  } catch {
    return []
  }
}

function mapAssetRow(row: UserAssetRow): UserAssetDTO {
  const dimension: UserAssetDimension = ALLOWED_DIMENSIONS.has(row.dimension as UserAssetDimension)
    ? (row.dimension as UserAssetDimension)
    : 'scene'
  const assetFormat: UserAssetFormat = row.asset_format === 'prompt_card' ? 'prompt_card' : 'image'
  const r2Key = row.r2_key || null
  const imageUrl = row.image_url || (r2Key ? `/api/files/${r2Key}` : null)
  return {
    id: row.id,
    dimension,
    assetFormat,
    subType: row.sub_type || '',
    title: row.title,
    r2Key,
    imageUrl,
    promptPayload: row.prompt_payload || '',
    tags: parseJsonStringArray(row.tags_json, 8),
    palette: parseJsonStringArray(row.palette_json, 6).filter((c) => HEX_COLOR_RE.test(c)),
    sourceJobId: row.source_job_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function isOwnedR2Key(userId: string, key: string): boolean {
  if (!key || key.includes('..') || key.includes('\\')) return false
  return key.startsWith(`uploads/${userId}/`) || key.startsWith(`generations/${userId}/`)
}

function cleanShortText(v: unknown, fallback: string, maxLen = 40): string {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, maxLen) : fallback
}

function extractFirstJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

const PROTOTYPE_ANALYZE_PROMPT = `You are a lead art director extracting unmistakable visual style DNA from a reference image for an AI art studio. Return STRICT JSON ONLY (no markdown fences, no commentary).

Return this exact JSON schema:
{
  "styleCard": {
    "title": "4-10 char vivid Chinese title (e.g. '35mm暖金胶片实拍' or '新海诚晴空光影' or '厚涂油画暗调')",
    "medium": "Short plain Chinese phrase for rendering medium/texture (e.g. '35mm胶片摄影 · 细腻颗粒' or '手绘水彩 · 细墨线轮廓')",
    "lighting": "Short plain Chinese phrase for lighting feel (e.g. '落日暖金强逆光 · 耀斑轮廓' or '戏剧高反差侧光')",
    "tone": "Short plain Chinese phrase for color mood (e.g. '琥珀暖金配深青暗部' or '高饱和复古撞色')",
    "summary": "One concrete, easy-to-visualize Chinese sentence (15-36 chars) explaining the most distinctive look of its medium, facial rendering, and atmosphere.",
    "tags": ["2 to 3 short Chinese tags"],
    "palette": ["#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB", "#RRGGBB"],
    "promptPayload": "Rich, highly differentiated English art-style specification (60-110 words) capturing: (1) exact artistic medium and realism tier (e.g. photorealistic live-action 35mm cinema photography vs 2D cel-shaded anime film vs impasto oil painting vs vintage ink manga vs clay stop-motion), (2) how human faces, eyes, skin texture, and hair are rendered in this style (e.g. natural human facial proportions and realistic skin pores vs crisp inked anime eyes vs bold cross-hatched manga shadows), (3) signature linework, brushwork, shading technique, film grain, or material texture, (4) unmistakable lighting contrast and color grading palette, and (5) a fitting atmospheric background mood/environment that amplifies this style. NEVER describe the original subject's specific identity, specific outfit, or specific body pose."
  },
  "cameraCard": {
    "title": "4-10 char vivid Chinese optical title (e.g. '85mm浅景深半身' or '24mm低机位全身仰拍')",
    "shotSize": "closeup | halfbody | threequarter | fullbody | wide",
    "shotLabel": "Plain Chinese shot size (e.g. '头肩特写', '半身中近景', '七分身中景', '全身广角', '大远景全景')",
    "angle": "low | eye | high | dutch",
    "angleLabel": "Plain Chinese camera angle (e.g. '低机位仰拍', '自然平视', '高机位俯拍', '微倾荷兰角')",
    "lensLabel": "Plain Chinese focal length & DOF feel (e.g. '85mm · 背景强烈虚化' or '24mm · 广角纵深透视')",
    "summary": "One concrete, easy-to-visualize Chinese sentence (15-36 chars) describing subject frame ratio, camera height, and background blur/perspective ONLY. ZERO color or art-style words.",
    "tags": ["2 to 3 short pure optical Chinese tags"],
    "promptPayload": "Concise English description of ONLY pure optical geometry: shot size, camera elevation/angle, focal length & depth of field, and composition geometry. STRICTLY ZERO color words, ZERO lighting color, ZERO art style or medium words."
  },
  "discoveries": [
    {
      "dimension": "costume | scene | prop | portrait | pose",
      "label": "Short concrete Chinese item found in image (e.g. '黑色长风衣穿搭', '雨夜霓虹柏油街道', '复古银色胶片机')",
      "focusHint": "Concise English target description for focused extraction"
    }
  ]
}

Rules for discoveries:
- List 3 to 5 genuinely distinct, concrete visual elements worth extracting from this image (such as the specific outfit, a notable handheld/foreground prop if present, the specific background road/architecture/room, and face/pose if clear).`

function sanitizeAnalysisResult(raw: Record<string, unknown> | null): PrototypeAnalysisResult {
  const rawStyle = (raw?.styleCard && typeof raw.styleCard === 'object'
    ? raw.styleCard
    : {}) as Record<string, unknown>
  const rawCamera = (raw?.cameraCard && typeof raw.cameraCard === 'object'
    ? raw.cameraCard
    : {}) as Record<string, unknown>
  const rawDiscoveries = Array.isArray(raw?.discoveries) ? raw.discoveries : []

  const stylePalette = Array.isArray(rawStyle.palette)
    ? rawStyle.palette
        .filter((c): c is string => typeof c === 'string' && HEX_COLOR_RE.test(c.trim()))
        .map((c) => c.trim().toUpperCase())
        .slice(0, 5)
    : []

  const styleTags = Array.isArray(rawStyle.tags)
    ? rawStyle.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 18))
        .slice(0, 4)
    : ['自然质感', '柔和色调']

  const cameraTags = Array.isArray(rawCamera.tags)
    ? rawCamera.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 18))
        .slice(0, 4)
    : ['中景构图', '自然平视']

  const shotSizeRaw = String(rawCamera.shotSize || '').trim() as CameraShotSize
  const shotSize: CameraShotSize = ALLOWED_SHOT_SIZES.has(shotSizeRaw) ? shotSizeRaw : 'halfbody'
  const angleRaw = String(rawCamera.angle || '').trim() as CameraAngleKind
  const angle: CameraAngleKind = ALLOWED_ANGLES.has(angleRaw) ? angleRaw : 'eye'

  const shotFallbackLabel: Record<CameraShotSize, string> = {
    closeup: '头肩特写',
    halfbody: '半身中近景',
    threequarter: '七分身中景',
    fullbody: '全身景别',
    wide: '大远景全景',
  }
  const angleFallbackLabel: Record<CameraAngleKind, string> = {
    low: '低机位仰拍',
    eye: '自然平视',
    high: '高机位俯拍',
    dutch: '微斜动态角',
  }

  const discoveries: PrototypeDiscoveryItem[] = []
  for (let i = 0; i < rawDiscoveries.length && discoveries.length < 6; i++) {
    const item = rawDiscoveries[i]
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const dim = String(rec.dimension || '').trim() as PrototypeDiscoveryItem['dimension']
    if (!ALLOWED_DISCOVERY_DIMENSIONS.has(dim)) continue
    const label = cleanShortText(rec.label, '', 28)
    if (!label) continue
    discoveries.push({
      id: `disc_${i}_${dim}`,
      dimension: dim,
      label,
      focusHint: cleanShortText(rec.focusHint, '', 180),
    })
  }

  return {
    discoveries,
    styleCard: {
      title: cleanShortText(rawStyle.title, '原型画风质感', 28),
      medium: cleanShortText(rawStyle.medium, styleTags[0] || '写实细腻质感', 32),
      lighting: cleanShortText(rawStyle.lighting, '柔和自然环境光', 32),
      tone: cleanShortText(rawStyle.tone, styleTags[1] || '均衡和谐色调', 32),
      summary: cleanShortText(
        rawStyle.summary,
        '保留原图的画面媒介质感、光影明暗层次与整体色彩情绪',
        80
      ),
      tags: styleTags.length > 0 ? styleTags : ['自然质感'],
      palette:
        stylePalette.length >= 3
          ? stylePalette
          : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF', '#1B1916'],
      promptPayload: cleanShortText(
        rawStyle.promptPayload,
        'Natural editorial rendering texture with cohesive tonal harmony and refined surface detail',
        600
      ),
    },
    cameraCard: {
      title: cleanShortText(rawCamera.title, '原型光学机位', 28),
      shotSize,
      shotLabel: cleanShortText(rawCamera.shotLabel, shotFallbackLabel[shotSize], 20),
      angle,
      angleLabel: cleanShortText(rawCamera.angleLabel, angleFallbackLabel[angle], 20),
      lensLabel: cleanShortText(rawCamera.lensLabel, '50mm · 自然景深', 28),
      summary: cleanShortText(
        rawCamera.summary,
        `${angleFallbackLabel[angle]}的${shotFallbackLabel[shotSize]}，主体比例清晰自然`,
        80
      ),
      tags: cameraTags.length > 0 ? cameraTags : ['平视中景'],
      promptPayload: cleanShortText(
        rawCamera.promptPayload,
        'Balanced eye-level medium shot with natural perspective and clean subject separation',
        500
      ),
    },
  }
}

export const assetRoutes = new Hono<AppEnv>()

assetRoutes.use('*', requireAuth)

assetRoutes.get('/', async (c) => {
  const user = c.get('user')!
  const rawDim = (c.req.query('dimension') || '').trim()
  let res: D1Result<UserAssetRow>
  if (rawDim && ALLOWED_DIMENSIONS.has(rawDim as UserAssetDimension)) {
    res = await c.env.DB.prepare(
      `SELECT id, user_id, dimension, asset_format, sub_type, title, r2_key, image_url,
              prompt_payload, tags_json, palette_json, source_job_id, created_at, updated_at
       FROM user_assets
       WHERE user_id = ? AND dimension = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
      .bind(user.id, rawDim, MAX_ASSETS_PER_USER)
      .all<UserAssetRow>()
  } else {
    res = await c.env.DB.prepare(
      `SELECT id, user_id, dimension, asset_format, sub_type, title, r2_key, image_url,
              prompt_payload, tags_json, palette_json, source_job_id, created_at, updated_at
       FROM user_assets
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
      .bind(user.id, MAX_ASSETS_PER_USER)
      .all<UserAssetRow>()
  }

  c.header('Cache-Control', 'no-store')
  return c.json({ assets: (res.results || []).map(mapAssetRow) })
})

assetRoutes.post('/', async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const dimension = String(body.dimension || '').trim() as UserAssetDimension
  if (!ALLOWED_DIMENSIONS.has(dimension)) {
    return c.json({ error: { message: '不支持的素材维度' } }, 400)
  }
  const title = String(body.title || '').trim().slice(0, 60)
  if (!title) {
    return c.json({ error: { message: '请为素材填写名称' } }, 400)
  }
  const assetFormat: UserAssetFormat =
    body.assetFormat === 'prompt_card' || dimension === 'style' || dimension === 'camera'
      ? 'prompt_card'
      : 'image'
  const subType = String(body.subType || '').trim().slice(0, 48)
  const promptPayload = String(body.promptPayload || '').trim().slice(0, 1200)
  const sourceJobId =
    typeof body.sourceJobId === 'string' && body.sourceJobId.trim()
      ? body.sourceJobId.trim().slice(0, 80)
      : null

  const rawR2Key = typeof body.r2Key === 'string' ? body.r2Key.trim().replace(/^\/+/, '') : ''
  let r2Key: string | null = null
  let imageUrl: string | null = null
  if (rawR2Key) {
    if (!isOwnedR2Key(user.id, rawR2Key)) {
      return c.json({ error: { message: '无权引用该图片资源' } }, 403)
    }
    r2Key = rawR2Key
    imageUrl = `/api/files/${rawR2Key}`
  } else if (typeof body.imageUrl === 'string' && body.imageUrl.startsWith('/api/files/')) {
    const derived = body.imageUrl.slice('/api/files/'.length).replace(/^\/+/, '')
    if (!isOwnedR2Key(user.id, derived)) {
      return c.json({ error: { message: '无权引用该图片资源' } }, 403)
    }
    r2Key = derived
    imageUrl = `/api/files/${derived}`
  }

  if (assetFormat === 'image' && !r2Key) {
    return c.json({ error: { message: '图像类素材缺少有效的图片地址' } }, 400)
  }
  if (assetFormat === 'prompt_card' && !promptPayload) {
    return c.json({ error: { message: '导演卡素材缺少有效的特征描述' } }, 400)
  }

  const tags = Array.isArray(body.tags)
    ? body.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 24))
        .slice(0, 6)
    : []
  const palette = Array.isArray(body.palette)
    ? body.palette
        .filter((p): p is string => typeof p === 'string' && HEX_COLOR_RE.test(p.trim()))
        .map((p) => p.trim().toUpperCase())
        .slice(0, 5)
    : []

  const now = Date.now()
  const id = crypto.randomUUID()

  await c.env.DB.prepare(
    `INSERT INTO user_assets (
      id, user_id, dimension, asset_format, sub_type, title, r2_key, image_url,
      prompt_payload, tags_json, palette_json, source_job_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.id,
      dimension,
      assetFormat,
      subType,
      title,
      r2Key,
      imageUrl,
      promptPayload,
      JSON.stringify(tags),
      JSON.stringify(palette),
      sourceJobId,
      now,
      now
    )
    .run()

  const asset: UserAssetDTO = {
    id,
    dimension,
    assetFormat,
    subType,
    title,
    r2Key,
    imageUrl,
    promptPayload,
    tags,
    palette,
    sourceJobId,
    createdAt: now,
    updatedAt: now,
  }

  return c.json({ asset }, 201)
})

assetRoutes.patch('/:id', async (c) => {
  const user = c.get('user')!
  const id = (c.req.param('id') || '').trim()
  if (!id) return c.json({ error: { message: '缺少素材 ID' } }, 400)

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const hasTitle = body.title !== undefined
  const hasDimension = body.dimension !== undefined
  if (!hasTitle && !hasDimension) {
    return c.json({ error: { message: '缺少要更新的字段' } }, 400)
  }

  const sets: string[] = []
  const binds: unknown[] = []

  if (hasTitle) {
    const title = String(body.title || '').trim().slice(0, 60)
    if (!title) {
      return c.json({ error: { message: '素材名称不能为空' } }, 400)
    }
    sets.push('title = ?')
    binds.push(title)
  }

  if (hasDimension) {
    const dimension = String(body.dimension || '').trim() as UserAssetDimension
    if (!ALLOWED_DIMENSIONS.has(dimension)) {
      return c.json({ error: { message: '不支持的素材维度' } }, 400)
    }
    sets.push('dimension = ?')
    binds.push(dimension)
  }

  const now = Date.now()
  sets.push('updated_at = ?')
  binds.push(now, id, user.id)

  const updated = await c.env.DB.prepare(
    `UPDATE user_assets SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`
  )
    .bind(...binds)
    .run()

  if (!updated.meta.changes) {
    return c.json({ error: { message: '素材不存在或无权修改' } }, 404)
  }

  const row = await c.env.DB.prepare(
    `SELECT id, user_id, dimension, asset_format, sub_type, title, r2_key, image_url,
            prompt_payload, tags_json, palette_json, source_job_id, created_at, updated_at
     FROM user_assets WHERE id = ? AND user_id = ?`
  )
    .bind(id, user.id)
    .first<UserAssetRow>()

  return c.json({ asset: row ? mapAssetRow(row) : null })
})

assetRoutes.delete('/:id', async (c) => {
  const user = c.get('user')!
  const id = (c.req.param('id') || '').trim()
  if (!id) return c.json({ error: { message: '缺少素材 ID' } }, 400)

  const res = await c.env.DB.prepare(`DELETE FROM user_assets WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .run()

  if (!res.meta.changes) {
    return c.json({ error: { message: '素材不存在或无权删除' } }, 404)
  }
  return c.json({ ok: true })
})

/**
 * 一次视觉理解扫描原型图：同时返回空间语义分层轮廓（regions[]）+ 私有画风卡 + 纯光学镜头卡
 */
assetRoutes.post('/analyze', async (c) => {
  const user = c.get('user')!
  if (user.role !== 'admin' && user.creditBalance <= 0) {
    return c.json(
      { error: { message: '积分不足，充值或兑换卡密后即可使用风格解析与拆图', code: 'INSUFFICIENT_CREDITS' } },
      402
    )
  }
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const rawKey = typeof body.r2Key === 'string' ? body.r2Key.trim().replace(/^\/+/, '') : ''
  if (!isOwnedR2Key(user.id, rawKey)) {
    return c.json({ error: { message: '无权访问该原型图资源' } }, 403)
  }

  const cached = getCachedAnalyzeResult(rawKey)
  if (cached) {
    return c.json({ analysis: cached, cached: true })
  }

  const limitCheck = checkAnalyzeRateLimit(user.id)
  if (!limitCheck.ok) {
    return c.json({ error: { message: limitCheck.message, code: 'RATE_LIMITED' } }, 429)
  }

  const obj = await c.env.BUCKET.get(rawKey)
  if (!obj) {
    return c.json({ error: { message: '原型图不存在或已过期' } }, 404)
  }

  const bytes = new Uint8Array(await obj.arrayBuffer())
  const detected = detectImageFormat(bytes)
  if (!detected) {
    return c.json({ error: { message: '原型图格式不受支持' } }, 400)
  }

  const platformCfg = await getPlatformConfig(c.env.DB)
  const visionCfg = mergeVisionFallbackConfig(platformCfg.visionFallback)
  const targets = await resolveVisionFallbackTargets(c.env, visionCfg)
  if (targets.length === 0) {
    return c.json(
      { error: { message: '后台暂未配置可用的视觉分析模型，可先直接使用下方维度拆图' } },
      503
    )
  }

  const base64 = bytesToBase64(bytes)
  try {
    const visionRes = await describeLoadedImageViaVision({
      env: c.env,
      targets,
      loaded: {
        bytes,
        mime: detected.mime,
        ext: detected.ext,
        base64,
        dataUrl: `data:${detected.mime};base64,${base64}`,
      },
      describePrompt: PROTOTYPE_ANALYZE_PROMPT,
      maxChars: 8000,
    })

    const parsed = extractFirstJsonObject(visionRes.description)
    const analysis = sanitizeAnalysisResult(parsed)
    setCachedAnalyzeResult(rawKey, analysis)
    return c.json({ analysis })
  } catch (err) {
    console.error('[assets.analyze] vision scan failed:', err instanceof Error ? err.message : err)
    const isAdmin = c.get('adminUser')?.role === 'admin'
    const msg = isAdmin && err instanceof Error ? err.message : '原型分层扫描失败，请稍后重试'
    return c.json({ error: { message: msg } }, 502)
  }
})

/**
 * 为拆图产出的姿势/服装/人像/场景一次性生成素材库风格的中文默认名称（按 r2Key 缓存，失败静默降级）
 */
assetRoutes.post('/name-extracts', async (c) => {
  const user = c.get('user')!
  if (user.role !== 'admin' && user.creditBalance <= 0) {
    return c.json({ titles: {}, fallback: true })
  }
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const rawKey = typeof body.r2Key === 'string' ? body.r2Key.trim().replace(/^\/+/, '') : ''
  if (!isOwnedR2Key(user.id, rawKey)) {
    return c.json({ error: { message: '无权访问该原型图资源' } }, 403)
  }

  const cached = extractNameCacheByKey.get(rawKey)
  if (cached && cached.expiresAt > Date.now()) {
    return c.json({ titles: cached.titles, cached: true })
  }
  if (cached) {
    extractNameCacheByKey.delete(rawKey)
  }

  if (!checkNameRateLimit(user.id)) {
    return c.json({ titles: {}, fallback: true })
  }

  const obj = await c.env.BUCKET.get(rawKey)
  if (!obj) {
    return c.json({ titles: {}, fallback: true })
  }

  const bytes = new Uint8Array(await obj.arrayBuffer())
  const detected = detectImageFormat(bytes)
  if (!detected) {
    return c.json({ titles: {}, fallback: true })
  }

  const platformCfg = await getPlatformConfig(c.env.DB)
  const visionCfg = mergeVisionFallbackConfig(platformCfg.visionFallback)
  const targets = await resolveVisionFallbackTargets(c.env, visionCfg)
  if (targets.length === 0) {
    return c.json({ titles: {}, fallback: true })
  }

  const base64 = bytesToBase64(bytes)
  try {
    const visionRes = await describeLoadedImageViaVision({
      env: c.env,
      targets,
      loaded: {
        bytes,
        mime: detected.mime,
        ext: detected.ext,
        base64,
        dataUrl: `data:${detected.mime};base64,${base64}`,
      },
      describePrompt: EXTRACT_NAMING_PROMPT,
      maxChars: 1200,
    })

    const parsed = extractFirstJsonObject(visionRes.description)
    const titles: ExtractNameMap = {}
    for (const dim of ['pose', 'costume', 'portrait', 'scene'] as const) {
      const t = sanitizeExtractTitle(parsed?.[dim], dim)
      if (t) titles[dim] = t
    }

    if (Object.keys(titles).length > 0) {
      if (extractNameCacheByKey.size >= ANALYZE_CACHE_MAX_ENTRIES) {
        const oldestKey = extractNameCacheByKey.keys().next().value
        if (oldestKey) extractNameCacheByKey.delete(oldestKey)
      }
      extractNameCacheByKey.set(rawKey, { titles, expiresAt: Date.now() + ANALYZE_CACHE_TTL_MS })
    }
    return c.json({ titles })
  } catch {
    return c.json({ titles: {}, fallback: true })
  }
})
