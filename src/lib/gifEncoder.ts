/**
 * 零依赖纯 TypeScript GIF89a 动图编码器（中位切分 255 色自适应调色板 + 可选透明通道 + 12-bit LZW + Netscape 无限循环）。
 * 可直接在浏览器与 Node 环境下运行，用于动态表情包与 2.5D 视差动图零积分本地导出。
 */

export interface GifFrameInput {
  rgba: Uint8ClampedArray | Uint8Array
  width: number
  height: number
  /** 每帧停留时长（单位：1/100 秒，例如 12 = 120ms ≈ 8.3 FPS） */
  delayCs?: number
}

interface ColorBucket {
  pixels: number[] // packed 0xRRGGBB
}

function buildAdaptivePalette(
  frames: readonly GifFrameInput[],
  maxColors: number
): Uint8Array {
  const sampled: number[] = []
  const maxSamples = 18_000
  let totalOpaque = 0
  for (const f of frames) totalOpaque += f.width * f.height
  const stride = Math.max(1, Math.floor(totalOpaque / maxSamples))

  for (const f of frames) {
    const data = f.rgba
    const pixelCount = f.width * f.height
    for (let p = 0; p < pixelCount; p += stride) {
      const o = p * 4
      if ((data[o + 3] ?? 255) < 128) continue
      sampled.push(((data[o]! << 16) | (data[o + 1]! << 8) | data[o + 2]!) >>> 0)
    }
  }

  const palette = new Uint8Array(256 * 3)
  if (sampled.length === 0) {
    // 全透明兜底：保持调色板全零
    return palette
  }

  const buckets: ColorBucket[] = [{ pixels: sampled }]
  while (buckets.length < maxColors) {
    let splitIdx = -1
    let bestRange = -1
    let bestChannel = 0
    for (let i = 0; i < buckets.length; i++) {
      const px = buckets[i]!.pixels
      if (px.length <= 1) continue
      let rMin = 255
      let rMax = 0
      let gMin = 255
      let gMax = 0
      let bMin = 255
      let bMax = 0
      for (let j = 0; j < px.length; j++) {
        const c = px[j]!
        const r = (c >> 16) & 0xff
        const g = (c >> 8) & 0xff
        const b = c & 0xff
        if (r < rMin) rMin = r
        if (r > rMax) rMax = r
        if (g < gMin) gMin = g
        if (g > gMax) gMax = g
        if (b < bMin) bMin = b
        if (b > bMax) bMax = b
      }
      const rr = rMax - rMin
      const gr = gMax - gMin
      const br = bMax - bMin
      const range = Math.max(rr, gr, br)
      if (range > bestRange) {
        bestRange = range
        splitIdx = i
        bestChannel = range === rr ? 16 : range === gr ? 8 : 0
      }
    }
    if (splitIdx < 0 || bestRange <= 0) break
    const target = buckets.splice(splitIdx, 1)[0]!
    const shift = bestChannel
    target.pixels.sort((a, b) => ((a >> shift) & 0xff) - ((b >> shift) & 0xff))
    const mid = target.pixels.length >> 1
    buckets.push({ pixels: target.pixels.slice(0, mid) }, { pixels: target.pixels.slice(mid) })
  }

  const count = Math.min(maxColors, buckets.length)
  for (let i = 0; i < count; i++) {
    const px = buckets[i]!.pixels
    let rSum = 0
    let gSum = 0
    let bSum = 0
    for (let j = 0; j < px.length; j++) {
      const c = px[j]!
      rSum += (c >> 16) & 0xff
      gSum += (c >> 8) & 0xff
      bSum += c & 0xff
    }
    const n = Math.max(1, px.length)
    palette[i * 3] = Math.round(rSum / n)
    palette[i * 3 + 1] = Math.round(gSum / n)
    palette[i * 3 + 2] = Math.round(bSum / n)
  }
  return palette
}

function quantizeFrame(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelCount: number,
  palette: Uint8Array,
  colorCount: number,
  transparentIdx: number | null,
  lookupCache: Int16Array
): Uint8Array {
  const indices = new Uint8Array(pixelCount)
  for (let p = 0; p < pixelCount; p++) {
    const o = p * 4
    if (transparentIdx !== null && (rgba[o + 3] ?? 255) < 128) {
      indices[p] = transparentIdx
      continue
    }
    const r = rgba[o]!
    const g = rgba[o + 1]!
    const b = rgba[o + 2]!
    // 5-bit RGB 查找缓存（32768 项）加速多帧同色映射
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    const cached = lookupCache[key]!
    if (cached >= 0) {
      indices[p] = cached
      continue
    }
    let bestIdx = 0
    let bestDist = 0x7fffffff
    for (let i = 0; i < colorCount; i++) {
      const dr = r - palette[i * 3]!
      const dg = g - palette[i * 3 + 1]!
      const db = b - palette[i * 3 + 2]!
      const dist = dr * dr + dg * dg + db * db
      if (dist < bestDist) {
        bestDist = dist
        bestIdx = i
        if (dist === 0) break
      }
    }
    lookupCache[key] = bestIdx
    indices[p] = bestIdx
  }
  return indices
}

function encodeLzw(indices: Uint8Array, minCodeSize = 8): Uint8Array {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  const maxTableSize = 4096

  // 用平坦 Int32Array 哈希表存 LZW 字典，零对象 GC 压力
  const hashSize = 8192
  const hashKeys = new Int32Array(hashSize).fill(-1)
  const hashVals = new Int16Array(hashSize)

  const out: number[] = [minCodeSize]
  const subBlock = new Uint8Array(255)
  let subLen = 0
  let bitBuf = 0
  let bitCount = 0

  const flushSubBlock = () => {
    if (subLen === 0) return
    out.push(subLen)
    for (let i = 0; i < subLen; i++) out.push(subBlock[i]!)
    subLen = 0
  }

  const writeCode = (code: number, size: number) => {
    bitBuf |= code << bitCount
    bitCount += size
    while (bitCount >= 8) {
      subBlock[subLen++] = bitBuf & 0xff
      if (subLen === 255) flushSubBlock()
      bitBuf >>= 8
      bitCount -= 8
    }
  }

  let nextCode = eoiCode + 1
  let codeSize = minCodeSize + 1
  const resetTable = () => {
    hashKeys.fill(-1)
    nextCode = eoiCode + 1
    codeSize = minCodeSize + 1
  }

  writeCode(clearCode, codeSize)
  if (indices.length > 0) {
    let prefix = indices[0]!
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]!
      const combined = (prefix << 8) | k
      let slot = ((combined * 2654435761) >>> 19) & (hashSize - 1)
      let found = -1
      while (hashKeys[slot] !== -1) {
        if (hashKeys[slot] === combined) {
          found = hashVals[slot]!
          break
        }
        slot = (slot + 1) & (hashSize - 1)
      }
      if (found >= 0) {
        prefix = found
      } else {
        writeCode(prefix, codeSize)
        if (nextCode < maxTableSize) {
          hashKeys[slot] = combined
          hashVals[slot] = nextCode++
          if (nextCode > 1 << codeSize && codeSize < 12) {
            codeSize += 1
          }
        } else {
          writeCode(clearCode, codeSize)
          resetTable()
        }
        prefix = k
      }
    }
    writeCode(prefix, codeSize)
  }
  writeCode(eoiCode, codeSize)
  if (bitCount > 0) {
    subBlock[subLen++] = bitBuf & 0xff
  }
  flushSubBlock()
  out.push(0) // Block Terminator
  return new Uint8Array(out)
}

export function encodeAnimatedGif(
  frames: readonly GifFrameInput[],
  options?: { loop?: number; transparent?: boolean }
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('至少需要 1 帧画面才能编码 GIF')
  }
  const width = Math.max(1, Math.min(4096, Math.round(frames[0]!.width)))
  const height = Math.max(1, Math.min(4096, Math.round(frames[0]!.height)))
  const transparent = Boolean(options?.transparent)
  const transparentIdx = transparent ? 255 : null
  const activeColorCount = transparent ? 255 : 256
  const loop = Math.max(0, Math.min(65535, Math.round(options?.loop ?? 0)))

  const palette = buildAdaptivePalette(frames, activeColorCount)
  const lookupCache = new Int16Array(32768).fill(-1)

  const chunks: Uint8Array[] = []
  // 1. GIF89a Header + Logical Screen Descriptor (256-color Global Color Table)
  const header = new Uint8Array(13)
  header.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0) // "GIF89a"
  header[6] = width & 0xff
  header[7] = (width >> 8) & 0xff
  header[8] = height & 0xff
  header[9] = (height >> 8) & 0xff
  header[10] = 0xf7 // GCT flag=1, color res=7, sort=0, size=7 (256 colors)
  header[11] = transparentIdx ?? 0
  header[12] = 0
  chunks.push(header, palette)

  // 2. Netscape 2.0 Application Extension (无限循环)
  if (frames.length > 1) {
    const netscape = new Uint8Array([
      0x21, 0xff, 0x0b,
      0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, // NETSCAPE2.0
      0x03, 0x01,
      loop & 0xff,
      (loop >> 8) & 0xff,
      0x00,
    ])
    chunks.push(netscape)
  }

  // 3. Per-frame Graphic Control Extension + Image Descriptor + LZW Data
  for (const frame of frames) {
    const fw = Math.min(width, frame.width)
    const fh = Math.min(height, frame.height)
    const delayCs = Math.max(2, Math.min(65535, Math.round(frame.delayCs ?? 14)))
    // disposal=2 (restore to background) 防止透明帧叠影残影
    const gceFlags = (2 << 2) | (transparent ? 0x01 : 0x00)
    const gce = new Uint8Array([
      0x21, 0xf9, 0x04,
      gceFlags,
      delayCs & 0xff,
      (delayCs >> 8) & 0xff,
      transparentIdx ?? 0,
      0x00,
    ])
    const desc = new Uint8Array([
      0x2c,
      0, 0, 0, 0,
      fw & 0xff,
      (fw >> 8) & 0xff,
      fh & 0xff,
      (fh >> 8) & 0xff,
      0x00, // no local color table, non-interlaced
    ])
    const indexed = quantizeFrame(
      frame.rgba,
      fw * fh,
      palette,
      activeColorCount,
      transparentIdx,
      lookupCache
    )
    const lzw = encodeLzw(indexed, 8)
    chunks.push(gce, desc, lzw)
  }

  // 4. GIF Trailer
  chunks.push(new Uint8Array([0x3b]))

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0)
  const result = new Uint8Array(totalLen)
  let offset = 0
  for (const c of chunks) {
    result.set(c, offset)
    offset += c.byteLength
  }
  return result
}

export function encodeCanvasesToGifBlob(
  canvases: readonly HTMLCanvasElement[],
  options: { fps: number; transparent?: boolean; maxSide?: number }
): Blob {
  if (canvases.length === 0) {
    throw new Error('没有可导出的动画帧')
  }
  const maxSide = options.maxSide ?? 480
  const first = canvases[0]!
  const scale = Math.min(1, maxSide / Math.max(1, first.width, first.height))
  const w = Math.max(32, Math.round(first.width * scale))
  const h = Math.max(32, Math.round(first.height * scale))
  const delayCs = Math.max(3, Math.round(100 / Math.max(1, Math.min(30, options.fps))))

  const scratch = document.createElement('canvas')
  scratch.width = w
  scratch.height = h
  const ctx = scratch.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('浏览器不支持 Canvas 编码')

  const frames: GifFrameInput[] = canvases.map((src) => {
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(src, 0, 0, w, h)
    const imgData = ctx.getImageData(0, 0, w, h)
    return {
      rgba: imgData.data,
      width: w,
      height: h,
      delayCs,
    }
  })

  const bytes = encodeAnimatedGif(frames, {
    loop: 0,
    transparent: options.transparent,
  })
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Blob([copy], { type: 'image/gif' })
}
