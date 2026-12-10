import { logError } from './logger'
import type { Env } from './types'

const THUMB_WIDTH = 560
const THUMB_QUALITY = 80
// 已经足够小的图或超大异常图跳过转换，省额度并保护 Worker 内存
const SKIP_TRANSFORM_MAX_BYTES = 45 * 1024
const MAX_TRANSFORM_SOURCE_BYTES = 15 * 1024 * 1024

/**
 * 根据原图 R2 Key 推导对应的 WebP 缩略图 Key（严格保持原目录与用户隔离前缀）：
 * - gallery/public/<file>         -> gallery/public/thumbs/<file>.webp
 * - generations/<userId>/<file>   -> generations/<userId>/thumbs/<file>.webp
 * - uploads/<userId>/<file>       -> uploads/<userId>/thumbs/<file>.webp
 */
export function deriveThumbR2Key(sourceKey: string | null | undefined): string | null {
  if (!sourceKey) return null
  const clean = sourceKey.replace(/^\/+/, '')
  if (!clean || clean.includes('..') || clean.includes('\\')) return null

  const publicMatch = clean.match(/^gallery\/public\/([^/]+)$/)
  if (publicMatch) {
    return `gallery/public/thumbs/${publicMatch[1]}.webp`
  }

  const privateMatch = clean.match(/^(generations|uploads)\/([^/]+)\/([^/]+)$/)
  if (privateMatch) {
    return `${privateMatch[1]}/${privateMatch[2]}/thumbs/${privateMatch[3]}.webp`
  }

  return null
}

/** 删除原图时顺带清理懒生成的缩略图，避免 R2 残留孤儿文件 */
export async function deleteThumbIfExists(
  bucket: R2Bucket,
  sourceKey: string | null | undefined
): Promise<void> {
  const thumbKey = deriveThumbR2Key(sourceKey)
  if (!thumbKey) return
  await bucket.delete(thumbKey).catch(() => {})
}

export interface ServeThumbOptions {
  cacheControl: string
  fallbackCacheControl: string
  edgeCache?: Cache | null
  edgeCacheKey?: Request | null
  waitUntil?: (promise: Promise<unknown>) => void
}

function scheduleBg(waitUntil: ServeThumbOptions['waitUntil'], promise: Promise<unknown>): void {
  const safe = promise.catch(() => {})
  if (waitUntil) {
    try {
      waitUntil(safe)
      return
    } catch {
      // 无 executionCtx 时忽略后台调度异常
    }
  }
}

/**
 * 缩略图懒生成与读取核心：
 * 1. 优先命中边缘缓存（公开图）
 * 2. 其次读取 R2 已有 thumbs/*.webp（永久复用，零重复转换计费）
 * 3. 未命中时读取原图并用 env.IMAGES 转 560px WebP 返回，同时异步落盘 R2
 * 4. 本地开发无 IMAGES 或异常时优雅降级返回原图，保证图片不断裂
 */
export async function serveThumbnailFromR2(
  env: Env,
  sourceKey: string,
  options: ServeThumbOptions
): Promise<Response | null> {
  const { cacheControl, fallbackCacheControl, edgeCache, edgeCacheKey, waitUntil } = options

  if (edgeCache && edgeCacheKey) {
    try {
      const hit = await edgeCache.match(edgeCacheKey)
      if (hit) return hit
    } catch {
      // 本地 dev 或非自定义域名环境忽略边缘缓存异常
    }
  }

  const thumbKey = deriveThumbR2Key(sourceKey)
  if (thumbKey) {
    const thumbObj = await env.BUCKET.get(thumbKey)
    if (thumbObj) {
      const headers = new Headers()
      thumbObj.writeHttpMetadata(headers)
      headers.set('Content-Type', 'image/webp')
      headers.set('ETag', thumbObj.httpEtag)
      headers.set('Cache-Control', cacheControl)
      headers.set('X-Content-Type-Options', 'nosniff')
      headers.set('X-Thumb-Source', 'r2')
      const response = new Response(thumbObj.body, { headers })
      if (edgeCache && edgeCacheKey) {
        scheduleBg(waitUntil, edgeCache.put(edgeCacheKey, response.clone()))
      }
      return response
    }
  }

  const sourceObj = await env.BUCKET.get(sourceKey)
  if (!sourceObj) return null

  const sourceHeaders = new Headers()
  sourceObj.writeHttpMetadata(sourceHeaders)
  const sourceMime = sourceHeaders.get('Content-Type') || 'image/webp'
  const lowerKey = sourceKey.toLowerCase()
  const isSvg = lowerKey.endsWith('.svg') || sourceMime.toLowerCase().includes('svg')
  const isGif = lowerKey.endsWith('.gif') || sourceMime.toLowerCase().includes('gif')
  const isAlreadyTiny = sourceObj.size > 0 && sourceObj.size <= SKIP_TRANSFORM_MAX_BYTES
  const isTooLarge = sourceObj.size > MAX_TRANSFORM_SOURCE_BYTES

  const buildPassthrough = (
    body: ReadableStream<Uint8Array> | Uint8Array,
    cc: string,
    tag: string,
    allowEdgeCache: boolean
  ) => {
    const headers = new Headers()
    headers.set('Content-Type', sourceMime)
    headers.set('ETag', sourceObj.httpEtag)
    headers.set('Cache-Control', cc)
    headers.set('X-Content-Type-Options', 'nosniff')
    if (isSvg) {
      headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
      headers.set('Content-Disposition', 'attachment')
    }
    headers.set('X-Thumb-Source', tag)
    const response = new Response(body, { headers })
    if (allowEdgeCache && edgeCache && edgeCacheKey) {
      scheduleBg(waitUntil, edgeCache.put(edgeCacheKey, response.clone()))
    }
    return response
  }

  if (!thumbKey || isSvg || isGif || isAlreadyTiny || isTooLarge) {
    return buildPassthrough(sourceObj.body, cacheControl, 'original', true)
  }

  if (!env.IMAGES) {
    return buildPassthrough(sourceObj.body, fallbackCacheControl, 'fallback-no-binding', false)
  }

  // 先读入内存，确保 IMAGES 转换失败时仍可无损回退原图，不会因流已消费导致 500
  const sourceBytes = new Uint8Array(await sourceObj.arrayBuffer())
  try {
    const inputStream = new Response(sourceBytes).body
    if (!inputStream) {
      return buildPassthrough(sourceBytes, fallbackCacheControl, 'fallback-empty-stream', false)
    }
    const transformed = await env.IMAGES.input(inputStream)
      .transform({ width: THUMB_WIDTH, fit: 'scale-down' })
      .output({ format: 'image/webp', quality: THUMB_QUALITY })
    const thumbBytes = new Uint8Array(await transformed.response().arrayBuffer())

    if (thumbBytes.byteLength > 0 && thumbBytes.byteLength < sourceBytes.byteLength) {
      scheduleBg(
        waitUntil,
        env.BUCKET.put(thumbKey, thumbBytes, {
          httpMetadata: { contentType: 'image/webp' },
          customMetadata: { sourceKey, width: String(THUMB_WIDTH) },
        })
      )
      const headers = new Headers()
      headers.set('Content-Type', 'image/webp')
      headers.set('Cache-Control', cacheControl)
      headers.set('X-Content-Type-Options', 'nosniff')
      headers.set('X-Thumb-Source', 'generated')
      const response = new Response(thumbBytes, { headers })
      if (edgeCache && edgeCacheKey) {
        scheduleBg(waitUntil, edgeCache.put(edgeCacheKey, response.clone()))
      }
      return response
    }

    // 极少数已高度压缩图转后未变小，直接返回原图并缓存
    return buildPassthrough(sourceBytes, cacheControl, 'original-smaller', true)
  } catch (err) {
    logError('thumbnail.transform_failed', { sourceKey, size: sourceBytes.byteLength }, err)
    return buildPassthrough(sourceBytes, fallbackCacheControl, 'fallback-error', false)
  }
}
