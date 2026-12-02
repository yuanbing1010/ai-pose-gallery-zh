import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import {
  animate,
  AnimatePresence,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
  type MotionStyle,
  type PanInfo,
} from 'motion/react'
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EyeIcon,
  PersonStandingIcon,
  RotateCcwIcon,
  ShirtIcon,
  UserRoundIcon,
  ZoomInIcon,
} from 'lucide-react'
import {
  MOTION_EASE_OUT,
  MOTION_EASE_REVEAL,
  MOTION_SPRING_CRISP,
  MOTION_SPRING_MAGNETIC,
  MOTION_SPRING_POINTER,
  MOTION_SPRING_TACTILE,
  prefersReducedMotionNow,
} from '@/lib/motionTokens'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { StudioAspectRatio } from '@/lib/artists'

/* ============================================================================
 * 1. InteractiveRecipeFan
 * 盲盒级物理手感：三张参考卡（姿势 / 服装 / 人像）以 3D 扇形卡组呈现，
 * 悬停自动舒展、点选放大/切换、随机洗牌触发弹簧弹跳洗牌编排。
 * ============================================================================ */

export interface RecipeFanCardItem {
  key: 'pose' | 'costume' | 'portrait'
  label: string
  subtitle?: string
  imageUrl?: string
  isContain?: boolean
  isDepth?: boolean
  onClick?: () => void
}

export function InteractiveRecipeFan({
  cards,
  shuffleTick = 0,
  variant = 'darkroom',
  size = 'md',
  className,
}: {
  cards: RecipeFanCardItem[]
  shuffleTick?: number
  variant?: 'darkroom' | 'lookbook' | 'editorial' | 'kinpaku'
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const [hovered, setHovered] = useState(false)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [settledShuffleTick, setSettledShuffleTick] = useState(shuffleTick)
  const shouldStaggerShuffle = !prefersReduced && shuffleTick > 0 && shuffleTick !== settledShuffleTick

  const dims =
    size === 'sm'
      ? { w: 62, h: 86, spreadX: 52, restX: 40 }
      : size === 'xl'
        ? { w: 120, h: 168, spreadX: 128, restX: 108 }
        : size === 'lg'
          ? { w: 104, h: 144, spreadX: 108, restX: 92 }
          : { w: 84, h: 118, spreadX: 92, restX: 78 }

  const icons = {
    pose: PersonStandingIcon,
    costume: ShirtIcon,
    portrait: UserRoundIcon,
  }

  return (
    <div
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        if (settledShuffleTick !== shuffleTick) setSettledShuffleTick(shuffleTick)
        setHovered(true)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        setHovered(false)
        setActiveIndex(null)
      }}
      className={cn(
        'relative flex select-none items-center justify-center',
        size === 'sm'
          ? 'h-[98px] w-[178px]'
          : size === 'xl'
            ? 'h-[228px] w-full max-w-[380px] sm:h-[246px] sm:max-w-[440px]'
            : size === 'lg'
              ? 'h-[192px] w-[332px]'
              : 'h-[146px] w-[276px]',
        className
      )}
    >
      {cards.map((card, i) => {
        const offset = i - 1 // -1, 0, 1
        const isFocused = activeIndex === i
        const baseRotate = offset * (hovered ? 11 : 6.5)
        const baseX = offset * (hovered ? dims.spreadX : dims.restX)
        const baseY = Math.abs(offset) * (hovered ? 6 : 8) - (hovered ? 4 : 0)
        const Icon = icons[card.key]

        const frameClass =
          variant === 'darkroom'
            ? 'rounded-2xl border border-white/15 bg-zinc-950/90 shadow-[0_18px_40px_rgba(0,0,0,0.6)]'
            : variant === 'lookbook'
              ? 'rounded-[22px] border-[3px] border-white bg-white shadow-[0_14px_34px_rgba(0,0,0,0.12)] dark:border-zinc-800 dark:bg-zinc-900'
              : variant === 'editorial'
                ? 'rounded-2xl border border-border bg-card shadow-lg'
                : 'rounded-xl border border-border bg-card shadow-md'

        return (
          <motion.button
            key={`${card.key}-${shuffleTick}`}
            type="button"
            onClick={card.onClick}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'mouse') return
              setActiveIndex(i)
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'mouse') return
              setActiveIndex(null)
            }}
            aria-label={`${card.label}${card.subtitle ? `：${card.subtitle}` : '（未选）'}`}
            initial={
              prefersReduced || shuffleTick === 0
                ? false
                : {
                    x: 0,
                    y: 26,
                    rotate: offset * 22,
                    scale: 0.78,
                    opacity: 0.35,
                  }
            }
            animate={{
              x: baseX,
              y: isFocused ? baseY - 16 : baseY,
              rotate: isFocused ? 0 : baseRotate,
              scale: isFocused ? 1.09 : 1,
              opacity: 1,
              zIndex: isFocused ? 30 : i === 1 ? 15 : 10 + i,
            }}
            whileTap={{ scale: 0.96 }}
            onAnimationComplete={() => {
              if (i === cards.length - 1 && settledShuffleTick !== shuffleTick) {
                setSettledShuffleTick(shuffleTick)
              }
            }}
            transition={{
              ...MOTION_SPRING_TACTILE,
              delay: shouldStaggerShuffle ? i * 0.045 : 0,
            }}
            style={{ width: dims.w, height: dims.h }}
            className={cn(
              'group absolute cursor-pointer overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-ring',
              frameClass
            )}
          >
            {card.imageUrl ? (
              <>
                <img
                  src={card.imageUrl}
                  alt={card.label}
                  className={cn(
                    'h-full w-full transition-transform duration-300 group-hover:scale-105',
                    card.isDepth
                      ? 'bg-[#2B2B32] object-contain p-1'
                      : card.isContain
                        ? 'bg-muted/60 object-contain p-1'
                        : 'object-cover object-top'
                  )}
                />
                {/* 悬浮光泽扫过 */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-black/55 via-transparent to-white/15 opacity-75 transition-opacity group-hover:opacity-95"
                />
              </>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-muted/40 p-2 text-center">
                <Icon className="size-5 text-muted-foreground/70" />
                <span className="text-xs font-semibold text-muted-foreground">待选{card.label}</span>
              </div>
            )}

            {/* 底部极简角标 */}
            <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold backdrop-blur-md',
                  card.imageUrl
                    ? 'bg-black/65 text-white'
                    : 'bg-background/85 text-muted-foreground'
                )}
              >
                {card.imageUrl && <CheckCircle2Icon className="size-3 text-emerald-400" />}
                <span>{card.label}</span>
              </span>
              {card.imageUrl && size !== 'sm' && (
                <span className="flex size-5 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
                  <ZoomInIcon className="size-3" />
                </span>
              )}
            </div>
          </motion.button>
        )
      })}
    </div>
  )
}

/* ============================================================================
 * 2. VisualAspectMorphCard
 * 比例物理形变视窗：悬停或切换 3:4 / 9:16 / 1:1 / 4:3 / 16:9 时，
 * 内部画幅框以弹簧插值丝滑变形，配对准星与像素估算。
 * ============================================================================ */

const RATIO_BOX_SIZES: Record<StudioAspectRatio, { w: number; h: number; deg: number }> = {
  '3:4': { w: 40, h: 52, deg: -36 },
  '9:16': { w: 32, h: 56, deg: -18 },
  '1:1': { w: 46, h: 46, deg: 0 },
  '4:3': { w: 52, h: 40, deg: 18 },
  '16:9': { w: 56, h: 32, deg: 36 },
}

const DIAL_TICKS = Array.from({ length: 24 }, (_, i) => i * 15)

export function VisualAspectMorphCard({
  ratio,
  label,
  hint,
  dimensionsLabel,
  compact = false,
  className,
}: {
  ratio: StudioAspectRatio
  label: string
  hint: string
  dimensionsLabel: string
  compact?: boolean
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const box = RATIO_BOX_SIZES[ratio] ?? RATIO_BOX_SIZES['3:4']
  const baseMax = compact ? 36 : 48
  const scaleX = Math.min(1, (box.w * (compact ? 0.68 : 0.94)) / baseMax)
  const scaleY = Math.min(1, (box.h * (compact ? 0.68 : 0.94)) / baseMax)

  return (
    <div
      data-impeccable-ignore="nested-cards"
      className={cn(
        'flex items-center gap-3 rounded-xl bg-gradient-to-b from-[#1B1916] to-[#131210] px-3 py-2 text-[#F5F1E8] ring-1 ring-[#E5A918]/22 shadow-[inset_0_1px_0_rgba(255,245,220,0.08)]',
        className
      )}
    >
      {/* 拟物徕卡滚花旋钮取景刻度环 */}
      <div
        className={cn(
          'relative flex shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#0C0B0A] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]',
          compact ? 'size-13' : 'size-17'
        )}
      >
        <motion.svg
          viewBox="0 0 80 80"
          aria-hidden="true"
          animate={{ rotate: box.deg }}
          transition={prefersReduced ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 26 }}
          className="pointer-events-none absolute inset-0 size-full"
        >
          {DIAL_TICKS.map((deg, idx) => (
            <line
              key={deg}
              x1="40"
              y1={idx % 6 === 0 ? '3' : '5'}
              x2="40"
              y2="9"
              stroke={idx % 6 === 0 ? '#E5A918' : 'rgba(255,245,225,0.28)'}
              strokeWidth={idx % 6 === 0 ? '1.6' : '1'}
              transform={`rotate(${deg} 40 40)`}
            />
          ))}
        </motion.svg>

        {/* 纯 GPU 合成层 scaleX/scaleY 形变取景框，消除逐帧 width/height 布局重排 */}
        <motion.div
          animate={{ scaleX, scaleY }}
          transition={prefersReduced ? { duration: 0 } : { type: 'spring', stiffness: 440, damping: 30 }}
          style={{ width: baseMax, height: baseMax }}
          className="relative flex items-center justify-center rounded-[4px] border border-[#E5A918]/85 bg-[#E5A918]/12"
        >
          <span aria-hidden="true" className="absolute top-0.5 left-0.5 size-1 border-t border-l border-[#D9381E]" />
          <span aria-hidden="true" className="absolute right-0.5 bottom-0.5 size-1 border-r border-b border-[#D9381E]" />
        </motion.div>
        {!compact && (
          <span className="pointer-events-none absolute font-mono text-xs font-bold leading-none text-[#F5C443]">
            {label}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-sm font-extrabold text-[#F5C443]">{label}</span>
          <span className="rounded-full border border-white/12 bg-white/[0.08] px-2 py-0.5 text-xs font-semibold text-white">
            {hint}
          </span>
        </div>
        <div className="mt-0.5 truncate font-mono text-xs text-[#B5ADA0]">
          {dimensionsLabel}
        </div>
      </div>
    </div>
  )
}

/* ============================================================================
 * 3. DarkroomExposureReveal
 * 暗房显影成图展示器：支持胶片渐显（模糊→锐利 + 扫光）与 3D 指针微倾光晕，
 * 保留 data-monitor-result-img 契约确保与 SpriteTravelPortal 无缝联动。
 * ============================================================================ */

export function DarkroomExposureReveal({
  previewUrl,
  onZoom,
  hiddenForDelivery = false,
  skipIntro = false,
  onImageReady,
  variant = 'darkroom',
  className,
}: {
  previewUrl: string
  onZoom: () => void
  hiddenForDelivery?: boolean
  skipIntro?: boolean
  onImageReady?: () => void
  variant?: 'darkroom' | 'lookbook' | 'x-stream'
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const frameRef = useRef<HTMLButtonElement | null>(null)
  const glareRef = useRef<HTMLSpanElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    if (!onImageReady) return
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      const raf = requestAnimationFrame(() => onImageReady())
      return () => cancelAnimationFrame(raf)
    }
  }, [previewUrl, onImageReady])

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (prefersReduced || e.pointerType !== 'mouse') return
    const el = frameRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1))
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1))
    const maxRx = variant === 'x-stream' ? 2.4 : 4.2
    const maxRy = variant === 'x-stream' ? 2.8 : 5.0
    el.style.transform = `rotateX(${(-ny * maxRx).toFixed(2)}deg) rotateY(${(nx * maxRy).toFixed(2)}deg)`
    if (glareRef.current) {
      glareRef.current.style.transform = `translate3d(${(nx * 28).toFixed(1)}%, ${(ny * 28).toFixed(1)}%, 0)`
    }
  }

  const resetTilt = () => {
    const el = frameRef.current
    if (!el) return
    el.style.transform = 'rotateX(0deg) rotateY(0deg)'
    if (glareRef.current) {
      glareRef.current.style.transform = 'translate3d(0%, 0%, 0)'
    }
  }

  return (
    <div
      className={cn(
        'st-sprite-perspective relative flex h-full w-full items-center justify-center',
        hiddenForDelivery && 'pointer-events-none opacity-0',
        className
      )}
    >
      <motion.button
        ref={frameRef}
        key={previewUrl}
        type="button"
        aria-label="点击放大查看生成结果"
        initial={
          skipIntro
            ? false
            : prefersReduced
              ? { opacity: 0 }
              : variant === 'darkroom'
                ? { opacity: 0, scale: 1.035 }
                : variant === 'lookbook'
                  ? { opacity: 0, y: 14, scale: 0.96 }
                  : { opacity: 0, scale: 0.97 }
        }
        animate={
          prefersReduced
            ? { opacity: 1 }
            : { opacity: 1, scale: 1, y: 0 }
        }
        transition={
          prefersReduced
            ? { duration: 0.16, ease: MOTION_EASE_OUT }
            : variant === 'darkroom'
              ? { duration: 0.78, ease: MOTION_EASE_REVEAL }
              : { duration: 0.28, ease: MOTION_EASE_OUT }
        }
        onClick={onZoom}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse') return
          setHovered(true)
          handlePointerMove(e)
        }}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          setHovered(false)
          resetTilt()
        }}
        data-hover={hovered ? 'true' : 'false'}
        className="st-sprite-rig group relative flex h-full w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-ring"
      >
        <img
          ref={imgRef}
          data-monitor-result-img
          src={previewUrl}
          alt="生成结果"
          onLoad={onImageReady}
          className={cn(
            'max-h-full max-w-full object-contain transition-[filter] duration-220 group-hover:brightness-[1.03]',
            variant === 'darkroom'
              ? 'rounded-xl shadow-[0_24px_80px_rgba(0,0,0,0.65)]'
              : variant === 'lookbook'
                ? 'rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.12)]'
                : 'rounded-2xl border border-border'
          )}
        />
        <span
          ref={glareRef}
          aria-hidden="true"
          className="pointer-events-none absolute -inset-[35%] rounded-2xl opacity-0 transition-opacity duration-220 will-change-transform group-hover:opacity-100"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(255,255,255,0.16) 0%, transparent 45%)',
          }}
        />
        {!hiddenForDelivery && (
          <span
            aria-hidden="true"
            className="st-reveal-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent"
          />
        )}
      </motion.button>
    </div>
  )
}

/* ============================================================================
 * 4. SpotlightSurface
 * 极克制的指针光学追光容器（无彩色霓虹外发光，仅细微黑白环境光）
 * ============================================================================ */

export function SpotlightSurface({
  children,
  className,
  style,
}: {
  children: ReactNode
  className?: string
  style?: CSSProperties
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const spotRef = useRef<HTMLSpanElement | null>(null)
  const [active, setActive] = useState(false)

  const handleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
    const el = ref.current
    const spot = spotRef.current
    if (!el || !spot) return
    const rect = el.getBoundingClientRect()
    const x = Math.round(e.clientX - rect.left)
    const y = Math.round(e.clientY - rect.top)
    spot.style.transform = `translate3d(${x - 360}px, ${y - 360}px, 0)`
  }

  return (
    <div
      ref={ref}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse' && !prefersReducedMotionNow()) setActive(true)
      }}
      onPointerMove={handleMove}
      onPointerLeave={() => setActive(false)}
      style={style}
      className={cn('relative overflow-hidden', className)}
    >
      <span
        ref={spotRef}
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute top-0 left-0 z-0 size-[720px] transition-opacity duration-220 will-change-transform',
          active ? 'opacity-100' : 'opacity-0'
        )}
        style={{
          background:
            'radial-gradient(360px circle at 50% 50%, rgba(127,127,127,0.08), transparent 65%)',
        }}
      />
      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  )
}

/* ============================================================================
 * 5. SpringBurstRing
 * 点赞 / 收藏瞬间绽放的轻盈涟漪环（搭配 AnimatePresence 使用）
 * ============================================================================ */

export function SpringBurstRing({
  active,
  colorClass = 'border-rose-500/70',
}: {
  active: boolean
  colorClass?: string
}) {
  const prefersReduced = useReducedMotion()
  if (prefersReduced) return null
  return (
    <AnimatePresence>
      {active && (
        <motion.span
          key="burst"
          aria-hidden="true"
          initial={{ scale: 0.6, opacity: 0.9 }}
          animate={{ scale: 1.85, opacity: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.36, ease: MOTION_EASE_OUT }}
          className={cn('pointer-events-none absolute inset-0 rounded-full border-2', colorClass)}
        />
      )}
    </AnimatePresence>
  )
}

/* ============================================================================
 * 6. DarkroomDotMatrixField
 * 暖金箔暗房点阵呼吸场（借鉴 vibedesign.tips Tip 024 点阵生图显影）：
 * 在 AI 生图排队或绘制期间，以极轻量 Canvas 2D 绘制程序化暖金箔/和纸微粒波场，
 * 中央自动径向留白托衬 3D 小画家舞台，遵循 prefers-reduced-motion 静态降级。
 * ============================================================================ */

export function DarkroomDotMatrixField({
  active,
  mode = 'warp',
  className,
}: {
  active: boolean
  mode?: 'warp' | 'ripple'
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!active) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let width = 0
    let height = 0
    let rafId = 0

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const start = performance.now()

    const drawFrame = (now: number) => {
      if (!width || !height) return
      ctx.clearRect(0, 0, width, height)

      const t = (now - start) * 0.001
      const pitch = width < 420 ? 22 : 18
      const cols = Math.ceil(width / pitch)
      const rows = Math.ceil(height / pitch)
      const offsetX = (width - (cols - 1) * pitch) * 0.5
      const offsetY = (height - (rows - 1) * pitch) * 0.5
      const cx = width * 0.5
      const cy = height * 0.46
      const maxDist = Math.hypot(cx, cy) || 1

      for (let r = 0; r < rows; r++) {
        const y = offsetY + r * pitch
        for (let c = 0; c < cols; c++) {
          const x = offsetX + c * pitch
          const dx = x - cx
          const dy = y - cy
          const normDist = Math.hypot(dx, dy) / maxDist

          // 中央给 3D 小画家舞台留出清晰视觉空间，中环区点阵呼吸最丰盈，边缘柔和收束
          const centerClear = Math.min(1, Math.max(0.16, (normDist - 0.14) / 0.34))
          const edgeFade = Math.max(0.12, 1 - Math.max(0, normDist - 0.62) / 0.48)
          const spatialMask = centerClear * edgeFade

          let wave: number
          if (mode === 'ripple') {
            wave = 0.5 + 0.5 * Math.sin(normDist * 14 - t * 2.6)
          } else {
            const nx = (x / width) * 4.2
            const ny = (y / height) * 4.2
            const warpX = Math.sin(ny * 1.35 + t * 0.85) * 0.85
            const warpY = Math.cos(nx * 1.25 - t * 0.72) * 0.85
            wave =
              0.5 +
              0.5 *
                Math.sin(
                  (nx + warpX) * 1.6 +
                    (ny + warpY) * 1.4 -
                    t * 1.35
                )
          }

          const intensity = wave * spatialMask
          if (intensity < 0.06) continue

          const radius = 0.9 + intensity * 1.85
          const isVermilionAccent = wave > 0.88 && (r + c) % 5 === 0
          const alpha = (0.09 + intensity * 0.36).toFixed(3)

          ctx.fillStyle = isVermilionAccent
            ? `rgba(217, 56, 30, ${alpha})`
            : `rgba(229, 169, 24, ${alpha})`
          ctx.beginPath()
          ctx.arc(x, y, radius, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    if (prefersReduced) {
      canvas.dataset.animationActive = 'false'
      drawFrame(start + 1200)
      return () => ro.disconnect()
    }

    let inView = true
    let disposed = false

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      canvas.dataset.animationActive = 'false'
    }

    const loop = (now: number) => {
      rafId = 0
      if (disposed || !inView || document.visibilityState === 'hidden') {
        canvas.dataset.animationActive = 'false'
        return
      }
      drawFrame(now)
      rafId = requestAnimationFrame(loop)
    }

    const syncLoop = () => {
      if (disposed) return
      const shouldRun = inView && document.visibilityState !== 'hidden'
      if (!shouldRun) {
        stopLoop()
        return
      }
      canvas.dataset.animationActive = 'true'
      if (!rafId) {
        rafId = requestAnimationFrame(loop)
      }
    }

    let io: IntersectionObserver | null = null
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0]
          if (!entry) return
          inView = entry.isIntersecting
          syncLoop()
        },
        { threshold: 0.01 }
      )
      io.observe(canvas)
    }

    syncLoop()
    document.addEventListener('visibilitychange', syncLoop)

    return () => {
      disposed = true
      stopLoop()
      io?.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', syncLoop)
    }
  }, [active, mode, prefersReduced])

  if (!active) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 z-0 size-full transition-opacity duration-500',
        className
      )}
    />
  )
}

/* ============================================================================
 * 7. ArchivalPrintStack
 * 暗房宝丽来叠片检视器（借鉴 uselayouts Memory Card Stack）：
 * 以和纸装裱层叠相片方式快速翻阅云端作品，支持左右拖拽抛切、按钮步进与
 * tactileFoley 棘轮音效；严守前端不暴露画师名与内部提示词的约束。
 * ============================================================================ */

export interface ArchivalPrintItem {
  id: string
  imageUrl: string
  profileName: string
  recipeSummary: string
  createdLabel: string
  aspectLabel?: string
  sceneNote?: string
}

const ARCHIVAL_STACK_POSES = [
  { y: 0, scale: 1, rotate: 0, opacity: 1, zIndex: 30 },
  { y: 12, scale: 0.95, rotate: -2.4, opacity: 0.9, zIndex: 20 },
  { y: 22, scale: 0.9, rotate: 2.8, opacity: 0.72, zIndex: 10 },
] as const

export function ArchivalPrintStack({
  items,
  onInspect,
  onCompare,
  onApplyRecipe,
  className,
}: {
  items: ArchivalPrintItem[]
  onInspect: (item: ArchivalPrintItem) => void
  onCompare?: (item: ArchivalPrintItem) => void
  onApplyRecipe?: (item: ArchivalPrintItem) => void
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const [activeIndex, setActiveIndex] = useState(0)
  const [exitDir, setExitDir] = useState<1 | -1>(1)
  const draggedRef = useRef(false)

  const total = items.length
  if (total === 0) return null

  const safeIndex = ((activeIndex % total) + total) % total
  const activeItem = items[safeIndex]

  const step = (delta: 1 | -1) => {
    if (total <= 1) return
    setExitDir(delta)
    setActiveIndex((prev) => (prev + delta + total) % total)
    playBrassDialTick()
  }

  const visibleCards = [0, 1, 2]
    .filter((offset) => offset < total)
    .map((offset) => ({
      offset,
      item: items[(safeIndex + offset) % total],
    }))
    .reverse()

  return (
    <div
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          step(1)
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault()
          step(-1)
        }
      }}
      aria-label="暗房叠片作品检视器，支持左右方向键或拖拽切换"
      className={cn(
        'flex flex-col items-center rounded-2xl border border-[#e2ddd2] bg-[#f7f6f2] px-4 py-5 text-[#0a0a0a] outline-none focus-visible:ring-2 focus-visible:ring-[#d9381e]/40 dark:border-[#e5a918]/20 dark:bg-[#121110] dark:text-[#fafafa]',
        className
      )}
    >
      {/* 顶栏：左侧快捷操作 + 右侧编号与时间 */}
      <div className="mb-4 flex w-full max-w-[440px] flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              playMechanicalSwitch()
              onInspect(activeItem)
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full bg-[#c42f16] px-3 text-xs font-semibold text-white transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#a82610] active:scale-95"
          >
            <EyeIcon className="size-3.5" />
            <span>检视详情</span>
          </button>
          {onCompare && (
            <button
              type="button"
              onClick={() => {
                playMechanicalSwitch(1.06)
                onCompare(activeItem)
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-[#d6d1c6] bg-[#efece5] px-2.5 text-xs font-medium text-[#0a0a0a] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#eae7df] active:scale-95 dark:border-[#e5a918]/25 dark:bg-[#1d1c19] dark:text-[#fafafa] dark:hover:bg-[#262420]"
            >
              <ZoomInIcon className="size-3.5" />
              <span>对比</span>
            </button>
          )}
          {onApplyRecipe && (
            <button
              type="button"
              onClick={() => {
                playMechanicalSwitch(0.94)
                onApplyRecipe(activeItem)
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-[#d6d1c6] bg-[#efece5] px-2.5 text-xs font-medium text-[#0a0a0a] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#eae7df] active:scale-95 dark:border-[#e5a918]/25 dark:bg-[#1d1c19] dark:text-[#fafafa] dark:hover:bg-[#262420]"
            >
              <RotateCcwIcon className="size-3.5" />
              <span>套用配方</span>
            </button>
          )}
        </div>
        <span className="font-mono text-xs tabular-nums text-[#52525b] dark:text-[#a6a199]">
          {String(safeIndex + 1).padStart(2, '0')} / {String(total).padStart(2, '0')} ·{' '}
          {activeItem.createdLabel}
        </span>
      </div>

      {/* 叠片舞台 */}
      <div className="relative mx-auto h-[356px] w-full max-w-[310px] select-none sm:h-[388px] sm:max-w-[336px]">
        <AnimatePresence initial={false} mode="popLayout" custom={exitDir}>
          {visibleCards.map(({ offset, item }) => {
            const pose = ARCHIVAL_STACK_POSES[offset]
            const isFront = offset === 0
            return (
              <motion.article
                key={item.id}
                custom={exitDir}
                style={{ zIndex: pose.zIndex }}
                initial={prefersReduced ? { opacity: 0 } : { y: 26, scale: 0.88, opacity: 0 }}
                animate={
                  prefersReduced
                    ? { opacity: pose.opacity }
                    : {
                        y: pose.y,
                        scale: pose.scale,
                        rotate: pose.rotate,
                        opacity: pose.opacity,
                      }
                }
                variants={{
                  exit: (dir: 1 | -1) =>
                    prefersReduced
                      ? { opacity: 0 }
                      : { x: dir > 0 ? -170 : 170, rotate: dir > 0 ? -11 : 11, opacity: 0 },
                }}
                exit="exit"
                transition={prefersReduced ? { duration: 0.16 } : MOTION_SPRING_TACTILE}
                drag={isFront && total > 1 && !prefersReduced ? 'x' : false}
                dragConstraints={{ left: 0, right: 0 }}
                dragElastic={0.55}
                onDragStart={() => {
                  draggedRef.current = true
                }}
                onDragEnd={(_, info) => {
                  if (info.offset.x < -72 || info.velocity.x < -360) step(1)
                  else if (info.offset.x > 72 || info.velocity.x > 360) step(-1)
                  window.setTimeout(() => {
                    draggedRef.current = false
                  }, 60)
                }}
                onClick={() => {
                  if (!isFront || draggedRef.current) return
                  if (total > 1) step(1)
                  else onInspect(item)
                }}
                className={cn(
                  'ed-mat absolute inset-0 flex flex-col overflow-hidden rounded-2xl border border-[#d6d1c6] bg-[#efece5] p-2.5 shadow-[0_16px_38px_rgba(15,13,10,0.16)] dark:border-[#e5a918]/25 dark:bg-[#161513] dark:shadow-[0_20px_46px_rgba(0,0,0,0.55)]',
                  isFront && total > 1 && 'cursor-grab active:cursor-grabbing'
                )}
              >
                <div className="relative flex-1 overflow-hidden rounded-xl bg-[#121110]">
                  <img
                    src={item.imageUrl}
                    alt={item.recipeSummary || item.profileName}
                    draggable={false}
                    className="size-full object-cover object-top"
                  />
                  {item.aspectLabel && (
                    <span className="pointer-events-none absolute top-2 left-2 rounded-full border border-white/15 bg-black/60 px-2 py-0.5 font-mono text-xs text-[#f5f1e8] backdrop-blur-sm">
                      {item.aspectLabel}
                    </span>
                  )}
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2 px-0.5">
                  <span className="truncate text-xs font-semibold text-[#0a0a0a] dark:text-[#fafafa]">
                    {item.recipeSummary || '自定义配方作品'}
                  </span>
                  <span className="shrink-0 rounded-full bg-[#e5a918]/18 px-2 py-0.5 font-mono text-xs font-medium text-[#855b00] dark:text-[#f5c443]">
                    {item.profileName || '默认画笔'}
                  </span>
                </div>
                {item.sceneNote && (
                  <p className="mt-1 truncate px-0.5 text-xs text-[#52525b] dark:text-[#a6a199]">
                    {item.sceneNote}
                  </p>
                )}
              </motion.article>
            )
          })}
        </AnimatePresence>
      </div>

      {/* 底部棘轮翻页控制器 */}
      <div className="mt-7 flex items-center justify-center gap-3">
        <button
          type="button"
          aria-label="上一张作品"
          disabled={total <= 1}
          onClick={() => step(-1)}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-[#d6d1c6] bg-[#efece5] text-[#0a0a0a] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#eae7df] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#e5a918]/25 dark:bg-[#1d1c19] dark:text-[#fafafa]"
        >
          <ChevronLeftIcon className="size-4" />
        </button>

        <div className="flex items-center gap-2" aria-hidden="true">
          {items.slice(0, Math.min(total, 7)).map((it, idx) => {
            const isActiveDot = idx === safeIndex % Math.min(total, 7)
            return (
              <span
                key={it.id}
                className={cn(
                  'h-1.5 w-1.5 origin-center rounded-full transition-[transform,background-color] duration-200 ease-[var(--ease-out)]',
                  isActiveDot ? 'scale-x-[2.4] bg-[#d9381e]' : 'scale-x-100 bg-[#d6d1c6] dark:bg-[#3a3630]'
                )}
              />
            )
          })}
        </div>

        <button
          type="button"
          aria-label="下一张作品"
          disabled={total <= 1}
          onClick={() => step(1)}
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-[#d6d1c6] bg-[#efece5] text-[#0a0a0a] transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#eae7df] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#e5a918]/25 dark:bg-[#1d1c19] dark:text-[#fafafa]"
        >
          <ChevronRightIcon className="size-4" />
        </button>
      </div>
      <p className="mt-2 text-xs text-[#52525b] dark:text-[#a6a199]">
        左右拖拽或点击顶层相片翻阅，点击「检视详情」查看完整参数
      </p>
    </div>
  )
}

/* ============================================================================
 * 8. SpecimenCubeViewer
 * 纯 CSS preserve-3d 四面标本旋转盒（借鉴 Fancy Components Box Carousel）：
 * 零 WebGL 开销，支持水平拖拽自由旋转与 90° 弹簧棘轮吸附，配 4 面快捷刻度槽。
 * ============================================================================ */

export interface SpecimenCubeFace {
  key: string
  label: string
  content: ReactNode
}

export function SpecimenCubeViewer({
  faces,
  className,
}: {
  faces: readonly [SpecimenCubeFace, SpecimenCubeFace, SpecimenCubeFace, SpecimenCubeFace]
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [cubeSize, setCubeSize] = useState(320)
  const [stepIndex, setStepIndex] = useState(0)
  const rotateY = useMotionValue(0)
  const dragStartXRef = useRef<number | null>(null)
  const dragStartTimeRef = useRef(0)
  const draggingRef = useRef(false)

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const sync = () => {
      const next = Math.max(220, Math.min(380, Math.floor(el.clientWidth)))
      if (next > 0) setCubeSize(next)
    }
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (prefersReduced) {
      rotateY.set(-stepIndex * 90)
      return
    }
    const ctrl = animate(rotateY, -stepIndex * 90, MOTION_SPRING_CRISP)
    return () => ctrl.stop()
  }, [stepIndex, prefersReduced, rotateY])

  const activeFaceIdx = ((stepIndex % 4) + 4) % 4
  const depth = cubeSize / 2

  const rotateToStep = (nextStep: number) => {
    if (nextStep !== stepIndex) {
      setStepIndex(nextStep)
      playBrassDialTick()
    }
  }

  const jumpToFace = (faceIdx: number) => {
    const currentMod = activeFaceIdx
    if (faceIdx === currentMod) return
    let diff = faceIdx - currentMod
    if (diff > 2) diff -= 4
    if (diff < -2) diff += 4
    rotateToStep(stepIndex + diff)
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (prefersReduced || e.button !== 0) return
    // 允许面板内按钮正常点击
    if ((e.target as HTMLElement).closest('button, a')) return
    dragStartXRef.current = e.clientX
    dragStartTimeRef.current = performance.now()
    draggingRef.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null) return
    const dx = e.clientX - dragStartXRef.current
    if (Math.abs(dx) > 4) draggingRef.current = true
    rotateY.set(-stepIndex * 90 + (dx / cubeSize) * 110)
  }

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartXRef.current === null) return
    const dx = e.clientX - dragStartXRef.current
    const elapsedMs = Math.max(1, performance.now() - dragStartTimeRef.current)
    const velocity = Math.abs(dx) / elapsedMs
    dragStartXRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    let stepped = false
    if (draggingRef.current) {
      if (dx < -48 || (dx < -16 && velocity > 0.11)) {
        rotateToStep(stepIndex + 1)
        stepped = true
      } else if (dx > 48 || (dx > 16 && velocity > 0.11)) {
        rotateToStep(stepIndex - 1)
        stepped = true
      }
    }
    draggingRef.current = false
    if (!stepped) {
      animate(rotateY, -stepIndex * 90, MOTION_SPRING_CRISP)
    }
  }

  return (
    <div className={cn('flex w-full flex-col items-center gap-4', className)}>
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{
          perspective: prefersReduced ? undefined : `${Math.round(cubeSize * 3.1)}px`,
          height: `${Math.round(cubeSize * 1.12)}px`,
        }}
        className={cn(
          'relative flex w-full max-w-[360px] select-none items-center justify-center',
          !prefersReduced && 'cursor-grab touch-pan-y active:cursor-grabbing'
        )}
      >
        {prefersReduced ? (
          <div className="size-full overflow-hidden rounded-2xl border border-[#d6d1c6] bg-[#efece5] dark:border-[#e5a918]/25 dark:bg-[#161513]">
            {faces[activeFaceIdx].content}
          </div>
        ) : (
          <motion.div
            style={{
              rotateY,
              width: cubeSize,
              height: Math.round(cubeSize * 1.12),
              transformStyle: 'preserve-3d',
            }}
            className="relative"
          >
            {faces.map((face, idx) => (
              <div
                key={face.key}
                aria-hidden={idx !== activeFaceIdx}
                style={{
                  transform: `rotateY(${idx * 90}deg) translateZ(${depth}px)`,
                  backfaceVisibility: 'hidden',
                }}
                className="absolute inset-0 overflow-hidden rounded-2xl border border-[#d6d1c6] bg-[#efece5] shadow-[0_18px_40px_rgba(15,13,10,0.2)] dark:border-[#e5a918]/25 dark:bg-[#161513]"
              >
                {face.content}
              </div>
            ))}
          </motion.div>
        )}
      </div>

      {/* 四面棘轮切换槽 */}
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <button
          type="button"
          aria-label="向左旋转 90 度"
          onClick={() => rotateToStep(stepIndex - 1)}
          className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95"
        >
          <ChevronLeftIcon className="size-3.5" />
        </button>

        <div
          role="tablist"
          aria-label="标本盒四面视图"
          className="flex items-center gap-1 rounded-full border border-border bg-background/90 p-0.5 backdrop-blur-md"
        >
          {faces.map((face, idx) => {
            const active = idx === activeFaceIdx
            return (
              <button
                key={face.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => jumpToFace(idx)}
                className={cn(
                  'relative h-6.5 cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                  active
                    ? 'bg-[#151412] font-semibold text-white dark:bg-[#f5f2eb] dark:text-[#121110]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {face.label}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          aria-label="向右旋转 90 度"
          onClick={() => rotateToStep(stepIndex + 1)}
          className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95"
        >
          <ChevronRightIcon className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

/* ============================================================================
 * 9. SpringTiltCard（改编自 Motion Primitives Tilt）
 * 零 React 重渲染的实时指针弹簧 3D 倾斜外壳 + 暖金箔 1.5px 边棱镜面高光。
 * 直接替换依赖 CSS transition-transform 造成的卡片粘滞倾斜。
 * ============================================================================ */

export interface SpringTiltCardProps {
  children: ReactNode
  maxTilt?: number
  disabled?: boolean
  showFoilRim?: boolean
  className?: string
  innerClassName?: string
  style?: CSSProperties
}

export function SpringTiltCard({
  children,
  maxTilt = 6.5,
  disabled = false,
  showFoilRim = true,
  className,
  innerClassName,
  style,
}: SpringTiltCardProps) {
  const prefersReduced = useReducedMotion()
  const active = !disabled && !prefersReduced
  const containerRef = useRef<HTMLDivElement | null>(null)

  const normX = useMotionValue(0)
  const normY = useMotionValue(0)
  const rimX = useMotionValue(50)
  const rimY = useMotionValue(50)
  const rimOpacity = useMotionValue(0)

  const smoothX = useSpring(normX, MOTION_SPRING_POINTER)
  const smoothY = useSpring(normY, MOTION_SPRING_POINTER)
  const smoothRimOpacity = useSpring(rimOpacity, { stiffness: 260, damping: 28 })

  const rotateX = useTransform(smoothY, [-0.5, 0.5], [maxTilt, -maxTilt])
  const rotateY = useTransform(smoothX, [-0.5, 0.5], [-maxTilt, maxTilt])

  const foilRimBg = useMotionTemplate`radial-gradient(165px circle at ${rimX}% ${rimY}%, rgba(229, 169, 24, 0.72), rgba(217, 56, 30, 0.24) 48%, transparent 76%)`

  useEffect(() => {
    if (!active) {
      normX.set(0)
      normY.set(0)
      rimOpacity.set(0)
    }
  }, [active, normX, normY, rimOpacity])

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!active || e.pointerType !== 'mouse') return
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    normX.set(px - 0.5)
    normY.set(py - 0.5)
    rimX.set(px * 100)
    rimY.set(py * 100)
    rimOpacity.set(1)
  }

  const handlePointerLeave = () => {
    normX.set(0)
    normY.set(0)
    rimOpacity.set(0)
  }

  const tiltStyle: MotionStyle = active
    ? { rotateX, rotateY, transformStyle: 'preserve-3d' }
    : { transformStyle: 'preserve-3d' }

  return (
    <div
      ref={containerRef}
      style={{ ...style, perspective: '960px' }}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn('relative', className)}
    >
      <motion.div
        style={tiltStyle}
        className={cn(
          'relative rounded-[14px] will-change-transform',
          'transition-shadow duration-200 ease-[var(--ease-out)]',
          'group-hover:shadow-[0_16px_34px_-12px_rgba(18,17,16,0.22)] dark:group-hover:shadow-[0_20px_40px_-10px_rgba(0,0,0,0.68)]',
          innerClassName
        )}
      >
        {children}

        {showFoilRim && active && (
          <motion.span
            aria-hidden="true"
            style={{
              opacity: smoothRimOpacity,
              background: foilRimBg,
              padding: '1.5px',
              WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
              WebkitMaskComposite: 'xor',
              maskComposite: 'exclude',
              transform: 'translateZ(1px)',
            }}
            className="pointer-events-none absolute inset-0 z-20 rounded-[inherit]"
          />
        )}
      </motion.div>
    </div>
  )
}

/* ============================================================================
 * 10. MagneticControl（改编自 Motion Primitives Magnetic）
 * 指针磁吸封装：鼠标靠近顶栏主操作钮、筛选键或配方坞胶囊时产生 ±4px 物理吸附。
 * ============================================================================ */

export interface MagneticControlProps {
  children: ReactNode
  strength?: number
  maxOffset?: number
  foley?: 'none' | 'switch' | 'tick'
  className?: string
}

export function MagneticControl({
  children,
  strength = 0.22,
  maxOffset = 4,
  foley = 'none',
  className,
}: MagneticControlProps) {
  const prefersReduced = useReducedMotion()
  const ref = useRef<HTMLDivElement | null>(null)
  const rawX = useMotionValue(0)
  const rawY = useMotionValue(0)
  const x = useSpring(rawX, MOTION_SPRING_MAGNETIC)
  const y = useSpring(rawY, MOTION_SPRING_MAGNETIC)

  const clamp = (v: number) => Math.max(-maxOffset, Math.min(maxOffset, v))

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (prefersReduced || e.pointerType !== 'mouse') return
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const dx = (e.clientX - (rect.left + rect.width / 2)) * strength
    const dy = (e.clientY - (rect.top + rect.height / 2)) * strength
    rawX.set(clamp(dx))
    rawY.set(clamp(dy))
  }

  const handlePointerLeave = () => {
    rawX.set(0)
    rawY.set(0)
  }

  const handlePointerDown = () => {
    if (foley === 'switch') playMechanicalSwitch()
    else if (foley === 'tick') playBrassDialTick()
  }

  return (
    <motion.div
      ref={ref}
      style={prefersReduced ? undefined : { x, y }}
      whileTap={prefersReduced ? undefined : { scale: 0.96 }}
      transition={MOTION_SPRING_TACTILE}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onPointerDown={handlePointerDown}
      className={cn('inline-flex shrink-0', className)}
    >
      {children}
    </motion.div>
  )
}

/* ============================================================================
 * 11. StageRouteTransition（改编自 Motion Primitives TransitionPanel）
 * 为常规画册路由提供轻盈纸面落定入场过渡，消除多页硬切管理感（规避 TanStack Outlet 退场双渲染）。
 * ============================================================================ */

export function StageRouteTransition({
  routeKey,
  disabled = false,
  children,
  className,
}: {
  routeKey: string
  disabled?: boolean
  children: ReactNode
  className?: string
}) {
  const prefersReduced = useReducedMotion()

  if (disabled) {
    return <div className={cn('flex min-h-0 flex-1 flex-col', className)}>{children}</div>
  }

  return (
    <motion.div
      key={routeKey}
      initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.994 }}
      animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: prefersReduced ? 0.12 : 0.24, ease: MOTION_EASE_OUT }}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      {children}
    </motion.div>
  )
}

/* ============================================================================
 * 12. FlingableRecipeSlot（改编自 Fancy Components DragElements）
 * 配方坞卡槽向上轻甩移除手势：保持点击检视与键盘无障碍，上拉超阈值即顺滑剥离。
 * ============================================================================ */

export function FlingableRecipeSlot({
  onFlingRemove,
  children,
  className,
}: {
  onFlingRemove: () => void
  children: ReactNode
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const dragY = useMotionValue(0)
  const dragScale = useTransform(dragY, [-72, 0], [0.92, 1])
  const dragRotate = useTransform(dragY, [-72, 0], [-4, 0])
  const hintOpacity = useTransform(dragY, [-48, -14, 0], [1, 0.45, 0])
  const draggedRef = useRef(false)

  if (prefersReduced) {
    return <div className={cn('relative', className)}>{children}</div>
  }

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y < -44 || info.velocity.y < -300) {
      onFlingRemove()
    }
    window.setTimeout(() => {
      draggedRef.current = false
    }, 60)
  }

  return (
    <motion.div
      drag="y"
      dragDirectionLock
      dragSnapToOrigin
      dragConstraints={{ top: -84, bottom: 4 }}
      dragElastic={{ top: 0.42, bottom: 0.08 }}
      dragTransition={{ bounceStiffness: 420, bounceDamping: 28 }}
      style={{ y: dragY, scale: dragScale, rotate: dragRotate }}
      onDragStart={() => {
        draggedRef.current = true
      }}
      onDragEnd={handleDragEnd}
      onClickCapture={(e) => {
        if (draggedRef.current) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      className={cn('relative touch-pan-x', className)}
    >
      <motion.span
        aria-hidden="true"
        style={{ opacity: hintOpacity }}
        className="pointer-events-none absolute -top-6 left-1/2 z-30 -translate-x-1/2 rounded-full bg-[#C42F16] px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-white shadow-sm"
      >
        松手移除
      </motion.span>
      {children}
    </motion.div>
  )
}

/* ============================================================================
 * 13. GooeySvgFilter（改编自 Fancy Components GooeySvgFilter）
 * SVG 暖纸四向圆角融合滤镜，配合 supportsGooeySvgFilter() 在 Safari 与减动模式下锐利降级。
 * ============================================================================ */

export function GooeySvgFilter({ id, strength = 6 }: { id: string; strength?: number }) {
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute size-0 overflow-hidden">
      <defs>
        <filter id={id}>
          <feGaussianBlur in="SourceGraphic" stdDeviation={strength} result="blur" />
          <feColorMatrix
            in="blur"
            type="matrix"
            values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 19 -9"
            result="goo"
          />
          <feComposite in="SourceGraphic" in2="goo" operator="atop" />
        </filter>
      </defs>
    </svg>
  )
}
