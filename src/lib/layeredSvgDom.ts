import { sanitizeLayeredSvg } from '../../shared/svgSanitizer'

export interface EditableSvgTextSnapshot {
  index: number
  text: string
  fill: string
  baseFontSize: number
  fontSizeScale: number
  fontId: string
  dx: number
  dy: number
  baseTransform: string
}

export const SVG_FONT_OPTIONS: ReadonlyArray<{ id: string; label: string; family: string }> = [
  { id: 'inherit', label: '原字体', family: '' },
  {
    id: 'sans',
    label: '黑体',
    family: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  },
  {
    id: 'round',
    label: '圆体',
    family: '"Hiragino Maru Gothic ProN", "Yuanti SC", "PingFang SC", sans-serif',
  },
  { id: 'kai', label: '楷体', family: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
  { id: 'serif', label: '宋体', family: '"Songti SC", "STSong", "Noto Serif SC", serif' },
]

export const SVG_COLOR_SWATCHES = [
  '#FFFFFF',
  '#18181B',
  '#D9381E',
  '#E5A918',
  '#19857B',
  '#F5EFE6',
] as const

export function normalizeSvgColor(raw: string): string {
  const trimmed = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase()
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
  }
  return '#18181B'
}

export function parseEditableSvgTextSnapshots(safeSvg: string): EditableSvgTextSnapshot[] {
  if (!safeSvg || typeof DOMParser === 'undefined') return []
  const parsed = new DOMParser().parseFromString(safeSvg, 'image/svg+xml')
  const root = parsed.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg') return []
  const textNodes = Array.from(root.querySelectorAll('text'))
  return textNodes.map((node, idx) => ({
    index: idx,
    text: (node.textContent || '').trim(),
    fill: normalizeSvgColor(node.getAttribute('fill') || '#18181B'),
    baseFontSize: Number.parseFloat(node.getAttribute('font-size') || '36') || 36,
    fontSizeScale: 100,
    fontId: 'inherit',
    dx: 0,
    dy: 0,
    baseTransform: node.getAttribute('transform') || '',
  }))
}

export function triggerSvgBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

/**
 * 为已挂载的活字 SVG 文本节点绑定画布内鼠标/触控直接拖拽（按 viewBox 坐标换算，60fps 同步 dx/dy）。
 */
export function attachSvgTextPointerDrag(
  svgEl: SVGSVGElement,
  textNodes: SVGTextElement[],
  options: {
    getCurrentOffset: (index: number) => { dx: number; dy: number }
    onSelect: (index: number) => void
    onMove: (index: number, dx: number, dy: number) => void
  }
): () => void {
  const cleanups: Array<() => void> = []

  const getScale = () => {
    const rect = svgEl.getBoundingClientRect()
    const vb = svgEl.viewBox?.baseVal
    const vbW = vb && vb.width > 0 ? vb.width : Number(svgEl.getAttribute('width')) || rect.width || 1000
    const vbH = vb && vb.height > 0 ? vb.height : Number(svgEl.getAttribute('height')) || rect.height || 1000
    return {
      sx: rect.width > 0 ? vbW / rect.width : 1,
      sy: rect.height > 0 ? vbH / rect.height : 1,
    }
  }

  textNodes.forEach((node, idx) => {
    node.style.cursor = 'grab'
    node.style.userSelect = 'none'
    node.style.touchAction = 'none'

    let dragging = false
    let startClientX = 0
    let startClientY = 0
    let baseDx = 0
    let baseDy = 0

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      e.stopPropagation()
      e.preventDefault()
      options.onSelect(idx)
      dragging = true
      startClientX = e.clientX
      startClientY = e.clientY
      const cur = options.getCurrentOffset(idx)
      baseDx = cur.dx
      baseDy = cur.dy
      node.style.cursor = 'grabbing'
      try {
        node.setPointerCapture(e.pointerId)
      } catch {
        // ignore pointer capture issues on synthetic events
      }
    }

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return
      e.stopPropagation()
      const { sx, sy } = getScale()
      const nextDx = Math.round(Math.max(-600, Math.min(600, baseDx + (e.clientX - startClientX) * sx)))
      const nextDy = Math.round(Math.max(-600, Math.min(600, baseDy + (e.clientY - startClientY) * sy)))
      options.onMove(idx, nextDx, nextDy)
    }

    const endDrag = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      node.style.cursor = 'grab'
      try {
        if (node.hasPointerCapture(e.pointerId)) {
          node.releasePointerCapture(e.pointerId)
        }
      } catch {
        // ignore
      }
    }

    node.addEventListener('pointerdown', onPointerDown)
    node.addEventListener('pointermove', onPointerMove)
    node.addEventListener('pointerup', endDrag)
    node.addEventListener('pointercancel', endDrag)

    cleanups.push(() => {
      node.removeEventListener('pointerdown', onPointerDown)
      node.removeEventListener('pointermove', onPointerMove)
      node.removeEventListener('pointerup', endDrag)
      node.removeEventListener('pointercancel', endDrag)
    })
  })

  return () => {
    cleanups.forEach((fn) => fn())
  }
}

export function serializeCleanSvg(svgEl: SVGSVGElement): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  clone.removeAttribute('style')
  clone.querySelectorAll('[data-svg-active]').forEach((el) => {
    el.removeAttribute('data-svg-active')
    ;(el as SVGElement).style.outline = ''
  })
  return sanitizeLayeredSvg(new XMLSerializer().serializeToString(clone))
}

export async function renderSvgElementToPngBlob(svgEl: SVGSVGElement): Promise<Blob> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  clone.removeAttribute('style')
  clone.querySelectorAll('[data-svg-active]').forEach((el) => {
    el.removeAttribute('data-svg-active')
    ;(el as SVGElement).style.outline = ''
  })
  const viewBox = clone.getAttribute('viewBox')
  let width = 1080
  let height = 1440
  if (viewBox) {
    const nums = viewBox
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (nums.length === 4 && nums[2]! > 0 && nums[3]! > 0) {
      const scale = Math.min(2048 / Math.max(nums[2]!, nums[3]!), 2)
      width = Math.max(512, Math.round(nums[2]! * scale))
      height = Math.max(512, Math.round(nums[3]! * scale))
    }
  }
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  const xml = new XMLSerializer().serializeToString(clone)
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' })
  const blobUrl = URL.createObjectURL(svgBlob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('SVG 渲染导出失败'))
      el.src = blobUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持 Canvas 导出')
    ctx.drawImage(img, 0, 0, width, height)
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    )
    if (!pngBlob) throw new Error('PNG 编码失败')
    return pngBlob
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}
