import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  EraserIcon,
  LoaderCircleIcon,
  MapPinIcon,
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
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { uploadReferenceFileApi } from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { playBrassDialTick, playCameraShutter, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CanvasImageNode } from './types'

const CIRCLED_NUMS = ['①', '②', '③', '④', '⑤', '⑥'] as const
const MAX_PINS = 6

interface StrokePath {
  mode: 'brush' | 'erase'
  size: number
  points: Array<{ x: number; y: number }>
}

export interface EditPin {
  id: string
  /** 相对图像宽高的归一化坐标 (0..1) */
  nx: number
  ny: number
  note: string
}

export interface LocalInpaintResult {
  instruction: string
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
  const pinLines = params.pins
    .map((p, idx) => ({
      badge: CIRCLED_NUMS[idx] || `#${idx + 1}`,
      note: p.note.trim(),
    }))
    .filter((item) => item.note.length > 0)
    .map((item) => `${item.badge} ${item.note}`)

  const cleanBrush = params.brushInstruction.trim()
  const sections: string[] = []

  if (pinLines.length > 0) {
    sections.push(`按标注图中编号图钉精准修改对应位置：${pinLines.join('；')}。`)
  }
  if (cleanBrush) {
    sections.push(
      params.hasStrokes
        ? `朱红涂抹区域修改要求：${cleanBrush}`
        : cleanBrush
    )
  }

  if (sections.length === 0) return ''
  sections.push(
    '严格保留原图未标注区域的人物五官、发型、姿势、构图与整体光影一致，最终成图不得保留任何红圈、涂抹色块或数字标号。'
  )
  return sections.join('\n')
}

export interface LocalInpaintDialogProps {
  imageUrl: string | null
  title?: string
  open: boolean
  isAuthenticated: boolean
  creditCost?: number
  secondaryLabel?: string
  primaryLabel?: string
  onRequireAuth: () => void
  onOpenChange: (open: boolean) => void
  onSubmit: (payload: LocalInpaintResult) => void
}

export function LocalInpaintDialog({
  imageUrl,
  title = '局部改图',
  open,
  isAuthenticated,
  creditCost,
  secondaryLabel = '带入创作台微调',
  primaryLabel = '立即局部重绘',
  onRequireAuth,
  onOpenChange,
  onSubmit,
}: LocalInpaintDialogProps) {
  const imageRef = useRef<HTMLImageElement | null>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageBoxRef = useRef<HTMLDivElement | null>(null)
  const activeStrokeRef = useRef<StrokePath | null>(null)
  const draggingPinIdRef = useRef<string | null>(null)

  const [tool, setTool] = useState<'pin' | 'brush' | 'erase'>('pin')
  const [brushSize, setBrushSize] = useState(38)
  const [strokes, setStrokes] = useState<StrokePath[]>([])
  const [pins, setPins] = useState<EditPin[]>([])
  const [undoOrder, setUndoOrder] = useState<Array<'pin' | 'stroke'>>([])
  const [hasVisibleMask, setHasVisibleMask] = useState(false)
  const [activePinId, setActivePinId] = useState<string | null>(null)
  const [instruction, setInstruction] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 768, h: 1024 })
  const [prevKey, setPrevKey] = useState(`${open}-${imageUrl ?? ''}`)

  const currentKey = `${open}-${imageUrl ?? ''}`
  if (currentKey !== prevKey) {
    setPrevKey(currentKey)
    setStrokes([])
    setPins([])
    setUndoOrder([])
    setHasVisibleMask(false)
    setActivePinId(null)
    setInstruction('')
    setTool('pin')
    setSubmitting(false)
  }

  const checkCanvasHasAlpha = (canvas: HTMLCanvasElement | null): boolean => {
    if (!canvas || canvas.width === 0 || canvas.height === 0) return false
    const probe = document.createElement('canvas')
    probe.width = 96
    probe.height = 96
    const pctx = probe.getContext('2d')
    if (!pctx) return false
    pctx.drawImage(canvas, 0, 0, 96, 96)
    const data = pctx.getImageData(0, 0, 96, 96).data
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 4) return true
    }
    return false
  }

  const redrawMask = (nextStrokes: StrokePath[]) => {
    const canvas = overlayCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    for (const s of nextStrokes) {
      if (s.points.length === 0) continue
      ctx.save()
      ctx.globalCompositeOperation = s.mode === 'erase' ? 'destination-out' : 'source-over'
      ctx.strokeStyle = 'rgba(217, 56, 30, 0.52)'
      ctx.fillStyle = 'rgba(217, 56, 30, 0.52)'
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
  }

  useEffect(() => {
    redrawMask(strokes)
    setHasVisibleMask(strokes.length > 0 && checkCanvasHasAlpha(overlayCanvasRef.current))
  }, [strokes, imgSize.w, imgSize.h])

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const canvas = overlayCanvasRef.current
    if (!canvas) return { nx: 0.5, ny: 0.5, x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    const w = Math.max(1, rect.width)
    const h = Math.max(1, rect.height)
    const nx = Math.min(0.98, Math.max(0.02, (clientX - rect.left) / w))
    const ny = Math.min(0.98, Math.max(0.02, (clientY - rect.top) / h))
    return {
      nx,
      ny,
      x: nx * canvas.width,
      y: ny * canvas.height,
    }
  }

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return
    const pt = getNormalizedPoint(e.clientX, e.clientY)

    if (tool === 'pin') {
      if (pins.length >= MAX_PINS) {
        toast.info(`单次最多标注 ${MAX_PINS} 个图钉`)
        return
      }
      playBrassDialTick()
      const nextId = `pin_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      setPins((prev) => [...prev, { id: nextId, nx: pt.nx, ny: pt.ny, note: '' }])
      setUndoOrder((prev) => [...prev, 'pin'])
      setActivePinId(nextId)
      return
    }

    e.currentTarget.setPointerCapture(e.pointerId)
    const scaleFactor = Math.max(0.6, imgSize.w / 640)
    const stroke: StrokePath = {
      mode: tool,
      size: Math.round(brushSize * scaleFactor),
      points: [{ x: pt.x, y: pt.y }],
    }
    activeStrokeRef.current = stroke
    redrawMask([...strokes, stroke])
  }

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = activeStrokeRef.current
    if (!current) return
    const pt = getNormalizedPoint(e.clientX, e.clientY)
    current.points.push({ x: pt.x, y: pt.y })
    redrawMask([...strokes, current])
  }

  const handleCanvasPointerUp = () => {
    const finished = activeStrokeRef.current
    if (!finished) return
    activeStrokeRef.current = null
    setStrokes((prev) => [...prev, finished])
    setUndoOrder((prev) => [...prev, 'stroke'])
  }

  const handlePinPointerDown = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    draggingPinIdRef.current = pinId
    setActivePinId(pinId)
  }

  const handlePinPointerMove = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingPinIdRef.current !== pinId) return
    e.stopPropagation()
    const pt = getNormalizedPoint(e.clientX, e.clientY)
    setPins((prev) => prev.map((p) => (p.id === pinId ? { ...p, nx: pt.nx, ny: pt.ny } : p)))
  }

  const handlePinPointerUp = (pinId: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    if (draggingPinIdRef.current !== pinId) return
    e.stopPropagation()
    draggingPinIdRef.current = null
  }

  const buildCompositeAnnotatedBlob = async (): Promise<Blob | null> => {
    const imgEl = imageRef.current
    const maskEl = overlayCanvasRef.current
    if (!imgEl || (!hasVisibleMask && pins.length === 0)) return null

    const maxEdge = 1280
    const ratio = Math.min(1, maxEdge / Math.max(imgSize.w, imgSize.h))
    const outW = Math.max(64, Math.round(imgSize.w * ratio))
    const outH = Math.max(64, Math.round(imgSize.h * ratio))

    const offscreen = document.createElement('canvas')
    offscreen.width = outW
    offscreen.height = outH
    const ctx = offscreen.getContext('2d')
    if (!ctx) return null

    ctx.drawImage(imgEl, 0, 0, outW, outH)

    if (maskEl && hasVisibleMask) {
      ctx.save()
      ctx.globalAlpha = 0.85
      ctx.drawImage(maskEl, 0, 0, outW, outH)
      ctx.restore()
    }

    // 绘制高对比度编号图钉（①②③），便于多模态模型精准定位
    if (pins.length > 0) {
      const r = Math.max(16, Math.round(Math.min(outW, outH) * 0.026))
      pins.forEach((pin, idx) => {
        const px = pin.nx * outW
        const py = pin.ny * outH

        // 外圈白边 + 定位靶圈
        ctx.save()
        ctx.beginPath()
        ctx.arc(px, py, r + 4, 0, Math.PI * 2)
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
        ctx.fillText(String(idx + 1), px, py + 1)
        ctx.restore()
      })
    }

    // 顶部角标语义标识
    const tagText =
      pins.length > 0 && hasVisibleMask
        ? 'RED MASK & NUMBERED PINS = EDIT'
        : pins.length > 0
          ? 'NUMBERED PINS = EDIT TARGETS'
          : 'RED MASK = EDIT REGION'
    ctx.save()
    ctx.font = 'bold 13px sans-serif'
    const tagW = Math.ceil(ctx.measureText(tagText).width) + 20
    ctx.fillStyle = 'rgba(217, 56, 30, 0.92)'
    ctx.fillRect(14, 14, tagW, 28)
    ctx.fillStyle = '#FFFFFF'
    ctx.fillText(tagText, 24, 32)
    ctx.restore()

    return new Promise((resolve) => {
      offscreen.toBlob((blob) => resolve(blob), 'image/png')
    })
  }

  const handleConfirm = async (autoRun: boolean) => {
    if (!imageUrl) return
    const hasStrokes = hasVisibleMask
    const hasPins = pins.length > 0

    if (!hasStrokes && !hasPins) {
      toast.error('请先在图上点击打图钉，或涂抹要修改的局部区域')
      return
    }
    if (hasPins && pins.every((p) => !p.note.trim()) && !instruction.trim()) {
      toast.error('请为已标注的图钉填写具体修改内容')
      return
    }
    if (hasStrokes && !hasPins && !instruction.trim()) {
      toast.error('请输入涂抹区域的局部修改指令')
      return
    }

    const compiledInstruction = buildLocalEditInstruction({
      pins,
      brushInstruction: instruction,
      hasStrokes,
    })
    if (!compiledInstruction) {
      toast.error('请输入修改指令')
      return
    }
    if (!isAuthenticated) {
      onRequireAuth()
      return
    }

    setSubmitting(true)
    try {
      let maskAssetUrl: string | undefined
      let maskR2Key: string | undefined

      const blob = await buildCompositeAnnotatedBlob()
      if (blob) {
        const uploaded = await uploadReferenceFileApi({
          file: blob,
          filename: `inpaint-annotated-${Date.now()}.png`,
          purpose: 'extra',
          width: imgSize.w,
          height: imgSize.h,
        })
        maskAssetUrl = uploaded.url
        maskR2Key = uploaded.r2Key
      }

      playCameraShutter()
      onSubmit({
        instruction: compiledInstruction,
        maskAssetUrl,
        maskR2Key,
        autoRun,
        pinCount: pins.length,
        hasMaskStrokes: hasStrokes,
      })
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '标注图上传失败，请重试')
    } finally {
      setSubmitting(false)
    }
  }

  const hasAnyMark = hasVisibleMask || strokes.length > 0 || pins.length > 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
            <MapPinIcon className="size-4 text-[#D9381E]" />
            <span>{title} · 图钉标注 / 局部涂抹</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            在图上点选编号图钉（可拖动位置）或用画笔涂抹区域，精确改局部、其余画面保持一致。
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
                    onClick={() => {
                      playMechanicalSwitch(1.06)
                      setTool('pin')
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'pin'
                        ? 'bg-[#D9381E] text-white'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <MapPinIcon className="size-3.5" />
                    <span>图钉 ({pins.length}/{MAX_PINS})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playMechanicalSwitch(1.02)
                      setTool('brush')
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                      tool === 'brush'
                        ? 'bg-[#D9381E] text-white'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <Paintbrush2Icon className="size-3.5" />
                    <span>涂抹</span>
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
                        ? 'bg-foreground text-background'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <EraserIcon className="size-3.5" />
                    <span>橡皮</span>
                  </button>
                </div>

                {tool !== 'pin' && (
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">{brushSize}px</span>
                    <input
                      type="range"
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
                    disabled={!hasAnyMark}
                    onClick={() => {
                      const lastKind = undoOrder[undoOrder.length - 1]
                      if (lastKind) {
                        setUndoOrder((prev) => prev.slice(0, -1))
                      }
                      if (lastKind === 'pin' && pins.length > 0) {
                        setPins((prev) => prev.slice(0, -1))
                      } else if (lastKind === 'stroke' && strokes.length > 0) {
                        setStrokes((prev) => prev.slice(0, -1))
                      } else if (strokes.length > 0) {
                        setStrokes((prev) => prev.slice(0, -1))
                      } else if (pins.length > 0) {
                        setPins((prev) => prev.slice(0, -1))
                      }
                    }}
                    title="撤销上一步"
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
                  >
                    <RotateCcwIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!hasAnyMark}
                    onClick={() => {
                      setStrokes([])
                      setPins([])
                      setUndoOrder([])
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
                <div ref={stageBoxRef} className="relative inline-block max-h-[50dvh] max-w-full">
                  <img
                    ref={imageRef}
                    src={imageUrl}
                    alt={title}
                    crossOrigin="anonymous"
                    onLoad={(e) => {
                      const el = e.currentTarget
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setImgSize({ w: el.naturalWidth, h: el.naturalHeight })
                      }
                    }}
                    className="block max-h-[50dvh] w-auto rounded-xl object-contain select-none"
                    draggable={false}
                  />
                  <canvas
                    ref={overlayCanvasRef}
                    width={imgSize.w}
                    height={imgSize.h}
                    onPointerDown={handleCanvasPointerDown}
                    onPointerMove={handleCanvasPointerMove}
                    onPointerUp={handleCanvasPointerUp}
                    onPointerCancel={handleCanvasPointerUp}
                    className={cn(
                      'absolute inset-0 size-full touch-none rounded-xl',
                      tool === 'pin' ? 'cursor-copy' : 'cursor-crosshair'
                    )}
                  />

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
                        style={{
                          left: `${pin.nx * 100}%`,
                          top: `${pin.ny * 100}%`,
                        }}
                        className={cn(
                          'absolute z-20 flex size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-white bg-[#D9381E] font-mono text-xs font-extrabold text-white shadow-[0_4px_12px_rgba(0,0,0,0.45)] active:cursor-grabbing',
                          tool !== 'pin' && 'pointer-events-none opacity-75',
                          isFocused && 'ring-2 ring-[#E5A918] ring-offset-1 ring-offset-black'
                        )}
                      >
                        {idx + 1}
                      </button>
                    )
                  })}
                </div>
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
                    <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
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
                            className="h-9 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 sm:h-7 sm:text-xs"
                          />
                          <button
                            type="button"
                            aria-label={`移除图钉 ${idx + 1}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setPins((prev) => prev.filter((p) => p.id !== pin.id))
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

                {/* 涂抹区域或整体补充指令 */}
                <div className="space-y-1.5">
                  <label htmlFor="inpaint-instruction" className="text-xs font-bold text-foreground">
                    {pins.length > 0 ? '补充说明（选填）' : '局部修改指令'}
                  </label>
                  <Textarea
                    id="inpaint-instruction"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    rows={pins.length > 0 ? 2 : 4}
                    placeholder={
                      tool === 'pin' && pins.length === 0
                        ? '在左侧画面上点击放置 ①②③ 图钉，再逐条写修改内容；或切换到「涂抹」涂红局部…'
                        : '例如：将涂抹区域的外套改为米白色羊绒长风衣，光影自然融合…'
                    }
                    className="rounded-xl text-base leading-relaxed sm:text-xs"
                  />
                </div>

                {/* 常用局部修图快捷词 */}
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-muted-foreground">快捷修图</div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      '修复此处手指与关节细节',
                      '去掉此处杂物与背景路人',
                      '更换为深墨黑丝绸材质',
                      '添加精致细金饰品与柔光',
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          if (activePinId && pins.some((p) => p.id === activePinId)) {
                            setPins((prev) =>
                              prev.map((p) => (p.id === activePinId ? { ...p, note: preset } : p))
                            )
                          } else if (pins.length > 0) {
                            const target = pins.find((p) => !p.note.trim()) ?? pins[pins.length - 1]!
                            setPins((prev) =>
                              prev.map((p) => (p.id === target.id ? { ...p, note: preset } : p))
                            )
                          } else {
                            setInstruction(preset)
                          }
                        }}
                        className="cursor-pointer rounded-lg border border-border bg-secondary/50 px-2.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={() => void handleConfirm(false)}
            className="h-9 rounded-full px-4 text-xs font-semibold"
          >
            {secondaryLabel}
          </Button>
          <Button
            type="button"
            disabled={submitting}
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
                  {creditCost && creditCost > 0
                    ? `${primaryLabel} · ${creditCost} 积分`
                    : primaryLabel}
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
  onRequireAuth,
  onOpenChange,
  onSubmit,
}: {
  node: CanvasImageNode | null
  open: boolean
  isAuthenticated: boolean
  creditCost?: number
  onRequireAuth: () => void
  onOpenChange: (open: boolean) => void
  onSubmit: (payload: InpaintSubmission) => void
}) {
  return (
    <LocalInpaintDialog
      imageUrl={node?.resultUrl ?? null}
      title={node?.title || '局部改图'}
      open={open}
      isAuthenticated={isAuthenticated}
      creditCost={creditCost}
      secondaryLabel="仅创建重绘分支"
      primaryLabel="创建并立即重绘"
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
