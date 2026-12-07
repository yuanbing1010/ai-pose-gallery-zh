import type { LocalEditPayload, PoseSanitizeConfig, RecipeState } from '@/types/gallery'
import { poseImagePath, referenceImageUrl } from '@/lib/recipeImages'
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
    const objUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        const maxSide = 1024
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1))
        const c = document.createElement('canvas')
        c.width = Math.max(1, Math.round(img.width * scale))
        c.height = Math.max(1, Math.round(img.height * scale))
        const ctx = c.getContext('2d')!
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, c.width, c.height)
        ctx.drawImage(img, 0, 0, c.width, c.height)
        const dataUrl = c.toDataURL('image/jpeg', 0.88)
        c.width = 0
        c.height = 0
        resolve(dataUrl)
      } catch {
        reject(new Error('解析图片失败'))
      } finally {
        URL.revokeObjectURL(objUrl)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(objUrl)
      reject(new Error('解析图片失败'))
    }
    img.src = objUrl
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
    canvas.width = 0
    canvas.height = 0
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
  options?: {
    sanitizeForCloud?: boolean
    poseSanitize?: Partial<PoseSanitizeConfig> | null
    maxWidth?: number
    maxHeight?: number
  }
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

  // 仅当目标模型声明了输入像素上限（如 LongCat Edit 1024×1024、FLUX.2 Klein 1536×1024）时才压缩拼图，无上限模型保持原画质
  const maxStitchW = options?.maxWidth && options.maxWidth > 0 ? options.maxWidth : 0
  const maxStitchH = options?.maxHeight && options.maxHeight > 0 ? options.maxHeight : 0
  if (maxStitchW && maxStitchH && (canvas.width > maxStitchW || canvas.height > maxStitchH)) {
    const scale = Math.min(maxStitchW / canvas.width, maxStitchH / canvas.height)
    const out = document.createElement('canvas')
    out.width = Math.min(maxStitchW, roundDownToMultipleOf8(canvas.width * scale))
    out.height = Math.min(maxStitchH, roundDownToMultipleOf8(canvas.height * scale))
    out.getContext('2d')!.drawImage(canvas, 0, 0, out.width, out.height)
    return out.toDataURL('image/jpeg', 0.9)
  }

  return canvas.toDataURL('image/jpeg', 0.92)
}

function roundDownToMultipleOf8(n: number): number {
  return Math.max(64, Math.floor(n / 8) * 8)
}

type RefUploadFn = (input: {
  file: Blob
  filename: string
  purpose: 'portrait' | 'costume' | 'pose' | 'extra' | 'stitched'
}) => Promise<{ r2Key: string; url: string }>

/** 将超限参考图等比缩放至目标宽高盒内（向下对齐 8 的倍数）；未超限时返回 null 避免重复上传 */
async function resizeImageUrlToMaxBox(
  src: string,
  maxWidth: number,
  maxHeight: number,
  options?: { preserveAlpha?: boolean }
): Promise<{ blob: Blob; width: number; height: number } | null> {
  if (!src || typeof document === 'undefined') return null
  const img = await loadImage(src)
  const nw = img.naturalWidth || img.width
  const nh = img.naturalHeight || img.height
  if (!nw || !nh || (nw <= maxWidth && nh <= maxHeight)) {
    return null
  }
  const scale = Math.min(maxWidth / nw, maxHeight / nh)
  const w = Math.min(maxWidth, roundDownToMultipleOf8(nw * scale))
  const h = Math.min(maxHeight, roundDownToMultipleOf8(nh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  if (!options?.preserveAlpha) {
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
  }
  ctx.drawImage(img, 0, 0, w, h)
  const blob = await new Promise<Blob | null>((resolve) =>
    options?.preserveAlpha
      ? canvas.toBlob((b) => resolve(b), 'image/png')
      : canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
  )
  if (!blob) return null
  return { blob, width: w, height: h }
}

/** 单图尺寸适配：若超出 maxSize 则缩放并暂存 R2，未超限时返回 null */
export async function fitImageUrlToMaxSize(
  src: string,
  maxSize: { width: number; height: number },
  uploadFn: RefUploadFn,
  options: {
    filename: string
    purpose: 'portrait' | 'costume' | 'pose' | 'extra' | 'stitched'
    preserveAlpha?: boolean
  }
): Promise<{ r2Key: string; url: string; width: number; height: number } | null> {
  try {
    const resized = await resizeImageUrlToMaxBox(src, maxSize.width, maxSize.height, {
      preserveAlpha: options.preserveAlpha,
    })
    if (!resized) return null
    const uploaded = await uploadFn({
      file: resized.blob,
      filename: options.filename,
      purpose: options.purpose,
    })
    return {
      r2Key: uploaded.r2Key,
      url: uploaded.url || `/api/files/${uploaded.r2Key}`,
      width: resized.width,
      height: resized.height,
    }
  } catch {
    return null
  }
}

/** 局部改图输入尺寸适配：同步缩放原图、引导图及原生透明蒙版（保留 alpha 通道） */
export async function fitLocalEditImagesToMaxSize(
  localEdit: LocalEditPayload,
  maxSize: { width: number; height: number },
  uploadFn: RefUploadFn
): Promise<LocalEditPayload> {
  const next: LocalEditPayload = { ...localEdit }
  const tasks: Array<Promise<void>> = []

  const sourceSrc = localEdit.sourceR2Key
    ? `/api/files/${localEdit.sourceR2Key}`
    : localEdit.sourceUrl
  if (sourceSrc) {
    tasks.push(
      fitImageUrlToMaxSize(sourceSrc, maxSize, uploadFn, {
        filename: 'local-source-fit.jpg',
        purpose: 'extra',
      }).then((fitted) => {
        if (!fitted) return
        next.sourceR2Key = fitted.r2Key
        next.sourceUrl = fitted.url
      })
    )
  }

  const guideSrc = localEdit.guideR2Key
    ? `/api/files/${localEdit.guideR2Key}`
    : localEdit.guideUrl || ''
  if (guideSrc) {
    tasks.push(
      fitImageUrlToMaxSize(guideSrc, maxSize, uploadFn, {
        filename: 'local-guide-fit.jpg',
        purpose: 'extra',
      }).then((fitted) => {
        if (!fitted) return
        next.guideR2Key = fitted.r2Key
        next.guideUrl = fitted.url
      })
    )
  }

  if (localEdit.alphaMaskR2Key) {
    tasks.push(
      fitImageUrlToMaxSize(`/api/files/${localEdit.alphaMaskR2Key}`, maxSize, uploadFn, {
        filename: 'local-mask-fit.png',
        purpose: 'extra',
        preserveAlpha: true,
      }).then((fitted) => {
        if (!fitted) return
        next.alphaMaskR2Key = fitted.r2Key
      })
    )
  }

  if (tasks.length > 0) {
    await Promise.all(tasks)
  }
  return next
}

/** 若目标模型存在单图最大像素上限（如 MoArk 1024×1024），自动等比缩放超限参考图并暂存 R2，不改动原配方对象 */
export async function fitRecipeImagesToMaxSize(
  recipe: RecipeState,
  maxSize: { width: number; height: number },
  uploadFn: RefUploadFn
): Promise<RecipeState> {
  const { width: maxW, height: maxH } = maxSize
  const next: RecipeState = {
    portrait: recipe.portrait,
    costume: recipe.costume,
    pose: recipe.pose,
    ...(recipe.extraImages ? { extraImages: [...recipe.extraImages] } : {}),
  }

  const tasks: Array<Promise<void>> = []

  if (recipe.pose) {
    const poseItem = recipe.pose
    const poseSrc = poseItem.r2Key ? `/api/files/${poseItem.r2Key}` : poseImagePath(poseItem)
    tasks.push(
      resizeImageUrlToMaxBox(poseSrc, maxW, maxH)
        .then(async (resized) => {
          if (!resized) return
          const uploaded = await uploadFn({
            file: resized.blob,
            filename: 'pose-fit.jpg',
            purpose: 'pose',
          })
          const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
          next.pose = {
            ...poseItem,
            source: 'upload',
            useDepth: false,
            r2Key: uploaded.r2Key,
            原图: resolvedUrl,
            缩略图: resolvedUrl,
          }
        })
        .catch(() => {})
    )
  }

  if (recipe.costume) {
    const costumeItem = recipe.costume
    const activeView = costumeItem.selectedView
      ? costumeItem.views?.find((v) => v.id === costumeItem.selectedView)
      : undefined
    const costumeSrc = costumeItem.r2Key
      ? `/api/files/${costumeItem.r2Key}`
      : activeView?.原图 || costumeItem.预览图 || costumeItem.原图 || costumeItem.缩略图
    tasks.push(
      resizeImageUrlToMaxBox(costumeSrc, maxW, maxH)
        .then(async (resized) => {
          if (!resized) return
          const uploaded = await uploadFn({
            file: resized.blob,
            filename: 'costume-fit.jpg',
            purpose: 'costume',
          })
          const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
          next.costume = {
            ...costumeItem,
            source: 'upload',
            r2Key: uploaded.r2Key,
            views: undefined,
            selectedView: undefined,
            原图: resolvedUrl,
            预览图: resolvedUrl,
            缩略图: resolvedUrl,
          }
        })
        .catch(() => {})
    )
  }

  if (recipe.portrait) {
    const portraitItem = recipe.portrait
    const portraitSrc = portraitItem.r2Key
      ? `/api/files/${portraitItem.r2Key}`
      : portraitItem.原图 || portraitItem.缩略图
    tasks.push(
      resizeImageUrlToMaxBox(portraitSrc, maxW, maxH)
        .then(async (resized) => {
          if (!resized) return
          const uploaded = await uploadFn({
            file: resized.blob,
            filename: 'portrait-fit.jpg',
            purpose: 'portrait',
          })
          const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
          next.portrait = {
            ...portraitItem,
            source: 'upload',
            r2Key: uploaded.r2Key,
            宽: resized.width,
            高: resized.height,
            字节数: resized.blob.size,
            原图: resolvedUrl,
            缩略图: resolvedUrl,
          }
        })
        .catch(() => {})
    )
  }

  if (next.extraImages && next.extraImages.length > 0) {
    const extras = next.extraImages
    extras.forEach((extra, idx) => {
      const extraSrc = extra.r2Key ? `/api/files/${extra.r2Key}` : extra.url
      tasks.push(
        resizeImageUrlToMaxBox(extraSrc, maxW, maxH)
          .then(async (resized) => {
            if (!resized) return
            const uploaded = await uploadFn({
              file: resized.blob,
              filename: `ref-fit-${idx + 1}.jpg`,
              purpose: 'extra',
            })
            const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
            extras[idx] = {
              ...extra,
              r2Key: uploaded.r2Key,
              url: resolvedUrl,
            }
          })
          .catch(() => {})
      )
    })
  }

  if (tasks.length > 0) {
    await Promise.all(tasks)
  }
  return next
}
