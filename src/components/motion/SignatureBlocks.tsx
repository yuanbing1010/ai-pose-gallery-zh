import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_CRISP,
} from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

/* ============================================================================
 * 1. KineticRollText (Godly / Curated / Landingly 招牌双层滚字按钮动效)
 * 悬停时文字优雅上卷、下方副本同步滚入，赋予每个核心按钮强烈的质感记忆点。
 * 搭配父级 `group` 使用。
 * ============================================================================ */

export function KineticRollText({
  text,
  className,
}: {
  text: string
  className?: string
}) {
  return (
    <span className={cn('relative inline-flex overflow-hidden align-middle leading-[1.2]', className)}>
      <span className="inline-block transition-transform duration-220 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:-translate-y-[115%] motion-reduce:transition-none motion-reduce:[@media(hover:hover)]:group-hover:translate-y-0">
        {text}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 inline-block translate-y-[115%] transition-transform duration-220 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:translate-y-0 motion-reduce:hidden"
      >
        {text}
      </span>
    </span>
  )
}

/* ============================================================================
 * 2. TactileHoldButton (Recent Design 招牌物理「长按确认」按钮)
 * 按住不放时朱砂/警示液面平滑横扫填满胶囊，满格瞬间触发回调并释放弹簧回弹，
 * 杜绝误触的同时带来类似 Leica / Teenage Engineering 实体拨杆的高级触感。
 * ============================================================================ */

export function TactileHoldButton({
  label,
  holdingLabel = '松开取消…',
  icon,
  holdDurationMs = 550,
  onConfirm,
  disabled = false,
  className,
}: {
  label: string
  holdingLabel?: string
  icon?: ReactNode
  holdDurationMs?: number
  onConfirm: () => void
  disabled?: boolean
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const [holding, setHolding] = useState(false)
  const timerRef = useRef<number | null>(null)
  const confirmedRef = useRef(false)

  const cancelHold = useCallback((notifyShortPress = false) => {
    const wasPending = timerRef.current !== null && !confirmedRef.current
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setHolding(false)
    confirmedRef.current = false
    if (wasPending && notifyShortPress) {
      toast.info('请长按以确认清空')
    }
  }, [])

  useEffect(() => () => cancelHold(false), [cancelHold])

  const startHold = () => {
    if (disabled) return
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
    }
    confirmedRef.current = false
    setHolding(true)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      if (!confirmedRef.current) {
        confirmedRef.current = true
        onConfirm()
      }
      setHolding(false)
    }, holdDurationMs)
  }

  return (
    <motion.button
      type="button"
      disabled={disabled}
      title={`${label}（长按确认，防误触）`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        startHold()
      }}
      onPointerUp={() => cancelHold(true)}
      onPointerCancel={() => cancelHold(false)}
      onLostPointerCapture={() => cancelHold(false)}
      onPointerLeave={() => {
        if (holding) cancelHold(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (!e.repeat && timerRef.current === null) {
            startHold()
          }
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          cancelHold(true)
        }
      }}
      onBlur={() => cancelHold(false)}
      animate={prefersReduced ? undefined : { scale: holding ? 0.96 : 1 }}
      transition={{ duration: holding ? 0.16 : 0.14, ease: MOTION_EASE_OUT }}
      className={cn(
        'relative inline-flex h-8 cursor-pointer select-none items-center justify-center gap-1 overflow-hidden rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/45 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45 sm:h-7',
        holding && 'border-destructive bg-destructive/10 text-destructive dark:text-[#FF7A63]',
        className
      )}
    >
      <span
        className={cn(
          'relative z-10 inline-flex items-center gap-1',
          holding && 'text-destructive dark:text-[#FF7A63]'
        )}
      >
        {icon}
        <span>{holding ? holdingLabel : label}</span>
      </span>
      {/* clip-path 同步反色液面层：0ms–550ms 全程清晰对比（未覆盖区深红字，已覆盖区白字红底） */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 inline-flex items-center justify-center gap-1 bg-destructive px-2.5 text-white"
        style={{
          clipPath: holding ? 'inset(0 0% 0 0)' : 'inset(0 100% 0 0)',
          transition: holding
            ? `clip-path ${holdDurationMs}ms linear`
            : prefersReduced
              ? 'none'
              : 'clip-path 140ms var(--ease-out)',
        }}
      >
        {icon}
        <span>{holding ? holdingLabel : label}</span>
      </span>
    </motion.button>
  )
}

/* ============================================================================
 * 4. ViewfinderButton & ViewfinderCorners
 * 统一全站圆润胶囊实体按钮：柔和顶缘微高光 + 悬停缎面流光扫过 + 按下微沉压感，
 * 与整站圆角/胶囊视觉语言完全融合，告别生硬方形切角边框。
 * ============================================================================ */

export type ViewfinderTone = 'vermilion' | 'obsidian' | 'paper' | 'gold'

const VIEWFINDER_TONE_STYLES: Record<ViewfinderTone, { shell: string; sheen: string; rim: string }> = {
  vermilion: {
    shell:
      'bg-[#c42f16] text-white shadow-[inset_0_1px_0_rgba(255,238,220,0.34),0_10px_24px_-10px_rgba(196,47,22,0.52)] hover:bg-[#d9381e]',
    sheen: 'via-white/24',
    rim: 'ring-white/15',
  },
  obsidian: {
    shell:
      'bg-[#121110] text-[#fafafa] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(18,17,16,0.45)] hover:bg-[#1f1e1b] dark:bg-[#f6f4f0] dark:text-[#121110] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.8),0_10px_24px_-10px_rgba(0,0,0,0.5)] dark:hover:bg-[#ffffff]',
    sheen: 'via-white/18 dark:via-[#e5a918]/25',
    rim: 'ring-white/12 dark:ring-black/10',
  },
  paper: {
    shell:
      'bg-[#efece5] text-[#0a0a0a] shadow-[inset_0_1px_0_rgba(255,255,255,0.75),inset_0_0_0_1px_rgba(20,18,14,0.12)] hover:bg-[#e6e1d6] dark:bg-[#22211e] dark:text-[#fafafa] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_0_0_1px_rgba(255,255,255,0.14)] dark:hover:bg-[#2c2a26]',
    sheen: 'via-white/55 dark:via-[#f5c443]/16',
    rim: 'ring-transparent',
  },
  gold: {
    shell:
      'bg-[#e5a918] text-[#121110] shadow-[inset_0_1px_0_rgba(255,250,232,0.6),0_10px_22px_-10px_rgba(229,169,24,0.48)] hover:bg-[#f5c443]',
    sheen: 'via-white/35',
    rim: 'ring-black/10',
  },
}

export function ViewfinderCorners({
  tone = 'vermilion',
  active = false,
}: {
  tone?: ViewfinderTone
  active?: boolean
}) {
  const prefersReduced = useReducedMotion()
  const toneStyle = VIEWFINDER_TONE_STYLES[tone]
  return (
    <>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 rounded-full ring-1 ring-inset transition-opacity duration-200',
          toneStyle.rim,
          active ? 'opacity-100' : 'opacity-70 group-hover:opacity-100'
        )}
      />
      {!prefersReduced && (
        <motion.span
          aria-hidden="true"
          variants={{
            rest: { x: '-130%', opacity: 0 },
            hover: { x: '130%', opacity: 1 },
            tap: { x: '130%', opacity: 0.4 },
          }}
          transition={{ duration: 0.28, ease: MOTION_EASE_OUT }}
          className={cn(
            'pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 -skew-x-18 bg-gradient-to-r from-transparent to-transparent',
            toneStyle.sheen
          )}
        />
      )}
    </>
  )
}

export function ViewfinderButton({
  children,
  tone = 'vermilion',
  size = 'md',
  foley = 'shutter',
  className,
  onClick,
  onPointerEnter,
  onPointerLeave,
  disabled = false,
  type = 'button',
  ariaLabel,
  title,
}: {
  children: ReactNode
  tone?: ViewfinderTone
  size?: 'sm' | 'md' | 'lg'
  foley?: 'shutter' | 'switch' | 'stamp' | 'none'
  className?: string
  onClick?: () => void
  onPointerEnter?: () => void
  onPointerLeave?: () => void
  disabled?: boolean
  type?: 'button' | 'submit' | 'reset'
  ariaLabel?: string
  title?: string
}) {
  const prefersReduced = useReducedMotion()
  const toneStyle = VIEWFINDER_TONE_STYLES[tone]
  const sizeCls =
    size === 'sm'
      ? 'h-9 px-4 text-xs gap-1.5'
      : size === 'lg'
        ? 'h-11 px-6 text-sm gap-2'
        : 'h-10 px-5 text-xs sm:text-sm gap-2'

  return (
    <motion.button
      type={type}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      onClick={() => {
        if (foley === 'shutter') playCameraShutter()
        else if (foley === 'switch') playMechanicalSwitch(1.04)
        else if (foley === 'stamp') playInkStamp()
        onClick?.()
      }}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        if (!disabled) playBrassDialTick()
        onPointerEnter?.()
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') onPointerLeave?.()
      }}
      variants={{
        rest: { y: 0, scale: 1 },
        hover: { y: -1, scale: 1 },
        tap: { y: 0.5, scale: 0.975 },
      }}
      transition={MOTION_SPRING_CRISP}
      whileHover={prefersReduced || disabled ? undefined : 'hover'}
      whileTap={prefersReduced || disabled ? undefined : 'tap'}
      initial="rest"
      className={cn(
        'ed-viewfinder-clip group relative inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full font-semibold tracking-[0.015em] whitespace-nowrap select-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
        sizeCls,
        toneStyle.shell,
        className
      )}
    >
      <ViewfinderCorners tone={tone} />
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </motion.button>
  )
}

/* ============================================================================
 * 7. InkRevealParagraph (SmoothUI ScrollRevealParagraph × Inspora David Whyte)
 * 诗意水墨显影段落：将说明段落拆为自然短句，入场时从淡墨水印渐次润泽为清晰浓墨。
 * ============================================================================ */

export function InkRevealParagraph({
  segments,
  className,
}: {
  segments: ReadonlyArray<ReactNode>
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  if (prefersReduced) {
    return (
      <p className={cn('ed-editorial-prose', className)}>
        {segments.map((seg, i) => (
          <span key={i} className="inline">
            {seg}
          </span>
        ))}
      </p>
    )
  }
  return (
    <motion.p
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.25 }}
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.05 } },
      }}
      className={cn('ed-editorial-prose', className)}
    >
      {segments.map((seg, i) => (
        <motion.span
          key={i}
          variants={{
            hidden: { opacity: 0.35 },
            visible: {
              opacity: 1,
              transition: { duration: 0.28, ease: MOTION_EASE_OUT },
            },
          }}
          className="inline"
        >
          {seg}
        </motion.span>
      ))}
    </motion.p>
  )
}

/* ============================================================================
 * 9. EditorialTextEffect (克制单层标题落定)
 * 以单合成层轻盈落位替代逐字 blur(6px) 与多路 IntersectionObserver，
 * 既保画册节奏又不阻塞首屏与功能工作台标题阅读（<= 240ms）。
 * ============================================================================ */

export function EditorialTextEffect({
  text,
  delay = 0,
  className,
}: {
  text: string
  delay?: number
  stagger?: number
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  if (prefersReduced) {
    return <span className={className}>{text}</span>
  }
  return (
    <motion.span
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay, ease: MOTION_EASE_OUT }}
      className={cn('inline-block', className)}
    >
      {text}
    </motion.span>
  )
}
