import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ArchiveIcon,
  CheckIcon,
  CircleAlertIcon,
  CopyCheckIcon,
  CopyIcon,
  DownloadIcon,
  EraserIcon,
  FilmIcon,
  Grid3x3Icon,
  LoaderCircleIcon,
  PaletteIcon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  TypeIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { encodeCanvasesToGifBlob } from '@/lib/gifEncoder'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import {
  clampStickerCaptionCoord,
  DEFAULT_CAPTION_COORD,
  normalizeCaptionHex,
  renderStickerTileCanvas,
  resolveCaptionPalette,
  resolveStickerCaptionLayout,
  STICKER_CAPTION_FONTS,
  type SlicedGridTile,
  type StickerCaptionBounds,
  type StickerCaptionColor,
  type StickerCaptionCoord,
  type StickerCaptionFont,
  type StickerCaptionStyle,
} from '@/lib/stickerGridSlicer'
import { playBrassDialTick, playInkStamp, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import {
  STICKER_GRIDS,
  type StickerCellScript,
  type StickerGridId,
  type StickerGridSpec,
} from '../../../shared/characterKit'

const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.16) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.16) 75%)',
  backgroundSize: '14px 14px',
  backgroundPosition: '0 0, 0 7px, 7px -7px, -7px 0',
} as const

const PRESET_CAPTION_COLORS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#18181B', label: '墨黑' },
  { hex: '#FFFFFF', label: '纯白' },
  { hex: '#D9381E', label: '朱砂' },
  { hex: '#B45309', label: '暖金' },
  { hex: '#2563EB', label: '晴蓝' },
  { hex: '#EC4899', label: '樱粉' },
]

interface StickerResultWorkbenchProps {
  imageUrl: string
  title: string
  isGeneratedJob: boolean
  activeResultGrid: StickerGridSpec
  stickerCells: readonly StickerCellScript[]
  tiles: readonly SlicedGridTile[]
  slicing: boolean
  sliceError?: string
  packingZip: boolean
  removeBg: boolean
  captionStyle: StickerCaptionStyle
  captionFont: StickerCaptionFont
  captionColor: StickerCaptionColor
  captionScale: number
  captionPositions: Readonly<Record<number, StickerCaptionCoord>>
  copiedTileIdx: number | null
  onSelectGrid: (gridId: StickerGridId) => void
  onRetrySlice?: () => void
  onChangeRemoveBg: (checked: boolean) => void
  onChangeCaptionStyle: (style: StickerCaptionStyle) => void
  onChangeCaptionFont: (font: StickerCaptionFont) => void
  onChangeCaptionColor: (color: StickerCaptionColor) => void
  onChangeCaptionScale: (scale: number) => void
  onChangeCaptionPosition: (idx: number, coord: StickerCaptionCoord | null) => void
  onApplyCaptionPositionToAll: (coord: StickerCaptionCoord) => void
  onResetCaptionPositions: () => void
  onChangeCellCaption: (idx: number, caption: string) => void
  onZoomFullGrid: () => void
  onZoomTile: (tile: SlicedGridTile, idx: number) => void
  onCopyTilePng: (tile: SlicedGridTile, idx: number) => void
  onDownloadSingleTile: (tile: SlicedGridTile, idx: number) => void
  onDownloadZip: () => void
}

interface DragState {
  idx: number
  pointerId: number
  containerRect: DOMRect
  offsetX: number
  offsetY: number
  bounds: StickerCaptionBounds
  snappedX: boolean
  latestCoord: StickerCaptionCoord | null
}

export function StickerResultWorkbench({
  imageUrl,
  title,
  isGeneratedJob,
  activeResultGrid,
  stickerCells,
  tiles,
  slicing,
  sliceError,
  packingZip,
  removeBg,
  captionStyle,
  captionFont,
  captionColor,
  captionScale,
  captionPositions,
  copiedTileIdx,
  onSelectGrid,
  onRetrySlice,
  onChangeRemoveBg,
  onChangeCaptionStyle,
  onChangeCaptionFont,
  onChangeCaptionColor,
  onChangeCaptionScale,
  onChangeCaptionPosition,
  onApplyCaptionPositionToAll,
  onResetCaptionPositions,
  onChangeCellCaption,
  onZoomFullGrid,
  onZoomTile,
  onCopyTilePng,
  onDownloadSingleTile,
  onDownloadZip,
}: StickerResultWorkbenchProps) {
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null)
  const [lastDraggedIdx, setLastDraggedIdx] = useState<number | null>(null)
  const [snappedCenterIdx, setSnappedCenterIdx] = useState<number | null>(null)
  const [brokenGridUrl, setBrokenGridUrl] = useState<string | null>(null)
  const [gridRetrySeq, setGridRetrySeq] = useState(0)
  const [gifPanelOpen, setGifPanelOpen] = useState(false)
  const [gifFps, setGifFps] = useState(6)
  const [gifPlaying, setGifPlaying] = useState(true)
  const [gifFrameTick, setGifFrameTick] = useState(0)
  const [gifExcludedIndices, setGifExcludedIndices] = useState<number[]>([])
  const [exportingGif, setExportingGif] = useState(false)
  const dragRef = useRef<DragState | null>(null)

  const scopeSig = `${imageUrl}|${activeResultGrid.count}`
  const [prevScopeSig, setPrevScopeSig] = useState(scopeSig)
  if (scopeSig !== prevScopeSig) {
    setPrevScopeSig(scopeSig)
    setDraggingIdx(null)
    setLastDraggedIdx(null)
    setSnappedCenterIdx(null)
    setGifExcludedIndices([])
    setGifFrameTick(0)
  }
  useEffect(() => {
    dragRef.current = null
  }, [scopeSig])

  const activeGifEntries = useMemo(
    () =>
      tiles
        .map((tile, idx) => ({ tile, idx }))
        .filter(({ idx }) => !gifExcludedIndices.includes(idx)),
    [tiles, gifExcludedIndices]
  )
  const activeGifTiles = useMemo(() => activeGifEntries.map((e) => e.tile), [activeGifEntries])

  useEffect(() => {
    if (!gifPanelOpen || !gifPlaying || activeGifEntries.length <= 1) return
    const intervalMs = Math.max(60, Math.round(1000 / Math.max(1, Math.min(20, gifFps))))
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      setGifFrameTick((n) => n + 1)
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [activeGifEntries.length, gifFps, gifPanelOpen, gifPlaying])

  const currentGifPreviewEntry =
    activeGifEntries.length > 0
      ? activeGifEntries[gifFrameTick % activeGifEntries.length] ?? null
      : null
  const currentGifPreviewTile = currentGifPreviewEntry?.tile ?? null

  const toggleGifFrame = (idx: number) => {
    if (!gifExcludedIndices.includes(idx) && tiles.length - gifExcludedIndices.length <= 1) {
      toast.info('至少保留 1 帧画面')
      return
    }
    setGifExcludedIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((x) => x !== idx)
      if (tiles.length - prev.length <= 1) return prev
      return [...prev, idx]
    })
  }

  const handleExportAnimatedGif = () => {
    if (exportingGif || activeGifEntries.length === 0) return
    setExportingGif(true)
    // 先让浏览器绘制「编码中…」按钮状态，并分帧让出主线程避免移动端导出 GIF 卡死界面
    window.requestAnimationFrame(() => {
      void (async () => {
        const tempCanvases: HTMLCanvasElement[] = []
        try {
          const frameCanvases: HTMLCanvasElement[] = []
          for (let i = 0; i < activeGifEntries.length; i++) {
            const { tile, idx } = activeGifEntries[i]!
            const caption = (stickerCells[idx]?.caption ?? '').trim()
            const canvas = renderStickerTileCanvas({
              tile,
              caption,
              style: captionStyle,
              font: captionFont,
              color: normalizedColor,
              scale: captionScale,
              coord: captionPositions[idx] ?? DEFAULT_CAPTION_COORD,
            })
            if (canvas !== tile.baseCanvas) tempCanvases.push(canvas)
            frameCanvases.push(canvas)
            if (i % 2 === 1) {
              await new Promise<void>((r) => window.setTimeout(r, 0))
            }
          }
          await new Promise<void>((r) => window.setTimeout(r, 0))
          const blob = encodeCanvasesToGifBlob(frameCanvases, {
            fps: gifFps,
            transparent: removeBg,
            maxSide: 420,
          })
          const url = URL.createObjectURL(blob)
          const a = document.createElement('a')
          a.href = url
          a.download = downloadFileName(title || 'sticker-loop', '', 'gif')
          a.rel = 'noopener'
          document.body.appendChild(a)
          a.click()
          a.remove()
          window.setTimeout(() => URL.revokeObjectURL(url), 1500)
          playInkStamp()
          toast.success(`已导出循环动图 GIF（${activeGifEntries.length} 帧 · ${gifFps} FPS）`)
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'GIF 编码失败')
        } finally {
          for (const c of tempCanvases) {
            c.width = 0
            c.height = 0
          }
          setExportingGif(false)
        }
      })()
    })
  }

  const normalizedColor = normalizeCaptionHex(captionColor)
  const isCustomColor = !PRESET_CAPTION_COLORS.some((c) => c.hex === normalizedColor)
  const palette = resolveCaptionPalette(normalizedColor)
  const fontSpec =
    STICKER_CAPTION_FONTS.find((f) => f.id === captionFont) ?? STICKER_CAPTION_FONTS[0]!
  const hasCustomPositions = Object.keys(captionPositions).length > 0
  const effectiveLastDraggedIdx =
    lastDraggedIdx !== null && lastDraggedIdx < activeResultGrid.count && lastDraggedIdx < tiles.length
      ? lastDraggedIdx
      : null
  const activeSourceCoord =
    effectiveLastDraggedIdx !== null ? captionPositions[effectiveLastDraggedIdx] ?? null : null
  const fullGridBroken = brokenGridUrl === imageUrl

  const captionLayouts = useMemo(
    () =>
      stickerCells.map((cell) =>
        resolveStickerCaptionLayout({
          text: cell?.caption ?? '',
          style: captionStyle,
          fontId: captionFont,
          scalePct: captionScale,
          referenceWidth: 512,
        })
      ),
    [stickerCells, captionStyle, captionFont, captionScale]
  )

  const getCaptionLayoutForIdx = (idx: number) =>
    captionLayouts[idx] ??
    resolveStickerCaptionLayout({
      text: stickerCells[idx]?.caption ?? '',
      style: captionStyle,
      fontId: captionFont,
      scalePct: captionScale,
      referenceWidth: 512,
    })

  const handleCaptionPointerDown = (
    idx: number,
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const stageEl = e.currentTarget.closest<HTMLElement>('[data-sticker-stage]')
    if (!stageEl) return
    const rect = stageEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return

    const capRect = e.currentTarget.getBoundingClientRect()
    const capCenterX = capRect.left + capRect.width / 2
    const capCenterY = capRect.top + capRect.height / 2
    const layout = getCaptionLayoutForIdx(idx)

    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      idx,
      pointerId: e.pointerId,
      containerRect: rect,
      offsetX: e.clientX - capCenterX,
      offsetY: e.clientY - capCenterY,
      bounds: layout.bounds,
      snappedX: false,
      latestCoord: null,
    }
    setDraggingIdx(idx)
  }

  const handleCaptionPointerMove = (
    idx: number,
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    const drag = dragRef.current
    if (!drag || drag.idx !== idx || drag.pointerId !== e.pointerId) return
    e.stopPropagation()

    const { left, top, width, height } = drag.containerRect
    const centerX = e.clientX - drag.offsetX
    const centerY = e.clientY - drag.offsetY
    const rawNx = (centerX - left) / width
    const rawNy = (centerY - top) / height
    let clamped = clampStickerCaptionCoord({ x: rawNx, y: rawNy }, drag.bounds)

    // 靠近水平中线时轻微磁吸，方便一键居中对齐
    const nearCenter = Math.abs(clamped.x - 0.5) < 0.035
    if (nearCenter) {
      clamped = clampStickerCaptionCoord({ x: 0.5, y: clamped.y }, drag.bounds)
      if (!drag.snappedX) {
        drag.snappedX = true
        playBrassDialTick()
        setSnappedCenterIdx(idx)
      }
    } else if (drag.snappedX) {
      drag.snappedX = false
      setSnappedCenterIdx((cur) => (cur === idx ? null : cur))
    }

    // 拖拽全程直接更新当前元素位置，松手再回写父组件与 sessionStorage，避免 120Hz 触发整页重渲染与 measureText
    drag.latestCoord = clamped
    e.currentTarget.style.left = `${clamped.x * 100}%`
    e.currentTarget.style.top = `${clamped.y * 100}%`
  }

  const handleCaptionPointerEnd = (
    idx: number,
    e: ReactPointerEvent<HTMLDivElement>
  ) => {
    const drag = dragRef.current
    if (!drag || drag.idx !== idx || drag.pointerId !== e.pointerId) return
    e.stopPropagation()
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    const finalCoord = drag.latestCoord
    dragRef.current = null
    if (finalCoord) {
      onChangeCaptionPosition(idx, finalCoord)
      setLastDraggedIdx(idx)
    }
    setDraggingIdx(null)
    setSnappedCenterIdx(null)
  }

  const handleCaptionKeyDown = (idx: number, e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown'
    ) {
      e.preventDefault()
      e.stopPropagation()
      const step = e.shiftKey ? 0.05 : 0.02
      const layout = getCaptionLayoutForIdx(idx)
      const cur = clampStickerCaptionCoord(
        captionPositions[idx] ?? DEFAULT_CAPTION_COORD,
        layout.bounds
      )
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
      onChangeCaptionPosition(
        idx,
        clampStickerCaptionCoord({ x: cur.x + dx, y: cur.y + dy }, layout.bounds)
      )
      setLastDraggedIdx(idx)
    } else if (e.key === 'Backspace' || e.key === 'Delete' || e.key === '0') {
      e.preventDefault()
      e.stopPropagation()
      playMechanicalSwitch(0.96)
      onChangeCaptionPosition(idx, null)
      setLastDraggedIdx((cur) => (cur === idx ? null : cur))
    }
  }

  return (
    <div className="space-y-4">
      {/* 控制台（左操作、右状态）：上排打包/规格/去底/字样；下排字体/颜色/字号/位置同步 */}
      <div className="space-y-2.5 rounded-2xl bg-secondary/40 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              type="button"
              disabled={slicing || tiles.length === 0 || packingZip}
              onClick={onDownloadZip}
              className="h-9 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:bg-foreground/90 dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#E5A918]/90"
            >
              {packingZip ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <ArchiveIcon className="size-3.5" />
              )}
              <span>
                {slicing ? '正在切图…' : `打包下载 ${tiles.length} 张`}
              </span>
            </Button>

            {tiles.length >= 2 && (
              <Button
                type="button"
                variant="outline"
                disabled={slicing}
                onClick={() => {
                  playMechanicalSwitch(gifPanelOpen ? 0.94 : 1.06)
                  setGifPanelOpen((v) => !v)
                }}
                className={cn(
                  'h-9 rounded-full px-3.5 text-xs font-semibold',
                  gifPanelOpen &&
                    'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                )}
              >
                <FilmIcon className="size-3.5" />
                <span>{gifPanelOpen ? '收起动图合成' : '合成动图 GIF'}</span>
              </Button>
            )}

            {!isGeneratedJob && (
              <div
                role="group"
                aria-label="切图网格规格"
                className="inline-flex h-8 items-center rounded-full border border-border bg-card p-0.5 text-xs"
              >
                {STICKER_GRIDS.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={activeResultGrid.id === g.id}
                    onClick={() => onSelectGrid(g.id)}
                    className={cn(
                      'h-full cursor-pointer rounded-full px-2.5 font-mono text-xs transition-colors',
                      activeResultGrid.id === g.id
                        ? 'bg-foreground font-semibold text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            )}

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
              <EraserIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
              <span>去白底</span>
              <Switch checked={removeBg} onCheckedChange={onChangeRemoveBg} />
            </label>

            <div className="flex items-center gap-1.5">
              <TypeIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
              {(
                [
                  ['pop-outline', '描边字'],
                  ['badge', '胶囊标'],
                  ['none', '无字'],
                ] as const
              ).map(([st, lbl]) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={captionStyle === st}
                  onClick={() => {
                    playBrassDialTick()
                    onChangeCaptionStyle(st)
                  }}
                  className={cn(
                    'h-8 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                    captionStyle === st
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918] dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  )}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        {captionStyle !== 'none' && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/60 pt-2.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <div
                role="group"
                aria-label="字体样式"
                className="inline-flex h-8 items-center rounded-full border border-border bg-card p-0.5 text-xs"
              >
                {STICKER_CAPTION_FONTS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={captionFont === f.id}
                    onClick={() => {
                      playBrassDialTick()
                      onChangeCaptionFont(f.id)
                    }}
                    style={{ fontFamily: f.family }}
                    className={cn(
                      'h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                      captionFont === f.id
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div
                role="group"
                aria-label="配字颜色"
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-card px-1.5 py-0.5"
              >
                {PRESET_CAPTION_COLORS.map(({ hex, label }) => {
                  const active = normalizedColor === hex
                  return (
                    <button
                      key={hex}
                      type="button"
                      title={label}
                      aria-label={`配字颜色 ${label}`}
                      aria-pressed={active}
                      onClick={() => {
                        playBrassDialTick()
                        onChangeCaptionColor(hex)
                      }}
                      className={cn(
                        'inline-flex size-7 min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-105',
                        active &&
                          'ring-2 ring-foreground ring-offset-1 ring-offset-card dark:ring-[#F5C443]'
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="size-4 rounded-full border border-black/20 dark:border-white/35"
                        style={{ backgroundColor: hex }}
                      />
                    </button>
                  )
                })}
                <label
                  title="自定义文字颜色"
                  className={cn(
                    'relative inline-flex size-7 min-h-7 min-w-7 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/70 text-muted-foreground transition-colors hover:text-foreground',
                    isCustomColor &&
                      'ring-2 ring-foreground ring-offset-1 ring-offset-card dark:ring-[#F5C443]'
                  )}
                  style={isCustomColor ? { backgroundColor: normalizedColor } : undefined}
                >
                  {!isCustomColor && <PaletteIcon className="size-3.5" />}
                  <input
                    type="color"
                    aria-label="自定义文字颜色"
                    value={normalizedColor}
                    onChange={(e) => onChangeCaptionColor(e.target.value)}
                    className="sr-only"
                  />
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>字号</span>
                <input
                  type="range"
                  min={70}
                  max={140}
                  step={5}
                  value={captionScale}
                  onChange={(e) => onChangeCaptionScale(Number(e.target.value))}
                  className="h-6 w-24 cursor-pointer accent-foreground dark:accent-[#E5A918]"
                />
                <span className="w-9 font-mono tabular-nums">{captionScale}%</span>
              </label>

              {activeSourceCoord && tiles.length > 1 && (
                <button
                  type="button"
                  title={`将 #${String((effectiveLastDraggedIdx ?? 0) + 1).padStart(2, '0')} 的文字位置应用到其余全部贴纸`}
                  onClick={() => {
                    playInkStamp()
                    onApplyCaptionPositionToAll(activeSourceCoord)
                    setLastDraggedIdx(null)
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/60 bg-[#E5A918]/12 px-2.5 text-xs font-medium text-[#855B00] transition-colors hover:bg-[#E5A918]/20 dark:text-[#F5C443]"
                >
                  <CopyCheckIcon className="size-3.5" />
                  <span>同步 #{String((effectiveLastDraggedIdx ?? 0) + 1).padStart(2, '0')} 位置到全部</span>
                </button>
              )}
              {hasCustomPositions && (
                <button
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(0.96)
                    setLastDraggedIdx(null)
                    onResetCaptionPositions()
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/35 hover:text-foreground"
                >
                  <RotateCcwIcon className="size-3" />
                  <span>复位位置</span>
                </button>
              )}
            </div>

            <span className="text-xs text-muted-foreground">按住贴纸文字可自由拖动</span>
          </div>
        )}
      </div>

      {/* 本地循环动图 GIF 实时预览与帧率/删帧导出面板 */}
      {gifPanelOpen && tiles.length >= 2 && (
        <div className="grid grid-cols-1 gap-4 rounded-2xl border border-[#E5A918]/45 bg-card/90 p-4 shadow-xs sm:grid-cols-12">
          <div className="flex flex-col items-center justify-center gap-2.5 sm:col-span-5">
            <div
              className="relative flex aspect-square w-full max-w-[220px] items-center justify-center overflow-hidden rounded-2xl border border-border/80 [container-type:inline-size]"
              style={removeBg ? CHECKERBOARD_STYLE : undefined}
            >
              {currentGifPreviewTile && currentGifPreviewEntry ? (
                <>
                  <img
                    src={currentGifPreviewTile.dataUrl}
                    alt="GIF 动图预览"
                    className="size-full object-contain"
                  />
                  {(() => {
                    const previewIdx = currentGifPreviewEntry.idx
                    const previewCaption = (stickerCells[previewIdx]?.caption ?? '').trim()
                    const previewLayout = captionLayouts[previewIdx]
                    if (captionStyle === 'none' || !previewCaption || !previewLayout) return null
                    const coord = clampStickerCaptionCoord(
                      captionPositions[previewIdx] ?? DEFAULT_CAPTION_COORD,
                      previewLayout.bounds
                    )
                    const previewCaptionStyle: CSSProperties =
                      captionStyle === 'badge'
                        ? {
                            left: `${coord.x * 100}%`,
                            top: `${coord.y * 100}%`,
                            fontFamily: fontSpec.family,
                            fontWeight: fontSpec.weight,
                            fontSize: `calc(${previewLayout.fontSizeRatio} * 100cqw)`,
                            lineHeight: 1.05,
                            backgroundColor: palette.badgeBg,
                            color: palette.badgeText,
                            borderColor: palette.badgeBorder,
                            borderWidth: 'calc(0.01 * 100cqw)',
                            borderStyle: 'solid',
                            padding: `calc(${previewLayout.fontSizeRatio * 0.26} * 100cqw) calc(${previewLayout.fontSizeRatio * 0.55} * 100cqw)`,
                            borderRadius: '9999px',
                          }
                        : {
                            left: `${coord.x * 100}%`,
                            top: `${coord.y * 100}%`,
                            fontFamily: fontSpec.family,
                            fontWeight: fontSpec.weight,
                            fontSize: `calc(${previewLayout.fontSizeRatio} * 100cqw)`,
                            lineHeight: 1.05,
                            color: palette.hex,
                            WebkitTextStroke: `calc(${previewLayout.strokeRatio} * 100cqw) ${palette.outline}`,
                            paintOrder: 'stroke fill',
                            filter: 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.28))',
                          }
                    return (
                      <div
                        aria-hidden="true"
                        style={previewCaptionStyle}
                        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap select-none"
                      >
                        {previewCaption}
                      </div>
                    )
                  })()}
                </>
              ) : null}
              <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-background/88 px-2 py-0.5 font-mono text-xs font-semibold text-foreground backdrop-blur-xs">
                {(gifFrameTick % Math.max(1, activeGifTiles.length)) + 1}/{activeGifTiles.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setGifPlaying((v) => !v)}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/50 px-3 text-xs font-medium text-foreground hover:bg-secondary"
              >
                {gifPlaying ? <PauseIcon className="size-3" /> : <PlayIcon className="size-3" />}
                <span>{gifPlaying ? '暂停' : '播放'}</span>
              </button>
              <Button
                type="button"
                size="sm"
                disabled={exportingGif || activeGifTiles.length === 0}
                onClick={handleExportAnimatedGif}
                className="h-7 rounded-full border-0 bg-foreground px-3.5 text-xs font-bold text-background hover:opacity-90 dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#E5A918]/90"
              >
                <DownloadIcon className="size-3.5" />
                <span>{exportingGif ? '编码中…' : '导出 GIF 动图'}</span>
              </Button>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 sm:col-span-7">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">动图帧率与选帧</span>
                <span className="font-mono text-muted-foreground tabular-nums">
                  已选 {activeGifTiles.length}/{tiles.length} 帧 · {gifFps} FPS
                </span>
              </div>

              <label className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="shrink-0">播放速度</span>
                <input
                  type="range"
                  min={2}
                  max={14}
                  step={1}
                  value={gifFps}
                  onChange={(e) => setGifFps(Number(e.target.value))}
                  className="flex-1 accent-[#E5A918]"
                />
                <span className="w-12 text-right font-mono tabular-nums">{gifFps} FPS</span>
              </label>

              <div className="space-y-1.5">
                <div className="text-xs text-muted-foreground">点击帧可剔除不满意的画面：</div>
                <div className="flex flex-wrap gap-1.5">
                  {tiles.map((tile, idx) => {
                    const included = !gifExcludedIndices.includes(idx)
                    return (
                      <button
                        key={tile.index}
                        type="button"
                        onClick={() => {
                          playBrassDialTick()
                          toggleGifFrame(idx)
                        }}
                        className={cn(
                          'relative size-12 cursor-pointer overflow-hidden rounded-xl border p-1 transition-[border-color,opacity,filter]',
                          included
                            ? 'border-[#E5A918]/75 bg-card opacity-100'
                            : 'border-border/70 bg-secondary/40 opacity-35 grayscale'
                        )}
                        title={included ? `点击排除第 ${idx + 1} 帧` : `点击恢复第 ${idx + 1} 帧`}
                      >
                        <img
                          src={tile.dataUrl}
                          alt={`第 ${idx + 1} 帧`}
                          className="size-full object-contain"
                        />
                        <span className="absolute right-0.5 bottom-0.5 rounded bg-background/85 px-1 font-mono text-xs leading-none text-foreground">
                          {idx + 1}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        {/* 左图：整张原网格 */}
        <div className="space-y-2">
          <div className="ed-mat overflow-hidden rounded-2xl p-2">
            {fullGridBroken ? (
              <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-destructive/40 bg-card/70 px-4 py-10 text-center">
                <CircleAlertIcon className="size-6 text-destructive" />
                <span className="text-xs font-medium text-foreground">原图加载失败</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setBrokenGridUrl(null)
                    setGridRetrySeq((n) => n + 1)
                    onRetrySlice?.()
                  }}
                  className="h-7.5 rounded-full px-3 text-xs"
                >
                  <RotateCcwIcon className="size-3" />
                  <span>重试</span>
                </Button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onZoomFullGrid}
                className="block w-full cursor-zoom-in overflow-hidden rounded-xl"
              >
                <img
                  key={`${imageUrl}-${gridRetrySeq}`}
                  src={imageUrl}
                  alt={title}
                  onLoad={() => setBrokenGridUrl((cur) => (cur === imageUrl ? null : cur))}
                  onError={() => setBrokenGridUrl(imageUrl)}
                  className="block w-full object-contain"
                />
              </button>
            )}
          </div>
          <div className="flex items-center justify-between px-1 font-mono text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Grid3x3Icon className="size-3.5" />
              <span>{activeResultGrid.label}</span>
            </span>
            <span>512×512</span>
          </div>
        </div>

        {/* 右区：实时切分贴纸卡 + 0ms 自由拖拽文字叠层 */}
        {sliceError && !slicing && tiles.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-destructive/35 bg-card/60 px-5 py-16 text-center">
            <CircleAlertIcon className="size-7 text-destructive" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground">网格切图失败</div>
              <p className="text-xs text-muted-foreground">{sliceError}</p>
            </div>
            {onRetrySlice && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRetrySlice}
                className="h-8 rounded-full px-3.5 text-xs"
              >
                <RotateCcwIcon className="size-3.5" />
                <span>重新切图</span>
              </Button>
            )}
          </div>
        ) : slicing && tiles.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-20 text-xs text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" />
            <span>切图中…</span>
          </div>
        ) : (
          <div className="relative">
            {slicing && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-start justify-center rounded-2xl bg-background/50 pt-8 backdrop-blur-[1px]">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3.5 py-1.5 text-xs font-medium text-foreground shadow-sm">
                  <LoaderCircleIcon className="size-3.5 animate-spin text-[#D9381E] dark:text-[#F5C443]" />
                  <span>正在更新切图…</span>
                </span>
              </div>
            )}
            <div
              className={cn(
                'grid gap-3',
                activeResultGrid.cols === 2
                  ? 'grid-cols-2'
                  : activeResultGrid.cols === 4
                    ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'
                    : 'grid-cols-2 sm:grid-cols-3'
              )}
            >
              {tiles.map((tile, idx) => {
                const isCopied = copiedTileIdx === idx
                const captionText = (stickerCells[idx]?.caption ?? '').trim()
                const showCaption = captionStyle !== 'none' && captionText.length > 0
                const layout = getCaptionLayoutForIdx(idx)
                const isDragging = draggingIdx === idx
                const activeDragCoord =
                  isDragging && dragRef.current?.idx === idx ? dragRef.current.latestCoord : null
                const coord = clampStickerCaptionCoord(
                  activeDragCoord ?? captionPositions[idx] ?? DEFAULT_CAPTION_COORD,
                  layout.bounds
                )
                const isSnappedCenter = snappedCenterIdx === idx

                const captionOverlayStyle: CSSProperties =
                  captionStyle === 'badge'
                    ? {
                        left: `${coord.x * 100}%`,
                        top: `${coord.y * 100}%`,
                        fontFamily: fontSpec.family,
                        fontWeight: fontSpec.weight,
                        fontSize: `calc(${layout.fontSizeRatio} * 100cqw)`,
                        lineHeight: 1.05,
                        backgroundColor: palette.badgeBg,
                        color: palette.badgeText,
                        borderColor: palette.badgeBorder,
                        borderWidth: 'calc(0.01 * 100cqw)',
                        borderStyle: 'solid',
                        padding: `calc(${layout.fontSizeRatio * 0.26} * 100cqw) calc(${layout.fontSizeRatio * 0.55} * 100cqw)`,
                        borderRadius: '9999px',
                      }
                    : {
                        left: `${coord.x * 100}%`,
                        top: `${coord.y * 100}%`,
                        fontFamily: fontSpec.family,
                        fontWeight: fontSpec.weight,
                        fontSize: `calc(${layout.fontSizeRatio} * 100cqw)`,
                        lineHeight: 1.05,
                        color: palette.hex,
                        WebkitTextStroke: `calc(${layout.strokeRatio} * 100cqw) ${palette.outline}`,
                        paintOrder: 'stroke fill',
                        filter: 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.28))',
                      }

              return (
                <div
                  key={tile.index}
                  className="overflow-hidden rounded-2xl border border-border bg-card"
                >
                  <div
                    data-sticker-stage
                    style={removeBg ? CHECKERBOARD_STYLE : undefined}
                    className={cn(
                      'relative aspect-square w-full overflow-hidden select-none [container-type:inline-size]',
                      !removeBg && 'bg-[#F5F2EB] dark:bg-[#1C1B18]'
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`放大预览第 ${tile.index} 张贴纸`}
                      onClick={() => onZoomTile(tile, idx)}
                      className="block size-full cursor-zoom-in focus:outline-none"
                    >
                      <img
                        src={tile.dataUrl}
                        alt={captionText || tile.label}
                        draggable={false}
                        className="size-full object-contain"
                      />
                    </button>

                    {/* 拖拽靠近中线时的金色对齐参考线 */}
                    {isSnappedCenter && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-2 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-[#E5A918]/85"
                      />
                    )}

                    {/* 可自由拖拽配字图层（双击复位到底部居中） */}
                    {showCaption && (
                      <div
                        role="slider"
                        tabIndex={0}
                        aria-label={`拖动第 ${tile.index} 张配字位置`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(coord.y * 100)}
                        aria-valuetext={`${Math.round(coord.x * 100)}%, ${Math.round(coord.y * 100)}%`}
                        title="按住拖到任意位置，双击或按退格复位"
                        onPointerDown={(e) => handleCaptionPointerDown(idx, e)}
                        onPointerMove={(e) => handleCaptionPointerMove(idx, e)}
                        onPointerUp={(e) => handleCaptionPointerEnd(idx, e)}
                        onPointerCancel={(e) => handleCaptionPointerEnd(idx, e)}
                        onLostPointerCapture={(e) => handleCaptionPointerEnd(idx, e)}
                        onKeyDown={(e) => handleCaptionKeyDown(idx, e)}
                        onDoubleClick={(e) => {
                          e.stopPropagation()
                          playMechanicalSwitch(0.96)
                          onChangeCaptionPosition(idx, null)
                          setLastDraggedIdx((cur) => (cur === idx ? null : cur))
                        }}
                        onClick={(e) => e.stopPropagation()}
                        style={captionOverlayStyle}
                        className={cn(
                          'absolute -translate-x-1/2 -translate-y-1/2 touch-none whitespace-nowrap rounded-lg transition-[outline-color] focus:outline-none focus-visible:outline-1 focus-visible:outline-dashed focus-visible:outline-[#E5A918] focus-visible:outline-offset-2',
                          isDragging
                            ? 'z-20 cursor-grabbing outline-1 outline-dashed outline-[#E5A918] outline-offset-2'
                            : 'z-10 cursor-grab hover:outline-1 hover:outline-dashed hover:outline-[#E5A918]/75 hover:outline-offset-2'
                        )}
                      >
                        {captionText}
                      </div>
                    )}
                  </div>

                  {/* 底栏：有字时显示配字框 + 编号/操作；无字时收紧为单行 */}
                  <div className="space-y-1.5 border-t border-border/70 px-2 py-2">
                    {captionStyle !== 'none' && (
                      <Input
                        value={stickerCells[idx]?.caption ?? ''}
                        onChange={(e) => onChangeCellCaption(idx, e.target.value)}
                        maxLength={12}
                        placeholder="配字"
                        className="h-8 w-full border-0 bg-secondary/45 px-2.5 text-base font-medium shadow-none focus-visible:ring-1 sm:h-7 sm:text-xs"
                      />
                    )}
                    <div className="flex items-center justify-between gap-1">
                      <span className="pl-1 font-mono text-xs text-muted-foreground tabular-nums">
                        #{String(tile.index).padStart(2, '0')}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label={`复制第 ${tile.index} 张贴纸`}
                          title="复制 PNG 到剪贴板"
                          onClick={() => onCopyTilePng(tile, idx)}
                          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:size-7"
                        >
                          {isCopied ? (
                            <CheckIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                          ) : (
                            <CopyIcon className="size-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`下载第 ${tile.index} 张`}
                          title="下载 PNG"
                          onClick={() => onDownloadSingleTile(tile, idx)}
                          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:size-7"
                        >
                          <DownloadIcon className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
