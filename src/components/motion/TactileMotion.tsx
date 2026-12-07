import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'motion/react'
import {
  CheckCircle2Icon,
  PersonStandingIcon,
  ShirtIcon,
  UserRoundIcon,
  ZoomInIcon,
} from 'lucide-react'
import {
  MOTION_EASE_OUT,
  MOTION_EASE_REVEAL,
  MOTION_SPRING_TACTILE,
} from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

/* ============================================================================
 * 1. InteractiveRecipeFan
 * 盲盒级物理手感：三张参考卡（姿势 / 服装 / 人像）以 3D 扇形卡组呈现，
 * 悬停自动舒展、点选放大/切换、随机洗牌触发弹簧弹跳洗牌编排。
 * ============================================================================ */

export interface RecipeFanCardItem {
  key: 'pose' | 'costume' | 'portrait' | (string & {})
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
      ? { w: 64, h: 88, spreadX: 66, restX: 60 }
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
          ? 'h-[100px] w-[204px]'
          : size === 'xl'
            ? 'h-[228px] w-full max-w-[380px] sm:h-[246px] sm:max-w-[440px]'
            : size === 'lg'
              ? 'h-[192px] w-[332px]'
              : 'h-[146px] w-[276px]',
        className
      )}
    >
      {cards.map((card, i) => {
        const offset = i - (cards.length - 1) / 2
        const isFocused = activeIndex === i
        const baseRotate = offset * (hovered ? 11 : 6.5)
        const baseX = offset * (hovered ? dims.spreadX : dims.restX)
        const baseY = Math.abs(offset) * (hovered ? 6 : 8) - (hovered ? 4 : 0)
        const Icon = icons[card.key as keyof typeof icons] ?? UserRoundIcon

        const frameClass =
          variant === 'darkroom'
            ? 'rounded-2xl border border-white/15 bg-[#121110]/90 shadow-[0_18px_40px_rgba(0,0,0,0.6)]'
            : variant === 'lookbook'
              ? 'rounded-[22px] border-[3px] border-white bg-white shadow-[0_14px_34px_rgba(0,0,0,0.12)] dark:border-[#2C2A26] dark:bg-[#1A1916]'
              : variant === 'editorial'
                ? 'rounded-2xl border border-border bg-card shadow-lg'
                : 'rounded-xl border border-border bg-card shadow-md'

        return (
          <motion.button
            key={card.key}
            type="button"
            onClick={card.onClick}
            onPointerEnter={(e) => {
              if (e.pointerType !== 'mouse' || prefersReduced) return
              setActiveIndex(i)
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'mouse' || prefersReduced) return
              setActiveIndex(null)
            }}
            aria-label={`${card.label}${card.subtitle ? `：${card.subtitle}` : '（未选）'}`}
            initial={false}
            animate={
              prefersReduced
                ? {
                    x: baseX,
                    y: baseY,
                    rotate: baseRotate,
                    scale: 1,
                    opacity: 1,
                    zIndex: i === 1 ? 15 : 10 + i,
                  }
                : {
                    x: baseX,
                    y: isFocused ? baseY - 16 : baseY,
                    rotate: isFocused ? 0 : baseRotate,
                    scale: isFocused ? 1.09 : 1,
                    opacity: 1,
                    zIndex: isFocused ? 30 : i === 1 ? 15 : 10 + i,
                  }
            }
            whileTap={prefersReduced ? undefined : { scale: 0.96 }}
            onAnimationComplete={() => {
              if (i === cards.length - 1 && settledShuffleTick !== shuffleTick) {
                setSettledShuffleTick(shuffleTick)
              }
            }}
            transition={
              prefersReduced
                ? { duration: 0.14, ease: MOTION_EASE_OUT }
                : {
                    ...MOTION_SPRING_TACTILE,
                    delay: shouldStaggerShuffle ? i * 0.045 : 0,
                  }
            }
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
                    'h-full w-full transition-transform duration-240 ease-[var(--ease-out)] group-hover:scale-105 motion-reduce:transform-none motion-reduce:transition-none',
                    card.isDepth
                      ? 'bg-[#22211E] object-contain p-1'
                      : card.isContain
                        ? 'bg-muted/60 object-contain p-1 dark:bg-[#DFDCD4] dark:brightness-[0.86] dark:contrast-[0.96]'
                        : 'object-cover object-top dark:brightness-[0.9] dark:contrast-[0.97]'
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
                  'inline-flex min-w-0 max-w-full items-center gap-1 rounded-full py-0.5 text-xs font-semibold backdrop-blur-md',
                  size === 'sm' ? 'px-1.5' : 'px-2',
                  card.imageUrl
                    ? 'bg-black/65 text-white'
                    : 'bg-background/85 text-muted-foreground'
                )}
              >
                {card.imageUrl && size !== 'sm' && <CheckCircle2Icon className="size-3 shrink-0 text-emerald-400" />}
                <span className="truncate">{card.label}</span>
              </span>
              {card.imageUrl && size !== 'sm' && (
                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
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
 * 2. DarkroomExposureReveal
 * 成图本色展示器：丝滑淡入落定与点击放大（无 3D 歪斜与反光遮挡），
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
  const imgRef = useRef<HTMLImageElement | null>(null)

  const onImageReadyEvent = useEffectEvent(() => {
    onImageReady?.()
  })

  useEffect(() => {
    const img = imgRef.current
    if (img && img.complete && img.naturalWidth > 0) {
      const raf = requestAnimationFrame(() => onImageReadyEvent())
      return () => cancelAnimationFrame(raf)
    }
  }, [previewUrl])

  return (
    <motion.div
      key={previewUrl}
      initial={
        hiddenForDelivery || skipIntro
          ? false
          : prefersReduced
            ? { opacity: 0 }
            : variant === 'darkroom'
              ? { opacity: 0, scale: 1.02 }
              : { opacity: 0, y: 10, scale: 0.98 }
      }
      animate={
        hiddenForDelivery
          ? { opacity: 0, scale: 1, y: 0 }
          : prefersReduced
            ? { opacity: 1 }
            : { opacity: 1, scale: 1, y: 0 }
      }
      transition={
        hiddenForDelivery || skipIntro
          ? { duration: 0 }
          : prefersReduced
            ? { duration: 0.16, ease: MOTION_EASE_OUT }
            : variant === 'darkroom'
              ? { duration: 0.52, ease: MOTION_EASE_REVEAL }
              : { duration: 0.26, ease: MOTION_EASE_OUT }
      }
      style={hiddenForDelivery ? { visibility: 'hidden' } : undefined}
      className={cn(
        'relative flex h-full w-full items-center justify-center',
        hiddenForDelivery && 'pointer-events-none',
        className
      )}
    >
      <button
        type="button"
        aria-label="点击放大查看生成结果"
        onClick={onZoom}
        className="group relative flex h-full w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-2xl focus-visible:outline-2 focus-visible:outline-ring"
      >
        <img
          ref={imgRef}
          data-monitor-result-img
          src={previewUrl}
          alt="生成结果"
          onLoad={onImageReady}
          className={cn(
            'max-h-full max-w-full object-contain transition-[filter] duration-200 group-hover:brightness-[1.02]',
            variant === 'darkroom'
              ? 'rounded-xl shadow-[0_24px_80px_rgba(0,0,0,0.65)]'
              : variant === 'lookbook'
                ? 'rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.12)]'
                : 'rounded-2xl border border-border'
          )}
        />
      </button>
    </motion.div>
  )
}

/* ============================================================================
 * 4. SpringBurstRing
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
    // 预生成 8 档金箔 + 4 档朱砂色阶桶，将每帧数千次 rgba 字符串拼接与独立 fill() 合并为最多 12 次批量绘制
    const GOLD_STYLES = Array.from({ length: 8 }, (_, i) => `rgba(229, 169, 24, ${(0.09 + (i / 7) * 0.36).toFixed(3)})`)
    const VERMILION_STYLES = Array.from({ length: 4 }, (_, i) => `rgba(217, 56, 30, ${(0.24 + (i / 3) * 0.21).toFixed(3)})`)
    const goldBuckets: number[][] = Array.from({ length: 8 }, () => [])
    const vermilionBuckets: number[][] = Array.from({ length: 4 }, () => [])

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
      const invW = 4.2 / width
      const invH = 4.2 / height

      for (let i = 0; i < 8; i++) goldBuckets[i]!.length = 0
      for (let i = 0; i < 4; i++) vermilionBuckets[i]!.length = 0

      for (let r = 0; r < rows; r++) {
        const y = offsetY + r * pitch
        const dy = y - cy
        const ny = y * invH
        const warpX = mode === 'ripple' ? 0 : Math.sin(ny * 1.35 + t * 0.85) * 0.85
        for (let c = 0; c < cols; c++) {
          const x = offsetX + c * pitch
          const dx = x - cx
          const normDist = Math.sqrt(dx * dx + dy * dy) / maxDist

          // 中央给 3D 小画家舞台留出清晰视觉空间，中环区点阵呼吸最丰盈，边缘柔和收束
          const centerClear = Math.min(1, Math.max(0.16, (normDist - 0.14) / 0.34))
          const edgeFade = Math.max(0.12, 1 - Math.max(0, normDist - 0.62) / 0.48)
          const spatialMask = centerClear * edgeFade

          let wave: number
          if (mode === 'ripple') {
            wave = 0.5 + 0.5 * Math.sin(normDist * 14 - t * 2.6)
          } else {
            const nx = x * invW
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
          if (wave > 0.88 && (r + c) % 5 === 0) {
            const bIdx = Math.min(3, Math.floor(intensity * 4))
            vermilionBuckets[bIdx]!.push(x, y, radius)
          } else {
            const bIdx = Math.min(7, Math.floor(intensity * 8))
            goldBuckets[bIdx]!.push(x, y, radius)
          }
        }
      }

      const TWO_PI = Math.PI * 2
      for (let i = 0; i < 8; i++) {
        const pts = goldBuckets[i]!
        if (pts.length === 0) continue
        ctx.fillStyle = GOLD_STYLES[i]!
        ctx.beginPath()
        for (let j = 0; j < pts.length; j += 3) {
          const px = pts[j]!
          const py = pts[j + 1]!
          const pr = pts[j + 2]!
          ctx.moveTo(px + pr, py)
          ctx.arc(px, py, pr, 0, TWO_PI)
        }
        ctx.fill()
      }
      for (let i = 0; i < 4; i++) {
        const pts = vermilionBuckets[i]!
        if (pts.length === 0) continue
        ctx.fillStyle = VERMILION_STYLES[i]!
        ctx.beginPath()
        for (let j = 0; j < pts.length; j += 3) {
          const px = pts[j]!
          const py = pts[j + 1]!
          const pr = pts[j + 2]!
          ctx.moveTo(px + pr, py)
          ctx.arc(px, py, pr, 0, TWO_PI)
        }
        ctx.fill()
      }
    }

    if (prefersReduced) {
      canvas.dataset.animationActive = 'false'
      drawFrame(start + 1200)
      return () => ro.disconnect()
    }

    let inView = true
    let disposed = false
    let lastDrawAt = 0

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
      if (now - lastDrawAt >= 33) {
        lastDrawAt = now
        drawFrame(now)
      }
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
 * 10. StageRouteTransition
 * 高频多页切路由仅使用极轻 120ms 纯透明度淡入（零位移、零 scale，不产生新层叠上下文干扰 fixed 元素）。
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

  if (disabled || prefersReduced) {
    return <div className={cn('flex min-h-0 flex-1 flex-col', className)}>{children}</div>
  }

  return (
    <motion.div
      key={routeKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12, ease: MOTION_EASE_OUT }}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      {children}
    </motion.div>
  )
}
