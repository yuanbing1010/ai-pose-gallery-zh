import {
  useEffect,
  useRef,
  useState,
} from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { DicesIcon } from 'lucide-react'
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_TACTILE,
} from '@/lib/motionTokens'
import {
  playCameraShutter,
  playInkStamp,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

/* ============================================================================
 * 1. MechanicalCameraShutter
 * 拟物 8 叶片徕卡金属快门光圈：
 * 当 triggerTick 递增时，8 片深黑金属光圈叶片瞬间向心旋合再弹开，
 * 伴随真实合成机械快门声 + 极克制的暗房显影闪光。
 * ============================================================================ */

const SHUTTER_BLADES = Array.from({ length: 8 }, (_, i) => i * 45)

export function MechanicalCameraShutter({
  triggerTick,
  className,
}: {
  triggerTick: number
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const prefersReducedRef = useRef(prefersReduced)
  const [phase, setPhase] = useState<'idle' | 'closed'>('idle')
  const prevTickRef = useRef(triggerTick)

  useEffect(() => {
    prefersReducedRef.current = prefersReduced
  }, [prefersReduced])

  useEffect(() => {
    if (triggerTick <= prevTickRef.current) return
    prevTickRef.current = triggerTick
    playCameraShutter()

    const openTimer = window.setTimeout(() => setPhase('closed'), 0)
    const releaseTimer = window.setTimeout(
      () => setPhase('idle'),
      prefersReducedRef.current ? 160 : 210
    )
    return () => {
      window.clearTimeout(openTimer)
      window.clearTimeout(releaseTimer)
      setPhase('idle')
    }
  }, [triggerTick])

  return (
    <AnimatePresence>
      {phase === 'closed' &&
        (prefersReduced ? (
          <motion.div
            key={`shutter-reduced-${triggerTick}`}
            aria-hidden="true"
            initial={{ opacity: 0.42 }}
            animate={{ opacity: 0.42 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
            className={cn(
              'pointer-events-none absolute inset-0 z-40 rounded-[inherit] bg-[#FFF7E2]/45',
              className
            )}
          />
        ) : (
          <motion.div
            key={`shutter-${triggerTick}`}
            aria-hidden="true"
            initial={{ opacity: 0.95 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
            className={cn(
              'pointer-events-none absolute inset-0 z-40 flex items-center justify-center overflow-hidden rounded-[inherit]',
              className
            )}
          >
            <svg viewBox="0 0 200 200" className="h-[155%] w-[155%] shrink-0">
              <g transform="translate(100 100)">
                {SHUTTER_BLADES.map((angle) => (
                  <motion.path
                    key={angle}
                    d="M 0 0 L 125 -22 L 125 65 Z"
                    fill="#151412"
                    stroke="rgba(229,169,24,0.42)"
                    strokeWidth="1.2"
                    initial={{ rotate: angle - 34, scale: 1.15 }}
                    animate={{ rotate: angle, scale: 1 }}
                    exit={{ rotate: angle - 42, scale: 1.25, opacity: 0 }}
                    transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                  />
                ))}
              </g>
            </svg>
            {/* 中心一闪而过的快门闪光 */}
            <motion.span
              initial={{ opacity: 0.65, scale: 0.4 }}
              animate={{ opacity: 0, scale: 1.8 }}
              transition={{ duration: 0.26, ease: MOTION_EASE_OUT }}
              className="absolute size-24 rounded-full bg-[#FFF7E2]"
            />
          </motion.div>
        ))}
    </AnimatePresence>
  )
}

/* ============================================================================
 * 5. VermilionHankoStamp
 * 物理朱砂篆刻落印动效层：
 * 当 stampTick 递增时，一枚高质感朱砂印章从空中大力盖下并伴随轻微回弹与木质落印音效，
 * 停留约 1.15 秒后淡出，适合「已入配方」「已复制」「已珍藏」等高光反馈。
 * ============================================================================ */

export function VermilionHankoStamp({
  stampTick,
  label = '已加入参考组合',
  sublabel = 'CASTDECK',
  playSound = true,
  className,
}: {
  stampTick: number
  label?: string
  sublabel?: string
  playSound?: boolean
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const playSoundRef = useRef(playSound)
  const [visible, setVisible] = useState(false)
  const prevTickRef = useRef(stampTick)

  useEffect(() => {
    playSoundRef.current = playSound
  }, [playSound])

  useEffect(() => {
    if (stampTick <= prevTickRef.current) return
    prevTickRef.current = stampTick
    if (playSoundRef.current) playInkStamp()
    const showTimer = window.setTimeout(() => setVisible(true), 0)
    const hideTimer = window.setTimeout(() => setVisible(false), 1150)
    return () => {
      window.clearTimeout(showTimer)
      window.clearTimeout(hideTimer)
      setVisible(false)
    }
  }, [stampTick])

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key={`hanko-${stampTick}`}
          aria-hidden="true"
          initial={
            prefersReduced
              ? { opacity: 0 }
              : { opacity: 0, scale: 1.95, rotate: -24, y: -18 }
          }
          animate={
            prefersReduced
              ? { opacity: 1 }
              : { opacity: 1, scale: 1, rotate: -11, y: 0 }
          }
          exit={
            prefersReduced
              ? { opacity: 0 }
              : { opacity: 0, scale: 0.94, transition: { duration: 0.22, ease: MOTION_EASE_OUT } }
          }
          transition={prefersReduced ? { duration: 0.14, ease: MOTION_EASE_OUT } : MOTION_SPRING_TACTILE}
          className={cn(
            'pointer-events-none absolute z-30 flex flex-col items-center justify-center rounded-xl border-[3px] border-[#D9381E] bg-[#FAF6EE]/92 px-3.5 py-2 text-[#D9381E] shadow-[0_10px_28px_rgba(217,56,30,0.32)] backdrop-blur-[2px] dark:border-[#FF7A63] dark:bg-[#1B1412]/92 dark:text-[#FF7A63]',
            className
          )}
        >
          <span className="border-b border-[#D9381E]/45 pb-0.5 font-mono text-xs font-bold tracking-[0.22em] dark:border-[#FF7A63]/45">
            {sublabel}
          </span>
          <span className="font-editorial-serif pt-0.5 text-lg font-bold tracking-[0.14em]">
            {label}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ============================================================================
 * 6. OpticalSplitCurtain
 * 拟物光学暗房光幕扫描对比器（如「白模原图 ⇄ 3D 深度骨骼图」）：
 * 拖动实体黄铜滚花游标左右扫过，实时以物理剪裁幕布对比两层影像，
 * 每跨越 10% 刻度自动发出轻微徕卡黄铜棘轮咔哒声。
 * ============================================================================ */

export function OpticalSplitCurtain({
  leftSrc,
  rightSrc,
  leftLabel = '深度图',
  rightLabel = '姿势原图',
  heading = '原图 ⇄ 深度图',
  title = '原图与深度图对比',
  hintText = '左右拖动滑块或按方向键对比细节',
  ariaLabel,
  valueTextPrefix = '左侧画面占比',
  imageFit = 'contain',
  backdropTone = 'split-depth',
  countLabel = '',
  hideHeader = false,
  onShuffle,
  viewportClassName,
  className,
}: {
  leftSrc: string
  rightSrc: string
  leftLabel?: string
  rightLabel?: string
  heading?: string
  title?: string
  hintText?: string
  ariaLabel?: string
  valueTextPrefix?: string
  imageFit?: 'contain' | 'cover'
  backdropTone?: 'split-depth' | 'neutral'
  countLabel?: string
  hideHeader?: boolean
  onShuffle?: () => void
  viewportClassName?: string
  className?: string
}) {
  const [percent, setPercent] = useState(50)
  const [failedRightSrc, setFailedRightSrc] = useState<string | null>(null)
  const [failedLeftSrc, setFailedLeftSrc] = useState<string | null>(null)
  const rightFailed = failedRightSrc === rightSrc
  const leftFailed = failedLeftSrc === leftSrc
  const containerRef = useRef<HTMLDivElement | null>(null)
  const clipLayerRef = useRef<HTMLDivElement | null>(null)
  const dividerTrackRef = useRef<HTMLDivElement | null>(null)
  const readoutRef = useRef<HTMLSpanElement | null>(null)
  const livePercentRef = useRef(50)
  const draggingRef = useRef(false)

  const applyVisualPercent = (clamped: number, commitState = false) => {
    livePercentRef.current = clamped
    if (clipLayerRef.current) {
      clipLayerRef.current.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`
    }
    if (dividerTrackRef.current) {
      dividerTrackRef.current.style.transform = `translate3d(${clamped}%, 0, 0)`
    }
    if (readoutRef.current) {
      readoutRef.current.textContent = `${clamped}%`
    }
    if (commitState) {
      setPercent(clamped)
    }
  }

  const dragRectRef = useRef<DOMRect | null>(null)
  const moveRafRef = useRef<number | null>(null)
  const pendingClientXRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (moveRafRef.current !== null) cancelAnimationFrame(moveRafRef.current)
    }
  }, [])

  const updateFromClientX = (clientX: number, commitState = false, forceFreshRect = false) => {
    const el = containerRef.current
    if (!el) return
    const rect =
      !forceFreshRect && dragRectRef.current
        ? dragRectRef.current
        : (dragRectRef.current = el.getBoundingClientRect())
    if (!rect.width) return
    const raw = ((clientX - rect.left) / rect.width) * 100
    const clamped = Math.min(94, Math.max(6, Math.round(raw)))
    applyVisualPercent(clamped, commitState)
  }

  const activePointerIdRef = useRef<number | null>(null)
  const commitDragEnd = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    activePointerIdRef.current = null
    dragRectRef.current = null
    if (moveRafRef.current !== null) {
      cancelAnimationFrame(moveRafRef.current)
      moveRafRef.current = null
      const pendingX = pendingClientXRef.current
      pendingClientXRef.current = null
      if (pendingX !== null) updateFromClientX(pendingX, false, true)
    }
    setPercent(livePercentRef.current)
  }

  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-[20px] border border-border/90 bg-card p-3.5 text-foreground shadow-[0_8px_28px_-14px_rgba(20,18,14,0.12)] sm:p-4 dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)]',
        className
      )}
    >
      {/* 顶栏：左标题与操作按钮，右所选名称与当前比例（对齐 AGENTS.md 头部左操右态规范） */}
      {!hideHeader && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{heading}</span>
            {onShuffle && (
              <button
                type="button"
                onClick={onShuffle}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/65 px-2.5 text-xs font-medium text-foreground transition-[transform,scale,translate,background-color,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-secondary active:scale-[0.97]"
              >
                <DicesIcon className="size-3" />
                <span>换一个</span>
              </button>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="max-w-[180px] truncate">{title}</span>
            <span ref={readoutRef} className="shrink-0 font-mono tabular-nums text-[#855B00] dark:text-[#F5C443]">
              {percent}%
            </span>
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        role="slider"
        tabIndex={0}
        aria-label={ariaLabel ?? `${heading}对比滑块${title ? `：${title}` : ''}`}
        aria-valuemin={6}
        aria-valuemax={94}
        aria-valuenow={percent}
        aria-valuetext={`${valueTextPrefix} ${percent}%`}
        onPointerDown={(e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return
          if (draggingRef.current) return
          e.currentTarget.focus()
          activePointerIdRef.current = e.pointerId
          e.currentTarget.setPointerCapture(e.pointerId)
          draggingRef.current = true
          updateFromClientX(e.clientX, false, true)
        }}
        onPointerMove={(e) => {
          if (!draggingRef.current || activePointerIdRef.current !== e.pointerId) return
          pendingClientXRef.current = e.clientX
          if (moveRafRef.current === null) {
            moveRafRef.current = requestAnimationFrame(() => {
              moveRafRef.current = null
              const x = pendingClientXRef.current
              pendingClientXRef.current = null
              if (x !== null && draggingRef.current) updateFromClientX(x, false)
            })
          }
        }}
        onPointerUp={(e) => {
          if (activePointerIdRef.current === e.pointerId) commitDragEnd()
        }}
        onPointerCancel={(e) => {
          if (activePointerIdRef.current === e.pointerId) commitDragEnd()
        }}
        onLostPointerCapture={commitDragEnd}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 5
          if (e.key === 'ArrowLeft') {
            e.preventDefault()
            applyVisualPercent(Math.max(6, livePercentRef.current - step), true)
          } else if (e.key === 'ArrowRight') {
            e.preventDefault()
            applyVisualPercent(Math.min(94, livePercentRef.current + step), true)
          } else if (e.key === 'Home') {
            e.preventDefault()
            applyVisualPercent(6, true)
          } else if (e.key === 'End') {
            e.preventDefault()
            applyVisualPercent(94, true)
          }
        }}
        className={cn(
          'relative h-[220px] w-full cursor-ew-resize touch-pan-y overflow-hidden rounded-[14px] border border-border/70 select-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:outline-none sm:h-[260px]',
          backdropTone === 'neutral' ? 'bg-[#EFECE5] dark:bg-[#161513]' : 'bg-card',
          viewportClassName
        )}
      >
        {/* 右侧底层 */}
        {rightFailed ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-muted-foreground">
            {rightLabel}加载失败
          </div>
        ) : (
          <img
            src={rightSrc}
            alt={rightLabel}
            fetchPriority="high"
            decoding="async"
            draggable={false}
            onError={() => setFailedRightSrc(rightSrc)}
            className={cn(
              'pointer-events-none absolute inset-0 size-full',
              imageFit === 'cover' ? 'object-cover object-top' : 'object-contain p-3'
            )}
          />
        )}

        {/* 左侧上层（拖拽期间由 ref 直写 clipPath，零 React 重渲染） */}
        <div
          ref={clipLayerRef}
          className={cn(
            'pointer-events-none absolute inset-0 overflow-hidden',
            backdropTone === 'neutral' ? 'bg-[#EFECE5] dark:bg-[#161513]' : 'bg-[#141311]'
          )}
          style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
        >
          {leftFailed ? (
            <div
              className={cn(
                'flex size-full items-center justify-center p-4 text-center text-xs',
                backdropTone === 'neutral' ? 'text-muted-foreground' : 'text-[#EAE7DF]/80'
              )}
            >
              {leftLabel}加载失败
            </div>
          ) : (
            <img
              src={leftSrc}
              alt={leftLabel}
              decoding="async"
              draggable={false}
              onError={() => setFailedLeftSrc(leftSrc)}
              className={cn(
                'size-full',
                imageFit === 'cover' ? 'object-cover object-top' : 'object-contain p-3'
              )}
            />
          )}
        </div>

        {/* 左右标签 */}
        <span
          className={cn(
            'pointer-events-none absolute top-2.5 left-2.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
            backdropTone === 'neutral'
              ? 'bg-black/70 text-white backdrop-blur-xs'
              : 'ks-liquid-glass-dark'
          )}
        >
          {leftLabel}
        </span>
        <span
          className={cn(
            'pointer-events-none absolute top-2.5 right-2.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
            backdropTone === 'neutral'
              ? 'bg-black/70 text-white backdrop-blur-xs'
              : 'ks-liquid-glass'
          )}
        >
          {rightLabel}
        </span>

        {/* 精准分割细线与克制拖拽手柄（纯合成层 translate3d） */}
        <div
          ref={dividerTrackRef}
          aria-hidden="true"
          style={{ transform: `translate3d(${percent}%, 0, 0)` }}
          className="pointer-events-none absolute inset-0 z-20"
        >
          <div className="relative h-full w-0">
            <div className="h-full w-[1.5px] -translate-x-1/2 bg-[#C42F16] dark:bg-[#E5A918]" />
            <div className="absolute top-1/2 left-0 flex h-8 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-card font-mono text-xs font-bold text-foreground shadow-md">
              ⇄
            </div>
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex items-center justify-between text-xs text-muted-foreground">
        <span>{hintText}</span>
        {countLabel && <span className="hidden font-mono tabular-nums sm:inline">{countLabel}</span>}
      </div>
    </div>
  )
}
