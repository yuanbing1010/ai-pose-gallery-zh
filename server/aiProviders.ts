import {
  DEFAULT_PROVIDER_PARAMS,
  PROVIDER_META,
  buildAspectRatioPatches,
  getMoarkModelCapability,
  isChannelStitchedSingleMode,
  isChannelStitchedSingleRequired,
  normalizeMoarkModelKey,
  poseImagePath,
  type DreaminaChannelOptions,
  type GeminiParams,
  type GenerationAspectRatio,
  type GenerationAttemptTrace,
  type GenerationAttemptTriggerType,
  type GenerationLiveStage,
  type GenerationTraceReference,
  type GptParams,
  type GrokParams,
  type ImagePassMode,
  type ImageProviderId,
  type LocalEditPayload,
  type MoarkChannelOptions,
  type MoarkModelCapability,
  type MuseParams,
  type OpenParams,
  type SeedreamParams,
  type RecipeState,
  type ResolvedCastReference,
  type ReferenceDescriptionDTO,
  type ReferenceDescriptionKind,
  type StudioAspectRatio,
  type StudioResolution,
  type VisionFallbackConfig,
  type WaveSpeedChannelOptions,
} from '../shared/studio'
import { extractOpenAiSvgCandidate, sanitizeLayeredSvg } from '../shared/svgSanitizer'
import { base64ToBytes, bytesToBase64, detectImageFormat } from './crypto'
import {
  findReferenceDescriptionByKey,
  updateReferenceDescriptionManual,
  upsertAutoReferenceDescription,
  type RunnableChannel,
  type VisionFallbackTarget,
} from './db'
import { buildCodexRequestHeaders, buildXaiOAuthRequestHeaders } from './supplierOAuth'
import type { Env } from './types'
import { devProxyAwareFetch, isGeoBlockedMessage, safeExternalFetch } from './upstreamFetch'
import {
  isPrivateOrLocalHostname,
  readResponseBodyWithLimit,
  readResponseTextWithLimit,
  sanitizeGalleryAssetPath,
  validateExternalImageUrl,
} from './validation'

export { devProxyAwareFetch }

export class UpstreamError extends Error {
  retryable: boolean
  safetyBlocked: boolean
  status?: number

  constructor(message: string, retryable = false, status?: number, safetyBlocked = false) {
    super(message)
    this.name = 'UpstreamError'
    this.retryable = retryable
    this.status = status
    this.safetyBlocked = safetyBlocked
  }
}

export type ResolvedSource = (
  | { kind: 'r2'; r2Key: string }
  | { kind: 'gallery'; path: string }
  | { kind: 'https'; url: string }
) & {
  slot: 'portrait' | 'costume' | 'pose' | 'extra' | 'stitched'
  label: string
  rawPath: string
}

export interface GenerationTraceContext {
  nextAttemptIndex: () => number
  triggerType: GenerationAttemptTriggerType
  triggerReason: string
  previousError?: string | null
  delayMs: number
  onAttempt: (attempt: GenerationAttemptTrace) => void
  onReferencesResolved?: (refs: GenerationTraceReference[]) => void
  onStage?: (
    stage: Extract<GenerationLiveStage, 'resolving_refs' | 'generating' | 'downloading_output'>,
    message: string
  ) => void | Promise<void>
  /** 上游流式渐进预览帧（data:image/...;base64,...），仅实时透传 SSE 不落库 */
  onPartialImage?: (dataUrl: string) => void
}

interface LoadedImage {
  bytes: Uint8Array
  mime: string
  ext: string
  dataUrl: string
  base64: string
}

const MAX_REF_IMAGE_BYTES = 15 * 1024 * 1024
const MAX_OUTPUT_IMAGE_BYTES = 25 * 1024 * 1024

function toPublicGalleryCdnUrl(cleanPath: string): string {
  if (cleanPath.startsWith('img/portrait/')) {
    const filename = cleanPath.slice('img/portrait/'.length).replace(/\.webp$/i, '.png')
    return `https://ai-portrait-gallery.pages.dev/img/${filename}`
  }
  if (cleanPath.startsWith('thumbs/portrait/')) {
    return `https://ai-portrait-gallery.pages.dev/thumbs/${cleanPath.slice('thumbs/portrait/'.length)}`
  }
  if (cleanPath.startsWith('img/costume/') || cleanPath.startsWith('thumbs/costume/')) {
    return `https://ai-costume-gallery.pages.dev/${cleanPath}`
  }
  if (cleanPath.startsWith('img/depth/')) {
    const filename = cleanPath.slice('img/depth/'.length).replace(/\.webp$/i, '.png')
    return `https://ai-pose-depth-gallery.pages.dev/img/${filename}`
  }
  if (cleanPath.startsWith('thumbs/depth/')) {
    const filename = cleanPath.slice('thumbs/depth/'.length).replace(/\.webp$/i, '.jpg')
    return `https://ai-pose-depth-gallery.pages.dev/thumbs/${filename}`
  }
  return `https://ai-pose-gallery.pages.dev/${cleanPath}`
}

export function classifySource(
  rawPath: string | undefined,
  r2Key: string | undefined,
  userId: string,
  meta: { slot: ResolvedSource['slot']; label: string }
): ResolvedSource | null {
  if (r2Key) {
    const isPublicGalleryKey =
      /^gallery\/public\/[a-zA-Z0-9._-]+\.(png|jpe?g|webp|gif)$/i.test(r2Key) &&
      !r2Key.includes('..')
    if (
      !r2Key.startsWith(`uploads/${userId}/`) &&
      !r2Key.startsWith(`generations/${userId}/`) &&
      !isPublicGalleryKey
    ) {
      throw new Error('无权引用其他用户上传的图片')
    }
    return { kind: 'r2', r2Key, slot: meta.slot, label: meta.label, rawPath: r2Key }
  }
  if (!rawPath) return null
  const publicGalleryMediaMatch = rawPath.match(
    /^\/api\/gallery\/(?:media|thumb)\/([a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif))$/i
  )
  if (publicGalleryMediaMatch && !publicGalleryMediaMatch[1].includes('..')) {
    const derivedKey = `gallery/public/${publicGalleryMediaMatch[1]}`
    return { kind: 'r2', r2Key: derivedKey, slot: meta.slot, label: meta.label, rawPath: derivedKey }
  }
  const styleAssetMatch = rawPath.match(
    /^\/api\/style-assets\/([a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif))$/i
  )
  if (styleAssetMatch && !styleAssetMatch[1].includes('..')) {
    const derivedKey = `styles/${styleAssetMatch[1]}`
    return { kind: 'r2', r2Key: derivedKey, slot: meta.slot, label: meta.label, rawPath: derivedKey }
  }
  if (/^https:\/\//i.test(rawPath)) {
    const validated = validateExternalImageUrl(rawPath)
    if (!validated) throw new Error('外部参考图链接不合法或存在安全风险')
    const urlStr = validated.toString()
    return { kind: 'https', url: urlStr, slot: meta.slot, label: meta.label, rawPath: urlStr }
  }
  if (/^data:/i.test(rawPath)) {
    throw new Error('参考图未完成云端上传，请重试')
  }
  const clean = sanitizeGalleryAssetPath(rawPath)
  if (!clean) {
    throw new Error('非法的参考图路径')
  }
  return { kind: 'gallery', path: clean, slot: meta.slot, label: meta.label, rawPath: clean }
}

export function extractRecipeSources(
  recipe: RecipeState,
  userId: string,
  stitchedR2Key?: string,
  castRefs?: readonly ResolvedCastReference[]
): {
  refs: ResolvedSource[]
  stitched?: ResolvedSource
  castImageIndices: number[]
} {
  const refs: ResolvedSource[] = []

  if (recipe.pose) {
    const src = classifySource(poseImagePath(recipe.pose), recipe.pose.r2Key, userId, {
      slot: 'pose',
      label: recipe.pose.姿势名称 || '姿势参考',
    })
    if (src) refs.push(src)
  }

  if (recipe.costume) {
    const src = classifySource(
      recipe.costume.预览图 || recipe.costume.原图 || recipe.costume.缩略图,
      recipe.costume.r2Key,
      userId,
      { slot: 'costume', label: recipe.costume.服装名称 || '服装参考' }
    )
    if (src) refs.push(src)
  }

  if (recipe.portrait) {
    const src = classifySource(
      recipe.portrait.原图 || recipe.portrait.缩略图,
      recipe.portrait.r2Key,
      userId,
      { slot: 'portrait', label: recipe.portrait.发型名称 || recipe.portrait.标题 || '人像参考' }
    )
    if (src) refs.push(src)
  }

  for (const extra of recipe.extraImages || []) {
    const src = classifySource(extra.url, extra.r2Key, userId, {
      slot: 'extra',
      label: extra.name || '附加参考',
    })
    if (src) refs.push(src)
  }

  const castImageIndices: number[] = []
  for (const cast of castRefs || []) {
    const derivedKey =
      cast.r2Key ||
      (cast.imageUrl.startsWith('/api/files/') ? cast.imageUrl.slice('/api/files/'.length) : undefined)
    const src = classifySource(cast.imageUrl, derivedKey, userId, {
      slot: 'extra',
      label: `演员：${cast.name}${cast.lookTitle ? ` · ${cast.lookTitle}` : ''}`,
    })
    if (src) {
      refs.push(src)
      castImageIndices.push(refs.length)
    } else {
      castImageIndices.push(-1)
    }
  }

  const stitched = stitchedR2Key
    ? classifySource(undefined, stitchedR2Key, userId, {
        slot: 'stitched',
        label: '三合一拼图卡片',
      }) || undefined
    : undefined
  return { refs, stitched, castImageIndices }
}

export function resolveLocalEditSources(
  localEdit: LocalEditPayload,
  userId: string
): {
  source: ResolvedSource
  guide?: ResolvedSource
  alphaMask?: ResolvedSource
} {
  const source = classifySource(localEdit.sourceUrl, localEdit.sourceR2Key, userId, {
    slot: 'extra',
    label: '待修改原图',
  })
  if (!source) {
    throw new Error('缺少待修改原图')
  }
  const guide =
    localEdit.guideUrl || localEdit.guideR2Key
      ? classifySource(localEdit.guideUrl, localEdit.guideR2Key, userId, {
          slot: 'extra',
          label: '局部位置引导图',
        }) || undefined
      : undefined
  const alphaMask = localEdit.alphaMaskR2Key
    ? classifySource(undefined, localEdit.alphaMaskR2Key, userId, {
        slot: 'extra',
        label: '原生局部蒙版',
      }) || undefined
    : undefined
  return { source, guide, alphaMask }
}

async function readResponseImage(res: Response, maxBytes: number): Promise<LoadedImage> {
  if (!res.ok) {
    throw new UpstreamError(`读取图片失败 (HTTP ${res.status})`, res.status >= 500 || res.status === 429, res.status)
  }
  const bytes = await readResponseBodyWithLimit(res, maxBytes)
  if (bytes.byteLength === 0) {
    throw new Error('图片大小异常或超出限制')
  }
  const detected = detectImageFormat(bytes)
  if (!detected) {
    throw new Error('不支持的图片格式（仅支持 PNG/JPEG/WebP/GIF）')
  }
  const base64 = bytesToBase64(bytes)
  return {
    bytes,
    mime: detected.mime,
    ext: detected.ext,
    base64,
    dataUrl: `data:${detected.mime};base64,${base64}`,
  }
}

async function loadImageAsset(source: ResolvedSource, env: Env): Promise<LoadedImage> {
  if (source.kind === 'r2') {
    const obj = await env.BUCKET.get(source.r2Key)
    if (!obj) throw new Error('找不到已上传的参考图，请重新上传')
    if (obj.size === 0 || obj.size > MAX_REF_IMAGE_BYTES) {
      await obj.body?.cancel().catch(() => {})
      throw new Error('参考图大小异常')
    }
    const bytes = new Uint8Array(await obj.arrayBuffer())
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_REF_IMAGE_BYTES) {
      throw new Error('参考图大小异常')
    }
    const detected = detectImageFormat(bytes)
    if (!detected) throw new Error('参考图格式无效')
    const base64 = bytesToBase64(bytes)
    return {
      bytes,
      mime: detected.mime,
      ext: detected.ext,
      base64,
      dataUrl: `data:${detected.mime};base64,${base64}`,
    }
  }

  if (source.kind === 'gallery') {
    try {
      const assetRes = await env.ASSETS.fetch(new Request(`https://assets.local/${source.path}`))
      const ct = (assetRes.headers.get('content-type') || '').toLowerCase()
      if (assetRes.ok && ct.startsWith('image/')) {
        return await readResponseImage(assetRes, MAX_REF_IMAGE_BYTES)
      }
    } catch {
      // ignore and fall through
    }

    if (env.DEV_ASSETS_ORIGIN) {
      const devOrigins = Array.from(
        new Set([
          env.DEV_ASSETS_ORIGIN.replace(/\/+$/, ''),
          env.DEV_ASSETS_ORIGIN.replace('127.0.0.1', 'localhost').replace(/\/+$/, ''),
          env.DEV_ASSETS_ORIGIN.replace('localhost', '127.0.0.1').replace(/\/+$/, ''),
        ])
      )
      for (const origin of devOrigins) {
        try {
          const devUrl = `${origin}/${source.path}`
          const devRes = await fetch(devUrl, { signal: AbortSignal.timeout(10_000) })
          const ct = (devRes.headers.get('content-type') || '').toLowerCase()
          if (devRes.ok && ct.startsWith('image/')) {
            return await readResponseImage(devRes, MAX_REF_IMAGE_BYTES)
          }
        } catch {
          // try next dev origin
        }
      }
    }

    const cdnUrl = toPublicGalleryCdnUrl(source.path)
    const cdnRes = await fetch(cdnUrl, { signal: AbortSignal.timeout(20_000) })
    const cdnCt = (cdnRes.headers.get('content-type') || '').toLowerCase()
    if (!cdnRes.ok || !cdnCt.startsWith('image/')) {
      throw new Error(`无法读取本地或 CDN 参考图（${source.path}），请确认开发服务器已启动`)
    }
    return await readResponseImage(cdnRes, MAX_REF_IMAGE_BYTES)
  }

  const extRes = await safeExternalFetch(
    source.url,
    { method: 'GET', signal: AbortSignal.timeout(20_000) },
    env,
    20_000
  )
  return await readResponseImage(extRes, MAX_REF_IMAGE_BYTES)
}

function isPublicHttpsOrigin(origin: string): boolean {
  try {
    const u = new URL(origin)
    return u.protocol === 'https:' && !isPrivateOrLocalHostname(u.hostname)
  } catch {
    return false
  }
}

export function buildGeminiNativeEndpoint(baseUrl: string, model: string): {
  endpointUrl: string
  isOfficialGoogle: boolean
  isVertexEndpoint: boolean
} {
  const clean = baseUrl.trim().replace(/\/+$/, '')
  const parsed = new URL(clean)
  const host = parsed.hostname.toLowerCase()
  const pathname = parsed.pathname.replace(/\/+$/, '')
  const baseNoQuery = `${parsed.origin}${pathname}`
  const search = parsed.search || ''

  const isGoogleAiStudio = host === 'generativelanguage.googleapis.com'
  const isGoogleVertexHost =
    host === 'aiplatform.googleapis.com' || host.endsWith('-aiplatform.googleapis.com')
  const isVertexEndpoint =
    isGoogleVertexHost ||
    /\/publishers\/[^/]+(?:\/|$)/i.test(pathname) ||
    /\/projects\/[^/]+\/locations\//i.test(pathname)
  const isOfficialGoogle = isGoogleAiStudio || isGoogleVertexHost
  const encodedModel = encodeURIComponent(model)

  // 1. 已完整填写 :generateContent / :streamGenerateContent
  if (/:(?:stream)?generateContent$/i.test(pathname)) {
    return { endpointUrl: `${baseNoQuery}${search}`, isOfficialGoogle, isVertexEndpoint }
  }
  // 2. 已写到 /models/<modelId>
  if (/\/models\/[^/]+$/i.test(pathname)) {
    return { endpointUrl: `${baseNoQuery}:generateContent${search}`, isOfficialGoogle, isVertexEndpoint }
  }
  // 3. 已写到 /models（如 .../v1/publishers/google/models 或 .../v1beta/models）
  if (/\/models$/i.test(pathname)) {
    return { endpointUrl: `${baseNoQuery}/${encodedModel}:generateContent${search}`, isOfficialGoogle, isVertexEndpoint }
  }
  // 4. Vertex 路径（如 https://aiplatform.googleapis.com/v1/publishers/google 或中转站 .../publishers/google）
  if (/\/publishers\/[^/]+$/i.test(pathname)) {
    return {
      endpointUrl: `${baseNoQuery}/models/${encodedModel}:generateContent${search}`,
      isOfficialGoogle,
      isVertexEndpoint: true,
    }
  }
  // 5. 官方 Vertex 域名但未写 /publishers/google（如 https://aiplatform.googleapis.com 或 https://aiplatform.googleapis.com/v1）
  if (isGoogleVertexHost) {
    if (/^\/(v1|v1beta1|v1beta|v1alpha)(?:\/.*)?$/i.test(pathname)) {
      return {
        endpointUrl: `${baseNoQuery}/publishers/google/models/${encodedModel}:generateContent${search}`,
        isOfficialGoogle,
        isVertexEndpoint: true,
      }
    }
    return {
      endpointUrl: `${baseNoQuery}/v1/publishers/google/models/${encodedModel}:generateContent${search}`,
      isOfficialGoogle,
      isVertexEndpoint: true,
    }
  }
  // 6. 路径中已明确包含 API 版本前缀（如 /v1、/v1beta、/v1beta1、/v1alpha），直接拼接 /models/...，绝不再追加 /v1beta
  if (/\/(v1|v1beta1|v1beta|v1alpha)(?:\/|$)/i.test(pathname)) {
    return {
      endpointUrl: `${baseNoQuery}/models/${encodedModel}:generateContent${search}`,
      isOfficialGoogle,
      isVertexEndpoint,
    }
  }
  // 7. 纯域名或无版本前缀中转路径：默认补全 /v1beta/models/...
  return {
    endpointUrl: `${baseNoQuery}/v1beta/models/${encodedModel}:generateContent${search}`,
    isOfficialGoogle,
    isVertexEndpoint,
  }
}

/**
 * 将官方 Gemini / Vertex AI 的 /v1/ 端点自动切换为 beta 版本（Vertex -> /v1beta1/，AI Studio -> /v1beta/），
 * 以解锁 Nano Banana 3 的原生透明底、图层分解与分层 SVG 参数；非 /v1/ 或第三方路径保持原样。
 */
export function toGeminiBetaEndpoint(endpointUrl: string): string {
  try {
    const parsed = new URL(endpointUrl)
    const host = parsed.hostname.toLowerCase()
    const isVertexHost =
      host === 'aiplatform.googleapis.com' || host.endsWith('-aiplatform.googleapis.com')
    if (isVertexHost && /^\/v1\//i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/^\/v1\//i, '/v1beta1/')
      return parsed.toString()
    }
    if (host === 'generativelanguage.googleapis.com' && /^\/v1\//i.test(parsed.pathname)) {
      parsed.pathname = parsed.pathname.replace(/^\/v1\//i, '/v1beta/')
      return parsed.toString()
    }
    return endpointUrl
  } catch {
    return endpointUrl
  }
}

function buildGeminiNativeAuthRequest(
  baseUrl: string,
  model: string,
  apiKey: string,
  authMode: 'auto' | 'bearer' | 'goog_key' | 'both' = 'auto'
): { url: string; headers: Record<string, string> } {
  const { endpointUrl, isOfficialGoogle } = buildGeminiNativeEndpoint(baseUrl, model)
  const isOAuthToken = /^ya29\./i.test(apiKey)

  // 始终优先通过 x-goog-api-key 请求头鉴权，避免 API Key 落入 URL 查询串与追踪日志
  const useQueryKey = authMode === 'goog_key' && !isOfficialGoogle
  const useGoogHeader =
    authMode === 'goog_key' ||
    authMode === 'both' ||
    (authMode === 'auto' && !isOAuthToken)
  const useBearer =
    authMode === 'bearer' ||
    authMode === 'both' ||
    (authMode === 'auto' && (!isOfficialGoogle || isOAuthToken))

  const url = useQueryKey
    ? `${endpointUrl}${endpointUrl.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`
    : endpointUrl

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (useGoogHeader) headers['x-goog-api-key'] = apiKey
  if (useBearer) headers.Authorization = `Bearer ${apiKey}`
  return { url, headers }
}

function normalizeV1Base(baseUrl: string): string {
  const stripped = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/(?:images\/(?:edits|generations)|chat\/completions|responses)$/i, '')
    .replace(/\/v1beta$/i, '')
  return stripped.endsWith('/v1') ? stripped : `${stripped}/v1`
}

function readPartInlineImageUrl(part: any): string | null {
  if (part?.inlineData?.data) {
    return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`
  }
  if (part?.inline_data?.data) {
    return `data:${part.inline_data.mime_type || 'image/png'};base64,${part.inline_data.data}`
  }
  return null
}

function extractUniversalImage(json: any): string | null {
  if (json?.data?.[0]?.b64_json) return `data:image/png;base64,${json.data[0].b64_json}`
  if (json?.data?.[0]?.url) return json.data[0].url
  if (json?.data?.[0]?.image_url) return json.data[0].image_url

  if (Array.isArray(json?.output)) {
    for (const item of json.output) {
      if (item?.type === 'image_generation_call' && item?.result) {
        return `data:image/png;base64,${item.result}`
      }
    }
  }

  // Gemini 思考模型会先在 thought: true 的 part 中输出中间草稿图，必须跳过并取最终非思考成图
  const parts = json?.candidates?.[0]?.content?.parts || []
  let finalGeminiImage: string | null = null
  for (const p of parts) {
    if (!p || p.thought === true) continue
    const img = readPartInlineImageUrl(p)
    if (img) finalGeminiImage = img
  }
  if (finalGeminiImage) return finalGeminiImage

  const msg = json?.choices?.[0]?.message
  if (Array.isArray(msg?.images)) {
    let finalMsgImage: string | null = null
    for (const img of msg.images) {
      if (img && img.thought !== true && img.image_url?.url) {
        finalMsgImage = img.image_url.url
      }
    }
    if (finalMsgImage) return finalMsgImage
  }
  if (Array.isArray(msg?.content)) {
    let finalContentImage: string | null = null
    for (const part of msg.content) {
      if (!part || part.thought === true || part.type === 'thinking' || part.type === 'reasoning') {
        continue
      }
      if (part.type === 'image_url' && part.image_url?.url) {
        finalContentImage = part.image_url.url
        continue
      }
      const img = readPartInlineImageUrl(part)
      if (img) finalContentImage = img
    }
    if (finalContentImage) return finalContentImage
  }

  const text = typeof msg?.content === 'string' ? msg.content : ''
  const mdMatch = text.match(/!\[.*?\]\((data:image\/[^)]+|https?:\/\/[^\s)]+)\)/)
  if (mdMatch) return mdMatch[1]
  const urlMatch = text.match(/(https?:\/\/[^\s"'<>]+\.(?:png|jpg|jpeg|webp)[^\s"'<>]*)/i)
  if (urlMatch) return urlMatch[1]

  return null
}

const MAX_UPSTREAM_JSON_BYTES = 32 * 1024 * 1024

async function readUpstreamJson(res: Response): Promise<any> {
  const text = await readResponseTextWithLimit(res, MAX_UPSTREAM_JSON_BYTES)
  try {
    return JSON.parse(text)
  } catch {
    return { _raw: text.slice(0, 400) }
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

/** 判断异常是否发生在建立连接 / TLS 握手阶段（请求未发出，不存在重复扣费风险） */
function isPreRequestTransportError(message: string): boolean {
  return /client network socket disconnected before secure tls connection was established|proxy connect\b|econnrefused|enotfound|eai_again|本地开发代理连接失败/i.test(
    message
  )
}

function isUnsupportedParamError(message: string): boolean {
  return /does not support|unsupported|unrecognized|unknown (?:parameter|field)|extra (?:inputs?|fields?) (?:are|is) not permitted|additional properties|unexpected keyword|invalid (?:parameter|field|value)|is not allowed/i.test(
    message
  )
}

function isSafetyOrPolicyError(message: string): boolean {
  if (isUnsupportedParamError(message)) return false
  return /safety|prohibited|content_policy|content_filter|moderation_blocked|moderation_details|content[-_\s]?moderat(?:ed|ion)|\bmoderation\b|moderated|blocked|nsfw|sexual|policy|cannot generate|unable to generate|can't generate|违规|敏感|审核|拦截|模型未生成媒体|没能生成|无法生成/i.test(
    message
  )
}

function buildCodexResponsesUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '') || 'https://chatgpt.com/backend-api/codex'
  if (/\/responses$/i.test(clean)) return clean
  return `${clean}/responses`
}

function sniffPartialImageMime(b64: string, outputFormat?: unknown): string {
  const fmt = typeof outputFormat === 'string' ? outputFormat.trim().toLowerCase() : ''
  if (fmt === 'jpeg' || fmt === 'jpg') return 'image/jpeg'
  if (fmt === 'webp') return 'image/webp'
  if (fmt === 'png') return 'image/png'
  if (b64.startsWith('/9j/')) return 'image/jpeg'
  if (b64.startsWith('UklGR')) return 'image/webp'
  return 'image/png'
}

export function extractOpenAiImageSseFrame(
  evt: Record<string, unknown>,
  eventName = ''
): { kind: 'partial' | 'completed'; b64: string; mime: string; itemId?: string } | null {
  const evtType = (typeof evt.type === 'string' && evt.type) || eventName || ''
  if (
    evtType === 'response.image_generation_call.partial_image' &&
    typeof evt.partial_image_b64 === 'string' &&
    evt.partial_image_b64.length > 0
  ) {
    return {
      kind: 'partial',
      b64: evt.partial_image_b64,
      mime: sniffPartialImageMime(evt.partial_image_b64, evt.output_format),
      itemId: typeof evt.item_id === 'string' ? evt.item_id : 'img_0',
    }
  }
  if (
    (evtType === 'image_generation.partial_image' || evtType === 'image_edit.partial_image') &&
    typeof evt.b64_json === 'string' &&
    evt.b64_json.length > 0
  ) {
    return {
      kind: 'partial',
      b64: evt.b64_json,
      mime: sniffPartialImageMime(evt.b64_json, evt.output_format),
    }
  }
  if (
    (evtType === 'image_generation.completed' || evtType === 'image_edit.completed') &&
    typeof evt.b64_json === 'string' &&
    evt.b64_json.length > 0
  ) {
    return {
      kind: 'completed',
      b64: evt.b64_json,
      mime: sniffPartialImageMime(evt.b64_json, evt.output_format),
    }
  }
  return null
}

async function readUpstreamResponsesSse(
  res: Response,
  onPartialImage?: (dataUrl: string) => void
): Promise<any> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase()
  let prefetchedText: string | null = null
  if (!contentType.includes('text/event-stream')) {
    const rawText = await readResponseTextWithLimit(res, MAX_UPSTREAM_JSON_BYTES)
    const trimmed = rawText.trimStart()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.parse(rawText)
      } catch {
        // fall through to SSE / raw fallback
      }
    }
    if (!/(?:^|\n)\s*(?:event:|data:)/.test(trimmed)) {
      return { _raw: rawText.slice(0, 400) }
    }
    prefetchedText = rawText
  }

  let completedResponse: Record<string, unknown> | null = null
  let imagesApiCompletedB64: string | null = null
  let streamError: unknown = null
  const outputItemsById = new Map<string, Record<string, unknown>>()
  const orderedItemIds: string[] = []
  const imagePartialById = new Map<string, string>()
  const textDeltas: string[] = []
  const textDoneParts: string[] = []
  const refusalParts: string[] = []
  const seenEventTypes = new Set<string>()
  let eventName = ''
  let dataLines: string[] = []

  const flushEvent = () => {
    if (dataLines.length === 0) {
      eventName = ''
      return
    }
    const payloadStr = dataLines.join('\n').trim()
    dataLines = []
    const currentEvent = eventName
    eventName = ''
    if (!payloadStr || payloadStr === '[DONE]') return
    try {
      const evt = JSON.parse(payloadStr) as Record<string, unknown>
      const evtType =
        (typeof evt.type === 'string' && evt.type) || currentEvent || ''
      if (evtType && seenEventTypes.size < 16) {
        seenEventTypes.add(evtType)
      }

      const imgFrame = extractOpenAiImageSseFrame(evt, currentEvent)
      if (imgFrame) {
        if (imgFrame.kind === 'partial') {
          if (imgFrame.itemId) {
            imagePartialById.set(imgFrame.itemId, imgFrame.b64)
          }
          onPartialImage?.(`data:${imgFrame.mime};base64,${imgFrame.b64}`)
        } else {
          imagesApiCompletedB64 = imgFrame.b64
        }
        return
      }

      if (
        evtType === 'response.completed' ||
        evtType === 'response.done' ||
        evtType === 'response.incomplete'
      ) {
        if (evt.response && typeof evt.response === 'object') {
          completedResponse = evt.response as Record<string, unknown>
        }
      } else if (evtType === 'response.failed') {
        const respErr = (evt.response as Record<string, unknown> | undefined)?.error
        streamError = respErr ?? evt.error ?? evt
      } else if (evtType === 'error') {
        streamError = evt.error ?? evt
      } else if (evtType === 'response.output_text.delta' && typeof evt.delta === 'string') {
        textDeltas.push(evt.delta)
      } else if (evtType === 'response.output_text.done' && typeof evt.text === 'string' && evt.text.trim()) {
        textDoneParts.push(evt.text)
      } else if (evtType === 'response.refusal.delta' && typeof evt.delta === 'string') {
        refusalParts.push(evt.delta)
      } else if (evtType === 'response.refusal.done' && typeof evt.refusal === 'string' && evt.refusal.trim()) {
        if (refusalParts.length === 0) refusalParts.push(evt.refusal)
      } else if (evtType === 'response.content_part.done' && evt.part && typeof evt.part === 'object') {
        const part = evt.part as Record<string, unknown>
        if (typeof part.text === 'string' && part.text.trim()) {
          textDoneParts.push(part.text)
        } else if (typeof part.refusal === 'string' && part.refusal.trim()) {
          refusalParts.push(part.refusal)
        }
      } else if (evtType === 'response.output_item.done' && evt.item && typeof evt.item === 'object') {
        const item = evt.item as Record<string, unknown>
        const itemId =
          typeof item.id === 'string' && item.id
            ? item.id
            : `item_${orderedItemIds.length}`
        if (!outputItemsById.has(itemId)) {
          orderedItemIds.push(itemId)
        }
        outputItemsById.set(itemId, item)
      } else if (
        evtType === 'response.image_generation_call.completed' &&
        typeof evt.result === 'string'
      ) {
        const itemId = typeof evt.item_id === 'string' ? evt.item_id : 'img_0'
        imagePartialById.set(itemId, evt.result)
      }
    } catch {
      // ignore malformed SSE event line
    }
  }

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line === '') {
      flushEvent()
      return
    }
    if (line.startsWith(':')) return
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }

  let rawSnippet = ''
  const appendSnippet = (chunk: string) => {
    if (rawSnippet.length < 400) {
      rawSnippet += chunk.slice(0, 400 - rawSnippet.length)
    }
  }

  // 使用 ReadableStream 逐块按行流式解析，边消费边释放中间 partial_image 分片，防止多图 SSE 打爆 128MB 内存
  if (prefetchedText !== null) {
    appendSnippet(prefetchedText)
    for (const line of prefetchedText.split(/\r?\n/)) {
      processLine(line)
    }
  } else if (res.body) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    let totalBytes = 0
    const MAX_SSE_STREAM_BYTES = 64 * 1024 * 1024
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        totalBytes += value.byteLength
        if (totalBytes > MAX_SSE_STREAM_BYTES) {
          await reader.cancel().catch(() => {})
          throw new Error('上游 SSE 响应流超过体积上限')
        }
        const decoded = decoder.decode(value, { stream: true })
        appendSnippet(decoded)
        pending += decoded
        let newlineIdx = pending.indexOf('\n')
        while (newlineIdx !== -1) {
          processLine(pending.slice(0, newlineIdx))
          pending = pending.slice(newlineIdx + 1)
          newlineIdx = pending.indexOf('\n')
        }
      }
      const tail = decoder.decode()
      appendSnippet(tail)
      pending += tail
      if (pending) {
        processLine(pending)
      }
    } finally {
      reader.releaseLock()
    }
  } else {
    const rawText = await readResponseTextWithLimit(res, MAX_UPSTREAM_JSON_BYTES)
    appendSnippet(rawText)
    for (const line of rawText.split(/\r?\n/)) {
      processLine(line)
    }
  }
  flushEvent()

  const finalCompleted: Record<string, unknown> | null = completedResponse
  if (streamError && !finalCompleted && !imagesApiCompletedB64) {
    return { error: streamError }
  }
  if (imagesApiCompletedB64 && !finalCompleted) {
    return { data: [{ b64_json: imagesApiCompletedB64 }] }
  }

  const baseObj: Record<string, unknown> = finalCompleted ? Object.assign({}, finalCompleted) : {}
  const existingOutput = Array.isArray(baseObj.output)
    ? ([...baseObj.output] as Array<Record<string, unknown>>)
    : orderedItemIds.map((id) => outputItemsById.get(id)!).filter(Boolean)

  for (const [itemId, b64] of imagePartialById.entries()) {
    const existing = existingOutput.find(
      (item) => item && item.id === itemId && item.type === 'image_generation_call'
    )
    if (existing) {
      if (!existing.result) existing.result = b64
    } else {
      existingOutput.push({
        id: itemId,
        type: 'image_generation_call',
        status: 'completed',
        result: b64,
      })
    }
  }

  if (existingOutput.length > 0) {
    baseObj.output = existingOutput
  }
  const hasOutputText = typeof baseObj.output_text === 'string' && baseObj.output_text.trim().length > 0
  if (!hasOutputText) {
    if (textDeltas.length > 0) {
      baseObj.output_text = textDeltas.join('')
    } else if (textDoneParts.length > 0) {
      baseObj.output_text = textDoneParts.join('\n')
    }
  }
  if (refusalParts.length > 0) {
    baseObj._refusal = refusalParts.join('').trim()
  }
  if (seenEventTypes.size > 0) {
    baseObj._sseEvents = Array.from(seenEventTypes)
  }
  if (Object.keys(baseObj).length === 0) {
    return { _raw: rawSnippet }
  }
  return baseObj
}

function extractTextFromResponsesOutput(json: any): string | null {
  if (typeof json?.output_text === 'string' && json.output_text.trim()) {
    return json.output_text.trim()
  }
  const output = Array.isArray(json?.output) ? json.output : []
  const texts: string[] = []
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.text === 'string' && item.text.trim()) {
      texts.push(item.text.trim())
      continue
    }
    if (typeof item.content === 'string' && item.content.trim()) {
      texts.push(item.content.trim())
      continue
    }
    if (Array.isArray(item.content)) {
      for (const part of item.content) {
        if (!part || typeof part !== 'object') continue
        if (
          (part.type === 'output_text' || part.type === 'text' || !part.type) &&
          typeof part.text === 'string' &&
          part.text.trim()
        ) {
          texts.push(part.text.trim())
        }
      }
    }
  }
  const merged = texts.join('\n').trim()
  return merged || null
}

function extractResponsesEmptyReason(json: any, fallbackLabel: string): string {
  if (json?.error) {
    return summarizeUpstreamError(json, 200)
  }
  const refusals: string[] = []
  if (typeof json?._refusal === 'string' && json._refusal.trim()) {
    refusals.push(json._refusal.trim())
  }
  const output = Array.isArray(json?.output) ? json.output : []
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    if (typeof item.refusal === 'string' && item.refusal.trim()) {
      refusals.push(item.refusal.trim())
    }
    if (Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part && part.type === 'refusal' && typeof part.refusal === 'string' && part.refusal.trim()) {
          refusals.push(part.refusal.trim())
        }
      }
    }
  }
  if (refusals.length > 0) {
    return `模型安全策略拦截（refusal）：${refusals[0].slice(0, 160)}`
  }
  const status = typeof json?.status === 'string' ? json.status : ''
  const incompleteReason =
    typeof json?.incomplete_details?.reason === 'string' ? json.incomplete_details.reason : ''
  const itemTypes = output
    .map((item: any) => (item && typeof item.type === 'string' ? item.type : 'unknown'))
    .slice(0, 8)
  const diagParts: string[] = []
  if (status) diagParts.push(`status=${status}`)
  if (incompleteReason) diagParts.push(`reason=${incompleteReason}`)
  if (itemTypes.length > 0) diagParts.push(`output=[${itemTypes.join(',')}]`)
  if (Array.isArray(json?._sseEvents) && json._sseEvents.length > 0) {
    diagParts.push(`events=${json._sseEvents.slice(0, 6).join(',')}`)
  }
  if (diagParts.length === 0 && typeof json?._raw === 'string' && json._raw.trim()) {
    diagParts.push(`raw=${json._raw.replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  return diagParts.length > 0 ? `${fallbackLabel}（${diagParts.join(' · ')}）` : fallbackLabel
}

async function fetchUpstream(
  url: string,
  init: RequestInit,
  env: Env,
  timeoutMs = 60_000,
  options?: { parseSse?: boolean; onPartialImage?: (dataUrl: string) => void }
): Promise<{ res: Response; json: any }> {
  const controller = new AbortController()
  const timeoutErr = new Error(`请求超过 ${Math.round(timeoutMs / 1000)} 秒未返回完整响应`)
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        controller.abort(timeoutErr)
      } catch {
        // ignore abort error
      }
      reject(timeoutErr)
    }, timeoutMs)
  })
  try {
    return await Promise.race([
      (async () => {
        const res = await devProxyAwareFetch(
          url,
          { ...init, signal: controller.signal },
          env,
          timeoutMs
        )
        const json = options?.parseSse
          ? await readUpstreamResponsesSse(res, options.onPartialImage)
          : await readUpstreamJson(res)
        return { res, json }
      })(),
      timeoutPromise,
    ])
  } catch (err) {
    const msg = err instanceof Error ? err.message : '网络请求异常'
    throw new UpstreamError(`上游网络或超时异常：${msg}`, true)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function appendMultipartImages(
  fd: FormData,
  refs: Array<{ ref: string; loaded?: LoadedImage }>,
  fieldName: 'image[]' | 'image'
): string[] {
  const summaries: string[] = []
  refs.forEach((item, i) => {
    const loaded = item.loaded!
    const copy = new Uint8Array(loaded.bytes.byteLength)
    copy.set(loaded.bytes)
    const filename = `ref_${i + 1}.${loaded.ext}`
    fd.append(fieldName, new Blob([copy], { type: loaded.mime }), filename)
    summaries.push(`[Multipart ${filename} · ${loaded.mime} · ${(loaded.bytes.byteLength / 1024).toFixed(1)} KB]`)
  })
  return summaries
}

function maskSecretShort(val: string): string {
  const s = val.trim()
  if (s.length <= 8) return '***'
  return `***${s.slice(-4)}`
}

function sanitizeUrlForAudit(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    if (u.searchParams.has('key')) {
      const val = u.searchParams.get('key') || ''
      u.searchParams.set('key', maskSecretShort(val))
    }
    return u.toString()
  } catch {
    return rawUrl.replace(/([?&]key=)([^&]+)/gi, '$1***')
  }
}

function describeAuthHeaders(headers: Record<string, string>, rawUrl: string): string {
  const parts: string[] = []
  for (const [k, v] of Object.entries(headers)) {
    const lower = k.toLowerCase()
    if (lower === 'authorization') {
      const scheme = v.startsWith('Bearer ') ? 'Bearer ' : ''
      const raw = scheme ? v.slice(7) : v
      parts.push(`Authorization: ${scheme}${maskSecretShort(raw)}`)
    } else if (lower === 'x-goog-api-key') {
      parts.push(`x-goog-api-key: ${maskSecretShort(v)}`)
    }
  }
  try {
    const u = new URL(rawUrl)
    if (u.searchParams.has('key')) {
      parts.push(`?key=${maskSecretShort(u.searchParams.get('key') || '')}`)
    }
  } catch {
    // ignore
  }
  return parts.join(' + ') || 'none'
}

function sanitizeValueForAudit(val: unknown, keyName?: string, depth = 0): unknown {
  if (val === null || val === undefined || typeof val === 'number' || typeof val === 'boolean') {
    return val
  }
  if (typeof val === 'string') {
    if (/^data:image\//i.test(val)) {
      const idx = val.indexOf(';base64,')
      if (idx >= 0) {
        const prefix = val.slice(0, idx + 8)
        const b64Len = val.length - (idx + 8)
        const kb = ((b64Len * 3) / 4 / 1024).toFixed(1)
        return `${prefix}[省略 ${b64Len} 字符 (~${kb} KB)]`
      }
    }
    if ((keyName === 'b64_json' || keyName === 'data' || keyName === 'result' || keyName === 'outputs') && val.length > 200 && !/^https?:\/\//i.test(val)) {
      const kb = ((val.length * 3) / 4 / 1024).toFixed(1)
      return `[Base64 · ${val.length} 字符 (~${kb} KB)]`
    }
    const maxLen = keyName === 'prompt' || keyName === 'text' ? 12_000 : 4_000
    if (val.length > maxLen) {
      return `${val.slice(0, maxLen)}... [已截断，总长 ${val.length} 字符]`
    }
    return val
  }
  if (depth > 8) {
    return '[Nesting Limit]'
  }
  if (Array.isArray(val)) {
    const sliced = val.length > 40 ? [...val.slice(0, 40), `... (省略剩余 ${val.length - 40} 项)`] : val
    return sliced.map((item) => sanitizeValueForAudit(item, keyName, depth + 1))
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = sanitizeValueForAudit(v, k, depth + 1)
    }
    return out
  }
  return String(val)
}

function summarizeUpstreamError(json: any, status: number): string {
  const topError =
    typeof json?.error === 'string' && json.error.trim()
      ? json.error.trim()
      : json?.error?.message
  return (
    json?.data?.error ||
    topError ||
    json?.message ||
    json?.code ||
    json?._raw ||
    `请求失败 (HTTP ${status})`
  )
}

interface WaveSpeedModelSpec {
  imageMode: 'none' | 'single' | 'array'
  maxImages: number
  sizeMode: 'aspect_resolution' | 'size' | 'aspect_only' | 'none'
  resolutions?: readonly string[]
  minDim?: number
  maxDim?: number
  outputFormats?: readonly ('png' | 'jpeg' | 'webp' | 'gif')[]
  supportsSeed?: boolean
  maxPromptChars?: number
}

const WAVESPEED_MODEL_SPECS: Record<string, WaveSpeedModelSpec> = {
  'bytedance/seedream-v5.5/edit': {
    imageMode: 'array',
    maxImages: 10,
    sizeMode: 'aspect_resolution',
    resolutions: ['1k', '1.5k', '2k'],
    outputFormats: ['jpeg', 'png'],
  },
  'bytedance/seedream-v5.5': {
    imageMode: 'none',
    maxImages: 0,
    sizeMode: 'aspect_resolution',
    resolutions: ['1k', '1.5k', '2k'],
    outputFormats: ['jpeg', 'png'],
  },
  'minimax/image-01/image-to-image': {
    imageMode: 'single',
    maxImages: 1,
    sizeMode: 'size',
    minDim: 512,
    maxDim: 2048,
    supportsSeed: true,
    maxPromptChars: 1500,
  },
  'minimax/image-01/text-to-image': {
    imageMode: 'none',
    maxImages: 0,
    sizeMode: 'size',
    minDim: 512,
    maxDim: 2048,
    supportsSeed: true,
    maxPromptChars: 1500,
  },
  'x-ai/grok-imagine-image/edit': {
    imageMode: 'single',
    maxImages: 1,
    sizeMode: 'none',
  },
  'x-ai/grok-imagine-image/text-to-image': {
    imageMode: 'none',
    maxImages: 0,
    sizeMode: 'aspect_only',
    outputFormats: ['jpeg', 'png'],
  },
}

/**
 * 规范化 WaveSpeed 模型 ID，按是否携带参考图双向匹配文生图 / 图生图端点：
 * - ByteDance Seedream 系列（v4/v4.5/v5.0-lite/v5.5 等）：文生图为裸模型 ID（无 /text-to-image），图生图为 /edit
 * - MiniMax Image-01：文生图为 /text-to-image，图生图为 /image-to-image
 * - 其他模型（如 x-ai/grok-imagine-image、google/nano-banana-*、openai/gpt-image-*）：文生图为 /text-to-image，图生图为 /edit
 */
function resolveWaveSpeedModelId(rawModel: string, hasReferenceImages = true): string {
  const cleaned = rawModel.trim().replace(/^\/+/, '').replace(/\/+$/, '')
  const isSeedreamSeries = /^bytedance\/seedream-[^/]+(?:\/|$)/i.test(cleaned)

  if (!hasReferenceImages) {
    if (isSeedreamSeries) {
      return cleaned.replace(/\/(?:edit(?:-sequential)?|image-to-image|text-to-image)$/i, '')
    }
    if (/\/(?:edit|image-to-image)$/i.test(cleaned)) {
      return cleaned.replace(/\/(?:edit|image-to-image)$/i, '/text-to-image')
    }
    return cleaned
  }

  if (isSeedreamSeries) {
    if (/^bytedance\/seedream-[^/]+$/i.test(cleaned)) {
      return `${cleaned}/edit`
    }
    if (/\/text-to-image$/i.test(cleaned)) {
      return cleaned.replace(/\/text-to-image$/i, '/edit')
    }
    return cleaned
  }
  if (/^minimax\/image-01\/text-to-image$/i.test(cleaned)) {
    return cleaned.replace(/\/text-to-image$/i, '/image-to-image')
  }
  if (/\/text-to-image$/i.test(cleaned)) {
    return cleaned.replace(/\/text-to-image$/i, '/edit')
  }
  return cleaned
}

/** 根据 WaveSpeed 模型 ID 获取精确约束或推断自定义模型默认规格 */
function getWaveSpeedModelSpec(modelId: string): WaveSpeedModelSpec {
  const lower = modelId.toLowerCase()
  const exact = WAVESPEED_MODEL_SPECS[modelId] ?? WAVESPEED_MODEL_SPECS[lower]
  if (exact) return exact

  if (/^bytedance\/seedream-[^/]+$/.test(lower)) {
    return {
      imageMode: 'none',
      maxImages: 0,
      sizeMode: 'aspect_resolution',
      resolutions: ['1k', '1.5k', '2k'],
      outputFormats: ['jpeg', 'png'],
    }
  }
  if (/\/text-to-image$/.test(lower)) {
    return {
      imageMode: 'none',
      maxImages: 0,
      sizeMode: 'aspect_resolution',
      resolutions: ['1k', '2k', '4k'],
      outputFormats: ['png', 'jpeg', 'webp'],
    }
  }
  if (/kontext|image-to-image/.test(lower)) {
    return {
      imageMode: 'single',
      maxImages: 1,
      sizeMode: 'size',
      minDim: 512,
      maxDim: 2048,
      outputFormats: ['png', 'jpeg', 'webp'],
      supportsSeed: true,
    }
  }
  return {
    imageMode: 'array',
    maxImages: 10,
    sizeMode: 'aspect_resolution',
    resolutions: ['1k', '2k', '4k'],
    outputFormats: ['png', 'jpeg'],
  }
}

/** 从供应商 Base URL 提取 WaveSpeed /api/v3 根路径并构造提交、轮询与文件上传地址 */
function buildWaveSpeedEndpoints(baseUrl: string): {
  apiV3Root: string
  submitUrl: (modelId: string) => string
  pollUrl: (taskId: string) => string
  mediaUploadUrl: string
} {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  const match = trimmed.match(/^(.*?\/api\/v3)(?:\/.*)?$/i)
  const apiV3Root = match ? match[1] : `${trimmed}/api/v3`
  return {
    apiV3Root,
    submitUrl: (modelId: string) => `${apiV3Root}/${modelId.trim().replace(/^\/+/, '')}`,
    pollUrl: (taskId: string) => `${apiV3Root}/predictions/${encodeURIComponent(taskId)}/result`,
    mediaUploadUrl: `${apiV3Root}/media/uploads`,
  }
}

/** 按比例与目标分辨率计算符合 WaveSpeed 模型上下限的 "W*H" 像素字符串 */
function computeWaveSpeedPixelSize(
  aspectRatio: StudioAspectRatio,
  resolution: StudioResolution | null | undefined,
  minDim: number,
  maxDim: number
): string {
  const resTier = resolution || '1.5K'
  const round8 = (n: number) => Math.max(8, Math.round(n / 8) * 8)

  const presets1k: Record<StudioAspectRatio, [number, number]> = {
    '1:1': [1024, 1024],
    '3:4': [768, 1024],
    '4:3': [1024, 768],
    '9:16': [576, 1024],
    '16:9': [1024, 576],
  }
  const presets2kLarge: Record<StudioAspectRatio, [number, number]> = {
    '1:1': [2048, 2048],
    '3:4': [1728, 2304],
    '4:3': [2304, 1728],
    '9:16': [1440, 2560],
    '16:9': [2560, 1440],
  }
  const presets2kStd: Record<StudioAspectRatio, [number, number]> = {
    '1:1': [2048, 2048],
    '3:4': [1536, 2048],
    '4:3': [2048, 1536],
    '9:16': [1152, 2048],
    '16:9': [2048, 1152],
  }
  const presets1536: Record<StudioAspectRatio, [number, number]> = {
    '1:1': [1536, 1536],
    '3:4': [1152, 1536],
    '4:3': [1536, 1152],
    '9:16': [864, 1536],
    '16:9': [1536, 864],
  }
  let [w, h] =
    resTier === '1K'
      ? presets1k[aspectRatio]
      : resTier === '1.5K'
        ? presets1536[aspectRatio]
        : maxDim >= 2560
          ? presets2kLarge[aspectRatio]
          : maxDim >= 2048
            ? presets2kStd[aspectRatio]
            : presets1536[aspectRatio]

  const minSide = Math.min(w, h)
  if (minSide < minDim) {
    const scale = minDim / minSide
    w = round8(w * scale)
    h = round8(h * scale)
  }
  const maxSide = Math.max(w, h)
  if (maxSide > maxDim) {
    const scale = maxDim / maxSide
    w = round8(w * scale)
    h = round8(h * scale)
  }
  w = Math.max(minDim, Math.min(maxDim, w))
  h = Math.max(minDim, Math.min(maxDim, h))
  return `${w}*${h}`
}

/** 解析 WaveSpeed 允许的 resolution 枚举（自动向下或向上钳制到模型支持范围） */
function pickWaveSpeedResolution(
  allowed: readonly string[] | undefined,
  requested: StudioResolution | null | undefined
): string | undefined {
  if (!allowed || allowed.length === 0) return undefined
  const desired = (requested || '1.5K').toLowerCase()
  if (allowed.includes(desired)) return desired
  const order = ['0.5k', '1k', '1.5k', '2k', '4k', '8k']
  const desiredRank = order.indexOf(desired)
  let best = allowed[0]
  let bestDist = Infinity
  for (const cand of allowed) {
    const rank = order.indexOf(cand)
    const dist = rank >= 0 && desiredRank >= 0 ? Math.abs(rank - desiredRank) : 99
    if (dist < bestDist) {
      bestDist = dist
      best = cand
    }
  }
  return best
}

/** 适配单图拼合占位符及模型提示词长度上限（如 MiniMax Image-01 限制 1500 字符） */
function formatWaveSpeedPrompt(
  prompt: string,
  spec: WaveSpeedModelSpec,
  selectedCount: number,
  usedCollapsedStitched: boolean
): string {
  let formatted = prompt
  if (usedCollapsedStitched && selectedCount === 1) {
    formatted = formatted.replace(/<IMAGE_\d+>/gi, '<IMAGE_0>')
  }
  if (spec.maxPromptChars && formatted.length > spec.maxPromptChars) {
    formatted = formatted.slice(0, spec.maxPromptChars).trimEnd()
  }
  return formatted
}

/** 使用 WaveSpeed Presigned /api/v3/media/uploads 上传本地或 R2 参考图，失败时自动退回 Base64 Data URL */
async function uploadWaveSpeedMediaIfNeeded(
  item: { source: ResolvedSource; ref: string; loaded?: LoadedImage },
  mediaUploadUrl: string,
  apiKey: string,
  env: Env
): Promise<string> {
  if (!item.loaded) return item.ref
  const loaded = item.loaded
  try {
    const ext = loaded.ext || 'png'
    const filename = `ref-${item.source.slot}.${ext}`
    const metaRes = await devProxyAwareFetch(
      mediaUploadUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          filename,
          size: loaded.bytes.byteLength,
          content_type: loaded.mime,
        }),
        signal: AbortSignal.timeout(25_000),
      },
      env,
      25_000
    )
    if (!metaRes.ok) return item.ref
    const metaJson = await readUpstreamJson(metaRes)
    const uploadUrlRaw = metaJson?.data?.upload?.url || metaJson?.data?.upload_url
    const downloadUrlRaw = metaJson?.data?.download_url || metaJson?.data?.url
    const safeUploadUrl = typeof uploadUrlRaw === 'string' ? validateExternalImageUrl(uploadUrlRaw) : null
    const safeDownloadUrl = typeof downloadUrlRaw === 'string' ? validateExternalImageUrl(downloadUrlRaw) : null
    if (!safeUploadUrl || !safeDownloadUrl) return item.ref

    const putHeaders: Record<string, string> = {}
    const signedHeaders = metaJson?.data?.upload?.headers
    if (signedHeaders && typeof signedHeaders === 'object') {
      for (const [k, v] of Object.entries(signedHeaders as Record<string, unknown>)) {
        const lower = k.toLowerCase()
        if (
          typeof v === 'string' &&
          v &&
          lower !== 'authorization' &&
          lower !== 'host' &&
          lower !== 'content-length'
        ) {
          putHeaders[k] = v
        }
      }
    }
    if (!Object.keys(putHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      putHeaders['Content-Type'] = loaded.mime
    }

    const putRes = await devProxyAwareFetch(
      safeUploadUrl.toString(),
      {
        method: 'PUT',
        headers: putHeaders,
        body: loaded.bytes,
        signal: AbortSignal.timeout(40_000),
      },
      env,
      40_000
    )
    if (!putRes.ok) return item.ref
    return safeDownloadUrl.toString()
  } catch {
    return item.ref
  }
}

/** 从 WaveSpeed 任务响应或输出数组中提取成图 URL 或标准 Data URL */
function extractWaveSpeedOutput(json: any): string | null {
  const dataObj = json?.data && !Array.isArray(json.data) ? json.data : json
  const outputs = Array.isArray(dataObj?.outputs) ? dataObj.outputs : []
  for (const entry of outputs) {
    if (typeof entry === 'string' && entry.trim()) {
      const s = entry.trim()
      if (/^(?:https?:\/\/|data:image\/)/i.test(s)) return s
      if (s.length > 64) return `data:image/png;base64,${s}`
    } else if (entry && typeof entry === 'object') {
      const candidate = entry.url || entry.image_url || entry.download_url
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
      if (typeof entry.b64_json === 'string' && entry.b64_json.trim()) {
        return `data:image/png;base64,${entry.b64_json.trim()}`
      }
    }
  }
  return extractUniversalImage(json)
}

/** 解析 HTTP Retry-After 响应头为毫秒数（限定在 1s~10s） */
function parseRetryAfterMs(res: Response, fallbackMs: number): number {
  const raw = res.headers.get('retry-after')
  if (!raw) return fallbackMs
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(10_000, Math.max(1_000, Math.round(seconds * 1000)))
  }
  return fallbackMs
}

/** 遇到未知/自定义 WaveSpeed 模型的 HTTP 400 参数校验失败时尝试就地兼容降级字段 */
function adaptWaveSpeedPayloadOn400(payload: Record<string, unknown>, message: string): boolean {
  if (!message) return false
  let changed = false

  if (/\bimage\b.*is a required|field required.*\bimage\b|missing.*\bimage\b/i.test(message) && Array.isArray(payload.images)) {
    const first = payload.images[0]
    delete payload.images
    if (first !== undefined) payload.image = first
    return true
  }
  if (/\bimages\b.*is a required|field required.*\bimages\b|missing.*\bimages\b/i.test(message) && typeof payload.image === 'string') {
    payload.images = [payload.image]
    delete payload.image
    return true
  }

  // 提取校验消息中指出的具体未允许字段名并剔除
  const fieldMatches = message.matchAll(/['"`]([a-z_][a-z0-9_]*)['"`]\s*(?:was unexpected|is not allowed|not permitted|unknown|unsupported|unexpected)/gi)
  for (const m of fieldMatches) {
    const field = m[1]
    if (field && field !== 'prompt' && field in payload) {
      delete payload[field]
      changed = true
    }
  }
  if (changed) return true

  // 针对未显式点名字段的额外属性错误按保守顺序剥离可选字段
  if (/additional properties|extra (?:inputs?|fields?)|unsupported|unknown/i.test(message)) {
    for (const optKey of [
      'complexity',
      'input_fidelity',
      'background',
      'strength',
      'seed',
      'output_format',
      'quality',
      'resolution',
      'size',
      'aspect_ratio',
    ]) {
      if (optKey in payload) {
        delete payload[optKey]
        return true
      }
    }
  }

  return false
}

/** 将 0 起始的 `<IMAGE_k>` 占位符转为 1 起始的 `图1`/`图2`（供 GPT Image、Grok Imagine、Dreamina 等按 1 起始顺序解析参考图的模型使用） */
function replaceImageTagsWithOneBased(prompt: string): string {
  return prompt
    .replace(/<IMAGE_(\d+)>/gi, (_match, numStr) => `图${Number(numStr) + 1}`)
    .trim()
}

/**
 * 为 Grok 准备参考图数组与提示词：
 * 1. Grok 最多支持 5 张参考图；
 * 2. `grok-imagine-image-2.0` 按 `images` 数组 1 起始自然顺序解析多图（`<IMAGE_0>` 为视频模型语法），
 *    因此将 `<IMAGE_k>` 转为 `图(k+1)`，并在仅使用旧版 `图1/图2/...` 时将姿势图置为 `图1`。
 */
function prepareGrokInputs(
  prompt: string,
  resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>,
): {
  refsLimited: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  grokPrompt: string
} {
  const rawRefs = resolvedAll.slice(0, 5)
  const hasExplicitTags = /<IMAGE_\d+>/i.test(prompt)
  if (hasExplicitTags || rawRefs.length <= 1) {
    return { refsLimited: rawRefs, grokPrompt: replaceImageTagsWithOneBased(prompt) }
  }

  const poseIdxInRaw = rawRefs.findIndex((item) => item.source.slot === 'pose')
  const indexedRefs = rawRefs.map((item, idx) => ({ item, origNum: idx + 1 }))
  const orderedRefs =
    poseIdxInRaw > 0
      ? [
          indexedRefs[poseIdxInRaw],
          ...indexedRefs.slice(0, poseIdxInRaw),
          ...indexedRefs.slice(poseIdxInRaw + 1),
        ]
      : indexedRefs

  const refsLimited = orderedRefs.map((entry) => entry.item)
  const origNumToNewNum = new Map<number, number>(
    orderedRefs.map((entry, newIdx) => [entry.origNum, newIdx + 1]),
  )

  const grokPrompt = prompt
    .replace(/(?<![\dA-Za-z])图([1-9]\d*)(?!\d)/g, (match, numStr) => {
      const mappedNum = origNumToNewNum.get(Number(numStr))
      return mappedNum !== undefined ? `图${mappedNum}` : match
    })
    .replace(/ {2,}/g, ' ')
    .trim()

  return { refsLimited, grokPrompt }
}

/**
 * 预处理 Muse 2 API 输入：
 * 1. 参考图上限 10 张；
 * 2. muse2api 通过 1 起始的 `[图N]` 识别提示词与附件索引映射，
 *    将主提示词中的 0 起始 `<IMAGE_k>` 转换为 `[图(k+1)]`，并将 `图1/图2/...` 统一转换为 `[图1]/[图2]/...`；
 * 3. 明确指示直接执行图像生成，避免 Muse 网页智能体只回文字建议。
 */
function prepareMuseInputs(
  prompt: string,
  resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
): {
  refsLimited: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  musePrompt: string
} {
  const refsLimited = resolvedAll.slice(0, 10)
  const converted = prompt
    .replace(/<IMAGE_(\d+)>/gi, (_match, numStr) => `[图${Number(numStr) + 1}]`)
    .replace(/\[(?:图|图片)([1-9]\d*)\]/g, '[图$1]')
    .replace(/(?<![[\dA-Za-z])图([1-9]\d*)(?!\d|\])/g, '[图$1]')
    .trim()
  const musePrompt = `${converted}\n• 输出指令：请直接调用图像生成能力绘制并输出唯一一张最终成图，不要回复纯文字方案、建议或询问。`
  return { refsLimited, musePrompt }
}

const GEMINI_LAYOUT_NEGATIVE_TERM_RE =
  /(分屏|拼图|拼贴|多宫格|宫格|多视图|多角度|对比图|前后对比|对比|三视图|设定表|重复人物|同人重复|双胞胎|分格|split[\s-]*screen|collage|multi[\s-]*(?:grid|view|panel)|comparison|duplicate|twins)/i

/** 为 Gemini 原生多图模态构造紧邻每张参考图的短标签，避免裸图序混淆 */
function buildGeminiRefPartLabel(source: ResolvedSource, num: number): string {
  switch (source.slot) {
    case 'pose':
      return `图${num}（姿势参考：提取人物动作姿态、朝向与构图景别，忽略文字编号及底色）：`
    case 'costume':
      return `图${num}（服装参考：提取服装与配饰的款式、配色与材质细节，自然贴合人物可见身体，忽略原图姿态与背景）：`
    case 'portrait':
      return `图${num}（人像参考：提取脸型五官、神态与发型发色，忽略原图构图与穿搭）：`
    case 'stitched':
      return `图${num}（分区拼合参考：仅提取各区要素，彻底去除边框、分隔线与标注文字，融合生成唯一单幅连续画面）：`
    default:
      return source.label
        ? `图${num}（补充参考：${source.label}）：`
        : `图${num}（补充参考）：`
  }
}

/**
 * 预处理 Google Gemini 生图提示词：
 * 1. 将 `<IMAGE_k>` 转换为 1 起始的 `图1/图2/...`，与附件顺序严格对齐；
 * 2. 剔除易在 Gemini/Nano Banana 注意力中反向激活分格拼图的否定词（“避免：分屏，拼图，对比图...”）。
 */
function prepareGeminiInputs(prompt: string): string {
  const normalized = replaceImageTagsWithOneBased(prompt).replace(/拼合参考图图(\d+)/g, '拼合参考图$1')

  const filteredLines: string[] = []
  for (const line of normalized.split(/\r?\n/)) {
    const avoidMatch = line.match(/^避免[：:]\s*(.+)$/)
    if (!avoidMatch) {
      filteredLines.push(line)
      continue
    }
    const keptTerms = avoidMatch[1]
      .split(/[，,、；;]+/)
      .map((item) => item.trim())
      .filter((item) => item && !GEMINI_LAYOUT_NEGATIVE_TERM_RE.test(item))
    if (keptTerms.length > 0) {
      filteredLines.push(`避免：${keptTerms.join('，')}`)
    }
  }

  return filteredLines.join('\n').trim()
}

/** 执行 Muse 2 API 异步生图任务 (/v1/images/tasks -> 轮询 /v1/images/tasks/{task_id})，彻底规避反代长连接超时 */
async function runMuseTaskGeneration(args: {
  env: Env
  v1BaseUrl: string
  apiKey: string
  model: string
  prompt: string
  aspectRatio: GenerationAspectRatio
  museCfg: MuseParams
  refsLimited: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  trackedFetch: (spec: TrackedFetchSpec) => Promise<{ res: Response; json: any }>
  attemptState: { current: GenerationAttemptTrace | null }
  emitPendingFailure: (errMsg: string, retryable: boolean | null, safetyBlocked: boolean | null) => void
  onStage?: GenerationTraceContext['onStage']
}): Promise<{ res: Response; json: any; outputRef: string | null }> {
  const {
    env,
    v1BaseUrl,
    apiKey,
    model,
    prompt,
    aspectRatio,
    museCfg,
    refsLimited,
    trackedFetch,
    attemptState,
    emitPendingFailure,
    onStage,
  } = args

  const effectiveMuseRatio =
    aspectRatio === 'auto'
      ? null
      : !museCfg.aspectRatio || museCfg.aspectRatio === 'auto'
        ? aspectRatio
        : museCfg.aspectRatio
  const payload: Record<string, unknown> = {
    model,
    prompt,
    ...(effectiveMuseRatio ? { aspect_ratio: effectiveMuseRatio } : {}),
    response_format: museCfg.responseFormat || 'b64_json',
  }
  if (refsLimited.length > 0) {
    payload.images = refsLimited.map((item) => item.ref)
  }

  const { res, json } = await trackedFetch({
    url: `${v1BaseUrl}/images/tasks`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(payload),
    auditParams: payload,
    timeoutMs: 90_000,
  })

  if (!res.ok) {
    const errMsg = summarizeUpstreamError(json, res.status)
    const fullMsg = `[${PROVIDER_META.muse.shortName}] ${errMsg}`
    const safety = isSafetyOrPolicyError(errMsg)
    const retryable = isRetryableStatus(res.status) && !safety
    emitPendingFailure(fullMsg, retryable, safety)
    throw new UpstreamError(fullMsg, retryable, res.status, safety)
  }

  const taskId = String(json?.task_id || json?.id || json?.data?.task_id || json?.data?.id || '').trim()
  if (taskId && attemptState.current?.response && !attemptState.current.response.requestId) {
    attemptState.current.response.requestId = taskId
  }

  const immediateStatus = typeof json?.status === 'string' ? json.status.toLowerCase() : ''
  const immediateOut = extractUniversalImage(json)
  if ((immediateStatus === 'completed' || !immediateStatus) && immediateOut) {
    return { res, json, outputRef: immediateOut }
  }

  if (!taskId) {
    const errMsg = summarizeUpstreamError(json, res.status || 502)
    const fullMsg = `[${PROVIDER_META.muse.shortName}] 未返回异步任务 ID：${errMsg}`
    emitPendingFailure(fullMsg, false, false)
    throw new UpstreamError(fullMsg, false, res.status || 502, false)
  }

  const pollUrl = `${v1BaseUrl}/images/tasks/${encodeURIComponent(taskId)}`
  const pollStartedAt = Date.now()
  // 对齐 muse2api 上游默认超时（MUSE2API_IMAGE_TIMEOUT=240s），留 10s 余量避免 130~240s 正常出图被误判超时重跑
  const maxPollDurationMs = 250_000
  let consecutivePollErrors = 0
  let pollIdx = 0

  while (Date.now() - pollStartedAt < maxPollDurationMs) {
    const waitMs = pollIdx === 0 ? 5_000 : 4_000
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    pollIdx += 1

    await onStage?.('generating', '缪斯织梦绘制中…')

    let pollRes: Response
    let pollJson: any
    try {
      const fetched = await fetchUpstream(
        pollUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
        },
        env,
        25_000
      )
      pollRes = fetched.res
      pollJson = fetched.json
    } catch (err) {
      consecutivePollErrors += 1
      if (consecutivePollErrors <= 4) {
        continue
      }
      const msg = err instanceof Error ? err.message : '轮询任务状态超时'
      const fullMsg = `[${PROVIDER_META.muse.shortName}] ${msg}`
      emitPendingFailure(fullMsg, false, false)
      throw new UpstreamError(fullMsg, false, 504, false)
    }

    if (!pollRes.ok) {
      const errMsg = summarizeUpstreamError(pollJson, pollRes.status)
      if (isRetryableStatus(pollRes.status) && consecutivePollErrors < 4) {
        consecutivePollErrors += 1
        continue
      }
      const safety = isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META.muse.shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, pollRes.status, safety)
    }

    consecutivePollErrors = 0
    const pollStatus = typeof pollJson?.status === 'string' ? pollJson.status.toLowerCase() : ''

    if (pollStatus === 'completed') {
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: true,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      return { res: pollRes, json: pollJson, outputRef: extractUniversalImage(pollJson) }
    }

    if (pollStatus === 'failed' || pollStatus === 'cancelled' || pollStatus === 'timeout') {
      const errMsg = summarizeUpstreamError(pollJson, 502)
      const safety = isSafetyOrPolicyError(errMsg)
      const retryable = !safety && /timeout|502|503|busy|overload|拥挤|繁忙|重绘|重试/i.test(errMsg)
      const fullMsg = `[${PROVIDER_META.muse.shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, retryable, safety)
      throw new UpstreamError(fullMsg, retryable, 502, safety)
    }
  }

  const timeoutMsg = `[${PROVIDER_META.muse.shortName}] 生成任务轮询超时 (task: ${taskId})`
  // 已完整等待 250s 仍无结果，再重跑一轮会超过全站 processingTimeoutSec(360s) 导致中途被回收
  emitPendingFailure(timeoutMsg, false, false)
  throw new UpstreamError(timeoutMsg, false, 504, false)
}

interface TrackedFetchSpec {
  url: string
  headers: Record<string, string>
  body: BodyInit
  auditParams: Record<string, unknown>
  modelOverride?: string
  timeoutMs?: number
  parseSse?: boolean
  onPartialImage?: (dataUrl: string) => void
  triggerOverride?: {
    triggerType: GenerationAttemptTriggerType
    triggerReason: string
    previousError: string
  }
}

/** 将平台标准 `<IMAGE_k>` 占位符转为 Dreamina 易理解的 `图1`/`图2`（不附带任何 Muse 专用后缀） */
function formatDreaminaPrompt(prompt: string): string {
  return replaceImageTagsWithOneBased(prompt)
}

/** 统一执行 Dreamina 浏览器桥 (scripts/dreamina-bridge: /v1/images/generations -> 轮询 -> /v1/download 取原图) */
async function runDreaminaGeneration(args: {
  env: Env
  provider: ImageProviderId
  baseUrl: string
  apiKey: string
  rawModel: string
  prompt: string
  aspectRatio?: string | null
  resolution?: string | null
  resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  dreaminaOpts: DreaminaChannelOptions
  trackedFetch: (spec: TrackedFetchSpec) => Promise<{ res: Response; json: any }>
  attemptState: { current: GenerationAttemptTrace | null }
  emitPendingFailure: (errMsg: string, retryable: boolean | null, safetyBlocked: boolean | null) => void
  onStage?: GenerationTraceContext['onStage']
}): Promise<{ res: Response; json: any; outputRef: string | null }> {
  const {
    env,
    provider,
    baseUrl,
    apiKey,
    rawModel,
    prompt,
    aspectRatio,
    resolution,
    resolvedAll,
    dreaminaOpts,
    trackedFetch,
    attemptState,
    emitPendingFailure,
    onStage,
  } = args

  const v1 = normalizeV1Base(baseUrl)
  const origin = new URL(baseUrl).origin
  const model = rawModel.trim() || 'seedream-5.0-flash'
  const selectedRefs = resolvedAll.slice(0, 6)

  const payload: Record<string, unknown> = {
    model,
    prompt: formatDreaminaPrompt(prompt),
  }
  if (aspectRatio && aspectRatio.trim() && aspectRatio.trim() !== 'auto') {
    payload.aspect_ratio = aspectRatio.trim()
  }
  if (resolution && resolution.trim()) {
    payload.resolution = resolution.trim()
  }
  if (selectedRefs.length > 0) {
    payload.ref_images = selectedRefs.map((item) => item.ref)
  }

  const bridgeHeaders: Record<string, string> = {
    'x-bridge-token': apiKey,
    Authorization: `Bearer ${apiKey}`,
  }

  const { res, json } = await trackedFetch({
    url: `${v1}/images/generations`,
    headers: {
      'Content-Type': 'application/json',
      ...bridgeHeaders,
    },
    body: JSON.stringify(payload),
    auditParams: payload,
    timeoutMs: 90_000,
  })

  if (!res.ok) {
    const errMsg = summarizeUpstreamError(json, res.status)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
    const safety = isSafetyOrPolicyError(errMsg)
    const nonRetryable = res.status === 401 || res.status === 403 || /invalid token/i.test(errMsg)
    const retryable = isRetryableStatus(res.status) && !safety && !nonRetryable
    emitPendingFailure(fullMsg, retryable, safety)
    throw new UpstreamError(fullMsg, retryable, res.status, safety)
  }

  const taskId = String(json?.id || json?.task_id || '').trim()
  if (taskId && attemptState.current?.response && !attemptState.current.response.requestId) {
    attemptState.current.response.requestId = taskId
  }

  if (!taskId) {
    const errMsg = summarizeUpstreamError(json, res.status || 502)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] Dreamina 桥未返回任务 ID：${errMsg}`
    emitPendingFailure(fullMsg, false, false)
    throw new UpstreamError(fullMsg, false, res.status || 502, false)
  }

  const pollUrl = `${v1}/images/generations/${encodeURIComponent(taskId)}`
  const pollStartedAt = Date.now()
  const maxPollDurationMs = 335_000
  let consecutivePollErrors = 0
  let pollIdx = 0

  while (Date.now() - pollStartedAt < maxPollDurationMs) {
    const waitMs = Math.min(4_000, 2_500 + pollIdx * 500)
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    pollIdx += 1

    let pollRes: Response
    let pollJson: any
    try {
      const fetched = await fetchUpstream(
        pollUrl,
        {
          method: 'GET',
          headers: bridgeHeaders,
        },
        env,
        35_000
      )
      pollRes = fetched.res
      pollJson = fetched.json
    } catch (err) {
      consecutivePollErrors += 1
      if (consecutivePollErrors <= 4) {
        continue
      }
      const msg = err instanceof Error ? err.message : 'Dreamina 桥轮询任务状态超时'
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${msg}`
      emitPendingFailure(fullMsg, false, false)
      throw new UpstreamError(fullMsg, false, 504, false)
    }

    if (!pollRes.ok) {
      const errMsg = summarizeUpstreamError(pollJson, pollRes.status)
      if (isRetryableStatus(pollRes.status) && consecutivePollErrors < 4) {
        consecutivePollErrors += 1
        continue
      }
      const safety = isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, pollRes.status, safety)
    }

    consecutivePollErrors = 0
    const pollStatus = typeof pollJson?.status === 'string' ? pollJson.status.toLowerCase() : ''
    const pollStage = typeof pollJson?.stage === 'string' && pollJson.stage.trim() ? pollJson.stage.trim() : '正在绘制中…'
    await onStage?.('generating', pollStage)

    if (pollStatus === 'succeeded' || pollStatus === 'completed') {
      const firstImg = Array.isArray(pollJson?.images) ? pollJson.images[0] : null
      const preferPreview = dreaminaOpts.dreaminaOutputQuality === 'preview'
      const relPath =
        firstImg && typeof firstImg === 'object'
          ? preferPreview
            ? firstImg.proxy || firstImg.download
            : firstImg.download || firstImg.proxy
          : null

      let outputRef: string | null = null
      if (typeof relPath === 'string' && relPath.trim()) {
        await onStage?.('downloading_output', preferPreview ? '正在获取生成结果…' : '正在直取高清原图…')
        const imgUrl = relPath.startsWith('http') ? relPath : `${origin}${relPath.startsWith('/') ? '' : '/'}${relPath}`
        const downloadUrl =
          typeof firstImg === 'object' && typeof firstImg?.download === 'string' && firstImg.download.trim()
            ? `${origin}${firstImg.download.startsWith('/') ? '' : '/'}${firstImg.download}`
            : null
        const proxyUrl =
          typeof firstImg === 'object' && typeof firstImg?.proxy === 'string' && firstImg.proxy.trim()
            ? `${origin}${firstImg.proxy.startsWith('/') ? '' : '/'}${firstImg.proxy}`
            : null

        let loadedOut: LoadedImage | null = null
        let lastDlErr: unknown = null
        const primaryUrl = preferPreview ? proxyUrl || imgUrl : downloadUrl || imgUrl
        const maxPrimaryAttempts = preferPreview ? 2 : 3
        const perAttemptTimeoutMs = preferPreview ? 30_000 : 22_000
        let isSameOriginAsSupplier = false
        try {
          isSameOriginAsSupplier = new URL(primaryUrl).origin === new URL(origin).origin
        } catch {
          isSameOriginAsSupplier = false
        }
        if (!isSameOriginAsSupplier && !validateExternalImageUrl(primaryUrl)) {
          throw new UpstreamError(`[${PROVIDER_META[provider].shortName}] 上游返回的成图链接不安全，已拦截`, false, 502, false)
        }

        // 分多次短超时拉取（正常 1~3s 即完成），避免代理单条 TCP 假死白等 90s
        for (let dlAttempt = 0; dlAttempt < maxPrimaryAttempts; dlAttempt++) {
          try {
            // 仅同源上游附带供应商认证头；跨源成图链接强制走防 SSRF 抓取且剥离凭证头，避免 Key 外泄
            const imgRes = isSameOriginAsSupplier
              ? await devProxyAwareFetch(
                  primaryUrl,
                  { method: 'GET', headers: bridgeHeaders, signal: AbortSignal.timeout(perAttemptTimeoutMs) },
                  env,
                  perAttemptTimeoutMs
                )
              : await safeExternalFetch(
                  primaryUrl,
                  { method: 'GET', signal: AbortSignal.timeout(perAttemptTimeoutMs) },
                  env,
                  perAttemptTimeoutMs
                )
            loadedOut = await readResponseImage(imgRes, MAX_OUTPUT_IMAGE_BYTES)
            break
          } catch (dlErr) {
            lastDlErr = dlErr
            if (dlAttempt + 1 < maxPrimaryAttempts) {
              await new Promise((r) => setTimeout(r, 400))
            }
          }
        }

        if (loadedOut) {
          outputRef = `data:${loadedOut.mime};base64,${bytesToBase64(loadedOut.bytes)}`
        } else if (!preferPreview && proxyUrl && firstImg?.originalCaptured === true) {
          // 仅当 /v1/proxy 同样指向抓包到的无损原图时允许降级通道，绝不把 270×360 预览图冒充 2K 成图保存
          const proxyRes = await devProxyAwareFetch(
            proxyUrl,
            { method: 'GET', headers: bridgeHeaders, signal: AbortSignal.timeout(25_000) },
            env,
            25_000
          )
          const loadedProxy = await readResponseImage(proxyRes, MAX_OUTPUT_IMAGE_BYTES)
          outputRef = `data:${loadedProxy.mime};base64,${bytesToBase64(loadedProxy.bytes)}`
        } else {
          const msg = lastDlErr instanceof Error ? lastDlErr.message : '原图下载失败'
          const fullMsg = `[${PROVIDER_META[provider].shortName}] ${msg}`
          emitPendingFailure(fullMsg, false, false)
          throw new UpstreamError(fullMsg, false, 502, false)
        }
      } else if (typeof firstImg === 'string') {
        outputRef = firstImg
      } else if (typeof firstImg?.url === 'string') {
        outputRef = firstImg.url
      } else {
        outputRef = extractUniversalImage(pollJson)
      }

      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: true,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      return { res: pollRes, json: pollJson, outputRef }
    }

    if (pollStatus === 'failed' || pollStatus === 'cancelled' || pollStatus === 'timeout') {
      const errMsg =
        typeof pollJson?.error === 'string' && pollJson.error.trim()
          ? pollJson.error.trim()
          : summarizeUpstreamError(pollJson, 502)
      const safety = isSafetyOrPolicyError(errMsg)
      const authOrConfig = /未登录|登录|invalid token|CDP|连接失败|no-prompt-input|no-submit-button/i.test(errMsg)
      const retryable = !safety && !authOrConfig && /timeout|超时/i.test(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, retryable, safety)
      throw new UpstreamError(fullMsg, retryable, 502, safety)
    }
  }

  const timeoutMsg = `[${PROVIDER_META[provider].shortName}] Dreamina 桥生成任务轮询超时 (task: ${taskId})`
  emitPendingFailure(timeoutMsg, false, false)
  throw new UpstreamError(timeoutMsg, false, 504, false)
}

/** 统一执行 WaveSpeed API v3 提交、同步等待与异步轮询流程（支持 GPT/Grok/Gemini 任意槽位与精选模型） */
async function runWaveSpeedGeneration(args: {
  env: Env
  provider: ImageProviderId
  baseUrl: string
  apiKey: string
  rawModel: string
  prompt: string
  aspectRatio: GenerationAspectRatio
  resolution?: StudioResolution | null
  resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  geminiCfg: GeminiParams
  grokCfg: GrokParams
  seedreamCfg: SeedreamParams
  wsOpts: WaveSpeedChannelOptions
  trackedFetch: (spec: TrackedFetchSpec) => Promise<{ res: Response; json: any }>
  attemptState: { current: GenerationAttemptTrace | null }
  emitPendingFailure: (errMsg: string, retryable: boolean | null, safetyBlocked: boolean | null) => void
  onStage?: GenerationTraceContext['onStage']
}): Promise<{ res: Response; json: any; outputRef: string | null }> {
  const {
    env,
    provider,
    baseUrl,
    apiKey,
    rawModel,
    prompt,
    aspectRatio,
    resolution,
    resolvedAll,
    geminiCfg,
    grokCfg,
    seedreamCfg,
    wsOpts,
    trackedFetch,
    attemptState,
    emitPendingFailure,
    onStage,
  } = args

  const effectiveModel = resolveWaveSpeedModelId(rawModel, resolvedAll.length > 0)
  const spec = getWaveSpeedModelSpec(effectiveModel)
  const endpoints = buildWaveSpeedEndpoints(baseUrl)

  const refsOnly = resolvedAll.filter((item) => item.source.slot !== 'stitched')
  const stitchedItem = resolvedAll.find((item) => item.source.slot === 'stitched')

  let selectedRefs: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }> = []
  let usedCollapsedStitched = false
  if (spec.imageMode === 'single') {
    if (refsOnly.length > 1 && stitchedItem) {
      selectedRefs = [stitchedItem]
      usedCollapsedStitched = true
    } else if (refsOnly[0] || resolvedAll[0]) {
      selectedRefs = [refsOnly[0] || resolvedAll[0]]
    }
  } else if (spec.imageMode === 'array') {
    if (resolvedAll.length <= spec.maxImages) {
      selectedRefs = resolvedAll
    } else {
      selectedRefs = refsOnly.slice(0, spec.maxImages)
    }
  }

  const uploadedUrls = await Promise.all(
    selectedRefs.map((item) =>
      uploadWaveSpeedMediaIfNeeded(item, endpoints.mediaUploadUrl, apiKey, env)
    )
  )

  const configuredWsRes = wsOpts.wavespeedResolution
  const fallbackAutoResolution: StudioResolution =
    resolution ??
    (provider === 'grok'
      ? (grokCfg.resolution.toUpperCase() as StudioResolution)
      : provider === 'gemini'
        ? geminiCfg.imageSize
        : provider === 'seedream'
          ? (seedreamCfg.resolution.toUpperCase() as StudioResolution)
          : '1.5K')
  const targetResolution: StudioResolution =
    configuredWsRes === '1k'
      ? '1K'
      : configuredWsRes === '1.5k'
        ? '1.5K'
        : configuredWsRes === '2k'
          ? '2K'
          : fallbackAutoResolution

  const payload: Record<string, unknown> = {
    prompt: formatWaveSpeedPrompt(prompt, spec, uploadedUrls.length, usedCollapsedStitched),
  }
  if (spec.imageMode === 'single' && uploadedUrls[0]) {
    payload.image = uploadedUrls[0]
  } else if (spec.imageMode === 'array' && uploadedUrls.length > 0) {
    payload.images = uploadedUrls
  }

  if (spec.sizeMode === 'aspect_resolution') {
    if (aspectRatio !== 'auto') payload.aspect_ratio = aspectRatio
    const pickedRes = pickWaveSpeedResolution(spec.resolutions, targetResolution)
    if (pickedRes) payload.resolution = pickedRes
  } else if (spec.sizeMode === 'aspect_only') {
    if (aspectRatio !== 'auto') payload.aspect_ratio = aspectRatio
  } else if (spec.sizeMode === 'size') {
    if (aspectRatio !== 'auto') {
      payload.size = computeWaveSpeedPixelSize(
        aspectRatio,
        targetResolution,
        spec.minDim ?? 256,
        spec.maxDim ?? 2048
      )
    }
  }

  if (
    spec.outputFormats &&
    spec.outputFormats.length > 0 &&
    wsOpts.wavespeedOutputFormat &&
    wsOpts.wavespeedOutputFormat !== 'auto' &&
    (spec.outputFormats as readonly string[]).includes(wsOpts.wavespeedOutputFormat)
  ) {
    payload.output_format = wsOpts.wavespeedOutputFormat
  }

  if (spec.supportsSeed && typeof wsOpts.wavespeedSeed === 'number' && Number.isFinite(wsOpts.wavespeedSeed) && wsOpts.wavespeedSeed >= 0) {
    payload.seed = Math.floor(wsOpts.wavespeedSeed)
  }

  const useSyncMode = wsOpts.wavespeedSyncMode === true
  if (useSyncMode) {
    payload.enable_sync_mode = true
  }
  payload.enable_base64_output = false

  const submitUrl = endpoints.submitUrl(effectiveModel)
  const jsonHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  }

  let res!: Response
  let json: any
  let lastTriggerOverride: TrackedFetchSpec['triggerOverride'] | undefined

  // 允许对 429 限流、未建立 TLS/连接的预请求故障以及未知自定义模型的 HTTP 400 参数兼容做有限自动调整
  for (let submitTry = 0; submitTry < 3; submitTry++) {
    try {
      ;({ res, json } = await trackedFetch({
        url: submitUrl,
        headers: jsonHeaders,
        body: JSON.stringify(payload),
        auditParams: { ...payload },
        modelOverride: effectiveModel,
        timeoutMs: useSyncMode ? 90_000 : 45_000,
        triggerOverride: lastTriggerOverride,
      }))
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'WaveSpeed 提交请求超时或网络中断'
      const preRequestErr = isPreRequestTransportError(errMsg)
      if (preRequestErr && submitTry < 2) {
        await new Promise((resolve) => setTimeout(resolve, 1000))
        lastTriggerOverride = {
          triggerType: 'transient_retry',
          triggerReason: '连接或 TLS 握手尚未完成即断开（请求未发出），安全重试提交',
          previousError: errMsg,
        }
        continue
      }
      // 按 WaveSpeed 官方规范，POST 发生不确定超时/网络中断时不自动重发以免重复扣费；
      // 若明确在 TLS/连接建立前失败（请求未发出），允许上层调度器继续重试或切换密钥
      if (err instanceof UpstreamError) {
        throw new UpstreamError(err.message, preRequestErr, err.status ?? 504, err.safetyBlocked)
      }
      throw new UpstreamError('WaveSpeed 提交请求超时或网络中断', preRequestErr, 504, false)
    }

    if (res.ok) break

    const errMsg = summarizeUpstreamError(json, res.status)
    const errCode = Number(json?.code || json?.data?.code || 0)
    const isPreRequestFailure =
      res.headers.get('x-dev-pre-request-error') === '1' || isPreRequestTransportError(errMsg)

    if (isPreRequestFailure && submitTry < 2) {
      emitPendingFailure(`[${PROVIDER_META[provider].shortName}] ${errMsg}`, true, false)
      await new Promise((resolve) => setTimeout(resolve, 1000))
      lastTriggerOverride = {
        triggerType: 'transient_retry',
        triggerReason: '连接或 TLS 握手尚未完成即断开（请求未发出），安全重试提交',
        previousError: errMsg,
      }
      continue
    }

    if (res.status === 429 && submitTry < 2) {
      const waitMs = parseRetryAfterMs(res, 2500)
      emitPendingFailure(`[${PROVIDER_META[provider].shortName}] ${errMsg}`, true, false)
      await new Promise((resolve) => setTimeout(resolve, waitMs))
      lastTriggerOverride = {
        triggerType: 'transient_retry',
        triggerReason: `WaveSpeed 触发限流 (429)，等待 ${(waitMs / 1000).toFixed(1)}s 后重发`,
        previousError: errMsg,
      }
      continue
    }

    if (res.status === 400 && submitTry < 2 && adaptWaveSpeedPayloadOn400(payload, errMsg)) {
      emitPendingFailure(`[${PROVIDER_META[provider].shortName}] ${errMsg}`, true, false)
      lastTriggerOverride = {
        triggerType: 'compat_downgrade',
        triggerReason: `模型 ${effectiveModel} 拒绝部分参数（${errMsg.slice(0, 80)}），已自动精简不兼容字段并重新提交`,
        previousError: errMsg,
      }
      continue
    }

    const safety = errCode === 1200 || isSafetyOrPolicyError(errMsg)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
    const retryable = isPreRequestFailure && !safety
    emitPendingFailure(fullMsg, retryable, safety)
    throw new UpstreamError(fullMsg, retryable, res.status, safety)
  }

  const dataObj = json?.data && !Array.isArray(json.data) ? json.data : json
  const submitCode = Number(json?.code || dataObj?.code || 200)
  const submitStatus = typeof dataObj?.status === 'string' ? dataObj.status.toLowerCase() : ''
  const taskId = typeof dataObj?.id === 'string' ? dataObj.id.trim() : ''
  if (taskId && attemptState.current?.response && !attemptState.current.response.requestId) {
    attemptState.current.response.requestId = taskId
  }

  if (submitStatus === 'failed' || submitStatus === 'cancelled' || submitStatus === 'timeout' || submitStatus === 'deleted') {
    const errMsg = summarizeUpstreamError(json, res.status || 400)
    const safety = submitCode === 1200 || isSafetyOrPolicyError(errMsg)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
    emitPendingFailure(fullMsg, false, safety)
    throw new UpstreamError(fullMsg, false, res.status || 400, safety)
  }

  const immediateOutput = extractWaveSpeedOutput(json)
  if ((submitStatus === 'completed' || !submitStatus) && immediateOutput) {
    return { res, json, outputRef: immediateOutput }
  }

  if (!taskId) {
    const errMsg = summarizeUpstreamError(json, res.status || 502)
    const safety = submitCode === 1200 || isSafetyOrPolicyError(errMsg)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] WaveSpeed 未返回任务 ID：${errMsg}`
    emitPendingFailure(fullMsg, false, safety)
    throw new UpstreamError(fullMsg, false, res.status || 502, safety)
  }

  const pollUrl = endpoints.pollUrl(taskId)
  const pollStartedAt = Date.now()
  const maxPollDurationMs = 110_000
  let consecutivePollErrors = 0
  let pollIdx = 0

  while (Date.now() - pollStartedAt < maxPollDurationMs) {
    const waitMs = Math.min(3500, 2000 + pollIdx * 500)
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    pollIdx += 1

    await onStage?.('generating', '正在绘制中…')

    let pollRes: Response
    let pollJson: any
    try {
      const fetched = await fetchUpstream(
        pollUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
        },
        env,
        25_000
      )
      pollRes = fetched.res
      pollJson = fetched.json
    } catch (err) {
      consecutivePollErrors += 1
      if (consecutivePollErrors <= 4) {
        continue
      }
      const msg = err instanceof Error ? err.message : '轮询任务状态超时'
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${msg}`
      emitPendingFailure(fullMsg, false, false)
      throw new UpstreamError(fullMsg, false, 504, false)
    }

    if (!pollRes.ok) {
      const errMsg = summarizeUpstreamError(pollJson, pollRes.status)
      if (isRetryableStatus(pollRes.status) && consecutivePollErrors < 4) {
        consecutivePollErrors += 1
        if (pollRes.status === 429) {
          const retryMs = parseRetryAfterMs(pollRes, 3000)
          await new Promise((resolve) => setTimeout(resolve, retryMs))
        }
        continue
      }
      const safety = Number(pollJson?.code || 0) === 1200 || isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, pollRes.status, safety)
    }

    consecutivePollErrors = 0
    const pollData = pollJson?.data && !Array.isArray(pollJson.data) ? pollJson.data : pollJson
    const pollStatus = typeof pollData?.status === 'string' ? pollData.status.toLowerCase() : ''
    const pollCode = Number(pollJson?.code || pollData?.code || 200)

    if (pollStatus === 'completed') {
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: true,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      return { res: pollRes, json: pollJson, outputRef: extractWaveSpeedOutput(pollJson) }
    }

    if (pollStatus === 'failed' || pollStatus === 'cancelled' || pollStatus === 'timeout' || pollStatus === 'deleted') {
      const errMsg = summarizeUpstreamError(pollJson, 400)
      const safety = pollCode === 1200 || isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, 400, safety)
    }
  }

  const timeoutMsg = `[${PROVIDER_META[provider].shortName}] WaveSpeed 生成任务轮询超时 (task: ${taskId})`
  emitPendingFailure(timeoutMsg, false, false)
  throw new UpstreamError(timeoutMsg, false, 504, false)
}

interface MoarkModelSpec {
  capability: MoarkModelCapability
  imageMode: 'none' | 'single' | 'dual' | 'multi'
  maxImages: number
  maxInputWidth?: number
  maxInputHeight?: number
  /** 英文优先的 FLUX 多图编辑模型（如 FLUX.2-klein-4B / flux-3-image-klein / FLUX.1-Kontext-dev） */
  preferEnglishEditGrounding?: boolean
  /** 仅理解英文的 FLUX.1 系列（T5-XXL + CLIP-L 无法读懂中文，需纯英文指令并在含中文时自动翻译） */
  englishOnly?: boolean
  supportsAsyncT2I?: boolean
  supportsAsyncEdit?: boolean
  /** 高分辨率档位要求必须走异步队列（如 flux-3-image-klein 的 1.5K/2K、flux-1-schnell 的 2K） */
  asyncRequiredResolutions?: ReadonlyArray<StudioResolution>
  sizeMode: 'none' | '1k' | '1k_2k' | '1k_1.5k_2k'
  editSizeMode?: 'none' | '1k' | '1k_2k' | '1k_1.5k_2k'
  stepField?: 'num_inference_steps' | 'steps'
  defaultSteps?: number
  minSteps?: number
  maxSteps?: number
  guidanceField?: 'guidance_scale' | 'cfg_scale'
  defaultGuidance?: number
  minGuidance?: number
  maxGuidance?: number
  supportsNegativePrompt?: boolean
  supportsSeed?: boolean
  supportsResponseFormat?: boolean
  supportsFailoverHeader?: boolean
  returnImageFormat?: 'PNG' | 'JPEG'
}

const MOARK_MODEL_SPECS: Record<string, MoarkModelSpec> = {
  'longcat-image-edit': {
    capability: 'i2i',
    imageMode: 'single',
    maxImages: 1,
    maxInputWidth: 1024,
    maxInputHeight: 1024,
    supportsAsyncEdit: true,
    sizeMode: 'none',
    stepField: 'num_inference_steps',
    defaultSteps: 15,
    minSteps: 10,
    maxSteps: 50,
    guidanceField: 'guidance_scale',
    defaultGuidance: 4.5,
    minGuidance: 1,
    maxGuidance: 10,
    supportsNegativePrompt: true,
    supportsSeed: true,
  },
  'qwen-image-edit': {
    capability: 'i2i',
    imageMode: 'multi',
    maxImages: 6,
    supportsAsyncEdit: false,
    sizeMode: '1k',
    stepField: 'num_inference_steps',
    minSteps: 4,
    maxSteps: 50,
    guidanceField: 'cfg_scale',
    minGuidance: 1,
    maxGuidance: 20,
    supportsNegativePrompt: true,
    supportsSeed: true,
  },
  'flux.1-kontext-dev': {
    capability: 'i2i',
    imageMode: 'dual',
    maxImages: 2,
    preferEnglishEditGrounding: true,
    englishOnly: true,
    supportsAsyncEdit: true,
    sizeMode: '1k_1.5k_2k',
    stepField: 'steps',
    defaultSteps: 20,
    minSteps: 1,
    maxSteps: 50,
    guidanceField: 'guidance_scale',
    defaultGuidance: 2.5,
    minGuidance: 0,
    maxGuidance: 10,
    supportsSeed: true,
    returnImageFormat: 'PNG',
  },
  'longcat-image': {
    capability: 't2i',
    imageMode: 'none',
    maxImages: 0,
    supportsAsyncT2I: true,
    sizeMode: '1k',
    stepField: 'num_inference_steps',
    defaultSteps: 40,
    minSteps: 10,
    maxSteps: 50,
    guidanceField: 'guidance_scale',
    defaultGuidance: 4.5,
    minGuidance: 1,
    maxGuidance: 10,
    supportsNegativePrompt: true,
    supportsSeed: true,
  },
  'z-image-turbo': {
    capability: 't2i',
    imageMode: 'none',
    maxImages: 0,
    supportsAsyncT2I: false,
    sizeMode: '1k_2k',
    stepField: 'num_inference_steps',
    defaultSteps: 9,
    minSteps: 1,
    maxSteps: 50,
    supportsNegativePrompt: true,
    supportsSeed: true,
    supportsFailoverHeader: true,
  },
  'flux-1-schnell': {
    capability: 't2i',
    imageMode: 'none',
    maxImages: 0,
    englishOnly: true,
    supportsAsyncT2I: true,
    asyncRequiredResolutions: ['2K'],
    sizeMode: '1k_1.5k_2k',
    guidanceField: 'guidance_scale',
    defaultGuidance: 7.5,
    minGuidance: 0,
    maxGuidance: 100,
    supportsNegativePrompt: true,
    supportsSeed: true,
    supportsResponseFormat: true,
    supportsFailoverHeader: true,
  },
  'flux.1-schnell': {
    capability: 't2i',
    imageMode: 'none',
    maxImages: 0,
    englishOnly: true,
    supportsAsyncT2I: true,
    asyncRequiredResolutions: ['2K'],
    sizeMode: '1k_1.5k_2k',
    guidanceField: 'guidance_scale',
    defaultGuidance: 7.5,
    minGuidance: 0,
    maxGuidance: 100,
    supportsNegativePrompt: true,
    supportsSeed: true,
    supportsResponseFormat: true,
    supportsFailoverHeader: true,
  },
  kolors: {
    capability: 't2i',
    imageMode: 'none',
    maxImages: 0,
    supportsAsyncT2I: false,
    sizeMode: '1k',
    stepField: 'num_inference_steps',
    defaultSteps: 25,
    minSteps: 20,
    maxSteps: 30,
    guidanceField: 'guidance_scale',
    defaultGuidance: 7.5,
    minGuidance: 0,
    maxGuidance: 100,
    supportsNegativePrompt: true,
    supportsFailoverHeader: true,
  },
  'flux.2-klein-4b': {
    capability: 'both',
    imageMode: 'multi',
    maxImages: 6,
    maxInputWidth: 1536,
    maxInputHeight: 1024,
    preferEnglishEditGrounding: true,
    englishOnly: true,
    supportsAsyncT2I: false,
    supportsAsyncEdit: false,
    sizeMode: '1k_2k',
    editSizeMode: '1k',
    stepField: 'num_inference_steps',
    defaultSteps: 4,
    minSteps: 1,
    maxSteps: 50,
    guidanceField: 'guidance_scale',
    defaultGuidance: 1,
    minGuidance: 1,
    maxGuidance: 10,
    supportsSeed: true,
  },
  'flux-3-image-klein': {
    capability: 'both',
    imageMode: 'multi',
    maxImages: 6,
    preferEnglishEditGrounding: true,
    englishOnly: true,
    supportsAsyncT2I: true,
    supportsAsyncEdit: true,
    asyncRequiredResolutions: ['1.5K', '2K'],
    sizeMode: '1k_1.5k_2k',
    supportsSeed: true,
  },
}

function getMoarkModelSpec(modelId: string): MoarkModelSpec {
  const key = normalizeMoarkModelKey(modelId)
  if (key in MOARK_MODEL_SPECS) {
    return MOARK_MODEL_SPECS[key]
  }
  const capability = getMoarkModelCapability(modelId)
  return {
    capability,
    imageMode: capability === 't2i' ? 'none' : 'multi',
    maxImages: capability === 't2i' ? 0 : 6,
    supportsAsyncT2I: true,
    supportsAsyncEdit: true,
    sizeMode: '1k',
    supportsSeed: true,
  }
}

function extractPoseHintFromRecipeLine(line: string): string {
  const parts: string[] = []
  const titleMatch = line.match(/(?:image\s+\d+|图\d+)(?:\[[^\]]+\])?\s*[（(]([^）)]+)[）)]/i)
  if (titleMatch?.[1]?.trim()) {
    parts.push(titleMatch[1].trim())
  }
  const cueMatch = line.match(/动作要领[：:]\s*([^）)]+)/)
  if (cueMatch?.[1]?.trim()) {
    parts.push(cueMatch[1].trim())
  }
  return parts.join('; ')
}

function buildEnglishFluxEditGrounding(
  selectedRefs: Array<{ source: ResolvedSource }>,
  usedCollapsedStitched: boolean,
  refsOnly?: Array<{ source: ResolvedSource }>,
  poseHint?: string
): string {
  const sourceList = usedCollapsedStitched
    ? refsOnly && refsOnly.length > 0
      ? refsOnly
      : selectedRefs
    : selectedRefs
  if (sourceList.length === 0) return ''

  let poseIdx = 0
  let costumeIdx = 0
  let portraitIdx = 0
  sourceList.forEach((item, i) => {
    const oneBased = i + 1
    if (item.source.slot === 'pose' && !poseIdx) poseIdx = oneBased
    else if (item.source.slot === 'costume' && !costumeIdx) costumeIdx = oneBased
    else if (item.source.slot === 'portrait' && !portraitIdx) portraitIdx = oneBased
  })
  if (!poseIdx && !costumeIdx && !portraitIdx) {
    if (usedCollapsedStitched) {
      return 'Replace the entire multi-panel reference collage with ONE single full-frame realistic photograph. Seamlessly combine the subjects and visual elements from each panel into one natural continuous scene.'
    }
    return ''
  }

  const panelName = (idx: number, total: number) => {
    if (total === 2) return idx === 1 ? 'the left panel' : 'the right panel'
    if (total === 3) return idx === 1 ? 'the left panel' : idx === 2 ? 'the middle panel' : 'the right panel'
    return `panel ${idx} from the left`
  }
  const refLabel = (idx: number) =>
    usedCollapsedStitched ? panelName(idx, sourceList.length) : `image ${idx}`

  // 正向锚定且禁止出现 "standing pose" 等否定词，避免 FLUX Klein 蒸馏模型反向激活站姿
  const personClause = portraitIdx
    ? `the exact person (face, hair, skin tone) from ${refLabel(portraitIdx)}`
    : 'a single real person'
  const outfitClause = costumeIdx
    ? `, wearing the outfit and accessories from ${refLabel(costumeIdx)} naturally fitted to the visible body`
    : ''

  if (poseIdx) {
    const poseTarget = poseHint ? `${refLabel(poseIdx)} (${poseHint})` : refLabel(poseIdx)
    const poseLead = `Recreate the body posture, natural adult proportions, limb placement, head tilt, and framing of ${poseTarget} as a real photograph of ${personClause}${outfitClause}`
    if (usedCollapsedStitched) {
      return `Replace the entire multi-panel reference collage with ONE single full-frame candid realistic photograph. ${poseLead}, in a clean bright natural studio setting.`
    }
    return `${poseLead}.`
  }

  if (usedCollapsedStitched) {
    return `Replace the entire multi-panel reference collage with ONE single full-frame candid realistic photograph. Depict ${personClause}${outfitClause}, in a clean bright natural studio setting.`
  }
  return `Single continuous realistic photograph of ${personClause}${outfitClause}.`
}

function splitMoarkPromptAndNegative(
  rawPrompt: string,
  supportsNegativePrompt: boolean,
  usedCollapsedStitched: boolean,
  opts?: {
    preferEnglishEditGrounding?: boolean
    englishOnly?: boolean
    selectedRefs?: Array<{ source: ResolvedSource }>
    refsOnly?: Array<{ source: ResolvedSource }>
  }
): { prompt: string; negativePrompt: string } {
  const preferEnglish = Boolean(opts?.preferEnglishEditGrounding)
  const englishOnly = Boolean(opts?.englishOnly)
  let normalized = usedCollapsedStitched
    ? rawPrompt.replace(/<IMAGE_\d+>/gi, preferEnglish ? 'image 1' : '图1').trim()
    : preferEnglish
      ? rawPrompt.replace(/<IMAGE_(\d+)>/gi, (_m, n) => `image ${Number(n) + 1}`)
      : replaceImageTagsWithOneBased(rawPrompt)
  let negativePrompt = ''

  const slotSourceList = usedCollapsedStitched
    ? opts?.refsOnly && opts.refsOnly.length > 0
      ? opts.refsOnly
      : opts?.selectedRefs || []
    : opts?.selectedRefs || []
  const hasPoseSlot = slotSourceList.some((item) => item.source.slot === 'pose')
  const hasCostumeSlot = slotSourceList.some((item) => item.source.slot === 'costume')
  const hasPortraitSlot = slotSourceList.some((item) => item.source.slot === 'portrait')
  const hasAnyStructuredSlot = hasPoseSlot || hasCostumeSlot || hasPortraitSlot

  // 无论模型是否支持 negative_prompt，都必须剥离「避免：...」行，防止“多余手臂/分屏”等负向词泄漏进正向提示词触发白象效应
  const keptLines: string[] = []
  const negParts: string[] = []
  let extractedPoseHint = ''
  for (const line of normalized.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:避免|负向提示词|负面提示词|negative[_\s]*prompt)[：:]\s*(.+)$/i)
    if (m && m[1].trim()) {
      negParts.push(m[1].trim())
      continue
    }
    // FLUX 蒸馏编辑模型对长串中文禁用约束（含“白模/线稿/分屏/垂坠袜腿”）极易反向激活，剔除通用约束墙仅留正向指令
    if (preferEnglish && /^\s*[•\-*]?\s*约束[：:]/.test(line)) {
      continue
    }
    // 已有英文角色绑定时仅剔除对应槽位的中文固定模板行，保留姿势名称/动作要领与纯文字槽位内容
    if (englishOnly && preferEnglish && hasAnyStructuredSlot) {
      if (/^\s*请根据提供的/.test(line)) {
        continue
      }
      if (hasPoseSlot && /^\s*[•\-*]?\s*姿势[：:]/.test(line)) {
        if (!extractedPoseHint) {
          extractedPoseHint = extractPoseHintFromRecipeLine(line)
        }
        continue
      }
      if (hasCostumeSlot && /^\s*[•\-*]?\s*服装[：:]/.test(line)) {
        continue
      }
      if (hasPortraitSlot && /^\s*[•\-*]?\s*(?:人物|发型)[：:]/.test(line)) {
        continue
      }
    }
    keptLines.push(line)
  }
  normalized = keptLines.join('\n').trim()
  if (supportsNegativePrompt && negParts.length > 0) {
    negativePrompt = negParts.join('，').slice(0, 600)
  }

  const grounding =
    preferEnglish && opts?.selectedRefs && opts.selectedRefs.length > 0
      ? buildEnglishFluxEditGrounding(
          opts.selectedRefs,
          usedCollapsedStitched,
          opts.refsOnly,
          extractedPoseHint || undefined
        )
      : ''

  if (grounding) {
    normalized = normalized ? `${grounding}\n${normalized}` : grounding
  }

  // MoArk Serverless API 规定 prompt 长度上限 2000 字符
  if (normalized.length > 2000) {
    normalized = normalized.slice(0, 2000).trimEnd()
  }
  return { prompt: normalized, negativePrompt }
}

function computeMoarkSize(
  sizeMode: MoarkModelSpec['sizeMode'],
  aspectRatio: GenerationAspectRatio,
  resolution?: StudioResolution | null
): string | null {
  if (sizeMode === 'none') return null
  const ratio: StudioAspectRatio = aspectRatio === 'auto' ? '1:1' : aspectRatio

  const presets1k: Record<StudioAspectRatio, string> = {
    '1:1': '1024x1024',
    '3:4': '768x1024',
    '4:3': '1024x768',
    '9:16': '576x1024',
    '16:9': '1024x576',
  }
  const presets1536: Record<StudioAspectRatio, string> = {
    '1:1': '1536x1536',
    '3:4': '1152x1536',
    '4:3': '1536x1152',
    '9:16': '864x1536',
    '16:9': '1536x864',
  }
  const presets2k: Record<StudioAspectRatio, string> = {
    '1:1': '2048x2048',
    '3:4': '1536x2048',
    '4:3': '2048x1536',
    '9:16': '1152x2048',
    '16:9': '2048x1152',
  }

  if (sizeMode === '1k') {
    return presets1k[ratio]
  }
  if (sizeMode === '1k_2k') {
    return resolution === '2K' ? presets2k[ratio] : presets1k[ratio]
  }
  // 1k_1.5k_2k
  if (resolution === '2K') return presets2k[ratio]
  if (resolution === '1.5K') return presets1536[ratio]
  return presets1k[ratio]
}

function extractMoarkAsyncOutput(json: any): string | null {
  const out = json?.output ?? json?.data?.output
  if (out && typeof out === 'object') {
    const url = out.file_url || out.image_url || out.url
    if (typeof url === 'string' && url.trim()) return url.trim()
    if (typeof out.b64_json === 'string' && out.b64_json.trim()) {
      return `data:image/png;base64,${out.b64_json.trim()}`
    }
  }
  return extractUniversalImage(json)
}

function readImageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 24) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: dv.getUint32(16, false), height: dv.getUint32(20, false) }
  }
  // WebP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15])
    if (chunk === 'VP8X' && bytes.byteLength >= 30) {
      return {
        width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
        height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)),
      }
    }
    if (chunk === 'VP8 ' && bytes.byteLength >= 30) {
      return {
        width: dv.getUint16(26, true) & 0x3fff,
        height: dv.getUint16(28, true) & 0x3fff,
      }
    }
    if (chunk === 'VP8L' && bytes.byteLength >= 25) {
      const bits = dv.getUint32(21, true)
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1,
      }
    }
  }
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) break
      const marker = bytes[offset + 1]
      if (marker === 0xd9 || marker === 0xda) break
      const segLen = dv.getUint16(offset + 2, false)
      if (segLen < 2) break
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      if (isSof && offset + 9 <= bytes.byteLength) {
        return {
          height: dv.getUint16(offset + 5, false),
          width: dv.getUint16(offset + 7, false),
        }
      }
      offset += 2 + segLen
    }
  }
  return null
}

async function maybeFallbackGalleryThumbForMoark(
  item: { source: ResolvedSource; ref: string; loaded?: LoadedImage },
  maxW: number,
  maxH: number,
  env: Env
): Promise<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }> {
  if (!item.loaded || item.source.kind !== 'gallery' || !item.source.path.startsWith('img/')) {
    return item
  }
  const dims = readImageDimensions(item.loaded.bytes)
  if (!dims || (dims.width <= maxW && dims.height <= maxH)) {
    return item
  }
  const thumbBase = item.source.path.replace(/^img\//, 'thumbs/')
  const stem = thumbBase.replace(/\.[^.]+$/, '')
  const candidates = Array.from(new Set([thumbBase, `${stem}.webp`, `${stem}.jpg`]))
  for (const candPath of candidates) {
    try {
      const thumbLoaded = await loadImageAsset(
        { ...item.source, path: candPath },
        env
      )
      const thumbDims = readImageDimensions(thumbLoaded.bytes)
      if (!thumbDims || (thumbDims.width <= maxW && thumbDims.height <= maxH)) {
        return { ...item, loaded: thumbLoaded }
      }
    } catch {
      // try next extension
    }
  }
  return item
}

function clampOptionalNumber(
  raw: number | undefined,
  min?: number,
  max?: number,
  integer = false
): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined
  let v = integer ? Math.trunc(raw) : Math.round(raw * 100) / 100
  if (typeof min === 'number') v = Math.max(min, v)
  if (typeof max === 'number') v = Math.min(max, v)
  return v
}

/** 统一执行 MoArk（模力方舟 Serverless API）文生图 / 图生图（同步 + 异步轮询，精准适配各模型参数） */
async function runMoarkGeneration(args: {
  env: Env
  provider: ImageProviderId
  baseUrl: string
  apiKey: string
  rawModel: string
  prompt: string
  aspectRatio: GenerationAspectRatio
  resolution?: StudioResolution | null
  resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  moarkOpts: MoarkChannelOptions
  trackedFetch: (spec: TrackedFetchSpec) => Promise<{ res: Response; json: any }>
  attemptState: { current: GenerationAttemptTrace | null }
  emitPendingFailure: (errMsg: string, retryable: boolean | null, safetyBlocked: boolean | null) => void
  onStage?: GenerationTraceContext['onStage']
  getVisionTargets?: () => Promise<VisionFallbackTarget[]>
}): Promise<{ res: Response; json: any; outputRef: string | null }> {
  const {
    env,
    provider,
    baseUrl,
    apiKey,
    rawModel,
    prompt,
    aspectRatio,
    resolution,
    resolvedAll,
    moarkOpts,
    trackedFetch,
    attemptState,
    emitPendingFailure,
    onStage,
    getVisionTargets,
  } = args

  const model = rawModel.trim() || 'FLUX.2-klein-4B'
  const spec = getMoarkModelSpec(model)
  const v1 = normalizeV1Base(baseUrl)

  const refsOnly = resolvedAll.filter((item) => item.source.slot !== 'stitched')
  const stitchedItem = resolvedAll.find((item) => item.source.slot === 'stitched')
  const hasInputRefs = resolvedAll.length > 0

  if (spec.capability === 't2i' && hasInputRefs) {
    throw new UpstreamError(`模型 ${model} 仅支持纯文生图，无法直接接收参考图`, false)
  }
  if (spec.capability === 'i2i' && !hasInputRefs) {
    throw new UpstreamError(`模型 ${model} 仅支持图生图，请至少提供 1 张参考图`, false)
  }

  let selectedRefs: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }> = []
  let usedCollapsedStitched = false
  if (hasInputRefs) {
    const preferStitched = moarkOpts.moarkRefMode === 'stitched_single'
    if (spec.imageMode === 'single') {
      if (refsOnly.length > 1) {
        if (preferStitched && stitchedItem) {
          selectedRefs = [stitchedItem]
          usedCollapsedStitched = true
        } else {
          throw new UpstreamError(
            `当前画笔仅支持单张参考图编辑（当前传入 ${refsOnly.length} 张），请保留 1 张参考图或换用 FLUX.2 Klein / FLUX.3 Klein 等多图画笔`,
            false
          )
        }
      } else if (refsOnly[0] || resolvedAll[0]) {
        selectedRefs = [refsOnly[0] || resolvedAll[0]]
      }
    } else if (spec.imageMode === 'dual') {
      if (refsOnly.length > 2) {
        if (preferStitched && stitchedItem) {
          selectedRefs = [stitchedItem]
          usedCollapsedStitched = true
        } else {
          throw new UpstreamError(
            `当前画笔最多支持 2 张参考图（当前传入 ${refsOnly.length} 张），请减少至 2 张以内或换用 FLUX.2 Klein / FLUX.3 Klein 等多图画笔`,
            false
          )
        }
      } else if (preferStitched && refsOnly.length > 1 && stitchedItem) {
        selectedRefs = [stitchedItem]
        usedCollapsedStitched = true
      } else {
        selectedRefs = (refsOnly.length > 0 ? refsOnly : resolvedAll).slice(0, 2)
      }
    } else {
      if ((preferStitched || refsOnly.length > spec.maxImages) && refsOnly.length > 1 && stitchedItem) {
        selectedRefs = [stitchedItem]
        usedCollapsedStitched = true
      } else {
        selectedRefs = (refsOnly.length > 0 ? refsOnly : resolvedAll).slice(0, spec.maxImages)
      }
    }
  }

  const isEditMode = selectedRefs.length > 0
  // 服务端兜底：若图库原图（img/...）仍超出 MoArk 输入像素上限（如历史任务重试），自动降级使用对应 thumbs/... 缩略图
  if (isEditMode && spec.maxInputWidth && spec.maxInputHeight) {
    selectedRefs = await Promise.all(
      selectedRefs.map((item) =>
        maybeFallbackGalleryThumbForMoark(item, spec.maxInputWidth!, spec.maxInputHeight!, env)
      )
    )
    // 最终尺寸校验：避免超出上限的遗留任务直接撞上游英文 400
    for (const item of selectedRefs) {
      if (!item.loaded) continue
      const dims = readImageDimensions(item.loaded.bytes)
      if (dims && (dims.width > spec.maxInputWidth || dims.height > spec.maxInputHeight)) {
        throw new UpstreamError(
          `参考图尺寸（${dims.width}×${dims.height}）超出当前模型上限（${spec.maxInputWidth}×${spec.maxInputHeight}），请刷新页面后重试或更换较小参考图`,
          false
        )
      }
    }
  }

  const requiresAsyncForRes = Boolean(
    resolution && spec.asyncRequiredResolutions?.includes(resolution)
  )
  const useAsync = Boolean(
    (moarkOpts.moarkAsyncMode || requiresAsyncForRes) &&
      (isEditMode ? spec.supportsAsyncEdit : spec.supportsAsyncT2I)
  )

  const splitPrompt = splitMoarkPromptAndNegative(
    prompt,
    Boolean(spec.supportsNegativePrompt),
    usedCollapsedStitched,
    {
      preferEnglishEditGrounding: Boolean(spec.preferEnglishEditGrounding && isEditMode),
      englishOnly: Boolean(spec.englishOnly),
      selectedRefs,
      refsOnly,
    }
  )
  let moarkPrompt = splitPrompt.prompt
  const negativePrompt = splitPrompt.negativePrompt

  // 英文优先的 FLUX 模型：带姿势参考图时结合视觉模型把抽象人偶/姿势图转成具象正向英文动作描述，其余含中文时做文本转译
  const poseRefForVision =
    isEditMode && spec.preferEnglishEditGrounding
      ? (usedCollapsedStitched ? refsOnly : selectedRefs).find(
          (item) => item.source.slot === 'pose' && Boolean(item.loaded?.dataUrl)
        )
      : undefined
  const shouldRewriteForFlux =
    spec.englishOnly &&
    Boolean(getVisionTargets) &&
    (Boolean(poseRefForVision) || /[\u4e00-\u9fff]/.test(moarkPrompt))
  if (shouldRewriteForFlux && getVisionTargets) {
    try {
      const targets = await getVisionTargets()
      if (targets.length > 0) {
        const visionImages: Array<{ mime: string; base64: string; label?: string }> = []
        if (poseRefForVision?.loaded?.dataUrl) {
          const commaIdx = poseRefForVision.loaded.dataUrl.indexOf(',')
          const base64 = commaIdx >= 0 ? poseRefForVision.loaded.dataUrl.slice(commaIdx + 1) : ''
          if (base64) {
            visionImages.push({
              mime: poseRefForVision.loaded.mime,
              base64,
              label: 'Pose reference image',
            })
          }
        }
        const hasPoseVision = visionImages.length > 0
        const translated = await runMultiImageVisionPrompt({
          env,
          targets,
          images: visionImages,
          systemInstruction: hasPoseVision
            ? 'You write concise, vivid, positive-only English prompts for FLUX multi-image editing. Preserve every image/panel reference (image 1, image 2, image 3, left panel, middle panel, right panel) accurately. Inspect the attached pose reference image and explicitly describe the exact camera angle, framing (e.g. upper-body half-shot cropped at hips, medium shot, or full-body head to toe), body posture (sitting on floor, kneeling, bending forward, crouching, etc.), torso lean, head tilt, exact visible limb/hand placement, and natural adult proportions in concrete neutral English. Translate any Chinese details into natural English. Use strictly positive phrasing (never write "no", "not", "without", "ignoring", "mannequin", "sketch", "line art", or "standing" unless the pose is actually standing upright). Output ONLY the final English prompt under 1200 characters with no quotes or explanation.'
            : 'You translate image generation and editing prompts into concise, vivid, natural English for FLUX models. Preserve all image/panel references (image 1, image 2, left panel, middle panel, right panel) accurately. Output ONLY the final English prompt with no quotes or explanation.',
          userPrompt: moarkPrompt,
          timeoutMs: 12_000,
        })
        const cleanEn = translated.text.trim().replace(/^["']|["']$/g, '')
        const keepsRefAnchors =
          !hasPoseVision ||
          selectedRefs.length <= 1 ||
          /(?:image\s+\d+|panel)/i.test(cleanEn)
        if (cleanEn.length >= 20 && !/[\u4e00-\u9fff]/.test(cleanEn) && keepsRefAnchors) {
          moarkPrompt = cleanEn.slice(0, 2000)
        }
      }
    } catch {
      // 视觉/翻译通道不可用时静默回退，不阻断生图主流程
    }
  }

  const activeSizeMode = isEditMode && spec.editSizeMode ? spec.editSizeMode : spec.sizeMode
  const computedSize = computeMoarkSize(activeSizeMode, aspectRatio, resolution)

  const stepsVal = spec.stepField
    ? clampOptionalNumber(moarkOpts.moarkSteps, spec.minSteps, spec.maxSteps, true) ??
      spec.defaultSteps
    : undefined
  const guidanceVal = spec.guidanceField
    ? clampOptionalNumber(moarkOpts.moarkGuidanceScale, spec.minGuidance, spec.maxGuidance, false) ??
      spec.defaultGuidance
    : undefined
  const seedVal =
    spec.supportsSeed &&
    typeof moarkOpts.moarkSeed === 'number' &&
    Number.isFinite(moarkOpts.moarkSeed) &&
    moarkOpts.moarkSeed >= 0
      ? Math.trunc(moarkOpts.moarkSeed)
      : undefined
  const useFailoverHeader =
    spec.supportsFailoverHeader && moarkOpts.moarkFailoverEnabled !== false

  const baseHeaders: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    ...(useFailoverHeader ? { 'X-Failover-Enabled': 'true' } : {}),
  }

  const submitUrl = isEditMode
    ? useAsync
      ? `${v1}/async/images/edits`
      : `${v1}/images/edits`
    : useAsync
      ? `${v1}/async/images/generations`
      : `${v1}/images/generations`

  const buildJsonPayload = (omittedKeys: Set<string>) => {
    const payload: Record<string, unknown> = {
      model,
      prompt: moarkPrompt,
    }
    if (computedSize && !omittedKeys.has('size')) {
      payload.size = computedSize
    }
    if (spec.supportsNegativePrompt && negativePrompt && !omittedKeys.has('negative_prompt')) {
      payload.negative_prompt = negativePrompt
    }
    if (spec.stepField && stepsVal !== undefined && !omittedKeys.has(spec.stepField)) {
      payload[spec.stepField] = stepsVal
    }
    if (spec.guidanceField && guidanceVal !== undefined && !omittedKeys.has(spec.guidanceField)) {
      payload[spec.guidanceField] = guidanceVal
    }
    if (seedVal !== undefined && !omittedKeys.has('seed')) {
      payload.seed = seedVal
    }
    if (
      spec.supportsResponseFormat &&
      moarkOpts.moarkResponseFormat &&
      !omittedKeys.has('response_format')
    ) {
      payload.response_format = moarkOpts.moarkResponseFormat
    }
    return payload
  }

  const buildEditFormData = (omittedKeys: Set<string>) => {
    const fd = new FormData()
    const summary: Record<string, unknown> = {
      model,
      prompt: moarkPrompt,
    }
    fd.append('model', model)
    fd.append('prompt', moarkPrompt)

    if (spec.imageMode === 'dual' && selectedRefs.length >= 2) {
      const firstSummaries = appendMultipartImages(fd, [selectedRefs[0]], 'image')
      summary.image = firstSummaries[0]
      const second = selectedRefs[1].loaded!
      const copy2 = new Uint8Array(second.bytes.byteLength)
      copy2.set(second.bytes)
      const fn2 = `ref_2.${second.ext}`
      fd.append('image2', new Blob([copy2], { type: second.mime }), fn2)
      summary.image2 = `[Multipart ${fn2} · ${second.mime} · ${(second.bytes.byteLength / 1024).toFixed(1)} KB]`
    } else {
      const imgSummaries = appendMultipartImages(fd, selectedRefs, 'image')
      summary.image = imgSummaries.length === 1 ? imgSummaries[0] : imgSummaries
    }

    if (computedSize && !omittedKeys.has('size')) {
      fd.append('size', computedSize)
      summary.size = computedSize
    }
    if (spec.supportsNegativePrompt && negativePrompt && !omittedKeys.has('negative_prompt')) {
      fd.append('negative_prompt', negativePrompt)
      summary.negative_prompt = negativePrompt
    }
    if (spec.stepField && stepsVal !== undefined && !omittedKeys.has(spec.stepField)) {
      fd.append(spec.stepField, String(stepsVal))
      summary[spec.stepField] = stepsVal
    }
    if (spec.guidanceField && guidanceVal !== undefined && !omittedKeys.has(spec.guidanceField)) {
      fd.append(spec.guidanceField, String(guidanceVal))
      summary[spec.guidanceField] = guidanceVal
    }
    if (seedVal !== undefined && !omittedKeys.has('seed')) {
      fd.append('seed', String(seedVal))
      summary.seed = seedVal
    }
    if (spec.returnImageFormat && !omittedKeys.has('return_image_format')) {
      fd.append('return_image_format', spec.returnImageFormat)
      summary.return_image_format = spec.returnImageFormat
    }
    if (
      !useAsync &&
      moarkOpts.moarkResponseFormat &&
      !omittedKeys.has('response_format')
    ) {
      fd.append('response_format', moarkOpts.moarkResponseFormat)
      summary.response_format = moarkOpts.moarkResponseFormat
    }
    return { fd, summary }
  }

  const omittedKeys = new Set<string>()
  let res!: Response
  let json: any
  let lastTriggerOverride: TrackedFetchSpec['triggerOverride'] | undefined

  for (let submitTry = 0; submitTry < 2; submitTry++) {
    if (isEditMode) {
      const built = buildEditFormData(omittedKeys)
      ;({ res, json } = await trackedFetch({
        url: submitUrl,
        headers: baseHeaders,
        body: built.fd,
        auditParams: built.summary,
        modelOverride: model,
        timeoutMs: useAsync ? 45_000 : 145_000,
        triggerOverride: lastTriggerOverride,
      }))
    } else {
      const payload = buildJsonPayload(omittedKeys)
      ;({ res, json } = await trackedFetch({
        url: submitUrl,
        headers: {
          'Content-Type': 'application/json',
          ...baseHeaders,
        },
        body: JSON.stringify(payload),
        auditParams: payload,
        modelOverride: model,
        timeoutMs: useAsync ? 45_000 : 145_000,
        triggerOverride: lastTriggerOverride,
      }))
    }

    if (res.ok) break

    const errMsg = summarizeUpstreamError(json, res.status)
    if (
      res.status === 400 &&
      submitTry === 0 &&
      !isSafetyOrPolicyError(errMsg) &&
      isUnsupportedParamError(errMsg)
    ) {
      const stripped: string[] = []
      for (const candidate of [
        'response_format',
        'return_image_format',
        'negative_prompt',
        'guidance_scale',
        'cfg_scale',
        'num_inference_steps',
        'steps',
        'seed',
      ]) {
        if (!omittedKeys.has(candidate) && new RegExp(`\\b${candidate}\\b`, 'i').test(errMsg)) {
          omittedKeys.add(candidate)
          stripped.push(candidate)
        }
      }
      if (stripped.length > 0) {
        emitPendingFailure(`[${PROVIDER_META[provider].shortName}] ${errMsg}`, true, false)
        lastTriggerOverride = {
          triggerType: 'compat_downgrade',
          triggerReason: `MoArk 模型 ${model} 不兼容字段 [${stripped.join(', ')}]，自动剔除后重试`,
          previousError: errMsg,
        }
        continue
      }
    }

    const safety = isSafetyOrPolicyError(errMsg)
    const retryable = isRetryableStatus(res.status) && !safety
    const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
    emitPendingFailure(fullMsg, retryable, safety)
    throw new UpstreamError(fullMsg, retryable, res.status, safety)
  }

  // 同步模式直接返回结果
  if (!useAsync) {
    return { res, json, outputRef: extractUniversalImage(json) }
  }

  // 异步模式：解析 task_id 并轮询 /v1/task/{task_id}
  const taskId = String(json?.task_id || json?.id || json?.data?.task_id || '').trim()
  if (taskId && attemptState.current?.response && !attemptState.current.response.requestId) {
    attemptState.current.response.requestId = taskId
  }

  const immediateStatus = typeof json?.status === 'string' ? json.status.toLowerCase() : ''
  const immediateOut = extractMoarkAsyncOutput(json)
  if ((immediateStatus === 'success' || immediateStatus === 'succeeded' || immediateStatus === 'completed') && immediateOut) {
    return { res, json, outputRef: immediateOut }
  }

  if (!taskId) {
    const errMsg = summarizeUpstreamError(json, res.status || 502)
    const fullMsg = `[${PROVIDER_META[provider].shortName}] MoArk 异步接口未返回任务 ID：${errMsg}`
    emitPendingFailure(fullMsg, false, false)
    throw new UpstreamError(fullMsg, false, res.status || 502, false)
  }

  const candidateGetUrl =
    typeof json?.urls?.get === 'string' && json.urls.get.trim()
      ? validateExternalImageUrl(json.urls.get.trim())
      : null
  const pollUrl = candidateGetUrl ? candidateGetUrl.toString() : `${v1}/task/${encodeURIComponent(taskId)}`

  const pollStartedAt = Date.now()
  const maxPollDurationMs = 150_000
  let consecutivePollErrors = 0
  let pollIdx = 0

  while (Date.now() - pollStartedAt < maxPollDurationMs) {
    const waitMs = Math.min(4000, 2000 + pollIdx * 500)
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    pollIdx += 1

    await onStage?.('generating', '正在绘制中…')

    let pollRes: Response
    let pollJson: any
    try {
      const fetched = await fetchUpstream(
        pollUrl,
        {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
        },
        env,
        25_000
      )
      pollRes = fetched.res
      pollJson = fetched.json
    } catch (err) {
      consecutivePollErrors += 1
      if (consecutivePollErrors <= 4) {
        continue
      }
      const msg = err instanceof Error ? err.message : 'MoArk 异步任务轮询超时'
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${msg}`
      emitPendingFailure(fullMsg, false, false)
      throw new UpstreamError(fullMsg, false, 504, false)
    }

    if (!pollRes.ok) {
      const errMsg = summarizeUpstreamError(pollJson, pollRes.status)
      if (isRetryableStatus(pollRes.status) && consecutivePollErrors < 4) {
        consecutivePollErrors += 1
        continue
      }
      const safety = isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, pollRes.status, safety)
    }

    consecutivePollErrors = 0
    const pollStatus = typeof pollJson?.status === 'string' ? pollJson.status.toLowerCase() : ''

    if (pollStatus === 'success' || pollStatus === 'succeeded' || pollStatus === 'completed') {
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: true,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      return { res: pollRes, json: pollJson, outputRef: extractMoarkAsyncOutput(pollJson) }
    }

    if (
      pollStatus === 'failure' ||
      pollStatus === 'failed' ||
      pollStatus === 'cancelled' ||
      pollStatus === 'timeout'
    ) {
      const errMsg =
        (typeof pollJson?.output?.error === 'string' && pollJson.output.error.trim()) ||
        (typeof pollJson?.output?.message === 'string' && pollJson.output.message.trim()) ||
        summarizeUpstreamError(pollJson, 400)
      const safety = isSafetyOrPolicyError(errMsg)
      const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
      if (attemptState.current) {
        attemptState.current.response = {
          status: pollRes.status,
          ok: false,
          requestId: taskId,
          body: sanitizeValueForAudit(pollJson),
          outputSummary: null,
        }
      }
      emitPendingFailure(fullMsg, false, safety)
      throw new UpstreamError(fullMsg, false, 400, safety)
    }
  }

  const timeoutMsg = `[${PROVIDER_META[provider].shortName}] MoArk 异步生成任务轮询超时 (task: ${taskId})`
  emitPendingFailure(timeoutMsg, false, false)
  throw new UpstreamError(timeoutMsg, false, 504, false)
}

export async function runServerGeneration(params: {
  env: Env
  channel: RunnableChannel
  prompt: string
  recipe: RecipeState
  userId: string
  aspectRatio: GenerationAspectRatio
  resolution?: StudioResolution | null
  imagePassMode: ImagePassMode
  requestOrigin: string
  stitchedR2Key?: string
  /** 调用方已解析好的参考图列表（含 @演员 锚点图），避免重复提取时丢失演员参考 */
  preResolvedRefs?: readonly ResolvedSource[]
  /** 非单图拼合模式下是否也随多参考图额外附带三合一拼图（默认兼容开启，由平台 sendStitchedSheet 控制） */
  includeStitchedWithMulti?: boolean
  /** 失败兜底去图重试时允许零张参考图（全文字生图） */
  allowZeroImages?: boolean
  /** 局部改图原生透明通道 PNG Mask（支持 OpenAI /v1/images/edits 像素级锁定，遇不支持中转站自动无感降级为视觉引导双图） */
  nativeInpaint?: {
    mask: ResolvedSource
    prompt: string
  }
  transparentBackground?: boolean
  isUpscale?: boolean
  highThinking?: boolean
  traceContext?: GenerationTraceContext
  getVisionTargets?: () => Promise<VisionFallbackTarget[]>
}): Promise<{ bytes: Uint8Array; mime: string; ext: string }> {
  const {
    env,
    channel,
    prompt,
    recipe,
    userId,
    aspectRatio,
    resolution,
    imagePassMode,
    requestOrigin,
    stitchedR2Key,
    preResolvedRefs,
    includeStitchedWithMulti = true,
    allowZeroImages = false,
    nativeInpaint,
    transparentBackground = false,
    isUpscale = false,
    highThinking = false,
    traceContext,
    getVisionTargets,
  } = params

  const provider = channel.providerId
  const apiKey = channel.apiKey
  const model = channel.model
  const baseUrl = (channel.baseUrl.trim() || PROVIDER_META[provider].defaultBaseUrl).replace(/\/+$/, '')

  let rawParams: Record<string, any> = {}
  try {
    rawParams = JSON.parse(channel.paramsJson)
  } catch {
    rawParams = {}
  }

  const ratioPatches = buildAspectRatioPatches(aspectRatio)
  const extracted = extractRecipeSources(recipe, userId, stitchedR2Key)
  const refs = preResolvedRefs ? [...preResolvedRefs] : extracted.refs
  const stitched = extracted.stitched
  if (!allowZeroImages && refs.length === 0) {
    throw new UpstreamError('请至少选择或上传 1 张参考图', false)
  }

  const wantStitchedSingle = isChannelStitchedSingleMode(
    { model, params: rawParams },
    refs.length
  )
  const mustUseStitchedSingle = isChannelStitchedSingleRequired(
    { model, params: rawParams },
    refs.length
  )
  if (mustUseStitchedSingle && refs.length >= 2 && !stitched) {
    throw new UpstreamError('当前渠道需发送左中右拼合参考图，请刷新生图工作台后重试', false)
  }

  const useStitchedSingle = wantStitchedSingle && Boolean(stitched)
  const allSources =
    useStitchedSingle && stitched
      ? [stitched]
      : provider !== 'gemini' && stitched && includeStitchedWithMulti
        ? [...refs, stitched]
        : refs
  const canPassPublicUrls = imagePassMode === 'url' && isPublicHttpsOrigin(requestOrigin)

  const gptCfg: GptParams = { ...DEFAULT_PROVIDER_PARAMS.gpt, ...rawParams, ...ratioPatches.gpt }
  const geminiCfg: GeminiParams = { ...DEFAULT_PROVIDER_PARAMS.gemini, ...rawParams, ...ratioPatches.gemini }
  const grokCfg: GrokParams = { ...DEFAULT_PROVIDER_PARAMS.grok, ...rawParams, ...ratioPatches.grok }
  const museCfg: MuseParams = { ...DEFAULT_PROVIDER_PARAMS.muse, ...rawParams, ...ratioPatches.muse }
  const seedreamCfg: SeedreamParams = { ...DEFAULT_PROVIDER_PARAMS.seedream, ...rawParams, ...ratioPatches.seedream }
  const openCfg: OpenParams = { ...DEFAULT_PROVIDER_PARAMS.open, ...rawParams, ...ratioPatches.open }

  if (resolution === '1K' || resolution === '2K') {
    geminiCfg.imageSize = resolution
    grokCfg.resolution = resolution.toLowerCase() as '1k' | '2k'
    seedreamCfg.resolution = resolution.toLowerCase() as '1k' | '1.5k' | '2k'
    openCfg.resolution = resolution.toLowerCase() as '1k' | '1.5k' | '2k'
  } else if (resolution === '4K' || resolution === '8K') {
    geminiCfg.imageSize = resolution
  } else if (resolution === '1.5K') {
    seedreamCfg.resolution = '1.5k'
    openCfg.resolution = '1.5k'
  }

  if (transparentBackground) {
    gptCfg.background = 'transparent'
    gptCfg.outputFormat = 'png'
  }

  const endpointMode =
    provider === 'gpt'
      ? gptCfg.endpointMode
      : provider === 'gemini'
        ? geminiCfg.endpointMode
        : provider === 'grok'
          ? grokCfg.endpointMode
          : provider === 'muse'
            ? museCfg.endpointMode
            : provider === 'open'
              ? openCfg.endpointMode
              : seedreamCfg.endpointMode

  const usesMultipart =
    (endpointMode === 'moark' && allSources.length > 0) ||
    (provider === 'gpt' && gptCfg.endpointMode === 'images_edits') ||
    (provider === 'gemini' && geminiCfg.endpointMode === 'openai_edits') ||
    (provider === 'grok' && grokCfg.endpointMode === 'openai_edits') ||
    (provider === 'muse' && museCfg.endpointMode === 'openai_edits') ||
    (provider === 'open' && openCfg.endpointMode === 'openai_edits') ||
    (provider === 'seedream' && seedreamCfg.endpointMode === 'openai_edits')

  const forceBytes =
    (endpointMode === 'moark' && allSources.length > 0) ||
    (provider === 'gemini' && (geminiCfg.endpointMode === 'native' || geminiCfg.endpointMode === 'openai_edits')) ||
    (provider === 'gpt' && gptCfg.endpointMode === 'images_edits') ||
    (provider === 'grok' && grokCfg.endpointMode === 'openai_edits') ||
    (provider === 'muse' && museCfg.endpointMode === 'openai_edits') ||
    (provider === 'open' && openCfg.endpointMode === 'openai_edits') ||
    (provider === 'seedream' && seedreamCfg.endpointMode === 'openai_edits')

  const resolveRefValue = async (
    src: ResolvedSource
  ): Promise<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }> => {
    if (!forceBytes && imagePassMode === 'url') {
      if (src.kind === 'https') return { source: src, ref: src.url }
      if (src.kind === 'gallery' && canPassPublicUrls) {
        return { source: src, ref: `${requestOrigin.replace(/\/+$/, '')}/${src.path}` }
      }
    }
    const loaded = await loadImageAsset(src, env)
    return { source: src, ref: loaded.dataUrl, loaded }
  }

  const preflightStartedAt = Date.now()
  let resolvedAll: Array<{ source: ResolvedSource; ref: string; loaded?: LoadedImage }>
  try {
    await traceContext?.onStage?.('resolving_refs', '正在准备参考素材…')
    resolvedAll = await Promise.all(allSources.map(resolveRefValue))
    if (traceContext?.onReferencesResolved) {
      traceContext.onReferencesResolved(
        resolvedAll.map((item, idx) => ({
          index: idx + 1,
          slot: item.source.slot,
          label: item.source.label,
          sourceKind: item.source.kind,
          rawPath: item.source.rawPath,
          deliveryMode: item.loaded ? (usesMultipart ? 'multipart' : 'base64') : 'url',
          mime: item.loaded?.mime,
          bytes: item.loaded?.bytes.byteLength,
        }))
      )
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '参考图加载失败'
    if (traceContext) {
      const finishedAt = Date.now()
      traceContext.onAttempt({
        attemptIndex: traceContext.nextAttemptIndex(),
        triggerType: traceContext.triggerType,
        triggerReason: traceContext.triggerReason,
        previousError: traceContext.previousError ?? null,
        delayMs: traceContext.delayMs,
        startedAt: preflightStartedAt,
        finishedAt,
        durationMs: Math.max(0, finishedAt - preflightStartedAt),
        channelId: channel.channelId,
        channelName: channel.channelName,
        supplierId: channel.supplierId,
        supplierName: channel.supplierName,
        ...(channel.supplierKeyId ? { supplierKeyId: channel.supplierKeyId } : {}),
        ...(channel.supplierKeyLabel ? { supplierKeyLabel: channel.supplierKeyLabel } : {}),
        ...(channel.supplierKeyHint ? { supplierKeyHint: channel.supplierKeyHint } : {}),
        provider,
        model,
        endpointMode,
        request: {
          method: 'PREFLIGHT',
          url: '(参考图加载阶段)',
          params: {
            stage: 'load_references',
            imagePassMode,
            aspectRatio,
            prompt,
          },
        },
        response: null,
        outcome: 'failed',
        error: msg,
        retryable: err instanceof UpstreamError ? err.retryable : false,
        safetyBlocked: false,
      })
    }
    throw err
  }

  const attemptState: { current: GenerationAttemptTrace | null } = { current: null }

  const emitPendingFailure = (errMsg: string, retryable: boolean | null, safetyBlocked: boolean | null) => {
    const attempt = attemptState.current
    if (!traceContext || !attempt) return
    const finishedAt = Date.now()
    attempt.finishedAt = finishedAt
    attempt.durationMs = Math.max(0, finishedAt - attempt.startedAt)
    attempt.outcome = 'failed'
    attempt.error = errMsg
    attempt.retryable = retryable
    attempt.safetyBlocked = safetyBlocked
    traceContext.onAttempt(attempt)
    attemptState.current = null
  }

  const trackedFetch = async (spec: TrackedFetchSpec): Promise<{ res: Response; json: any }> => {
    const startedAt = Date.now()
    const triggerType = spec.triggerOverride?.triggerType ?? traceContext?.triggerType ?? 'initial'
    const triggerReason = spec.triggerOverride?.triggerReason ?? traceContext?.triggerReason ?? '首次调度'
    const previousError =
      spec.triggerOverride?.previousError ?? (spec.triggerOverride ? null : traceContext?.previousError ?? null)
    const delayMs = spec.triggerOverride ? 0 : traceContext?.delayMs ?? 0

    const attempt: GenerationAttemptTrace | null = traceContext
      ? {
          attemptIndex: traceContext.nextAttemptIndex(),
          triggerType,
          triggerReason,
          previousError,
          delayMs,
          startedAt,
          finishedAt: null,
          durationMs: null,
          channelId: channel.channelId,
          channelName: channel.channelName,
          supplierId: channel.supplierId,
          supplierName: channel.supplierName,
          ...(channel.supplierKeyId ? { supplierKeyId: channel.supplierKeyId } : {}),
          ...(channel.supplierKeyLabel ? { supplierKeyLabel: channel.supplierKeyLabel } : {}),
          ...(channel.supplierKeyHint ? { supplierKeyHint: channel.supplierKeyHint } : {}),
          provider,
          model: spec.modelOverride || model,
          endpointMode,
          request: {
            method: 'POST',
            url: sanitizeUrlForAudit(spec.url),
            authSummary: describeAuthHeaders(spec.headers, spec.url),
            params: sanitizeValueForAudit(spec.auditParams) as Record<string, unknown>,
          },
          response: null,
          outcome: 'in_progress',
          error: null,
          retryable: null,
          safetyBlocked: null,
        }
      : null
    attemptState.current = attempt
    if (attempt) {
      traceContext?.onAttempt(attempt)
    }

    try {
      await traceContext?.onStage?.('generating', '正在绘制中…')
      const result = await fetchUpstream(
        spec.url,
        {
          method: 'POST',
          headers: spec.headers,
          body: spec.body,
        },
        env,
        spec.timeoutMs ?? 60_000,
        spec.parseSse ? { parseSse: true, onPartialImage: spec.onPartialImage } : undefined
      )
      if (attempt) {
        const requestId =
          result.res.headers.get('x-request-id') ||
          result.res.headers.get('cf-ray') ||
          result.res.headers.get('openai-processing-ms') ||
          null
        attempt.response = {
          status: result.res.status,
          ok: result.res.ok,
          requestId,
          body: sanitizeValueForAudit(result.json),
          outputSummary: null,
        }
      }
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : '网络请求异常'
      const retryable = err instanceof UpstreamError ? err.retryable : true
      const safety = err instanceof UpstreamError ? err.safetyBlocked : false
      emitPendingFailure(msg, retryable, safety)
      throw err
    }
  }

  // Seedream 透明底指令（覆写纯白底约束并要求真 RGBA 透明背景，适配 WaveSpeed / Dreamina / MoArk / 兼容中转）
  const seedreamTransparentPrompt =
    transparentBackground && provider === 'seedream'
      ? /Pure solid flat white background/i.test(prompt)
        ? prompt.replace(
            /Pure solid flat white background[^.]*\./gi,
            'True transparent RGBA PNG background (alpha = 0, no solid white backdrop or box) with generous transparent margin around each subject.'
          )
        : `${prompt}\nOutput on a true transparent RGBA PNG background (alpha = 0, no solid white backdrop).`
      : prompt

  let res: Response
  let json: any
  let waveSpeedOutputRef: string | null = null

  // ===========================================================================
  // 0. WaveSpeed API v3 统一异步 / 同步通道（适配 GPT / Grok / Gemini 任一槽位）
  // ===========================================================================
  if (endpointMode === 'wavespeed') {
    const wsOptsRaw = rawParams as WaveSpeedChannelOptions
    const wsOpts: WaveSpeedChannelOptions =
      transparentBackground && provider === 'seedream'
        ? { ...wsOptsRaw, wavespeedOutputFormat: 'png' }
        : wsOptsRaw
    const wsResult = await runWaveSpeedGeneration({
      env,
      provider,
      baseUrl,
      apiKey,
      rawModel: model,
      prompt: seedreamTransparentPrompt,
      aspectRatio,
      resolution,
      resolvedAll,
      geminiCfg,
      grokCfg,
      seedreamCfg,
      wsOpts,
      trackedFetch,
      attemptState,
      emitPendingFailure,
      onStage: traceContext?.onStage,
    })
    res = wsResult.res
    json = wsResult.json
    waveSpeedOutputRef = wsResult.outputRef
  }

  // ===========================================================================
  // 0b. Dreamina 浏览器桥异步通道（独立于 Muse，支持任一槽位，可与 WaveSpeed 混配）
  // ===========================================================================
  else if (endpointMode === 'dreamina') {
    const dreaminaRatio =
      aspectRatio === 'auto'
        ? null
        : provider === 'seedream' && seedreamCfg.aspectRatio && seedreamCfg.aspectRatio !== 'auto'
          ? seedreamCfg.aspectRatio
          : aspectRatio
    const dreaminaResolution =
      resolution || (provider === 'seedream' ? seedreamCfg.resolution : undefined)
    const dreaminaResult = await runDreaminaGeneration({
      env,
      provider,
      baseUrl,
      apiKey,
      rawModel: model,
      prompt: seedreamTransparentPrompt,
      aspectRatio: dreaminaRatio,
      resolution: dreaminaResolution,
      resolvedAll,
      dreaminaOpts: rawParams as DreaminaChannelOptions,
      trackedFetch,
      attemptState,
      emitPendingFailure,
      onStage: traceContext?.onStage,
    })
    res = dreaminaResult.res
    json = dreaminaResult.json
    waveSpeedOutputRef = dreaminaResult.outputRef
  }

  // ===========================================================================
  // 0c. MoArk（模力方舟 Serverless API）统一文生图 / 图生图 / 异步轮询通道
  // ===========================================================================
  else if (endpointMode === 'moark') {
    const moarkResult = await runMoarkGeneration({
      env,
      provider,
      baseUrl,
      apiKey,
      rawModel: model,
      prompt: seedreamTransparentPrompt,
      aspectRatio,
      resolution,
      resolvedAll,
      moarkOpts: rawParams as MoarkChannelOptions,
      trackedFetch,
      attemptState,
      emitPendingFailure,
      onStage: traceContext?.onStage,
      getVisionTargets,
    })
    res = moarkResult.res
    json = moarkResult.json
    waveSpeedOutputRef = moarkResult.outputRef
  }

  // ===========================================================================
  // 1. OpenAI GPT Image（含 OpenAI Codex OAuth Responses SSE）
  // ===========================================================================
  else if (provider === 'gpt') {
    const gptTimeoutMs = 135_000
    const isCodexOAuth =
      channel.supplierAuthMode === 'oauth_openai_codex' ||
      /chatgpt\.com\/backend-api\/codex/i.test(baseUrl)
    const v1 = normalizeV1Base(baseUrl)
    const gptPrompt = replaceImageTagsWithOneBased(prompt)
    // OpenAI GPT-Image-2 / 2.5 / 2.6 / chatgpt-image-latest 默认高保真，禁止传 input_fidelity
    const supportsInputFidelity = /^gpt-image-1(?:\.5|-mini)?(?:$|[-_])/i.test(model)
    const supportsComplexity = /^gpt-image-2\.6/i.test(model)
    const onPartialImage = traceContext?.onPartialImage
    const canStreamPartial = Boolean(onPartialImage) && gptCfg.outputFormat !== 'gif'

    if (isCodexOAuth) {
      const codexUrl = buildCodexResponsesUrl(baseUrl)
      const codexHeaders = buildCodexRequestHeaders(apiKey, channel.oauthAccountId, {
        contentType: 'application/json',
      })
      const inputContent = [
        ...resolvedAll.map((item) => ({ type: 'input_image', image_url: item.ref })),
        { type: 'input_text', text: gptPrompt },
      ]
      const toolCfg: Record<string, unknown> = { type: 'image_generation' }
      if (gptCfg.size !== 'auto') toolCfg.size = gptCfg.size
      if (gptCfg.quality !== 'auto') toolCfg.quality = gptCfg.quality
      if (gptCfg.background !== 'auto') toolCfg.background = gptCfg.background
      if (resolvedAll.length > 0 && supportsInputFidelity && gptCfg.inputFidelity) {
        toolCfg.input_fidelity = gptCfg.inputFidelity
      }
      if (gptCfg.outputFormat) toolCfg.output_format = gptCfg.outputFormat
      if (canStreamPartial) toolCfg.partial_images = 2

      const buildCodexPayload = (minimalTool = false) => ({
        model,
        instructions:
          'You are an expert AI image generation assistant. Follow the user prompt and visual references accurately and invoke the image_generation tool to produce the requested image.',
        input: [{ role: 'user', content: inputContent }],
        tools: [minimalTool ? { type: 'image_generation' } : toolCfg],
        store: false,
        stream: true,
      })

      const firstPayload = buildCodexPayload(false)
      ;({ res, json } = await trackedFetch({
        url: codexUrl,
        headers: codexHeaders,
        body: JSON.stringify(firstPayload),
        auditParams: firstPayload,
        timeoutMs: gptTimeoutMs,
        parseSse: true,
        onPartialImage,
      }))

      if (res.status === 400 && Object.keys(toolCfg).length > 1) {
        const firstErr = summarizeUpstreamError(json, res.status)
        if (!isSafetyOrPolicyError(firstErr)) {
          emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
          const fallbackPayload = buildCodexPayload(true)
          ;({ res, json } = await trackedFetch({
            url: codexUrl,
            headers: codexHeaders,
            body: JSON.stringify(fallbackPayload),
            auditParams: fallbackPayload,
            timeoutMs: gptTimeoutMs,
            parseSse: true,
            onPartialImage,
            triggerOverride: {
              triggerType: 'compat_downgrade',
              triggerReason: 'Codex Responses 返回 HTTP 400，精简 image_generation 工具参数后降级重试',
              previousError: firstErr,
            },
          }))
        }
      }
    } else if ((gptCfg.endpointMode === 'images_edits_json' || gptCfg.endpointMode === 'images_edits') && resolvedAll.length === 0) {
      const payload: Record<string, unknown> = { model, prompt: gptPrompt }
      if (gptCfg.size !== 'auto') payload.size = gptCfg.size
      if (gptCfg.quality !== 'auto') payload.quality = gptCfg.quality
      if (supportsComplexity && gptCfg.complexity && gptCfg.complexity !== 'auto') {
        payload.complexity = gptCfg.complexity
      }
      if (gptCfg.background !== 'auto') payload.background = gptCfg.background
      if (gptCfg.outputFormat) payload.output_format = gptCfg.outputFormat
      if (gptCfg.moderation !== 'auto') payload.moderation = gptCfg.moderation
      if (canStreamPartial) {
        payload.stream = true
        payload.partial_images = 2
      }
      const genHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/generations`,
        headers: genHeaders,
        body: JSON.stringify(payload),
        auditParams: { ...payload },
        timeoutMs: gptTimeoutMs,
        parseSse: canStreamPartial,
        onPartialImage: canStreamPartial ? onPartialImage : undefined,
      }))
      if (res.status === 400) {
        const firstErr = summarizeUpstreamError(json, res.status)
        const rawJsonStr = JSON.stringify(json)
        if (!isSafetyOrPolicyError(firstErr) && !isSafetyOrPolicyError(rawJsonStr)) {
          const removed: string[] = []
          if (payload.complexity !== undefined && /complexity/i.test(rawJsonStr)) {
            delete payload.complexity
            removed.push('complexity')
          }
          if (payload.moderation !== undefined && /moderation/i.test(rawJsonStr)) {
            delete payload.moderation
            removed.push('moderation')
          }
          if (payload.output_format !== undefined && /output_format/i.test(rawJsonStr)) {
            delete payload.output_format
            removed.push('output_format')
          }
          if (payload.output_format !== undefined && /output_format/i.test(rawJsonStr)) {
            delete payload.output_format
            removed.push('output_format')
          }
          if (
            payload.stream !== undefined &&
            (/stream|partial_images/i.test(rawJsonStr) || removed.length === 0)
          ) {
            delete payload.stream
            delete payload.partial_images
            removed.push('stream')
          }
          if (removed.length > 0) {
            emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
            ;({ res, json } = await trackedFetch({
              url: `${v1}/images/generations`,
              headers: genHeaders,
              body: JSON.stringify(payload),
              auditParams: { ...payload },
              timeoutMs: gptTimeoutMs,
              parseSse: Boolean(payload.stream),
              onPartialImage: payload.stream ? onPartialImage : undefined,
              triggerOverride: {
                triggerType: 'compat_downgrade',
                triggerReason: `文生图上游返回 HTTP 400 参数不兼容，自动剔除 [${removed.join(', ')}] 后同渠道降级重试`,
                previousError: firstErr,
              },
            }))
          }
        }
      }
    } else if (gptCfg.endpointMode === 'images_edits_json') {
      const payload: Record<string, unknown> = {
        model,
        prompt: gptPrompt,
        images: resolvedAll.map((item) => ({ image_url: item.ref })),
      }
      if (gptCfg.size !== 'auto') payload.size = gptCfg.size
      if (gptCfg.quality !== 'auto') payload.quality = gptCfg.quality
      if (supportsComplexity && gptCfg.complexity && gptCfg.complexity !== 'auto') {
        payload.complexity = gptCfg.complexity
      }
      if (supportsInputFidelity && gptCfg.inputFidelity) payload.input_fidelity = gptCfg.inputFidelity
      if (gptCfg.background !== 'auto') payload.background = gptCfg.background
      if (gptCfg.outputFormat) payload.output_format = gptCfg.outputFormat
      if (gptCfg.moderation !== 'auto') payload.moderation = gptCfg.moderation
      if (canStreamPartial) {
        payload.stream = true
        payload.partial_images = 2
      }

      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers,
        body: JSON.stringify(payload),
        auditParams: { ...payload },
        timeoutMs: gptTimeoutMs,
        parseSse: canStreamPartial,
        onPartialImage: canStreamPartial ? onPartialImage : undefined,
      }))
      if (res.status === 400) {
        const firstErr = summarizeUpstreamError(json, res.status)
        const rawJsonStr = JSON.stringify(json)
        if (!isSafetyOrPolicyError(firstErr) && !isSafetyOrPolicyError(rawJsonStr)) {
          const removed: string[] = []
          if (payload.input_fidelity !== undefined && /input_fidelity/i.test(rawJsonStr)) {
            delete payload.input_fidelity
            removed.push('input_fidelity')
          }
          if (payload.complexity !== undefined && /complexity/i.test(rawJsonStr)) {
            delete payload.complexity
            removed.push('complexity')
          }
          if (payload.moderation !== undefined && /moderation/i.test(rawJsonStr)) {
            delete payload.moderation
            removed.push('moderation')
          }
          if (payload.output_format !== undefined && /output_format/i.test(rawJsonStr)) {
            delete payload.output_format
            removed.push('output_format')
          }
          if (
            payload.stream !== undefined &&
            (/stream|partial_images/i.test(rawJsonStr) || removed.length === 0)
          ) {
            delete payload.stream
            delete payload.partial_images
            removed.push('stream')
          }
          if (removed.length > 0) {
            emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
            ;({ res, json } = await trackedFetch({
              url: `${v1}/images/edits`,
              headers,
              body: JSON.stringify(payload),
              auditParams: { ...payload },
              timeoutMs: gptTimeoutMs,
              parseSse: Boolean(payload.stream),
              onPartialImage: payload.stream ? onPartialImage : undefined,
              triggerOverride: {
                triggerType: 'compat_downgrade',
                triggerReason: `上游返回 HTTP 400 参数不兼容，自动剔除 [${removed.join(', ')}] 后同渠道降级重试`,
                previousError: firstErr,
              },
            }))
          }
        }
      }
    } else if (gptCfg.endpointMode === 'images_edits') {
      let nativeMaskLoaded: LoadedImage | null = null
      if (nativeInpaint && resolvedAll[0]?.loaded) {
        try {
          nativeMaskLoaded = await loadImageAsset(nativeInpaint.mask, env)
        } catch {
          nativeMaskLoaded = null
        }
      }

      const buildFd = (skipInputFidelity = false, useNativeMask = false, withStream = false) => {
        const fd = new FormData()
        fd.append('model', model)
        const effectivePrompt = useNativeMask && nativeInpaint ? nativeInpaint.prompt : gptPrompt
        fd.append('prompt', effectivePrompt)
        const summary: Record<string, unknown> = {
          model,
          prompt: effectivePrompt,
        }
        if (useNativeMask && nativeMaskLoaded && resolvedAll[0]?.loaded) {
          const imgSummaries = appendMultipartImages(fd, [resolvedAll[0]], 'image')
          const maskCopy = new Uint8Array(nativeMaskLoaded.bytes.byteLength)
          maskCopy.set(nativeMaskLoaded.bytes)
          fd.append('mask', new Blob([maskCopy], { type: 'image/png' }), 'mask.png')
          summary.image = imgSummaries[0]
          summary.mask = `[Multipart mask.png · image/png · ${(nativeMaskLoaded.bytes.byteLength / 1024).toFixed(1)} KB]`
        } else {
          const imgSummaries = appendMultipartImages(fd, resolvedAll, 'image[]')
          summary['image[]'] = imgSummaries
        }
        if (gptCfg.size !== 'auto') {
          fd.append('size', gptCfg.size)
          summary.size = gptCfg.size
        }
        if (gptCfg.quality !== 'auto') {
          fd.append('quality', gptCfg.quality)
          summary.quality = gptCfg.quality
        }
        if (supportsComplexity && gptCfg.complexity && gptCfg.complexity !== 'auto') {
          fd.append('complexity', gptCfg.complexity)
          summary.complexity = gptCfg.complexity
        }
        if (!skipInputFidelity && supportsInputFidelity && gptCfg.inputFidelity) {
          fd.append('input_fidelity', gptCfg.inputFidelity)
          summary.input_fidelity = gptCfg.inputFidelity
        }
        if (gptCfg.background !== 'auto') {
          fd.append('background', gptCfg.background)
          summary.background = gptCfg.background
        }
        if (gptCfg.outputFormat) {
          fd.append('output_format', gptCfg.outputFormat)
          summary.output_format = gptCfg.outputFormat
        }
        if (gptCfg.moderation !== 'auto') {
          fd.append('moderation', gptCfg.moderation)
          summary.moderation = gptCfg.moderation
        }
        if (withStream) {
          fd.append('stream', 'true')
          fd.append('partial_images', '2')
          summary.stream = true
          summary.partial_images = 2
        }
        return { fd, summary }
      }

      let useNativeMaskNow = Boolean(nativeMaskLoaded && nativeInpaint)
      let skipInputFidelityNow = false
      let useStreamNow = canStreamPartial && !useNativeMaskNow
      const first = buildFd(skipInputFidelityNow, useNativeMaskNow, useStreamNow)
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers: { Authorization: `Bearer ${apiKey}` },
        body: first.fd,
        auditParams: first.summary,
        timeoutMs: gptTimeoutMs,
        parseSse: useStreamNow,
        onPartialImage: useStreamNow ? onPartialImage : undefined,
      }))

      if (
        res.status === 400 &&
        useStreamNow &&
        !isSafetyOrPolicyError(summarizeUpstreamError(json, res.status))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        const rawJsonStr = JSON.stringify(json)
        if (/stream|partial_images/i.test(rawJsonStr) || !/input_fidelity/i.test(rawJsonStr)) {
          useStreamNow = false
          if (supportsInputFidelity && gptCfg.inputFidelity && /input_fidelity/i.test(rawJsonStr)) {
            skipInputFidelityNow = true
          }
          emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
          const fallback = buildFd(skipInputFidelityNow, useNativeMaskNow, false)
          ;({ res, json } = await trackedFetch({
            url: `${v1}/images/edits`,
            headers: { Authorization: `Bearer ${apiKey}` },
            body: fallback.fd,
            auditParams: fallback.summary,
            timeoutMs: gptTimeoutMs,
            triggerOverride: {
              triggerType: 'compat_downgrade',
              triggerReason: '上游图生图不支持流式预览参数，自动回退非流式重试',
              previousError: firstErr,
            },
          }))
        }
      }

      // 若中转站不支持原生 mask 参数或蒙版维度校验失败，自动同渠道无感降级为视觉引导双图
      if (
        res.status === 400 &&
        useNativeMaskNow &&
        !isSafetyOrPolicyError(summarizeUpstreamError(json, res.status))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        const rawJsonStr = JSON.stringify(json)
        if (/mask|dimension|size|alpha|png|image/i.test(rawJsonStr)) {
          useNativeMaskNow = false
          if (supportsInputFidelity && gptCfg.inputFidelity && /input_fidelity/i.test(rawJsonStr)) {
            skipInputFidelityNow = true
          }
          emitPendingFailure(`[HTTP 400 原生蒙版降级] ${firstErr}`, true, false)
          const fallback = buildFd(skipInputFidelityNow, false, false)
          ;({ res, json } = await trackedFetch({
            url: `${v1}/images/edits`,
            headers: { Authorization: `Bearer ${apiKey}` },
            body: fallback.fd,
            auditParams: fallback.summary,
            timeoutMs: gptTimeoutMs,
            triggerOverride: {
              triggerType: 'compat_downgrade',
              triggerReason: '上游接口不支持原生 PNG Mask 参数，已自动降级为干净原图 + 视觉引导图重试',
              previousError: firstErr,
            },
          }))
        }
      }

      if (
        res.status === 400 &&
        !skipInputFidelityNow &&
        supportsInputFidelity &&
        gptCfg.inputFidelity &&
        /input_fidelity/i.test(JSON.stringify(json)) &&
        !isSafetyOrPolicyError(summarizeUpstreamError(json, res.status))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
        const second = buildFd(true, useNativeMaskNow, false)
        ;({ res, json } = await trackedFetch({
          url: `${v1}/images/edits`,
          headers: { Authorization: `Bearer ${apiKey}` },
          body: second.fd,
          auditParams: second.summary,
          timeoutMs: gptTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游返回 HTTP 400 参数不兼容，自动剔除 [input_fidelity] 后同渠道降级重试',
            previousError: firstErr,
          },
        }))
      }
    } else if (gptCfg.endpointMode === 'responses') {
      const inputContent = [
        ...resolvedAll.map((item) => ({ type: 'input_image', image_url: item.ref })),
        { type: 'input_text', text: gptPrompt },
      ]
      const toolCfg: Record<string, unknown> = { type: 'image_generation' }
      if (gptCfg.size !== 'auto') toolCfg.size = gptCfg.size
      if (gptCfg.quality !== 'auto') toolCfg.quality = gptCfg.quality
      if (gptCfg.background !== 'auto') toolCfg.background = gptCfg.background
      if (resolvedAll.length > 0 && supportsInputFidelity && gptCfg.inputFidelity) {
        toolCfg.input_fidelity = gptCfg.inputFidelity
      }
      if (gptCfg.outputFormat) toolCfg.output_format = gptCfg.outputFormat
      if (canStreamPartial) toolCfg.partial_images = 2

      const payload: Record<string, unknown> = {
        model,
        input: [{ role: 'user', content: inputContent }],
        tools: [toolCfg],
        ...(canStreamPartial ? { stream: true } : {}),
      }
      const respHeaders = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/responses`,
        headers: respHeaders,
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: gptTimeoutMs,
        parseSse: canStreamPartial,
        onPartialImage: canStreamPartial ? onPartialImage : undefined,
      }))
      if (
        res.status === 400 &&
        canStreamPartial &&
        !isSafetyOrPolicyError(summarizeUpstreamError(json, res.status))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        delete toolCfg.partial_images
        delete payload.stream
        emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
        ;({ res, json } = await trackedFetch({
          url: `${v1}/responses`,
          headers: respHeaders,
          body: JSON.stringify(payload),
          auditParams: payload,
          timeoutMs: gptTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: 'Responses 上游不支持流式预览参数，自动回退非流式重试',
            previousError: firstErr,
          },
        }))
      }
    } else {
      const content = [
        { type: 'text', text: gptPrompt },
        ...resolvedAll.map((item) => ({ type: 'image_url', image_url: { url: item.ref } })),
      ]
      const payloadWithModalities = {
        model,
        messages: [{ role: 'user', content }],
        modalities: ['text', 'image'],
      }
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/chat/completions`,
        headers,
        body: JSON.stringify(payloadWithModalities),
        auditParams: payloadWithModalities,
        timeoutMs: gptTimeoutMs,
      }))
      if (res.status === 400 && /modalit/i.test(JSON.stringify(json))) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
        const payloadFallback = {
          model,
          messages: [{ role: 'user', content }],
        }
        ;({ res, json } = await trackedFetch({
          url: `${v1}/chat/completions`,
          headers,
          body: JSON.stringify(payloadFallback),
          auditParams: payloadFallback,
          timeoutMs: gptTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游返回 HTTP 400 不支持 modalities 字段，自动移除 [modalities] 后降级重试',
            previousError: firstErr,
          },
        }))
      }
    }
  }

  // ===========================================================================
  // 2. Google Gemini（原生协议 + 中转站全协议兼容）
  // ===========================================================================
  else if (provider === 'gemini') {
    const geminiTimeoutMs =
      geminiCfg.imageSize === '8K'
        ? 240_000
        : geminiCfg.imageSize === '4K'
          ? 170_000
          : 120_000
    const geminiPrompt = prepareGeminiInputs(prompt)
    if (geminiCfg.endpointMode === 'native') {
      const authMode = geminiCfg.authMode || 'auto'
      const { url, headers } = buildGeminiNativeAuthRequest(baseUrl, model, apiKey, authMode)

      const isNanoBanana3 = /nano-banana-3/i.test(model)
      const useNativeTransparent = transparentBackground && isNanoBanana3
      const useNativeUpscale = Boolean(isUpscale && isNanoBanana3)
      let geminiNativeMaskLoaded: LoadedImage | null = null
      if (isNanoBanana3 && nativeInpaint && resolvedAll[0]?.loaded) {
        try {
          geminiNativeMaskLoaded = await loadImageAsset(nativeInpaint.mask, env)
        } catch {
          geminiNativeMaskLoaded = null
        }
      }
      const useNativeMask = Boolean(geminiNativeMaskLoaded && nativeInpaint && resolvedAll[0]?.loaded)
      const transparentPrompt = useNativeTransparent
        ? /Pure solid flat white background/i.test(geminiPrompt)
          ? geminiPrompt.replace(
              /Pure solid flat white background[^.]*\./gi,
              'True transparent RGBA PNG background (alpha = 0, no solid white backdrop or box) with generous transparent margin around each character.'
            )
          : `${geminiPrompt}\nOutput on a true transparent RGBA PNG background (alpha = 0, no solid white backdrop).`
        : geminiPrompt

      const buildNativeParts = (promptText: string, withMask = false) => {
        if (withMask && geminiNativeMaskLoaded && nativeInpaint && resolvedAll[0]?.loaded) {
          return [
            { text: 'Reference Image 1 (Original clean image to edit in-place):' },
            {
              inlineData: {
                mimeType: resolvedAll[0].loaded.mime || 'image/png',
                data: resolvedAll[0].loaded.base64,
              },
            },
            {
              text: 'Reference Image 2 (Exact pixel mask — transparent pixels mark the ONLY editable region; all opaque pixels MUST remain 100% locked and untouched):',
            },
            {
              inlineData: {
                mimeType: geminiNativeMaskLoaded.mime || 'image/png',
                data: geminiNativeMaskLoaded.base64,
              },
            },
            {
              text: `${nativeInpaint.prompt}\nSTRICT PIXEL-LOCK RULE: Edit ONLY inside the transparent region defined by Reference Image 2. Keep lighting, perspective, colors, face identity, and all unmarked pixels outside the mask 100% identical to Reference Image 1. Change nothing else.`,
            },
          ]
        }
        return [
          ...resolvedAll.flatMap((item, idx) => [
            { text: buildGeminiRefPartLabel(item.source, idx + 1) },
            {
              inlineData: {
                mimeType: item.loaded?.mime || 'image/png',
                data: item.loaded?.base64 || item.ref.split(',')[1],
              },
            },
          ]),
          { text: promptText },
        ]
      }
      const supportsImageSize = /gemini-3|nano-banana|banana/i.test(model) && !/^gemini-2\./i.test(model)
      const baseImageConfig: Record<string, string> = {}
      if (geminiCfg.aspectRatio && geminiCfg.aspectRatio !== 'auto') {
        baseImageConfig.aspectRatio = geminiCfg.aspectRatio
      }
      if (supportsImageSize && geminiCfg.imageSize) {
        baseImageConfig.imageSize = geminiCfg.imageSize
      }
      const imageConfig: Record<string, string> = {
        ...baseImageConfig,
        ...(useNativeTransparent ? { background: 'TRANSPARENT' } : {}),
        ...(useNativeUpscale ? { task: 'UPSCALE' } : {}),
      }
      const useHighThinking = Boolean((highThinking || useNativeMask) && isNanoBanana3)
      const useBetaEndpoint =
        useNativeTransparent || useNativeUpscale || useHighThinking || geminiCfg.imageSize === '8K'
      const requestUrl = useBetaEndpoint ? toGeminiBetaEndpoint(url) : url

      const payload = {
        contents: [{ role: 'user', parts: buildNativeParts(transparentPrompt, useNativeMask) }],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          ...(useHighThinking ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {}),
          ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
        },
      }

      ;({ res, json } = await trackedFetch({
        url: requestUrl,
        headers,
        body: JSON.stringify(payload),
        auditParams: {
          model,
          authMode,
          ...(useNativeMask ? { nativeMask: true } : {}),
          ...payload,
        },
        timeoutMs: geminiTimeoutMs,
      }))

      // 若上游端点不支持 thinkingConfig 字段，自动剔除后重试一次
      if (
        useHighThinking &&
        (res.status === 400 || res.status === 404) &&
        /thinkingConfig|thinkingLevel|unknown name/i.test(JSON.stringify(json))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP ${res.status} 思考等级参数兼容] ${firstErr}`, true, false)
        const fallbackPayload = {
          contents: [{ role: 'user', parts: buildNativeParts(transparentPrompt, useNativeMask) }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
          },
        }
        ;({ res, json } = await trackedFetch({
          url: requestUrl,
          headers,
          body: JSON.stringify(fallbackPayload),
          auditParams: { model, authMode, ...fallbackPayload },
          timeoutMs: geminiTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游端点暂不支持 thinkingConfig，已剔除后重试',
            previousError: firstErr,
          },
        }))
      }

      // 若上游端点不支持 task=UPSCALE 字段，自动去除 task 保留 imageSize 重试一次
      if (
        useNativeUpscale &&
        (res.status === 400 || res.status === 404) &&
        /task|upscale|unknown name|not found/i.test(JSON.stringify(json))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP ${res.status} 超分参数兼容] ${firstErr}`, true, false)
        const fallbackPayload = {
          contents: [{ role: 'user', parts: buildNativeParts(transparentPrompt, false) }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            ...(Object.keys(baseImageConfig).length > 0 ? { imageConfig: baseImageConfig } : {}),
          },
        }
        ;({ res, json } = await trackedFetch({
          url: geminiCfg.imageSize === '8K' ? toGeminiBetaEndpoint(url) : url,
          headers,
          body: JSON.stringify(fallbackPayload),
          auditParams: {
            model,
            authMode,
            ...fallbackPayload,
          },
          timeoutMs: geminiTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游端点暂不支持 imageConfig.task=UPSCALE，已剔除 task 字段保留目标分辨率重试',
            previousError: firstErr,
          },
        }))
      }

      // shortcut: 若上游端点拒绝 beta 路径或 imageConfig.background，自动回退原始端点与白底重绘
      if (
        useNativeTransparent &&
        (res.status === 400 || res.status === 404) &&
        /background|unknown name|invalid_argument|not found/i.test(JSON.stringify(json))
      ) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP ${res.status} 透明底参数兼容] ${firstErr}`, true, false)
        const fallbackPayload = {
          contents: [{ role: 'user', parts: buildNativeParts(geminiPrompt, false) }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            ...(Object.keys(baseImageConfig).length > 0 ? { imageConfig: baseImageConfig } : {}),
          },
        }
        ;({ res, json } = await trackedFetch({
          url,
          headers,
          body: JSON.stringify(fallbackPayload),
          auditParams: {
            model,
            authMode,
            ...fallbackPayload,
          },
          timeoutMs: geminiTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游端点暂不支持 beta 透明底字段，自动降级为原始端点与白底重绘',
            previousError: firstErr,
          },
        }))
      }
    } else if (geminiCfg.endpointMode === 'openai_chat') {
      const v1 = normalizeV1Base(baseUrl)
      const outputHints = [
        ...(geminiCfg.aspectRatio && geminiCfg.aspectRatio !== 'auto'
          ? [`aspect ratio: ${geminiCfg.aspectRatio}`]
          : []),
        ...(geminiCfg.imageSize ? [`resolution: ${geminiCfg.imageSize}`] : []),
      ]
      const content = [
        {
          type: 'text',
          text: outputHints.length > 0 ? `${geminiPrompt}\n(Output ${outputHints.join(', ')})` : geminiPrompt,
        },
        ...resolvedAll.map((item) => ({ type: 'image_url', image_url: { url: item.ref } })),
      ]
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      const payloadWithModalities = {
        model,
        messages: [{ role: 'user', content }],
        modalities: ['text', 'image'],
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/chat/completions`,
        headers,
        body: JSON.stringify(payloadWithModalities),
        auditParams: payloadWithModalities,
        timeoutMs: geminiTimeoutMs,
      }))
      // 部分国内中转站不识别 OpenRouter 的 modalities 字段，自动降级重试一次
      if (res.status === 400 && /modalit/i.test(JSON.stringify(json))) {
        const firstErr = summarizeUpstreamError(json, res.status)
        emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
        const payloadFallback = {
          model,
          messages: [{ role: 'user', content }],
        }
        ;({ res, json } = await trackedFetch({
          url: `${v1}/chat/completions`,
          headers,
          body: JSON.stringify(payloadFallback),
          auditParams: payloadFallback,
          timeoutMs: geminiTimeoutMs,
          triggerOverride: {
            triggerType: 'compat_downgrade',
            triggerReason: '上游返回 HTTP 400 不支持 modalities 字段，自动移除 [modalities] 后降级重试',
            previousError: firstErr,
          },
        }))
      }
    } else if (geminiCfg.endpointMode === 'openai_edits_json') {
      const v1 = normalizeV1Base(baseUrl)
      const payload: Record<string, unknown> = {
        model,
        prompt: geminiPrompt,
        ...(geminiCfg.aspectRatio && geminiCfg.aspectRatio !== 'auto'
          ? { aspect_ratio: geminiCfg.aspectRatio }
          : {}),
      }
      if (resolvedAll.length > 0) {
        payload.images = resolvedAll.map((item) => ({ image_url: item.ref }))
      }
      ;({ res, json } = await trackedFetch({
        url: resolvedAll.length === 0 ? `${v1}/images/generations` : `${v1}/images/edits`,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: geminiTimeoutMs,
      }))
    } else if (resolvedAll.length === 0) {
      const v1 = normalizeV1Base(baseUrl)
      const payload: Record<string, unknown> = {
        model,
        prompt: geminiPrompt,
        ...(geminiCfg.aspectRatio && geminiCfg.aspectRatio !== 'auto'
          ? { aspect_ratio: geminiCfg.aspectRatio }
          : {}),
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/generations`,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: geminiTimeoutMs,
      }))
    } else {
      const v1 = normalizeV1Base(baseUrl)
      const fd = new FormData()
      fd.append('model', model)
      fd.append('prompt', geminiPrompt)
      const imgSummaries = appendMultipartImages(fd, resolvedAll, 'image[]')
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
        auditParams: {
          model,
          prompt: geminiPrompt,
          'image[]': imgSummaries,
        },
        timeoutMs: geminiTimeoutMs,
      }))
    }
  }

  // ===========================================================================
  // 3. xAI Grok Imagine (grok-imagine-image-2.0 · 兼容 xAI Grok OAuth)
  // ===========================================================================
  else if (provider === 'grok') {
    const grokTimeoutMs = 95_000
    const v1 = normalizeV1Base(baseUrl)
    const isXaiOAuth =
      channel.supplierAuthMode === 'oauth_xai' || /cli-chat-proxy\.grok\.com/i.test(baseUrl)
    const grokHeaders = (contentType?: string): Record<string, string> =>
      isXaiOAuth
        ? buildXaiOAuthRequestHeaders(apiKey, contentType ? { contentType } : undefined)
        : {
            ...(contentType ? { 'Content-Type': contentType } : {}),
            Authorization: `Bearer ${apiKey}`,
          }
    const { refsLimited, grokPrompt } = prepareGrokInputs(prompt, resolvedAll)
    const effectiveGrokRatio =
      aspectRatio === 'auto'
        ? null
        : !grokCfg.aspectRatio || grokCfg.aspectRatio === 'auto'
          ? aspectRatio
          : grokCfg.aspectRatio

    const effectiveGrokModel =
      refsLimited.length > 0 && grokCfg.editModel?.trim() ? grokCfg.editModel.trim() : model
    // grok2api Grok Web 的 grok-imagine-image-edit 仅支持 resolution=1k 且拒绝 quality 字段
    const isGrokWebEditModel = /(?:^|\/)grok-imagine-image-edit$/i.test(effectiveGrokModel)

    if (grokCfg.endpointMode === 'xai_edits') {
      const payload: Record<string, unknown> = {
        model: effectiveGrokModel,
        prompt: grokPrompt,
      }
      if (refsLimited.length === 1) {
        payload.image = { type: 'image_url', url: refsLimited[0].ref }
      } else if (refsLimited.length > 1) {
        payload.images = refsLimited.map((item) => ({ type: 'image_url', url: item.ref }))
      }
      if (effectiveGrokRatio) {
        payload.aspect_ratio = effectiveGrokRatio
      }
      payload.resolution = isGrokWebEditModel ? '1k' : grokCfg.resolution || '2k'
      // 仅 grok-imagine-image-2.0 支持 quality 参数
      if (
        !isGrokWebEditModel &&
        effectiveGrokModel.includes('2.0') &&
        grokCfg.quality &&
        grokCfg.quality !== 'auto'
      ) {
        payload.quality = grokCfg.quality
      }
      payload.response_format = grokCfg.responseFormat || 'b64_json'

      ;({ res, json } = await trackedFetch({
        url: refsLimited.length === 0 ? `${v1}/images/generations` : `${v1}/images/edits`,
        headers: grokHeaders('application/json'),
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: grokTimeoutMs,
      }))
    } else if (grokCfg.endpointMode === 'openai_edits_json') {
      const payload: Record<string, unknown> = {
        model: effectiveGrokModel,
        prompt: grokPrompt,
        ...(effectiveGrokRatio ? { aspect_ratio: effectiveGrokRatio } : {}),
        resolution: isGrokWebEditModel ? '1k' : grokCfg.resolution || '2k',
        response_format: grokCfg.responseFormat || 'b64_json',
      }
      if (refsLimited.length > 0) {
        payload.images = refsLimited.map((item) => ({ image_url: item.ref }))
      }
      ;({ res, json } = await trackedFetch({
        url: refsLimited.length === 0 ? `${v1}/images/generations` : `${v1}/images/edits`,
        headers: grokHeaders('application/json'),
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: grokTimeoutMs,
      }))
    } else if (grokCfg.endpointMode === 'openai_edits' && refsLimited.length === 0) {
      const payload: Record<string, unknown> = {
        model,
        prompt: grokPrompt,
        ...(effectiveGrokRatio ? { aspect_ratio: effectiveGrokRatio } : {}),
        resolution: grokCfg.resolution || '2k',
        response_format: grokCfg.responseFormat || 'b64_json',
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/generations`,
        headers: grokHeaders('application/json'),
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: grokTimeoutMs,
      }))
    } else if (grokCfg.endpointMode === 'openai_edits') {
      const fd = new FormData()
      fd.append('model', effectiveGrokModel)
      fd.append('prompt', grokPrompt)
      const imgSummaries = appendMultipartImages(fd, refsLimited, 'image[]')
      const summary: Record<string, unknown> = {
        model: effectiveGrokModel,
        prompt: grokPrompt,
        'image[]': imgSummaries,
      }
      if (grokCfg.responseFormat) {
        fd.append('response_format', grokCfg.responseFormat)
        summary.response_format = grokCfg.responseFormat
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers: grokHeaders(),
        body: fd,
        auditParams: summary,
        timeoutMs: grokTimeoutMs,
      }))
    } else {
      const grokOutputHints = [
        ...(effectiveGrokRatio ? [`aspect ratio: ${effectiveGrokRatio}`] : []),
        `resolution: ${grokCfg.resolution || '2k'}`,
      ]
      const content = [
        {
          type: 'text',
          text: `${grokPrompt}\n(Output ${grokOutputHints.join(', ')})`,
        },
        ...refsLimited.map((item) => ({ type: 'image_url', image_url: { url: item.ref } })),
      ]
      const payload = {
        model,
        messages: [{ role: 'user', content }],
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/chat/completions`,
        headers: grokHeaders('application/json'),
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: grokTimeoutMs,
      }))
    }
  }

  // ===========================================================================
  // 4. Muse Image (muse2api /v1/images/tasks & OpenAI 兼容端点)
  // ===========================================================================
  else if (provider === 'muse') {
    const v1 = normalizeV1Base(baseUrl)
    const { refsLimited, musePrompt } = prepareMuseInputs(prompt, resolvedAll)
    const ratio =
      aspectRatio === 'auto'
        ? null
        : !museCfg.aspectRatio || museCfg.aspectRatio === 'auto'
          ? aspectRatio
          : museCfg.aspectRatio
    const responseFormat = museCfg.responseFormat || 'b64_json'

    if (museCfg.endpointMode === 'muse_tasks') {
      const museRes = await runMuseTaskGeneration({
        env,
        v1BaseUrl: v1,
        apiKey,
        model,
        prompt: musePrompt,
        aspectRatio,
        museCfg,
        refsLimited,
        trackedFetch,
        attemptState,
        emitPendingFailure,
        onStage: traceContext?.onStage,
      })
      res = museRes.res
      json = museRes.json
      waveSpeedOutputRef = museRes.outputRef
    } else if (museCfg.endpointMode === 'openai_edits' && refsLimited.length > 0) {
      const fd = new FormData()
      fd.append('model', model)
      fd.append('prompt', musePrompt)
      if (ratio) fd.append('aspect_ratio', ratio)
      fd.append('response_format', responseFormat)
      const imgSummaries = appendMultipartImages(fd, refsLimited, 'image[]')
      const summary: Record<string, unknown> = {
        model,
        prompt: musePrompt,
        ...(ratio ? { aspect_ratio: ratio } : {}),
        response_format: responseFormat,
        'image[]': imgSummaries,
      }
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
        auditParams: summary,
        timeoutMs: 90_000,
      }))
    } else {
      const payload: Record<string, unknown> = {
        model,
        prompt: musePrompt,
        ...(ratio ? { aspect_ratio: ratio } : {}),
        response_format: responseFormat,
      }
      if (refsLimited.length > 0) {
        payload.images = refsLimited.map((item) => item.ref)
      }
      const targetUrl =
        museCfg.endpointMode === 'openai_edits_json' && refsLimited.length > 0
          ? `${v1}/images/edits`
          : `${v1}/images/generations`
      ;({ res, json } = await trackedFetch({
        url: targetUrl,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        auditParams: payload,
        timeoutMs: 90_000,
      }))
    }
  }

  // ===========================================================================
  // 5. ByteDance Seedream (OpenAI 兼容中转兜底；主力走 0a WaveSpeed / 0b Dreamina)
  // ===========================================================================
  else {
    const v1 = normalizeV1Base(baseUrl)
    const fallbackCfg = provider === 'open' ? openCfg : seedreamCfg
    const seedreamPrompt = replaceImageTagsWithOneBased(seedreamTransparentPrompt)
    const wantTransparentSeedream = transparentBackground && provider === 'seedream'
    const ratio =
      aspectRatio === 'auto'
        ? null
        : !fallbackCfg.aspectRatio || fallbackCfg.aspectRatio === 'auto'
          ? aspectRatio
          : fallbackCfg.aspectRatio
    const responseFormat = fallbackCfg.responseFormat || 'b64_json'

    if (fallbackCfg.endpointMode === 'openai_edits' && resolvedAll.length > 0) {
      const buildFd = (withTransparentFields: boolean) => {
        const fd = new FormData()
        fd.append('model', model)
        fd.append('prompt', seedreamPrompt)
        if (ratio) fd.append('aspect_ratio', ratio)
        fd.append('response_format', responseFormat)
        if (withTransparentFields) {
          fd.append('background', 'transparent')
          fd.append('output_format', 'png')
        }
        const imgSummaries = appendMultipartImages(fd, resolvedAll, 'image[]')
        const summary: Record<string, unknown> = {
          model,
          prompt: seedreamPrompt,
          ...(ratio ? { aspect_ratio: ratio } : {}),
          response_format: responseFormat,
          ...(withTransparentFields ? { background: 'transparent', output_format: 'png' } : {}),
          'image[]': imgSummaries,
        }
        return { fd, summary }
      }
      const firstReq = buildFd(wantTransparentSeedream)
      ;({ res, json } = await trackedFetch({
        url: `${v1}/images/edits`,
        headers: { Authorization: `Bearer ${apiKey}` },
        body: firstReq.fd,
        auditParams: firstReq.summary,
        timeoutMs: 90_000,
      }))
      if (wantTransparentSeedream && res.status === 400) {
        const firstErr = summarizeUpstreamError(json, res.status)
        if (!isSafetyOrPolicyError(firstErr) && /background|output_format|unknown|invalid/i.test(JSON.stringify(json))) {
          emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
          const retryReq = buildFd(false)
          ;({ res, json } = await trackedFetch({
            url: `${v1}/images/edits`,
            headers: { Authorization: `Bearer ${apiKey}` },
            body: retryReq.fd,
            auditParams: retryReq.summary,
            timeoutMs: 90_000,
            triggerOverride: {
              triggerType: 'compat_downgrade',
              triggerReason: 'Seedream 中转不兼容 background/output_format 字段，剔除后依赖透明底指令重试',
              previousError: firstErr,
            },
          }))
        }
      }
    } else {
      const payload: Record<string, unknown> = {
        model,
        prompt: seedreamPrompt,
        ...(ratio ? { aspect_ratio: ratio } : {}),
        response_format: responseFormat,
        ...(wantTransparentSeedream ? { background: 'transparent', output_format: 'png' } : {}),
      }
      if (resolvedAll.length > 0) {
        payload.images = resolvedAll.map((item) => item.ref)
      }
      const targetUrl =
        fallbackCfg.endpointMode === 'openai_edits_json' && resolvedAll.length > 0
          ? `${v1}/images/edits`
          : `${v1}/images/generations`
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      }
      ;({ res, json } = await trackedFetch({
        url: targetUrl,
        headers,
        body: JSON.stringify(payload),
        auditParams: { ...payload },
        timeoutMs: 90_000,
      }))
      if (wantTransparentSeedream && res.status === 400) {
        const firstErr = summarizeUpstreamError(json, res.status)
        if (!isSafetyOrPolicyError(firstErr) && /background|output_format|unknown|invalid/i.test(JSON.stringify(json))) {
          emitPendingFailure(`[HTTP 400 参数兼容] ${firstErr}`, true, false)
          delete payload.background
          delete payload.output_format
          ;({ res, json } = await trackedFetch({
            url: targetUrl,
            headers,
            body: JSON.stringify(payload),
            auditParams: { ...payload },
            timeoutMs: 90_000,
            triggerOverride: {
              triggerType: 'compat_downgrade',
              triggerReason: 'Seedream 中转不兼容 background/output_format 字段，剔除后依赖透明底指令重试',
              previousError: firstErr,
            },
          }))
        }
      }
    }
  }

  if (!res.ok) {
    const errMsg = summarizeUpstreamError(json, res.status)
    const errCode = String(json?.error?.code || json?.code || '')
    const fullMsg = `[${PROVIDER_META[provider].shortName}] ${errMsg}`
    const safety = errCode === '1200' || isSafetyOrPolicyError(errMsg) || isSafetyOrPolicyError(errCode)
    const retryable = isRetryableStatus(res.status) && !safety
    emitPendingFailure(fullMsg, retryable, safety)
    throw new UpstreamError(fullMsg, retryable, res.status, safety)
  }

  let outputRef = waveSpeedOutputRef || extractUniversalImage(json)
  if (outputRef && outputRef.startsWith('/')) {
    try {
      outputRef = new URL(outputRef, baseUrl).toString()
    } catch {
      // keep raw value for validation below
    }
  }
  if (!outputRef) {
    const geminiBlockReason = json?.promptFeedback?.blockReason
    const geminiFinishReason = json?.candidates?.[0]?.finishReason
    const openaiFinishReason = json?.choices?.[0]?.finish_reason
    const geminiParts: any[] = Array.isArray(json?.candidates?.[0]?.content?.parts)
      ? json.candidates[0].content.parts
      : []
    const geminiReplyText =
      geminiParts.find((p) => !p?.thought && typeof p?.text === 'string' && p.text.trim())?.text ||
      geminiParts.find((p) => typeof p?.text === 'string' && p.text.trim())?.text
    const fallbackText =
      (geminiBlockReason ? String(geminiBlockReason) : undefined) ||
      (openaiFinishReason === 'content_filter' ? String(openaiFinishReason) : undefined) ||
      json?.choices?.[0]?.message?.content ||
      (geminiFinishReason && geminiFinishReason !== 'STOP' ? geminiFinishReason : geminiReplyText) ||
      geminiFinishReason ||
      JSON.stringify(json).slice(0, 260)
    const safety =
      isSafetyOrPolicyError(String(fallbackText)) ||
      Boolean(geminiBlockReason && isSafetyOrPolicyError(String(geminiBlockReason))) ||
      Boolean(openaiFinishReason && isSafetyOrPolicyError(String(openaiFinishReason)))
    const msg = `接口已响应但未解析到图片输出：${fallbackText}`
    emitPendingFailure(msg, !safety, safety)
    throw new UpstreamError(msg, !safety, undefined, safety)
  }

  if (outputRef.startsWith('data:image/')) {
    const commaIdx = outputRef.indexOf(',')
    if (commaIdx < 0) {
      emitPendingFailure('模型返回的 Data URL 无效', true, false)
      throw new UpstreamError('模型返回的 Data URL 无效', true)
    }
    const bytes = base64ToBytes(outputRef.slice(commaIdx + 1))
    const detected = detectImageFormat(bytes)
    if (!detected) {
      emitPendingFailure('模型返回的图片二进制格式无效', true, false)
      throw new UpstreamError('模型返回的图片二进制格式无效', true)
    }
    if (traceContext && attemptState.current) {
      const attempt = attemptState.current
      const finishedAt = Date.now()
      attempt.finishedAt = finishedAt
      attempt.durationMs = Math.max(0, finishedAt - attempt.startedAt)
      attempt.outcome = 'succeeded'
      attempt.error = null
      if (attempt.response) {
        attempt.response.outputSummary = {
          kind: 'b64_data',
          mime: detected.mime,
          bytes: bytes.byteLength,
        }
      }
      traceContext.onAttempt(attempt)
      attemptState.current = null
    }
    return { bytes, mime: detected.mime, ext: detected.ext }
  }

  const outUrl = validateExternalImageUrl(outputRef)
  if (!outUrl) {
    if (attemptState.current?.response) {
      attemptState.current.response.outputSummary = {
        kind: 'external_url',
        externalUrl: outputRef.slice(0, 500),
        mime: 'unknown',
        bytes: 0,
      }
    }
    emitPendingFailure('模型返回的图片链接不合法', false, false)
    throw new UpstreamError('模型返回的图片链接不合法', false)
  }

  try {
    await traceContext?.onStage?.('downloading_output', '正在保存成图…')
    const outRes = await safeExternalFetch(
      outUrl.toString(),
      { method: 'GET', signal: AbortSignal.timeout(45_000) },
      env,
      45_000
    )
    const loadedOut = await readResponseImage(outRes, MAX_OUTPUT_IMAGE_BYTES)
    if (traceContext && attemptState.current) {
      const attempt = attemptState.current
      const finishedAt = Date.now()
      attempt.finishedAt = finishedAt
      attempt.durationMs = Math.max(0, finishedAt - attempt.startedAt)
      attempt.outcome = 'succeeded'
      attempt.error = null
      if (attempt.response) {
        attempt.response.outputSummary = {
          kind: 'external_url',
          externalUrl: outUrl.toString(),
          mime: loadedOut.mime,
          bytes: loadedOut.bytes.byteLength,
        }
      }
      traceContext.onAttempt(attempt)
      attemptState.current = null
    }
    return { bytes: loadedOut.bytes, mime: loadedOut.mime, ext: loadedOut.ext }
  } catch (err) {
    if (attemptState.current?.response) {
      attemptState.current.response.outputSummary = {
        kind: 'external_url',
        externalUrl: outUrl.toString(),
        mime: 'unknown',
        bytes: 0,
      }
    }
    const msg = err instanceof Error ? err.message : '拉取模型返回图片失败'
    const retryable = err instanceof UpstreamError ? err.retryable : true
    const safety = err instanceof UpstreamError ? err.safetyBlocked : false
    emitPendingFailure(msg, retryable, safety)
    throw err
  }
}

// ===========================================================================
// 姿势图 / 服装图单次即时视觉转译与入库缓存辅助
// ===========================================================================

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

const REFERENCE_DEFAULT_LABELS: Record<ReferenceDescriptionKind, string> = {
  pose: '姿势参考',
  costume: '服装参考',
  portrait: '人像参考',
  extra: '附加参考',
}

function getDescribePromptForKind(
  visionConfig: VisionFallbackConfig,
  kind: ReferenceDescriptionKind
): string {
  if (kind === 'pose') return visionConfig.poseDescribePrompt
  if (kind === 'costume') return visionConfig.costumeDescribePrompt
  if (kind === 'portrait') return visionConfig.portraitDescribePrompt
  return visionConfig.extraDescribePrompt
}

/** 按预览路径反解出可供 loadImageAsset 读取的 ResolvedSource（供后台“重新识图生成”使用） */
export function buildSourceFromPreviewPath(
  kind: ReferenceDescriptionKind,
  previewPath: string,
  label = ''
): ResolvedSource | null {
  const trimmed = previewPath.trim()
  if (!trimmed) return null
  const defaultLabel = REFERENCE_DEFAULT_LABELS[kind]
  if (/^https?:\/\//i.test(trimmed)) {
    const safe = validateExternalImageUrl(trimmed)
    if (!safe) return null
    return {
      kind: 'https',
      url: safe.toString(),
      slot: kind,
      label: label || defaultLabel,
      rawPath: trimmed,
    }
  }
  if (trimmed.startsWith('uploads/') || trimmed.startsWith('generations/')) {
    return {
      kind: 'r2',
      r2Key: trimmed,
      slot: kind,
      label: label || defaultLabel,
      rawPath: trimmed,
    }
  }
  const galleryPath = sanitizeGalleryAssetPath(trimmed)
  if (!galleryPath) return null
  return {
    kind: 'gallery',
    path: galleryPath,
    slot: kind,
    label: label || defaultLabel,
    rawPath: trimmed,
  }
}

/** 从 Gemini / OpenAI 对话接口返回体中提取纯文本描述（跳过思考片段） */
function extractVisionTextFromResponse(
  json: any,
  endpointMode: 'gemini_native' | 'openai_chat'
): string | null {
  if (endpointMode === 'gemini_native') {
    const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
      ? json.candidates[0].content.parts
      : []
    const texts: string[] = []
    for (const p of parts) {
      if (p && p.thought !== true && typeof p.text === 'string' && p.text.trim()) {
        texts.push(p.text.trim())
      }
    }
    const merged = texts.join('\n').trim()
    return merged || null
  }

  const content = json?.choices?.[0]?.message?.content
  if (typeof content === 'string' && content.trim()) {
    return content.trim()
  }
  if (Array.isArray(content)) {
    const texts: string[] = []
    for (const part of content) {
      if (
        part &&
        part.thought !== true &&
        part.type !== 'thinking' &&
        part.type !== 'reasoning' &&
        typeof part.text === 'string' &&
        part.text.trim()
      ) {
        texts.push(part.text.trim())
      }
    }
    const merged = texts.join('\n').trim()
    return merged || null
  }
  return null
}

/**
 * 调用配置好的视觉识别模型（默认 gemini-4-hydrogen 复用现有供应商凭证）将参考图转为描述文本；
 * 支持多候选供应商顺序故障转移。
 */
export async function describeLoadedImageViaVision(args: {
  env: Env
  targets: VisionFallbackTarget[]
  loaded: LoadedImage
  describePrompt: string
  maxChars?: number
}): Promise<{
  description: string
  visionModel: string
  visionSupplierId: string
  visionSupplierName: string
}> {
  const { env, targets, loaded, describePrompt, maxChars = 1200 } = args
  if (targets.length === 0) {
    throw new Error('未找到可用的视觉转译供应商（请先启用 Gemini 或配置“图转文视觉模型”）')
  }

  let lastErr: unknown = null
  const geoBlockedSuppliers = new Set<string>()
  const hasNonCoolingTarget = targets.some(
    (t) => !isSupplierRecentlyGeoBlocked(t.supplierId) && !isVisionTargetCooling(t)
  )
  for (const target of targets) {
    if (geoBlockedSuppliers.has(target.supplierId)) continue
    if (
      hasNonCoolingTarget &&
      (isSupplierRecentlyGeoBlocked(target.supplierId) || isVisionTargetCooling(target))
    ) {
      continue
    }
    try {
      // 不显式传递 temperature，兼容仅支持默认温度的 GPT/推理模型与 Gemini 思考模型
      if (target.endpointMode === 'gemini_native') {
        const { url, headers } = buildGeminiNativeAuthRequest(
          target.baseUrl,
          target.model,
          target.apiKey,
          target.authMode
        )
        const parts = [
          {
            inlineData: {
              mimeType: loaded.mime || 'image/png',
              data: loaded.base64,
            },
          },
          { text: describePrompt },
        ]
        const { res, json } = await fetchUpstream(
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
            }),
          },
          env,
          45_000
        )

        if (!res.ok) {
          markVisionTargetHttpError(target, res.status)
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        const text = extractVisionTextFromResponse(json, 'gemini_native')
        if (!text) {
          throw new Error('视觉模型未返回有效的文字描述内容')
        }
        return {
          description: text.slice(0, maxChars),
          visionModel: target.model,
          visionSupplierId: target.supplierId,
          visionSupplierName: target.supplierName,
        }
      }

      const isCodexOAuth =
        target.supplierAuthMode === 'oauth_openai_codex' ||
        /chatgpt\.com\/backend-api\/codex/i.test(target.baseUrl)
      if (isCodexOAuth) {
        const codexUrl = buildCodexResponsesUrl(target.baseUrl)
        const codexHeaders = buildCodexRequestHeaders(target.apiKey, target.oauthAccountId, {
          contentType: 'application/json',
        })
        const { res, json } = await fetchUpstream(
          codexUrl,
          {
            method: 'POST',
            headers: codexHeaders,
            body: JSON.stringify({
              model: target.model,
              instructions:
                'You are a visual reference analyst. Describe the provided image accurately and concisely.',
              input: [
                {
                  role: 'user',
                  content: [
                    { type: 'input_text', text: describePrompt },
                    { type: 'input_image', image_url: loaded.dataUrl },
                  ],
                },
              ],
              store: false,
              stream: true,
            }),
          },
          env,
          45_000,
          { parseSse: true }
        )
        if (!res.ok) {
          markVisionTargetHttpError(target, res.status)
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        if (json?.error) {
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        const text = extractTextFromResponsesOutput(json)
        if (!text) {
          throw new Error(extractResponsesEmptyReason(json, 'Codex 视觉模型未返回有效的文字描述内容'))
        }
        return {
          description: text.slice(0, maxChars),
          visionModel: target.model,
          visionSupplierId: target.supplierId,
          visionSupplierName: target.supplierName,
        }
      }

      const isXaiOAuth =
        target.supplierAuthMode === 'oauth_xai' ||
        /cli-chat-proxy\.grok\.com/i.test(target.baseUrl)
      const v1 = normalizeV1Base(target.baseUrl)
      const chatHeaders = isXaiOAuth
        ? buildXaiOAuthRequestHeaders(target.apiKey, { contentType: 'application/json' })
        : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${target.apiKey}`,
          }
      const { res, json } = await fetchUpstream(
        `${v1}/chat/completions`,
        {
          method: 'POST',
          headers: chatHeaders,
          body: JSON.stringify({
            model: target.model,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: describePrompt },
                  { type: 'image_url', image_url: { url: loaded.dataUrl } },
                ],
              },
            ],
          }),
        },
        env,
        45_000
      )
      if (!res.ok) {
        markVisionTargetHttpError(target, res.status)
        throw new Error(summarizeUpstreamError(json, res.status))
      }
      const text = extractVisionTextFromResponse(json, 'openai_chat')
      if (!text) {
        throw new Error('视觉模型未返回有效的文字描述内容')
      }
      return {
        description: text.slice(0, maxChars),
        visionModel: target.model,
        visionSupplierId: target.supplierId,
        visionSupplierName: target.supplierName,
      }
    } catch (err) {
      lastErr = err
      const errMsg = err instanceof Error ? err.message : String(err || '')
      if (isGeoBlockedMessage(errMsg)) {
        geoBlockedSuppliers.add(target.supplierId)
        markSupplierRecentlyGeoBlocked(target.supplierId)
      }
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('图转文视觉转译失败')
}

/**
 * 复用「图转文视觉模型（visionFallback）」的多模态通道，执行带 0~N 张编号图片的结构化文本/JSON 推理。
 * 支持 gemini_native、oauth_openai_codex、openai_chat 与 oauth_xai。
 */
const GEO_BLOCKED_SUPPLIER_TTL_MS = 10 * 60 * 1000
const geoBlockedSupplierUntil = new Map<string, number>()

function isSupplierRecentlyGeoBlocked(supplierId: string): boolean {
  const until = geoBlockedSupplierUntil.get(supplierId)
  if (!until) return false
  if (Date.now() >= until) {
    geoBlockedSupplierUntil.delete(supplierId)
    return false
  }
  return true
}

function markSupplierRecentlyGeoBlocked(supplierId: string): void {
  geoBlockedSupplierUntil.set(supplierId, Date.now() + GEO_BLOCKED_SUPPLIER_TTL_MS)
}

const VISION_TARGET_429_COOLDOWN_MS = 60 * 1000
const VISION_TARGET_HARD_ERR_COOLDOWN_MS = 15 * 60 * 1000
const visionTargetCooldownUntil = new Map<string, number>()

function visionTargetKey(target: VisionFallbackTarget): string {
  return `${target.supplierId}:${target.model}`
}

function isVisionTargetCooling(target: VisionFallbackTarget): boolean {
  const until = visionTargetCooldownUntil.get(visionTargetKey(target))
  if (!until) return false
  if (Date.now() >= until) {
    visionTargetCooldownUntil.delete(visionTargetKey(target))
    return false
  }
  return true
}

function markVisionTargetHttpError(target: VisionFallbackTarget, status: number): void {
  if (status === 429) {
    visionTargetCooldownUntil.set(visionTargetKey(target), Date.now() + VISION_TARGET_429_COOLDOWN_MS)
  } else if (status === 404 || status === 401 || status === 403) {
    visionTargetCooldownUntil.set(
      visionTargetKey(target),
      Date.now() + VISION_TARGET_HARD_ERR_COOLDOWN_MS
    )
  }
}

const GEMINI_VISION_SAFETY_SETTINGS = [
  { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
  { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
]

function hasParseableJsonObject(raw: string): boolean {
  const trimmed = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced
    ? fenced[1].trim()
    : trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace <= firstBrace) return false
  const slice = candidate.slice(firstBrace, lastBrace + 1)
  try {
    const parsed = JSON.parse(slice)
    return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed))
  } catch {
    try {
      const cleaned = slice.replace(/,\s*([}\]])/g, '$1')
      const parsed = JSON.parse(cleaned)
      return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed))
    } catch {
      return false
    }
  }
}

export async function runMultiImageVisionPrompt(args: {
  env: Env
  targets: VisionFallbackTarget[]
  systemInstruction: string
  userPrompt: string
  images: Array<{ mime: string; base64: string; label?: string }>
  timeoutMs?: number
  responseJson?: boolean
  /** OpenAI / Codex 图像输入清晰度（批量审计传 'low' 可大幅降低 TPM 消耗） */
  imageDetail?: 'low' | 'high' | 'auto'
  /** 遇到上游内容安全策略拦截时立即抛出，不再向末尾兜底通道盲目回退（便于扫描器二分隔离判 NSFW） */
  stopOnSafetyBlock?: boolean
}): Promise<{ text: string; visionModel: string; visionSupplierName: string }> {
  const { env, targets, systemInstruction, userPrompt, images } = args
  const timeoutMs = args.timeoutMs ?? 55_000
  if (targets.length === 0) {
    throw new Error('未找到可用的多模态解析模型（请先在管理后台「图转文视觉模型」中配置可用模型）')
  }

  let firstErr: unknown = null
  let safetyErr: unknown = null
  let lastErr: unknown = null
  const geoBlockedSuppliers = new Set<string>()
  const hasNonCoolingTarget = targets.some(
    (t) => !isSupplierRecentlyGeoBlocked(t.supplierId) && !isVisionTargetCooling(t)
  )
  for (const target of targets) {
    if (geoBlockedSuppliers.has(target.supplierId)) continue
    if (
      hasNonCoolingTarget &&
      (isSupplierRecentlyGeoBlocked(target.supplierId) || isVisionTargetCooling(target))
    ) {
      continue
    }
    try {
      if (target.endpointMode === 'gemini_native') {
        const { url, headers } = buildGeminiNativeAuthRequest(
          target.baseUrl,
          target.model,
          target.apiKey,
          target.authMode
        )
        const parts: Array<Record<string, unknown>> = []
        for (const img of images) {
          if (img.label) parts.push({ text: img.label })
          parts.push({
            inlineData: {
              mimeType: img.mime || 'image/jpeg',
              data: img.base64,
            },
          })
        }
        parts.push({ text: userPrompt })

        const generationConfig: Record<string, unknown> = {
          maxOutputTokens: 8192,
        }
        if (args.responseJson) {
          generationConfig.responseMimeType = 'application/json'
        }

        const { res, json } = await fetchUpstream(
          url,
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: 'user', parts }],
              safetySettings: GEMINI_VISION_SAFETY_SETTINGS,
              generationConfig,
            }),
          },
          env,
          timeoutMs
        )
        if (!res.ok) {
          markVisionTargetHttpError(target, res.status)
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        const text = extractVisionTextFromResponse(json, 'gemini_native')
        if (!text) {
          throw new Error(`多模态解析模型（${target.model}）未返回有效内容`)
        }
        if (args.responseJson && !hasParseableJsonObject(text)) {
          const snippet = text.replace(/\s+/g, ' ').slice(0, 120)
          throw new Error(`多模态解析模型（${target.model}）未返回合法 JSON：${snippet}`)
        }
        return {
          text,
          visionModel: target.model,
          visionSupplierName: target.supplierName,
        }
      }

      const isCodexOAuth =
        target.supplierAuthMode === 'oauth_openai_codex' ||
        /chatgpt\.com\/backend-api\/codex/i.test(target.baseUrl)
      if (isCodexOAuth) {
        const codexUrl = buildCodexResponsesUrl(target.baseUrl)
        const codexHeaders = buildCodexRequestHeaders(target.apiKey, target.oauthAccountId, {
          contentType: 'application/json',
        })
        const content: Array<Record<string, unknown>> = []
        for (const img of images) {
          if (img.label) content.push({ type: 'input_text', text: img.label })
          content.push({
            type: 'input_image',
            image_url: `data:${img.mime || 'image/jpeg'};base64,${img.base64}`,
            ...(args.imageDetail ? { detail: args.imageDetail } : {}),
          })
        }
        content.push({ type: 'input_text', text: userPrompt })

        const { res, json } = await fetchUpstream(
          codexUrl,
          {
            method: 'POST',
            headers: codexHeaders,
            body: JSON.stringify({
              model: target.model,
              instructions: systemInstruction,
              input: [{ role: 'user', content }],
              store: false,
              stream: true,
            }),
          },
          env,
          timeoutMs,
          { parseSse: true }
        )
        if (!res.ok) {
          markVisionTargetHttpError(target, res.status)
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        if (json?.error) {
          throw new Error(summarizeUpstreamError(json, res.status))
        }
        const text = extractTextFromResponsesOutput(json)
        if (!text) {
          throw new Error(
            extractResponsesEmptyReason(json, `Codex 多模态解析模型（${target.model}）未返回有效内容`)
          )
        }
        if (args.responseJson && !hasParseableJsonObject(text)) {
          const snippet = text.replace(/\s+/g, ' ').slice(0, 120)
          throw new Error(`多模态解析模型（${target.model}）未返回合法 JSON：${snippet}`)
        }
        return {
          text,
          visionModel: target.model,
          visionSupplierName: target.supplierName,
        }
      }

      const isXaiOAuth =
        target.supplierAuthMode === 'oauth_xai' ||
        /cli-chat-proxy\.grok\.com/i.test(target.baseUrl)
      const v1 = normalizeV1Base(target.baseUrl)
      const chatHeaders = isXaiOAuth
        ? buildXaiOAuthRequestHeaders(target.apiKey, { contentType: 'application/json' })
        : {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${target.apiKey}`,
          }
      const userContent: Array<Record<string, unknown>> = []
      for (const img of images) {
        if (img.label) userContent.push({ type: 'text', text: img.label })
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${img.mime || 'image/jpeg'};base64,${img.base64}`,
            ...(args.imageDetail ? { detail: args.imageDetail } : {}),
          },
        })
      }
      userContent.push({ type: 'text', text: userPrompt })

      const useJsonResponseFormat = Boolean(args.responseJson && !isXaiOAuth)
      const initialTokenLimitMode: 'max_completion_tokens' | 'max_tokens' | 'none' =
        /^(?:gpt-[56]|o[1-9])(?:$|-|\.)/i.test(target.model.trim())
          ? 'max_completion_tokens'
          : 'max_tokens'
      const sendChatCompletion = (
        withJsonFormat: boolean,
        tokenLimitMode: 'max_completion_tokens' | 'max_tokens' | 'none'
      ) =>
        fetchUpstream(
          `${v1}/chat/completions`,
          {
            method: 'POST',
            headers: chatHeaders,
            body: JSON.stringify({
              model: target.model,
              ...(tokenLimitMode === 'max_completion_tokens'
                ? { max_completion_tokens: 8192 }
                : tokenLimitMode === 'max_tokens'
                  ? { max_tokens: 8192 }
                  : {}),
              ...(withJsonFormat ? { response_format: { type: 'json_object' } } : {}),
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: userContent },
              ],
            }),
          },
          env,
          timeoutMs
        )
      let currentJsonFormat = useJsonResponseFormat
      let currentTokenLimitMode: 'max_completion_tokens' | 'max_tokens' | 'none' =
        initialTokenLimitMode
      let { res, json } = await sendChatCompletion(currentJsonFormat, currentTokenLimitMode)
      if (!res.ok && res.status === 400) {
        const errPreview = summarizeUpstreamError(json, res.status)
        let shouldRetry = false
        if (currentJsonFormat && /response_format|json_object/i.test(errPreview)) {
          currentJsonFormat = false
          shouldRetry = true
        }
        if (/max_tokens/i.test(errPreview) && currentTokenLimitMode === 'max_tokens') {
          currentTokenLimitMode = 'max_completion_tokens'
          shouldRetry = true
        } else if (
          /max_completion_tokens/i.test(errPreview) &&
          currentTokenLimitMode === 'max_completion_tokens'
        ) {
          currentTokenLimitMode = 'none'
          shouldRetry = true
        }
        if (shouldRetry) {
          ;({ res, json } = await sendChatCompletion(currentJsonFormat, currentTokenLimitMode))
        }
      }
      if (!res.ok) {
        markVisionTargetHttpError(target, res.status)
        throw new Error(summarizeUpstreamError(json, res.status))
      }
      const text = extractVisionTextFromResponse(json, 'openai_chat')
      if (!text) {
        throw new Error(`多模态解析模型（${target.model}）未返回有效内容`)
      }
      if (args.responseJson && !hasParseableJsonObject(text)) {
        const snippet = text.replace(/\s+/g, ' ').slice(0, 120)
        throw new Error(`多模态解析模型（${target.model}）未返回合法 JSON：${snippet}`)
      }
      return {
        text,
        visionModel: target.model,
        visionSupplierName: target.supplierName,
      }
    } catch (err) {
      if (!firstErr) firstErr = err
      lastErr = err
      const errMsg = err instanceof Error ? err.message : String(err || '')
      if (isSafetyOrPolicyError(errMsg)) {
        if (!safetyErr) safetyErr = err
        if (args.stopOnSafetyBlock) {
          throw err
        }
      }
      if (isGeoBlockedMessage(errMsg)) {
        geoBlockedSuppliers.add(target.supplierId)
        markSupplierRecentlyGeoBlocked(target.supplierId)
      }
    }
  }

  const finalErr = safetyErr ?? firstErr ?? lastErr
  throw finalErr instanceof Error ? finalErr : new Error('多模态解析请求失败')
}

async function resolveSourceRefKeyAndPreview(
  env: Env,
  source: ResolvedSource
): Promise<{
  refKey: string
  previewPath: string
  preloaded: LoadedImage | null
}> {
  if (source.kind === 'gallery') {
    return {
      refKey: `gallery:${source.path}`,
      previewPath: source.path,
      preloaded: null,
    }
  }
  if (source.kind === 'https') {
    return {
      refKey: `https:${source.url}`,
      previewPath: source.url,
      preloaded: null,
    }
  }
  const preloaded = await loadImageAsset(source, env)
  const hex = await computeSha256Hex(preloaded.bytes)
  return {
    refKey: `sha256:${hex}`,
    previewPath: source.r2Key,
    preloaded,
  }
}

/**
 * 供后台手动预录入或覆盖一条参考图描述：统一按 gallery / https / sha256 计算去重键。
 */
export async function saveManualReferenceDescriptionFromSource(args: {
  env: Env
  kind: ReferenceDescriptionKind
  source: ResolvedSource
  description: string
}): Promise<ReferenceDescriptionDTO> {
  const { refKey, previewPath } = await resolveSourceRefKeyAndPreview(args.env, args.source)
  const cleanDescription = args.description.trim().slice(0, 2000)
  const existing = await upsertAutoReferenceDescription(args.env.DB, {
    kind: args.kind,
    refKey,
    sourceLabel: args.source.label,
    previewPath,
    description: cleanDescription,
    visionModel: 'manual',
    visionSupplierId: '',
  })
  const updated = await updateReferenceDescriptionManual(args.env.DB, existing.id, {
    description: cleanDescription,
    sourceLabel: args.source.label,
  })
  return updated || existing
}

/**
 * 保证同一张姿势图 / 服装图 / 人像图 / 附加图仅转译一次并入库：
 * 先查 D1 reference_descriptions 缓存，命中直接返回库内文本；未命中再读取图片调用视觉模型转译并幂等落库。
 */
export async function resolveOrTranscribeReferenceDescription(args: {
  env: Env
  kind: ReferenceDescriptionKind
  source: ResolvedSource
  visionConfig: VisionFallbackConfig
  targets: VisionFallbackTarget[]
}): Promise<{
  description: string
  cacheHit: boolean
  visionModel: string
  visionSupplierName?: string
  item: ReferenceDescriptionDTO
}> {
  const { env, kind, source, visionConfig, targets } = args
  const { refKey, previewPath, preloaded } = await resolveSourceRefKeyAndPreview(env, source)

  const existing = await findReferenceDescriptionByKey(env.DB, kind, refKey)
  if (existing && existing.description.trim()) {
    return {
      description: existing.description.trim(),
      cacheHit: true,
      visionModel: existing.visionModel || visionConfig.model,
      item: existing,
    }
  }

  const loaded = preloaded ?? (await loadImageAsset(source, env))
  const describePrompt = getDescribePromptForKind(visionConfig, kind)
  const transcribed = await describeLoadedImageViaVision({
    env,
    targets,
    loaded,
    describePrompt,
  })

  const saved = await upsertAutoReferenceDescription(env.DB, {
    kind,
    refKey,
    sourceLabel: source.label,
    previewPath,
    description: transcribed.description,
    visionModel: transcribed.visionModel,
    visionSupplierId: transcribed.visionSupplierId,
  })

  return {
    description: saved.description,
    cacheHit: false,
    visionModel: saved.visionModel || transcribed.visionModel,
    visionSupplierName: transcribed.visionSupplierName,
    item: saved,
  }
}

/** 供后台管理端对已入库记录重新识别并覆盖描述文本 */
export async function regenerateReferenceDescriptionFromPreview(args: {
  env: Env
  kind: ReferenceDescriptionKind
  previewPath: string
  label: string
  visionConfig: VisionFallbackConfig
  targets: VisionFallbackTarget[]
}): Promise<{
  description: string
  visionModel: string
  visionSupplierId: string
}> {
  const source = buildSourceFromPreviewPath(args.kind, args.previewPath, args.label)
  if (!source) {
    throw new Error('该条目缺少有效图片路径，无法重新识别')
  }
  const loaded = await loadImageAsset(source, args.env)
  const describePrompt = getDescribePromptForKind(args.visionConfig, args.kind)
  const result = await describeLoadedImageViaVision({
    env: args.env,
    targets: args.targets,
    loaded,
    describePrompt,
  })
  return {
    description: result.description,
    visionModel: result.visionModel,
    visionSupplierId: result.visionSupplierId,
  }
}

export interface DecomposedLayerOutput {
  index: number
  label: string
  bytes: Uint8Array
  mime: string
  ext: string
}

/**
 * 调用 Nano Banana 3 原生图层分解：把单张平图拆分为 2～6 层像素对齐的独立 PNG
 * （Layer 0 为自动补全遮挡的纯净背景层，Layer 1..N 为透明前景主体与元素层）。
 */
export async function runGeminiLayerDecomposition(args: {
  env: Env
  channel: RunnableChannel
  source: ResolvedSource
  imageSize?: '1K' | '2K'
  layerSpec?: string
}): Promise<{ layers: DecomposedLayerOutput[] }> {
  const { env, channel, source, imageSize = '2K', layerSpec } = args
  const baseUrl = (channel.baseUrl.trim() || PROVIDER_META.gemini.defaultBaseUrl).replace(/\/+$/, '')
  let rawParams: Record<string, unknown> = {}
  try {
    rawParams = JSON.parse(channel.paramsJson || '{}') as Record<string, unknown>
  } catch {
    rawParams = {}
  }
  const authMode = (rawParams.authMode as 'auto' | 'bearer' | 'goog_key' | 'both' | undefined) || 'auto'
  const loaded = await loadImageAsset(source, env)
  const { url, headers } = buildGeminiNativeAuthRequest(baseUrl, channel.model, channel.apiKey, authMode)
  const betaUrl = toGeminiBetaEndpoint(url)

  const cleanLayerSpec = typeof layerSpec === 'string' ? layerSpec.trim().slice(0, 300) : ''
  const decomposePrompt = cleanLayerSpec
    ? `Decompose Reference Image 1 into separate, full-canvas pixel-aligned reusable PNG layers following this exact requested breakdown: "${cleanLayerSpec}". ` +
      'Output Layer 0 first as the clean background layer with separated foreground objects removed and occluded areas naturally reconstructed. ' +
      'Then output each requested foreground subject (keep any person fully clothed as in the original photo), furniture, bag, footwear, prop, light fixture, or text/overlay element on its own separate RGBA transparent PNG layer (alpha = 0 background). ' +
      'STRICT ALIGNMENT: Keep exact original position, scale, and perspective for every layer (never recenter or rescale any object), and reconstruct any occluded parts cleanly. Keep colors, lighting, and framing unchanged.'
    : 'Decompose Reference Image 1 into separate, full-canvas pixel-aligned reusable PNG layers (3 to 9 layers depending on scene complexity). ' +
      'Output Layer 0 first as the clean background layer with foreground subjects removed and occluded areas naturally reconstructed. ' +
      'Then output each main foreground subject (keep any person fully clothed as in the original photo), furniture, prop, light fixture, or overlay element on its own separate RGBA transparent PNG layer (alpha = 0 background). ' +
      'STRICT ALIGNMENT: Keep exact original position, scale, and perspective for every layer (never recenter or rescale any object), and reconstruct any occluded parts cleanly. Keep colors, lighting, and framing unchanged.'

  const buildDecomposeBody = (withHighThinking: boolean) =>
    JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Reference Image 1 (Source image to decompose into layers):' },
            {
              inlineData: {
                mimeType: loaded.mime || 'image/png',
                data: loaded.base64,
              },
            },
            { text: decomposePrompt },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(withHighThinking ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {}),
        imageConfig: { imageSize },
      },
    })

  const doCall = async (targetUrl: string, withHighThinking: boolean) => {
    const decomposeTimeoutMs = 150_000
    const res = await devProxyAwareFetch(
      targetUrl,
      {
        method: 'POST',
        headers,
        body: buildDecomposeBody(withHighThinking),
        signal: AbortSignal.timeout(decomposeTimeoutMs),
      },
      env,
      decomposeTimeoutMs
    )
    const text = await readResponseTextWithLimit(res, Math.max(MAX_UPSTREAM_JSON_BYTES, 48 * 1024 * 1024))
    let json: any = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { raw: text }
    }
    return { res, json }
  }

  let { res, json } = await doCall(betaUrl, true)
  if (res.status === 400 || res.status === 404) {
    ;({ res, json } = await doCall(url, false))
  }
  if (!res.ok) {
    throw new UpstreamError(summarizeUpstreamError(json, res.status), res.status >= 500 || res.status === 429, res.status)
  }

  const parts = Array.isArray(json?.candidates?.[0]?.content?.parts)
    ? json.candidates[0].content.parts
    : []
  const layers: DecomposedLayerOutput[] = []
  for (const part of parts) {
    if (!part || part.thought === true) continue
    const b64: string | undefined = part?.inlineData?.data || part?.inline_data?.data
    const mimeRaw: string = part?.inlineData?.mimeType || part?.inline_data?.mime_type || 'image/png'
    if (!b64 || /^image\/svg\+xml/i.test(mimeRaw)) continue
    const bytes = base64ToBytes(b64)
    const fmt = detectImageFormat(bytes)
    const idx = layers.length
    const label = idx === 0 ? '背景层（空镜补全）' : idx === 1 ? '主体层' : `元素层 ${idx}`
    layers.push({
      index: idx,
      label,
      bytes,
      mime: fmt?.mime || mimeRaw || 'image/png',
      ext: fmt?.ext || 'png',
    })
    if (layers.length >= 9) break
  }

  if (layers.length === 0) {
    const blockReason = String(json?.promptFeedback?.blockReason || '').trim()
    const finishReason = String(json?.candidates?.[0]?.finishReason || '').trim()
    const replyText =
      parts.find((p: any) => !p?.thought && typeof p?.text === 'string' && p.text.trim())?.text?.trim() ||
      ''
    const isSafetyBlocked =
      /SAFETY|PROHIBITED|SEXUAL|BLOCK/i.test(blockReason) ||
      /SAFETY|PROHIBITED|SEXUAL|RECITATION/i.test(finishReason) ||
      (replyText ? isSafetyOrPolicyError(replyText) : false)
    if (isSafetyBlocked) {
      throw new UpstreamError(
        '拆分请求触发模型安全限制（如将人物与身上衣物分别拆离易被拦截）；建议调整拆分清单（拆服装请改用「四维拆图 → 服装」）',
        false,
        undefined,
        true
      )
    }
    if (replyText) {
      throw new UpstreamError(`模型未返回图层：${replyText.slice(0, 140)}`, false)
    }
    if (finishReason && finishReason !== 'STOP') {
      throw new UpstreamError(`模型未返回图层（${finishReason}），请精简拆分清单或留空自动识别后重试`, false)
    }
    throw new UpstreamError('模型未返回可用图层，请减少拆分项或留空自动识别后重试', false)
  }
  return { layers }
}

function buildLayeredSvgDirective(
  prompt: string,
  effectiveRatio: GenerationAspectRatio,
  hasSource: boolean
): string {
  const cleanBrief = prompt.trim()
  const ratioSentence =
    effectiveRatio === 'auto'
      ? hasSource
        ? 'Preserve the exact original aspect ratio and framing of Reference Image 1.'
        : ''
      : `Target aspect ratio: ${effectiveRatio}.`
  if (hasSource && !cleanBrief) {
    return (
      'Analyze Reference Image 1 and convert it into a clean, self-contained layered SVG graphic (image/svg+xml). ' +
      'Extract and separate ALL visible text, headlines, subtitles, numbers, dates, badges, and captions from Reference Image 1 into genuine live editable SVG <text> nodes (preserving exact original wording, positions, visual hierarchy, sizes, and colors so users can edit any text directly in a browser). ' +
      'Keep the underlying artwork/photography in a completely clean, text-free background <image>/graphic layer with all original text seamlessly inpainted out. ' +
      ratioSentence
    )
  }
  return (
    'Generate a clean, self-contained layered SVG graphic (image/svg+xml) with live editable <text> elements for all headlines, subtitles, tags, and labels so users can edit copy, color, and font directly in a browser without regenerating. ' +
    'Keep artwork/illustrations in clean background/graphic layers and keep every text element as genuine SVG <text> nodes (never bake text into paths or raster pixels). ' +
    'If you output a raster background image alongside text, keep the raster background completely free of baked-in text so the SVG <text> overlay remains clean and editable. ' +
    `${ratioSentence ? `${ratioSentence} ` : ''}User brief: ${cleanBrief}`
  )
}

/**
 * 调用 Nano Banana 3 生成分层 SVG（含活体可编辑 <text> 与内嵌光栅底图），并在服务端边界强制消毒。
 */
export async function runGeminiLayeredSvg(args: {
  env: Env
  channel: RunnableChannel
  prompt: string
  aspectRatio?: GenerationAspectRatio
  source?: ResolvedSource | null
}): Promise<{
  svgText: string
  preview?: { bytes: Uint8Array; mime: string; ext: string }
}> {
  const { env, channel, prompt, source } = args
  const effectiveRatio: GenerationAspectRatio =
    args.aspectRatio ?? (source ? 'auto' : '3:4')
  const baseUrl = (channel.baseUrl.trim() || PROVIDER_META.gemini.defaultBaseUrl).replace(/\/+$/, '')
  let rawParams: Record<string, unknown> = {}
  try {
    rawParams = JSON.parse(channel.paramsJson || '{}') as Record<string, unknown>
  } catch {
    rawParams = {}
  }
  const authMode = (rawParams.authMode as 'auto' | 'bearer' | 'goog_key' | 'both' | undefined) || 'auto'
  const { url, headers } = buildGeminiNativeAuthRequest(baseUrl, channel.model, channel.apiKey, authMode)
  const betaUrl = toGeminiBetaEndpoint(url)

  const parts: Array<Record<string, unknown>> = []
  if (source) {
    const loaded = await loadImageAsset(source, env)
    parts.push({ text: 'Reference Image 1 (Visual subject / style reference):' })
    parts.push({
      inlineData: {
        mimeType: loaded.mime || 'image/png',
        data: loaded.base64,
      },
    })
  }
  parts.push({ text: buildLayeredSvgDirective(prompt, effectiveRatio, Boolean(source)) })

  const svgTimeoutMs = 150_000
  const callWithConfig = async (targetUrl: string, includeSvgTask: boolean) => {
    const imageConfig: Record<string, string> = {
      ...(effectiveRatio !== 'auto' ? { aspectRatio: effectiveRatio } : {}),
      imageSize: '1K',
      ...(includeSvgTask ? { task: 'svg_layering' } : {}),
    }
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        ...(includeSvgTask ? { thinkingConfig: { thinkingLevel: 'HIGH' } } : {}),
        imageConfig,
      },
    })
    const res = await devProxyAwareFetch(
      targetUrl,
      {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(svgTimeoutMs),
      },
      env,
      svgTimeoutMs
    )
    const text = await readResponseTextWithLimit(res, MAX_UPSTREAM_JSON_BYTES)
    let json: any = {}
    try {
      json = text ? JSON.parse(text) : {}
    } catch {
      json = { raw: text }
    }
    return { res, json }
  }

  let { res, json } = await callWithConfig(betaUrl, true)
  if ((res.status === 400 || res.status === 404) && /task|svg_layering|thinkingConfig|thinkingLevel|unknown name|invalid_argument|not found/i.test(JSON.stringify(json))) {
    ;({ res, json } = await callWithConfig(url, false))
  }
  if (!res.ok) {
    throw new UpstreamError(summarizeUpstreamError(json, res.status), res.status >= 500 || res.status === 429, res.status)
  }

  const outParts = Array.isArray(json?.candidates?.[0]?.content?.parts)
    ? json.candidates[0].content.parts
    : []

  let rawSvg = ''
  let preview: { bytes: Uint8Array; mime: string; ext: string } | undefined

  for (const part of outParts) {
    if (!part || part.thought === true) continue
    const b64: string | undefined = part?.inlineData?.data || part?.inline_data?.data
    const mimeRaw: string = part?.inlineData?.mimeType || part?.inline_data?.mime_type || ''
    if (b64 && /svg/i.test(mimeRaw)) {
      const svgBytes = base64ToBytes(b64)
      rawSvg = new TextDecoder('utf-8').decode(svgBytes)
      continue
    }
    if (b64 && !preview) {
      const bytes = base64ToBytes(b64)
      const fmt = detectImageFormat(bytes)
      preview = {
        bytes,
        mime: fmt?.mime || mimeRaw || 'image/png',
        ext: fmt?.ext || 'png',
      }
      continue
    }
    if (!rawSvg && typeof part.text === 'string' && /<svg\b/i.test(part.text)) {
      const m = part.text.match(/<svg\b[\s\S]*?<\/svg>/i)
      rawSvg = m ? m[0] : part.text
    }
  }

  const sanitized = sanitizeLayeredSvg(rawSvg)
  if (!sanitized) {
    throw new UpstreamError('模型本次未输出可编辑活字图层，积分已自动退还，请重试或补充文字描述', false)
  }

  return { svgText: sanitized, preview }
}

/**
 * 调用 OpenAI GPT Image 2.6 原生 output_format="svg" 生成分层可编辑 SVG（官方文档限定仅支持
 * POST /v1/images/generations 纯文生图 + n=1，不支持 /v1/images/edits 带参考图）。
 * 严禁在失败时静默降级为 PNG 或伪造占位文字，无真 SVG 输出直接报错并退还积分。
 */
export async function runOpenAiLayeredSvg(args: {
  env: Env
  channel: RunnableChannel
  prompt: string
  aspectRatio?: GenerationAspectRatio
  source?: ResolvedSource | null
}): Promise<{
  svgText: string
  preview?: { bytes: Uint8Array; mime: string; ext: string }
}> {
  const { env, channel, prompt, source } = args
  if (source) {
    throw new UpstreamError('该画笔仅支持纯文字直出活字海报，带参考图提取活字请切换支持图生图的活字画笔', false)
  }
  const effectiveRatio: GenerationAspectRatio = args.aspectRatio ?? '3:4'
  const baseUrl = (channel.baseUrl.trim() || PROVIDER_META.gpt.defaultBaseUrl).replace(/\/+$/, '')
  let rawParams: Record<string, unknown> = {}
  try {
    rawParams = JSON.parse(channel.paramsJson || '{}') as Record<string, unknown>
  } catch {
    rawParams = {}
  }
  const ratioPatches = buildAspectRatioPatches(effectiveRatio)
  const gptCfg: GptParams = { ...DEFAULT_PROVIDER_PARAMS.gpt, ...rawParams, ...ratioPatches.gpt }
  const isCodexOAuth =
    channel.supplierAuthMode === 'oauth_openai_codex' ||
    /chatgpt\.com\/backend-api\/codex/i.test(baseUrl)
  const v1 = normalizeV1Base(baseUrl)
  const svgDirective = buildLayeredSvgDirective(prompt, effectiveRatio, false)
  const svgTimeoutMs = 150_000

  let res: Response
  let json: any

  if (isCodexOAuth) {
    const codexUrl = buildCodexResponsesUrl(baseUrl)
    const codexHeaders = buildCodexRequestHeaders(channel.apiKey, channel.oauthAccountId, {
      contentType: 'application/json',
    })
    const toolCfg: Record<string, unknown> = {
      type: 'image_generation',
      output_format: 'svg',
    }
    if (gptCfg.size !== 'auto') toolCfg.size = gptCfg.size
    if (gptCfg.quality !== 'auto') toolCfg.quality = gptCfg.quality
    ;({ res, json } = await fetchUpstream(
      codexUrl,
      {
        method: 'POST',
        headers: codexHeaders,
        body: JSON.stringify({
          model: channel.model,
          instructions:
            'You are an expert graphic designer and SVG engineer. Produce a clean self-contained layered SVG with live editable <text> nodes.',
          input: [{ role: 'user', content: [{ type: 'input_text', text: svgDirective }] }],
          tools: [toolCfg],
          store: false,
          stream: true,
        }),
      },
      env,
      svgTimeoutMs,
      { parseSse: true }
    ))
  } else if (gptCfg.endpointMode === 'responses') {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${channel.apiKey}`,
    }
    const toolCfg: Record<string, unknown> = {
      type: 'image_generation',
      output_format: 'svg',
    }
    if (gptCfg.size !== 'auto') toolCfg.size = gptCfg.size
    if (gptCfg.quality !== 'auto') toolCfg.quality = gptCfg.quality
    ;({ res, json } = await fetchUpstream(
      `${v1}/responses`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: channel.model,
          input: [{ role: 'user', content: [{ type: 'input_text', text: svgDirective }] }],
          tools: [toolCfg],
        }),
      },
      env,
      svgTimeoutMs
    ))
  } else {
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${channel.apiKey}`,
    }
    const payload: Record<string, unknown> = {
      model: channel.model,
      prompt: svgDirective,
      output_format: 'svg',
      n: 1,
    }
    if (gptCfg.size !== 'auto') payload.size = gptCfg.size
    if (gptCfg.quality !== 'auto') payload.quality = gptCfg.quality
    ;({ res, json } = await fetchUpstream(
      `${v1}/images/generations`,
      { method: 'POST', headers, body: JSON.stringify(payload) },
      env,
      svgTimeoutMs
    ))
  }

  if (!res.ok) {
    const errMsg = summarizeUpstreamError(json, res.status)
    const safety = isSafetyOrPolicyError(errMsg)
    throw new UpstreamError(errMsg, isRetryableStatus(res.status) && !safety, res.status, safety)
  }

  const candidate = extractOpenAiSvgCandidate(json)
  let rawSvg = candidate.rawSvg || ''

  if (!rawSvg && candidate.externalUrl) {
    const validated = validateExternalImageUrl(candidate.externalUrl)
    if (validated) {
      const dlRes = await safeExternalFetch(
        validated.toString(),
        { method: 'GET', signal: AbortSignal.timeout(45_000) },
        env,
        45_000
      )
      if (dlRes.ok) {
        const buf = await readResponseBodyWithLimit(dlRes, 8 * 1024 * 1024)
        const maybeText = new TextDecoder('utf-8').decode(buf)
        if (/<svg\b/i.test(maybeText) && /<\/svg>/i.test(maybeText)) {
          rawSvg = maybeText
        }
      }
    }
  }

  const sanitized = sanitizeLayeredSvg(rawSvg)
  if (!sanitized) {
    throw new UpstreamError('模型本次未返回原生可编辑活字内容，积分已自动退还，请重试或切换其他活字画笔', false)
  }

  return { svgText: sanitized }
}
