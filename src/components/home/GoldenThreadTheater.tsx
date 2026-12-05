import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import { ArrowDownIcon, ArrowUpRightIcon } from 'lucide-react'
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
            <motion.img
              key={`${caseId}-${plate.id}`}
              src={plate.src}
              alt={plate.label}
              loading="lazy"
              draggable={false}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
              className={cn(
                'size-full select-none transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none',
                plate.contain
                  ? 'object-contain p-2 dark:brightness-[0.88] dark:contrast-[1.04]'
                  : 'object-cover object-top'
              )}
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
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) {
                playBrassDialTick()
                onChange(idx)
              }
            }}
            className={cn(
              'relative inline-flex h-8 cursor-pointer items-center rounded-full px-3.5 text-xs whitespace-nowrap transition-colors',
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

function ResultShowcaseCard({
  activeCase,
  prefersReduced,
  onApplyTheaterRecipe,
}: {
  activeCase: CuratedFormulaCase
  prefersReduced: boolean | null
  onApplyTheaterRecipe?: (item: CuratedFormulaCase) => void
}) {
  return (
    <div className="flex flex-col items-center">
      <div className="w-full overflow-hidden rounded-[22px] bg-card p-2.5 shadow-[0_2.8px_2.2px_rgba(0,0,0,0.03),0_6.7px_5.3px_rgba(0,0,0,0.044),0_12.5px_10px_rgba(0,0,0,0.055),0_22.3px_17.9px_rgba(0,0,0,0.068),0_41.8px_33.4px_rgba(0,0,0,0.08)] ring-1 ring-[#C79326]/35 dark:bg-[#191815] dark:ring-[#E5A918]/35 dark:shadow-[0_28px_68px_-18px_rgba(0,0,0,0.82)]">
        <div className="relative aspect-[3/4] overflow-hidden rounded-[14px] bg-muted">
          <AnimatePresence mode="wait" initial={false}>
            <motion.img
              key={activeCase.id}
              src={activeCase.resultImage}
              alt={activeCase.title}
              loading="lazy"
              draggable={false}
              initial={{ opacity: 0, scale: 1.03 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.99 }}
              transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
              className="size-full object-cover object-top select-none"
            />
          </AnimatePresence>
        </div>
        <div className="mt-2.5 px-1 text-center text-xs font-semibold text-foreground">
          {activeCase.title}
        </div>
      </div>

      {onApplyTheaterRecipe && (
        <motion.div
          whileHover={prefersReduced ? undefined : 'hover'}
          whileTap={prefersReduced ? undefined : { scale: 0.97 }}
          initial="rest"
          className="mt-5 inline-flex"
        >
          <button
            type="button"
            onClick={() => {
              playCameraShutter()
              onApplyTheaterRecipe(activeCase)
            }}
            className="ed-viewfinder-clip group relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-[#121110] px-5 text-xs font-semibold text-[#fafafa] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(18,17,16,0.38)] transition-colors hover:bg-[#23211d] dark:bg-[#f6f4f0] dark:text-[#121110] dark:hover:bg-white"
          >
            <ViewfinderCorners tone="obsidian" />
            <KineticRollText text="带上这组去创作" className="relative z-10" />
            <ArrowUpRightIcon className="relative z-10 size-3.5" />
          </button>
        </motion.div>
      )}
    </div>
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
        <span className="inline-flex items-center gap-1 text-[#855B00] dark:text-[#F5C443]">
          <ArrowDownIcon className="size-3.5" />
          <span>合流成片</span>
        </span>
        <span className="h-px flex-1 bg-border/70" />
      </div>

      <div className="mx-auto max-w-[330px]">
        <ResultShowcaseCard
          activeCase={activeCase}
          prefersReduced={prefersReduced}
          onApplyTheaterRecipe={onApplyTheaterRecipe}
        />
      </div>
    </div>
  )
}

export function GoldenThreadTheater({ onApplyTheaterRecipe }: GoldenThreadTheaterProps) {
  const prefersReduced = useReducedMotion()
  const trackRef = useRef<HTMLElement | null>(null)
  const [caseIdx, setCaseIdx] = useState(0)

  const activeCase = CURATED_FORMULA_CASES[caseIdx] ?? CURATED_FORMULA_CASES[0]!
  const plates = buildCasePlates(activeCase)

  const { scrollYProgress } = useScroll({
    target: trackRef,
    offset: ['start end', 'end start'],
  })
  const smoothScroll = useSpring(scrollYProgress, MOTION_SPRING_SCROLL)

  // 无套壳三栏合流：滚动进入视口时左右翼展板轻盈收束、中轴实拍成片稳步浮起，任意桌面宽屏零裁切零打架
  const leftWingX = useTransform(smoothScroll, [0.12, 0.5], [-26, 0])
  const rightWingX = useTransform(smoothScroll, [0.12, 0.5], [26, 0])
  const wingY = useTransform(smoothScroll, [0.12, 0.5], [16, 0])
  const heroScale = useTransform(smoothScroll, [0.16, 0.52], [0.93, 1])
  const heroY = useTransform(smoothScroll, [0.16, 0.52], [28, 0])

  return (
    <section ref={trackRef} className="relative w-full border-t border-border/60 py-14 lg:py-20">
      {/* 区块页头：与首页前几屏保持统一暖纸排版 + 右侧实拍案例切换 */}
      <div className="mx-auto mb-10 flex w-full max-w-[1476px] flex-wrap items-end justify-between gap-4 px-3 sm:px-5 lg:px-7">
        <div>
          <h2 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            参考合流，一镜成片。
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            姿势、服装、人像与自由灵感任意搭配，直出完整成图。
          </p>
        </div>

        <CaseSwitcher activeIdx={caseIdx} onChange={setCaseIdx} />
      </div>

      {/* 手机/平板或减弱动效偏好：直接展示静雅四联展板 + 成片 */}
      {prefersReduced ? (
        <StaticMuseumComposition
          activeCase={activeCase}
          plates={plates}
          prefersReduced={prefersReduced}
          onApplyTheaterRecipe={onApplyTheaterRecipe}
        />
      ) : (
        <>
          <div className="lg:hidden">
            <StaticMuseumComposition
              activeCase={activeCase}
              plates={plates}
              prefersReduced={prefersReduced}
              onApplyTheaterRecipe={onApplyTheaterRecipe}
            />
          </div>

          {/* 桌面端（lg+）：无盒中套盒、轻微拱形错落的三栏对称博物馆展墙（偏移与卡片 hover 解耦） */}
          <div className="mx-auto hidden w-full max-w-[1476px] grid-cols-[minmax(0,1.06fr)_minmax(264px,312px)_minmax(0,1.06fr)] items-center gap-7 px-3 pt-2 pb-4 sm:px-5 lg:grid lg:px-7 xl:gap-10">
            <motion.div
              style={{ x: leftWingX, y: wingY }}
              className="grid grid-cols-2 items-center gap-3.5 xl:gap-4"
            >
              <div className="translate-y-4">
                <ReferencePlateCard plate={plates[0]!} caseId={activeCase.id} />
              </div>
              <div className="-translate-y-2">
                <ReferencePlateCard plate={plates[1]!} caseId={activeCase.id} />
              </div>
            </motion.div>

            <motion.div style={{ scale: heroScale, y: heroY }}>
              <ResultShowcaseCard
                activeCase={activeCase}
                prefersReduced={prefersReduced}
                onApplyTheaterRecipe={onApplyTheaterRecipe}
              />
            </motion.div>

            <motion.div
              style={{ x: rightWingX, y: wingY }}
              className="grid grid-cols-2 items-center gap-3.5 xl:gap-4"
            >
              <div className="-translate-y-2">
                <ReferencePlateCard plate={plates[2]!} caseId={activeCase.id} />
              </div>
              <div className="translate-y-4">
                <ReferencePlateCard plate={plates[3]!} caseId={activeCase.id} />
              </div>
            </motion.div>
          </div>
        </>
      )}
    </section>
  )
}
