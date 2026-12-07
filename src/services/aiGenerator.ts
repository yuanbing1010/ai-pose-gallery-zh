import type { PoseSanitizeConfig, RecipeState } from '@/types/gallery'
import { referenceImageUrl } from '@/lib/recipeImages'
import { buildStitchedPanelLayout } from '../../shared/studio'
export {
  NONE_STYLE_PRESET,
  PROVIDER_META,
  buildRecipePrompt,
  mergeSceneNote,
  sanitizeCloudTextSegment,
  sanitizePoseTitleForCloud,
} from '../../shared/studio'

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.onload = () => {
      const img = new Image()
      img.onload = () => {
        const maxSide = 1024
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
        const c = document.createElement('canvas')
        c.width = Math.round(img.width * scale)
        c.height = Math.round(img.height * scale)
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
        resolve(c.toDataURL('image/png'))
      }
      img.onerror = () => reject(new Error('解析图片失败'))
      img.src = reader.result as string
    }
    reader.readAsDataURL(file)
  })
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, b64] = dataUrl.split(',')
  const mime = head.match(/:(.*?);/)?.[1] || 'image/png'
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

/** 上传前将超大参考图压缩至长边 1440px JPEG，降低上游生图超时率 */
export async function compressReferenceBlob(
  blob: Blob,
  filename: string
): Promise<{ file: Blob; filename: string; width?: number; height?: number }> {
  if (blob.size <= 600 * 1024 && blob.type === 'image/jpeg') {
    return { file: blob, filename }
  }
  const objUrl = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片解码失败'))
      el.src = objUrl
    })
    const maxEdge = 1440
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
    const w = Math.max(64, Math.round((img.naturalWidth || 1024) * scale))
    const h = Math.max(64, Math.round((img.naturalHeight || 1024) * scale))
    if (scale === 1 && blob.size <= 600 * 1024) {
      return { file: blob, filename, width: w, height: h }
    }
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return { file: blob, filename, width: w, height: h }
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    )
    if (!compressed || compressed.size >= blob.size) {
      return { file: blob, filename, width: img.naturalWidth || w, height: img.naturalHeight || h }
    }
    const nextName = filename.replace(/\.[^.]+$/, '') + '.jpg'
    return { file: compressed, filename: nextName, width: w, height: h }
  } catch {
    return { file: blob, filename }
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`加载图片失败: ${src}`))
    img.src = referenceImageUrl(src)
  })
}

export async function stitchRecipeCanvas(
  recipe: RecipeState,
  options?: { sanitizeForCloud?: boolean; poseSanitize?: Partial<PoseSanitizeConfig> | null }
): Promise<string> {
  const panels = buildStitchedPanelLayout(recipe, options)

  if (!panels.length) {
    throw new Error('请至少选择或上传 1 张参考图')
  }

  const imgs = await Promise.all(panels.map((p) => loadImage(p.src)))
  const cardW = 512
  const cardH = 680
  const pad = 16
  const headH = 58
  const canvas = document.createElement('canvas')
  canvas.width = panels.length * cardW + (panels.length + 1) * pad
  canvas.height = cardH + headH + pad * 2
  const ctx = canvas.getContext('2d')!

  ctx.fillStyle = '#111318'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  imgs.forEach((img, i) => {
    const x = pad + i * (cardW + pad)
    const y = pad
    ctx.fillStyle = '#1e222b'
    ctx.fillRect(x, y, cardW, cardH + headH)
    ctx.fillStyle = '#f4f5f7'
    ctx.fillRect(x, y + headH, cardW, cardH)

    const scale = Math.min(cardW / img.width, cardH / img.height)
    const dw = img.width * scale
    const dh = img.height * scale
    ctx.drawImage(img, x + (cardW - dw) / 2, y + headH + (cardH - dh) / 2, dw, dh)

    ctx.fillStyle = '#d4d4d8'
    ctx.font = '700 14px Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(panels[i].canvasTag, x + 14, y + 23)

    ctx.fillStyle = '#ffffff'
    ctx.font = '600 14px Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.fillText(panels[i].canvasSub.slice(0, 28), x + 14, y + 45)
  })

  return canvas.toDataURL('image/jpeg', 0.92)
}
