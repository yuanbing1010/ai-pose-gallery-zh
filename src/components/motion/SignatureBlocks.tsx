import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  HeartIcon,
  SparklesIcon,
} from 'lucide-react'
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_CRISP,
  prefersReducedMotionNow,
  useOffscreenPauseRef,
} from '@/lib/motionTokens'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GalleryItemDTO } from '@/types/gallery'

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
  holdingLabel = '继续按住…',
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
          onConfirm()
        }
      }}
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
 * 3. InlineHeadlineStamp (Landingly 招牌「大标题内联悬浮缩略图印记」)
 * 将真实作品缩略图以微倾和纸相框嵌在展示标题字里行间，悬停时 3D 弹起回正！
 * ============================================================================ */

export function InlineHeadlineStamp({
  src,
  alt,
  rotate = -6,
  onClick,
  className,
}: {
  src: string
  alt: string
  rotate?: number
  onClick?: () => void
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  return (
    <motion.button
      type="button"
      onClick={onClick}
      aria-label={`预览精选作品：${alt}`}
      initial={prefersReduced ? false : { rotate }}
      whileHover={prefersReduced ? undefined : { rotate: 0, scale: 1.18, y: -3, zIndex: 20 }}
      whileTap={prefersReduced ? undefined : { scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 420, damping: 22 }}
      className={cn(
        'relative mx-1.5 inline-flex h-9 w-12 shrink-0 cursor-pointer align-middle overflow-hidden rounded-[9px] border-2 border-[#FFFDF8] bg-muted shadow-[0_8px_20px_rgba(20,16,10,0.22)] ring-1 ring-[#E5A918]/55 sm:h-11 sm:w-14 dark:border-[#2A2824]',
        className
      )}
    >
      <img src={src} alt={alt} className="size-full object-cover" />
    </motion.button>
  )
}

/* ============================================================================
 * 4. EditorialMarqueeRibbon (Stripe Press 招牌 1px 细线档案跑马灯带)
 * 顶部以极克制的 1px 建筑细线框出，缓慢流动展示精选主题与灵感标题，
 * 悬停即停（尊重 prefers-reduced-motion），点击条目直接触发筛选或打开作品。
 * ============================================================================ */

export interface MarqueeRibbonItem {
  id: string
  code: string
  label: string
  accent?: boolean
  onClick?: () => void
}

export function EditorialMarqueeRibbon({
  items,
  className,
}: {
  items: MarqueeRibbonItem[]
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const marqueeWrapRef = useOffscreenPauseRef<HTMLDivElement>()
  if (items.length === 0) return null

  const renderGroup = (prefix: string) =>
    items.map((item) => (
      <button
        key={`${prefix}-${item.id}`}
        type="button"
        onClick={item.onClick}
        className="group/mq inline-flex shrink-0 cursor-pointer items-center gap-2.5 px-4 py-2 text-xs whitespace-nowrap text-[#EAE4D7]/80 transition-colors hover:text-white"
      >
        <span
          className={cn(
            'font-mono text-xs tabular-nums',
            item.accent ? 'font-bold text-[#F5C443]' : 'text-[#E5A918]/75'
          )}
        >
          [{item.code}]
        </span>
        <span className="font-medium tracking-tight group-hover/mq:text-[#F5C443] group-hover/mq:underline group-hover/mq:underline-offset-4">
          {item.label}
        </span>
        <span aria-hidden="true" className="ml-2 text-[#E5A918]/30">
          ◆
        </span>
      </button>
    ))

  return (
    <div
      ref={marqueeWrapRef}
      className={cn(
        'ed-marquee-wrap relative overflow-hidden border-y border-[#E5A918]/25 bg-[#151412] shadow-[0_6px_20px_rgba(15,13,10,0.14)]',
        className
      )}
    >
      <div
        className={cn(
          'flex w-max items-center',
          !prefersReduced && 'ed-marquee-track'
        )}
      >
        <div className="flex shrink-0 items-center">{renderGroup('a')}</div>
        {!prefersReduced && (
          <div aria-hidden="true" className="flex shrink-0 items-center">
            {renderGroup('b')}
          </div>
        )}
      </div>
    </div>
  )
}

/* ============================================================================
 * 5. EditorialSpotlightCarousel
 * 黑曜石绒面 × 金箔高定聚光展台：
 * 融合 Stripe Press 3D 浮空画册脊边 + 随作品切换的浓烈画廊灯光幕布
 *   + Landing Love 两侧露边聚光卡 + FinalLap 编号胶片号签（#01 – #06）
 * ============================================================================ */

const SPOTLIGHT_AMBIENTS = [
  'rgba(217, 56, 30, 0.28)',
  'rgba(229, 169, 24, 0.26)',
  'rgba(25, 133, 123, 0.28)',
  'rgba(156, 46, 68, 0.28)',
  'rgba(196, 114, 34, 0.28)',
  'rgba(120, 92, 58, 0.26)',
] as const

const SPOTLIGHT_CARD_VARIANTS = {
  enter: (dir: 1 | -1) => ({ opacity: 0, x: dir * 60, scale: 0.9, rotate: dir * 3 }),
  center: { opacity: 1, x: 0, scale: 1, rotate: 0 },
  exit: (dir: 1 | -1) => ({ opacity: 0, x: dir * -60, scale: 0.9, rotate: dir * -3 }),
}

export function EditorialSpotlightCarousel({
  items,
  onOpenDetail,
  onRemix,
  onToggleLike,
}: {
  items: GalleryItemDTO[]
  onOpenDetail: (item: GalleryItemDTO) => void
  onRemix: (item: GalleryItemDTO) => void
  onToggleLike: (item: GalleryItemDTO) => void
}) {
  const featured = items.slice(0, 6)
  const [rawIdx, setRawIdx] = useState(0)
  const [direction, setDirection] = useState<1 | -1>(1)
  const cardRef = useRef<HTMLDivElement | null>(null)
  const glareRef = useRef<HTMLSpanElement | null>(null)
  const sectionRef = useOffscreenPauseRef<HTMLElement>()

  if (featured.length < 2) return null

  const activeIdx = rawIdx % featured.length
  const current = featured[activeIdx]
  const prevIdx = (activeIdx - 1 + featured.length) % featured.length
  const nextIdx = (activeIdx + 1) % featured.length
  const prevItem = featured[prevIdx]
  const nextItem = featured[nextIdx]
  const ambientColor = SPOTLIGHT_AMBIENTS[activeIdx % SPOTLIGHT_AMBIENTS.length]

  const goTo = (targetIdx: number, dir: 1 | -1) => {
    setDirection(dir)
    setRawIdx((targetIdx + featured.length) % featured.length)
  }

  const handleCardMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el || e.pointerType !== 'mouse') return
    if (prefersReducedMotionNow()) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1
    el.style.transform = `perspective(900px) rotateX(${(-ny * 7).toFixed(2)}deg) rotateY(${(nx * 8.5).toFixed(2)}deg)`
    if (glareRef.current) {
      glareRef.current.style.transform = `translate3d(${(nx * 24).toFixed(1)}%, ${(ny * 20).toFixed(1)}%, 0)`
    }
  }

  const resetCardMove = () => {
    const el = cardRef.current
    if (!el) return
    el.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg)'
    if (glareRef.current) {
      glareRef.current.style.transform = 'translate3d(0%, 0%, 0)'
    }
  }

  return (
    <section ref={sectionRef} className="ks-obsidian-stage relative overflow-hidden rounded-[24px] p-5 text-[#F6F2EA] sm:p-7">
      {/* 顶部微米金箔高光细线 */}
      <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]" />

      {/* 柔和径向影棚顶光幕布（零 96px 重模糊滤镜开销） */}
      <div
        aria-hidden="true"
        style={{
          background: `radial-gradient(ellipse 68% 60% at 35% 0%, ${ambientColor} 0%, transparent 72%)`,
        }}
        className="pointer-events-none absolute inset-0"
      />

      {/* 顶部栏：金箔眉标 + FinalLap 阳极氧化编号 Lot 条 (#01 - #06) */}
      <div className="relative z-10 mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-mono text-xs tracking-wider text-[#E5A918]">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-[#D9381E]" />
          <span>SPOTLIGHT ATELIER · 馆藏精选展台</span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] p-0.5 backdrop-blur-md">
            {featured.map((f, i) => {
              const isAct = i === activeIdx
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => goTo(i, i >= activeIdx ? 1 : -1)}
                  className={cn(
                    'relative h-6.5 cursor-pointer rounded-full px-2.5 font-mono text-xs tabular-nums transition-colors',
                    isAct ? 'font-bold text-white' : 'text-[#C8C0B2] hover:text-white'
                  )}
                >
                  {isAct && (
                    <motion.span
                      layoutId="spotlight-lot-pill"
                      transition={{ type: 'spring', stiffness: 500, damping: 34 }}
                      className="pointer-events-none absolute inset-0 rounded-full bg-[#D9381E]"
                    />
                  )}
                  <span className="relative z-10">#{String(i + 1).padStart(2, '0')}</span>
                </button>
              )
            })}
          </div>

          <button
            type="button"
            aria-label="上一件精选"
            onClick={() => goTo(prevIdx, -1)}
            className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/[0.07] text-white transition hover:border-[#E5A918]/60 hover:bg-white/[0.14] active:scale-95"
          >
            <ArrowLeftIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="下一件精选"
            onClick={() => goTo(nextIdx, 1)}
            className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/[0.07] text-white transition hover:border-[#E5A918]/60 hover:bg-white/[0.14] active:scale-95"
          >
            <ArrowRightIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 主体：左 3D 立体画册展台（含露边邻居 + 金箔脊边） + 右编辑部衬线大号策展导读 */}
      <div className="relative z-10 grid grid-cols-1 items-center gap-7 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="relative flex h-[310px] items-center justify-center sm:h-[372px]">
          {/* 左侧露边卡 */}
          <motion.button
            key={`prev-${prevItem.id}`}
            type="button"
            aria-label={`切换到：${prevItem.title || '上一件精选'}`}
            onClick={() => goTo(prevIdx, -1)}
            whileHover={{ x: -8, scale: 1.04, opacity: 0.9 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className="absolute left-0 hidden h-[226px] w-[158px] -rotate-6 cursor-pointer overflow-hidden rounded-[14px] border border-white/15 bg-[#1F1D1A] p-1.5 opacity-55 shadow-[0_20px_40px_rgba(0,0,0,0.6)] sm:block lg:left-3"
          >
            <img
              src={prevItem.thumbUrl || prevItem.imageUrl}
              alt={prevItem.title || '上一件精选'}
              className="size-full rounded-[9px] object-cover"
            />
          </motion.button>

          {/* 右侧露边卡 */}
          <motion.button
            key={`next-${nextItem.id}`}
            type="button"
            aria-label={`切换到：${nextItem.title || '下一件精选'}`}
            onClick={() => goTo(nextIdx, 1)}
            whileHover={{ x: 8, scale: 1.04, opacity: 0.9 }}
            transition={{ type: 'spring', stiffness: 360, damping: 28 }}
            className="absolute right-0 hidden h-[226px] w-[158px] rotate-6 cursor-pointer overflow-hidden rounded-[14px] border border-white/15 bg-[#1F1D1A] p-1.5 opacity-55 shadow-[0_20px_40px_rgba(0,0,0,0.6)] sm:block lg:right-3"
          >
            <img
              src={nextItem.thumbUrl || nextItem.imageUrl}
              alt={nextItem.title || '下一件精选'}
              className="size-full rounded-[9px] object-cover"
            />
          </motion.button>

          {/* 中央 3D 浮空精装画册主展框（通过 custom={direction} 保证切向反转时退场方向同步） */}
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={current.id}
              custom={direction}
              variants={SPOTLIGHT_CARD_VARIANTS}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ type: 'spring', stiffness: 340, damping: 28 }}
              className="relative z-10 h-[298px] w-[230px] sm:h-[354px] sm:w-[272px]"
            >
              {/* Stripe Press 式精装书页厚边叠影 */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-2 -right-2 bottom-2 w-3 rounded-r-xl border border-[#E5A918]/30 bg-gradient-to-r from-[#2D2923] via-[#EDE6D6] to-[#C8BEA8] opacity-85 shadow-lg"
              />
              <div
                ref={cardRef}
                onPointerMove={handleCardMove}
                onPointerLeave={resetCardMove}
                onClick={() => onOpenDetail(current)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpenDetail(current)
                  }
                }}
                style={{
                  transform: 'perspective(900px) rotateX(0deg) rotateY(0deg)',
                }}
                className="group relative size-full cursor-pointer overflow-hidden rounded-[16px] border border-[#E5A918]/40 bg-[#1D1B18] p-2 shadow-[0_30px_70px_rgba(0,0,0,0.72)] transition-transform duration-150 ease-[var(--ease-out)]"
              >
                <div className="relative size-full overflow-hidden rounded-[10px] bg-black">
                  <img
                    src={current.thumbUrl || current.imageUrl}
                    alt={current.title || '精选作品'}
                    decoding="async"
                    className="size-full object-cover transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.035]"
                  />
                  {/* 指针金箔反光扫光（独立合成层 translate3d，无父级 CSS 变量重算） */}
                  <span
                    ref={glareRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-1/4 opacity-0 transition-[transform,opacity] duration-200 ease-[var(--ease-out)] group-hover:opacity-100"
                    style={{
                      background:
                        'radial-gradient(240px circle at 50% 45%, rgba(245,196,67,0.28), transparent 65%)',
                    }}
                  />
                  <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-full border border-[#E5A918]/40 bg-black/75 px-2.5 py-0.5 font-mono text-xs font-bold text-[#F5C443] backdrop-blur-md">
                    VOL.{String(activeIdx + 1).padStart(2, '0')}
                  </span>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>

        {/* 右侧：金箔衬线大号水印 + 策展文字 + 漆面朱砂主按钮 */}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={`meta-${current.id}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: MOTION_EASE_OUT } }}
            exit={{ opacity: 0, y: -10, transition: { duration: 0.14, ease: MOTION_EASE_OUT } }}
            className="relative flex flex-col gap-4 text-left"
          >
            {/* 衬线体巨型金箔水印编号（纯装饰内联 SVG，避免低对比度文本告警与字阶污染） */}
            <svg
              aria-hidden="true"
              viewBox="0 0 140 100"
              className="pointer-events-none absolute -top-8 right-0 h-24 w-32 select-none sm:h-28 sm:w-36"
            >
              <text
                x="136"
                y="84"
                textAnchor="end"
                fill="#E5A918"
                fillOpacity="0.11"
                fontFamily="var(--font-serif-editorial)"
                fontSize="88"
                fontWeight="700"
              >
                {String(activeIdx + 1).padStart(2, '0')}
              </text>
            </svg>

            <div className="flex flex-wrap items-center gap-2 text-xs text-[#C8C0B2]">
              <span className="rounded-full border border-[#E5A918]/40 bg-[#E5A918]/15 px-3 py-0.5 font-mono font-semibold text-[#F5C443]">
                {current.category || '精选'}
              </span>
              {current.aspectRatio && (
                <span className="font-mono text-[#E8E2D5]/80">{current.aspectRatio}</span>
              )}
              <span className="opacity-45">·</span>
              <span className="text-[#E8E2D5]/85">
                {current.xAuthorHandle ? `@${current.xAuthorHandle}` : current.authorName}
              </span>
            </div>

            <h2 className="ed-display-serif line-clamp-2 text-2xl font-semibold text-white sm:text-3xl">
              {current.title || '编辑部精选提示词作品'}
            </h2>

            {(current.promptZh || current.promptText) && (
              <div className="rounded-xl border border-white/12 bg-black/40 px-4 py-3">
                <p className="line-clamp-3 font-mono text-xs leading-relaxed text-[#DDD6C8]">
                  {current.promptZh || current.promptText}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onRemix(current)}
                className="group skin-accent-btn relative inline-flex h-10.5 cursor-pointer items-center gap-2 overflow-hidden rounded-full py-1 pr-1.5 pl-4 text-xs font-bold transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
              >
                <span
                  aria-hidden="true"
                  className="ks-cta-glint pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                />
                <SparklesIcon className="relative z-10 size-3.5 shrink-0" />
                <KineticRollText text="一键做同款" className="relative z-10" />
                <span className="relative z-10 flex size-7.5 items-center justify-center rounded-full bg-white/20 text-white transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                  <ArrowUpRightIcon className="size-3.5" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => onOpenDetail(current)}
                className="group inline-flex h-10.5 cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.06] px-4 text-xs font-semibold text-white transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/55 hover:bg-white/[0.12] active:scale-[0.97]"
              >
                <KineticRollText text="细看提示词" />
              </button>

              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => onToggleLike(current)}
                className={cn(
                  'inline-flex h-10.5 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 font-mono text-xs font-semibold tabular-nums transition-colors',
                  current.likedByMe
                    ? 'border-[#D9381E]/60 bg-[#D9381E]/25 text-[#FF8A75]'
                    : 'border-white/15 bg-white/[0.06] text-[#DDD6C8] hover:border-white/35 hover:text-white'
                )}
              >
                <HeartIcon className={cn('size-3.5', current.likedByMe && 'fill-current')} />
                <span>{current.likeCount}</span>
              </motion.button>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  )
}

/* ============================================================================
 * 5. ViewfinderButton & ViewfinderCorners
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
      <motion.span
        aria-hidden="true"
        variants={{
          rest: { x: '-130%', opacity: 0 },
          hover: { x: '130%', opacity: 1 },
          tap: { x: '130%', opacity: 0.4 },
        }}
        transition={{ duration: 0.56, ease: MOTION_EASE_OUT }}
        className={cn(
          'pointer-events-none absolute inset-y-0 -left-1/3 w-2/3 -skew-x-18 bg-gradient-to-r from-transparent to-transparent',
          toneStyle.sheen
        )}
      />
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
        if (!disabled && e.pointerType === 'mouse') playBrassDialTick()
        onPointerEnter?.()
      }}
      onPointerLeave={onPointerLeave}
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
 * 7. EditorialInkPill (Magic UI InteractiveHoverButton × Fancy UnderlineToBackground)
 * 宣纸印泥墨滴扩张交互样式：可作为独立按钮或嵌于 <Link> 内部使用，悬停时朱砂墨滴丝滑晕染铺满胶囊。
 * ============================================================================ */

export function EditorialInkPill({
  label,
  hoverLabel,
  dotClass = 'bg-[#d9381e]',
  hoverTextClass = 'text-white',
  className,
}: {
  label: string
  hoverLabel?: string
  dotClass?: string
  hoverTextClass?: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'group relative inline-flex h-10 cursor-pointer items-center overflow-hidden rounded-full border border-black/14 bg-card px-5 text-xs font-semibold text-foreground transition-colors duration-250 hover:border-[#c42f16] dark:border-white/16 dark:hover:border-[#f5c443]',
        className
      )}
    >
      <span className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full transition-transform duration-320 ease-[var(--ease-out)] group-hover:scale-[44] motion-reduce:transition-none',
            dotClass
          )}
        />
        <span className="inline-block whitespace-nowrap transition-all duration-300 ease-[var(--ease-out)] group-hover:translate-x-10 group-hover:opacity-0 motion-reduce:transform-none motion-reduce:opacity-100">
          {label}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 z-10 flex translate-x-10 items-center justify-center gap-1.5 whitespace-nowrap opacity-0 transition-all duration-300 ease-[var(--ease-out)] group-hover:translate-x-0 group-hover:opacity-100 motion-reduce:hidden',
          hoverTextClass
        )}
      >
        <span>{hoverLabel ?? label}</span>
        <ArrowUpRightIcon className="size-3.5" />
      </span>
    </span>
  )
}

/* ============================================================================
 * 8. VariableProximityText (Fancy Components VariableFontCursorProximity)
 * 复用本地已加载的 Hanken Grotesk Variable (wght 100..900)：鼠标掠过眉标时逐字符高斯平滑变重，
 * 零 React state 重渲染，直写 DOM style；触屏与降动模式下安静静态渲染。
 * ============================================================================ */

export function VariableProximityText({
  text,
  fromWeight = 420,
  toWeight = 820,
  radius = 96,
  className,
}: {
  text: string
  fromWeight?: number
  toWeight?: number
  radius?: number
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const letterRefs = useRef<Array<HTMLSpanElement | null>>([])

  const handlePointerMove = (e: ReactPointerEvent<HTMLSpanElement>) => {
    if (prefersReduced || e.pointerType !== 'mouse') return
    const mx = e.clientX
    const my = e.clientY
    for (const el of letterRefs.current) {
      if (!el) continue
      const rect = el.getBoundingClientRect()
      const cx = rect.left + rect.width * 0.5
      const cy = rect.top + rect.height * 0.5
      const dist = Math.hypot(mx - cx, my - cy)
      const factor = dist < radius ? Math.exp(-((dist / (radius * 0.52)) ** 2)) : 0
      const wght = Math.round(fromWeight + (toWeight - fromWeight) * factor)
      el.style.fontVariationSettings = `'wght' ${wght}`
    }
  }

  const handlePointerLeave = () => {
    if (prefersReduced) return
    for (const el of letterRefs.current) {
      if (el) el.style.fontVariationSettings = `'wght' ${fromWeight}`
    }
  }

  return (
    <span
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      aria-label={text}
      className={cn('inline-flex cursor-default select-none', className)}
    >
      {Array.from(text).map((ch, i) => (
        <span
          key={i}
          aria-hidden="true"
          ref={(node) => {
            letterRefs.current[i] = node
          }}
          style={{ fontVariationSettings: `'wght' ${fromWeight}` }}
          className="inline-block whitespace-pre transition-[font-variation-settings] duration-100 ease-out"
        >
          {ch}
        </span>
      ))}
    </span>
  )
}

/* ============================================================================
 * 9. InkRevealParagraph (SmoothUI ScrollRevealParagraph × Inspora David Whyte)
 * 诗意水墨显影段落：将说明段落拆为自然短句，入场时从淡墨水印渐次润泽为清晰浓墨，
 * 赋予段落画册策展导语的呼吸感。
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
          initial={prefersReduced ? false : { opacity: 0.24, y: 5 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{
            duration: 0.52,
            delay: prefersReduced ? 0 : i * 0.08,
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
 * 10. EditorialTextEffect (Motion Primitives TextEffect 柔焦逐字显影)
 * 逐字从柔焦薄雾（blur + 微位移）中清透浮现，用于画册大标题与页头首入场，
 * 严守 prefers-reduced-motion，且不触发重排。
 * ============================================================================ */

export function EditorialTextEffect({
  text,
  delay = 0,
  stagger = 0.028,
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
    <span aria-label={text} className={cn('inline', className)}>
      {Array.from(text).map((ch, i) => (
        <motion.span
          key={i}
          aria-hidden="true"
          initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }}
          whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{
            duration: 0.42,
            delay: delay + i * stagger,
            ease: MOTION_EASE_OUT,
          }}
          className="inline-block whitespace-pre"
        >
          {ch}
        </motion.span>
      ))}
    </span>
  )
}
