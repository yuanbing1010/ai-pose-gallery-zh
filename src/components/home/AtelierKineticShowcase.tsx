import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { Link } from '@tanstack/react-router'
import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionStyle,
  type MotionValue,
} from 'motion/react'
import { ArrowUpRightIcon, CheckIcon } from 'lucide-react'
import { CURATED_FORMULA_CASES } from '@/components/home/curatedFormulaCases'
import type { HomeSpriteSpec } from '@/components/home/homeSprites'
import { KineticRollText, ViewfinderCorners } from '@/components/motion/SignatureBlocks'
import type { SpritePoseTarget } from '@/components/studio/ArtistMesh3D'
import { ArtistSprite3D } from '@/components/studio/ArtistSprite3D'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_EASE_OUT, MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playSpriteHover, playSpriteSelect, unlockStudioAudio } from '@/lib/studioAudio'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

export interface AtelierKineticShowcaseProps {
  sprites: HomeSpriteSpec[]
  poses: PoseItem[]
  costumes: CostumeItem[]
  portraits: PortraitItem[]
  counts: {
    poses: number
    costumes: number
    portraits: number
  }
}

type ActId = 'pose' | 'costume' | 'portrait' | 'lens'

const ACTS: ReadonlyArray<{
  id: ActId
  code: string
  title: string
  cta: string
  to: '/poses' | '/costumes' | '/portraits' | '/studio'
  anchorProgress: number
}> = [
  { id: 'pose', code: '01', title: '寻姿', cta: '姿势库', to: '/poses', anchorProgress: 0.16 },
  { id: 'costume', code: '02', title: '挑衣', cta: '服装库', to: '/costumes', anchorProgress: 0.41 },
  { id: 'portrait', code: '03', title: '定妆', cta: '人像库', to: '/portraits', anchorProgress: 0.65 },
  { id: 'lens', code: '04', title: '显影', cta: '创作台', to: '/studio', anchorProgress: 0.96 },
]

// 动态按在场精灵数 N 均匀分布圆周角度（N=1 在正上方，N>=2 构成正 N 边形环阵）
function computeOrbitAngleDeg(index: number, total: number): number {
  if (total <= 1) return -90
  return -90 + (360 / total) * index
}

// 共享 37 顶点动态像素坐标系：曲（动势墨线）→ 直（水平滑轨）→ 垂（暗房弧绳）→ 圆（闭合黄金光学镜头）
const VERTEX_COUNT = 37
type Point2D = [number, number]

interface StageGeometry {
  w: number
  h: number
  railY: number
  railStartX: number
  railEndX: number
  cordTopY: number
  cordSag: number
  ringRadius: number
  keyframes: Record<ActId, Point2D[]>
}

function buildStageGeometry(w: number, h: number): StageGeometry {
  const safeW = Math.max(320, w)
  const safeH = Math.max(360, h)
  const pose: Point2D[] = []
  const costume: Point2D[] = []
  const portrait: Point2D[] = []
  const lens: Point2D[] = []

  const railY = Math.round(safeH * 0.175)
  const railPad = Math.max(28, Math.round(safeW * 0.06))
  const railStartX = railPad
  const railEndX = safeW - railPad

  const cordTopY = Math.round(safeH * 0.145)
  const cordSag = Math.min(96, Math.round(safeH * 0.125))

  const cx = safeW * 0.5
  const cy = safeH * 0.5
  const ringRadius = Math.max(134, Math.min(safeW * 0.33, safeH * 0.35, 224))

  for (let i = 0; i < VERTEX_COUNT; i++) {
    const t = i / (VERTEX_COUNT - 1)

    if (t <= 0.72) {
      const u = t / 0.72
      const x =
        safeW * 0.25 +
        Math.sin(u * Math.PI * 1.75) * Math.min(110, safeW * 0.08) +
        u * safeW * 0.045
      const y = safeH * 0.16 + u * safeH * 0.66
      pose.push([x, y])
    } else {
      const u = (t - 0.72) / 0.28
      const baseX =
        safeW * 0.25 + Math.sin(Math.PI * 1.75) * Math.min(110, safeW * 0.08) + safeW * 0.045
      pose.push([baseX + u * (safeW * 0.88 - baseX), safeH * 0.82 - Math.sin(u * Math.PI) * 24])
    }

    costume.push([railStartX + t * (railEndX - railStartX), railY])

    const sag = 4 * t * (1 - t) * cordSag
    portrait.push([railStartX + t * (railEndX - railStartX), cordTopY + sag])

    // 04 圆：绝对正圆的暗房镜头黄金环
    const angle = -Math.PI / 2 + t * Math.PI * 2
    lens.push([cx + Math.cos(angle) * ringRadius, cy + Math.sin(angle) * ringRadius])
  }

  return {
    w: safeW,
    h: safeH,
    railY,
    railStartX,
    railEndX,
    cordTopY,
    cordSag,
    ringRadius,
    keyframes: { pose, costume, portrait, lens },
  }
}

function lerpPoints(a: Point2D[], b: Point2D[], alpha: number): string {
  const k = Math.max(0, Math.min(1, alpha))
  const e = k * k * (3 - 2 * k)
  let d = ''
  for (let i = 0; i < VERTEX_COUNT; i++) {
    const [ax, ay] = a[i]!
    const [bx, by] = b[i]!
    const x = ax + (bx - ax) * e
    const y = ay + (by - ay) * e
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)} `
  }
  return d
}

function interpolateFilamentPath(p: number, kf: Record<ActId, Point2D[]>): string {
  if (p <= 0.22) return lerpPoints(kf.pose, kf.pose, 0)
  if (p < 0.3) return lerpPoints(kf.pose, kf.costume, (p - 0.22) / 0.08)
  if (p <= 0.47) return lerpPoints(kf.costume, kf.costume, 0)
  if (p < 0.55) return lerpPoints(kf.costume, kf.portrait, (p - 0.47) / 0.08)
  if (p <= 0.72) return lerpPoints(kf.portrait, kf.portrait, 0)
  if (p < 0.81) return lerpPoints(kf.portrait, kf.lens, (p - 0.72) / 0.09)
  return lerpPoints(kf.lens, kf.lens, 0)
}

function buildShowcaseLineup<T extends { id: string }>(
  pool: T[],
  target: T,
  focalIndex: number,
  total: number
): T[] {
  const others = pool.filter((item) => item.id !== target.id)
  const out: T[] = []
  let cursor = 0
  for (let i = 0; i < total; i++) {
    if (i === focalIndex) {
      out.push(target)
    } else if (cursor < others.length) {
      out.push(others[cursor++]!)
    } else {
      out.push(target)
    }
  }
  return out
}

const CORD_SAG_PX = [4, 52, 74, 52, 4] as const
const CORD_TILTS = [-3.2, 2.1, -1.2, 2.4, -2.8] as const
const IRIS_BLADES = [0, 45, 90, 135, 180, 225, 270, 315] as const
const STARBURST_RAYS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330] as const

// 「？」炸裂瞬间迸发的 18 颗双层金色散景星火
const BOKEH_SPARKS = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + (i % 2 === 0 ? 0.12 : -0.08)
  const dist = i % 3 === 0 ? 156 : i % 2 === 0 ? 114 : 78
  return {
    id: i,
    tx: Math.cos(angle) * dist,
    ty: Math.sin(angle) * dist,
    size: i % 3 === 0 ? 8.5 : i % 2 === 0 ? 5.5 : 3.5,
    accent: i % 5 === 0 ? '#D9381E' : i % 4 === 0 ? '#19857B' : '#FFF4CC',
  }
})

function BokehSpark({
  spark,
  expand,
}: {
  spark: (typeof BOKEH_SPARKS)[number]
  expand: MotionValue<number>
}) {
  const x = useTransform(expand, [0, 1], [0, spark.tx])
  const y = useTransform(expand, [0, 1], [0, spark.ty])
  const scale = useTransform(expand, [0, 0.25, 1], [0.4, 1.25, 0.25])
  return (
    <motion.span
      style={{
        width: spark.size,
        height: spark.size,
        x,
        y,
        scale,
        backgroundColor: spark.accent,
      }}
      className="absolute rounded-full shadow-[0_0_14px_3px_rgba(245,196,67,0.85)]"
    />
  )
}

/** 第 04 幕环绕镜头的动态精灵节点（自适应任意数量 N，显影完成后可点精灵挥笔切图） */
function LensOrbitSprite({
  spec,
  index,
  total,
  orbitRadius,
  radialBoost,
  opacity,
  generating,
  cheering,
  canInteract,
  reactionTick,
  registryRef,
  onSwipe,
}: {
  spec: HomeSpriteSpec
  index: number
  total: number
  orbitRadius: number
  radialBoost: MotionValue<number>
  opacity: MotionValue<number>
  generating: boolean
  cheering: boolean
  canInteract: boolean
  reactionTick: number
  registryRef: RefObject<Map<string, RefObject<SpritePoseTarget | null>>>
  onSwipe: (spec: HomeSpriteSpec) => void
}) {
  const poseRef = useRef<SpritePoseTarget | null>(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    const map = registryRef.current
    map.set(spec.providerId, poseRef)
    return () => {
      if (map.get(spec.providerId) === poseRef) {
        map.delete(spec.providerId)
      }
    }
  }, [spec.providerId, registryRef])

  const angleDeg = computeOrbitAngleDeg(index, total)
  const rad = (angleDeg * Math.PI) / 180
  const ux = Math.cos(rad)
  const uy = Math.sin(rad)
  const x = useTransform(radialBoost, (boost) => ux * (orbitRadius + boost))
  const y = useTransform(radialBoost, (boost) => uy * (orbitRadius + boost))
  const hideBelowMd = total > 3 && index >= 2 && index < total - 1
  const compact = total >= 6

  return (
    <motion.div
      style={{ opacity, x, y }}
      className={cn(
        'absolute z-30 flex flex-col items-center',
        hideBelowMd ? 'hidden md:flex' : 'hidden sm:flex',
        canInteract ? 'pointer-events-auto' : 'pointer-events-none'
      )}
    >
      {/* 悬停环绕精灵时浮现极简画笔名（零画师代号） */}
      <AnimatePresence>
        {canInteract && hovered && spec.brushLabel && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.94 }}
            transition={MOTION_SPRING_TACTILE}
            className="pointer-events-none absolute -top-7 z-40 inline-flex items-center gap-1.5 rounded-full border border-[#e5a918]/45 bg-[#121110]/92 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-[#fafafa] shadow-lg backdrop-blur-md"
          >
            <span
              style={{ backgroundColor: spec.brushColorHex }}
              className="size-1.5 rounded-full"
            />
            <span>{spec.brushLabel}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 精灵底座聚能微晕 */}
      <span
        aria-hidden="true"
        style={{ backgroundColor: spec.brushGlowHex }}
        className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-16 -translate-x-1/2 -translate-y-1/2 rounded-full blur-xl"
      />

      <button
        type="button"
        disabled={!canInteract}
        aria-label={spec.brushLabel ? `由 ${spec.brushLabel} 挥笔切换成片` : '挥笔切换成片'}
        onMouseEnter={() => {
          if (!canInteract) return
          setHovered(true)
          unlockStudioAudio()
          playSpriteHover(spec.providerId)
        }}
        onMouseLeave={() => setHovered(false)}
        onClick={() => onSwipe(spec)}
        className={cn(
          'group relative flex items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-[#F5C443] focus-visible:outline-none',
          canInteract && 'cursor-pointer'
        )}
      >
        <ArtistSprite3D
          providerId={spec.providerId}
          hovered={hovered}
          holdingBrush
          traveling
          generating={generating}
          cheering={cheering}
          reactionTick={reactionTick}
          overridePoseRef={poseRef}
          brushColorHex={spec.brushColorHex}
          brushGlowHex={spec.brushGlowHex}
          size="md"
          className={cn(
            'transition-transform duration-200',
            compact ? 'scale-[0.68] lg:scale-[0.76]' : 'scale-[0.76] lg:scale-[0.84]',
            canInteract && 'group-hover:scale-[0.92]'
          )}
        />
      </button>
    </motion.div>
  )
}

// 镜头内部空中手绘的完整流动金光「？」（弯钩 + 明确饱满的发光圆点）
const ETHEREAL_QUESTION_ARC =
  'M 114 108 C 114 58, 188 54, 192 102 C 196 138, 150 144, 150 176'

const POSE_FOCAL_IDX = 1
const COSTUME_FOCAL_IDX = 2
const PORTRAIT_FOCAL_IDX = 2

function ReducedMotionQuartet() {
  const active = CURATED_FORMULA_CASES[0]!
  const items = [
    {
      act: ACTS[0]!,
      src: referenceImageUrl(poseThumbPath({ ...active.pose, useDepth: false })),
      contain: true,
    },
    {
      act: ACTS[1]!,
      src: referenceImageUrl(active.costume.缩略图),
      contain: true,
    },
    {
      act: ACTS[2]!,
      src: referenceImageUrl(active.portrait.缩略图),
      contain: false,
    },
    {
      act: ACTS[3]!,
      src: active.resultImage,
      contain: false,
    },
  ]

  return (
    <section className="mx-auto w-full max-w-[1380px] border-t border-border/60 px-4 py-16 sm:px-6 lg:px-10">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {items.map(({ act, src, contain }) => (
          <Link
            key={act.id}
            to={act.to}
            className="group overflow-hidden rounded-[18px] border border-border bg-card p-2.5 transition-colors hover:border-[#C79326]/70"
          >
            <div className="aspect-[3/4] overflow-hidden rounded-[12px] bg-muted">
              <img
                src={src}
                alt={act.title}
                className={cn(
                  'size-full',
                  contain ? 'object-contain p-2' : 'object-cover object-top'
                )}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between px-1 text-xs">
              <span className="font-semibold text-foreground">{act.title}</span>
              <span className="inline-flex items-center gap-1 text-muted-foreground group-hover:text-foreground">
                {act.cta}
                <ArrowUpRightIcon className="size-3.5" />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}

export function AtelierKineticShowcase({
  sprites,
  poses,
  costumes,
  portraits,
}: AtelierKineticShowcaseProps) {
  const prefersReduced = useReducedMotion()
  const trackRef = useRef<HTMLElement | null>(null)
  const stageBodyRef = useRef<HTMLDivElement | null>(null)
  const lensStageRef = useRef<HTMLDivElement | null>(null)

  const spritesRef = useRef(sprites)
  useEffect(() => {
    spritesRef.current = sprites
  }, [sprites])

  const [stageDims, setStageDims] = useState<{ w: number; h: number }>({ w: 1440, h: 720 })
  const geom = useMemo(
    () => buildStageGeometry(stageDims.w, stageDims.h),
    [stageDims.w, stageDims.h]
  )
  const geomRef = useRef(geom)
  useEffect(() => {
    geomRef.current = geom
  }, [geom])

  useEffect(() => {
    const el = stageBodyRef.current
    if (!el) return
    const sync = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setStageDims((prev) =>
          Math.abs(prev.w - rect.width) < 2 && Math.abs(prev.h - rect.height) < 2
            ? prev
            : { w: Math.round(rect.width), h: Math.round(rect.height) }
        )
      }
    }
    sync()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const [caseIdx, setCaseIdx] = useState(0)
  const activeCase = CURATED_FORMULA_CASES[caseIdx]!

  const [activeActIdx, setActiveActIdx] = useState(0)
  const [pickedMask, setPickedMask] = useState<{
    pose: boolean
    costume: boolean
    portrait: boolean
    charging: boolean
    developed: boolean
  }>({ pose: false, costume: false, portrait: false, charging: false, developed: false })

  const [scrollCostumeIdx, setScrollCostumeIdx] = useState(0)
  const [hoverCostumeIdx, setHoverCostumeIdx] = useState<number | null>(null)
  const [scrollPortraitIdx, setScrollPortraitIdx] = useState(0)
  const [hoverPortraitIdx, setHoverPortraitIdx] = useState<number | null>(null)
  const [flippedPortraits, setFlippedPortraits] = useState<Record<string, boolean>>({})
  const [swungPortrait, setSwungPortrait] = useState<{ idx: number; dir: number }>({
    idx: -1,
    dir: 1,
  })
  const [shutterFlash, setShutterFlash] = useState(false)
  const [swipeFlashColor, setSwipeFlashColor] = useState('#FFF7E0')
  const [spriteSwipeTicks, setSpriteSwipeTicks] = useState<Record<string, number>>({})

  // 第 1–3 幕实时 3D 动作 ref + 第 4 幕动态 N 精灵姿态注册表（零写死数量，60fps 直驱骨骼）
  const act1LeadPoseRef = useRef<SpritePoseTarget | null>({
    yawDeg: 18,
    pitchDeg: -14,
    rollDeg: -10,
    lookX: 0.45,
    lookY: 0.35,
    liftY: 0,
  })
  const act2LeadPoseRef = useRef<SpritePoseTarget | null>({
    yawDeg: 0,
    pitchDeg: -22,
    rollDeg: 0,
    lookX: 0,
    lookY: 0.85,
    liftY: 0,
  })
  const act2PartnerPoseRef = useRef<SpritePoseTarget | null>({
    yawDeg: -26,
    pitchDeg: -12,
    rollDeg: -8,
    lookX: -0.65,
    lookY: 0.4,
    liftY: 0,
  })
  const act3LeadPoseRef = useRef<SpritePoseTarget | null>({
    yawDeg: 0,
    pitchDeg: -18,
    rollDeg: 0,
    lookX: 0,
    lookY: 0.8,
    liftY: 0,
  })
  const act3PartnerPoseRef = useRef<SpritePoseTarget | null>({
    yawDeg: 28,
    pitchDeg: -16,
    rollDeg: 12,
    lookX: 0.6,
    lookY: 0.55,
    liftY: 0,
  })
  const lensPoseRegistryRef = useRef<Map<string, RefObject<SpritePoseTarget | null>>>(new Map())

  const swingTimerRef = useRef<number | null>(null)
  const flashTimerRef = useRef<number | null>(null)

  const poseLineup = useMemo(
    () => buildShowcaseLineup(poses, activeCase.pose, POSE_FOCAL_IDX, 3),
    [poses, activeCase.pose]
  )
  const costumeLineup = useMemo(
    () => buildShowcaseLineup(costumes, activeCase.costume, COSTUME_FOCAL_IDX, 5),
    [costumes, activeCase.costume]
  )
  const portraitLineup = useMemo(
    () => buildShowcaseLineup(portraits, activeCase.portrait, PORTRAIT_FOCAL_IDX, 5),
    [portraits, activeCase.portrait]
  )

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start start', 'end end'],
  })

  const smooth = useSpring(scrollYProgress, {
    stiffness: 112,
    damping: 24,
    mass: 0.28,
  })

  // 连续帧级形变的黄金主线（曲 → 直 → 垂 → 圆）
  const filamentPath = useTransform(smooth, (v) =>
    interpolateFilamentPath(v, geomRef.current.keyframes)
  )
  const filamentDraw = useTransform(smooth, [0, 0.09], [0.1, 1])
  const railFinialOpacity = useTransform(smooth, [0.27, 0.31, 0.46, 0.5], [0, 1, 1, 0])
  const progressBarScaleX = useTransform(smooth, [0, 1], [0.02, 1])

  // Act 01：seedream 朱砂精灵沿笔势飞绘曲线 + 笔锋拖尾光环
  const sketchDraw = useTransform(smooth, [0.0, 0.125], [0.04, 1])
  const act1SpriteX = useTransform(smooth, [0.0, 0.04, 0.08, 0.125, 0.175], [-32, 42, -30, 26, 76])
  const act1SpriteY = useTransform(smooth, [0.0, 0.06, 0.125, 0.175], [-126, -8, 114, 14])
  const act1BrushTrailScale = useTransform(smooth, [0.0, 0.125, 0.16], [0.65, 1.35, 0.45])

  // Act 02：muse 暖金精灵在滑轨下方低空巡航，用暖金聚光灯照亮选中衣架
  const act2MuseX = useTransform(smooth, [0.28, 0.34, 0.41], ['-28%', '-12%', '18%'])
  const act2MuseY = useTransform(smooth, [0.28, 0.34, 0.41], [68, 38, 52])

  // Act 03：gemini 沿弧绳提灯荡行 + grok 空中 8 字形俯冲巡航
  const act3CordT = useTransform(smooth, [0.54, 0.65], [0.2, 0.5])
  const act3GeminiLeft = useTransform(act3CordT, (t) => `${(t * 100).toFixed(1)}%`)
  const act3GeminiY = useTransform(act3CordT, (t) => 4 * t * (1 - t) * geomRef.current.cordSag)
  const act3GrokLeft = useTransform(smooth, [0.54, 0.59, 0.64, 0.68], ['78%', '64%', '56%', '62%'])
  const act3GrokY = useTransform(smooth, [0.54, 0.59, 0.64, 0.68], [32, -22, 44, 14])

  // 全屏暗房灯光氛围
  const darkroomVeilOpacity = useTransform(smooth, [0.47, 0.56, 1], [0, 1, 1])
  const safelightX = useTransform(smooth, [0.54, 0.66], ['-28%', '0%'])
  const developAmbientOpacity = useTransform(smooth, [0.87, 0.96], [0, 0.34])

  // 四幕进退场
  const act1Opacity = useTransform(smooth, [0, 0.04, 0.21, 0.25], [1, 1, 1, 0])
  const act1Y = useTransform(smooth, [0, 0.21, 0.25], [0, 0, -44])

  const act2Opacity = useTransform(smooth, [0.24, 0.3, 0.47, 0.52], [0, 1, 1, 0])
  const act2Y = useTransform(smooth, [0.24, 0.3, 0.47, 0.52], [42, 0, 0, -38])

  const act3Opacity = useTransform(smooth, [0.5, 0.55, 0.71, 0.76], [0, 1, 1, 0])
  const act3Y = useTransform(smooth, [0.5, 0.55, 0.71, 0.76], [42, 0, 0, -36])

  const act4Opacity = useTransform(smooth, [0.75, 0.8, 1], [0, 1, 1])

  // ==================== 第 04 幕：三卡旋入镜头 → 五精灵注能绘出完整发光「？」→ 星爆 + 8 叶快门旋开 + 光学对焦显影 ====================
  const spiralIn = useTransform(smooth, [0.75, 0.835], [0, 1])
  const poseSpiralX = useTransform(spiralIn, [0, 1], [-330, 0])
  const poseSpiralY = useTransform(spiralIn, [0, 1], [-120, 0])
  const costSpiralX = useTransform(spiralIn, [0, 1], [330, 0])
  const costSpiralY = useTransform(spiralIn, [0, 1], [-90, 0])
  const portSpiralX = useTransform(spiralIn, [0, 1], [-270, 0])
  const portSpiralY = useTransform(spiralIn, [0, 1], [150, 0])
  const spiralScale = useTransform(spiralIn, [0, 0.65, 1], [0.98, 0.76, 0.28])
  const spiralOpacity = useTransform(spiralIn, [0, 0.16, 0.78, 1], [0, 1, 0.85, 0])

  // 镜头玻璃内部：完整流光「？」（弯钩 0.78 → 0.828 绘成，底部发光圆点 0.816 → 0.834 弹亮并同步驻留至 0.865，随后一起炸裂！）
  const questionDraw = useTransform(smooth, [0.782, 0.828], [0, 1])
  const questionDotOpacity = useTransform(smooth, [0.816, 0.832, 0.866, 0.886], [0, 1, 1, 0])
  const questionDotScale = useTransform(smooth, [0.816, 0.836, 0.866, 0.886], [0.3, 1.18, 1, 1.65])
  const questionGroupOpacity = useTransform(smooth, [0.778, 0.805, 0.866, 0.888], [0, 1, 1, 0])
  const questionGroupScale = useTransform(smooth, [0.855, 0.892], [1, 1.48])
  const questionHaloRotate = useTransform(smooth, [0.775, 0.89], [0, 145])

  // 五精灵向镜头中心汇流的金箔聚能光束（在「？」点亮时达到最盛）
  const beamProgress = useTransform(smooth, [0.78, 0.84], [0, 1])
  const beamOpacity = useTransform(smooth, [0.775, 0.815, 0.862, 0.89], [0, 0.88, 0.92, 0])

  // 「？」炸裂瞬间：18 颗双层散景星火 + 12 道光学星芒 + 双同心冲击波 + 暖金曝光瞬闪
  const sparkExpand = useTransform(smooth, [0.855, 0.925], [0, 1])
  const sparkOpacity = useTransform(smooth, [0.852, 0.876, 0.925], [0, 1, 0])
  const starburstOpacity = useTransform(smooth, [0.852, 0.875, 0.92], [0, 0.85, 0])
  const starburstScale = useTransform(smooth, [0.852, 0.92], [0.45, 1.45])
  const starburstRotate = useTransform(smooth, [0.852, 0.92], [-12, 34])
  const autoFlashOpacity = useTransform(smooth, [0.856, 0.876, 0.915], [0, 0.86, 0])
  const waveScale = useTransform(smooth, [0.854, 0.94], [0.55, 2.2])
  const waveOpacity = useTransform(smooth, [0.854, 0.878, 0.94], [0, 0.82, 0])
  const wave2Scale = useTransform(smooth, [0.868, 0.955], [0.65, 2.45])
  const wave2Opacity = useTransform(smooth, [0.868, 0.892, 0.955], [0, 0.52, 0])

  // 镜头外双层反旋黄铜焦环 + 8 叶机械光圈旋开 + 光学拉焦显影（0.86 → 0.965）
  const outerDialRotate = useTransform(smooth, [0.76, 1], [-36, 48])
  const innerDialRotate = useTransform(smooth, [0.76, 1], [42, -32])
  const irisOpen = useTransform(smooth, [0.86, 0.96], [0, 1])
  const bladeSlide = useTransform(irisOpen, [0, 1], [0, 196])
  const bladeTwist = useTransform(irisOpen, [0, 1], [0, 32])
  const bladeOpacity = useTransform(irisOpen, [0, 0.82, 1], [0.97, 0.56, 0])
  const lensPhotoScale = useTransform(irisOpen, [0, 1], [1.2, 1])
  const lensPhotoFilter = useTransform(
    irisOpen,
    (v) =>
      `blur(${((1 - v) * 14).toFixed(2)}px) sepia(${((1 - v) * 0.82).toFixed(2)}) brightness(${(0.4 + v * 0.6).toFixed(2)})`
  )
  const crystalSheenX = useTransform(irisOpen, [0.15, 0.98], ['-140%', '150%'])
  const crystalSheenOpacity = useTransform(irisOpen, [0.15, 0.5, 0.95], [0, 0.78, 0])
  const lensLabelOpacity = useTransform(smooth, [0.915, 0.968], [0, 1])

  // 五只环绕镜头的小精灵：聚能时略微向内收紧 → 爆闪瞬间向外欢呼弹跃
  const lensSpriteOpacity = useTransform(smooth, [0.775, 0.82], [0, 1])
  const lensSpriteRadialBoost = useTransform(
    smooth,
    [0.775, 0.845, 0.875, 0.935, 1],
    [22, -10, 26, 8, 12]
  )

  useMotionValueEvent(smooth, 'change', (v) => {
    const nextAct = v < 0.25 ? 0 : v < 0.51 ? 1 : v < 0.74 ? 2 : 3
    setActiveActIdx((prev) => (prev === nextAct ? prev : nextAct))

    const nextPose = v >= 0.14
    const nextCostume = v >= 0.39
    const nextPortrait = v >= 0.64
    const nextCharging = v >= 0.79 && v < 0.87
    const nextDeveloped = v >= 0.895
    setPickedMask((prev) =>
      prev.pose === nextPose &&
      prev.costume === nextCostume &&
      prev.portrait === nextPortrait &&
      prev.charging === nextCharging &&
      prev.developed === nextDeveloped
        ? prev
        : {
            pose: nextPose,
            costume: nextCostume,
            portrait: nextPortrait,
            charging: nextCharging,
            developed: nextDeveloped,
          }
    )

    if (nextAct === 1) {
      const idx = v < 0.32 ? 0 : v < 0.36 ? 1 : COSTUME_FOCAL_IDX
      setScrollCostumeIdx((prev) => (prev === idx ? prev : idx))
    }

    if (nextAct === 2) {
      const idx = v < 0.58 ? 0 : v < 0.615 ? 1 : PORTRAIT_FOCAL_IDX
      setScrollPortraitIdx((prev) => (prev === idx ? prev : idx))
    }

    // ==================== 动态 N 精灵的首页专属 60fps 3D 骨骼演出 ====================
    if (nextAct === 0) {
      // Act 01: 领衔精灵沿动势曲线飞绘 + 锁定时原地 360° 炫技旋身
      const drawT = Math.max(0, Math.min(1, v / 0.125))
      if (v < 0.14) {
        const sway = Math.cos(drawT * Math.PI * 3.4)
        act1LeadPoseRef.current = {
          yawDeg: sway * 30,
          pitchDeg: -18 + Math.sin(drawT * Math.PI * 4) * 8,
          rollDeg: sway * 20,
          lookX: sway * 0.75,
          lookY: 0.45,
          liftY: Math.sin(drawT * Math.PI * 6) * 5,
        }
      } else {
        const spinT = Math.max(0, Math.min(1, (v - 0.14) / 0.055))
        act1LeadPoseRef.current = {
          yawDeg: 32 + spinT * 360,
          pitchDeg: -8,
          rollDeg: Math.sin(spinT * Math.PI) * -18,
          lookX: 0.85,
          lookY: -0.15,
          liftY: -10 - Math.sin(spinT * Math.PI) * 14,
        }
      }
    } else if (nextAct === 1) {
      // Act 02: 领衔精灵踩滑轨 720° 翻滚低头挑衣 + 搭档精灵侧翼悬浮打光
      const walkT = Math.max(0, Math.min(1, (v - 0.27) / 0.14))
      if (v < 0.39) {
        act2LeadPoseRef.current = {
          yawDeg: Math.sin(walkT * Math.PI * 3) * 18,
          pitchDeg: -22,
          rollDeg: walkT * 720,
          lookX: 0.35,
          lookY: 0.85,
          liftY: Math.abs(Math.sin(walkT * Math.PI * 6)) * -6,
        }
      } else {
        const cheerT = Math.max(0, Math.min(1, (v - 0.39) / 0.06))
        act2LeadPoseRef.current = {
          yawDeg: cheerT * 360,
          pitchDeg: -12,
          rollDeg: 0,
          lookX: 0,
          lookY: 0.6,
          liftY: -9 - Math.sin(cheerT * Math.PI) * 10,
        }
      }
      act2PartnerPoseRef.current = {
        yawDeg: -26 + Math.sin(walkT * Math.PI * 2) * 18,
        pitchDeg: v >= 0.39 ? 6 : -10,
        rollDeg: Math.cos(walkT * Math.PI * 2) * 12,
        lookX: -0.65,
        lookY: 0.35,
        liftY: Math.sin(walkT * Math.PI * 4) * 5 - (v >= 0.39 ? 8 : 0),
      }
    } else if (nextAct === 2) {
      // Act 03: 领衔精灵顺弧绳坡度提灯俯视 + 搭档精灵空中 8 字俯冲对焦
      const cordT = Math.max(0, Math.min(1, (v - 0.54) / 0.11))
      const slopeDeg = (0.5 - (0.2 + cordT * 0.3)) * 38
      act3LeadPoseRef.current = {
        yawDeg: (0.5 - cordT) * 22 + (v >= 0.64 ? (v - 0.64) * 3600 : 0),
        pitchDeg: -20,
        rollDeg: slopeDeg,
        lookX: (0.5 - cordT) * 0.45,
        lookY: 0.82,
        liftY: v >= 0.64 ? -10 : Math.sin(cordT * Math.PI * 4) * 4,
      }
      act3PartnerPoseRef.current = {
        yawDeg: -28 + Math.sin(cordT * Math.PI * 3) * 36,
        pitchDeg: -16 + Math.cos(cordT * Math.PI * 2) * 10,
        rollDeg: Math.sin(cordT * Math.PI * 2) * 24,
        lookX: -0.6,
        lookY: 0.5,
        liftY: Math.cos(cordT * Math.PI * 4) * 6 - (v >= 0.64 ? 9 : 0),
      }
    } else {
      // Act 04: 动态 N 只精灵正 N 边形环阵——聚能时齐齐朝圆心倾身 → 爆闪瞬间错峰 360° 腾空齐欢呼
      const list = spritesRef.current
      const count = list.length
      const chargePulse = v >= 0.78 && v < 0.86 ? Math.sin(v * 140) * 6 : 0
      const celebrateT = Math.max(0, Math.min(1, (v - 0.86) / 0.085))
      const registry = lensPoseRegistryRef.current

      list.forEach((spec, idx) => {
        const ref = registry.get(spec.providerId)
        if (!ref) return
        const angleDeg = computeOrbitAngleDeg(idx, count)
        const rad = (angleDeg * Math.PI) / 180
        const inwardX = -Math.cos(rad)
        const inwardY = -Math.sin(rad)
        const staggeredSpin = Math.max(0, Math.min(1, celebrateT * 1.35 - idx * 0.07))
        const spinYaw = staggeredSpin * 360
        const hop =
          celebrateT > 0
            ? -Math.sin(staggeredSpin * Math.PI) * 18 - Math.abs(Math.sin(v * 85 + idx)) * 6
            : chargePulse

        ref.current = {
          yawDeg: inwardX * 36 + spinYaw,
          pitchDeg: -inwardY * 26 + celebrateT * 12,
          rollDeg: inwardX * 14 * (1 - celebrateT) + Math.sin(staggeredSpin * Math.PI * 2) * 18,
          lookX: inwardX * 0.9,
          lookY: inwardY * 0.85,
          liftY: hop,
        }
      })
    }
  })

  useEffect(() => {
    return () => {
      if (swingTimerRef.current !== null) window.clearTimeout(swingTimerRef.current)
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    }
  }, [])

  const scrollToAct = (idx: number) => {
    const el = trackRef.current
    if (!el) return
    playMechanicalSwitch(1.04)
    const rect = el.getBoundingClientRect()
    const trackTop = window.scrollY + rect.top
    const scrollable = Math.max(1, el.offsetHeight - window.innerHeight)
    const targetY = trackTop + scrollable * ACTS[idx]!.anchorProgress
    window.scrollTo({ top: targetY, behavior: 'smooth' })
  }

  const handleSwitchCase = (nextIdx?: number, flashHex = '#FFF7E0') => {
    playCameraShutter()
    setCaseIdx((cur) =>
      typeof nextIdx === 'number' ? nextIdx : (cur + 1) % CURATED_FORMULA_CASES.length
    )
    setSwipeFlashColor(flashHex)
    setShutterFlash(true)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => setShutterFlash(false), 230)
  }

  const handleOrbitSpriteSwipe = (spec: HomeSpriteSpec) => {
    unlockStudioAudio()
    playSpriteSelect(spec.providerId)
    setSpriteSwipeTicks((prev) => ({
      ...prev,
      [spec.providerId]: (prev[spec.providerId] ?? 0) + 1,
    }))
    handleSwitchCase(undefined, spec.brushColorHex)
  }

  const handleLensPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return
    const el = lensStageRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const rx = (e.clientX - rect.left) / rect.width - 0.5
    const ry = (e.clientY - rect.top) / rect.height - 0.5
    el.style.setProperty('--lx', `${(rx * 18).toFixed(1)}px`)
    el.style.setProperty('--ly', `${(ry * 14).toFixed(1)}px`)
  }

  const handleLensPointerLeave = () => {
    const el = lensStageRef.current
    if (!el) return
    el.style.setProperty('--lx', '0px')
    el.style.setProperty('--ly', '0px')
  }

  const effectiveCostumeIdx = hoverCostumeIdx !== null ? hoverCostumeIdx : scrollCostumeIdx
  const effectivePortraitIdx = hoverPortraitIdx !== null ? hoverPortraitIdx : scrollPortraitIdx
  const activeAct = ACTS[activeActIdx]!
  const isDarkStage = activeActIdx >= 2

  const runnerPct =
    costumeLineup.length > 1
      ? 20 + ((effectiveCostumeIdx % costumeLineup.length) / (costumeLineup.length - 1)) * 60
      : 50

  const poseSrc = referenceImageUrl(poseThumbPath({ ...activeCase.pose, useDepth: false }))
  const costumeSrc = referenceImageUrl(activeCase.costume.缩略图)
  const portraitSrc = referenceImageUrl(activeCase.portrait.缩略图)

  const traySlots = [
    {
      key: 'pose',
      label: '姿势',
      picked: pickedMask.pose,
      src: poseSrc,
      contain: true,
      dotClass: 'bg-[#D9381E]',
      ringClass: 'ring-[#D9381E]/75',
    },
    {
      key: 'costume',
      label: '服装',
      picked: pickedMask.costume,
      src: costumeSrc,
      contain: true,
      dotClass: 'bg-[#19857B]',
      ringClass: 'ring-[#19857B]/75',
    },
    {
      key: 'portrait',
      label: '人像',
      picked: pickedMask.portrait,
      src: portraitSrc,
      contain: false,
      dotClass: 'bg-[#E5A918]',
      ringClass: 'ring-[#E5A918]/80',
    },
  ] as const

  const lensDia = geom.ringRadius * 2 - 20
  const orbitRadius = geom.ringRadius + 56

  // 各幕领衔与搭档精灵按在场精灵数 N 动态轮值分配（增删精灵零改动）
  const spriteCount = sprites.length
  const act1Lead = spriteCount > 0 ? sprites[0]! : null
  const act2Lead = spriteCount > 0 ? sprites[1 % spriteCount]! : null
  const act2PartnerCandidate =
    spriteCount >= 2 ? sprites[Math.min(3, spriteCount - 1) % spriteCount]! : null
  const act2Partner =
    act2PartnerCandidate && act2PartnerCandidate.providerId !== act2Lead?.providerId
      ? act2PartnerCandidate
      : null
  const act3Lead = spriteCount > 0 ? sprites[2 % spriteCount]! : null
  const act3PartnerCandidate =
    spriteCount >= 2 ? sprites[Math.min(4, spriteCount - 1) % spriteCount]! : null
  const act3Partner =
    act3PartnerCandidate && act3PartnerCandidate.providerId !== act3Lead?.providerId
      ? act3PartnerCandidate
      : null

  if (prefersReduced) {
    return <ReducedMotionQuartet />
  }

  return (
    <section ref={trackRef} className="relative h-[480vh] w-full">
      <div className="sticky top-[3.75rem] flex h-[calc(100svh-3.75rem)] w-full flex-col overflow-hidden border-t border-border/70 bg-[#f7f6f2] dark:border-white/10 dark:bg-[#121110]">
        {/* 暗房灯光转场层 */}
        <motion.div
          aria-hidden="true"
          style={{ opacity: darkroomVeilOpacity }}
          className="pointer-events-none absolute inset-0 z-0 bg-gradient-to-b from-[#171512] via-[#121110] to-[#0d0c0a]"
        />
        <motion.div
          aria-hidden="true"
          style={{ opacity: act3Opacity, x: safelightX }}
          className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(44%_62%_at_50%_46%,rgba(229,169,24,0.18),transparent_72%)]"
        />
        {/* 显影完成后全屏墙面泛起对应实拍成片的柔和暖光反射 */}
        <motion.div
          aria-hidden="true"
          style={{ opacity: developAmbientOpacity }}
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
        >
          <img
            src={activeCase.resultImage}
            alt=""
            className="size-full scale-110 object-cover blur-3xl saturate-125"
          />
          <div className="absolute inset-0 bg-[#121110]/68" />
        </motion.div>

        <div
          aria-hidden="true"
          style={{
            backgroundImage: 'radial-gradient(circle, currentColor 1px, transparent 1px)',
            backgroundSize: '30px 30px',
          }}
          className={cn(
            'pointer-events-none absolute inset-0 z-0 transition-colors duration-500',
            isDarkStage ? 'text-white/[0.06]' : 'text-foreground/[0.06]'
          )}
        />

        {/* 顶部极简边栏：左标题，右唯一一组四幕分段胶囊 */}
        <div className="relative z-40 mx-auto flex w-full max-w-[1440px] items-center justify-between gap-4 px-5 pt-5 sm:px-10 sm:pt-7">
          <div className="flex items-baseline gap-3.5">
            <span
              className={cn(
                'font-mono text-xs font-semibold tracking-[0.14em] transition-colors duration-300',
                isDarkStage ? 'text-[#F5C443]' : 'text-[#855B00] dark:text-[#F5C443]'
              )}
            >
              {activeAct.code} / 04
            </span>
            <div className="relative h-9 overflow-hidden sm:h-11">
              <AnimatePresence mode="wait" initial={false}>
                <motion.h2
                  key={activeAct.id}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -18 }}
                  transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                  className={cn(
                    'ed-display-serif text-2xl sm:text-4xl',
                    isDarkStage ? 'text-[#fafafa]' : 'text-foreground'
                  )}
                >
                  {activeAct.title}
                </motion.h2>
              </AnimatePresence>
            </div>
          </div>

          <nav
            aria-label="章节切换"
            className={cn(
              'inline-flex items-center gap-0.5 rounded-full border p-1 backdrop-blur-md transition-colors',
              isDarkStage
                ? 'border-white/14 bg-white/[0.05]'
                : 'border-border/80 bg-card/75 dark:border-white/12 dark:bg-white/[0.04]'
            )}
          >
            {ACTS.map((act, idx) => {
              const active = idx === activeActIdx
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => scrollToAct(idx)}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors sm:px-3.5',
                    active
                      ? isDarkStage
                        ? 'bg-[#E5A918] text-[#121110]'
                        : 'bg-[#121110] text-[#fafafa] dark:bg-[#E5A918] dark:text-[#121110]'
                      : isDarkStage
                        ? 'text-white/65 hover:text-white'
                        : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span className="font-mono">{act.code}</span>
                  <span className="hidden sm:inline">{act.title}</span>
                </button>
              )
            })}
          </nav>
        </div>

        {/* 中央全屏共享坐标视场 */}
        <div ref={stageBodyRef} className="relative flex-1">
          {/* 贯穿四幕的连续形变黄金线：曲 → 直 → 垂 → 圆 */}
          <svg
            key={`${geom.w}x${geom.h}`}
            aria-hidden="true"
            viewBox={`0 0 ${geom.w} ${geom.h}`}
            className="pointer-events-none absolute inset-0 z-10 size-full"
          >
            <defs>
              <linearGradient
                id="quartet-gold-thread"
                gradientUnits="userSpaceOnUse"
                x1={geom.railStartX}
                y1="0"
                x2={geom.railEndX}
                y2="0"
              >
                <stop offset="0%" stopColor="#D9381E" stopOpacity="0.9" />
                <stop offset="48%" stopColor="#E5A918" stopOpacity="1" />
                <stop offset="100%" stopColor="#19857B" stopOpacity="0.9" />
              </linearGradient>
            </defs>

            <g opacity={0.3}>
              <motion.path
                d={filamentPath}
                style={{ pathLength: filamentDraw }}
                fill="none"
                stroke="url(#quartet-gold-thread)"
                strokeWidth={10}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>

            <motion.path
              d={filamentPath}
              style={{ pathLength: filamentDraw }}
              fill="none"
              stroke="url(#quartet-gold-thread)"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            <motion.g style={{ opacity: railFinialOpacity }}>
              <circle cx={geom.railStartX} cy={geom.railY} r="5.5" fill="#E5A918" />
              <circle
                cx={geom.railStartX}
                cy={geom.railY}
                r="10"
                fill="none"
                stroke="#E5A918"
                strokeOpacity="0.45"
              />
              <circle cx={geom.railEndX} cy={geom.railY} r="5.5" fill="#19857B" />
              <circle
                cx={geom.railEndX}
                cy={geom.railY}
                r="10"
                fill="none"
                stroke="#19857B"
                strokeOpacity="0.45"
              />
            </motion.g>
          </svg>

          {/* ---------------- ACT 01 · 寻姿（seedream 朱砂精灵凌空御笔飞绘 + 笔锋星尘 + 360° 旋身落印） ---------------- */}
          <motion.div
            style={{ opacity: act1Opacity, y: act1Y }}
            className={cn(
              'absolute inset-0 z-20 mx-auto grid max-w-[1380px] grid-cols-1 items-center gap-6 px-5 md:grid-cols-12 md:px-12',
              activeActIdx === 0 ? 'pointer-events-auto' : 'pointer-events-none'
            )}
          >
            <div className="flex flex-col items-center justify-center md:col-span-5">
              <div className="relative flex h-[240px] w-[260px] items-center justify-center sm:h-[340px] sm:w-[340px]">
                <svg viewBox="160 100 420 560" className="size-full overflow-visible">
                  <path
                    d={activeCase.gestureCurveD}
                    fill="none"
                    stroke="#D9381E"
                    strokeWidth="24"
                    strokeLinecap="round"
                    opacity="0.11"
                  />
                  <motion.path
                    key={activeCase.id}
                    d={activeCase.gestureCurveD}
                    fill="none"
                    stroke="#D9381E"
                    strokeWidth="6.5"
                    strokeLinecap="round"
                    style={{ pathLength: sketchDraw }}
                  />
                </svg>

                {/* 首页专属动作 01：领衔精灵沿笔势凌空飞绘 + 笔锋光尘拖尾 */}
                {activeActIdx === 0 && act1Lead && (
                  <motion.div
                    aria-hidden="true"
                    style={{ x: act1SpriteX, y: act1SpriteY }}
                    className="pointer-events-none absolute z-30"
                  >
                    <motion.span
                      style={{
                        scale: act1BrushTrailScale,
                        background: `radial-gradient(circle, ${act1Lead.brushGlowHex} 0%, rgba(229,169,24,0.2) 48%, transparent 75%)`,
                      }}
                      className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full blur-md"
                    />
                    <ArtistSprite3D
                      providerId={act1Lead.providerId}
                      holdingBrush
                      traveling
                      generating={!pickedMask.pose}
                      cheering={pickedMask.pose}
                      overridePoseRef={act1LeadPoseRef}
                      brushColorHex={act1Lead.brushColorHex}
                      brushGlowHex={act1Lead.brushGlowHex}
                      size="md"
                      className="scale-[0.84]"
                    />
                  </motion.div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-center md:col-span-7">
              <div className="relative flex h-[300px] w-full max-w-[560px] items-center justify-center sm:h-[420px]">
                {poseLineup.map((pose, idx) => {
                  const isTarget = idx === POSE_FOCAL_IDX
                  const isSelected = isTarget && pickedMask.pose
                  const xOff = idx === 0 ? -188 : idx === 2 ? 188 : 0
                  const rot = idx === 0 ? -8 : idx === 2 ? 8 : 0

                  return (
                    <motion.div
                      key={`${activeCase.id}-${pose.id}-${idx}`}
                      animate={{
                        x: xOff,
                        y: isSelected ? -16 : isTarget ? -4 : 24,
                        rotate: rot,
                        scale: isSelected ? 1.1 : isTarget ? 1.02 : pickedMask.pose ? 0.82 : 0.88,
                        opacity: isTarget ? 1 : pickedMask.pose ? 0.44 : 0.72,
                      }}
                      transition={MOTION_SPRING_TACTILE}
                      style={{ zIndex: isTarget ? 30 : 15 }}
                      className={cn(
                        'absolute w-[180px] rounded-[18px] border bg-[#ffffff] p-2 text-left shadow-[0_28px_60px_-20px_rgba(20,18,14,0.28)] sm:w-[232px] dark:bg-[#1e1d1a] dark:shadow-[0_32px_68px_-18px_rgba(0,0,0,0.8)]',
                        !isTarget && 'hidden md:block',
                        isSelected
                          ? 'border-[#D9381E] ring-3 ring-[#D9381E]/30'
                          : 'border-border/80 dark:border-white/12'
                      )}
                    >
                      <div className="relative aspect-[3/4] overflow-hidden rounded-[12px] bg-[#f5f3ee]">
                        <img
                          src={referenceImageUrl(poseThumbPath({ ...pose, useDepth: false }))}
                          alt={pose.姿势名称}
                          className="size-full object-contain p-2"
                        />
                        <AnimatePresence>
                          {isSelected && (
                            <>
                              <motion.span
                                initial={{ scale: 0.5, opacity: 0.85 }}
                                animate={{ scale: 1.85, opacity: 0 }}
                                exit={{ opacity: 0 }}
                                transition={{ duration: 0.55, ease: MOTION_EASE_OUT }}
                                className="pointer-events-none absolute top-2.5 right-2.5 size-7 rounded-full border-2 border-[#D9381E]"
                              />
                              <motion.span
                                initial={{ scale: 0.5, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0.6, opacity: 0 }}
                                transition={MOTION_SPRING_TACTILE}
                                className="absolute top-2.5 right-2.5 inline-flex size-7 items-center justify-center rounded-full bg-[#D9381E] text-white shadow-lg"
                              >
                                <CheckIcon className="size-4 stroke-[2.6]" />
                              </motion.span>
                            </>
                          )}
                        </AnimatePresence>
                      </div>
                      <div className="mt-2 truncate px-1 text-xs font-semibold text-foreground">
                        {pose.姿势名称}
                      </div>
                    </motion.div>
                  )
                })}
              </div>
            </div>
          </motion.div>

          {/* ---------------- ACT 02 · 挑衣（gpt 滑轨 720° 翻滚杂技 + muse 侧翼聚光挑衣二重奏） ---------------- */}
          <motion.div
            style={{ opacity: act2Opacity, y: act2Y, top: geom.railY - 4 }}
            className={cn(
              'absolute inset-x-0 bottom-0 z-20 flex items-start justify-center px-4 sm:px-10',
              activeActIdx === 1 ? 'pointer-events-auto' : 'pointer-events-none'
            )}
          >
            {/* 滑轨游标光珠 + 领衔精灵踩在黄铜滑轨上翻滚挑衣 */}
            <motion.div
              aria-hidden="true"
              animate={{ left: `${runnerPct}%` }}
              transition={{ type: 'spring', stiffness: 210, damping: 24 }}
              className="pointer-events-none absolute top-0 z-40 hidden -translate-x-1/2 flex-col items-center sm:flex"
            >
              {activeActIdx === 1 && act2Lead && (
                <div className="relative -mt-[68px] mb-0.5">
                  <span
                    style={{ backgroundColor: act2Lead.brushGlowHex }}
                    className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-55 blur-xl"
                  />
                  <ArtistSprite3D
                    providerId={act2Lead.providerId}
                    holdingBrush
                    traveling
                    cheering={pickedMask.costume}
                    overridePoseRef={act2LeadPoseRef}
                    brushColorHex={act2Lead.brushColorHex}
                    brushGlowHex={act2Lead.brushGlowHex}
                    size="md"
                    className="scale-[0.78]"
                  />
                </div>
              )}
              <span className="h-2 w-14 rounded-full bg-[#F5C443] shadow-[0_0_18px_rgba(229,169,24,0.85)]" />
            </motion.div>

            {/* 首页专属动作 02B：搭档精灵在侧翼悬浮巡航并投射暖金打光 */}
            {activeActIdx === 1 && act2Partner && (
              <motion.div
                aria-hidden="true"
                style={{ x: act2MuseX, y: act2MuseY }}
                className="pointer-events-none absolute right-[8%] bottom-[12%] z-40 hidden lg:block"
              >
                <span
                  style={{ backgroundColor: act2Partner.brushGlowHex }}
                  className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-28 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-50 blur-2xl"
                />
                <ArtistSprite3D
                  providerId={act2Partner.providerId}
                  holdingBrush
                  traveling
                  cheering={pickedMask.costume}
                  overridePoseRef={act2PartnerPoseRef}
                  brushColorHex={act2Partner.brushColorHex}
                  brushGlowHex={act2Partner.brushGlowHex}
                  size="md"
                  className="scale-[0.8]"
                />
              </motion.div>
            )}

            <div
              style={{ perspective: '1350px' }}
              onMouseLeave={() => setHoverCostumeIdx(null)}
              className="flex w-full max-w-[1260px] items-start justify-center gap-3 sm:gap-7"
            >
              {costumeLineup.map((costume, idx) => {
                const isFocused = idx === effectiveCostumeIdx % costumeLineup.length
                const isTargetPicked = idx === COSTUME_FOCAL_IDX && pickedMask.costume
                const delta = idx - (effectiveCostumeIdx % costumeLineup.length)
                const pushX = isFocused ? 0 : delta < 0 ? -34 : 34
                const yaw = isFocused ? 0 : delta < 0 ? 48 : -48

                return (
                  <motion.button
                    key={`${activeCase.id}-${costume.id}-${idx}`}
                    type="button"
                    onMouseEnter={() => {
                      if (hoverCostumeIdx !== idx) playBrassDialTick()
                      setHoverCostumeIdx(idx)
                    }}
                    onClick={() => {
                      playBrassDialTick()
                      setHoverCostumeIdx(idx)
                    }}
                    animate={{
                      x: pushX,
                      rotateY: yaw,
                      rotateZ: isFocused ? 0 : delta < 0 ? 2 : -2,
                      scale: isTargetPicked ? 1.14 : isFocused ? 1.1 : 0.85,
                      y: isTargetPicked ? 18 : isFocused ? 12 : 0,
                      opacity: isFocused || isTargetPicked ? 1 : pickedMask.costume ? 0.52 : 0.76,
                    }}
                    transition={{ type: 'spring', stiffness: 210, damping: 21, mass: 0.9 }}
                    style={{
                      transformOrigin: '50% 0%',
                      transformStyle: 'preserve-3d',
                      zIndex: isFocused ? 30 : 20 - Math.abs(delta),
                    }}
                    className={cn(
                      'group relative flex w-[134px] shrink-0 cursor-pointer flex-col items-center focus-visible:outline-none sm:w-[196px] xl:w-[214px]',
                      (idx === 0 || idx === 4) && 'hidden sm:flex'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-8 w-10 items-end justify-center transition-colors',
                        isTargetPicked
                          ? 'text-[#19857B]'
                          : isFocused
                            ? 'text-[#E5A918]'
                            : 'text-foreground/45 dark:text-white/40'
                      )}
                    >
                      <svg viewBox="0 0 40 30" className="h-8 w-10">
                        <path
                          d="M 20 2 C 20 2, 26 3, 25 9 C 24 12, 20 13, 20 15 L 4 27 L 36 27 L 20 15"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>

                    <div
                      className={cn(
                        'relative w-full overflow-hidden rounded-[16px] border bg-[#ffffff] p-2 shadow-[0_28px_58px_-18px_rgba(20,18,14,0.3)] dark:bg-[#1e1d1a] dark:shadow-[0_30px_64px_-16px_rgba(0,0,0,0.82)]',
                        isTargetPicked
                          ? 'border-[#19857B] ring-3 ring-[#19857B]/35'
                          : isFocused
                            ? 'border-[#19857B]/75 ring-2 ring-[#19857B]/20'
                            : 'border-border/85 dark:border-white/12'
                      )}
                    >
                      <div className="relative aspect-[3/4] overflow-hidden rounded-[11px] bg-[#eae7e1] dark:bg-[#151412]">
                        <img
                          src={referenceImageUrl(costume.缩略图)}
                          alt={costume.服装名称}
                          className={cn(
                            'size-full',
                            isContainCostumeSource(costume.source) || idx === COSTUME_FOCAL_IDX
                              ? 'object-contain p-1.5'
                              : 'object-cover object-top'
                          )}
                        />
                        <AnimatePresence>
                          {isTargetPicked && (
                            <>
                              <motion.span
                                initial={{ scale: 0.5, opacity: 0.85 }}
                                animate={{ scale: 1.85, opacity: 0 }}
                                exit={{ opacity: 0 }}
                                transition={{ duration: 0.55, ease: MOTION_EASE_OUT }}
                                className="pointer-events-none absolute top-2.5 right-2.5 size-7 rounded-full border-2 border-[#19857B]"
                              />
                              <motion.span
                                initial={{ scale: 0.5, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ scale: 0.6, opacity: 0 }}
                                transition={MOTION_SPRING_TACTILE}
                                className="absolute top-2.5 right-2.5 inline-flex size-7 items-center justify-center rounded-full bg-[#19857B] text-white shadow-lg"
                              >
                                <CheckIcon className="size-4 stroke-[2.6]" />
                              </motion.span>
                            </>
                          )}
                        </AnimatePresence>
                      </div>
                      <div className="mt-2 truncate px-0.5 text-left text-xs font-semibold text-foreground">
                        {costume.分类}
                      </div>
                    </div>
                  </motion.button>
                )
              })}
            </div>
          </motion.div>

          {/* ---------------- ACT 03 · 定妆（gemini 沿弧绳提灯洒下暗房光锥 + grok 空中 8 字巡航对焦） ---------------- */}
          <motion.div
            style={{ opacity: act3Opacity, y: act3Y, top: geom.cordTopY - 6 }}
            className={cn(
              'absolute inset-x-0 bottom-0 z-20 flex items-start justify-center px-4 sm:px-10',
              activeActIdx === 2 ? 'pointer-events-auto' : 'pointer-events-none'
            )}
          >
            {/* 首页专属动作 03A：领衔精灵顺着下垂弧绳提灯滑行，向下投射暖金暗房锥光 */}
            {activeActIdx === 2 && act3Lead && (
              <motion.div
                aria-hidden="true"
                style={{ left: act3GeminiLeft, y: act3GeminiY }}
                className="pointer-events-none absolute top-0 z-40 hidden -mt-[62px] -translate-x-1/2 sm:block"
              >
                <span
                  style={{
                    background:
                      'conic-gradient(from 156deg at 50% 0%, rgba(245,196,67,0.34), rgba(229,169,24,0.06) 22deg, transparent 48deg)',
                  }}
                  className="pointer-events-none absolute top-14 left-1/2 -z-10 h-60 w-56 -translate-x-1/2 blur-xl"
                />
                <ArtistSprite3D
                  providerId={act3Lead.providerId}
                  holdingBrush
                  traveling
                  cheering={pickedMask.portrait}
                  overridePoseRef={act3LeadPoseRef}
                  brushColorHex={act3Lead.brushColorHex}
                  brushGlowHex={act3Lead.brushGlowHex}
                  size="md"
                  className="scale-[0.8]"
                />
              </motion.div>
            )}

            {/* 首页专属动作 03B：搭档精灵在右侧空中俯冲 8 字巡航对焦 */}
            {activeActIdx === 2 && act3Partner && (
              <motion.div
                aria-hidden="true"
                style={{ left: act3GrokLeft, y: act3GrokY }}
                className="pointer-events-none absolute top-0 z-40 hidden -translate-x-1/2 lg:block"
              >
                <span
                  style={{ backgroundColor: act3Partner.brushGlowHex }}
                  className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-24 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-45 blur-xl"
                />
                <ArtistSprite3D
                  providerId={act3Partner.providerId}
                  holdingBrush
                  traveling
                  cheering={pickedMask.portrait}
                  overridePoseRef={act3PartnerPoseRef}
                  brushColorHex={act3Partner.brushColorHex}
                  brushGlowHex={act3Partner.brushGlowHex}
                  size="md"
                  className="scale-[0.76]"
                />
              </motion.div>
            )}

            <div
              onMouseLeave={() => setHoverPortraitIdx(null)}
              className="flex w-full max-w-[1220px] items-start justify-center gap-3 sm:gap-8"
            >
              {portraitLineup.map((portrait, idx) => {
                const sag = CORD_SAG_PX[idx] ?? 32
                const restTilt = CORD_TILTS[idx] ?? 0
                const isFocused = idx === effectivePortraitIdx % portraitLineup.length
                const isTargetPicked = idx === PORTRAIT_FOCAL_IDX && pickedMask.portrait
                const flipped = Boolean(flippedPortraits[portrait.id])
                const kicked = swungPortrait.idx === idx
                const rot = kicked ? restTilt + swungPortrait.dir * 9.5 : isFocused ? 0 : restTilt

                return (
                  <motion.button
                    key={`${activeCase.id}-${portrait.id}-${idx}`}
                    type="button"
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      const dir = e.clientX - rect.left < rect.width / 2 ? 1 : -1
                      playBrassDialTick()
                      setHoverPortraitIdx(idx)
                      setSwungPortrait({ idx, dir })
                      if (swingTimerRef.current !== null) window.clearTimeout(swingTimerRef.current)
                      swingTimerRef.current = window.setTimeout(() => {
                        setSwungPortrait({ idx: -1, dir: 1 })
                      }, 160)
                    }}
                    onClick={() => {
                      playInkStamp()
                      setHoverPortraitIdx(idx)
                      setFlippedPortraits((prev) => ({
                        ...prev,
                        [portrait.id]: !prev[portrait.id],
                      }))
                    }}
                    animate={{
                      y: sag,
                      rotate: rot,
                      scale: isTargetPicked ? 1.11 : isFocused ? 1.07 : 0.92,
                      opacity:
                        isFocused || isTargetPicked ? 1 : pickedMask.portrait ? 0.52 : 0.78,
                    }}
                    transition={{ type: 'spring', stiffness: 105, damping: 7.5, mass: 1.1 }}
                    style={{
                      transformOrigin: '50% 6px',
                      zIndex: isFocused ? 30 : 15,
                    }}
                    className={cn(
                      'group relative flex w-[132px] shrink-0 cursor-pointer flex-col items-center focus-visible:outline-none sm:w-[186px] xl:w-[202px]',
                      (idx === 0 || idx === 4) && 'hidden sm:flex'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'relative z-20 -mb-2.5 flex h-7 w-3.5 flex-col items-center justify-between rounded-[3px] border py-1 shadow-lg transition-colors',
                        isTargetPicked || isFocused
                          ? 'border-[#8D1D0B] bg-gradient-to-b from-[#E54B30] to-[#B62710]'
                          : 'border-[#735A24] bg-gradient-to-b from-[#F3D88E] via-[#C79326] to-[#8C6416]'
                      )}
                    >
                      <span className="h-[1.5px] w-2 rounded-full bg-black/35" />
                      <span className="h-[2px] w-2.5 rounded-full bg-[#191714]/70" />
                    </span>

                    <div style={{ perspective: '900px' }} className="w-full">
                      <motion.div
                        animate={{ rotateY: flipped ? 180 : 0 }}
                        transition={{ duration: 0.44, ease: MOTION_EASE_OUT }}
                        style={{ transformStyle: 'preserve-3d' }}
                        className="relative w-full"
                      >
                        <div
                          style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
                          className={cn(
                            'w-full overflow-hidden rounded-[8px] border bg-[#FAF7F0] p-2 pb-3 text-left text-[#141311] shadow-[0_30px_60px_-14px_rgba(0,0,0,0.8)] transition-colors',
                            isTargetPicked
                              ? 'border-[#E5A918] ring-3 ring-[#E5A918]/55'
                              : isFocused
                                ? 'border-[#E5A918] ring-2 ring-[#E5A918]/35'
                                : 'border-[#E4DDD0]'
                          )}
                        >
                          <div className="relative aspect-[4/5] overflow-hidden rounded-[4px] bg-[#E8E3D8]">
                            <img
                              src={referenceImageUrl(portrait.缩略图)}
                              alt={portrait.发型名称 || portrait.标题}
                              className="size-full object-cover object-top"
                            />
                            <AnimatePresence>
                              {isTargetPicked && (
                                <>
                                  <motion.span
                                    initial={{ scale: 0.5, opacity: 0.85 }}
                                    animate={{ scale: 1.85, opacity: 0 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.55, ease: MOTION_EASE_OUT }}
                                    className="pointer-events-none absolute top-2 right-2 size-7 rounded-full border-2 border-[#E5A918]"
                                  />
                                  <motion.span
                                    initial={{ scale: 0.5, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    exit={{ scale: 0.6, opacity: 0 }}
                                    transition={MOTION_SPRING_TACTILE}
                                    className="absolute top-2 right-2 inline-flex size-7 items-center justify-center rounded-full bg-[#E5A918] text-[#121110] shadow-lg"
                                  >
                                    <CheckIcon className="size-4 stroke-[2.8]" />
                                  </motion.span>
                                </>
                              )}
                            </AnimatePresence>
                          </div>
                          <div className="mt-2 truncate text-xs font-semibold text-[#141311]">
                            {portrait.发型名称 || portrait.标题}
                          </div>
                        </div>

                        <div
                          style={{
                            backfaceVisibility: 'hidden',
                            WebkitBackfaceVisibility: 'hidden',
                            transform: 'rotateY(180deg)',
                          }}
                          className="absolute inset-0 flex flex-col justify-between rounded-[8px] border border-[#E5A918]/50 bg-[#EFECE3] p-3.5 text-left text-[#141311] shadow-[0_30px_60px_-14px_rgba(0,0,0,0.8)]"
                        >
                          <div className="flex items-center justify-between font-mono text-xs text-[#855B00]">
                            <span>NO.{String(idx + 1).padStart(2, '0')}</span>
                            <span>{portrait.发长}</span>
                          </div>
                          <div className="space-y-1">
                            <div className="font-editorial-serif text-sm font-semibold text-[#141311]">
                              {portrait.发型名称 || portrait.标题}
                            </div>
                            <div className="text-xs text-[#52525b]">{portrait.分区}</div>
                          </div>
                          <div className="border-t border-black/10 pt-2 font-mono text-xs tracking-widest text-[#855B00]/80">
                            CASTDECK
                          </div>
                        </div>
                      </motion.div>
                    </div>
                  </motion.button>
                )
              })}
            </div>
          </motion.div>

          {/* ---------------- ACT 04 · 显影（圆形光学相机镜头 + 完整发光「？」+ 全部 5 只精灵五芒星注能与 360° 齐欢呼） ---------------- */}
          <motion.div
            ref={lensStageRef}
            onPointerMove={handleLensPointerMove}
            onPointerLeave={handleLensPointerLeave}
            style={
              {
                opacity: act4Opacity,
                '--lx': '0px',
                '--ly': '0px',
              } as MotionStyle
            }
            className={cn(
              'absolute inset-0 z-20 flex items-center justify-center overflow-hidden px-4',
              activeActIdx === 3 ? 'pointer-events-auto' : 'pointer-events-none'
            )}
          >
            {/* 曝光瞬间的双层同心金箔光学冲击波 */}
            <motion.span
              aria-hidden="true"
              style={{
                scale: waveScale,
                opacity: waveOpacity,
                width: lensDia,
                height: lensDia,
              }}
              className="pointer-events-none absolute z-10 rounded-full border-2 border-[#F5C443]/80 shadow-[0_0_70px_rgba(229,169,24,0.52)]"
            />
            <motion.span
              aria-hidden="true"
              style={{
                scale: wave2Scale,
                opacity: wave2Opacity,
                width: lensDia,
                height: lensDia,
              }}
              className="pointer-events-none absolute z-10 rounded-full border border-[#FFF4CC]/55"
            />

            {/* 前三幕选中的 3 张真实素材卡片，顺流旋入相机镜头内部 */}
            {[
              {
                key: 'pose',
                src: poseSrc,
                label: '姿势',
                contain: true,
                dot: 'bg-[#D9381E]',
                x: poseSpiralX,
                y: poseSpiralY,
                rot: -10,
              },
              {
                key: 'costume',
                src: costumeSrc,
                label: '服装',
                contain: true,
                dot: 'bg-[#19857B]',
                x: costSpiralX,
                y: costSpiralY,
                rot: 9,
              },
              {
                key: 'portrait',
                src: portraitSrc,
                label: '人像',
                contain: false,
                dot: 'bg-[#E5A918]',
                x: portSpiralX,
                y: portSpiralY,
                rot: 7,
              },
            ].map((card) => (
              <motion.div
                key={`${activeCase.id}-${card.key}`}
                style={{
                  x: card.x,
                  y: card.y,
                  scale: spiralScale,
                  opacity: spiralOpacity,
                }}
                className="pointer-events-none absolute z-30"
              >
                <div
                  style={{ transform: `rotate(${card.rot}deg)` }}
                  className="w-[116px] rounded-[14px] border border-white/18 bg-[#1b1a17]/95 p-1.5 shadow-[0_26px_54px_-14px_rgba(0,0,0,0.85)] sm:w-[134px]"
                >
                  <div className="aspect-[3/4] overflow-hidden rounded-[9px] bg-[#f4f1ea]">
                    <img
                      src={card.src}
                      alt={card.label}
                      className={cn(
                        'size-full',
                        card.contain ? 'object-contain p-1' : 'object-cover object-top'
                      )}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 px-1 text-xs text-[#fafafa]/90">
                    <span className={cn('size-1.5 rounded-full', card.dot)} />
                    <span>{card.label}</span>
                  </div>
                </div>
              </motion.div>
            ))}

            {/* 居中圆形光学相机镜头 + 五精灵五芒星聚能光束 + 全部 5 只小精灵 */}
            <div
              style={{
                transform: 'translate3d(calc(var(--lx) * 0.4), calc(var(--ly) * 0.4), 0)',
                transition: 'transform 200ms ease-out',
              }}
              className="relative z-20 flex items-center justify-center"
            >
              {/* 动态 N 道由在场精灵汇流向镜心的金箔光学能量丝线 */}
              {spriteCount > 0 && (
                <motion.svg
                  aria-hidden="true"
                  viewBox="-360 -360 720 720"
                  style={{
                    opacity: beamOpacity,
                    width: orbitRadius * 2 + 120,
                    height: orbitRadius * 2 + 120,
                  }}
                  className="pointer-events-none absolute z-10 hidden sm:block"
                >
                  <defs>
                    <filter id="beam-glow" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="3.5" result="blur" />
                      <feMerge>
                        <feMergeNode in="blur" />
                        <feMergeNode in="SourceGraphic" />
                      </feMerge>
                    </filter>
                  </defs>
                  {sprites.map((spec, idx) => {
                    const angleDeg = computeOrbitAngleDeg(idx, spriteCount)
                    const rad = (angleDeg * Math.PI) / 180
                    const sx = Math.cos(rad) * 295
                    const sy = Math.sin(rad) * 295
                    const cx1 = Math.cos(rad + 0.24) * 165
                    const cy1 = Math.sin(rad + 0.24) * 165
                    const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx1.toFixed(1)} ${cy1.toFixed(1)} 0 0`
                    return (
                      <motion.path
                        key={spec.providerId}
                        d={d}
                        fill="none"
                        stroke={spec.brushColorHex}
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeDasharray="6 6"
                        filter="url(#beam-glow)"
                        style={{ pathLength: beamProgress }}
                      />
                    )
                  })}
                </motion.svg>
              )}

              {/* 首页专属动作 04：动态 N 只精灵正 N 边形环绕镜头 → 聚能点亮「？」→ 显影后可点精灵挥笔换图 */}
              {activeActIdx === 3 &&
                sprites.map((spec, idx) => (
                  <LensOrbitSprite
                    key={spec.providerId}
                    spec={spec}
                    index={idx}
                    total={spriteCount}
                    orbitRadius={orbitRadius}
                    radialBoost={lensSpriteRadialBoost}
                    opacity={lensSpriteOpacity}
                    generating={pickedMask.charging}
                    cheering={pickedMask.developed}
                    canInteract={pickedMask.developed}
                    reactionTick={spriteSwipeTicks[spec.providerId] ?? 0}
                    registryRef={lensPoseRegistryRef}
                    onSwipe={handleOrbitSpriteSwipe}
                  />
                ))}

              {/* 外环 1：顺时针旋转精密黄铜焦距刻度环 */}
              <motion.svg
                aria-hidden="true"
                viewBox="0 0 460 460"
                style={{
                  rotate: outerDialRotate,
                  width: geom.ringRadius * 2 + 48,
                  height: geom.ringRadius * 2 + 48,
                }}
                className="pointer-events-none absolute"
              >
                <circle
                  cx="230"
                  cy="230"
                  r="224"
                  fill="none"
                  stroke="#E5A918"
                  strokeOpacity="0.3"
                  strokeWidth="1"
                  strokeDasharray="2 10"
                />
                {Array.from({ length: 36 }).map((_, i) => {
                  const a = (i / 36) * Math.PI * 2
                  const major = i % 9 === 0
                  const r1 = major ? 206 : 215
                  const r2 = 224
                  return (
                    <line
                      key={i}
                      x1={230 + Math.cos(a) * r1}
                      y1={230 + Math.sin(a) * r1}
                      x2={230 + Math.cos(a) * r2}
                      y2={230 + Math.sin(a) * r2}
                      stroke="#F5C443"
                      strokeOpacity={major ? 0.92 : 0.34}
                      strokeWidth={major ? 1.8 : 1}
                    />
                  )
                })}
              </motion.svg>

              {/* 外环 2：逆时针反旋光圈阻尼细环 */}
              <motion.svg
                aria-hidden="true"
                viewBox="0 0 420 420"
                style={{
                  rotate: innerDialRotate,
                  width: geom.ringRadius * 2 + 16,
                  height: geom.ringRadius * 2 + 16,
                }}
                className="pointer-events-none absolute"
              >
                <circle
                  cx="210"
                  cy="210"
                  r="204"
                  fill="none"
                  stroke="#F5C443"
                  strokeOpacity="0.44"
                  strokeWidth="1.2"
                  strokeDasharray="36 18 6 18"
                />
              </motion.svg>

              {/* 圆形光学相机主镜头 */}
              <button
                type="button"
                aria-label="切换下一套显影成片"
                onClick={() => handleSwitchCase()}
                style={{ width: lensDia, height: lensDia }}
                className="group relative cursor-pointer overflow-hidden rounded-full border border-[#E5A918]/80 bg-[#0f0e0c] shadow-[0_0_0_7px_rgba(229,169,24,0.09),0_40px_100px_-16px_rgba(0,0,0,0.95)] focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none"
              >
                {/* 镜内实拍成片：光学拉焦显影（琥珀暗焦 → 清晰锐利） */}
                <motion.div
                  style={{ scale: lensPhotoScale, filter: lensPhotoFilter }}
                  className="relative size-full"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.img
                      key={activeCase.id}
                      src={activeCase.resultImage}
                      alt={activeCase.title}
                      initial={{ opacity: 0.2, scale: 1.05 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0.2 }}
                      transition={{ duration: 0.3, ease: MOTION_EASE_OUT }}
                      className="size-full object-cover object-top"
                    />
                  </AnimatePresence>
                </motion.div>

                {/* 八叶重叠机械光学快门：旋开退隐 */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden rounded-full"
                >
                  {IRIS_BLADES.map((deg) => (
                    <motion.div
                      key={deg}
                      style={{
                        rotate: deg,
                        opacity: bladeOpacity,
                      }}
                      className="absolute inset-0"
                    >
                      <motion.div
                        style={{ y: bladeSlide, rotate: bladeTwist }}
                        className="absolute top-1/2 left-[-18%] h-[66%] w-[136%] origin-top border-t border-[#E5A918]/42 bg-gradient-to-b from-[#211e18] via-[#151411] to-[#0c0b09]"
                      />
                    </motion.div>
                  ))}
                </div>

                {/* 镜头暗玻璃内凭空一笔绘出的完整流光「？」（弯钩 + 饱满发光圆点 + 旋转光环） */}
                <motion.div
                  aria-hidden="true"
                  style={{ opacity: questionGroupOpacity, scale: questionGroupScale }}
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                >
                  <svg viewBox="0 0 300 300" className="size-[72%] overflow-visible">
                    <defs>
                      <filter id="question-glow" x="-45%" y="-45%" width="190%" height="190%">
                        <feGaussianBlur stdDeviation="5.5" result="blur" />
                        <feMerge>
                          <feMergeNode in="blur" />
                          <feMergeNode in="SourceGraphic" />
                        </feMerge>
                      </filter>
                    </defs>

                    {/* 环绕「？」缓慢旋转的金箔细星环 */}
                    <motion.circle
                      cx="150"
                      cy="148"
                      r="102"
                      fill="none"
                      stroke="#F5C443"
                      strokeOpacity="0.34"
                      strokeWidth="1.4"
                      strokeDasharray="4 10"
                      style={{ rotate: questionHaloRotate, transformOrigin: '150px 148px' }}
                    />

                    {/* 弯钩外层暖金光晕 */}
                    <motion.path
                      d={ETHEREAL_QUESTION_ARC}
                      fill="none"
                      stroke="#E5A918"
                      strokeOpacity="0.42"
                      strokeWidth="18"
                      strokeLinecap="round"
                      filter="url(#question-glow)"
                      style={{ pathLength: questionDraw }}
                    />
                    {/* 弯钩主金线 */}
                    <motion.path
                      d={ETHEREAL_QUESTION_ARC}
                      fill="none"
                      stroke="#F5C443"
                      strokeWidth="9.5"
                      strokeLinecap="round"
                      filter="url(#question-glow)"
                      style={{ pathLength: questionDraw }}
                    />
                    {/* 弯钩白炽高光芯 */}
                    <motion.path
                      d={ETHEREAL_QUESTION_ARC}
                      fill="none"
                      stroke="#FFF9E6"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      style={{ pathLength: questionDraw }}
                    />

                    {/* 饱满清晰的「？」发光底部圆点（三层叠加：暖金光晕 + 金箔实心圆 + 白炽亮点） */}
                    <motion.g
                      style={{
                        opacity: questionDotOpacity,
                        scale: questionDotScale,
                        transformOrigin: '150px 214px',
                      }}
                    >
                      <circle
                        cx="150"
                        cy="214"
                        r="20"
                        fill="#E5A918"
                        fillOpacity="0.36"
                        filter="url(#question-glow)"
                      />
                      <circle
                        cx="150"
                        cy="214"
                        r="10"
                        fill="#F5C443"
                        filter="url(#question-glow)"
                      />
                      <circle cx="150" cy="214" r="5" fill="#FFF9E6" />
                    </motion.g>
                  </svg>
                </motion.div>

                {/* 爆闪瞬间：12 道金色光学星芒放射 */}
                <motion.div
                  aria-hidden="true"
                  style={{
                    opacity: starburstOpacity,
                    scale: starburstScale,
                    rotate: starburstRotate,
                  }}
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                >
                  {STARBURST_RAYS.map((deg) => (
                    <span
                      key={deg}
                      style={{ transform: `rotate(${deg}deg)` }}
                      className="absolute h-[86%] w-[2px] bg-gradient-to-b from-transparent via-[#FFF4CC]/85 to-transparent"
                    />
                  ))}
                </motion.div>

                {/* 「？」化作 18 颗双层金色散景星火向四周绽放 */}
                <motion.div
                  aria-hidden="true"
                  style={{ opacity: sparkOpacity }}
                  className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
                >
                  {BOKEH_SPARKS.map((sp) => (
                    <BokehSpark key={sp.id} spark={sp} expand={sparkExpand} />
                  ))}
                </motion.div>

                {/* 水晶镜片斜向镀膜流光扫过 */}
                <motion.span
                  aria-hidden="true"
                  style={{ x: crystalSheenX, opacity: crystalSheenOpacity }}
                  className="pointer-events-none absolute inset-y-0 -left-1/3 z-20 w-1/2 -skew-x-24 bg-gradient-to-r from-transparent via-white/35 to-transparent"
                />

                {/* 滚动自动曝光闪光 + 手动点击切换闪光 */}
                <motion.span
                  aria-hidden="true"
                  style={{ opacity: autoFlashOpacity }}
                  className="pointer-events-none absolute inset-0 z-30 bg-[radial-gradient(circle,#FFF9E6_0%,rgba(245,196,67,0.58)_50%,transparent_82%)]"
                />
                <AnimatePresence>
                  {shutterFlash && (
                    <motion.span
                      aria-hidden="true"
                      initial={{ opacity: 0.8 }}
                      animate={{ opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                      style={{
                        background: `radial-gradient(circle, #FFF9E6 0%, ${swipeFlashColor} 65%, transparent 100%)`,
                      }}
                      className="pointer-events-none absolute inset-0 z-40"
                    />
                  )}
                </AnimatePresence>

                {/* 镜片极细光学镀膜内环 */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-3.5 rounded-full border border-white/15 transition-colors duration-300 group-hover:border-[#F5C443]/55"
                />
              </button>

              {/* 显影完成后底部极简题签与三套切换点 */}
              <motion.div
                style={{ opacity: lensLabelOpacity }}
                className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex flex-col items-center gap-2"
              >
                <span className="rounded-full bg-[#121110]/76 px-3 py-1 font-mono text-xs text-[#F5C443] ring-1 ring-white/15 backdrop-blur-md">
                  {activeCase.title}
                </span>
                <div className="pointer-events-auto flex items-center gap-1.5">
                  {CURATED_FORMULA_CASES.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      aria-label={c.title}
                      aria-pressed={idx === caseIdx}
                      onClick={() => handleSwitchCase(idx)}
                      className={cn(
                        'h-1.5 cursor-pointer rounded-full transition-[width,background-color] duration-200 focus-visible:ring-2 focus-visible:ring-[#F5C443] focus-visible:outline-none',
                        idx === caseIdx
                          ? 'w-5 bg-[#F5C443]'
                          : 'w-1.5 bg-white/45 hover:bg-white/85'
                      )}
                    />
                  ))}
                </div>
              </motion.div>
            </div>
          </motion.div>
        </div>

        {/* 底部极简操控底轨：左侧三张实选底片槽，右侧唯一主入口 */}
        <div className="relative z-40 mx-auto flex w-full max-w-[1440px] items-center justify-between gap-4 px-5 pb-5 sm:px-10 sm:pb-7">
          <div className="flex items-center gap-2">
            {traySlots.map((slot, idx) => (
              <button
                key={slot.key}
                type="button"
                onClick={() => scrollToAct(idx)}
                aria-label={slot.label}
                className={cn(
                  'relative flex h-10 w-8 cursor-pointer items-center justify-center overflow-hidden rounded-[8px] border transition-[border-color,opacity,transform] duration-200 sm:h-11 sm:w-9',
                  slot.picked
                    ? cn('border-transparent bg-card shadow-md ring-2', slot.ringClass)
                    : isDarkStage
                      ? 'border-dashed border-white/20 bg-white/[0.03]'
                      : 'border-dashed border-foreground/20 bg-card/45'
                )}
              >
                <AnimatePresence mode="wait" initial={false}>
                  {slot.picked ? (
                    <motion.img
                      key={`${activeCase.id}-${slot.key}-on`}
                      src={slot.src}
                      alt={slot.label}
                      initial={{ scale: 0.65, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.65, opacity: 0 }}
                      transition={MOTION_SPRING_TACTILE}
                      className={cn(
                        'size-full',
                        slot.contain ? 'bg-[#f4f1ea] object-contain p-0.5' : 'object-cover object-top'
                      )}
                    />
                  ) : (
                    <motion.span
                      key={`${slot.key}-off`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 0.55 }}
                      exit={{ opacity: 0 }}
                      className={cn('size-1.5 rounded-full', slot.dotClass)}
                    />
                  )}
                </AnimatePresence>
              </button>
            ))}
          </div>

          <motion.div whileHover="hover" whileTap="tap" initial="rest" className="inline-flex">
            <Link
              to={activeAct.to}
              onClick={() => playMechanicalSwitch(1.06)}
              className={cn(
                'ed-viewfinder-clip group relative inline-flex h-10 items-center gap-1.5 rounded-full px-5 text-xs font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_24px_-10px_rgba(18,17,16,0.38)] transition-colors',
                isDarkStage
                  ? 'bg-[#E5A918] text-[#121110] hover:bg-[#f5c443]'
                  : 'bg-[#121110] text-[#fafafa] hover:bg-[#c42f16] dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#f5c443]'
              )}
            >
              <ViewfinderCorners tone={isDarkStage ? 'gold' : 'obsidian'} />
              <KineticRollText text={`进入${activeAct.cta}`} className="relative z-10" />
              <ArrowUpRightIcon className="relative z-10 size-3.5" />
            </Link>
          </motion.div>
        </div>

        <motion.span
          aria-hidden="true"
          style={{ scaleX: progressBarScaleX, transformOrigin: '0% 50%' }}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[2px] bg-gradient-to-r from-[#D9381E] via-[#E5A918] to-[#19857B]"
        />
      </div>
    </section>
  )
}
