import { uploadReferenceFileApi } from '@/lib/apiClient'
import type {
  LocalEditArrowPayload,
  LocalEditPayload,
  LocalEditPinPayload,
} from '../../shared/studio'

export const INPAINT_CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥'] as const
export const INPAINT_MAX_PINS = 6
export const INPAINT_MAX_ARROWS = 4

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

export interface InpaintMoveArrow {
  id: string
  fromNx: number
  fromNy: number
  toNx: number
  toNy: number
}

export interface InpaintUndoSnapshot {
  strokes: InpaintStrokePath[]
  pins: InpaintEditPin[]
  arrows?: InpaintMoveArrow[]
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
export function renderAnnotatedGuideBlob(params: {
  imgEl: HTMLImageElement
  maskCanvas: HTMLCanvasElement | null
  hasVisibleMask: boolean
  pins: ReadonlyArray<InpaintEditPin>
  arrows?: ReadonlyArray<InpaintMoveArrow>
}): Promise<Blob | null> {
  const { imgEl, maskCanvas, hasVisibleMask, pins, arrows = [] } = params
  if (!imgEl.complete || imgEl.naturalWidth === 0) {
    throw new Error('原图尚未加载完成，请稍后重试')
  }
  if (!hasVisibleMask && pins.length === 0 && arrows.length === 0) return Promise.resolve(null)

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
  if (!ctx) return Promise.resolve(null)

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

  // 绘制高对比度蓝色虚线移位箭头（起点圆圈 + 虚线连杆 + 实心箭头，供模型精准识别搬移起点与落点）
  if (arrows.length > 0) {
    const unit = Math.max(4, Math.round(Math.min(outW, outH) * 0.007))
    arrows.forEach((arrow) => {
      const x1 = arrow.fromNx * outW
      const y1 = arrow.fromNy * outH
      const x2 = arrow.toNx * outW
      const y2 = arrow.toNy * outH
      const angle = Math.atan2(y2 - y1, x2 - x1)
      const headLen = Math.max(18, unit * 3.8)

      ctx.save()
      // 白色外描边增强深/浅底对比
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
      ctx.lineWidth = unit + 5
      ctx.setLineDash([unit * 2.6, unit * 1.8])
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()

      ctx.strokeStyle = '#2563EB'
      ctx.lineWidth = unit
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.stroke()

      ctx.setLineDash([])
      // 起点定位圈
      ctx.beginPath()
      ctx.arc(x1, y1, unit * 1.6 + 2.5, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)'
      ctx.fill()
      ctx.beginPath()
      ctx.arc(x1, y1, unit * 1.6, 0, Math.PI * 2)
      ctx.fillStyle = '#2563EB'
      ctx.fill()

      // 终点实心箭头
      const ax1 = x2 - headLen * Math.cos(angle - Math.PI / 6)
      const ay1 = y2 - headLen * Math.sin(angle - Math.PI / 6)
      const ax2 = x2 - headLen * Math.cos(angle + Math.PI / 6)
      const ay2 = y2 - headLen * Math.sin(angle + Math.PI / 6)
      ctx.beginPath()
      ctx.moveTo(x2, y2)
      ctx.lineTo(ax1, ay1)
      ctx.lineTo(ax2, ay2)
      ctx.closePath()
      ctx.lineWidth = 4
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
      ctx.stroke()
      ctx.fillStyle = '#2563EB'
      ctx.fill()
      ctx.restore()
    })
  }

  return new Promise((resolve) => {
    offscreen.toBlob((blob) => resolve(blob), 'image/jpeg', 0.88)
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
  if (!ctx) return Promise.resolve(null)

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
  arrows?: ReadonlyArray<InpaintMoveArrow>
  instruction: string
}): Promise<LocalEditPayload> {
  const { sourceUrl, imgEl, maskCanvas, hasVisibleMask, pins, arrows = [], instruction } = params
  const natW = imgEl.naturalWidth || 1024
  const natH = imgEl.naturalHeight || 1024
  const sourceR2Key = sourceUrl.startsWith('/api/files/')
    ? sourceUrl.slice('/api/files/'.length)
    : undefined

  // 纯涂抹且无图钉/移位箭头时同时生成原生透明通道 Mask，支持像素级锁定
  const shouldExportAlphaMask = hasVisibleMask && pins.length === 0 && arrows.length === 0
  const [guideBlob, alphaMaskBlob] = await Promise.all([
    renderAnnotatedGuideBlob({ imgEl, maskCanvas, hasVisibleMask, pins, arrows }),
    shouldExportAlphaMask
      ? renderNativeAlphaMaskBlob({ imgEl, maskCanvas, hasVisibleMask })
      : Promise.resolve(null),
  ])

  const stamp = Date.now()
  const [uploadedGuide, uploadedAlphaMask] = await Promise.all([
    guideBlob
      ? uploadReferenceFileApi({
          file: guideBlob,
          filename: `inpaint-guide-${stamp}.jpg`,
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

  const normalizedArrows: LocalEditArrowPayload[] = arrows.slice(0, INPAINT_MAX_ARROWS).map((a, idx) => ({
    index: idx + 1,
    fromNx: Number(a.fromNx.toFixed(4)),
    fromNy: Number(a.fromNy.toFixed(4)),
    toNx: Number(a.toNx.toFixed(4)),
    toNy: Number(a.toNy.toFixed(4)),
  }))

  return {
    sourceUrl,
    ...(sourceR2Key ? { sourceR2Key } : {}),
    ...(uploadedGuide ? { guideUrl: uploadedGuide.url, guideR2Key: uploadedGuide.r2Key } : {}),
    ...(uploadedAlphaMask ? { alphaMaskR2Key: uploadedAlphaMask.r2Key } : {}),
    instruction: instruction.trim(),
    ...(normalizedPins.length > 0 ? { pins: normalizedPins } : {}),
    ...(normalizedArrows.length > 0 ? { arrows: normalizedArrows } : {}),
    hasMaskStrokes: hasVisibleMask,
  }
}
