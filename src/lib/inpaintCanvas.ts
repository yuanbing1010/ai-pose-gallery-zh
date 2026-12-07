import { uploadReferenceFileApi } from '@/lib/apiClient'
import type { LocalEditPayload, LocalEditPinPayload } from '../../shared/studio'

export const INPAINT_CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥'] as const
export const INPAINT_MAX_PINS = 6

export interface InpaintStrokePath {
  mode: 'brush' | 'erase'
  size: number
  points: Array<{ x: number; y: number }>
}

export interface InpaintEditPin {
  id: string
  /** 相对图像宽高的归一化坐标 (0..1) */
  nx: number
  ny: number
  note: string
}

export interface InpaintUndoSnapshot {
  strokes: InpaintStrokePath[]
  pins: InpaintEditPin[]
}

/** 面向用户的干净自然语言局部修改摘要（不含“涂抹区域修改：…，其余区域保持一致”等机器前缀） */
export function buildCleanLocalEditSummary(params: {
  pins: ReadonlyArray<{ note: string }>
  brushInstruction: string
}): string {
  const pinLines = params.pins
    .map((p, idx) => ({
      badge: INPAINT_CIRCLED_NUMS[idx] || `#${idx + 1}`,
      note: p.note.trim(),
    }))
    .filter((item) => item.note.length > 0)
    .map((item) => `${item.badge}${item.note}`)

  const cleanBrush = params.brushInstruction.trim()
  const parts: string[] = []
  if (pinLines.length > 0) parts.push(pinLines.join('；'))
  if (cleanBrush) parts.push(cleanBrush)
  return parts.join('；')
}

let sharedAlphaProbeCanvas: HTMLCanvasElement | null = null
let sharedAlphaProbeCtx: CanvasRenderingContext2D | null = null

export function checkMaskCanvasHasAlpha(canvas: HTMLCanvasElement | null): boolean {
  if (!canvas || canvas.width === 0 || canvas.height === 0) return false
  if (!sharedAlphaProbeCanvas) {
    sharedAlphaProbeCanvas = document.createElement('canvas')
    sharedAlphaProbeCanvas.width = 96
    sharedAlphaProbeCanvas.height = 96
    sharedAlphaProbeCtx = sharedAlphaProbeCanvas.getContext('2d', { willReadFrequently: true })
  }
  const pctx = sharedAlphaProbeCtx
  if (!pctx) return false
  pctx.clearRect(0, 0, 96, 96)
  pctx.drawImage(canvas, 0, 0, 96, 96)
  const data = pctx.getImageData(0, 0, 96, 96).data
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 4) return true
  }
  return false
}

function drawSingleInpaintStroke(
  ctx: CanvasRenderingContext2D,
  s: InpaintStrokePath
): void {
  if (s.points.length === 0) return
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.globalCompositeOperation = s.mode === 'erase' ? 'destination-out' : 'source-over'
  ctx.strokeStyle = 'rgba(217, 56, 30, 0.50)'
  ctx.fillStyle = 'rgba(217, 56, 30, 0.50)'
  ctx.lineWidth = s.size

  if (s.points.length === 1) {
    ctx.beginPath()
    ctx.arc(s.points[0].x, s.points[0].y, s.size / 2, 0, Math.PI * 2)
    ctx.fill()
  } else {
    ctx.beginPath()
    ctx.moveTo(s.points[0].x, s.points[0].y)
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo(s.points[i].x, s.points[i].y)
    }
    ctx.stroke()
  }
  ctx.restore()
}

export function redrawInpaintMaskCanvas(
  canvas: HTMLCanvasElement | null,
  strokes: ReadonlyArray<InpaintStrokePath>
): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (const s of strokes) {
    drawSingleInpaintStroke(ctx, s)
  }
}

/** 抓取已提交历史蒙版的离屏快照，供涂抹过程 O(1) 增量叠加当前笔触（避免 4K 每帧重放全部历史笔触） */
export function snapshotInpaintMaskCanvas(
  source: HTMLCanvasElement | null,
  targetSnapshot: HTMLCanvasElement | null
): HTMLCanvasElement | null {
  if (!source || source.width === 0 || source.height === 0) return targetSnapshot
  const snap = targetSnapshot ?? document.createElement('canvas')
  if (snap.width !== source.width || snap.height !== source.height) {
    snap.width = source.width
    snap.height = source.height
  }
  const sctx = snap.getContext('2d')
  if (!sctx) return snap
  sctx.clearRect(0, 0, snap.width, snap.height)
  sctx.drawImage(source, 0, 0)
  return snap
}

/** 基于已提交快照 O(1) 叠加单条正在绘制的笔触（完整保留半透明叠加与 destination-out 擦除语义） */
export function redrawInpaintMaskFromSnapshot(
  canvas: HTMLCanvasElement | null,
  snapshot: HTMLCanvasElement | null,
  activeStroke: InpaintStrokePath
): void {
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (snapshot && snapshot.width === canvas.width && snapshot.height === canvas.height) {
    ctx.drawImage(snapshot, 0, 0)
  }
  drawSingleInpaintStroke(ctx, activeStroke)
}

/**
 * 合成干净的视觉位置引导图（供多模态模型精准定位；严禁添加左上角文字水印，杜绝模型将提示条抄进成图）。
 */
export async function renderAnnotatedGuideBlob(params: {
  imgEl: HTMLImageElement
  maskCanvas: HTMLCanvasElement | null
  hasVisibleMask: boolean
  pins: ReadonlyArray<InpaintEditPin>
}): Promise<Blob | null> {
  const { imgEl, maskCanvas, hasVisibleMask, pins } = params
  if (!imgEl.complete || imgEl.naturalWidth === 0) {
    throw new Error('原图尚未加载完成，请稍后重试')
  }
  if (!hasVisibleMask && pins.length === 0) return null

  const natW = imgEl.naturalWidth
  const natH = imgEl.naturalHeight
  const maxEdge = 1280
  const ratio = Math.min(1, maxEdge / Math.max(natW, natH))
  const outW = Math.max(64, Math.round(natW * ratio))
  const outH = Math.max(64, Math.round(natH * ratio))

  const offscreen = document.createElement('canvas')
  offscreen.width = outW
  offscreen.height = outH
  const ctx = offscreen.getContext('2d')
  if (!ctx) return null

  ctx.drawImage(imgEl, 0, 0, outW, outH)

  if (maskCanvas && hasVisibleMask && maskCanvas.width > 0 && maskCanvas.height > 0) {
    ctx.save()
    ctx.globalAlpha = 0.82
    ctx.drawImage(maskCanvas, 0, 0, outW, outH)
    ctx.restore()
  }

  // 绘制干净的高对比度编号图钉（与提交给后端的 normalizedPins 口径一致，忽略空备注图钉）
  const activePins = pins
    .map((pin, idx) => ({ pin, number: idx + 1 }))
    .filter(({ pin }) => pin.note.trim().length > 0)
  if (activePins.length > 0) {
    const r = Math.max(15, Math.round(Math.min(outW, outH) * 0.025))
    activePins.forEach(({ pin, number }) => {
      const px = pin.nx * outW
      const py = pin.ny * outH

      ctx.save()
      ctx.beginPath()
      ctx.arc(px, py, r + 3.5, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
      ctx.fill()

      ctx.beginPath()
      ctx.arc(px, py, r, 0, Math.PI * 2)
      ctx.fillStyle = '#D9381E'
      ctx.fill()

      ctx.fillStyle = '#FFFFFF'
      ctx.font = `700 ${Math.round(r * 1.15)}px "JetBrains Mono", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(String(number), px, py + 1)
      ctx.restore()
    })
  }

  return new Promise((resolve) => {
    offscreen.toBlob((blob) => resolve(blob), 'image/png')
  })
}

/**
 * 导出 OpenAI `/v1/images/edits` 兼容的标准透明通道 PNG Mask：
 * - 与原图 naturalWidth × naturalHeight 1:1 精确对齐（避免上游报错维度不匹配）
 * - 保留区：完全不透明（alpha = 255）
 * - 待修改涂抹区：完全透明（alpha = 0）
 */
export async function renderNativeAlphaMaskBlob(params: {
  imgEl: HTMLImageElement
  maskCanvas: HTMLCanvasElement | null
  hasVisibleMask: boolean
}): Promise<Blob | null> {
  const { imgEl, maskCanvas, hasVisibleMask } = params
  if (
    !hasVisibleMask ||
    !maskCanvas ||
    maskCanvas.width === 0 ||
    maskCanvas.height === 0 ||
    !imgEl.complete ||
    imgEl.naturalWidth === 0 ||
    imgEl.naturalHeight === 0
  ) {
    return null
  }

  const outW = imgEl.naturalWidth
  const outH = imgEl.naturalHeight
  const offscreen = document.createElement('canvas')
  offscreen.width = outW
  offscreen.height = outH
  const ctx = offscreen.getContext('2d')
  if (!ctx) return null

  // 全不透明底色，再用 destination-out 抠出全透明编辑洞
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, outW, outH)

  // 将半透明红色笔触二值化为实心不透明遮罩后一次性抠空，确保编辑区 alpha=0 而非半透明
  const alphaPunch = document.createElement('canvas')
  alphaPunch.width = outW
  alphaPunch.height = outH
  const pctx = alphaPunch.getContext('2d', { willReadFrequently: true })
  if (!pctx) return null
  pctx.drawImage(maskCanvas, 0, 0, outW, outH)
  const imgData = pctx.getImageData(0, 0, outW, outH)
  const data = imgData.data
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 16) {
      data[i] = 0
      data[i + 1] = 0
      data[i + 2] = 0
      data[i + 3] = 255
    } else {
      data[i + 3] = 0
    }
  }
  pctx.putImageData(imgData, 0, 0)

  ctx.globalCompositeOperation = 'destination-out'
  ctx.drawImage(alphaPunch, 0, 0, outW, outH)
  alphaPunch.width = 0
  alphaPunch.height = 0

  return new Promise((resolve) => {
    offscreen.toBlob((blob) => {
      offscreen.width = 0
      offscreen.height = 0
      resolve(blob)
    }, 'image/png')
  })
}

export async function prepareLocalEditPayload(params: {
  sourceUrl: string
  imgEl: HTMLImageElement
  maskCanvas: HTMLCanvasElement | null
  hasVisibleMask: boolean
  pins: ReadonlyArray<InpaintEditPin>
  instruction: string
}): Promise<LocalEditPayload> {
  const { sourceUrl, imgEl, maskCanvas, hasVisibleMask, pins, instruction } = params
  const natW = imgEl.naturalWidth || 1024
  const natH = imgEl.naturalHeight || 1024
  const sourceR2Key = sourceUrl.startsWith('/api/files/')
    ? sourceUrl.slice('/api/files/'.length)
    : undefined

  // 纯涂抹且无图钉时同时生成原生透明通道 Mask，支持 OpenAI /images/edits 像素级锁定
  const shouldExportAlphaMask = hasVisibleMask && pins.length === 0
  const [guideBlob, alphaMaskBlob] = await Promise.all([
    renderAnnotatedGuideBlob({ imgEl, maskCanvas, hasVisibleMask, pins }),
    shouldExportAlphaMask
      ? renderNativeAlphaMaskBlob({ imgEl, maskCanvas, hasVisibleMask })
      : Promise.resolve(null),
  ])

  const stamp = Date.now()
  const [uploadedGuide, uploadedAlphaMask] = await Promise.all([
    guideBlob
      ? uploadReferenceFileApi({
          file: guideBlob,
          filename: `inpaint-guide-${stamp}.png`,
          purpose: 'extra',
          width: natW,
          height: natH,
        })
      : Promise.resolve(null),
    alphaMaskBlob
      ? uploadReferenceFileApi({
          file: alphaMaskBlob,
          filename: `inpaint-mask-${stamp}.png`,
          purpose: 'extra',
          width: natW,
          height: natH,
        })
      : Promise.resolve(null),
  ])

  const normalizedPins: LocalEditPinPayload[] = pins
    .map((p, idx) => ({
      index: idx + 1,
      nx: Number(p.nx.toFixed(4)),
      ny: Number(p.ny.toFixed(4)),
      note: p.note.trim(),
    }))
    .filter((p) => p.note.length > 0)

  return {
    sourceUrl,
    ...(sourceR2Key ? { sourceR2Key } : {}),
    ...(uploadedGuide ? { guideUrl: uploadedGuide.url, guideR2Key: uploadedGuide.r2Key } : {}),
    ...(uploadedAlphaMask ? { alphaMaskR2Key: uploadedAlphaMask.r2Key } : {}),
    instruction: instruction.trim(),
    ...(normalizedPins.length > 0 ? { pins: normalizedPins } : {}),
    hasMaskStrokes: hasVisibleMask,
  }
}
