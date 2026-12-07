import { Fragment, memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import { ArrowUpRightIcon, EqualIcon, ImageOffIcon, PlusIcon } from 'lucide-react'
import {
  CURATED_FORMULA_CASES,
  type CuratedFormulaCase,
} from '@/components/home/curatedFormulaCases'
import {
  KineticRollText,
  ViewfinderCorners,
} from '@/components/motion/SignatureBlocks'
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_CRISP,
  MOTION_SPRING_SCROLL,
} from '@/lib/motionTokens'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playCameraShutter, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface GoldenThreadTheaterProps {
  onApplyTheaterRecipe?: (item: CuratedFormulaCase) => void
}

interface PlateSpec {
  id: 'pose' | 'costume' | 'portrait' | 'wildcard'
  label: string
  to: '/poses' | '/costumes' | '/portraits' | '/gallery'
  src: string | null
  contain: boolean
  dotClass: string
}

function buildCasePlates(item: CuratedFormulaCase): readonly PlateSpec[] {
  return [
    {
      id: 'pose',
      label: '姿势',
      to: '/poses',
      src: referenceImageUrl(poseThumbPath({ ...item.pose, useDepth: false })),
      contain: true,
      dotClass: 'bg-[#D9381E]',
    },
    {
      id: 'costume',
      label: '服装',
      to: '/costumes',
      src: referenceImageUrl(item.costume.缩略图),
      contain: true,
      dotClass: 'bg-[#19857B]',
    },
    {
      id: 'portrait',
      label: '人像',
      to: '/portraits',
      src: referenceImageUrl(item.portrait.缩略图),
      contain: false,
      dotClass: 'bg-[#C78F00] dark:bg-[#E5A918]',
    },
    {
      id: 'wildcard',
      label: '自由灵感',
      to: '/gallery',
      src: null,
      contain: false,
      dotClass: 'bg-foreground/55',
    },
  ] as const
}

function PlateMotionImage({
  src,
  alt,
  contain,
}: {
  src: string
  alt: string
  contain: boolean
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-muted p-3 text-center text-muted-foreground">
        <ImageOffIcon className="size-5 opacity-60" />
        <span className="text-xs font-medium">{alt}</span>
      </div>
    )
  }
  return (
    <motion.img
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
      className={cn(
        'size-full select-none transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none',
        contain
          ? 'object-contain p-2 dark:brightness-[0.88] dark:contrast-[1.04]'
          : 'object-cover object-top'
      )}
    />
  )
}

function ResultMotionImage({
  src,
  alt,
}: {
  src: string
  alt: string
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-4 text-center text-muted-foreground">
        <ImageOffIcon className="size-6 opacity-60" />
        <span className="text-xs font-medium">{alt}</span>
      </div>
    )
  }
  return (
    <motion.img
      src={src}
      alt={alt}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      initial={{ opacity: 0, scale: 1.03 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.99 }}
      transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
      className="size-full object-cover object-top select-none"
    />
  )
}

function ReferencePlateCard({
  plate,
  caseId,
  className,
}: {
  plate: PlateSpec
  caseId: string
  className?: string
}) {
  return (
    <Link
      to={plate.to}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') playBrassDialTick()
      }}
      onClick={() => playMechanicalSwitch(1.04)}
      className={cn(
        'group block overflow-hidden rounded-[18px] bg-card p-2 shadow-[0px_0px_0px_1px_rgba(0,0,0,0.06),0px_1px_1px_-0.5px_rgba(0,0,0,0.06),0px_3px_3px_-1.5px_rgba(0,0,0,0.06),0px_6px_6px_-3px_rgba(0,0,0,0.06),0px_12px_12px_-6px_rgba(0,0,0,0.06)] transition-[transform,box-shadow] duration-200 ease-[var(--ease-out)] hover:-translate-y-1 dark:bg-[#191815] dark:ring-1 dark:ring-white/10 dark:shadow-[0_18px_40px_-16px_rgba(0,0,0,0.65)] dark:hover:ring-[#E5A918]/45',
        className
      )}
    >
      <div
        className={cn(
          'relative aspect-[3/4] overflow-hidden rounded-[12px]',
          plate.src
            ? plate.contain
              ? 'bg-[#F5F2EB] dark:bg-[#CCC7BC]'
              : 'bg-muted'
            : 'bg-gradient-to-br from-[#F3EFE6] via-[#EAE3D4] to-[#E2D6BF] dark:from-[#231F18] dark:via-[#1B1813] dark:to-[#292216]'
        )}
      >
        {plate.src ? (
          <AnimatePresence mode="wait" initial={false}>
            <PlateMotionImage
              key={`${caseId}-${plate.id}-${plate.src}`}
              src={plate.src}
              alt={plate.label}
              contain={plate.contain}
            />
          </AnimatePresence>
        ) : (
          <div className="flex size-full flex-col items-center justify-center p-3 text-center">
            <span className="font-editorial-serif text-5xl font-semibold text-[#9A6B00] transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-110 motion-reduce:transform-none dark:text-[#F5C443]">
              ?
            </span>
            <span className="mt-2 text-xs text-muted-foreground">逛画廊找灵感</span>
          </div>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-1.5 px-1 pb-0.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
          <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', plate.dotClass)} />
          <span>{plate.label}</span>
        </span>
        <ArrowUpRightIcon className="size-3.5 text-muted-foreground transition-[transform,color] duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
      </div>
    </Link>
  )
}

function CaseSwitcher({
  activeIdx,
  onChange,
}: {
  activeIdx: number
  onChange: (idx: number) => void
}) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const total = CURATED_FORMULA_CASES.length

  const selectTab = (nextIdx: number, focusTab = false) => {
    const normalized = ((nextIdx % total) + total) % total
    if (normalized !== activeIdx) {
      playBrassDialTick()
      onChange(normalized)
    }
    if (focusTab) {
      tabRefs.current[normalized]?.focus()
    }
  }

  return (
    <div
      role="tablist"
      aria-label="切换实拍案例"
      className="ks-recess inline-flex items-center gap-1 rounded-full p-1"
    >
      {CURATED_FORMULA_CASES.map((item, idx) => {
        const active = idx === activeIdx
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[idx] = el
            }}
            id={`theater-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls="theater-case-panel"
            tabIndex={active ? 0 : -1}
            onClick={() => selectTab(idx)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault()
                selectTab(idx + 1, true)
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault()
                selectTab(idx - 1, true)
              } else if (e.key === 'Home') {
                e.preventDefault()
                selectTab(0, true)
              } else if (e.key === 'End') {
                e.preventDefault()
                selectTab(total - 1, true)
              }
            }}
            className={cn(
              'relative inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-xs whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none',
              active
                ? 'font-semibold text-background dark:text-[#F5C443]'
                : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {active && (
              <motion.span
                layoutId="home-convergence-case-pill"
                transition={MOTION_SPRING_CRISP}
                className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-xs dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
              />
            )}
            <span className="relative z-10">{item.title}</span>
          </button>
        )
      })}
    </div>
  )
}

function ResultArtworkFrame({
  activeCase,
  plates,
  showConvergenceLabel = true,
}: {
  activeCase: CuratedFormulaCase
  plates: readonly PlateSpec[]
  showConvergenceLabel?: boolean
}) {
  return (
    <div className="w-full overflow-hidden rounded-[22px] bg-card p-2.5 shadow-[0_2.8px_2.2px_rgba(0,0,0,0.03),0_6.7px_5.3px_rgba(0,0,0,0.044),0_12.5px_10px_rgba(0,0,0,0.055),0_22.3px_17.9px_rgba(0,0,0,0.068),0_41.8px_33.4px_rgba(0,0,0,0.08)] ring-1 ring-[#C79326]/35 dark:bg-[#191815] dark:ring-[#E5A918]/35 dark:shadow-[0_28px_68px_-18px_rgba(0,0,0,0.82)]">
      <div className="relative aspect-[3/4] overflow-hidden rounded-[14px] bg-muted">
        <AnimatePresence mode="wait" initial={false}>
          <ResultMotionImage
            key={`${activeCase.id}-${activeCase.resultImage}`}
            src={activeCase.resultImage}
            alt={activeCase.title}
          />
        </AnimatePresence>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 px-1.5">
        <span className="inline-flex items-center gap-1" aria-hidden="true">
          {plates.map((plate) => (
            <span
              key={plate.id}
              className={cn('size-1.5 rounded-full', plate.dotClass)}
            />
          ))}
        </span>
        <span className="truncate text-xs font-semibold text-foreground">
          {activeCase.title}
        </span>
        {showConvergenceLabel ? (
          <span className="shrink-0 text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
            合流成片
          </span>
        ) : (
          <span aria-hidden="true" className="w-9 shrink-0" />
        )}
      </div>
    </div>
  )
}

function ApplyRecipeButton({
  activeCase,
  prefersReduced,
  onApplyTheaterRecipe,
}: {
  activeCase: CuratedFormulaCase
  prefersReduced: boolean | null
  onApplyTheaterRecipe?: (item: CuratedFormulaCase) => void
}) {
  if (!onApplyTheaterRecipe) return null
  return (
    <motion.div
      whileHover={prefersReduced ? undefined : 'hover'}
      whileTap={prefersReduced ? undefined : { scale: 0.97 }}
      initial="rest"
      className="inline-flex"
    >
      <button
        type="button"
        onClick={() => {
          playCameraShutter()
          onApplyTheaterRecipe(activeCase)
        }}
        className="ed-viewfinder-clip group relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-semibold text-background shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(18,17,16,0.38)] transition-opacity hover:opacity-90"
      >
        <ViewfinderCorners tone="obsidian" />
        <KineticRollText text="带上这组去创作" className="relative z-10" />
        <ArrowUpRightIcon className="relative z-10 size-3.5" />
      </button>
    </motion.div>
  )
}

function StaticMuseumComposition({
  activeCase,
  plates,
  prefersReduced,
  onApplyTheaterRecipe,
}: {
  activeCase: CuratedFormulaCase
  plates: readonly PlateSpec[]
  prefersReduced: boolean | null
  onApplyTheaterRecipe?: (item: CuratedFormulaCase) => void
}) {
  return (
    <div className="mx-auto w-full max-w-[1476px] px-3 sm:px-5 lg:px-7">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {plates.map((plate) => (
          <ReferencePlateCard key={plate.id} plate={plate} caseId={activeCase.id} />
        ))}
      </div>

      <div className="my-6 flex items-center justify-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border/70" />
        <span className="inline-flex items-center gap-2 font-semibold text-foreground">
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-full bg-foreground text-background shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_18px_-8px_rgba(18,17,16,0.4)]"
          >
            <EqualIcon className="size-4" strokeWidth={2.5} />
          </span>
          <span>合流成片</span>
        </span>
        <span className="h-px flex-1 bg-border/70" />
      </div>

      <div className="mx-auto flex max-w-[330px] flex-col items-center">
        <ResultArtworkFrame
          activeCase={activeCase}
          plates={plates}
          showConvergenceLabel={false}
        />
        <div className="mt-5">
          <ApplyRecipeButton
            activeCase={activeCase}
            prefersReduced={prefersReduced}
            onApplyTheaterRecipe={onApplyTheaterRecipe}
          />
        </div>
      </div>
    </div>
  )
}

function DesktopFormulaFlow({
  trackRef,
  activeCase,
  plates,
  onApplyTheaterRecipe,
}: {
  trackRef: RefObject<HTMLElement | null>
  activeCase: CuratedFormulaCase
  plates: ReturnType<typeof buildCasePlates>
  onApplyTheaterRecipe?: (item: CuratedFormulaCase) => void
}) {
  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start end', 'end start'],
  })
  const smoothScroll = useSpring(scrollYProgress, MOTION_SPRING_SCROLL)

  // 从左到右视觉公式流：4 张参考要素相加随滚轻盈收束，右侧实拍成片稳步浮起定格
  const inputsX = useTransform(smoothScroll, [0.12, 0.48], [-18, 0])
  const inputsY = useTransform(smoothScroll, [0.12, 0.48], [14, 0])
  const equalsOpacity = useTransform(smoothScroll, [0.16, 0.46], [0.3, 1])
  const equalsScale = useTransform(smoothScroll, [0.16, 0.46], [0.86, 1])
  const heroScale = useTransform(smoothScroll, [0.16, 0.52], [0.94, 1])
  const heroY = useTransform(smoothScroll, [0.16, 0.52], [22, 0])

  return (
    <div className="mx-auto grid w-full max-w-[1476px] grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(244px,304px)] items-center gap-x-1.5 px-3 pt-2 pb-4 sm:px-5 lg:px-7 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(280px,336px)] xl:gap-x-2.5">
      {plates.map((plate, idx) => (
        <Fragment key={plate.id}>
          <motion.div style={{ x: inputsX, y: inputsY }}>
            <ReferencePlateCard plate={plate} caseId={activeCase.id} />
          </motion.div>

          {idx < plates.length - 1 && (
            <motion.div
              aria-hidden="true"
              style={{ x: inputsX, y: inputsY }}
              className="flex shrink-0 items-center justify-center"
            >
              <span className="flex size-7 select-none items-center justify-center rounded-full border border-border/80 bg-card/95 text-foreground/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.7),0_4px_12px_-4px_rgba(24,20,14,0.16)] xl:size-8 dark:border-white/15 dark:bg-[#1f1c17] dark:text-[#F5C443]/90 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_6px_14px_-4px_rgba(0,0,0,0.45)]">
                <PlusIcon className="size-3.5 xl:size-4" strokeWidth={2.4} />
              </span>
            </motion.div>
          )}
        </Fragment>
      ))}

      <motion.div
        aria-hidden="true"
        style={{ opacity: equalsOpacity, scale: equalsScale }}
        className="flex items-center justify-center px-1 xl:px-1.5"
      >
        <span className="flex size-10 shrink-0 select-none items-center justify-center rounded-full bg-foreground text-background shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_12px_26px_-10px_rgba(18,17,16,0.45)] xl:size-12 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_12px_26px_-10px_rgba(0,0,0,0.55)]">
          <EqualIcon className="size-5 xl:size-6" strokeWidth={2.5} />
        </span>
      </motion.div>

      <motion.div style={{ scale: heroScale, y: heroY }}>
        <ResultArtworkFrame activeCase={activeCase} plates={plates} />
      </motion.div>

      <div className="col-start-9 mt-5 flex justify-center">
        <ApplyRecipeButton
          activeCase={activeCase}
          prefersReduced={false}
          onApplyTheaterRecipe={onApplyTheaterRecipe}
        />
      </div>
    </div>
  )
}

export const GoldenThreadTheater = memo(function GoldenThreadTheater({
  onApplyTheaterRecipe,
}: GoldenThreadTheaterProps) {
  const prefersReduced = useReducedMotion()
  const trackRef = useRef<HTMLElement | null>(null)
  const [caseIdx, setCaseIdx] = useState(0)
  const [isDesktopLg, setIsDesktopLg] = useState(() =>
    typeof window === 'undefined' ? true : window.matchMedia('(min-width: 1024px)').matches
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const sync = () => setIsDesktopLg(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const activeCase = CURATED_FORMULA_CASES[caseIdx] ?? CURATED_FORMULA_CASES[0]!
  const plates = useMemo(() => buildCasePlates(activeCase), [activeCase])

  return (
    <section ref={trackRef} className="relative w-full border-t border-border/60 py-14 lg:py-20">
      {/* 区块页头：与首页前几屏保持统一暖纸排版 + 右侧实拍案例切换 */}
      <div className="mx-auto mb-10 flex w-full max-w-[1476px] flex-wrap items-end justify-between gap-4 px-3 sm:px-5 lg:px-7">
        <div>
          <h2 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            参考合流，一镜成片。
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            姿势、服装、人像与任意灵感相加，直接合成完整成图。
          </p>
        </div>

        <CaseSwitcher activeIdx={caseIdx} onChange={setCaseIdx} />
      </div>

      {/* 手机/平板或减弱动效偏好：仅渲染静态布局，完全不注册 useScroll/useSpring 监听 */}
      <div
        role="tabpanel"
        id="theater-case-panel"
        aria-labelledby={`theater-tab-${activeCase.id}`}
      >
        {prefersReduced || !isDesktopLg ? (
          <StaticMuseumComposition
            activeCase={activeCase}
            plates={plates}
            prefersReduced={prefersReduced}
            onApplyTheaterRecipe={onApplyTheaterRecipe}
          />
        ) : (
          <DesktopFormulaFlow
            trackRef={trackRef}
            activeCase={activeCase}
            plates={plates}
            onApplyTheaterRecipe={onApplyTheaterRecipe}
          />
        )}
      </div>
    </section>
  )
})
