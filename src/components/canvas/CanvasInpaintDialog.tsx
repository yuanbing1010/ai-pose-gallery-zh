import { useEffect, useEffectEvent, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  EraserIcon,
  LoaderCircleIcon,
  MapPinIcon,
  MoveUpRightIcon,
  Paintbrush2Icon,
  RotateCcwIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { HexColorInsertChip } from '@/components/common/HexColorInsertChip'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  INPAINT_MAX_ARROWS,
  INPAINT_MAX_PINS,
  buildCleanLocalEditSummary,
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
import { toast } from '@/lib/notifications'
import { playBrassDialTick, playCameraShutter, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { LocalEditPayload } from '../../../shared/studio'
import type { CanvasImageNode } from './types'

const MAX_PINS = INPAINT_MAX_PINS

type StrokePath = InpaintStrokePath
export type EditPin = InpaintEditPin

export interface LocalInpaintResult {
  instruction: string
  localEdit: LocalEditPayload
  maskAssetUrl?: string
  maskR2Key?: string
  autoRun: boolean
  pinCount: number
  hasMaskStrokes: boolean
}

export interface InpaintSubmission extends LocalInpaintResult {
  sourceNode: CanvasImageNode
}

// oxlint-disable-next-line react/only-export-components
export function buildLocalEditInstruction(params: {
  pins: ReadonlyArray<{ note: string }>
  brushInstruction: string
  hasStrokes: boolean
}): string {
  return buildCleanLocalEditSummary({
    pins: params.pins,
    brushInstruction: params.brushInstruction,
  })
}

export interface LocalInpaintDialogProps {
  imageUrl: string | null
  title?: string
  open: boolean
  isAuthenticated: boolean
  creditCost?: number
  secondaryLabel?: string
  primaryLabel?: string
  onBeforeUpload?: (autoRun: boolean) => boolean
  onRequireAuth: () => void
  onOpenChange: (open: boolean) => void
  onSubmit: (payload: LocalInpaintResult) => void
}

export function LocalInpaintDialog({
  imageUrl,
  title = '局部重绘',
  open,
  isAuthenticated,
  creditCost,
  secondaryLabel = '带入创作台微调',
  primaryLabel = '立即局部重绘',
  onBeforeUpload,
  onRequireAuth,
  onOpenChange,
  onSubmit,
}: LocalInpaintDialogProps) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageBoxRef = useRef<HTMLDivElement | null>(null)
  const brushRingRef = useRef<HTMLDivElement | null>(null)
  const redrawRafRef = useRef<number | null>(null)
  const activeStrokeRef = useRef<StrokePath | null>(null)
  const draggingPinIdRef = useRef<string | null>(null)
  const pinDragSnapshotRef = useRef<{ pinId: string; nx: number; ny: number; snapshot: InpaintUndoSnapshot } | null>(null)
  const arrowStartRef = useRef<{ nx: number; ny: number } | null>(null)

  const [tool, setTool] = useState<'pin' | 'brush' | 'erase' | 'arrow'>('brush')
  const [brushSize, setBrushSize] = useState(38)
  const [strokes, setStrokes] = useState<StrokePath[]>([])
  const [pins, setPins] = useState<EditPin[]>([])
  const [arrows, setArrows] = useState<InpaintMoveArrow[]>([])
  const [draftArrow, setDraftArrow] = useState<Omit<InpaintMoveArrow, 'id'> | null>(null)
  const [undoStack, setUndoStack] = useState<InpaintUndoSnapshot[]>([])
  const [hasVisibleMask, setHasVisibleMask] = useState(false)
  const [activePinId, setActivePinId] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 768, h: 1024 })
  const [imgLoadError, setImgLoadError] = useState(false)
  const [imgRetryKey, setImgRetryKey] = useState(0)
  const [prevNonNullUrl, setPrevNonNullUrl] = useState<string | null>(imageUrl)

  const hideBrushRing = () => {
    const ring = brushRingRef.current
    if (ring) ring.style.opacity = '0'
  }

  useEffect(() => {
    return () => {
      if (redrawRafRef.current !== null) {
        cancelAnimationFrame(redrawRafRef.current)
        redrawRafRef.current = null
      }
    }
  }, [])

  const resetAllAnnotations = () => {
    setStrokes([])
    setPins([])
    setArrows([])
    setDraftArrow(null)
    arrowStartRef.current = null
    setUndoStack([])
    setHasVisibleMask(false)
    setActivePinId(null)
    setInstruction('')
    setTool('brush')
    setSubmitting(false)
    setImgLoadError(false)
    hideBrushRing()
  }

  // 仅在切换到新的非空图片时重置标注；关闭弹窗、登录拦截或上传前拦截均保留既有涂抹、图钉与说明
  if (imageUrl && imageUrl !== prevNonNullUrl) {
    setPrevNonNullUrl(imageUrl)
    setStrokes([])
    setPins([])
    setArrows([])
    setDraftArrow(null)
    setUndoStack([])
    setHasVisibleMask(false)
    setActivePinId(null)
    setInstruction('')
    setTool('brush')
    setSubmitting(false)
    setImgLoadError(false)
  }

  const redrawMask = (nextStrokes: StrokePath[]) => {
    redrawInpaintMaskCanvas(overlayCanvasRef.current, nextStrokes)
  }

  useEffect(() => {
    if (!open) return
    redrawMask(strokes)
    setHasVisibleMask(strokes.length > 0 && checkMaskCanvasHasAlpha(overlayCanvasRef.current))
  }, [open, strokes, imgSize.w, imgSize.h])

  const canvasRectRef = useRef<DOMRect | null>(null)
  const maskSnapshotRef = useRef<HTMLCanvasElement | null>(null)
  const lastRingDiaRef = useRef<number>(-1)
  const activePointerIdRef = useRef<number | null>(null)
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

  const getNormalizedPoint = (clientX: number, clientY: number, forceFreshRect = false) => {
    const canvas = overlayCanvasRef.current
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

  const pushUndoSnapshot = (
    currStrokes: StrokePath[],
    currPins: EditPin[],
    currArrows: InpaintMoveArrow[] = arrows
  ) => {
    setUndoStack((prev) => [
      ...prev.slice(-39),
      { strokes: currStrokes, pins: currPins, arrows: currArrows },
    ])
  }

  const updateBrushRingDom = (xPx: number, yPx: number, rectW: number) => {
    const ring = brushRingRef.current
    if (!ring || tool === 'pin' || tool === 'arrow') return
    const scaleFactor = Math.max(0.6, imgSize.w / 640)
    const strokeDia = Math.round(brushSize * scaleFactor)
    const displayDia = Math.max(8, Math.round((strokeDia / Math.max(1, imgSize.w)) * rectW))
    if (lastRingDiaRef.current !== displayDia) {
      lastRingDiaRef.current = displayDia
      ring.style.width = `${displayDia}px`
      ring.style.height = `${displayDia}px`
    }
    ring.style.transform = `translate3d(${xPx}px, ${yPx}px, 0) translate(-50%, -50%)`
    ring.style.opacity = '1'
  }

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || imgLoadError) return
    const canvas = overlayCanvasRef.current
    if (!canvas || canvas.width === 0 || canvas.height === 0) return
    const pt = getNormalizedPoint(e.clientX, e.clientY, true)

    if (tool === 'pin') {
      if (pins.length >= MAX_PINS) {
        toast.info(`单次最多标注 ${MAX_PINS} 个图钉`)
        return
      }
      playBrassDialTick()
      const nextId = `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      pushUndoSnapshot(strokes, pins, arrows)
      setPins((prev) => [...prev, { id: nextId, nx: pt.nx, ny: pt.ny, note: '' }])
      setActivePinId(nextId)
      return
    }

    if (tool === 'arrow') {
      if (arrows.length >= INPAINT_MAX_ARROWS) {
        toast.info(`单次最多绘制 ${INPAINT_MAX_ARROWS} 条移位箭头`)
        return
      }
      if (activePointerIdRef.current !== null) return
      activePointerIdRef.current = e.pointerId
      e.currentTarget.setPointerCapture(e.pointerId)
      arrowStartRef.current = { nx: pt.nx, ny: pt.ny }
      setDraftArrow({ fromNx: pt.nx, fromNy: pt.ny, toNx: pt.nx, toNy: pt.ny })
      return
    }

    if (activePointerIdRef.current !== null) return
    activePointerIdRef.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    updateBrushRingDom(pt.xPx, pt.yPx, pt.rectW)
    maskSnapshotRef.current = snapshotInpaintMaskCanvas(
      overlayCanvasRef.current,
      maskSnapshotRef.current
    )
    const scaleFactor = Math.max(0.6, imgSize.w / 640)
    const stroke: StrokePath = {
      mode: tool,
      size: Math.round(brushSize * scaleFactor),
      points: [{ x: pt.x, y: pt.y }],
    }
    activeStrokeRef.current = stroke
    redrawInpaintMaskFromSnapshot(overlayCanvasRef.current, maskSnapshotRef.current, stroke)
  }

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedPoint(e.clientX, e.clientY)
    if (tool !== 'pin' && tool !== 'arrow') {
      updateBrushRingDom(pt.xPx, pt.yPx, pt.rectW)
    }

    if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) return
    if (arrowStartRef.current) {
      setDraftArrow({
        fromNx: arrowStartRef.current.nx,
        fromNy: arrowStartRef.current.ny,
        toNx: pt.nx,
        toNy: pt.ny,
      })
      return
    }
    const current = activeStrokeRef.current
    if (!current) return
    const lastPt = current.points[current.points.length - 1]
    if (lastPt && Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 2.5) return
    current.points.push({ x: pt.x, y: pt.y })
    if (redrawRafRef.current === null) {
      redrawRafRef.current = requestAnimationFrame(() => {
        redrawRafRef.current = null
        redrawInpaintMaskFromSnapshot(overlayCanvasRef.current, maskSnapshotRef.current, current)
      })
    }
  }

  const handleCanvasPointerUp = (e?: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e && e.pointerType !== 'mouse') {
      hideBrushRing()
    }
    if (e && activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
      return
    }
    activePointerIdRef.current = null
    if (arrowStartRef.current) {
      const start = arrowStartRef.current
      arrowStartRef.current = null
      const endPt = e ? getNormalizedPoint(e.clientX, e.clientY) : null
      setDraftArrow(null)
      if (endPt && Math.hypot(endPt.nx - start.nx, endPt.ny - start.ny) >= 0.03) {
        playBrassDialTick()
        const nextId = `arrow_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
        pushUndoSnapshot(strokes, pins, arrows)
        setArrows((prev) => [
          ...prev,
          { id: nextId, fromNx: start.nx, fromNy: start.ny, toNx: endPt.nx, toNy: endPt.ny },
        ])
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
    pushUndoSnapshot(strokes, pins)
    setStrokes((prev) => [...prev, finished])
  }

  const handlePinPointerDown = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    canvasRectRef.current = overlayCanvasRef.current?.getBoundingClientRect() ?? null
    draggingPinIdRef.current = pinId
    const targetPin = pins.find((p) => p.id === pinId)
    if (targetPin) {
      pinDragSnapshotRef.current = {
        pinId,
        nx: targetPin.nx,
        ny: targetPin.ny,
        snapshot: { strokes, pins, arrows },
      }
    }
    setActivePinId(pinId)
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
        setPins((prev) =>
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
      setPins((prev) =>
        prev.map((p) => (p.id === pending.pinId ? { ...p, nx: pending.nx, ny: pending.ny } : p))
      )
    }
    const dragSnap = pinDragSnapshotRef.current
    pinDragSnapshotRef.current = null
    if (dragSnap && dragSnap.pinId === pinId) {
      const movedPin = pins.find((p) => p.id === pinId)
      const finalNx = pending && pending.pinId === pinId ? pending.nx : movedPin?.nx
      const finalNy = pending && pending.pinId === pinId ? pending.ny : movedPin?.ny
      if (
        finalNx !== undefined &&
        finalNy !== undefined &&
        (Math.abs(finalNx - dragSnap.nx) > 0.002 || Math.abs(finalNy - dragSnap.ny) > 0.002)
      ) {
        pushUndoSnapshot(
          dragSnap.snapshot.strokes,
          dragSnap.snapshot.pins,
          dragSnap.snapshot.arrows ?? arrows
        )
      }
    }
  }

  const handleConfirm = async (autoRun: boolean) => {
    if (!imageUrl || imgLoadError) return
    const hasStrokes = hasVisibleMask
    const hasPins = pins.length > 0
    const hasArrows = arrows.length > 0

    if (!hasStrokes && !hasPins && !hasArrows) {
      toast.error('请先在图上涂抹区域、打图钉，或拖拽绘制移位箭头')
      return
    }
    const emptyPinIndices = pins
      .map((p, idx) => (!p.note.trim() ? idx + 1 : null))
      .filter((n): n is number => n !== null)
    if (hasPins && emptyPinIndices.length > 0) {
      const firstEmpty = pins.find((p) => !p.note.trim())
      if (firstEmpty) setActivePinId(firstEmpty.id)
      toast.error(`请为图钉 ${emptyPinIndices.join('、')} 填写修改内容，或移除多余图钉`)
      return
    }
    if (hasStrokes && !hasPins && !hasArrows && !instruction.trim()) {
      toast.error('请输入涂抹区域的局部修改要求')
      return
    }

    const cleanSummary =
      buildCleanLocalEditSummary({
        pins,
        brushInstruction: instruction,
      }) || (hasArrows ? `物体移位（${arrows.length} 处）` : '')
    if (!cleanSummary) {
      toast.error('请输入局部修改内容')
      return
    }
    if (!isAuthenticated) {
      onRequireAuth()
      return
    }
    if (onBeforeUpload && onBeforeUpload(autoRun) === false) {
      return
    }

    const imgEl = imageRef.current
    if (!imgEl || !imgEl.complete || imgEl.naturalWidth === 0) {
      toast.error('原图尚未加载完成，请稍后重试')
      return
    }

    setSubmitting(true)
    try {
      const localEdit = await prepareLocalEditPayload({
        sourceUrl: imageUrl,
        imgEl,
        maskCanvas: overlayCanvasRef.current,
        hasVisibleMask: hasStrokes,
        pins,
        arrows,
        instruction,
      })

      playCameraShutter()
      onSubmit({
        instruction: cleanSummary,
        localEdit,
        maskAssetUrl: localEdit.guideUrl,
        maskR2Key: localEdit.guideR2Key,
        autoRun,
        pinCount: pins.length,
        hasMaskStrokes: hasStrokes,
      })
      resetAllAnnotations()
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '标注图上传失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const canUndo = undoStack.length > 0
  const hasAnyMark = hasVisibleMask || strokes.length > 0 || pins.length > 0 || arrows.length > 0

  const handleShortcutKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (!open || submitting) return
    const mod = e.metaKey || e.ctrlKey
    if (!mod) return
    const lower = e.key.toLowerCase()
    const target = e.target as HTMLElement | null
    const typing =
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    if (lower === 'z' && !e.shiftKey && !typing && undoStack.length > 0) {
      e.preventDefault()
      const prevSnap = undoStack[undoStack.length - 1]
      if (!prevSnap) return
      setUndoStack((prev) => prev.slice(0, -1))
      setStrokes(prevSnap.strokes)
      setPins(prevSnap.pins)
      setArrows(prevSnap.arrows ?? [])
      setActivePinId((curr) =>
        curr && prevSnap.pins.some((p) => p.id === curr) ? curr : null
      )
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      void handleConfirm(true)
    }
  })

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => handleShortcutKeyDown(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
            <Paintbrush2Icon className="size-4 text-[#D9381E]" />
            <span>{title.includes('局部重绘') ? title : `${title} · 局部重绘`}</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            点击画面添加编号图钉并拖动定位，使用移位箭头拖动挪动物体，或用涂抹画笔圈出需要调整的局部区域。
          </DialogDescription>
        </DialogHeader>

        {imageUrl && (
          <div className="grid grid-cols-1 gap-4 pt-1 md:grid-cols-[1.22fr_0.95fr]">
            {/* 左侧：交互式标注舞台 */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/45 px-2.5 py-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="涂抹选区：自由圈选任意区域，纯涂抹可严格锁定周边像素"
                    onClick={() => {
                      playMechanicalSwitch(1.02)
                      setTool('brush')
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'brush'
                        ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <Paintbrush2Icon className="size-3.5" />
                    <span>涂抹</span>
                  </button>
                  <button
                    type="button"
                    title="打图钉：点选完整物体自动识别轮廓，支持一次改多处"
                    onClick={() => {
                      playMechanicalSwitch(1.06)
                      setTool('pin')
                      hideBrushRing()
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'pin'
                        ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <MapPinIcon className="size-3.5" />
                    <span>图钉 ({pins.length}/{MAX_PINS})</span>
                  </button>
                  <button
                    type="button"
                    title="移位箭头：按住物体拖拽到目标位置，自动移动并补全原位背景"
                    onClick={() => {
                      playMechanicalSwitch(1.08)
                      setTool('arrow')
                      hideBrushRing()
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'arrow'
                        ? 'bg-[#19857B] text-white'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <MoveUpRightIcon className="size-3.5" />
                    <span>{arrows.length > 0 ? `移位 (${arrows.length})` : '移位'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playMechanicalSwitch(0.94)
                      setTool('erase')
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'erase'
                        ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <EraserIcon className="size-3.5" />
                    <span>橡皮</span>
                  </button>
                </div>

                {tool !== 'pin' && tool !== 'arrow' && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">{brushSize}px</span>
                    <input
                      type="range"
                      aria-label="涂抹画笔大小"
                      min={12}
                      max={96}
                      value={brushSize}
                      onChange={(e) => setBrushSize(Number(e.target.value))}
                      className="w-20 accent-[#D9381E]"
                    />
                  </label>
                )}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="撤销上一步标注"
                    disabled={!canUndo}
                    onClick={() => {
                      const prevSnap = undoStack[undoStack.length - 1]
                      if (!prevSnap) return
                      setUndoStack((prev) => prev.slice(0, -1))
                      setStrokes(prevSnap.strokes)
                      setPins(prevSnap.pins)
                      setArrows(prevSnap.arrows ?? [])
                      setActivePinId((curr) =>
                        curr && prevSnap.pins.some((p) => p.id === curr) ? curr : null
                      )
                    }}
                    title="撤销上一步"
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
                  >
                    <RotateCcwIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="清空全部标注"
                    disabled={!hasAnyMark}
                    onClick={() => {
                      setStrokes([])
                      setPins([])
                      setArrows([])
                      setDraftArrow(null)
                      setUndoStack([])
                      setHasVisibleMask(false)
                      setActivePinId(null)
                    }}
                    title="清空全部标注"
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
                  >
                    <Trash2Icon className="size-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative flex max-h-[54dvh] items-center justify-center overflow-hidden rounded-2xl border border-border bg-secondary/70 p-2 dark:bg-[#121110]">
                {imgLoadError ? (
                  <div className="flex min-h-[240px] flex-col items-center justify-center gap-2 px-4 text-center text-xs text-muted-foreground">
                    <span>原图加载失败，请检查网络后重试</span>
                    <button
                      type="button"
                      onClick={() => {
                        setImgLoadError(false)
                        setImgRetryKey((k) => k + 1)
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                    >
                      <RotateCcwIcon className="size-3" />
                      <span>重新加载</span>
                    </button>
                  </div>
                ) : (
                  <div ref={stageBoxRef} className="relative inline-block max-h-[50dvh] max-w-full">
                    <img
                      key={`${imageUrl}-${imgRetryKey}`}
                      ref={imageRef}
                      src={imageUrl}
                      alt={title}
                      crossOrigin="anonymous"
                      onLoad={(e) => {
                        setImgLoadError(false)
                        const el = e.currentTarget
                        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                          setImgSize({ w: el.naturalWidth, h: el.naturalHeight })
                        }
                      }}
                      onError={() => setImgLoadError(true)}
                      className="block max-h-[50dvh] w-auto rounded-xl object-contain select-none"
                      draggable={false}
                    />
                    <canvas
                      ref={overlayCanvasRef}
                      width={imgSize.w}
                      height={imgSize.h}
                      onPointerEnter={() => {
                        canvasRectRef.current = overlayCanvasRef.current?.getBoundingClientRect() ?? null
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
                        'absolute inset-0 size-full touch-none rounded-xl',
                        tool === 'pin' ? 'cursor-copy' : 'cursor-crosshair'
                      )}
                    />

                    {/* 画笔 / 橡皮大小预览圈（纯 DOM ref + GPU transform，零 React 重渲染） */}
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
                        tool === 'brush'
                          ? 'border-[#D9381E] bg-[#D9381E]/15 shadow-[0_0_0_1px_rgba(255,255,255,0.75)]'
                          : 'border-dashed border-foreground bg-background/20 shadow-[0_0_0_1px_rgba(255,255,255,0.65)]'
                      )}
                    />

                    {/* 青瓷虚线移位箭头浮层 */}
                    {(arrows.length > 0 || draftArrow) && (
                      <svg
                        viewBox="0 0 1000 1000"
                        preserveAspectRatio="none"
                        className="pointer-events-none absolute inset-0 z-15 size-full"
                      >
                        <defs>
                          <marker
                            id="canvas-inpaint-move-arrowhead"
                            markerWidth="10"
                            markerHeight="10"
                            refX="7"
                            refY="5"
                            orient="auto"
                          >
                            <path d="M0,1 L9,5 L0,9 Z" fill="#19857B" stroke="#FFFFFF" strokeWidth="1" />
                          </marker>
                        </defs>
                        {[
                          ...arrows.map((a) => ({ ...a, draft: false })),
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
                              stroke="#19857B"
                              strokeWidth="5"
                              strokeDasharray="16 10"
                              strokeLinecap="round"
                              markerEnd="url(#canvas-inpaint-move-arrowhead)"
                            />
                            <circle
                              cx={arrow.fromNx * 1000}
                              cy={arrow.fromNy * 1000}
                              r="11"
                              fill="#19857B"
                              stroke="#FFFFFF"
                              strokeWidth="3"
                            />
                          </g>
                        ))}
                      </svg>
                    )}
                    {arrows.map((arrow, idx) => (
                      <button
                        key={`del-${arrow.id}`}
                        type="button"
                        aria-label={`移除移位箭头 ${idx + 1}`}
                        title="点击移除该移位箭头"
                        onClick={(e) => {
                          e.stopPropagation()
                          playMechanicalSwitch(0.84)
                          pushUndoSnapshot(strokes, pins, arrows)
                          setArrows((prev) => prev.filter((a) => a.id !== arrow.id))
                        }}
                        style={{
                          left: `${((arrow.fromNx + arrow.toNx) / 2) * 100}%`,
                          top: `${((arrow.fromNy + arrow.toNy) / 2) * 100}%`,
                        }}
                        className={cn(
                          'absolute z-25 flex size-5 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-white bg-[#19857B] text-white shadow-sm transition-transform hover:scale-115 hover:bg-destructive',
                          tool !== 'arrow' && 'opacity-80'
                        )}
                      >
                        <XIcon className="size-3" />
                      </button>
                    ))}

                    {/* 可拖动编号图钉浮标 */}
                    {pins.map((pin, idx) => {
                      const isFocused = activePinId === pin.id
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
                            'absolute z-20 flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-[#D9381E] font-mono text-xs font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing',
                            tool !== 'pin' && 'pointer-events-none opacity-75',
                            isFocused && 'ring-2 ring-[#E5A918] ring-offset-1 ring-offset-background'
                          )}
                        >
                          {idx + 1}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 右侧：图钉清单 + 涂抹补充说明 */}
            <div className="flex flex-col justify-between gap-3">
              <div className="space-y-3">
                {/* 图钉逐条指令列表 */}
                {pins.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-foreground">图钉修改清单</span>
                      <span className="font-mono text-muted-foreground">{pins.length} 处</span>
                    </div>
                    <div className="space-y-1.5 pr-0.5 md:max-h-44 md:overflow-y-auto">
                      {pins.map((pin, idx) => (
                        <div
                          key={pin.id}
                          onClick={() => setActivePinId(pin.id)}
                          className={cn(
                            'flex items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-colors',
                            activePinId === pin.id
                              ? 'border-[#D9381E]/60 bg-[#D9381E]/[0.05]'
                              : 'border-border bg-card'
                          )}
                        >
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#D9381E] font-mono text-xs font-bold text-white">
                            {idx + 1}
                          </span>
                          <Input
                            value={pin.note}
                            aria-label={`图钉 ${idx + 1} 修改内容`}
                            onChange={(e) => {
                              const val = e.target.value
                              setPins((prev) =>
                                prev.map((p) => (p.id === pin.id ? { ...p, note: val } : p))
                              )
                            }}
                            maxLength={120}
                            placeholder={
                              idx === 0
                                ? '例如：外套换成米白色风衣'
                                : idx === 1
                                  ? '例如：去掉这里的背景路人'
                                  : '输入此处修改内容…'
                            }
                            className="h-9 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 sm:h-8 sm:text-sm"
                          />
                          <button
                            type="button"
                            aria-label={`移除图钉 ${idx + 1}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              pushUndoSnapshot(strokes, pins, arrows)
                              setPins((prev) => prev.filter((p) => p.id !== pin.id))
                              if (activePinId === pin.id) setActivePinId(null)
                            }}
                            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/12 hover:text-destructive"
                          >
                            <XIcon className="size-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 移位箭头清单 */}
                {arrows.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-foreground">移位箭头清单</span>
                      <span className="font-mono text-muted-foreground">{arrows.length} 条</span>
                    </div>
                    <div className="space-y-1 pr-0.5 md:max-h-28 md:overflow-y-auto">
                      {arrows.map((arrow, idx) => (
                        <div
                          key={arrow.id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate text-foreground">
                            移位箭头 #{idx + 1}（起点 → 目标位）
                          </span>
                          <button
                            type="button"
                            aria-label={`移除移位箭头 ${idx + 1}`}
                            onClick={() => {
                              playMechanicalSwitch(0.84)
                              pushUndoSnapshot(strokes, pins, arrows)
                              setArrows((prev) => prev.filter((a) => a.id !== arrow.id))
                            }}
                            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/12 hover:text-destructive"
                          >
                            <XIcon className="size-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 涂抹区域或整体补充说明 */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="inpaint-instruction" className="text-xs font-bold text-foreground">
                      {pins.length > 0 ? '补充修改说明' : '局部修改说明'}
                    </label>
                    <HexColorInsertChip
                      disabled={submitting || imgLoadError}
                      onInsertHex={(hex) => {
                        if (pins.length > 0 && !hasVisibleMask) {
                          const targetPin =
                            pins.find((p) => p.id === activePinId) ?? pins[pins.length - 1]
                          if (targetPin) {
                            setPins((prev) =>
                              prev.map((p) =>
                                p.id === targetPin.id
                                  ? {
                                      ...p,
                                      note: p.note.trim() ? `${p.note.trim()}（${hex}）` : `${hex} 色`,
                                    }
                                  : p
                              )
                            )
                            return
                          }
                        }
                        setInstruction((prev) =>
                          prev.trim() ? `${prev.trim()}（${hex}）` : `改为 ${hex} 色`
                        )
                      }}
                    />
                  </div>
                  <Textarea
                    id="inpaint-instruction"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={pins.length > 0 ? 2 : 4}
                    placeholder={
                      tool === 'pin' && pins.length === 0
                        ? '在左侧画面上点击放置图钉并填写修改内容，或切换到涂抹工具标出范围…'
                        : '例如：将涂抹区域的外套改为米白色羊绒长风衣，光影自然融合…'
                    }
                    className="rounded-xl text-base leading-relaxed sm:text-sm"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={submitting || imgLoadError}
            onClick={() => void handleConfirm(false)}
            className="h-9 rounded-full px-4 text-xs font-semibold"
          >
            {secondaryLabel}
          </Button>
          <Button
            type="button"
            disabled={submitting || imgLoadError}
            onClick={() => void handleConfirm(true)}
            className="skin-accent-btn h-9 rounded-full border-0 px-5 text-xs font-bold"
          >
            {submitting ? (
              <>
                <LoaderCircleIcon className="size-3.5 animate-spin" />
                <span>上传标注中…</span>
              </>
            ) : (
              <>
                <SparklesIcon className="size-3.5" />
                <span>
                  {(() => {
                    const actionText = isAuthenticated ? primaryLabel : '登录后重绘'
                    return creditCost && creditCost > 0
                      ? `${actionText} · ${creditCost} 积分`
                      : actionText
                  })()}
                </span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** 无限画布专用包装（完全兼容既有调用方） */
export function CanvasInpaintDialog({
  node,
  open,
  isAuthenticated,
  creditCost,
  onBeforeUpload,
  onRequireAuth,
  onOpenChange,
  onSubmit,
}: {
  node: CanvasImageNode | null
  open: boolean
  isAuthenticated: boolean
  creditCost?: number
  onBeforeUpload?: (autoRun: boolean) => boolean
  onRequireAuth: () => void
  onOpenChange: (open: boolean) => void
  onSubmit: (payload: InpaintSubmission) => void
}) {
  return (
    <LocalInpaintDialog
      imageUrl={node?.resultUrl ?? null}
      title={node?.title || '局部重绘'}
      open={open}
      isAuthenticated={isAuthenticated}
      creditCost={creditCost}
      secondaryLabel="仅创建重绘分支"
      primaryLabel="创建并立即重绘"
      onBeforeUpload={onBeforeUpload}
      onRequireAuth={onRequireAuth}
      onOpenChange={onOpenChange}
      onSubmit={(res) => {
        if (!node) return
        onSubmit({
          ...res,
          sourceNode: node,
        })
      }}
    />
  )
}
