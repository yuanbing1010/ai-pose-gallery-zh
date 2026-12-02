import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArrowRightIcon, SparklesIcon } from 'lucide-react'
import {
  EditorialInkAnnotation,
  InkRevealParagraph,
  KineticRollText,
  VariableProximityText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { CURATED_FORMULA_CASES } from '@/components/home/curatedFormulaCases'
import { MOTION_EASE_OUT, MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playCameraShutter, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

export interface FormulaApplyPayload {
  pose: PoseItem | null
  costume: CostumeItem | null
  portrait: PortraitItem | null
}

export interface FormulaShowcaseStageProps {
  onApplyFormula: (payload: FormulaApplyPayload) => void
}

type ReferenceSlotKey = 'pose' | 'costume' | 'portrait'
type FocusSlot = ReferenceSlotKey | 'wildcard' | null

const WILDCARD_WHISPERS = [
  '某种画风',
  '一处场景',
  '一句灵感',
  '你的想法',
  '一张自传图',
] as const

const FOCUS_WHISPER: Record<Exclude<FocusSlot, null>, { dot: string; text: string }> = {
  pose: { dot: 'bg-[#D9381E]', text: '姿势' },
  costume: { dot: 'bg-[#19857B]', text: '服装' },
  portrait: { dot: 'bg-[#E5A918]', text: '人像' },
  wildcard: { dot: 'bg-[#E5A918]', text: '画风 · 场景 · 任何想法' },
}

export function FormulaShowcaseStage({ onApplyFormula }: FormulaShowcaseStageProps) {
  const prefersReduced = useReducedMotion()
  const sectionRef = useRef<HTMLElement | null>(null)
  const wildcardCardRef = useRef<HTMLButtonElement | null>(null)

  const [activeIndex, setActiveIndex] = useState(0)
  const [hoveredSlot, setHoveredSlot] = useState<FocusSlot>(null)
  const [whisperIndex, setWhisperIndex] = useState(0)
  const [enabledSlots, setEnabledSlots] = useState<Record<ReferenceSlotKey, boolean>>({
    pose: true,
    costume: true,
    portrait: true,
  })

  useEffect(() => {
    if (prefersReduced || hoveredSlot === 'wildcard') return
    let visible = true
    const el = sectionRef.current
    const io =
      el && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              visible = Boolean(entries[0]?.isIntersecting)
            },
            { threshold: 0.1 }
          )
        : null
    if (io && el) io.observe(el)

    const timer = window.setInterval(() => {
      if (visible && !document.hidden) {
        setWhisperIndex((i) => (i + 1) % WILDCARD_WHISPERS.length)
      }
    }, 2600)

    return () => {
      window.clearInterval(timer)
      io?.disconnect()
    }
  }, [prefersReduced, hoveredSlot])

  const current = CURATED_FORMULA_CASES[activeIndex]!
  const poseSrc = referenceImageUrl(poseThumbPath({ ...current.pose, useDepth: false }))
  const costumeSrc = referenceImageUrl(current.costume.缩略图)
  const portraitSrc = referenceImageUrl(current.portrait.缩略图)

  const enabledCount =
    Number(enabledSlots.pose) + Number(enabledSlots.costume) + Number(enabledSlots.portrait)

  const handleSelectCase = (idx: number) => {
    if (idx === activeIndex) return
    playMechanicalSwitch(1.04)
    setActiveIndex(idx)
    setEnabledSlots({ pose: true, costume: true, portrait: true })
  }

  const handleToggleSlot = (slot: ReferenceSlotKey) => {
    playBrassDialTick()
    setEnabledSlots((prev) => ({ ...prev, [slot]: !prev[slot] }))
  }

  const handleApplyCurrent = () => {
    playCameraShutter()
    onApplyFormula({
      pose: enabledSlots.pose ? current.pose : null,
      costume: enabledSlots.costume ? current.costume : null,
      portrait: enabledSlots.portrait ? current.portrait : null,
    })
  }

  const handleWildcardMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (prefersReduced || e.pointerType !== 'mouse') return
    const el = wildcardCardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const rx = ((e.clientX - rect.left) / rect.width) * 100
    const ry = ((e.clientY - rect.top) / rect.height) * 100
    el.style.setProperty('--mx', `${rx.toFixed(1)}%`)
    el.style.setProperty('--my', `${ry.toFixed(1)}%`)
  }

  const cards = [
    {
      slot: 'pose' as const,
      label: '姿势',
      dotClass: 'bg-[#D9381E]',
      src: poseSrc,
      alt: current.pose.姿势名称,
      contain: true,
      matBg: 'bg-[#f6f4ee] dark:bg-[#ece9e1]',
      restRotate: -2.1,
      offsetClass: 'sm:translate-y-0',
    },
    {
      slot: 'costume' as const,
      label: '服装',
      dotClass: 'bg-[#19857B]',
      src: costumeSrc,
      alt: current.costume.服装名称,
      contain: true,
      matBg: 'bg-[#eae7e1] dark:bg-[#23211d]',
      restRotate: 1.5,
      offsetClass: 'sm:translate-y-4',
    },
    {
      slot: 'portrait' as const,
      label: '人像',
      dotClass: 'bg-[#E5A918]',
      src: portraitSrc,
      alt: current.portrait.标题,
      contain: false,
      matBg: 'bg-[#e8e5dd] dark:bg-[#1e1d1a]',
      restRotate: -1.3,
      offsetClass: 'sm:translate-y-1',
    },
  ] as const

  const activeTokens = [
    enabledSlots.pose ? '姿势' : null,
    enabledSlots.costume ? '服装' : null,
    enabledSlots.portrait ? '人像' : null,
  ].filter(Boolean) as string[]

  const ctaLabel =
    enabledCount === 0
      ? '直接填上「？」自由开画'
      : enabledCount === 3
        ? '带上这组去填「？」'
        : `只带${activeTokens.join(' + ')}去填「？」`

  return (
    <section
      ref={sectionRef}
      className="relative mx-auto w-full max-w-[1380px] border-t border-border/60 px-4 py-20 sm:px-6 lg:px-10 lg:py-28"
    >
      {/* 极柔暗房台面暖金微晕 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 -z-10 h-[520px] -translate-y-1/2 bg-[radial-gradient(60%_56%_at_58%_50%,rgba(229,169,24,0.08),transparent_72%)]"
      />

      <div className="mb-10 flex flex-wrap items-end justify-between gap-6 lg:mb-14">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="ed-oval-stamp text-[#855B00] dark:text-[#F5C443]">NO. 01</span>
            <VariableProximityText
              text="REFERENCE + ?"
              className="text-xs tracking-[0.12em] text-muted-foreground"
            />
          </div>
          <h2 className="ed-display-serif text-3xl text-foreground sm:text-[44px] lg:text-[48px]">
            参考相加 +
            <EditorialInkAnnotation variant="kinpaku-mark" className="mx-1.5">
              ？
            </EditorialInkAnnotation>
            = 成品。
          </h2>
          <InkRevealParagraph
            className="max-w-xl text-sm text-muted-foreground sm:text-base"
            segments={['自由加减参考项，', '或只留一个「？」直接显影。']}
          />
        </div>

        {/* 右上角：统一分段胶囊切换三套实拍案例 */}
        <div
          role="tablist"
          aria-label="切换实拍成品案例"
          className="inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-card/80 p-1 shadow-[inset_0_1px_2px_rgba(20,18,14,0.05)] backdrop-blur-sm dark:border-white/12 dark:bg-white/[0.04]"
        >
          {CURATED_FORMULA_CASES.map((item, idx) => {
            const active = idx === activeIndex
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectCase(idx)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-[background-color,color] duration-200',
                  active
                    ? 'bg-[#121110] text-[#fafafa] shadow-sm dark:bg-[#E5A918] dark:text-[#121110]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span className="font-mono font-semibold">{item.indexLabel}</span>
                <span>{item.title}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* 主视觉等式：左侧 [3 张可选参考 + 1 张黑曜石金箔未知「？」卡] — 中央黄铜「=」— 右侧大幅实拍成片 */}
      <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,1.28fr)_54px_minmax(0,0.86fr)] lg:gap-4">
        <div className="flex flex-col">
          <div className="relative grid grid-cols-2 items-center gap-x-6 gap-y-6 sm:grid-cols-4 sm:gap-x-7 sm:pb-8 lg:gap-x-8">
            {cards.map((card, i) => {
              const isEnabled = enabledSlots[card.slot]
              const isHovered = hoveredSlot === card.slot
              const isDimmed = (hoveredSlot !== null && !isHovered) || !isEnabled

              return (
                <div key={card.slot} className={cn('relative flex items-center', card.offsetClass)}>
                  {i > 0 && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute -left-3.5 z-20 hidden size-6 -translate-x-1/2 items-center justify-center rounded-full border bg-card/90 font-mono text-sm font-medium shadow-xs transition-[opacity,border-color,color] duration-200 select-none sm:inline-flex lg:-left-4',
                        isEnabled
                          ? 'border-[#C79326]/40 text-[#855B00] dark:border-[#E5A918]/40 dark:bg-[#1c1a15] dark:text-[#F5C443]'
                          : 'border-border/50 text-muted-foreground/35'
                      )}
                    >
                      +
                    </span>
                  )}

                  <motion.button
                    type="button"
                    aria-pressed={isEnabled}
                    aria-label={`${card.label}：${isEnabled ? '已加入公式，点击移出' : '已移出公式，点击加回'}`}
                    initial={false}
                    animate={
                      prefersReduced
                        ? { opacity: !isEnabled ? 0.38 : isDimmed ? 0.7 : 1 }
                        : {
                            rotate: isHovered ? 0 : isEnabled ? card.restRotate : card.restRotate * 1.35,
                            y: isHovered ? -11 : isEnabled ? 0 : 8,
                            scale: isHovered ? 1.045 : isEnabled ? 1 : 0.94,
                            opacity: !isEnabled ? 0.42 : isDimmed ? 0.68 : 1,
                          }
                    }
                    transition={MOTION_SPRING_TACTILE}
                    onMouseEnter={() => {
                      setHoveredSlot(card.slot)
                      playBrassDialTick()
                    }}
                    onMouseLeave={() => setHoveredSlot((cur) => (cur === card.slot ? null : cur))}
                    onClick={() => handleToggleSlot(card.slot)}
                    className={cn(
                      'group relative w-full cursor-pointer rounded-[16px] border bg-[#ffffff] p-1.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_6px_0_rgba(20,18,14,0.06),0_22px_44px_-16px_rgba(20,18,14,0.22)] focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none dark:bg-[#1e1d1a] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_6px_0_rgba(0,0,0,0.45),0_24px_48px_-14px_rgba(0,0,0,0.7)]',
                      isEnabled
                        ? 'border-black/10 dark:border-white/12'
                        : 'border-dashed border-border dark:border-white/15',
                      isHovered && 'z-30 border-[#C79326]/80 dark:border-[#E5A918]/80'
                    )}
                  >
                    <div
                      className={cn(
                        'relative aspect-[3/4] overflow-hidden rounded-[10px]',
                        card.matBg
                      )}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.img
                          key={`${current.id}-${card.slot}`}
                          src={card.src}
                          alt={card.alt}
                          loading="eager"
                          decoding="async"
                          initial={prefersReduced ? false : { opacity: 0.25, scale: 1.03 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={prefersReduced ? undefined : { opacity: 0.2 }}
                          transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                          className={cn(
                            'size-full transition-[filter] duration-200',
                            card.contain ? 'object-contain p-1.5' : 'object-cover object-top',
                            !isEnabled && 'grayscale-[0.75]'
                          )}
                        />
                      </AnimatePresence>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-1 px-1 pb-0.5 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                        <span
                          className={cn(
                            'size-1.5 rounded-full transition-opacity',
                            isEnabled ? card.dotClass : 'bg-muted-foreground/45'
                          )}
                        />
                        <span>{card.label}</span>
                      </span>
                      <span className="font-mono text-muted-foreground/80">
                        {isEnabled ? `0${i + 1}` : '已移出'}
                      </span>
                    </div>
                  </motion.button>
                </div>
              )
            })}

            {/* 第 4 格：黑曜石金箔「？」未知暗匣 */}
            <div className="relative flex items-center sm:translate-y-5">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -left-3.5 z-20 hidden size-6 -translate-x-1/2 items-center justify-center rounded-full border border-[#C79326]/55 bg-card/95 font-mono text-sm font-semibold text-[#855B00] shadow-xs select-none sm:inline-flex lg:-left-4 dark:border-[#E5A918]/55 dark:bg-[#1c1a15] dark:text-[#F5C443]"
              >
                +
              </span>

              <motion.button
                ref={wildcardCardRef}
                type="button"
                aria-label="填上你的未知灵感，直接进入创作台"
                initial={false}
                animate={
                  prefersReduced
                    ? undefined
                    : {
                        rotate: hoveredSlot === 'wildcard' ? 0 : 2.1,
                        y: hoveredSlot === 'wildcard' ? -13 : 0,
                        scale: hoveredSlot === 'wildcard' ? 1.06 : 1.01,
                      }
                }
                transition={MOTION_SPRING_TACTILE}
                onPointerMove={handleWildcardMove}
                onMouseEnter={() => {
                  setHoveredSlot('wildcard')
                  playBrassDialTick()
                }}
                onMouseLeave={() => setHoveredSlot((cur) => (cur === 'wildcard' ? null : cur))}
                onClick={handleApplyCurrent}
                style={
                  {
                    '--mx': '50%',
                    '--my': '42%',
                  } as React.CSSProperties
                }
                className={cn(
                  'group relative w-full cursor-pointer rounded-[16px] border border-[#E5A918]/65 bg-gradient-to-b from-[#25221c] via-[#161512] to-[#0f0e0c] p-1.5 text-left text-[#fafafa] shadow-[inset_0_1px_0_rgba(245,196,67,0.22),0_8px_0_rgba(18,16,12,0.28),0_26px_54px_-16px_rgba(18,16,12,0.48)] focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none dark:border-[#F5C443]/60 dark:shadow-[inset_0_1px_0_rgba(245,196,67,0.22),0_8px_0_rgba(0,0,0,0.6),0_28px_58px_-14px_rgba(0,0,0,0.85)]',
                  hoveredSlot === 'wildcard' && 'z-30 border-[#F5C443]'
                )}
              >
                <div className="relative flex aspect-[3/4] flex-col items-center justify-between overflow-hidden rounded-[10px] border border-[#E5A918]/30 bg-[#12110e] px-2.5 py-3">
                  <span
                    aria-hidden="true"
                    style={{
                      background:
                        'radial-gradient(150px circle at var(--mx) var(--my), rgba(229,169,24,0.32), transparent 70%)',
                    }}
                    className="pointer-events-none absolute inset-0 transition-opacity duration-300"
                  />

                  {/* 精密暗房光圈细环 */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 160 210"
                    className="pointer-events-none absolute inset-0 size-full opacity-45 transition-opacity duration-300 group-hover:opacity-85"
                  >
                    <circle
                      cx="80"
                      cy="98"
                      r="56"
                      fill="none"
                      stroke="#E5A918"
                      strokeWidth="0.7"
                      strokeDasharray="3 4"
                    />
                    <circle
                      cx="80"
                      cy="98"
                      r="38"
                      fill="none"
                      stroke="#F5C443"
                      strokeWidth="0.5"
                      opacity="0.6"
                    />
                    <line x1="80" y1="24" x2="80" y2="36" stroke="#E5A918" strokeWidth="0.75" />
                    <line x1="80" y1="160" x2="80" y2="172" stroke="#E5A918" strokeWidth="0.75" />
                    <line x1="16" y1="98" x2="28" y2="98" stroke="#E5A918" strokeWidth="0.75" />
                    <line x1="132" y1="98" x2="144" y2="98" stroke="#E5A918" strokeWidth="0.75" />
                  </svg>

                  <div className="relative z-10 flex w-full items-center justify-between text-xs">
                    <span className="font-mono tracking-[0.12em] text-[#F5C443]/85">OPEN</span>
                    <SparklesIcon className="size-3.5 text-[#E5A918]" />
                  </div>

                  {/* 中央雕塑感宋体完整大问号（带高亮微光） */}
                  <div className="relative z-10 flex flex-col items-center justify-center">
                    <span className="font-editorial-serif text-[66px] leading-none text-[#F5C443] drop-shadow-[0_6px_22px_rgba(229,169,24,0.36)] transition-transform duration-300 select-none group-hover:scale-108 sm:text-[72px]">
                      ？
                    </span>
                  </div>

                  <div className="relative z-10 flex h-6 w-full items-center justify-center overflow-hidden">
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.span
                        key={WILDCARD_WHISPERS[whisperIndex]}
                        initial={prefersReduced ? false : { opacity: 0, y: 7 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReduced ? undefined : { opacity: 0, y: -7 }}
                        transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                        className="rounded-full border border-[#E5A918]/35 bg-[#1a1814]/88 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-[#f5e7c2]"
                      >
                        {WILDCARD_WHISPERS[whisperIndex]}
                      </motion.span>
                    </AnimatePresence>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between px-1 pb-0.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#F5C443]">
                    <span className="size-1.5 rounded-full bg-[#E5A918]" />
                    <span>你的「？」</span>
                  </span>
                  <span className="font-mono text-[#a6a199]">∞</span>
                </div>
              </motion.button>
            </div>
          </div>

          {/* 极简实时加法公式条 */}
          <div className="mt-5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {activeTokens.map((tok) => (
              <span key={tok} className="inline-flex items-center gap-1.5">
                <span className="rounded-full border border-border/70 bg-secondary/75 px-2.5 py-0.5 font-medium text-foreground">
                  {tok}
                </span>
                <span className="font-mono font-semibold text-[#855B00] dark:text-[#F5C443]">+</span>
              </span>
            ))}
            <span className="rounded-full border border-[#C79326]/55 bg-[#E5A918]/14 px-2.5 py-0.5 font-semibold text-[#855B00] dark:text-[#F5C443]">
              ？
            </span>
          </div>
        </div>

        {/* 中央黄铜等号连接器 */}
        <div className="flex items-center justify-center lg:flex-col">
          <span
            aria-hidden="true"
            className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-[#C79326]/55 lg:h-28 lg:w-px lg:flex-none lg:bg-gradient-to-b"
          />
          <span
            aria-hidden="true"
            className="mx-4 flex size-11 shrink-0 items-center justify-center rounded-full border border-[#C79326]/55 bg-card font-mono text-xl font-light text-[#855B00] shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_8px_22px_-8px_rgba(20,18,14,0.2)] lg:mx-0 lg:my-4 dark:border-[#E5A918]/50 dark:bg-[#1c1a15] dark:text-[#F5C443] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_10px_24px_-8px_rgba(0,0,0,0.65)]"
          >
            =
          </span>
          <span
            aria-hidden="true"
            className="h-px flex-1 bg-gradient-to-r from-[#C79326]/55 via-border to-transparent lg:h-28 lg:w-px lg:flex-none lg:bg-gradient-to-b"
          />
        </div>

        {/* 右侧：2:3 完整构图展览级真实成片 */}
        <div className="mx-auto w-full max-w-[400px] lg:max-w-none">
          <div className="relative overflow-hidden rounded-[22px] border border-black/10 bg-[#ffffff] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_10px_0_rgba(20,18,14,0.06),0_34px_80px_-22px_rgba(18,17,14,0.34)] dark:border-white/12 dark:bg-[#1a1916] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_0_rgba(0,0,0,0.45),0_38px_84px_-18px_rgba(0,0,0,0.78)]">
            <div className="relative aspect-[2/3] overflow-hidden rounded-[14px] bg-[#161513]">
              <AnimatePresence mode="wait" initial={false}>
                <motion.img
                  key={current.id}
                  src={current.resultImage}
                  alt={`${current.title} — 真实合成成品`}
                  loading="eager"
                  decoding="async"
                  initial={prefersReduced ? false : { opacity: 0.2, scale: 1.02 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={prefersReduced ? undefined : { opacity: 0.2 }}
                  transition={{ duration: 0.28, ease: MOTION_EASE_OUT }}
                  className="size-full object-cover object-center"
                />
              </AnimatePresence>

              <AnimatePresence>
                {hoveredSlot && (
                  <motion.div
                    key={hoveredSlot}
                    initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? undefined : { opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                    className="pointer-events-none absolute top-3.5 left-3.5 inline-flex items-center gap-2 rounded-full bg-[#121110]/82 px-3 py-1.5 text-xs font-medium text-[#fafafa] ring-1 ring-white/15 backdrop-blur-md"
                  >
                    <span className={cn('size-1.5 rounded-full', FOCUS_WHISPER[hoveredSlot].dot)} />
                    <span>{FOCUS_WHISPER[hoveredSlot].text}</span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 px-1.5 pb-1">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-mono font-semibold text-[#855B00] dark:text-[#F5C443]">
                    {current.indexLabel} / 0{CURATED_FORMULA_CASES.length}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>实拍成片</span>
                </div>
                <div className="mt-0.5 truncate font-editorial-serif text-base font-semibold text-foreground">
                  {current.title}
                </div>
              </div>

              <ViewfinderButton
                tone="vermilion"
                size="sm"
                foley="none"
                onClick={handleApplyCurrent}
              >
                <KineticRollText text={ctaLabel} />
                <ArrowRightIcon className="size-3.5" />
              </ViewfinderButton>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
