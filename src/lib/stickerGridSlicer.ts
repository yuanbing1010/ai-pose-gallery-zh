export type StickerCaptionStyle = 'none' | 'pop-outline' | 'badge'
export type StickerCaptionFont = 'sans' | 'round' | 'kai' | 'serif'
export type StickerCaptionColor = string

export interface StickerCaptionCoord {
  /** 归一化中心 X (0..1)，默认 0.5 */
  x: number
  /** 归一化中心 Y (0..1)，默认 0.88 */
  y: number
}

export const DEFAULT_CAPTION_COORD: StickerCaptionCoord = { x: 0.5, y: 0.88 }
export const STICKER_CAPTION_MIN_COORD = 0.08
export const STICKER_CAPTION_MAX_COORD = 0.92

export interface StickerCaptionBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface StickerCaptionLayout {
  fontSizeRatio: number
  strokeRatio: number
  bounds: StickerCaptionBounds
}

export function clampStickerCaptionCoord(
  coord: StickerCaptionCoord,
  bounds?: StickerCaptionBounds
): StickerCaptionCoord {
  const minX = bounds ? Math.max(STICKER_CAPTION_MIN_COORD, bounds.minX) : STICKER_CAPTION_MIN_COORD
  const maxX = bounds ? Math.min(STICKER_CAPTION_MAX_COORD, bounds.maxX) : STICKER_CAPTION_MAX_COORD
  const minY = bounds ? Math.max(STICKER_CAPTION_MIN_COORD, bounds.minY) : STICKER_CAPTION_MIN_COORD
  const maxY = bounds ? Math.min(STICKER_CAPTION_MAX_COORD, bounds.maxY) : STICKER_CAPTION_MAX_COORD
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, coord.x)) * 1000) / 1000,
    y: Math.round(Math.max(minY, Math.min(maxY, coord.y)) * 1000) / 1000,
  }
}

export function computeStickerCaptionMetrics(text: string, scalePct = 100): {
  fontSizeRatio: number
  strokeRatio: number
} {
  const len = text.trim().length
  const clampedScale = Math.max(70, Math.min(140, scalePct)) / 100
  const baseRatio = len <= 3 ? 0.14 : len <= 5 ? 0.115 : 0.095
  const fontSizeRatio = Math.max(0.055, Math.min(0.24, baseRatio * clampedScale))
  const strokeRatio = Math.max(0.014, fontSizeRatio * 0.24)
  return { fontSizeRatio, strokeRatio }
}

export const STICKER_CAPTION_FONTS: ReadonlyArray<{
  id: StickerCaptionFont
  label: string
  weight: number
  family: string
}> = [
  {
    id: 'sans',
    label: '黑体',
    weight: 900,
    family: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  },
  {
    id: 'round',
    label: '圆体',
    weight: 700,
    family:
      '"Hiragino Maru Gothic ProN", "Yuanti SC", "YouYuan", "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    id: 'kai',
    label: '楷体',
    weight: 700,
    family: '"Kaiti SC", "STKaiti", "KaiTi", "FangSong", serif',
  },
  {
    id: 'serif',
    label: '宋体',
    weight: 900,
    family: '"Songti SC", "STSong", "SimSun", "Noto Serif SC", serif',
  },
]

const LEGACY_COLOR_MAP: Record<string, string> = {
  ink: '#18181B',
  vermilion: '#D9381E',
  gold: '#B45309',
}

export function normalizeCaptionHex(raw?: string): string {
  if (!raw) return '#18181B'
  const mapped = LEGACY_COLOR_MAP[raw] ?? raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(mapped)) return mapped.toUpperCase()
  return '#18181B'
}

export function resolveCaptionPalette(rawColor?: string): {
  hex: string
  outline: string
  badgeBg: string
  badgeText: string
  badgeBorder: string
} {
  const hex = normalizeCaptionHex(rawColor)
  const r = Number.parseInt(hex.slice(1, 3), 16)
  const g = Number.parseInt(hex.slice(3, 5), 16)
  const b = Number.parseInt(hex.slice(5, 7), 16)
  const luma = 0.299 * r + 0.587 * g + 0.114 * b
  const isLight = luma >= 175
  return {
    hex,
    outline: isLight ? '#18181B' : '#FFFFFF',
    badgeBg: `rgba(${r}, ${g}, ${b}, 0.92)`,
    badgeText: isLight ? '#18181B' : '#FFFFFF',
    badgeBorder: isLight ? '#18181B' : '#FFFFFF',
  }
}

export interface SlicedGridTile {
  index: number
  label: string
  dataUrl: string
  blob: Blob
  baseCanvas: HTMLCanvasElement
}

/**
 * 检测图块边缘是否已具备原生透明通道（如 Nano Banana 3 直接返回的 RGBA PNG）；
 * 若已有原生透明底，跳过边缘泛洪去白底，防止误啃贴纸白色描边或浅色衣物。
 */
export function hasNativeTransparentBorder(
  data: Uint8ClampedArray,
  width: number,
  height: number
): boolean {
  if (width <= 0 || height <= 0) return false
  const stepX = Math.max(1, Math.floor(width / 24))
  const stepY = Math.max(1, Math.floor(height / 24))
  let total = 0
  let transparent = 0
  const check = (x: number, y: number) => {
    total += 1
    if (data[(y * width + x) * 4 + 3]! < 16) transparent += 1
  }
  for (let x = 0; x < width; x += stepX) {
    check(x, 0)
    check(x, height - 1)
  }
  for (let y = 1; y < height - 1; y += stepY) {
    check(0, y)
    check(width - 1, y)
  }
  return total > 0 && transparent / total >= 0.4
}

/**
 * 边缘泛洪去白/浅灰底（保护角色内部的白色眼睛、牙齿与浅色衣领/白衬衫），带局部梯度刹车与轻柔抗锯齿。
 * 直接原地修改 RGBA 像素数组，纯数组队列实现零 GC 压力。
 */
export function floodFillRemoveBackgroundRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance = 16
): void {
  const total = width * height
  if (total === 0) return
  if (hasNativeTransparentBorder(data, width, height)) return

  // 采样顶边与左右上缘的亮中性像素（避开半身像底部紧贴边缘的衣领/躯干拉偏底色）
  const candR: number[] = []
  const candG: number[] = []
  const candB: number[] = []
  const stepX = Math.max(1, Math.floor(width / 24))
  const stepY = Math.max(1, Math.floor(height / 24))
  const sideLimitY = Math.max(1, Math.floor(height * 0.65))

  const samplePx = (x: number, y: number) => {
    const off = (y * width + x) * 4
    if (data[off + 3]! < 16) return
    const r = data[off]!
    const g = data[off + 1]!
    const b = data[off + 2]!
    const minC = Math.min(r, g, b)
    const maxC = Math.max(r, g, b)
    if (minC >= 215 && maxC - minC <= 22) {
      candR.push(r)
      candG.push(g)
      candB.push(b)
    }
  }
  for (let x = 0; x < width; x += stepX) {
    samplePx(x, 0)
  }
  for (let y = 0; y < sideLimitY; y += stepY) {
    samplePx(0, y)
    samplePx(width - 1, y)
  }
  // 补采底边两角，兼容主体顶满上缘的构图
  samplePx(0, height - 1)
  samplePx(width - 1, height - 1)

  const upperQuartile = (arr: number[], fallback: number) => {
    if (arr.length === 0) return fallback
    arr.sort((a, b) => a - b)
    return arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.75))]!
  }
  const refR = upperQuartile(candR, 255)
  const refG = upperQuartile(candG, 255)
  const refB = upperQuartile(candB, 255)
  const refNeutral = Math.max(refR, refG, refB) - Math.min(refR, refG, refB) <= 14

  const tol = Math.max(4, Math.min(60, tolerance))
  const hardSq = tol * tol * 3
  const stepTol = Math.max(10, Math.round(tol * 0.85))
  const stepSq = stepTol * stepTol * 3
  const maxChroma = tol + 6
  const softTol = tol + 12
  const softSq = softTol * softTol * 3

  const visited = new Uint8Array(total)
  const cleared = new Uint8Array(total)
  const queue = new Int32Array(total)
  let head = 0
  let tail = 0

  const colorDistSq = (idx: number) => {
    const off = idx * 4
    const dr = data[off]! - refR
    const dg = data[off + 1]! - refG
    const db = data[off + 2]! - refB
    return dr * dr + dg * dg + db * db
  }

  const isBgPixel = (idx: number) => {
    const off = idx * 4
    if (data[off + 3]! === 0) return true
    if (colorDistSq(idx) > hardSq) return false
    if (refNeutral) {
      const r = data[off]!
      const g = data[off + 1]!
      const b = data[off + 2]!
      if (Math.max(r, g, b) - Math.min(r, g, b) > maxChroma) return false
    }
    return true
  }

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x
    if (visited[idx]) return
    if (isBgPixel(idx)) {
      visited[idx] = 1
      queue[tail++] = idx
    }
  }

  for (let x = 0; x < width; x++) {
    trySeed(x, 0)
    trySeed(x, height - 1)
  }
  for (let y = 1; y < height - 1; y++) {
    trySeed(0, y)
    trySeed(width - 1, y)
  }

  while (head < tail) {
    const idx = queue[head++]!
    const curOff = idx * 4
    const curTransparent = data[curOff + 3]! === 0
    const curR = data[curOff]!
    const curG = data[curOff + 1]!
    const curB = data[curOff + 2]!
    cleared[idx] = 1
    data[curOff + 3] = 0

    const x = idx % width
    const y = (idx - x) / width

    const pushNeighbor = (nx: number, ny: number) => {
      const nIdx = ny * width + nx
      if (visited[nIdx]) return
      const nOff = nIdx * 4
      if (data[nOff + 3]! === 0) {
        visited[nIdx] = 1
        queue[tail++] = nIdx
        return
      }
      if (!isBgPixel(nIdx)) return
      if (!curTransparent) {
        const dr = data[nOff]! - curR
        const dg = data[nOff + 1]! - curG
        const db = data[nOff + 2]! - curB
        if (dr * dr + dg * dg + db * db > stepSq) return
      }
      visited[nIdx] = 1
      queue[tail++] = nIdx
    }

    if (x > 0) pushNeighbor(x - 1, y)
    if (x + 1 < width) pushNeighbor(x + 1, y)
    if (y > 0) pushNeighbor(x, y - 1)
    if (y + 1 < height) pushNeighbor(x, y + 1)
  }

  // 一轮抗锯齿边缘柔化：仅处理紧邻透明区域的半白毛边像素（保持有色皮肤/浅色衣物完整）
  const hardD = Math.sqrt(hardSq)
  const softD = Math.sqrt(softSq)
  for (let y = 1; y < height - 1; y++) {
    const rowOff = y * width
    for (let x = 1; x < width - 1; x++) {
      const idx = rowOff + x
      if (cleared[idx]) continue
      if (
        !cleared[idx - 1] &&
        !cleared[idx + 1] &&
        !cleared[idx - width] &&
        !cleared[idx + width]
      ) {
        continue
      }
      const off = idx * 4
      if (refNeutral) {
        const r = data[off]!
        const g = data[off + 1]!
        const b = data[off + 2]!
        if (Math.max(r, g, b) - Math.min(r, g, b) > maxChroma + 8) continue
      }
      const distSq = colorDistSq(idx)
      if (distSq < softSq) {
        const dist = Math.sqrt(distSq)
        const ratio = Math.min(1, Math.max(0, (dist - hardD) / Math.max(1, softD - hardD)))
        data[off + 3] = Math.round(data[off + 3]! * ratio)
      }
    }
  }
}

/**
 * 从角色设定图 RGBA 采样提取 5 个最具代表性的主色 Hex（自动过滤纯白底与近重复色）
 */
export function extractDominantPaletteFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  count = 5
): string[] {
  const total = width * height
  if (total === 0) return []
  // 采样四角背景均值，确保中性灰/暖纸手稿底不会混入角色主色卡
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ]
  let bgR = 255
  let bgG = 255
  let bgB = 255
  let bgCount = 0
  let sumR = 0
  let sumG = 0
  let sumB = 0
  for (const off of corners) {
    if ((data[off + 3] ?? 0) >= 180) {
      sumR += data[off]!
      sumG += data[off + 1]!
      sumB += data[off + 2]!
      bgCount += 1
    }
  }
  if (bgCount > 0) {
    bgR = Math.round(sumR / bgCount)
    bgG = Math.round(sumG / bgCount)
    bgB = Math.round(sumB / bgCount)
  }
  const bgDistSqThreshold = 28 * 28

  const stride = Math.max(1, Math.floor(total / 25000))
  const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>()

  for (let i = 0; i < total; i += stride) {
    const off = i * 4
    const a = data[off + 3]!
    if (a < 180) continue
    const r = data[off]!
    const g = data[off + 1]!
    const b = data[off + 2]!
    // 排除纯白/极浅灰及四角同色背景
    if (r > 236 && g > 236 && b > 236) continue
    const dbr = r - bgR
    const dbg = g - bgG
    const dbb = b - bgB
    if (dbr * dbr + dbg * dbg + dbb * dbb < bgDistSqThreshold) continue

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
    const entry = buckets.get(key)
    if (entry) {
      entry.count += 1
      entry.rSum += r
      entry.gSum += g
      entry.bSum += b
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b })
    }
  }

  const sorted = [...buckets.values()]
    .map((b) => ({
      count: b.count,
      r: Math.round(b.rSum / b.count),
      g: Math.round(b.gSum / b.count),
      b: Math.round(b.bSum / b.count),
    }))
    .sort((a, b) => b.count - a.count)

  const picked: Array<{ r: number; g: number; b: number }> = []
  const minDistSq = 46 * 46

  for (const cand of sorted) {
    if (picked.length >= count) break
    const tooClose = picked.some((p) => {
      const dr = p.r - cand.r
      const dg = p.g - cand.g
      const db = p.b - cand.b
      return dr * dr + dg * dg + db * db < minDistSq
    })
    if (!tooClose) picked.push({ r: cand.r, g: cand.g, b: cand.b })
  }

  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase()
  return picked.map((c) => `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`)
}

const DECODED_IMAGE_CACHE = new Map<string, HTMLImageElement>()
const MAX_DECODED_IMAGE_CACHE = 16

async function loadImageSafe(url: string): Promise<HTMLImageElement> {
  const cached = DECODED_IMAGE_CACHE.get(url)
  if (cached && cached.complete && cached.naturalWidth > 0) {
    DECODED_IMAGE_CACHE.delete(url)
    DECODED_IMAGE_CACHE.set(url, cached)
    return cached
  }

  let objectUrl: string | null = null
  try {
    const res = await fetch(url, { credentials: 'include' })
    if (res.ok) {
      const blob = await res.blob()
      objectUrl = URL.createObjectURL(blob)
    }
  } catch {
    // 跨域或 dataURL 直接加载
  }

  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      if (!url.startsWith('data:')) {
        if (DECODED_IMAGE_CACHE.size >= MAX_DECODED_IMAGE_CACHE) {
          const oldestKey = DECODED_IMAGE_CACHE.keys().next().value
          if (oldestKey !== undefined) DECODED_IMAGE_CACHE.delete(oldestKey)
        }
        DECODED_IMAGE_CACHE.set(url, img)
      }
      resolve(img)
    }
    img.onerror = () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      reject(new Error('图片加载失败'))
    }
    img.src = objectUrl || url
  })
}

let measureCtxSingleton: CanvasRenderingContext2D | null | undefined

function getCaptionMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtxSingleton !== undefined) return measureCtxSingleton
  if (typeof document === 'undefined') {
    measureCtxSingleton = null
    return null
  }
  const c = document.createElement('canvas')
  measureCtxSingleton = c.getContext('2d')
  return measureCtxSingleton
}

/**
 * 统一计算贴纸配字的自适应字号、描边比例与安全拖拽边界（预览与 PNG 导出严格一致，绝不压扁字宽）。
 */
const CAPTION_LAYOUT_CACHE = new Map<string, StickerCaptionLayout>()

export function resolveStickerCaptionLayout(params: {
  text: string
  style: StickerCaptionStyle
  fontId: StickerCaptionFont
  scalePct?: number
  referenceWidth?: number
  measureCtx?: CanvasRenderingContext2D | null
}): StickerCaptionLayout {
  const clean = params.text.trim()
  const refW = params.referenceWidth ?? 512
  const cacheKey = !params.measureCtx
    ? `${clean}|${params.style}|${params.fontId}|${params.scalePct ?? 100}|${refW}`
    : null
  if (cacheKey) {
    const hit = CAPTION_LAYOUT_CACHE.get(cacheKey)
    if (hit) return hit
  }
  const { fontSizeRatio: baseRatio, strokeRatio: baseStrokeRatio } = computeStickerCaptionMetrics(
    clean,
    params.scalePct ?? 100
  )
  const fontSpec =
    STICKER_CAPTION_FONTS.find((f) => f.id === params.fontId) ?? STICKER_CAPTION_FONTS[0]!

  let fontSize = refW * baseRatio
  let strokeRatio = baseStrokeRatio
  const minFontSize = refW * 0.045
  const ctx = params.measureCtx ?? getCaptionMeasureCtx()
  let textW = clean.length * fontSize * 0.95

  if (ctx && clean.length > 0 && params.style !== 'none') {
    ctx.save()
    for (let iter = 0; iter < 6; iter++) {
      ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.family}`
      textW = ctx.measureText(clean).width
      strokeRatio = Math.max(0.014, (fontSize / refW) * 0.24)
      const strokeW =
        params.style === 'badge' ? Math.max(3, refW * 0.01) : Math.max(6, refW * strokeRatio)
      const padX = params.style === 'badge' ? fontSize * 0.55 : 0
      const maxTotalW = refW * 0.9
      const occupiedW = textW + padX * 2 + strokeW * (params.style === 'badge' ? 2 : 1)
      if (occupiedW <= maxTotalW || fontSize <= minFontSize) {
        break
      }
      const shrink = Math.max(0.55, (maxTotalW - padX * 2 - strokeW * 2) / Math.max(1, textW))
      fontSize = Math.max(minFontSize, fontSize * Math.min(0.95, shrink))
    }
    ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.family}`
    textW = ctx.measureText(clean).width
    ctx.restore()
  }

  const fontSizeRatio = fontSize / refW
  strokeRatio = Math.max(0.014, fontSizeRatio * 0.24)

  if (params.style === 'badge') {
    const padX = fontSize * 0.55
    const padY = fontSize * 0.26
    const strokeW = Math.max(3, refW * 0.01)
    const boxW = Math.min(refW * 0.92, textW + padX * 2)
    const boxH = fontSize + padY * 2
    const halfW = Math.min(0.42, (boxW / 2 + strokeW + 4) / refW)
    const halfH = Math.min(0.42, (boxH / 2 + strokeW + 4) / refW)
    const out: StickerCaptionLayout = {
      fontSizeRatio,
      strokeRatio,
      bounds: {
        minX: Math.max(STICKER_CAPTION_MIN_COORD, halfW),
        maxX: Math.min(STICKER_CAPTION_MAX_COORD, 1 - halfW),
        minY: Math.max(STICKER_CAPTION_MIN_COORD, halfH),
        maxY: Math.min(STICKER_CAPTION_MAX_COORD, 1 - halfH),
      },
    }
    if (cacheKey) putLru(CAPTION_LAYOUT_CACHE, cacheKey, out, 160)
    return out
  }

  const strokeW = Math.max(6, refW * strokeRatio)
  const halfW = Math.min(0.42, (textW / 2 + strokeW * 0.5 + 4) / refW)
  const halfH = Math.min(0.42, (fontSize * 0.55 + strokeW * 0.5 + 4) / refW)
  const out: StickerCaptionLayout = {
    fontSizeRatio,
    strokeRatio,
    bounds: {
      minX: Math.max(STICKER_CAPTION_MIN_COORD, halfW),
      maxX: Math.min(STICKER_CAPTION_MAX_COORD, 1 - halfW),
      minY: Math.max(STICKER_CAPTION_MIN_COORD, halfH),
      maxY: Math.min(STICKER_CAPTION_MAX_COORD, 1 - halfH),
    },
  }
  if (cacheKey) putLru(CAPTION_LAYOUT_CACHE, cacheKey, out, 160)
  return out
}

function drawStickerCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  style: StickerCaptionStyle,
  coord: StickerCaptionCoord = DEFAULT_CAPTION_COORD,
  color: StickerCaptionColor = '#18181B',
  fontId: StickerCaptionFont = 'sans',
  scalePct = 100
) {
  const clean = text.trim()
  if (!clean || style === 'none') return

  const palette = resolveCaptionPalette(color)
  const fontSpec = STICKER_CAPTION_FONTS.find((f) => f.id === fontId) ?? STICKER_CAPTION_FONTS[0]!
  const layout = resolveStickerCaptionLayout({
    text: clean,
    style,
    fontId,
    scalePct,
    referenceWidth: width,
    measureCtx: ctx,
  })
  const fontSize = Math.round(width * layout.fontSizeRatio)
  const clamped = clampStickerCaptionCoord(coord, layout.bounds)
  const cx = clamped.x * width
  const cy = clamped.y * height

  ctx.save()
  ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.family}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  if (style === 'badge') {
    const metrics = ctx.measureText(clean)
    const padX = Math.round(fontSize * 0.55)
    const padY = Math.round(fontSize * 0.26)
    const boxW = Math.min(width - 20, metrics.width + padX * 2)
    const boxH = fontSize + padY * 2
    const strokeW = Math.max(3, Math.round(width * 0.01))
    ctx.fillStyle = palette.badgeBg
    ctx.strokeStyle = palette.badgeBorder
    ctx.lineWidth = strokeW
    ctx.beginPath()
    ctx.roundRect(cx - boxW / 2, cy - boxH / 2, boxW, boxH, boxH / 2)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = palette.badgeText
    ctx.fillText(clean, cx, cy + 1)
  } else {
    // 粗描边贴纸字（浅色字自动配墨黑描边，深/彩色字自动配纯白描边，在微信浅/深背景均清晰可读）
    const strokeW = Math.max(6, Math.round(width * layout.strokeRatio))

    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.shadowColor = 'rgba(0, 0, 0, 0.28)'
    ctx.shadowBlur = Math.max(4, Math.round(width * 0.016))
    ctx.shadowOffsetY = Math.max(2, Math.round(width * 0.006))

    ctx.strokeStyle = palette.outline
    ctx.lineWidth = strokeW
    ctx.strokeText(clean, cx, cy)

    ctx.shadowColor = 'transparent'
    ctx.fillStyle = palette.hex
    ctx.fillText(clean, cx, cy)
  }
  ctx.restore()
}

const BASE_TILE_CACHE = new Map<string, HTMLCanvasElement>()
const MAX_BASE_TILE_CACHE = 36

/** 离开表情包工坊时释放模块级缓存引用，交由 GC 回收（不归零仍在被引用的离屏画布） */
export function clearStickerSlicerCaches(): void {
  for (const canvas of BASE_TILE_CACHE.values()) {
    canvas.width = 0
    canvas.height = 0
  }
  BASE_TILE_CACHE.clear()
  DECODED_IMAGE_CACHE.clear()
  CAPTION_LAYOUT_CACHE.clear()
}

function putLru<K, V>(map: Map<K, V>, key: K, val: V, max: number) {
  if (map.has(key)) map.delete(key)
  else if (map.size >= max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      const evicted = map.get(oldest)
      if (typeof HTMLCanvasElement !== 'undefined' && evicted instanceof HTMLCanvasElement) {
        evicted.width = 0
        evicted.height = 0
      }
      map.delete(oldest)
    }
  }
  map.set(key, val)
}

/**
 * 网格切图流水线（阶段一）：仅切出纯净 512×512 角色底图（固定 3% 微裁边 + 保守边缘泛洪透明抠底），
 * 配字改为 DOM 0ms 自由拖拽叠层，并在复制/下载/打包 ZIP 时按需高精度合成。
 */
export async function sliceGridImage(params: {
  imageUrl: string
  rows: number
  cols: number
  labels?: ReadonlyArray<string>
  trimRatio?: number
  outputWidth?: number
  outputHeight?: number
  removeBackground?: boolean
  bgTolerance?: number
}): Promise<SlicedGridTile[]> {
  const img = await loadImageSafe(params.imageUrl)
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (w < 60 || h < 60) {
    throw new Error('图片尺寸过小，无法自动切分')
  }

  const rows = Math.max(1, params.rows)
  const cols = Math.max(1, params.cols)
  const trim = Math.min(0.14, Math.max(0, params.trimRatio ?? 0.03))
  const outW = params.outputWidth ?? 512
  const outH = params.outputHeight ?? outW
  const removeBg = Boolean(params.removeBackground)
  const tol = params.bgTolerance ?? 16

  const cellW = w / cols
  const cellH = h / rows
  const insetX = cellW * trim
  const insetY = cellH * trim
  const srcW = Math.max(16, cellW - insetX * 2)
  const srcH = Math.max(16, cellH - insetY * 2)

  const tiles: SlicedGridTile[] = []

  try {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const idx = row * cols + col
        const baseKey = `${params.imageUrl}|${rows}x${cols}|${idx}|${trim.toFixed(4)}|${outW}x${outH}|${removeBg ? `bg:${tol}` : 'solid'}`

        let baseCanvas = BASE_TILE_CACHE.get(baseKey)
        if (baseCanvas) {
          putLru(BASE_TILE_CACHE, baseKey, baseCanvas, MAX_BASE_TILE_CACHE)
        } else {
          baseCanvas = document.createElement('canvas')
          baseCanvas.width = outW
          baseCanvas.height = outH
          const baseCtx = baseCanvas.getContext('2d', { willReadFrequently: true })
          if (!baseCtx) throw new Error('浏览器不支持 Canvas 切图')

          if (!removeBg) {
            baseCtx.fillStyle = '#FFFFFF'
            baseCtx.fillRect(0, 0, outW, outH)
          }

          const sx = col * cellW + insetX
          const sy = row * cellH + insetY
          const scale = Math.min(outW / srcW, outH / srcH)
          const drawW = srcW * scale
          const drawH = srcH * scale
          const drawX = (outW - drawW) / 2
          const drawY = (outH - drawH) / 2
          baseCtx.drawImage(img, sx, sy, srcW, srcH, drawX, drawY, drawW, drawH)

          if (removeBg) {
            const rx = Math.max(0, Math.floor(drawX))
            const ry = Math.max(0, Math.floor(drawY))
            const rw = Math.min(outW - rx, Math.max(1, Math.ceil(drawX + drawW) - rx))
            const rh = Math.min(outH - ry, Math.max(1, Math.ceil(drawY + drawH) - ry))
            const imageData = baseCtx.getImageData(rx, ry, rw, rh)
            floodFillRemoveBackgroundRgba(imageData.data, rw, rh, tol)
            baseCtx.putImageData(imageData, rx, ry)
          }

          putLru(BASE_TILE_CACHE, baseKey, baseCanvas, MAX_BASE_TILE_CACHE)
        }

        const blob = await new Promise<Blob>((resolve, reject) => {
          baseCanvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))), 'image/png')
        })
        const dataUrl = URL.createObjectURL(blob)

        tiles.push({
          index: idx + 1,
          label: params.labels?.[idx] || `分格 ${String(idx + 1).padStart(2, '0')}`,
          dataUrl,
          blob,
          baseCanvas,
        })
      }
    }
  } catch (err) {
    for (const tile of tiles) {
      URL.revokeObjectURL(tile.dataUrl)
    }
    throw err
  }

  return tiles
}

/**
 * 将单格贴纸底图与自由拖拽配字合成为离屏 Canvas（供 PNG 导出与循环 GIF 编码复用）。
 */
export function renderStickerTileCanvas(params: {
  tile: SlicedGridTile
  caption: string
  style: StickerCaptionStyle
  font: StickerCaptionFont
  color: StickerCaptionColor
  scale: number
  coord?: StickerCaptionCoord
}): HTMLCanvasElement {
  const clean = params.caption.trim()
  if (params.style === 'none' || !clean) {
    return params.tile.baseCanvas
  }

  const outW = params.tile.baseCanvas.width || 512
  const outH = params.tile.baseCanvas.height || 512
  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 合成')

  ctx.drawImage(params.tile.baseCanvas, 0, 0)
  drawStickerCaption(
    ctx,
    clean,
    outW,
    outH,
    params.style,
    params.coord ?? DEFAULT_CAPTION_COORD,
    params.color,
    params.font,
    params.scale
  )
  return canvas
}

/**
 * 阶段二（按需导出合成）：将角色底图与自由拖拽定位的配字合成为最终 512×512 PNG Blob。
 */
export async function renderStickerTileBlob(params: {
  tile: SlicedGridTile
  caption: string
  style: StickerCaptionStyle
  font: StickerCaptionFont
  color: StickerCaptionColor
  scale: number
  coord?: StickerCaptionCoord
}): Promise<Blob> {
  const clean = params.caption.trim()
  if (params.style === 'none' || !clean) {
    return params.tile.blob
  }

  const canvas = renderStickerTileCanvas(params)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      canvas.width = 0
      canvas.height = 0
      if (b) resolve(b)
      else reject(new Error('PNG 编码失败'))
    }, 'image/png')
  })
}

/**
 * 从任意角色设定图提取 5 色主色卡
 */
export async function extractPaletteFromImageUrl(imageUrl: string, count = 5): Promise<string[]> {
  const img = await loadImageSafe(imageUrl)
  const natW = img.naturalWidth || img.width
  const natH = img.naturalHeight || img.height
  if (natW <= 0 || natH <= 0) return []
  const maxDim = 320
  const scale = Math.min(1, maxDim / Math.max(natW, natH))
  const w = Math.max(16, Math.round(natW * scale))
  const h = Math.max(16, Math.round(natH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return []
  ctx.drawImage(img, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  canvas.width = 0
  canvas.height = 0
  return extractDominantPaletteFromRgba(data, w, h, count)
}

function canvasToPngBlob(canvas: HTMLCanvasElement, errMsg = 'PNG 导出失败'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      canvas.width = 0
      canvas.height = 0
      if (b) resolve(b)
      else reject(new Error(errMsg))
    }, 'image/png')
  })
}

/**
 * 合成带角色名称 + 5 色主色卡底栏的设定卡 PNG
 */
export async function renderCharacterSpecCardPng(params: {
  imageUrl: string
  title: string
  subtitle?: string
  palette: readonly string[]
}): Promise<Blob> {
  const img = await loadImageSafe(params.imageUrl)
  const natW = img.naturalWidth || img.width
  const natH = img.naturalHeight || img.height
  if (natW <= 0 || natH <= 0) {
    throw new Error('图片未加载完成或尺寸异常，无法导出设定卡')
  }
  const w = Math.min(1920, natW)
  const h = Math.max(1, Math.round(w * (natH / natW)))
  const footerH = 116
  const pad = Math.min(28, Math.max(16, Math.round(w * 0.025)))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h + footerH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持 Canvas 合成')

  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)

  // 底部黑曜石档案色卡栏
  ctx.fillStyle = '#141311'
  ctx.fillRect(0, h, w, footerH)
  ctx.fillStyle = 'rgba(229, 169, 24, 0.45)'
  ctx.fillRect(0, h, w, 2)

  // 按画布宽度自适应色块宽度，避免 3:4 竖图裁切或文字重叠
  const swatches = params.palette.slice(0, 5)
  const swatchGap = w < 900 ? 8 : 12
  const maxRightW = swatches.length > 0 ? Math.floor((w - pad * 2) * 0.56) : 0
  const swatchW =
    swatches.length > 0
      ? Math.max(
          48,
          Math.min(84, Math.floor((maxRightW - swatchGap * Math.max(0, swatches.length - 1)) / swatches.length))
        )
      : 0
  const totalSwatchW =
    swatches.length > 0 ? swatches.length * swatchW + (swatches.length - 1) * swatchGap : 0
  const swatchStartX = w - pad - totalSwatchW
  const maxTextW = Math.max(140, swatches.length > 0 ? swatchStartX - pad - 20 : w - pad * 2)

  ctx.fillStyle = '#F5C443'
  ctx.font = '700 14px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  ctx.fillText('CASTDECK · 角色设定档案卡', pad, h + 34, maxTextW)

  ctx.fillStyle = '#FAFAFA'
  ctx.font = '700 24px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
  ctx.fillText((params.title || '角色设定图').slice(0, 28), pad, h + 74, maxTextW)

  if (params.subtitle) {
    ctx.fillStyle = '#A6A199'
    ctx.font = '500 13px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
    ctx.fillText(params.subtitle, pad, h + 98, maxTextW)
  }

  let sx = swatchStartX
  swatches.forEach((hex) => {
    ctx.fillStyle = hex
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(sx, h + 24, swatchW, 44, 8)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#D4D4D8'
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace'
    ctx.fillText(hex, sx + 4, h + 88, swatchW - 8)
    sx += swatchW + swatchGap
  })

  return canvasToPngBlob(canvas, '设定卡导出失败')
}

/**
 * 整张设定图一键去白底导出透明 PNG（复用边缘泛洪算法，保护角色内部白色区域）
 */
export async function renderTransparentImagePng(
  imageUrl: string,
  tolerance = 18
): Promise<Blob> {
  const img = await loadImageSafe(imageUrl)
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (w <= 0 || h <= 0) {
    throw new Error('图片尺寸异常，无法导出透明图')
  }
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('浏览器不支持 Canvas')
  ctx.drawImage(img, 0, 0, w, h)
  const imageData = ctx.getImageData(0, 0, w, h)
  floodFillRemoveBackgroundRgba(imageData.data, w, h, tolerance)
  ctx.putImageData(imageData, 0, 0)
  return canvasToPngBlob(canvas, '透明 PNG 导出失败')
}

