import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowUpRightIcon,
  EraserIcon,
  LoaderCircleIcon,
  LogInIcon,
  MapPinIcon,
  MoveUpRightIcon,
  Paintbrush2Icon,
  RatioIcon,
  RotateCcwIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { HexColorInsertChip } from '@/components/common/HexColorInsertChip'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  INPAINT_CIRCLED_NUMS,
  INPAINT_MAX_ARROWS,
  INPAINT_MAX_PINS,
  checkMaskCanvasHasAlpha,
  prepareLocalEditPayload,
  redrawInpaintMaskCanvas,
  redrawInpaintMaskFromSnapshot,
  snapshotInpaintMaskCanvas,
  type InpaintEditPin,
  type InpaintMoveArrow,
  type InpaintStrokePath,
  type InpaintUndoSnapshot,
} from '@/lib/inpaintCanvas'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import {
  playBrassDialTick,
  playCameraShutter,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import type { LocalEditPayload } from '../../../shared/studio'
import type { StudioLayoutProps } from './layouts/types'

export type InlineInpaintTool = 'brush' | 'pin' | 'arrow' | 'erase'

// oxlint-disable-next-line react/only-export-components
export function useStudioInlineInpaint(active: boolean, imageUrl: string | null) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const [tool, setTool] = useState<InlineInpaintTool>('brush')
  const [brushSize, setBrushSize] = useState(40)
  const [strokes, setStrokes] = useState<InpaintStrokePath[]>([])
  const [pins, setPins] = useState<InpaintEditPin[]>([])
  const [arrows, setArrows] = useState<InpaintMoveArrow[]>([])
  const [undoStack, setUndoStack] = useState<InpaintUndoSnapshot[]>([])
  const [hasVisibleMask, setHasVisibleMask] = useState(false)
  const [activePinId, setActivePinId] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [imgLoadError, setImgLoadError] = useState(false)
  const [imgRetryKey, setImgRetryKey] = useState(0)
  const [boundUrl, setBoundUrl] = useState<string | null>(imageUrl)

  const undoStackRef = useRef<InpaintUndoSnapshot[]>([])

  const reset = useCallback(() => {
    undoStackRef.current = []
    setStrokes([])
    setPins([])
    setArrows([])
    setUndoStack([])
    setHasVisibleMask(false)
    setActivePinId(null)
    setInstruction('')
    setTool('brush')
    setSubmitting(false)
    setImgSize({ w: 0, h: 0 })
    setImgLoadError(false)
  }, [])

  // 底图变更时立即同步 boundUrl，仅当存在旧标注/说明/尺寸时才清零（失败时底图未变则保留原标注重试）
  if (imageUrl !== boundUrl) {
    setBoundUrl(imageUrl)
    if (
      strokes.length > 0 ||
      pins.length > 0 ||
      arrows.length > 0 ||
      undoStack.length > 0 ||
      hasVisibleMask ||
      activePinId !== null ||
      instruction !== '' ||
      imgSize.w !== 0 ||
      imgLoadError
    ) {
      setStrokes([])
      setPins([])
      setArrows([])
      setUndoStack([])
      setHasVisibleMask(false)
      setActivePinId(null)
      setInstruction('')
      setTool('brush')
      setSubmitting(false)
      setImgSize({ w: 0, h: 0 })
      setImgLoadError(false)
    }
  }

  useEffect(() => {
    undoStackRef.current = undoStack
  }, [undoStack])

  useEffect(() => {
    if (!active) return
    redrawInpaintMaskCanvas(overlayCanvasRef.current, strokes)
    setHasVisibleMask(strokes.length > 0 && checkMaskCanvasHasAlpha(overlayCanvasRef.current))
  }, [active, strokes, imgSize.w, imgSize.h])

  const pushUndoSnapshot = useCallback(
    (
      currStrokes: InpaintStrokePath[],
      currPins: InpaintEditPin[],
      currArrows: InpaintMoveArrow[] = arrows
    ) => {
      const next = [
        ...undoStackRef.current.slice(-39),
        { strokes: currStrokes, pins: currPins, arrows: currArrows },
      ]
      undoStackRef.current = next
      setUndoStack(next)
    },
    [arrows]
  )

  const undo = useCallback(() => {
    const prev = undoStackRef.current
    if (prev.length === 0) return
    const last = prev[prev.length - 1]
    const next = prev.slice(0, -1)
    undoStackRef.current = next
    setUndoStack(next)
    setStrokes(last.strokes)
    setPins(last.pins)
    setArrows(last.arrows ?? [])
    setActivePinId((curr) =>
      curr && last.pins.some((p) => p.id === curr) ? curr : null
    )
  }, [])

  const clearMarks = useCallback(() => {
    undoStackRef.current = []
    setStrokes([])
    setPins([])
    setArrows([])
    setUndoStack([])
    setHasVisibleMask(false)
    setActivePinId(null)
  }, [])

  const updatePinNote = useCallback((pinId: string, note: string) => {
    setPins((prev) => prev.map((p) => (p.id === pinId ? { ...p, note } : p)))
  }, [])

  const removePin = useCallback(
    (pinId: string) => {
      pushUndoSnapshot(strokes, pins, arrows)
      setPins((prev) => prev.filter((p) => p.id !== pinId))
      setActivePinId((curr) => (curr === pinId ? null : curr))
    },
    [arrows, pins, pushUndoSnapshot, strokes]
  )

  const removeArrow = useCallback(
    (arrowId: string) => {
      pushUndoSnapshot(strokes, pins, arrows)
      setArrows((prev) => prev.filter((a) => a.id !== arrowId))
    },
    [arrows, pins, pushUndoSnapshot, strokes]
  )

  const buildAndUploadPayload = useCallback(
    async (opts: {
      isAuthenticated: boolean
      onRequireAuth: () => void
      onBeforeUpload?: () => boolean
      resolveSourceUrl?: () => Promise<string>
      instructionOverride?: string
      pinDefaultNote?: string
      ignoreArrows?: boolean
    }): Promise<LocalEditPayload | null> => {
      if (!imageUrl || imgLoadError) return null
      const hasStrokes = hasVisibleMask
      const hasPins = pins.length > 0
      const effectiveArrows = opts.ignoreArrows ? [] : arrows
      const hasArrows = effectiveArrows.length > 0

      if (!hasStrokes && !hasPins && !hasArrows) {
        toast.error('请先在画面上涂抹区域、放置图钉，或拖出移位箭头')
        return null
      }
      const effectivePins =
        opts.pinDefaultNote && hasPins
          ? pins.map((p) => (p.note.trim() ? p : { ...p, note: opts.pinDefaultNote! }))
          : pins
      const effectiveInstruction =
        opts.instructionOverride !== undefined ? opts.instructionOverride : instruction
      const emptyPinIndices = effectivePins
        .map((p, idx) => (!p.note.trim() ? idx + 1 : null))
        .filter((n): n is number => n !== null)
      if (hasPins && emptyPinIndices.length > 0) {
        const firstEmpty = effectivePins.find((p) => !p.note.trim())
        if (firstEmpty) setActivePinId(firstEmpty.id)
        toast.error(`请填写图钉 ${emptyPinIndices.join('、')} 的修改内容，或删除空图钉`)
        return null
      }
      if (hasStrokes && !hasPins && !hasArrows && !effectiveInstruction.trim()) {
        toast.error('请描述涂抹区域想修改的内容')
        return null
      }
      if (!opts.isAuthenticated) {
        opts.onRequireAuth()
        return null
      }
      if (opts.onBeforeUpload && opts.onBeforeUpload() === false) {
        return null
      }

      const imgEl = imageRef.current
      if (!imgEl || !imgEl.complete || imgEl.naturalWidth === 0) {
        toast.error('原图尚未加载完成，请稍后重试')
        return null
      }

      setSubmitting(true)
      try {
        const resolvedSourceUrl = opts.resolveSourceUrl
          ? await opts.resolveSourceUrl()
          : imageUrl
        const payload = await prepareLocalEditPayload({
          sourceUrl: resolvedSourceUrl,
          imgEl,
          maskCanvas: overlayCanvasRef.current,
          hasVisibleMask: hasStrokes,
          pins: effectivePins,
          arrows: effectiveArrows,
          instruction: effectiveInstruction,
        })
        playCameraShutter()
        return payload
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '标注图上传失败，请重试')
        return null
      } finally {
        setSubmitting(false)
      }
    },
    [arrows, hasVisibleMask, imageUrl, imgLoadError, instruction, pins]
  )

  return {
    imageRef,
    overlayCanvasRef,
    tool,
    setTool,
    brushSize,
    setBrushSize,
    strokes,
    setStrokes,
    pins,
    setPins,
    arrows,
    setArrows,
    undoStack,
    hasVisibleMask,
    activePinId,
    setActivePinId,
    instruction,
    setInstruction,
    submitting,
    imgSize,
    setImgSize,
    imgLoadError,
    setImgLoadError,
    imgRetryKey,
    setImgRetryKey,
    canUndo: undoStack.length > 0,
    hasAnyMark: hasVisibleMask || strokes.length > 0 || pins.length > 0 || arrows.length > 0,
    pushUndoSnapshot,
    undo,
    clearMarks,
    updatePinNote,
    removePin,
    removeArrow,
    reset,
    buildAndUploadPayload,
  }
}

export type StudioInlineInpaintController = ReturnType<typeof useStudioInlineInpaint>

/* ============================================================================
 * 1. 顶部悬浮原地标注工具条（替换成片操作条，零弹窗、零重复入口）
 * ============================================================================ */

export function StudioInlineInpaintToolbar({
  inpaint,
  onExit,
  embedded = false,
  disableArrowTool = false,
  disableArrowHint,
}: {
  inpaint: StudioInlineInpaintController
  onExit?: () => void
  embedded?: boolean
  disableArrowTool?: boolean
  disableArrowHint?: string
}) {
  const prefersReduced = useReducedMotion()
  const pillTransition = prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP

  return (
    <motion.div
      initial={prefersReduced ? false : { opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
      className={cn(
        'flex max-w-full flex-wrap items-center gap-1.5',
        !embedded && 'atelier-glass rounded-2xl px-2 py-1 sm:rounded-full'
      )}
    >
      {/* 三态精密工具滑块（涂抹 / 图钉 / 橡皮） */}
      <div
        role="radiogroup"
        aria-label="选择局部重绘工具"
        className="inline-flex items-center rounded-full bg-secondary/70 p-0.5 dark:bg-white/[0.08]"
      >
        {(
          [
            {
              id: 'brush',
              label: '涂抹',
              title: '涂抹选区：自由圈选任意区域，纯涂抹可严格锁定周边像素',
              icon: Paintbrush2Icon,
            },
            {
              id: 'pin',
              label: inpaint.pins.length > 0 ? `图钉 ${inpaint.pins.length}/${INPAINT_MAX_PINS}` : '图钉',
              title: '打图钉：点选完整物体自动识别轮廓，支持一次改多处',
              icon: MapPinIcon,
            },
            {
              id: 'arrow',
              label:
                inpaint.arrows.length > 0
                  ? `移位 ${inpaint.arrows.length}/${INPAINT_MAX_ARROWS}`
                  : '移位',
              title: '移位箭头：按住从物体起点拖到目标位置，自动搬移并补全背景与倒影',
              icon: MoveUpRightIcon,
            },
            { id: 'erase', label: '橡皮', title: '擦除涂抹区域', icon: EraserIcon },
          ] as const
        ).map((item) => {
          const isArrowDisabled = item.id === 'arrow' && disableArrowTool
          const active = inpaint.tool === item.id && !isArrowDisabled
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={isArrowDisabled}
              title={isArrowDisabled ? (disableArrowHint || '当前模式暂不支持移位箭头') : item.title}
              onClick={() => {
                if (isArrowDisabled) return
                playMechanicalSwitch(active ? 0.94 : 1.05)
                inpaint.setTool(item.id)
              }}
              className={cn(
                'relative inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap transition-colors',
                isArrowDisabled
                  ? 'cursor-not-allowed text-muted-foreground/45'
                  : active
                    ? 'cursor-pointer text-background dark:text-[#F5C443]'
                    : 'cursor-pointer text-muted-foreground hover:text-foreground'
              )}
            >
              {active && (
                <motion.span
                  layoutId="studio-inline-inpaint-tool"
                  transition={pillTransition}
                  className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-xs dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/45"
                />
              )}
              <Icon className="relative z-10 size-3.5" />
              <span className="relative z-10">{item.label}</span>
            </button>
          )
        })}
      </div>

      {/* 画笔尺寸滑块 */}
      {inpaint.tool !== 'pin' && inpaint.tool !== 'arrow' && (
        <label className="inline-flex items-center gap-1.5 px-1 text-xs text-muted-foreground sm:px-1.5">
          <span className="w-8 text-right font-mono tabular-nums">{inpaint.brushSize}px</span>
          <input
            type="range"
            aria-label="调整涂抹画笔大小"
            min={12}
            max={96}
            value={inpaint.brushSize}
            onChange={(e) => inpaint.setBrushSize(Number(e.target.value))}
            className="w-16 cursor-pointer accent-[#D9381E] sm:w-20"
          />
        </label>
      )}

      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border/80" />

      <button
        type="button"
        disabled={!inpaint.canUndo}
        onClick={() => {
          playBrassDialTick()
          inpaint.undo()
        }}
        title={`撤销上一步（${formatShortcut('Z')}）`}
        aria-label="撤销上一步标注"
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
      >
        <RotateCcwIcon className="size-3.5" />
      </button>

      <button
        type="button"
        disabled={!inpaint.hasAnyMark}
        onClick={() => {
          playMechanicalSwitch(0.86)
          inpaint.clearMarks()
        }}
        title="清空全部标注"
        aria-label="清空全部标注"
        className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-destructive/12 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Trash2Icon className="size-3.5" />
      </button>

      {onExit && (
        <button
          type="button"
          onClick={() => {
            playMechanicalSwitch(0.9)
            onExit()
          }}
          title="退出局部重绘（Esc）"
          aria-label="退出局部重绘"
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/60 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
        >
          <XIcon className="size-3.5" />
          <span className="hidden sm:inline">退出</span>
        </button>
      )}
    </motion.div>
  )
}

/* ============================================================================
 * 2. 主画布 1:1 像素对齐的原地涂抹与图钉舞台
 * ============================================================================ */

export function StudioInlineInpaintCanvas({
  imageUrl,
  inpaint,
  onFocusPinInput,
}: {
  imageUrl: string
  inpaint: StudioInlineInpaintController
  onFocusPinInput?: (pinId: string) => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const brushRingRef = useRef<HTMLDivElement | null>(null)
  const redrawRafRef = useRef<number | null>(null)
  const activeStrokeRef = useRef<InpaintStrokePath | null>(null)
  const draggingPinIdRef = useRef<string | null>(null)
  const pinDragSnapshotRef = useRef<{
    pinId: string
    nx: number
    ny: number
    snapshot: InpaintUndoSnapshot
  } | null>(null)
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  const { imageRef, setImgSize } = inpaint
  useEffect(() => {
    const imgEl = imageRef.current
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      setImgSize((prev) =>
        prev.w === imgEl.naturalWidth && prev.h === imgEl.naturalHeight
          ? prev
          : { w: imgEl.naturalWidth, h: imgEl.naturalHeight }
      )
    }
  }, [imageRef, imageUrl, setImgSize])

  useEffect(() => {
    return () => {
      if (redrawRafRef.current !== null) {
        cancelAnimationFrame(redrawRafRef.current)
        redrawRafRef.current = null
      }
    }
  }, [])

  const hideBrushRing = useCallback(() => {
    const ring = brushRingRef.current
    if (ring) ring.style.opacity = '0'
  }, [])

  useEffect(() => {
    if (inpaint.tool === 'pin' || inpaint.tool === 'arrow') hideBrushRing()
  }, [hideBrushRing, inpaint.tool])

  const canvasRectRef = useRef<DOMRect | null>(null)
  const maskSnapshotRef = useRef<HTMLCanvasElement | null>(null)
  const lastRingDiaRef = useRef<number>(-1)
  const pinMoveRafRef = useRef<number | null>(null)
  const pinPendingMoveRef = useRef<{ pinId: string; nx: number; ny: number } | null>(null)

  useEffect(() => {
    const clearRect = () => {
      canvasRectRef.current = null
    }
    window.addEventListener('resize', clearRect, { passive: true })
    window.addEventListener('scroll', clearRect, { capture: true, passive: true })
    return () => {
      window.removeEventListener('resize', clearRect)
      window.removeEventListener('scroll', clearRect, { capture: true })
      if (pinMoveRafRef.current !== null) {
        cancelAnimationFrame(pinMoveRafRef.current)
        pinMoveRafRef.current = null
      }
      if (maskSnapshotRef.current) {
        maskSnapshotRef.current.width = 0
        maskSnapshotRef.current.height = 0
        maskSnapshotRef.current = null
      }
    }
  }, [])

  const updateBrushRingDom = (xPx: number, yPx: number, rectW: number) => {
    const ring = brushRingRef.current
    if (!ring || inpaint.tool === 'pin') return
    const scaleFactor = Math.max(0.6, inpaint.imgSize.w / 640)
    const strokeDia = Math.round(inpaint.brushSize * scaleFactor)
    const displayDia = Math.max(10, Math.round((strokeDia / Math.max(1, inpaint.imgSize.w)) * rectW))
    if (lastRingDiaRef.current !== displayDia) {
      lastRingDiaRef.current = displayDia
      ring.style.width = `${displayDia}px`
      ring.style.height = `${displayDia}px`
    }
    ring.style.transform = `translate3d(${xPx}px, ${yPx}px, 0) translate(-50%, -50%)`
    ring.style.opacity = '1'
  }

  const scheduleLiveRedraw = (stroke: InpaintStrokePath) => {
    if (redrawRafRef.current !== null) return
    redrawRafRef.current = requestAnimationFrame(() => {
      redrawRafRef.current = null
      redrawInpaintMaskFromSnapshot(
        inpaint.overlayCanvasRef.current,
        maskSnapshotRef.current,
        stroke
      )
    })
  }

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const sync = () => {
      const rect = el.getBoundingClientRect()
      setBoxSize((prev) =>
        Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
          ? prev
          : { w: rect.width, h: rect.height }
      )
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const fitted = (() => {
    if (boxSize.w <= 0 || boxSize.h <= 0 || inpaint.imgSize.w <= 0 || inpaint.imgSize.h <= 0) {
      return null
    }
    const scale = Math.min(boxSize.w / inpaint.imgSize.w, boxSize.h / inpaint.imgSize.h)
    return {
      w: Math.max(48, Math.floor(inpaint.imgSize.w * scale)),
      h: Math.max(48, Math.floor(inpaint.imgSize.h * scale)),
    }
  })()

  const getNormalizedPoint = (clientX: number, clientY: number, forceFreshRect = false) => {
    const canvas = inpaint.overlayCanvasRef.current
    if (!canvas) return { nx: 0.5, ny: 0.5, x: 0, y: 0, xPx: 0, yPx: 0, rectW: 1 }
    const rect =
      !forceFreshRect && canvasRectRef.current
        ? canvasRectRef.current
        : (canvasRectRef.current = canvas.getBoundingClientRect())
    const w = Math.max(1, rect.width)
    const h = Math.max(1, rect.height)
    const nx = Math.min(1, Math.max(0, (clientX - rect.left) / w))
    const ny = Math.min(1, Math.max(0, (clientY - rect.top) / h))
    return {
      nx,
      ny,
      x: nx * canvas.width,
      y: ny * canvas.height,
      xPx: nx * w,
      yPx: ny * h,
      rectW: w,
    }
  }

  const activePointerIdRef = useRef<number | null>(null)
  const [draftArrow, setDraftArrow] = useState<{
    fromNx: number
    fromNy: number
    toNx: number
    toNy: number
  } | null>(null)
  const draftArrowRef = useRef<{
    fromNx: number
    fromNy: number
    toNx: number
    toNy: number
  } | null>(null)

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || inpaint.imgLoadError) return
    const canvas = inpaint.overlayCanvasRef.current
    if (!canvas || canvas.width === 0 || canvas.height === 0) return
    const pt = getNormalizedPoint(e.clientX, e.clientY, true)

    if (inpaint.tool === 'pin') {
      if (inpaint.pins.length >= INPAINT_MAX_PINS) {
        toast.info(`单次最多标注 ${INPAINT_MAX_PINS} 个图钉`)
        return
      }
      playBrassDialTick()
      const nextId = `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      inpaint.pushUndoSnapshot(inpaint.strokes, inpaint.pins, inpaint.arrows)
      inpaint.setPins((prev) => [...prev, { id: nextId, nx: pt.nx, ny: pt.ny, note: '' }])
      inpaint.setActivePinId(nextId)
      onFocusPinInput?.(nextId)
      return
    }

    if (inpaint.tool === 'arrow') {
      if (inpaint.arrows.length >= INPAINT_MAX_ARROWS) {
        toast.info(`单次最多绘制 ${INPAINT_MAX_ARROWS} 条移位箭头`)
        return
      }
      if (activePointerIdRef.current !== null) return
      activePointerIdRef.current = e.pointerId
      e.currentTarget.setPointerCapture(e.pointerId)
      const initial = { fromNx: pt.nx, fromNy: pt.ny, toNx: pt.nx, toNy: pt.ny }
      draftArrowRef.current = initial
      setDraftArrow(initial)
      return
    }

    if (activePointerIdRef.current !== null) return
    activePointerIdRef.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    updateBrushRingDom(pt.xPx, pt.yPx, pt.rectW)
    maskSnapshotRef.current = snapshotInpaintMaskCanvas(
      inpaint.overlayCanvasRef.current,
      maskSnapshotRef.current
    )
    const scaleFactor = Math.max(0.6, inpaint.imgSize.w / 640)
    const stroke: InpaintStrokePath = {
      mode: inpaint.tool,
      size: Math.round(inpaint.brushSize * scaleFactor),
      points: [{ x: pt.x, y: pt.y }],
    }
    activeStrokeRef.current = stroke
    redrawInpaintMaskFromSnapshot(
      inpaint.overlayCanvasRef.current,
      maskSnapshotRef.current,
      stroke
    )
  }

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedPoint(e.clientX, e.clientY)
    if (inpaint.tool === 'arrow') {
      if (activePointerIdRef.current !== e.pointerId || !draftArrowRef.current) return
      const next = { ...draftArrowRef.current, toNx: pt.nx, toNy: pt.ny }
      draftArrowRef.current = next
      setDraftArrow(next)
      return
    }
    if (inpaint.tool !== 'pin') {
      updateBrushRingDom(pt.xPx, pt.yPx, pt.rectW)
    }

    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) return
    const current = activeStrokeRef.current
    if (!current) return
    const lastPt = current.points[current.points.length - 1]
    if (lastPt && Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 2.5) return
    current.points.push({ x: pt.x, y: pt.y })
    scheduleLiveRedraw(current)
  }

  const handleCanvasPointerUp = (e?: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e && e.pointerType !== 'mouse') {
      hideBrushRing()
    }
    if (e && activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
      return
    }
    activePointerIdRef.current = null
    if (draftArrowRef.current) {
      const done = draftArrowRef.current
      draftArrowRef.current = null
      setDraftArrow(null)
      if (Math.hypot(done.toNx - done.fromNx, done.toNy - done.fromNy) >= 0.03) {
        playBrassDialTick()
        const id = `arrow_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        inpaint.pushUndoSnapshot(inpaint.strokes, inpaint.pins, inpaint.arrows)
        inpaint.setArrows((prev) => [...prev, { id, ...done }])
      }
      return
    }
    const finished = activeStrokeRef.current
    if (!finished) return
    activeStrokeRef.current = null
    if (redrawRafRef.current !== null) {
      cancelAnimationFrame(redrawRafRef.current)
      redrawRafRef.current = null
    }
    inpaint.pushUndoSnapshot(inpaint.strokes, inpaint.pins, inpaint.arrows)
    inpaint.setStrokes((prev) => [...prev, finished])
  }

  const handlePinPointerDown = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    canvasRectRef.current = inpaint.overlayCanvasRef.current?.getBoundingClientRect() ?? null
    draggingPinIdRef.current = pinId
    const targetPin = inpaint.pins.find((p) => p.id === pinId)
    if (targetPin) {
      pinDragSnapshotRef.current = {
        pinId,
        nx: targetPin.nx,
        ny: targetPin.ny,
        snapshot: { strokes: inpaint.strokes, pins: inpaint.pins, arrows: inpaint.arrows },
      }
    }
    inpaint.setActivePinId(pinId)
    onFocusPinInput?.(pinId)
  }

  const handlePinPointerMove = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingPinIdRef.current !== pinId) return
    e.stopPropagation()
    const pt = getNormalizedPoint(e.clientX, e.clientY)
    pinPendingMoveRef.current = { pinId, nx: pt.nx, ny: pt.ny }
    if (pinMoveRafRef.current === null) {
      pinMoveRafRef.current = requestAnimationFrame(() => {
        pinMoveRafRef.current = null
        const pending = pinPendingMoveRef.current
        pinPendingMoveRef.current = null
        if (!pending) return
        inpaint.setPins((prev) =>
          prev.map((p) =>
            p.id === pending.pinId ? { ...p, nx: pending.nx, ny: pending.ny } : p
          )
        )
      })
    }
  }

  const handlePinPointerUp = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingPinIdRef.current !== pinId) return
    e.stopPropagation()
    draggingPinIdRef.current = null
    if (pinMoveRafRef.current !== null) {
      cancelAnimationFrame(pinMoveRafRef.current)
      pinMoveRafRef.current = null
    }
    const pending = pinPendingMoveRef.current
    pinPendingMoveRef.current = null
    if (pending && pending.pinId === pinId) {
      inpaint.setPins((prev) =>
        prev.map((p) => (p.id === pending.pinId ? { ...p, nx: pending.nx, ny: pending.ny } : p))
      )
    }
    const dragSnap = pinDragSnapshotRef.current
    pinDragSnapshotRef.current = null
    if (dragSnap && dragSnap.pinId === pinId) {
      const movedPin = inpaint.pins.find((p) => p.id === pinId)
      const finalNx = pending && pending.pinId === pinId ? pending.nx : movedPin?.nx
      const finalNy = pending && pending.pinId === pinId ? pending.ny : movedPin?.ny
      if (
        finalNx !== undefined &&
        finalNy !== undefined &&
        (Math.abs(finalNx - dragSnap.nx) > 0.002 || Math.abs(finalNy - dragSnap.ny) > 0.002)
      ) {
        inpaint.pushUndoSnapshot(
          dragSnap.snapshot.strokes,
          dragSnap.snapshot.pins,
          dragSnap.snapshot.arrows
        )
      }
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative flex size-full max-w-[1160px] items-center justify-center p-1 sm:p-2"
    >
      {inpaint.imgLoadError ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-border bg-card/85 px-6 py-8 text-center text-xs text-muted-foreground">
          <span>原图加载失败，请检查网络后重试</span>
          <button
            type="button"
            onClick={() => {
              inpaint.setImgLoadError(false)
              inpaint.setImgRetryKey((k) => k + 1)
            }}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:border-foreground/35"
          >
            <RotateCcwIcon className="size-3.5" />
            <span>重新加载</span>
          </button>
        </div>
      ) : (
        <div
          style={fitted ? { width: fitted.w, height: fitted.h } : undefined}
          className={cn(
            'relative overflow-visible rounded-2xl ring-2 ring-[#D9381E]/55 shadow-[0_20px_54px_rgba(0,0,0,0.18)] dark:ring-[#FF7A63]/55 dark:shadow-[0_24px_64px_rgba(0,0,0,0.62)]',
            !fitted && 'max-h-full max-w-full'
          )}
        >
          <img
            key={`${imageUrl}-${inpaint.imgRetryKey}`}
            ref={inpaint.imageRef}
            src={imageUrl}
            alt="局部重绘原图"
            crossOrigin="anonymous"
            onLoad={(e) => {
              inpaint.setImgLoadError(false)
              const el = e.currentTarget
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                inpaint.setImgSize({ w: el.naturalWidth, h: el.naturalHeight })
              }
            }}
            onError={() => inpaint.setImgLoadError(true)}
            className="block size-full rounded-2xl object-contain select-none"
            draggable={false}
          />

          <canvas
            ref={inpaint.overlayCanvasRef}
            width={inpaint.imgSize.w}
            height={inpaint.imgSize.h}
            onPointerEnter={() => {
              canvasRectRef.current = inpaint.overlayCanvasRef.current?.getBoundingClientRect() ?? null
            }}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onLostPointerCapture={handleCanvasPointerUp}
            onPointerLeave={() => {
              canvasRectRef.current = null
              if (!activeStrokeRef.current) hideBrushRing()
            }}
            className={cn(
              'absolute inset-0 size-full touch-none rounded-2xl',
              inpaint.tool === 'pin' ? 'cursor-copy' : 'cursor-crosshair'
            )}
          />

          {/* 跟随指针的零延迟笔刷/橡皮圆环预览（纯 DOM ref + GPU transform，零 React 重渲染） */}
          <div
            ref={brushRingRef}
            aria-hidden="true"
            style={{
              left: 0,
              top: 0,
              opacity: 0,
              willChange: 'transform',
            }}
            className={cn(
              'pointer-events-none absolute z-30 rounded-full border-2',
              inpaint.tool === 'brush'
                ? 'border-[#D9381E] bg-[#D9381E]/18 shadow-[0_0_0_1px_rgba(255,255,255,0.85)]'
                : 'border-dashed border-foreground bg-background/20 shadow-[0_0_0_1px_rgba(255,255,255,0.75)]'
            )}
          />

          {/* 蓝色虚线移位箭头浮层（支持实时拖拽与点击删除） */}
          {(inpaint.arrows.length > 0 || draftArrow) && (
            <svg
              aria-hidden="true"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 z-15 size-full"
            >
              <defs>
                <marker
                  id="inpaint-move-arrowhead"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8"
                  refY="5"
                  orient="auto"
                >
                  <path d="M0,1 L9,5 L0,9 Z" fill="#2563EB" stroke="#FFFFFF" strokeWidth="1" />
                </marker>
              </defs>
              {[
                ...inpaint.arrows.map((a) => ({ ...a, draft: false })),
                ...(draftArrow ? [{ id: 'draft', ...draftArrow, draft: true }] : []),
              ].map((arrow) => (
                <g key={arrow.id} opacity={arrow.draft ? 0.85 : 1}>
                  <line
                    x1={arrow.fromNx * 1000}
                    y1={arrow.fromNy * 1000}
                    x2={arrow.toNx * 1000}
                    y2={arrow.toNy * 1000}
                    stroke="#FFFFFF"
                    strokeWidth="9"
                    strokeDasharray="16 10"
                    strokeLinecap="round"
                  />
                  <line
                    x1={arrow.fromNx * 1000}
                    y1={arrow.fromNy * 1000}
                    x2={arrow.toNx * 1000}
                    y2={arrow.toNy * 1000}
                    stroke="#2563EB"
                    strokeWidth="5"
                    strokeDasharray="16 10"
                    strokeLinecap="round"
                    markerEnd="url(#inpaint-move-arrowhead)"
                  />
                  <circle
                    cx={arrow.fromNx * 1000}
                    cy={arrow.fromNy * 1000}
                    r="11"
                    fill="#2563EB"
                    stroke="#FFFFFF"
                    strokeWidth="3"
                  />
                </g>
              ))}
            </svg>
          )}

          {inpaint.tool === 'arrow' &&
            inpaint.arrows.map((arrow, idx) => (
              <button
                key={`del-${arrow.id}`}
                type="button"
                aria-label={`移除移位箭头 ${idx + 1}`}
                title="点击移除该移位箭头"
                onClick={(e) => {
                  e.stopPropagation()
                  playMechanicalSwitch(0.84)
                  inpaint.removeArrow(arrow.id)
                }}
                style={{
                  left: `${((arrow.fromNx + arrow.toNx) / 2) * 100}%`,
                  top: `${((arrow.fromNy + arrow.toNy) / 2) * 100}%`,
                }}
                className="absolute z-25 flex size-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white bg-[#2563EB] text-white shadow-sm transition-transform hover:scale-115 hover:bg-destructive"
              >
                <XIcon className="size-3" />
              </button>
            ))}

          {/* 可拖动编号图钉浮标 */}
          {inpaint.pins.map((pin, idx) => {
            const isFocused = inpaint.activePinId === pin.id
            if (inpaint.tool !== 'pin') {
              return (
                <span
                  key={pin.id}
                  aria-hidden="true"
                  style={{
                    left: `${pin.nx * 100}%`,
                    top: `${pin.ny * 100}%`,
                  }}
                  className="pointer-events-none absolute z-20 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[#D9381E] font-mono text-xs font-extrabold text-white opacity-75 shadow-md"
                >
                  {idx + 1}
                </span>
              )
            }
            return (
              <button
                key={pin.id}
                type="button"
                aria-label={`图钉 ${idx + 1}，按住拖动调整位置`}
                onPointerDown={(e) => handlePinPointerDown(pin.id, e)}
                onPointerMove={(e) => handlePinPointerMove(pin.id, e)}
                onPointerUp={(e) => handlePinPointerUp(pin.id, e)}
                onPointerCancel={(e) => handlePinPointerUp(pin.id, e)}
                onLostPointerCapture={(e) => handlePinPointerUp(pin.id, e)}
                style={{
                  left: `${pin.nx * 100}%`,
                  top: `${pin.ny * 100}%`,
                }}
                className={cn(
                  'absolute z-20 flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-[#D9381E] font-mono text-xs font-extrabold text-white shadow-md transition-transform active:cursor-grabbing',
                  isFocused ? 'scale-120 ring-4 ring-[#D9381E]/35' : 'hover:scale-110'
                )}
              >
                {idx + 1}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* ============================================================================
 * 3. 底部悬浮指令坞 · 原地局部改图态（不碰原有配方与草稿，丝滑原地重绘）
 * ============================================================================ */

export function StudioInlineInpaintDock({
  s,
  inpaint,
  effectiveTray,
  activeBrushName,
  activeBrushColor,
  onToggleTray,
  onSubmit,
  pinInputRefs,
}: {
  s: StudioLayoutProps
  inpaint: StudioInlineInpaintController
  effectiveTray: 'assets' | 'brush' | 'style' | 'ratio' | null
  activeBrushName: string
  activeBrushColor: string
  onToggleTray: (key: 'brush' | 'ratio') => void
  onSubmit: () => void
  pinInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
}) {
  const hasPins = inpaint.pins.length > 0
  const hasStrokes = inpaint.hasVisibleMask
  const hasArrows = inpaint.arrows.length > 0
  const disabled =
    inpaint.submitting ||
    !s.hydrated ||
    s.showGeneratingState ||
    (Boolean(s.user) && (!s.activeProviderReady || !s.activeProfileModeCompatible))

  return (
    <div className="atelier-glass rounded-[24px] border-[#D9381E]/35 p-2.5 shadow-[0_12px_40px_rgba(217,56,30,0.08)] sm:p-3 dark:border-[#FF7A63]/35">
      {/* 顶部上下文条：有图钉时展示编号输入条，否则展示精简局部改图状态 */}
      <div className="mb-2 border-b border-border/75 px-1 pb-2">
        {hasPins ? (
          <div className="space-y-1.5">
            {inpaint.pins.map((pin, idx) => {
              const badge = INPAINT_CIRCLED_NUMS[idx] || `#${idx + 1}`
              const focused = inpaint.activePinId === pin.id
              return (
                <div
                  key={pin.id}
                  onClick={() => inpaint.setActivePinId(pin.id)}
                  className={cn(
                    'flex items-center gap-1.5 rounded-xl border px-2 py-1 transition-colors',
                    focused
                      ? 'border-[#D9381E]/60 bg-[#D9381E]/8'
                      : 'border-border/80 bg-secondary/45'
                  )}
                >
                  <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#D9381E] font-mono text-xs font-bold text-white">
                    {badge}
                  </span>
                  <Input
                    ref={(el) => {
                      pinInputRefs.current[pin.id] = el
                    }}
                    value={pin.note}
                    onFocus={() => inpaint.setActivePinId(pin.id)}
                    onChange={(e) => inpaint.updatePinNote(pin.id, e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !disabled) {
                        e.preventDefault()
                        onSubmit()
                      }
                    }}
                    placeholder={`填写图钉 ${idx + 1} 要修改的内容，例如：换成银色发夹`}
                    aria-label={`图钉 ${idx + 1} 修改内容`}
                    className="h-7 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 sm:text-xs"
                  />
                  <button
                    type="button"
                    aria-label={`移除图钉 ${idx + 1}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      playMechanicalSwitch(0.84)
                      inpaint.removePin(pin.id)
                    }}
                    className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/12 hover:text-destructive"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            {s.previewUrl && (
              <img
                src={s.previewUrl}
                alt="待修改原图"
                className="size-7 shrink-0 rounded-lg border border-border/80 object-cover"
              />
            )}
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#D9381E]/12 px-2.5 py-0.5 text-xs font-bold text-[#C42F16] dark:text-[#FF8A75]">
              <MapPinIcon className="size-3" />
              <span>局部重绘</span>
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {hasArrows && !hasStrokes
                ? `已绘制 ${inpaint.arrows.length} 条移位箭头，可直接重绘或补充细节`
                : hasStrokes
                  ? '已标记涂抹区域，下方写明改动后直接重绘'
                  : '在上方成品图上涂抹区域、打图钉，或切换「移位」拖拽移动物体'}
            </span>
          </div>
        )}
      </div>

      {/* 主输入行 + 色值与唯一朱砂局部重绘按钮 */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="relative min-w-0 flex-1">
          <Textarea
            id="studio-inline-inpaint-input"
            aria-label="局部修改说明"
            rows={2}
            maxLength={2000}
            value={inpaint.instruction}
            onChange={(e) => inpaint.setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !disabled) {
                e.preventDefault()
                onSubmit()
              }
            }}
            placeholder={
              hasArrows && !hasStrokes && !hasPins
                ? '可选：补充光影或姿态细节，留空将直接按移位箭头移动物体并补全背景…'
                : hasPins && !hasStrokes
                  ? '可选：补充整体光影或细节要求，留空将仅按上方图钉修改…'
                  : '描述涂抹区域想改成什么，例如：换成米白色羊绒长风衣…'
            }
            className="max-h-[96px] min-h-[44px] resize-none border-0 bg-transparent px-2 py-1.5 text-base leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-0 sm:text-sm"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:min-w-[260px]">
          <HexColorInsertChip
            disabled={disabled}
            className="h-10 px-3"
            onInsertHex={(hex) => {
              if (hasPins && !hasStrokes) {
                const targetPin =
                  inpaint.pins.find((p) => p.id === inpaint.activePinId) ??
                  inpaint.pins[inpaint.pins.length - 1]
                if (targetPin) {
                  inpaint.updatePinNote(
                    targetPin.id,
                    targetPin.note.trim() ? `${targetPin.note.trim()}（${hex}）` : `${hex} 色`
                  )
                  return
                }
              }
              inpaint.setInstruction((prev) =>
                prev.trim() ? `${prev.trim()}（${hex}）` : `改为 ${hex} 色`
              )
            }}
          />
          <Button
            type="button"
            disabled={disabled}
            onClick={onSubmit}
            className={cn(
              'group relative h-10 flex-1 justify-between overflow-hidden rounded-full border-0 py-1 pr-1.5 pl-4 text-xs font-bold tracking-tight sm:text-sm',
              s.insufficientCredits || s.userQueueFull
                ? 'bg-[#855B00] text-white hover:bg-[#6E4B00] dark:bg-[#B88300] dark:hover:bg-[#9E7000]'
                : 'skin-accent-btn'
            )}
          >
            <span className="relative z-10 flex min-w-0 items-center gap-2">
              {inpaint.submitting ? (
                <span className="truncate">准备标注中…</span>
              ) : !s.user ? (
                <>
                  <LogInIcon className="size-4 shrink-0" />
                  <span className="truncate">
                    {s.providersLoaded && s.activeCost > 0
                      ? `登录后局部重绘 · ${s.activeCost} 积分`
                      : '登录后局部重绘'}
                  </span>
                </>
              ) : s.userQueueFull ? (
                <span className="truncate">队列已满</span>
              ) : !s.activeProviderReady ? (
                <span className="truncate">画笔暂不可用</span>
              ) : !s.activeProfileModeCompatible ? (
                <span className="truncate">请换支持改图的画笔</span>
              ) : s.insufficientCredits ? (
                <span className="truncate">积分不足（需 {s.activeCost} 积分）</span>
              ) : (
                <>
                  <SparklesIcon className="size-4 shrink-0" />
                  <span className="truncate">
                    {s.activeCost > 0 ? `局部重绘 · ${s.activeCost} 积分` : '局部重绘'}
                  </span>
                </>
              )}
            </span>
            <span
              aria-hidden="true"
              className="ml-2 flex size-8 shrink-0 items-center justify-center rounded-full bg-white/20 text-white transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            >
              {inpaint.submitting ? (
                <LoaderCircleIcon className="size-4 animate-spin" />
              ) : (
                <ArrowUpRightIcon className="size-4" />
              )}
            </span>
          </Button>
        </div>
      </div>

      {/* 底部精简参数行：仅保留画笔与清晰度，原比例自动保持一致 */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/75 pt-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            title={activeBrushName}
            onClick={() => onToggleTray('brush')}
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
              effectiveTray === 'brush'
                ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
            )}
          >
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: activeBrushColor }}
            />
            <span className="max-w-[160px] truncate">{activeBrushName}</span>
          </button>

          {s.activeProfileResolutions.length >= 2 && (
            <button
              type="button"
              onClick={() => onToggleTray('ratio')}
              className={cn(
                'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                effectiveTray === 'ratio'
                  ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                  : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
              )}
            >
              <RatioIcon className="size-3.5" />
              <span>
                原比例
                {s.activeResolution ? (
                  <>
                    {' · '}
                    <span className="font-mono tabular-nums">{s.activeResolution}</span>
                  </>
                ) : null}
              </span>
            </button>
          )}
        </div>

        <span className="hidden text-xs text-muted-foreground/75 sm:inline">
          <span className="font-mono">[ ]</span> 调画笔 ·{' '}
          <span className="font-mono">{formatShortcut('Z')}</span> 撤销 ·{' '}
          <span className="font-mono">Esc</span> 退出
        </span>
      </div>
    </div>
  )
}
