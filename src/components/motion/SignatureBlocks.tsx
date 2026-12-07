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
      <span className="inline-block transition-transform duration-220 ease-[var(--ease-out)] group-hover:-translate-y-[115%] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0">
        {text}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 inline-block translate-y-[115%] transition-transform duration-220 ease-[var(--ease-out)] group-hover:translate-y-0 motion-reduce:hidden"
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

  const cancelHold = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    setHolding(false)
    confirmedRef.current = false
  }, [])

  useEffect(() => () => cancelHold(), [cancelHold])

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
      onPointerUp={cancelHold}
      onPointerCancel={cancelHold}
      onPointerLeave={() => {
        if (holding) cancelHold()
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
          cancelHold()
        }
      }}
      onBlur={cancelHold}
      animate={prefersReduced ? undefined : { scale: holding ? 0.96 : 1 }}
      transition={{ duration: holding ? 0.16 : 0.14, ease: MOTION_EASE_OUT }}
      className={cn(
        'relative inline-flex h-7 cursor-pointer select-none items-center gap-1 overflow-hidden rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/45 hover:text-destructive disabled:pointer-events-none disabled:opacity-45',
        holding && 'border-destructive text-white',
        className
      )}
    >
      {/* 纯合成层 scaleX 横扫液面（按住线性推进，中途松手 140ms 非对称快弹收回；减动模式下保留线性进度指示以传达剩余按住时长） */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 origin-left bg-destructive"
        style={{
          transform: holding ? 'scaleX(1)' : 'scaleX(0)',
          transition: holding
            ? `transform ${holdDurationMs}ms linear`
            : prefersReduced
              ? 'none'
              : 'transform 140ms var(--ease-out)',
        }}
      />
      <span className={cn('relative z-10 inline-flex items-center gap-1', holding && 'text-white')}>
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
 * 6. EditorialInkAnnotation (Magic UI Highlighter × Fancy TextHighlighter)
 * 编辑部手绘校样批注：为段落与标题关键词注入「暖金箔马克笔扫光」「朱砂/松石手绘波浪底线」
 * 或「朱砂手绘圈选」，让文字拥有艺术总监亲笔批注的温度与想象力。
 * ============================================================================ */

export function EditorialInkAnnotation({
  children,
  variant = 'kinpaku-mark',
  className,
}: {
  children: ReactNode
  variant?: 'kinpaku-mark' | 'vermilion-underline' | 'jade-underline' | 'vermilion-circle'
  className?: string
}) {
  const prefersReduced = useReducedMotion()

  if (variant === 'kinpaku-mark') {
    return (
      <span className={cn('relative inline-block px-1 text-foreground', className)}>
        <motion.span
          aria-hidden="true"
          initial={prefersReduced ? { scaleX: 1 } : { scaleX: 0 }}
          whileInView={{ scaleX: 1 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.6, ease: MOTION_EASE_OUT }}
          style={{ originX: 0 }}
          className="pointer-events-none absolute inset-x-0 bottom-[0.08em] -z-10 h-[0.62em] -rotate-[0.8deg] rounded-[3px] bg-[#e5a918]/28 dark:bg-[#f5c443]/24"
        />
        {children}
      </span>
    )
  }

  if (variant === 'vermilion-circle') {
    return (
      <span className={cn('relative inline-block px-1.5 text-foreground', className)}>
        <span>{children}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 120 56"
          preserveAspectRatio="none"
          className="pointer-events-none absolute -inset-x-2 -inset-y-1.5 h-[calc(100%+12px)] w-[calc(100%+16px)] overflow-visible"
        >
          <motion.path
            d="M 18 10 C 48 2, 106 3, 114 26 C 120 46, 74 54, 30 51 C 4 49, 2 22, 24 12 C 42 5, 76 6, 98 11"
            fill="none"
            stroke="#d9381e"
            strokeWidth="2.1"
            strokeLinecap="round"
            initial={prefersReduced ? { pathLength: 1 } : { pathLength: 0 }}
            whileInView={{ pathLength: 1 }}
            viewport={{ once: true, amount: 0.6 }}
            transition={{ duration: 0.78, ease: MOTION_EASE_OUT }}
          />
        </svg>
      </span>
    )
  }

  const strokeColor = variant === 'jade-underline' ? '#19857b' : '#d9381e'
  return (
    <span className={cn('relative inline-block text-foreground', className)}>
      <span>{children}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 120 14"
        preserveAspectRatio="none"
        className="pointer-events-none absolute -bottom-1.5 left-0 h-3 w-full overflow-visible"
      >
        <motion.path
          d="M 2 9 Q 36 2.5, 64 7.5 T 118 5.2"
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.2"
          strokeLinecap="round"
          initial={prefersReduced ? { pathLength: 1 } : { pathLength: 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true, amount: 0.6 }}
          transition={{ duration: 0.62, ease: MOTION_EASE_OUT }}
        />
      </svg>
    </span>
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
  return (
    <p className={cn('ed-editorial-prose', className)}>
      {segments.map((seg, i) => (
        <motion.span
          key={i}
          initial={prefersReduced ? false : { opacity: 0.35 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{
            duration: 0.28,
            delay: prefersReduced ? 0 : i * 0.05,
            ease: MOTION_EASE_OUT,
          }}
          className="inline"
        >
          {seg}
        </motion.span>
      ))}
    </p>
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
