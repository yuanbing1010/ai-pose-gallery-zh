import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import {
  CircleAlertIcon,
  DownloadIcon,
  FileCode2Icon,
  ImagePlusIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  SparklesIcon,
  TypeIcon,
  UploadIcon,
  XIcon,
} from 'lucide-react'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { generateLayeredSvgApi, uploadReferenceFileApi } from '@/lib/apiClient'
import { attachSvgTextPointerDrag } from '@/lib/layeredSvgDom'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  STUDIO_ASPECT_RATIOS,
  filterProvidersByCapability,
  getUserEffectiveCreditCost,
  type StudioAspectRatio,
} from '../../../shared/studio'
import { sanitizeLayeredSvg } from '../../../shared/svgSanitizer'

const SVG_FONT_OPTIONS: ReadonlyArray<{ id: string; label: string; family: string }> = [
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

const COLOR_SWATCHES = [
  '#FFFFFF',
  '#18181B',
  '#D9381E',
  '#E5A918',
  '#19857B',
  '#F5EFE6',
] as const

interface EditableTextSnapshot {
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

export interface LayeredSvgSourceRef {
  title?: string
  imageUrl: string
  r2Key?: string
  aspectRatio?: StudioAspectRatio
}

export interface LayeredSvgEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sourceRef?: LayeredSvgSourceRef | null
  initialSvgUrl?: string | null
  onInsertPngToCanvas?: (asset: { title: string; imageUrl: string; r2Key: string }) => void
}

function normalizeColorForInput(raw: string): string {
  const trimmed = raw.trim()
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase()
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1]
    const g = trimmed[2]
    const b = trimmed[3]
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase()
  }
  return '#18181B'
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function renderSvgElementToPngBlob(svgEl: SVGSVGElement): Promise<Blob> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  clone.removeAttribute('style')
  clone.querySelectorAll('[data-svg-active]').forEach((el) => {
    el.removeAttribute('data-svg-active')
    ;(el as SVGElement).style.outline = ''
  })

  const vb = clone.viewBox?.baseVal
  const rawW = vb && vb.width > 0 ? vb.width : Number(clone.getAttribute('width')) || 1024
  const rawH = vb && vb.height > 0 ? vb.height : Number(clone.getAttribute('height')) || 1024
  const scale = rawW < 1400 ? 2 : 1
  const outW = Math.min(4096, Math.round(rawW * scale))
  const outH = Math.min(4096, Math.round(rawH * scale))
  clone.setAttribute('width', String(outW))
  clone.setAttribute('height', String(outH))
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  }

  const serialized = new XMLSerializer().serializeToString(clone)
  const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
  const blobUrl = URL.createObjectURL(svgBlob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('SVG 渲染 PNG 失败'))
      el.src = blobUrl
    })
    const canvas = document.createElement('canvas')
    canvas.width = outW
    canvas.height = outH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器不支持 Canvas 导出')
    ctx.drawImage(img, 0, 0, outW, outH)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('PNG 编码失败'))),
        'image/png'
      )
    })
  } finally {
    URL.revokeObjectURL(blobUrl)
  }
}

function parseInitialTextSnapshots(safeSvg: string): EditableTextSnapshot[] {
  if (!safeSvg || typeof DOMParser === 'undefined') return []
  const parsed = new DOMParser().parseFromString(safeSvg, 'image/svg+xml')
  const root = parsed.documentElement
  if (!root || root.tagName.toLowerCase() !== 'svg') return []
  const textNodes = Array.from(root.querySelectorAll('text'))
  return textNodes.map((node, idx) => ({
    index: idx,
    text: (node.textContent || '').trim(),
    fill: normalizeColorForInput(node.getAttribute('fill') || '#18181B'),
    baseFontSize: Number.parseFloat(node.getAttribute('font-size') || '36') || 36,
    fontSizeScale: 100,
    fontId: 'inherit',
    dx: 0,
    dy: 0,
    baseTransform: node.getAttribute('transform') || '',
  }))
}

export function LayeredSvgEditorDialog({
  open,
  onOpenChange,
  sourceRef,
  initialSvgUrl,
  onInsertPngToCanvas,
}: LayeredSvgEditorDialogProps) {
  const { user, providers, selectedProvider, selectedProfileByProvider } = useStudioShallow((s) => ({
    user: s.user,
    providers: s.providers,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
  }))
  const { openAuthModal, openAccountModal, refreshBootstrap, refreshHistory } = useStudioActions()
  const [selectedBrushKey, setSelectedBrushKey] = useState<string | null>(null)

  const [prompt, setPrompt] = useState('')
  const [aspectRatio, setAspectRatio] = useState<StudioAspectRatio>(
    sourceRef?.aspectRatio ?? '3:4'
  )
  const [generating, setGenerating] = useState(false)
  const [uploadingRef, setUploadingRef] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [svgSource, setSvgSource] = useState('')
  const [loadedInitialSvgUrl, setLoadedInitialSvgUrl] = useState<string | null>(null)
  const [genError, setGenError] = useState<string | null>(null)
  const [loadSavedError, setLoadSavedError] = useState<string | null>(null)
  const [localRef, setLocalRef] = useState<LayeredSvgSourceRef | null>(null)
  const [ignoreSourceRef, setIgnoreSourceRef] = useState(false)
  const [textEntries, setTextEntries] = useState<EditableTextSnapshot[]>([])
  const [activeTextIndex, setActiveTextIndex] = useState<number>(0)
  const [prevSourceKey, setPrevSourceKey] = useState<string>(
    `${sourceRef?.imageUrl ?? ''}::${initialSvgUrl ?? ''}`
  )
  const nextSourceKey = `${sourceRef?.imageUrl ?? ''}::${initialSvgUrl ?? ''}`
  if (nextSourceKey !== prevSourceKey) {
    setPrevSourceKey(nextSourceKey)
    setPrompt('')
    setAspectRatio(sourceRef?.aspectRatio ?? '3:4')
    setLocalRef(null)
    setIgnoreSourceRef(false)
    setGenError(null)
    setLoadSavedError(null)
    setTextEntries([])
    setActiveTextIndex(0)
    setSvgSource('')
    setLoadedInitialSvgUrl(null)
  }
  const activeSourceRef = localRef ?? (ignoreSourceRef ? null : sourceRef)
  const loadingSavedSvg = Boolean(
    open && initialSvgUrl && loadedInitialSvgUrl !== initialSvgUrl && !loadSavedError
  )

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const stageHostRef = useRef<HTMLDivElement | null>(null)
  const svgElRef = useRef<SVGSVGElement | null>(null)
  const textElsRef = useRef<SVGTextElement[]>([])
  const textEntriesRef = useRef<EditableTextSnapshot[]>([])

  // 打开已生成的活字 SVG 作品时自动拉取并进入 0 积分二次改字模式
  useEffect(() => {
    if (!open || !initialSvgUrl || loadedInitialSvgUrl === initialSvgUrl) return
    let alive = true
    fetch(initialSvgUrl, { credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`SVG 文件读取失败 (HTTP ${res.status})`)
        return res.text()
      })
      .then((raw) => {
        if (!alive) return
        const safe = sanitizeLayeredSvg(raw)
        if (!safe) throw new Error('未能解析有效的活字排版内容')
        setSvgSource(safe)
        setTextEntries(parseInitialTextSnapshots(safe))
        setActiveTextIndex(0)
        setLoadedInitialSvgUrl(initialSvgUrl)
        setLoadSavedError(null)
        setGenError(null)
      })
      .catch((err) => {
        if (!alive) return
        setLoadedInitialSvgUrl(initialSvgUrl)
        setLoadSavedError(err instanceof Error ? err.message : '读取已保存的活字排版失败')
      })
    return () => {
      alive = false
    }
  }, [open, initialSvgUrl, loadedInitialSvgUrl])

  const handleUploadLocalRef = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!file.type.startsWith('image/')) {
      toast.error('请选择 PNG / JPG / WebP 图片文件')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('图片大小请控制在 15 MB 以内')
      return
    }
    setUploadingRef(true)
    try {
      const compressed = await compressReferenceBlob(file, file.name)
      const uploaded = await uploadReferenceFileApi({
        file: compressed.file,
        filename: compressed.filename,
        purpose: 'extra',
      })
      setLocalRef({
        title: file.name.replace(/\.[^.]+$/, '') || '本地底图',
        imageUrl: uploaded.url,
        r2Key: uploaded.r2Key,
      })
      setIgnoreSourceRef(false)
      toast.success('已上传参考底图')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传参考底图失败')
    } finally {
      setUploadingRef(false)
    }
  }

  const hasRefImage = Boolean(activeSourceRef?.imageUrl)
  const svgBrushOptions = filterProvidersByCapability(
    providers,
    (m, prov) => m.supportsLayeredSvg === true && (!hasRefImage || prov.providerId !== 'gpt')
  ).flatMap((prov) =>
    [...prov.models]
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      .map((m) => ({
        key: `${prov.providerId}:${m.profileId}`,
        providerId: prov.providerId as 'gemini' | 'gpt',
        profileId: m.profileId,
        profileName: m.displayName,
        creditCost: getUserEffectiveCreditCost(m.creditCost, user?.role),
      }))
  )

  const activeSvgBrush = (() => {
    if (svgBrushOptions.length === 0) return null
    if (selectedBrushKey) {
      const exact = svgBrushOptions.find((b) => b.key === selectedBrushKey)
      if (exact) return exact
    }
    if (selectedProvider === 'gemini' || selectedProvider === 'gpt') {
      const storeProfileId = selectedProfileByProvider[selectedProvider]
      const storeMatch =
        svgBrushOptions.find(
          (b) => b.providerId === selectedProvider && b.profileId === storeProfileId
        ) ?? svgBrushOptions.find((b) => b.providerId === selectedProvider)
      if (storeMatch) return storeMatch
    }
    return svgBrushOptions[0]!
  })()

  // 安全挂载已消毒 SVG 并绑定点击选字事件（状态在 loadSvgSource 中同步设置，不在 effect 中触发额外渲染）
  useEffect(() => {
    const host = stageHostRef.current
    if (!host) return
    host.replaceChildren()
    svgElRef.current = null
    textElsRef.current = []

    const safe = sanitizeLayeredSvg(svgSource)
    if (!safe) return

    const parsed = new DOMParser().parseFromString(safe, 'image/svg+xml')
    const root = parsed.documentElement
    if (!root || root.tagName.toLowerCase() !== 'svg') return

    const imported = document.importNode(root, true) as unknown as SVGSVGElement
    imported.style.width = '100%'
    imported.style.height = '100%'
    imported.style.maxWidth = '100%'
    imported.style.maxHeight = '100%'
    imported.style.display = 'block'

    const textNodes = Array.from(imported.querySelectorAll('text'))
    const detachDrag = attachSvgTextPointerDrag(imported, textNodes, {
      getCurrentOffset: (idx) => {
        const item = textEntriesRef.current[idx]
        return item ? { dx: item.dx, dy: item.dy } : { dx: 0, dy: 0 }
      },
      onSelect: (idx) => setActiveTextIndex(idx),
      onMove: (idx, dx, dy) => {
        setTextEntries((prev) =>
          prev.map((item, i) => (i === idx ? { ...item, dx, dy } : item))
        )
      },
    })

    host.appendChild(imported)
    svgElRef.current = imported
    textElsRef.current = textNodes
    return () => {
      detachDrag()
    }
  }, [svgSource, loadingSavedSvg, open])

  // 实时同步选中态高亮与文本属性到 DOM（0ms 零重绘；包含 open/svgSource 确保保活重开后保留已改文字）
  useEffect(() => {
    textEntriesRef.current = textEntries
    textElsRef.current.forEach((node, idx) => {
      const entry = textEntries[idx]
      if (!entry) return
      if ((node.textContent || '') !== entry.text) {
        node.textContent = entry.text
      }
      node.setAttribute('fill', entry.fill)
      const scaledSize = Math.max(8, Math.round((entry.baseFontSize * entry.fontSizeScale) / 100))
      node.setAttribute('font-size', String(scaledSize))
      const fontSpec = SVG_FONT_OPTIONS.find((f) => f.id === entry.fontId)
      if (fontSpec && fontSpec.family) {
        node.setAttribute('font-family', fontSpec.family)
      } else {
        node.removeAttribute('font-family')
      }
      const nextTransform =
        entry.dx !== 0 || entry.dy !== 0
          ? `${entry.baseTransform ? `${entry.baseTransform} ` : ''}translate(${entry.dx}, ${entry.dy})`
          : entry.baseTransform
      if (nextTransform) node.setAttribute('transform', nextTransform)
      else node.removeAttribute('transform')

      if (idx === activeTextIndex) {
        node.setAttribute('data-svg-active', '1')
        node.style.outline = '1.5px dashed #E5A918'
      } else {
        node.removeAttribute('data-svg-active')
        node.style.outline = ''
      }
    })
  }, [textEntries, activeTextIndex, svgSource, loadingSavedSvg, open])

  const activeEntry = textEntries[activeTextIndex] ?? null

  const patchActiveText = (patch: Partial<EditableTextSnapshot>) => {
    setTextEntries((prev) =>
      prev.map((item, idx) => (idx === activeTextIndex ? { ...item, ...patch } : item))
    )
  }

  const handleGenerate = async () => {
    if (!user) {
      openAuthModal('login')
      return
    }
    const cleanPrompt = prompt.trim()
    if (!cleanPrompt && !activeSourceRef?.imageUrl) {
      toast.info('请先上传参考图，或填写海报与标题文案描述')
      return
    }
    if (!activeSvgBrush) {
      toast.error('当前暂无可用的活字排版画笔')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < activeSvgBrush.creditCost) {
      toast.error(`积分不足：生成活字排版需 ${activeSvgBrush.creditCost} 积分`)
      openAccountModal('redeem')
      return
    }

    setGenError(null)
    setGenerating(true)
    try {
      const res = await generateLayeredSvgApi({
        idempotencyKey: crypto.randomUUID(),
        prompt: cleanPrompt,
        aspectRatio: activeSourceRef?.imageUrl ? 'auto' : aspectRatio,
        ...(activeSourceRef?.imageUrl ? { imageUrl: activeSourceRef.imageUrl } : {}),
        ...(activeSourceRef?.r2Key ? { r2Key: activeSourceRef.r2Key } : {}),
        provider: activeSvgBrush.providerId,
        profileId: activeSvgBrush.profileId,
      })
      const safeSvg = sanitizeLayeredSvg(res.svgText)
      setSvgSource(safeSvg)
      setTextEntries(parseInitialTextSnapshots(safeSvg))
      setActiveTextIndex(0)
      void refreshBootstrap()
      void refreshHistory()
      toast.success('活字已生成，可直接点击文字实时修改')
    } catch (err) {
      const msg = err instanceof Error ? err.message : '生成失败，积分已退还'
      setGenError(msg)
      toast.error(msg)
      void refreshBootstrap()
    } finally {
      setGenerating(false)
    }
  }

  const handleDownloadSvg = () => {
    const svgEl = svgElRef.current
    if (!svgEl) return
    const clone = svgEl.cloneNode(true) as SVGSVGElement
    clone.removeAttribute('style')
    clone.querySelectorAll('[data-svg-active]').forEach((el) => {
      el.removeAttribute('data-svg-active')
      ;(el as SVGElement).style.outline = ''
    })
    const serialized = sanitizeLayeredSvg(new XMLSerializer().serializeToString(clone))
    if (!serialized) return
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
    triggerBlobDownload(blob, downloadFileName('layered-svg', '', 'svg'))
    toast.success('已下载活字排版 SVG')
  }

  const handleDownloadPng = async () => {
    const svgEl = svgElRef.current
    if (!svgEl || exporting) return
    setExporting(true)
    try {
      const blob = await renderSvgElementToPngBlob(svgEl)
      triggerBlobDownload(blob, downloadFileName('layered-poster', '', 'png'))
      toast.success('已导出高清 PNG')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出 PNG 失败')
    } finally {
      setExporting(false)
    }
  }

  const handleInsertToCanvas = async () => {
    const svgEl = svgElRef.current
    if (!svgEl || !onInsertPngToCanvas || exporting) return
    setExporting(true)
    try {
      const blob = await renderSvgElementToPngBlob(svgEl)
      const uploaded = await uploadReferenceFileApi({
        file: blob,
        filename: `layered-svg-${Date.now()}.png`,
        purpose: 'extra',
      })
      onInsertPngToCanvas({
        title: prompt.trim().slice(0, 20) || '活字海报',
        imageUrl: uploaded.url,
        r2Key: uploaded.r2Key,
      })
      onOpenChange(false)
      toast.success('已放入当前画布')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '放入画布失败')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[92dvh] w-[calc(100%-2rem)] max-w-[1040px] overflow-y-auto rounded-[24px] border border-border bg-card p-0 text-foreground shadow-2xl sm:max-w-[1040px] md:overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <DialogHeader className="space-y-0">
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
              <TypeIcon className="size-4 text-[#D9381E] dark:text-[#FF7A63]" />
              <span>活字排版</span>
            </DialogTitle>
          </DialogHeader>
          <DialogClose asChild>
            <button
              type="button"
              aria-label="关闭弹窗"
              className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <XIcon className="size-4" />
            </button>
          </DialogClose>
        </div>

        <div className="grid md:h-[min(80dvh,680px)] md:grid-cols-[1.2fr_360px]">
          {/* 左侧：实时 SVG 预览与点击选字舞台 */}
          <div className="relative flex min-h-[320px] flex-col items-center justify-center overflow-hidden bg-secondary/55 p-5 dark:bg-secondary/35">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/avif"
              onChange={(e) => void handleUploadLocalRef(e)}
              className="hidden"
            />
            {loadingSavedSvg ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <LoaderCircleIcon className="size-8 animate-spin text-[#D9381E]" />
                <p className="text-sm font-semibold text-foreground">正在载入活字图层…</p>
              </div>
            ) : loadSavedError && !generating ? (
              <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-destructive/35 bg-card p-5 text-center shadow-xs">
                <CircleAlertIcon className="size-7 text-destructive" />
                <p className="text-sm font-semibold text-destructive">活字图层加载失败</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{loadSavedError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setLoadSavedError(null)
                    setLoadedInitialSvgUrl(null)
                  }}
                  className="h-8 rounded-full px-3.5 text-xs font-semibold"
                >
                  <RotateCcwIcon className="size-3.5" />
                  <span>重新加载</span>
                </Button>
              </div>
            ) : genError && !generating ? (
              <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-destructive/35 bg-card p-5 text-center shadow-xs">
                <CircleAlertIcon className="size-7 text-destructive" />
                <p className="text-sm font-semibold text-destructive">活字生成未完成</p>
                <p className="text-xs leading-relaxed text-muted-foreground">{genError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void handleGenerate()}
                  className="h-8 rounded-full px-3.5 text-xs font-semibold"
                >
                  <RotateCcwIcon className="size-3.5" />
                  <span>重新尝试</span>
                </Button>
              </div>
            ) : svgSource ? (
              <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-border/80 bg-card p-3 shadow-sm">
                <div
                  ref={stageHostRef}
                  className="flex h-full w-full items-center justify-center overflow-hidden"
                />
                <OpticalScanOverlay active={generating} className="rounded-2xl" />
              </div>
            ) : activeSourceRef?.imageUrl ? (
              <div className="flex max-h-full max-w-full flex-col items-center gap-2.5 text-center">
                <div className="relative inline-flex max-h-[420px] max-w-full overflow-hidden rounded-2xl border border-border shadow-sm">
                  <img
                    src={activeSourceRef.imageUrl}
                    alt={activeSourceRef.title}
                    className="block max-h-[420px] max-w-full object-contain"
                  />
                  <OpticalScanOverlay active={generating} className="rounded-2xl" />
                </div>
                <p className="text-xs text-muted-foreground">
                  {generating ? '正在扫描识别原图文字并拆分活字图层…' : '可直接点击右侧提取活字'}
                </p>
              </div>
            ) : generating ? (
              <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-border/80 bg-card/80 text-center">
                <OpticalScanOverlay active className="rounded-2xl" />
                <p className="relative z-10 text-sm font-semibold text-foreground">
                  正在生成可编辑活字…
                </p>
              </div>
            ) : (
              <div className="flex max-w-sm flex-col items-center gap-3 text-center">
                <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-card text-[#855B00] dark:text-[#F5C443]">
                  <TypeIcon className="size-6" />
                </div>
                <p className="text-sm font-semibold text-foreground">
                  生成可改字的海报、封面或角色档案卡
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  在右侧输入主题与标题文案，生成后直接点击画面文字实时修改文案、字色、字体与位置。
                </p>
              </div>
            )}
          </div>

          {/* 右侧：生成配置 + 活字属性面板 */}
          <div className="flex flex-col border-t border-border bg-card md:min-h-0 md:border-t-0 md:border-l">
            <div className="space-y-4 p-4 md:min-h-0 md:flex-1 md:overflow-y-auto">
              {/* 生成区 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground">画面与标题文案</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={generating || uploadingRef}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      <UploadIcon className="size-3" />
                      <span>{uploadingRef ? '上传中…' : activeSourceRef ? '换底图' : '上传底图'}</span>
                    </button>
                    {activeSourceRef?.imageUrl && (
                      <button
                        type="button"
                        disabled={generating}
                        onClick={() => {
                          setLocalRef(null)
                          setIgnoreSourceRef(true)
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 text-[#855B00] hover:underline dark:text-[#F5C443]"
                      >
                        <span>移除</span>
                      </button>
                    )}
                  </div>
                </div>
                <Textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={generating}
                  placeholder={
                    activeSourceRef?.imageUrl
                      ? '选填：留空直接提取原图文字为活字图层；也可填写改字或加标题要求（如：2026改成2027）…'
                      : '例如：时尚杂志封面，主标题「秋日私语」，副标题「2026 限定视觉特集」，暖纸金箔排版…'
                  }
                  className="resize-none rounded-xl text-base leading-relaxed sm:text-xs"
                />
                {!activeSourceRef?.imageUrl && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {STUDIO_ASPECT_RATIOS.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        disabled={generating}
                        onClick={() => setAspectRatio(r.id)}
                        className={cn(
                          'h-7 cursor-pointer rounded-full border px-2.5 font-mono text-xs transition-colors',
                          aspectRatio === r.id
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {r.id}
                      </button>
                    ))}
                  </div>
                )}
                {svgBrushOptions.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {svgBrushOptions.map((opt) => {
                      const active = activeSvgBrush?.key === opt.key
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          disabled={generating}
                          onClick={() => setSelectedBrushKey(opt.key)}
                          className={cn(
                            'h-7 max-w-[140px] cursor-pointer truncate rounded-full border px-2.5 text-xs transition-colors',
                            active
                              ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                              : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
                          )}
                          title={opt.profileName}
                        >
                          {opt.profileName}
                        </button>
                      )
                    })}
                  </div>
                )}
                <Button
                  type="button"
                  disabled={generating || !activeSvgBrush}
                  onClick={() => void handleGenerate()}
                  className="ks-keycap h-9 w-full rounded-xl border-0 skin-accent-btn text-xs font-bold"
                >
                  {generating ? (
                    <>
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                      <span>正在生成活字…</span>
                    </>
                  ) : !activeSvgBrush ? (
                    <span>暂无可用活字画笔</span>
                  ) : (
                    <>
                      <SparklesIcon className="size-3.5" />
                      <span>
                        {!user
                          ? '登录后生成'
                          : svgSource
                            ? '重新生成活字'
                            : activeSourceRef?.imageUrl && !prompt.trim()
                              ? '提取活字'
                              : '生成活字'}
                        {activeSvgBrush.creditCost > 0
                          ? ` · ${activeSvgBrush.creditCost} 积分`
                          : ''}
                      </span>
                    </>
                  )}
                </Button>
              </div>

              {/* 活字编辑区 */}
              {textEntries.length > 0 && (
                <div className="space-y-3 border-t border-border pt-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      可编辑文字层（{textEntries.length}）
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchActiveText({
                          fontSizeScale: 100,
                          fontId: 'inherit',
                          dx: 0,
                          dy: 0,
                        })
                      }
                      className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcwIcon className="size-3" />
                      <span>复位当前字</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {textEntries.map((entry, idx) => (
                      <button
                        key={entry.index}
                        type="button"
                        onClick={() => setActiveTextIndex(idx)}
                        className={cn(
                          'max-w-full cursor-pointer truncate rounded-lg border px-2 py-1 text-xs transition-colors',
                          idx === activeTextIndex
                            ? 'border-[#E5A918] bg-[#E5A918]/15 font-semibold text-foreground'
                            : 'border-border bg-secondary/40 text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {entry.text || `文字 ${idx + 1}`}
                      </button>
                    ))}
                  </div>

                  {activeEntry && (
                    <div className="space-y-3 rounded-xl border border-border/80 bg-secondary/25 p-3">
                      <div className="space-y-1">
                        <label htmlFor="svg-text-content" className="text-xs font-medium text-muted-foreground">
                          文字内容
                        </label>
                        <Input
                          id="svg-text-content"
                          value={activeEntry.text}
                          onChange={(e) => patchActiveText({ text: e.target.value })}
                          className="h-8 rounded-lg bg-card text-base sm:text-xs"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>字色</span>
                          <span className="font-mono">{activeEntry.fill}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <label className="relative flex size-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border">
                            <input
                              type="color"
                              value={activeEntry.fill}
                              onChange={(e) =>
                                patchActiveText({ fill: e.target.value.toUpperCase() })
                              }
                              aria-label="选择文字颜色"
                              className="absolute inset-0 size-full cursor-pointer opacity-0"
                            />
                            <span
                              className="size-full"
                              style={{ backgroundColor: activeEntry.fill }}
                            />
                          </label>
                          {COLOR_SWATCHES.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => patchActiveText({ fill: c })}
                              aria-label={`设为 ${c}`}
                              className={cn(
                                'size-6 cursor-pointer rounded-md border',
                                activeEntry.fill === c
                                  ? 'border-foreground ring-1 ring-foreground/40'
                                  : 'border-black/15 dark:border-white/20'
                              )}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <span className="text-xs text-muted-foreground">字体</span>
                        <div className="flex flex-wrap gap-1">
                          {SVG_FONT_OPTIONS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => patchActiveText({ fontId: f.id })}
                              className={cn(
                                'h-7 cursor-pointer rounded-lg border px-2 text-xs',
                                activeEntry.fontId === f.id
                                  ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
                              )}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <label className="space-y-1">
                          <span className="flex justify-between text-muted-foreground">
                            <span>字号</span>
                            <span className="font-mono">{activeEntry.fontSizeScale}%</span>
                          </span>
                          <input
                            type="range"
                            min={60}
                            max={180}
                            step={5}
                            value={activeEntry.fontSizeScale}
                            onChange={(e) =>
                              patchActiveText({ fontSizeScale: Number(e.target.value) })
                            }
                            className="w-full accent-[#E5A918]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="flex justify-between text-muted-foreground">
                            <span>左右</span>
                            <span className="font-mono">{activeEntry.dx}</span>
                          </span>
                          <input
                            type="range"
                            min={-600}
                            max={600}
                            step={4}
                            value={activeEntry.dx}
                            onChange={(e) => patchActiveText({ dx: Number(e.target.value) })}
                            className="w-full accent-[#E5A918]"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="flex justify-between text-muted-foreground">
                            <span>上下</span>
                            <span className="font-mono">{activeEntry.dy}</span>
                          </span>
                          <input
                            type="range"
                            min={-600}
                            max={600}
                            step={4}
                            value={activeEntry.dy}
                            onChange={(e) => patchActiveText({ dy: Number(e.target.value) })}
                            className="w-full accent-[#E5A918]"
                          />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 底部导出条 */}
            {svgSource && (
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border p-3.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exporting}
                  onClick={() => void handleDownloadPng()}
                  className="h-8 flex-1 rounded-xl text-xs font-semibold"
                >
                  <DownloadIcon className="size-3.5" />
                  <span>导出 PNG</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exporting}
                  onClick={handleDownloadSvg}
                  className="h-8 flex-1 rounded-xl text-xs font-semibold"
                >
                  <FileCode2Icon className="size-3.5" />
                  <span>下载 SVG</span>
                </Button>
                {onInsertPngToCanvas && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={exporting}
                    onClick={() => void handleInsertToCanvas()}
                    className="h-8 w-full rounded-xl border-[#E5A918]/50 bg-[#E5A918]/10 text-xs font-semibold text-foreground hover:bg-[#E5A918]/20"
                  >
                    <ImagePlusIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                    <span>放入画布</span>
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
