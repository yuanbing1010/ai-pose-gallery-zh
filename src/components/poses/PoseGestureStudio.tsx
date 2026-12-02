import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  CheckIcon,
  CompassIcon,
  EraserIcon,
  PenToolIcon,
  PlusIcon,
  ShuffleIcon,
  SparklesIcon,
  ZoomInIcon,
} from 'lucide-react'
import { MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { PoseGroup, PoseItem } from '@/types/gallery'

export interface PoseGestureStudioProps {
  groups: PoseGroup[]
  defaultDepthMode: boolean
  isPicked: (item: PoseItem) => boolean
  onPickPose: (item: PoseItem, useDepth: boolean) => void
  onOpenViewer: (groupIndex: number, item: PoseItem, useDepth: boolean) => void
}

interface StrokePoint {
  x: number
  y: number
}

type GestureArchetype = 'stand_s' | 'sit' | 'lie' | 'lean_forward' | 'arch_back' | 'crouch'

interface GestureAnalysis {
  archetype: GestureArchetype
  label: string
  aspect: number
  tiltDeg: number
  curvature: number
  centerY: number
}

type CameraSector = '正面' | '斜侧' | '侧面' | '俯视' | '仰视'

const CAMERA_SECTORS: ReadonlyArray<{
  id: CameraSector
  short: string
  x: number
  y: number
}> = [
  { id: '俯视', short: '俯', x: 0, y: -0.76 },
  { id: '仰视', short: '仰', x: 0, y: 0.76 },
  { id: '正面', short: '正', x: 0, y: 0 },
  { id: '斜侧', short: '斜', x: 0.48, y: 0 },
  { id: '侧面', short: '侧', x: 0.84, y: 0 },
]

const GESTURE_PRESETS: ReadonlyArray<{
  id: GestureArchetype
  label: string
  points: StrokePoint[]
}> = [
  {
    id: 'stand_s',
    label: 'S形挺立',
    points: [
      { x: 0.52, y: 0.14 },
      { x: 0.44, y: 0.3 },
      { x: 0.56, y: 0.52 },
      { x: 0.48, y: 0.74 },
      { x: 0.52, y: 0.88 },
    ],
  },
  {
    id: 'sit',
    label: '舒展坐姿',
    points: [
      { x: 0.38, y: 0.22 },
      { x: 0.42, y: 0.46 },
      { x: 0.45, y: 0.64 },
      { x: 0.64, y: 0.66 },
      { x: 0.68, y: 0.84 },
    ],
  },
  {
    id: 'lie',
    label: '水平卧姿',
    points: [
      { x: 0.14, y: 0.58 },
      { x: 0.34, y: 0.48 },
      { x: 0.56, y: 0.58 },
      { x: 0.76, y: 0.5 },
      { x: 0.88, y: 0.56 },
    ],
  },
  {
    id: 'lean_forward',
    label: '前倾蓄力',
    points: [
      { x: 0.68, y: 0.18 },
      { x: 0.58, y: 0.38 },
      { x: 0.48, y: 0.56 },
      { x: 0.38, y: 0.74 },
      { x: 0.32, y: 0.86 },
    ],
  },
  {
    id: 'arch_back',
    label: '后仰反弓',
    points: [
      { x: 0.34, y: 0.18 },
      { x: 0.48, y: 0.36 },
      { x: 0.58, y: 0.54 },
      { x: 0.52, y: 0.72 },
      { x: 0.44, y: 0.88 },
    ],
  },
]

function analyzeGestureStroke(points: StrokePoint[]): GestureAnalysis {
  if (points.length < 2) {
    return {
      archetype: 'stand_s',
      label: 'S形挺立动势',
      aspect: 2.2,
      tiltDeg: 4,
      curvature: 1.18,
      centerY: 0.5,
    }
  }

  let minX = 1
  let maxX = 0
  let minY = 1
  let maxY = 0
  let sumY = 0
  let arcLen = 0

  for (let i = 0; i < points.length; i++) {
    const p = points[i]!
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
    sumY += p.y
    if (i > 0) {
      const prev = points[i - 1]!
      arcLen += Math.hypot(p.x - prev.x, p.y - prev.y)
    }
  }

  const width = Math.max(0.05, maxX - minX)
  const height = Math.max(0.05, maxY - minY)
  const aspect = height / width
  const centerY = sumY / points.length

  const start = points[0]!
  const end = points[points.length - 1]!
  const dx = end.x - start.x
  const dy = end.y - start.y
  const chord = Math.max(0.05, Math.hypot(dx, dy))
  const curvature = Math.min(3.2, arcLen / chord)
  const tiltDeg = Math.round((Math.atan2(dx, Math.abs(dy) < 0.001 ? 0.001 : dy) * 180) / Math.PI)

  const mid = points[Math.floor(points.length / 2)]!
  const midExpectedX = (start.x + end.x) * 0.5
  const midBulge = mid.x - midExpectedX

  let archetype: GestureArchetype
  let label: string

  if (aspect <= 0.82) {
    archetype = 'lie'
    label = '水平舒展卧姿'
  } else if (centerY >= 0.62 && aspect < 1.55) {
    archetype = 'crouch'
    label = '低重心蹲跪动势'
  } else if (aspect < 1.48 && curvature >= 1.12) {
    archetype = 'sit'
    label = '折线舒展坐姿'
  } else if (tiltDeg <= -20 || (tiltDeg >= 20 && Math.abs(midBulge) < 0.08)) {
    archetype = 'lean_forward'
    label = '斜向蓄力前倾'
  } else if (curvature >= 1.18 && Math.abs(midBulge) >= 0.08) {
    archetype = 'arch_back'
    label = '反弓后仰张力'
  } else {
    archetype = 'stand_s'
    label = 'S形挺立动势'
  }

  return { archetype, label, aspect, tiltDeg, curvature, centerY }
}

function scorePoseGroupForGesture(group: PoseGroup, analysis: GestureAnalysis): number {
  const hay = `${group.category} ${group.name} ${group.system}`
  let score = group.order.length >= 4 ? 14 : group.order.length * 2

  const boost = (keywords: string[], pts: number) => {
    for (const kw of keywords) {
      if (hay.includes(kw)) {
        score += pts
        return
      }
    }
  }

  switch (analysis.archetype) {
    case 'lie':
      boost(['趴卧', '侧卧', '仰卧', '俯卧', '卧', '躺', '趴'], 65)
      boost(['四肢着地', '后入'], 24)
      break
    case 'sit':
      boost(['坐姿', '侧坐', '女孩坐', '背向坐', '坐位', '坐'], 65)
      boost(['抱膝', '盘腿', '跪'], 22)
      break
    case 'crouch':
      boost(['蹲姿', '跪立', '四肢着地', '蹲', '跪'], 65)
      boost(['侧坐', '坐姿', '贴身'], 22)
      break
    case 'lean_forward':
      boost(['前倾', '弯腰', '俯身', '冲', '奔', '迈步', '贴脸'], 62)
      boost(['站姿', '扭身', '跨步'], 26)
      break
    case 'arch_back':
      boost(['后仰', '挺背', '反弓', '伸懒腰', '挺胸', 'S形', '扭身'], 64)
      boost(['站姿', '性感'], 24)
      break
    case 'stand_s':
    default:
      boost(['站姿', 'S形', '立位', '叉腰', '回眸', '单腿'], 62)
      boost(['扭身', '后仰', '性感', '可爱'], 24)
      break
  }

  return score
}

function pickAngleForSector(group: PoseGroup, sector: CameraSector): PoseItem {
  const exact = group.order.find((it) => it.角度 === sector)
  if (exact) return exact
  if (sector === '斜侧') {
    const side = group.order.find((it) => it.角度 === '侧面')
    if (side) return side
  }
  if (sector === '侧面') {
    const diag = group.order.find((it) => it.角度 === '斜侧')
    if (diag) return diag
  }
  return group.order[0] ?? group.items[0]!
}

function resolveCompassSector(nx: number, ny: number): CameraSector {
  const r = Math.hypot(nx, ny)
  if (r < 0.28) return '正面'
  if (ny < -0.45 && Math.abs(ny) >= Math.abs(nx)) return '俯视'
  if (ny > 0.45 && Math.abs(ny) >= Math.abs(nx)) return '仰视'
  if (Math.abs(nx) >= 0.66) return '侧面'
  return '斜侧'
}

export function PoseGestureStudio({
  groups,
  defaultDepthMode,
  isPicked,
  onPickPose,
  onOpenViewer,
}: PoseGestureStudioProps) {
  const prefersReduced = useReducedMotion()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drawingRef = useRef(false)
  const rawPointsRef = useRef<StrokePoint[]>([])
  const compassRef = useRef<HTMLDivElement | null>(null)
  const compassDragRef = useRef(false)
  const lastSoundAtRef = useRef(0)

  const [strokePoints, setStrokePoints] = useState<StrokePoint[]>(GESTURE_PRESETS[0]!.points)
  const [activePresetId, setActivePresetId] = useState<GestureArchetype | null>('stand_s')
  const [strokeRevision, setStrokeRevision] = useState(0)
  const [batch, setBatch] = useState(0)
  const [cameraSector, setCameraSector] = useState<CameraSector>('正面')
  const [puckPos, setPuckPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [depthMode, setDepthMode] = useState(defaultDepthMode)

  const analysis = useMemo(() => analyzeGestureStroke(strokePoints), [strokePoints])

  const triggerTick = useCallback(() => {
    const now = performance.now()
    if (now - lastSoundAtRef.current < 75) return
    lastSoundAtRef.current = now
    playBrassDialTick()
  }, [])

  const matchedEntries = useMemo(() => {
    if (groups.length === 0) return []
    const scored = groups.map((group, originalIndex) => ({
      group,
      originalIndex,
      score: scorePoseGroupForGesture(group, analysis),
    }))
    scored.sort((a, b) => b.score - a.score)

    const topPoolSize = Math.min(scored.length, 30)
    const pool = scored.slice(0, topPoolSize)
    const count = Math.min(6, pool.length)
    const offset = pool.length > count ? (batch * 6) % pool.length : 0
    const out: Array<{ group: PoseGroup; originalIndex: number; score: number }> = []
    for (let i = 0; i < count; i++) {
      out.push(pool[(offset + i) % pool.length]!)
    }
    return out
  }, [groups, analysis, batch])

  const paintStroke = useCallback((pts: StrokePoint[], liveDrawing = false) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }

    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, w, h)

    if (pts.length >= 2) {
      ctx.beginPath()
      ctx.moveTo(pts[0]!.x * w, pts[0]!.y * h)
      for (let i = 1; i < pts.length - 1; i++) {
        const curr = pts[i]!
        const next = pts[i + 1]!
        const mx = ((curr.x + next.x) * 0.5) * w
        const my = ((curr.y + next.y) * 0.5) * h
        ctx.quadraticCurveTo(curr.x * w, curr.y * h, mx, my)
      }
      const last = pts[pts.length - 1]!
      ctx.lineTo(last.x * w, last.y * h)
      ctx.strokeStyle = 'rgba(217, 56, 30, 0.24)'
      ctx.lineWidth = 14
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()

      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!
        const b = pts[i]!
        const t = i / (pts.length - 1)
        const strokeW = 6 - Math.abs(t - 0.35) * 3.8
        ctx.beginPath()
        ctx.moveTo(a.x * w, a.y * h)
        ctx.lineTo(b.x * w, b.y * h)
        ctx.strokeStyle = liveDrawing ? '#E5A918' : '#D9381E'
        ctx.lineWidth = Math.max(2.2, strokeW)
        ctx.lineCap = 'round'
        ctx.stroke()
      }

      if (!liveDrawing) {
        const keyIndices = [0, Math.floor(pts.length / 2), pts.length - 1]
        for (const kIdx of keyIndices) {
          const kp = pts[kIdx]!
          ctx.beginPath()
          ctx.arc(kp.x * w, kp.y * h, kIdx === 0 ? 5.5 : 4.5, 0, Math.PI * 2)
          ctx.fillStyle = '#E5A918'
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = '#121110'
          ctx.stroke()
        }
      }
    }

    ctx.restore()
  }, [])

  useEffect(() => {
    paintStroke(strokePoints, false)
    const canvas = canvasRef.current
    if (!canvas) return
    const ro = new ResizeObserver(() => paintStroke(strokePoints, false))
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [strokePoints, paintStroke])

  const getNormPoint = (e: ReactPointerEvent<HTMLCanvasElement>): StrokePoint | null => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    return {
      x: Math.max(0.04, Math.min(0.96, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0.04, Math.min(0.96, (e.clientY - rect.top) / rect.height)),
    }
  }

  const handleSketchPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const pt = getNormPoint(e)
    if (!pt) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drawingRef.current = true
    rawPointsRef.current = [pt]
    setActivePresetId(null)
    paintStroke([pt], true)
  }

  const handleSketchPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return
    const pt = getNormPoint(e)
    if (!pt) return
    const arr = rawPointsRef.current
    const prev = arr[arr.length - 1]
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.018) return
    arr.push(pt)
    paintStroke(arr, true)
  }

  const finishSketchStroke = () => {
    if (!drawingRef.current) return
    drawingRef.current = false
    const pts = rawPointsRef.current
    if (pts.length >= 2) {
      playInkStamp()
      setStrokePoints([...pts])
      setBatch(0)
      setStrokeRevision((r) => r + 1)
    } else {
      paintStroke(strokePoints, false)
    }
  }

  const updateCompassFromPointer = (clientX: number, clientY: number) => {
    const el = compassRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cx = rect.left + rect.width * 0.5
    const cy = rect.top + rect.height * 0.5
    const radius = rect.width * 0.42
    let nx = (clientX - cx) / radius
    let ny = (clientY - cy) / radius
    const mag = Math.hypot(nx, ny)
    if (mag > 1) {
      nx /= mag
      ny /= mag
    }
    setPuckPos({ x: nx, y: ny })
    const nextSector = resolveCompassSector(nx, ny)
    setCameraSector((prev) => {
      if (prev !== nextSector) triggerTick()
      return nextSector
    })
  }

  const selectSectorDirect = (sec: (typeof CAMERA_SECTORS)[number]) => {
    triggerTick()
    setCameraSector(sec.id)
    setPuckPos({ x: sec.x, y: sec.y })
  }

  if (groups.length === 0) return null

  const tensionPct = Math.min(100, Math.max(18, Math.round((analysis.curvature - 0.92) * 120)))
  const heightPct = Math.min(100, Math.max(12, Math.round((1 - analysis.centerY) * 125)))

  return (
    <section
      aria-label="一笔动势速写寻姿台与机位罗盘"
      className="ed-mat relative overflow-hidden rounded-[20px] border border-border/85 p-4 sm:p-5"
    >
      {/* 头部左操右态：左放标题、换一组与白模/深度切面，右放实时几何解析读数 */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground">
            <PenToolIcon className="size-4 text-[#C42F16] dark:text-[#F5C443]" />
            <span>一笔动势寻姿台</span>
          </h2>

          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setBatch((b) => b + 1)
              setStrokeRevision((r) => r + 1)
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 hover:border-foreground/30 hover:bg-muted/60 active:scale-[0.97]"
          >
            <ShuffleIcon className="size-3" />
            <span>换一组同动势</span>
          </button>

          <div
            role="group"
            aria-label="显示模式切换"
            className="inline-flex h-7.5 items-center rounded-full border border-border bg-card p-0.5"
          >
            <button
              type="button"
              aria-pressed={!depthMode}
              onClick={() => {
                playMechanicalSwitch(0.96)
                setDepthMode(false)
              }}
              className={cn(
                'h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                !depthMode
                  ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              素体白模
            </button>
            <button
              type="button"
              aria-pressed={depthMode}
              onClick={() => {
                playMechanicalSwitch(1.06)
                setDepthMode(true)
              }}
              className={cn(
                'h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                depthMode
                  ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              深度骨骼
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1 font-sans font-semibold text-foreground">
            <SparklesIcon className="size-3 text-[#E5A918]" />
            <span>{analysis.label}</span>
          </span>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="tabular-nums">
            倾角 {analysis.tiltDeg > 0 ? `+${analysis.tiltDeg}°` : `${analysis.tiltDeg}°`}
          </span>
          <span aria-hidden="true" className="opacity-40">
            ·
          </span>
          <span className="text-[#855B00] dark:text-[#F5C443]">机位 {cameraSector}</span>
        </div>
      </div>

      {/* 左右严格等高建筑栅格（items-stretch，彻底消除左侧下方大块留白！） */}
      <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-12">
        {/* 左区（4 列垂直仪控塔）：上「宽幅和纸动势速写台 + 5 印章」，下「2D 机位罗盘 + 实时几何仪表」 */}
        <div className="flex flex-col justify-between gap-3 lg:col-span-4">
          {/* 上半区：宽幅和纸动势速写画板（内置底部 5 枚动势印章，画水平/S形曲线舒展顺手） */}
          <div className="flex flex-1 flex-col overflow-hidden rounded-[16px] border border-border/90 bg-card shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] dark:border-white/12 dark:bg-[#161513]">
            <div className="relative min-h-[210px] flex-1 bg-[#F7F5EE] dark:bg-[#191815]">
              {/* 人体黄金比例网格底纹 */}
              <div
                aria-hidden="true"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgba(133,91,0,0.085) 1px, transparent 1px), linear-gradient(to bottom, rgba(133,91,0,0.085) 1px, transparent 1px)',
                  backgroundSize: '25% 25%',
                }}
                className="pointer-events-none absolute inset-0"
              />
              <canvas
                ref={canvasRef}
                aria-label="一笔动势速写板，按住画一条曲线自动匹配相似姿势"
                onPointerDown={handleSketchPointerDown}
                onPointerMove={handleSketchPointerMove}
                onPointerUp={finishSketchStroke}
                onPointerCancel={finishSketchStroke}
                className="relative z-10 size-full cursor-crosshair touch-none"
              />
              <span className="pointer-events-none absolute top-2.5 left-3 font-mono text-xs text-muted-foreground/85">
                LINE OF ACTION
              </span>
              <button
                type="button"
                aria-label="清空重画动势线"
                onClick={() => {
                  playBrassDialTick()
                  setStrokePoints([])
                  setActivePresetId(null)
                  paintStroke([], false)
                }}
                className="absolute top-2 right-2 z-20 flex size-7 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/85 text-muted-foreground backdrop-blur-xs transition-colors hover:text-foreground"
              >
                <EraserIcon className="size-3.5" />
              </button>
              <span className="pointer-events-none absolute inset-x-3 bottom-2 text-center text-xs text-muted-foreground">
                {strokePoints.length < 2 ? '按住画一笔动势线，松手磁吸匹配' : '重画任意一笔，松手即刻换姿'}
              </span>
            </div>

            {/* 5 枚快捷动势印章紧贴画板底沿 */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-border/75 bg-card/90 px-3 py-2.5 dark:border-white/10 dark:bg-[#141311]">
              {GESTURE_PRESETS.map((preset) => {
                const active = activePresetId === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      playInkStamp()
                      setActivePresetId(preset.id)
                      setStrokePoints(preset.points)
                      setBatch(0)
                      setStrokeRevision((r) => r + 1)
                    }}
                    className={cn(
                      'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors',
                      active
                        ? 'border-[#C42F16] bg-[#C42F16] text-white'
                        : 'border-border/85 bg-secondary/45 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                    )}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 下半区：横向紧凑「2D 黄铜机位罗盘 + 实时动势张力仪表」（填满左栏底部，质感拉满） */}
          <div className="grid grid-cols-12 items-center gap-3 rounded-[16px] border border-border/90 bg-card p-3.5 dark:border-white/12 dark:bg-[#161513]">
            {/* 左侧：圆形 2D 黄铜机位罗盘 */}
            <div className="col-span-5 flex flex-col items-center gap-1.5">
              <div
                ref={compassRef}
                role="application"
                aria-label="2D 机位罗盘：拖动切换俯视、仰视、正面、斜侧、侧面"
                onPointerDown={(e) => {
                  if (e.pointerType === 'mouse' && e.button !== 0) return
                  e.currentTarget.setPointerCapture(e.pointerId)
                  compassDragRef.current = true
                  updateCompassFromPointer(e.clientX, e.clientY)
                }}
                onPointerMove={(e) => {
                  if (!compassDragRef.current) return
                  updateCompassFromPointer(e.clientX, e.clientY)
                }}
                onPointerUp={() => {
                  compassDragRef.current = false
                }}
                onPointerCancel={() => {
                  compassDragRef.current = false
                }}
                className="relative aspect-square w-full max-w-[126px] cursor-grab touch-none rounded-full border border-border/90 bg-[#F4F1E8] shadow-[inset_0_2px_8px_rgba(20,18,14,0.08)] active:cursor-grabbing dark:border-[#E5A918]/30 dark:bg-[#121110]"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-[22%] rounded-full border border-dashed border-foreground/15"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-3 top-1/2 h-px -translate-y-1/2 bg-foreground/10"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-3 left-1/2 w-px -translate-x-1/2 bg-foreground/10"
                />

                {CAMERA_SECTORS.map((sec) => {
                  const active = cameraSector === sec.id
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => selectSectorDirect(sec)}
                      style={{
                        left: `${50 + sec.x * 42}%`,
                        top: `${50 + sec.y * 42}%`,
                      }}
                      className={cn(
                        'absolute z-10 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full px-1.5 py-0.5 text-xs leading-none font-semibold transition-colors',
                        active
                          ? 'text-[#C42F16] dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {sec.short}
                    </button>
                  )
                })}

                <span
                  aria-hidden="true"
                  style={{
                    left: `${50 + puckPos.x * 42}%`,
                    top: `${50 + puckPos.y * 42}%`,
                  }}
                  className="pointer-events-none absolute z-20 size-4.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#FAF6EB] bg-[#C42F16] shadow-[0_3px_10px_rgba(196,47,22,0.5)] dark:border-[#121110] dark:bg-[#E5A918]"
                />
              </div>
            </div>

            {/* 右侧：机位快切 + 实时动势张力读数 */}
            <div className="col-span-7 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
                  <CompassIcon className="size-3.5 text-[#E5A918]" />
                  <span>同步机位</span>
                </span>
                <span className="font-mono text-xs font-semibold text-[#C42F16] dark:text-[#F5C443]">
                  {cameraSector}
                </span>
              </div>

              <div className="flex flex-wrap gap-1">
                {CAMERA_SECTORS.map((sec) => {
                  const active = cameraSector === sec.id
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => selectSectorDirect(sec)}
                      className={cn(
                        'h-6.5 cursor-pointer rounded-full border px-2 text-xs font-medium transition-colors',
                        active
                          ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                          : 'border-border/80 bg-secondary/35 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {sec.id}
                    </button>
                  )
                })}
              </div>

              {/* 实时几何张力微型刻度条 */}
              <div className="space-y-1.5 border-t border-border/70 pt-2 font-mono text-xs">
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>曲线张力</span>
                  <span className="tabular-nums text-foreground">{analysis.curvature.toFixed(2)}</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    style={{ transform: `scaleX(${(tensionPct / 100).toFixed(2)})` }}
                    className="h-full w-full origin-left rounded-full bg-[#D9381E] transition-transform duration-300 dark:bg-[#E5A918]"
                  />
                </div>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>体态重心</span>
                  <span className="tabular-nums text-foreground">{heightPct}%</span>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    style={{ transform: `scaleX(${(heightPct / 100).toFixed(2)})` }}
                    className="h-full w-full origin-left rounded-full bg-[#19857B] transition-transform duration-300"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 右区（8 列）：紧凑 2×3 博物馆装裱姿势卡（高度与左栏精准齐平，告别生硬刺眼大白块） */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:col-span-8">
          {matchedEntries.map(({ group, originalIndex }, idx) => {
            const activeItem = pickAngleForSector(group, cameraSector)
            const canDepth = hasPoseDepthMap(activeItem)
            const useDepth = depthMode && canDepth
            const picked = isPicked(activeItem)

            return (
              <motion.div
                key={`${group.key}-${strokeRevision}`}
                initial={prefersReduced ? false : { opacity: 0, y: 10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{
                  ...MOTION_SPRING_TACTILE,
                  delay: prefersReduced ? 0 : idx * 0.03,
                }}
                className={cn(
                  'group relative flex flex-col overflow-hidden rounded-[16px] border p-2 transition-[border-color,box-shadow] duration-200',
                  picked
                    ? 'border-[#C42F16] bg-card ring-2 ring-[#C42F16]/30'
                    : 'border-border/85 bg-[#EFECE5]/70 hover:border-[#C79326]/75 hover:shadow-[0_14px_28px_-12px_rgba(20,18,14,0.22)] dark:border-white/10 dark:bg-[#191815]'
                )}
              >
                <button
                  type="button"
                  onClick={() => onOpenViewer(originalIndex, activeItem, useDepth)}
                  className={cn(
                    'relative h-[206px] w-full cursor-zoom-in overflow-hidden rounded-[11px] text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground sm:h-[224px]',
                    useDepth
                      ? 'bg-[#121110]'
                      : 'bg-[#FAF8F4] shadow-[inset_0_0_0_1px_rgba(20,18,14,0.06)]'
                  )}
                >
                  <img
                    src={referenceImageUrl(poseThumbPath(activeItem, useDepth))}
                    alt={`${group.name} ${activeItem.角度 || ''}`}
                    loading="eager"
                    decoding="async"
                    className="size-full object-contain p-2 transition-transform duration-240 ease-[var(--ease-out)] group-hover:scale-[1.04]"
                  />

                  <span className="ks-liquid-glass-dark pointer-events-none absolute top-2 left-2 rounded-full px-2 py-0.5 font-mono text-xs font-medium">
                    {activeItem.角度 || '标准'}
                  </span>

                  <span className="ks-liquid-glass-dark pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                    <ZoomInIcon className="size-3" />
                    <span>检视</span>
                  </span>
                </button>

                <button
                  type="button"
                  aria-label={picked ? '已锁入此姿势' : `选中姿势：${group.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    playInkStamp()
                    onPickPose(activeItem, useDepth)
                  }}
                  className="absolute top-3.5 right-3.5 z-20 flex size-8 cursor-pointer items-center justify-center rounded-full active:scale-[0.94]"
                >
                  <span
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full transition-colors',
                      picked
                        ? 'bg-[#C42F16] text-white shadow-xs ring-2 ring-background'
                        : 'ks-liquid-glass-dark hover:bg-[#C42F16]'
                    )}
                  >
                    {picked ? (
                      <CheckIcon className="size-3.5 stroke-[2.5]" />
                    ) : (
                      <PlusIcon className="size-3.5" />
                    )}
                  </span>
                </button>
              </motion.div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
