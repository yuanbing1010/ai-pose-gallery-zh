import {
  lazy,
  memo,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { Link } from '@tanstack/react-router'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'motion/react'
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  ImageOffIcon,
  ImagePlusIcon,
  SparklesIcon,
  WandSparklesIcon,
} from 'lucide-react'
import type { CuratedFormulaCase } from '@/components/home/curatedFormulaCases'
import { GoldenThreadTheater } from '@/components/home/GoldenThreadTheater'
import type { HomeSpriteSpec } from '@/components/home/homeSprites'
import { NAV_ITEM_BY_PATH } from '@/components/layout/nav'
import {
  InkRevealParagraph,
  KineticRollText,
  ViewfinderButton,
  ViewfinderCorners,
} from '@/components/motion/SignatureBlocks'
import type { SpritePoseTarget } from '@/components/studio/ArtistMesh3D'
import type { PointerTiltState } from '@/components/studio/ArtistSprite3D'

const ArtistSprite3D = lazy(() =>
  import('@/components/studio/ArtistSprite3D').then((m) => ({ default: m.ArtistSprite3D }))
)
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_SCROLL,
  MOTION_SPRING_TACTILE,
  useOffscreenPauseRef,
} from '@/lib/motionTokens'
import {
  playSpriteHover,
  playSpritePoke,
  playSpriteSelect,
  unlockStudioAudio,
} from '@/lib/studioAudio'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GalleryItemDTO, ImageProviderId } from '@/types/gallery'

export interface DarkroomPlate {
  id: string
  title: string
  tag: string
  imageUrl: string
  to: '/gallery' | '/studio' | '/canvas' | '/extract' | '/portraits' | '/costumes'
  galleryItem?: GalleryItemDTO
  canRemix?: boolean
}

function ShowcasePlateImage({
  src,
  alt,
  loading,
  fetchPriority,
  draggable,
  className,
}: {
  src: string
  alt: string
  loading: 'eager' | 'lazy'
  fetchPriority?: 'high' | 'low' | 'auto'
  draggable?: boolean
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  if (failed || !src) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-muted p-3 text-center text-muted-foreground">
        <ImageOffIcon className="size-5 opacity-60" />
        <span className="line-clamp-2 text-xs font-medium">{alt}</span>
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      draggable={draggable}
      onError={() => setFailed(true)}
      className={className}
    />
  )
}

export interface LivingDarkroomStageProps {
  plates: DarkroomPlate[]
  sprites: HomeSpriteSpec[]
  selectedSpriteId: ImageProviderId
  onSelectSprite: (providerId: ImageProviderId) => void
  onApplyTheaterRecipe: (item: CuratedFormulaCase) => void
  draftPrompt: string
  onDraftPromptChange: (next: string) => void
  onLaunchStudio: (mode?: 'prompt' | 'edit') => void
  onQuickRemixPlate: (plate: DarkroomPlate) => void
}

/** 单只首屏活画笔精灵：自动按 N 算弧度、点选即切换执笔画师、输入框打字时低头盯字挥笔 */
const HeroSpriteSlot = memo(function HeroSpriteSlot({
  sprite,
  index,
  total,
  selectedIndex,
  isSelected,
  isHovered,
  isPromptFocused,
  isTyping,
  typingTick,
  pokeCombo,
  reactionTick,
  pointerTiltRef,
  onHoverChange,
  onClick,
}: {
  sprite: HomeSpriteSpec
  index: number
  total: number
  selectedIndex: number
  isSelected: boolean
  isHovered: boolean
  isPromptFocused: boolean
  isTyping: boolean
  typingTick: number
  pokeCombo: number
  reactionTick: number
  pointerTiltRef: RefObject<PointerTiltState>
  onHoverChange: (hovered: boolean) => void
  onClick: () => void
}) {
  const overridePoseRef = useRef<SpritePoseTarget | null>(null)

  useEffect(() => {
    if (!isPromptFocused && !isTyping) {
      overridePoseRef.current = null
      return
    }
    if (isSelected) {
      // 执笔精灵低头盯住输入框，随打字节奏轻晃画笔
      const sway = isTyping ? Math.sin(typingTick * 1.45) * 14 : 0
      overridePoseRef.current = {
        yawDeg: sway,
        pitchDeg: -22,
        rollDeg: sway * 0.45,
        lookX: sway * 0.03,
        lookY: 0.92,
        liftY: isTyping ? -5 : -2,
      }
      return
    }
    // 旁边同伴好奇侧头看向执笔精灵与输入框
    const delta = selectedIndex - index
    const dir = Math.max(-1, Math.min(1, delta))
    overridePoseRef.current = {
      yawDeg: Math.max(-34, Math.min(34, delta * 15)),
      pitchDeg: -14,
      rollDeg: dir * 5,
      lookX: dir * 0.72,
      lookY: 0.68,
      liftY: 0,
    }
  }, [isPromptFocused, isTyping, isSelected, typingTick, selectedIndex, index])

  // 按总精灵数 N 动态计算抛物线微弧高度（无论 1 只还是 7 只都自然成弧）
  const norm = total <= 1 ? 0 : (index / (total - 1)) * 2 - 1
  const arcY = Math.round(norm * norm * 10)
  const compact = total >= 6
  // 脚下已常驻公开模型短名，头顶画笔名胶囊仅在悬停/聚焦时轻盈弹出，避免贴脸副标题
  const pillLabel = sprite.brushLabel || sprite.modelFamilyName
  const showLabel = Boolean(pillLabel) && isHovered
  const labelAlignClass =
    index === 0
      ? 'left-0 sm:left-1/2 sm:-translate-x-1/2'
      : index === total - 1
        ? 'right-0 sm:right-auto sm:left-1/2 sm:-translate-x-1/2'
        : 'left-1/2 -translate-x-1/2'

  return (
    <div className="relative flex flex-col items-center">
      {/* 展示管理员后台配置的画笔名或模型系列名；边缘精灵在手机端自动贴边防裁切 */}
      <AnimatePresence>
        {showLabel && (
          <motion.div
            key={`${sprite.providerId}-label`}
            initial={{ opacity: 0, y: 5, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.94 }}
            transition={MOTION_SPRING_TACTILE}
            className={cn(
              'pointer-events-none absolute -top-8 z-40 inline-flex items-center gap-1.5 rounded-full border border-[#e5a918]/45 bg-foreground/92 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-background shadow-lg backdrop-blur-md',
              labelAlignClass
            )}
          >
            <span
              style={{ backgroundColor: sprite.brushColorHex }}
              className="size-1.5 rounded-full"
            />
            <span>{pillLabel}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 选中 / 点按瞬间的主色光圈涟漪 */}
      <AnimatePresence>
        {reactionTick > 0 && (
          <motion.span
            key={`ring-${sprite.providerId}-${reactionTick}`}
            aria-hidden="true"
            initial={{ scale: 0.45, opacity: 0.85 }}
            animate={{ scale: 1.6, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45, ease: MOTION_EASE_OUT }}
            style={{ borderColor: sprite.brushColorHex }}
            className="pointer-events-none absolute top-1/2 left-1/2 z-0 size-14 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 motion-reduce:hidden"
          />
        )}
      </AnimatePresence>

      <button
        type="button"
        aria-pressed={isSelected}
        aria-label={
          sprite.brushLabel
            ? `切换模型：${sprite.modelFamilyName}（${sprite.brushLabel}）`
            : `切换模型：${sprite.modelFamilyName}`
        }
        style={{ transform: `translateY(${isSelected ? arcY - 6 : arcY}px)` }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse') return
          onHoverChange(true)
          unlockStudioAudio()
          playSpriteHover(sprite.providerId)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse') return
          onHoverChange(false)
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) onHoverChange(true)
        }}
        onBlur={() => onHoverChange(false)}
        onClick={onClick}
        className={cn(
          'group relative flex cursor-pointer items-end justify-center rounded-2xl transition-transform duration-300 ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none motion-reduce:transition-none',
          compact ? 'h-[64px] w-[54px] sm:h-[76px] sm:w-[70px]' : 'h-[68px] w-[62px] sm:h-[82px] sm:w-[82px]'
        )}
      >
        <Suspense
          fallback={
            <span
              aria-hidden="true"
              className="inline-block size-12 rounded-full bg-muted/40"
            />
          }
        >
          <ArtistSprite3D
            providerId={sprite.providerId}
            selected={isSelected}
            hovered={isHovered}
            generating={isSelected && isTyping}
            holdingBrush
            traveling
            pointerTiltRef={pointerTiltRef}
            overridePoseRef={overridePoseRef}
            pokedCombo={pokeCombo}
            reactionTick={reactionTick}
            brushColorHex={sprite.brushColorHex}
            brushGlowHex={sprite.brushGlowHex}
            size="md"
            className={cn(
              'transition-transform duration-200 ease-[var(--ease-out)] group-hover:-translate-y-1.5 motion-reduce:transform-none motion-reduce:transition-none',
              compact
                ? 'scale-[0.66] sm:scale-[0.78]'
                : isSelected
                  ? 'scale-[0.78] sm:scale-[0.94]'
                  : 'scale-[0.7] opacity-90 hover:opacity-100 sm:scale-[0.84]'
            )}
          />
        </Suspense>
      </button>

      {/* 精灵脚下公开模型短名 + 极细待命色点指示器（与精灵握笔留足净空） */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none relative z-30 mt-2.5 max-w-[68px] truncate text-xs leading-tight tracking-tight transition-colors duration-150 sm:max-w-[88px]',
          isSelected
            ? 'font-bold text-foreground'
            : 'font-medium text-muted-foreground/85'
        )}
      >
        {sprite.modelShortName}
      </span>
      <span
        aria-hidden="true"
        style={{ backgroundColor: isSelected ? sprite.brushColorHex : 'transparent' }}
        className={cn(
          'mt-0.5 h-1 w-5 origin-center rounded-full transition-[scale,background-color,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-opacity',
          isSelected ? 'scale-x-100 opacity-95' : 'scale-x-20 opacity-0'
        )}
      />
    </div>
  )
})

// 6 张桌面临界悬浮样片布局：围绕中心留白呼吸，滚动时沿径向景深飞散；矮屏笔记本自动隐藏易碰撞的底/中层卡片
const FLOATING_CARD_LAYOUT = [
  {
    posClass: 'left-[1.8%] top-[6%] xl:left-[3%]',
    widthClass: 'w-[136px] 2xl:w-[164px]',
    hideClass: '',
    rotate: -9,
    burstX: -190,
    burstY: -110,
    burstRot: -24,
  },
  {
    posClass: 'right-[1.8%] top-[6%] xl:right-[3%]',
    widthClass: 'w-[136px] 2xl:w-[166px]',
    hideClass: '',
    rotate: 8,
    burstX: 195,
    burstY: -115,
    burstRot: 22,
  },
  {
    posClass: 'left-[1%] top-[47%] xl:left-[1.8%]',
    widthClass: 'w-[130px] 2xl:w-[154px]',
    hideClass: '[@media(max-height:700px)]:hidden',
    rotate: 6,
    burstX: -220,
    burstY: 18,
    burstRot: 18,
  },
  {
    posClass: 'right-[1%] top-[46%] xl:right-[1.8%]',
    widthClass: 'w-[130px] 2xl:w-[154px]',
    hideClass: '[@media(max-height:700px)]:hidden',
    rotate: -7,
    burstX: 220,
    burstY: 22,
    burstRot: -20,
  },
  {
    posClass: 'left-[5.5%] bottom-[6%] 2xl:left-[8%]',
    widthClass: 'w-[136px] 2xl:w-[152px]',
    hideClass: '[@media(max-height:820px)]:hidden',
    rotate: -5,
    burstX: -165,
    burstY: 120,
    burstRot: -16,
  },
  {
    posClass: 'right-[5.5%] bottom-[6%] 2xl:right-[8%]',
    widthClass: 'w-[136px] 2xl:w-[154px]',
    hideClass: '[@media(max-height:820px)]:hidden',
    rotate: 7,
    burstX: 165,
    burstY: 125,
    burstRot: 17,
  },
] as const

/** 单张带滚轮径向飞散与多层纸面浮影的桌面作品卡 */
const FloatingDeskPlate = memo(function FloatingDeskPlate({
  plate,
  layout,
  idx,
  zIndex,
  scrollProgress,
  prefersReduced,
  onQuickRemix,
}: {
  plate: DarkroomPlate
  layout: (typeof FLOATING_CARD_LAYOUT)[number]
  idx: number
  zIndex: number
  scrollProgress: ReturnType<typeof useSpring>
  prefersReduced: boolean | null
  onQuickRemix: (plate: DarkroomPlate) => void
}) {
  const burstX = useTransform(
    scrollProgress,
    [0, 1],
    prefersReduced ? [0, 0] : [0, layout.burstX]
  )
  const burstY = useTransform(
    scrollProgress,
    [0, 1],
    prefersReduced ? [0, 0] : [0, layout.burstY]
  )
  const burstRotate = useTransform(
    scrollProgress,
    [0, 1],
    prefersReduced ? [layout.rotate, layout.rotate] : [layout.rotate, layout.burstRot]
  )
  const burstOpacity = useTransform(
    scrollProgress,
    [0, 0.72, 1],
    prefersReduced ? [1, 1, 1] : [1, 0.92, 0.2]
  )
  const actionLabel = plate.canRemix ? '做同款' : plate.galleryItem ? '看详情' : '看素材'

  return (
    <motion.div
      style={{ x: burstX, y: burstY, rotate: burstRotate, opacity: burstOpacity, zIndex }}
      className={cn(
        'pointer-events-auto absolute',
        layout.posClass,
        layout.widthClass,
        layout.hideClass
      )}
    >
      <motion.button
        type="button"
        aria-label={`${actionLabel}：${plate.title}`}
        whileHover={prefersReduced ? undefined : { scale: 1.05, y: -6 }}
        whileTap={prefersReduced ? undefined : { scale: 0.97 }}
        transition={MOTION_SPRING_TACTILE}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') playBrassDialTick()
        }}
        onClick={() => onQuickRemix(plate)}
        className="group relative block w-full cursor-pointer rounded-[14px] bg-card p-1.5 text-left shadow-[0px_0px_0px_1px_rgba(0,0,0,0.06),0px_1px_1px_-0.5px_rgba(0,0,0,0.06),0px_3px_3px_-1.5px_rgba(0,0,0,0.06),0px_6px_6px_-3px_rgba(0,0,0,0.06),0px_12px_12px_-6px_rgba(0,0,0,0.06),0px_24px_24px_-12px_rgba(0,0,0,0.06)] select-none focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none dark:bg-[#1d1c19] dark:ring-1 dark:ring-white/12 dark:shadow-[0_22px_48px_-14px_rgba(0,0,0,0.72)]"
      >
        <div className="relative aspect-[3/4] overflow-hidden rounded-[9px] bg-muted">
          <ShowcasePlateImage
            key={plate.imageUrl}
            src={plate.imageUrl}
            alt={plate.title}
            draggable={false}
            loading="eager"
            fetchPriority={idx < 2 ? 'high' : undefined}
            className="pointer-events-none size-full object-cover object-top transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.04] motion-reduce:transform-none"
          />
          <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 items-center gap-1 rounded-full bg-foreground/90 px-2.5 text-xs font-semibold text-background opacity-100 transition-[opacity,background-color,color] duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-hover:bg-[#c42f16] group-hover:text-white group-focus-visible:opacity-100">
            <WandSparklesIcon className="size-3" />
            <span>{actionLabel}</span>
          </span>
        </div>
      </motion.button>
    </motion.div>
  )
})

/** 仅在 xl+ 桌面视口挂载的 6 块首屏飞散样片层（避免移动端与小屏注册 useScroll/useSpring 与挂载 6 块隐藏 DOM） */
const DesktopFloatingDeskPlates = memo(function DesktopFloatingDeskPlates({
  heroRef,
  plates,
  prefersReduced,
  onQuickRemixPlate,
}: {
  heroRef: RefObject<HTMLElement | null>
  plates: DarkroomPlate[]
  prefersReduced: boolean | null
  onQuickRemixPlate: (plate: DarkroomPlate) => void
}) {
  const { scrollYProgress: heroScrollRaw } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  })
  const heroScroll = useSpring(heroScrollRaw, MOTION_SPRING_SCROLL)
  const deskPlates = useMemo(() => plates.slice(0, 6), [plates])

  return (
    <div className="pointer-events-none absolute inset-0 mx-auto max-w-[1520px]">
      {deskPlates.map((plate, idx) => {
        const layout = FLOATING_CARD_LAYOUT[idx]
        if (!layout) return null
        return (
          <FloatingDeskPlate
            key={plate.id}
            plate={plate}
            layout={layout}
            idx={idx}
            zIndex={12 + idx}
            scrollProgress={heroScroll}
            prefersReduced={prefersReduced}
            onQuickRemix={onQuickRemixPlate}
          />
        )
      })}
    </div>
  )
})

function CinemaRibbonRows({
  ribbonRef,
  ribbonRowA,
  ribbonRowB,
  prefersReduced,
  onQuickRemixPlate,
}: {
  ribbonRef: RefObject<HTMLElement | null>
  ribbonRowA: DarkroomPlate[]
  ribbonRowB: DarkroomPlate[]
  prefersReduced: boolean
  onQuickRemixPlate: (plate: DarkroomPlate) => void
}) {
  const { scrollYProgress: ribbonScrollRaw } = useScroll({
    target: ribbonRef,
    offset: ['start end', 'end start'],
  })
  const ribbonSmooth = useSpring(ribbonScrollRaw, MOTION_SPRING_SCROLL)
  const topRowX = useTransform(ribbonSmooth, [0, 1], [-24, -280])
  const bottomRowX = useTransform(ribbonSmooth, [0, 1], [-280, -24])

  const renderCard = (plate: DarkroomPlate, key: string) => (
    <motion.button
      key={key}
      type="button"
      onClick={() => onQuickRemixPlate(plate)}
      whileHover={prefersReduced ? undefined : { y: -5, scale: 1.02 }}
      whileTap={prefersReduced ? undefined : { scale: 0.97 }}
      transition={MOTION_SPRING_TACTILE}
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') playBrassDialTick()
      }}
      className="group relative w-[200px] shrink-0 cursor-pointer overflow-hidden rounded-[16px] bg-card p-1.5 text-left shadow-[0px_0px_0px_1px_rgba(0,0,0,0.06),0px_1px_1px_-0.5px_rgba(0,0,0,0.06),0px_3px_3px_-1.5px_rgba(0,0,0,0.06),0px_6px_6px_-3px_rgba(0,0,0,0.06),0px_12px_12px_-6px_rgba(0,0,0,0.06)] focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none sm:w-[232px] dark:ring-1 dark:ring-white/10 dark:shadow-[0_18px_40px_-16px_rgba(0,0,0,0.65)]"
    >
      <div className="relative aspect-[4/5] overflow-hidden rounded-[11px] bg-muted">
        <ShowcasePlateImage
          key={plate.imageUrl}
          src={plate.imageUrl}
          alt={plate.title}
          loading="lazy"
          className="size-full object-cover object-top transition-transform duration-220 ease-[var(--ease-out)] group-hover:scale-105 motion-reduce:transform-none motion-reduce:transition-none"
        />
        <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 items-center gap-1 rounded-full bg-[#121110]/86 px-2.5 text-xs font-semibold text-white opacity-100 transition-[opacity,background-color] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-hover:bg-[#c42f16] group-focus-visible:opacity-100">
          <WandSparklesIcon className="size-3" />
          <span>{plate.canRemix ? '做同款' : plate.galleryItem ? '看详情' : '看素材'}</span>
        </span>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 pb-0.5 text-xs">
        <span className="truncate font-semibold text-foreground">{plate.title}</span>
        <span className="shrink-0 text-muted-foreground">{plate.tag}</span>
      </div>
    </motion.button>
  )

  return (
    <div
      style={{
        maskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
        WebkitMaskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
      }}
      className="w-full space-y-5 py-3"
    >
      <motion.div style={{ x: topRowX }} className="flex w-max gap-4">
        {ribbonRowA.map((plate, i) => renderCard(plate, `row-a-${plate.id}-${i}`))}
      </motion.div>
      <motion.div style={{ x: bottomRowX }} className="flex w-max gap-4">
        {ribbonRowB.map((plate, i) => renderCard(plate, `row-b-${plate.id}-${i}`))}
      </motion.div>
    </div>
  )
}

/** 独立子组件：仅在 plates 非空时挂载，memo 隔离首页输入框打字重渲染 */
const ScrollCinemaRibbon = memo(function ScrollCinemaRibbon({
  plates,
  prefersReduced,
  onQuickRemixPlate,
}: {
  plates: DarkroomPlate[]
  prefersReduced: boolean | null
  onQuickRemixPlate: (plate: DarkroomPlate) => void
}) {
  const ribbonRef = useRef<HTMLElement | null>(null)

  const { ribbonRowA, ribbonRowB } = useMemo(() => {
    const ribbonPool = plates.length >= 12 ? [...plates.slice(6), ...plates.slice(0, 6)] : plates
    const half = Math.ceil(ribbonPool.length / 2)
    const rawRowA = ribbonPool.slice(0, Math.max(7, half))
    const rawRowB =
      ribbonPool.length > 7
        ? [
            ...ribbonPool.slice(half),
            ...ribbonPool.slice(0, Math.max(0, 7 - (ribbonPool.length - half))),
          ]
        : ribbonPool
    return {
      ribbonRowA: rawRowA.length < 10 ? [...rawRowA, ...rawRowA] : rawRowA,
      ribbonRowB: rawRowB.length < 10 ? [...rawRowB, ...rawRowB] : rawRowB,
    }
  }, [plates])

  return (
    <section
      ref={ribbonRef}
      className="relative w-full overflow-hidden border-t border-border/60 py-16 lg:py-22"
    >
      <div className="mx-auto mb-8 flex w-full max-w-[1476px] flex-wrap items-end justify-between gap-5 px-3 sm:px-5 lg:px-7">
        <div className="space-y-2">
          <h2 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            灵感在流动。
          </h2>
          <InkRevealParagraph
            className="max-w-lg text-sm text-muted-foreground"
            segments={['看见喜欢的，直接带回创作台。']}
          />
        </div>

        <motion.div
          whileHover={prefersReduced ? undefined : 'hover'}
          whileTap={prefersReduced ? undefined : 'tap'}
          initial="rest"
          className="inline-flex"
        >
          <Link
            to="/gallery"
            onClick={() => playInkStamp()}
            className="ed-viewfinder-clip group relative inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-semibold text-background shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(18,17,16,0.42)] transition-opacity hover:opacity-90"
          >
            <ViewfinderCorners tone="obsidian" />
            <KineticRollText text="探索画廊" className="relative z-10" />
            <ArrowRightIcon className="relative z-10 size-3.5" />
          </Link>
        </motion.div>
      </div>

      {prefersReduced ? (
        <div
          style={{
            maskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
            WebkitMaskImage:
              'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
          }}
          className="w-full space-y-5 overflow-x-auto py-3"
        >
          {[
            { rowKey: 'row-a', items: ribbonRowA },
            { rowKey: 'row-b', items: ribbonRowB },
          ].map(({ rowKey, items }) => (
            <div key={rowKey} className="flex w-max gap-4 px-4">
              {items.map((plate, i) => (
                <button
                  key={`${rowKey}-${plate.id}-${i}`}
                  type="button"
                  onClick={() => onQuickRemixPlate(plate)}
                  className="group relative w-[200px] shrink-0 cursor-pointer overflow-hidden rounded-[16px] bg-card p-1.5 text-left shadow-sm focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none sm:w-[232px] dark:ring-1 dark:ring-white/10"
                >
                  <div className="relative aspect-[4/5] overflow-hidden rounded-[11px] bg-muted">
                    <ShowcasePlateImage
                      key={plate.imageUrl}
                      src={plate.imageUrl}
                      alt={plate.title}
                      loading="lazy"
                      className="size-full object-cover object-top"
                    />
                    <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 items-center gap-1 rounded-full bg-[#121110]/86 px-2.5 text-xs font-semibold text-white">
                      <WandSparklesIcon className="size-3" />
                      <span>{plate.canRemix ? '做同款' : plate.galleryItem ? '看详情' : '看素材'}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 pb-0.5 text-xs">
                    <span className="truncate font-semibold text-foreground">{plate.title}</span>
                    <span className="shrink-0 text-muted-foreground">{plate.tag}</span>
                  </div>
                </button>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <CinemaRibbonRows
          ribbonRef={ribbonRef}
          ribbonRowA={ribbonRowA}
          ribbonRowB={ribbonRowB}
          prefersReduced={false}
          onQuickRemixPlate={onQuickRemixPlate}
        />
      )}
    </section>
  )
})

const HOME_WORKSHOPS = [
  { to: '/canvas' as const, accentClass: 'text-[#C42F16] dark:text-[#FF7A63]' },
  { to: '/cast' as const, accentClass: 'text-[#855B00] dark:text-[#F5C443]' },
  { to: '/extract' as const, accentClass: 'text-[#855B00] dark:text-[#F5C443]' },
  { to: '/inpaint' as const, accentClass: 'text-[#116E65] dark:text-[#4FD1C5]' },
  { to: '/character-sheet' as const, accentClass: 'text-[#116E65] dark:text-[#4FD1C5]' },
  { to: '/stickers' as const, accentClass: 'text-[#C42F16] dark:text-[#FF7A63]' },
  { to: '/group-shot' as const, accentClass: 'text-[#855B00] dark:text-[#F5C443]' },
  { to: '/panorama' as const, accentClass: 'text-[#116E65] dark:text-[#4FD1C5]' },
].map(({ to, accentClass }) => ({
  to,
  accentClass,
  title: NAV_ITEM_BY_PATH[to].title,
  summary: NAV_ITEM_BY_PATH[to].description,
  icon: NAV_ITEM_BY_PATH[to].icon,
}))

const HOME_STARTER_PROMPTS = [
  { label: '胶片逆光人像', prompt: '午后窗边逆光暖调胶片人像，35mm 浅景深，自然松弛神态' },
  { label: '赛博雨夜街头', prompt: '霓虹雨夜街头二次元少女，湿润地面倒影，机能风透明雨衣' },
  { label: '水彩绘本角色', prompt: '温暖水彩绘本风角色立绘，手提玻璃油灯站在林间小径' },
] as const

/** 垂类工坊与演员资产目录带：8 项对称 2×4 极细框线格，memo 隔离打字重渲染 */
const AtelierWorkshopsStrip = memo(function AtelierWorkshopsStrip({
  prefersReduced,
}: {
  prefersReduced: boolean | null
}) {
  return (
    <section className="relative w-full border-t border-border/60 py-14 lg:py-18">
      <div className="mx-auto w-full max-w-[1476px] px-3 sm:px-5 lg:px-7">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-2">
            <h2 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
              专事专器，各自成局。
            </h2>
              <p className="text-sm text-muted-foreground">
              无限画布、我的演员卡、逆向拆图、图片精修、角色设定、表情包、多人合影与全景片场，按意图直达。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 border-y border-border/70 sm:grid-cols-2 lg:grid-cols-4">
          {HOME_WORKSHOPS.map((item, idx) => {
            const Icon = item.icon
            return (
              <motion.div
                key={item.to}
                initial={prefersReduced ? false : { opacity: 0, y: 10 }}
                whileInView={{
                  opacity: 1,
                  y: 0,
                  transition: {
                    duration: 0.24,
                    delay: prefersReduced ? 0 : idx * 0.035,
                    ease: MOTION_EASE_OUT,
                  },
                }}
                viewport={{ once: true, amount: 0.2 }}
                className="border-b border-border/70 last:border-b-0 sm:odd:border-r sm:[&:nth-last-child(-n+2)]:border-b-0 lg:odd:border-r-0 lg:[&:not(:nth-child(4n))]:border-r lg:[&:nth-last-child(-n+4)]:border-b-0"
              >
                <Link
                  to={item.to}
                  onPointerEnter={(e) => {
                    if (e.pointerType === 'mouse') playBrassDialTick()
                  }}
                  onClick={() => playMechanicalSwitch(1.04)}
                  className="group flex h-full items-center justify-between gap-4 px-2 py-5 transition-colors duration-150 ease-[var(--ease-out)] hover:bg-card/80 sm:px-5 sm:py-6 dark:hover:bg-white/[0.03]"
                >
                  <div className="flex min-w-0 items-start gap-3.5">
                    <Icon
                      className={cn(
                        'mt-0.5 size-4.5 shrink-0 transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-110 motion-reduce:transform-none',
                        item.accentClass
                      )}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="text-sm font-semibold tracking-tight text-foreground">
                        {item.title}
                      </div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {item.summary}
                      </p>
                    </div>
                  </div>
                  <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground/60 transition-[transform,color] duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground motion-reduce:transform-none" />
                </Link>
              </motion.div>
            )
          })}
        </div>
      </div>
    </section>
  )
})

export function LivingDarkroomStage({
  plates,
  sprites,
  selectedSpriteId,
  onSelectSprite,
  onApplyTheaterRecipe,
  draftPrompt,
  onDraftPromptChange,
  onLaunchStudio,
  onQuickRemixPlate,
}: LivingDarkroomStageProps) {
  const prefersReduced = useReducedMotion()

  // ==================== 1. 活桌面状态：动态精灵执笔选择、打字盯字联动 ====================
  const heroRef = useRef<HTMLElement | null>(null)
  const heroSpotRef = useRef<HTMLDivElement | null>(null)
  const pointerTiltRef = useRef<PointerTiltState>({ nx: 0, ny: 0, active: false })

  const [hoveredSprite, setHoveredSprite] = useState<ImageProviderId | null>(null)
  const [pokedState, setPokedState] = useState<
    Record<string, { combo: number; tick: number }>
  >({})
  const [isPromptFocused, setIsPromptFocused] = useState(false)
  const [isTyping, setIsTyping] = useState(false)
  const [typingTick, setTypingTick] = useState(0)
  const typingTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    }
  }, [])

  const [isDesktopXl, setIsDesktopXl] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia('(min-width: 1280px)').matches
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(min-width: 1280px)')
    const sync = () => setIsDesktopXl(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const heroRectRef = useRef<DOMRect | null>(null)
  const heroMoveRafRef = useRef<number | null>(null)
  const heroPendingPosRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const heroSpritesPauseRef = useOffscreenPauseRef<HTMLDivElement>()

  useEffect(() => {
    const clearRect = () => {
      heroRectRef.current = null
    }
    window.addEventListener('scroll', clearRect, { passive: true })
    window.addEventListener('resize', clearRect, { passive: true })
    return () => {
      window.removeEventListener('scroll', clearRect)
      window.removeEventListener('resize', clearRect)
      if (heroMoveRafRef.current !== null) {
        cancelAnimationFrame(heroMoveRafRef.current)
        heroMoveRafRef.current = null
      }
    }
  }, [])

  const handleHeroPointerEnter = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || prefersReduced) return
    const el = heroRef.current
    if (el) heroRectRef.current = el.getBoundingClientRect()
  }

  const handleHeroPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || prefersReduced) return
    heroPendingPosRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (heroMoveRafRef.current !== null) return
    heroMoveRafRef.current = requestAnimationFrame(() => {
      heroMoveRafRef.current = null
      const pos = heroPendingPosRef.current
      heroPendingPosRef.current = null
      const el = heroRef.current
      if (!pos || !el) return
      const rect = heroRectRef.current ?? (heroRectRef.current = el.getBoundingClientRect())
      if (!rect.width || !rect.height) return
      const lx = pos.clientX - rect.left
      const ly = pos.clientY - rect.top
      const rx = lx / rect.width
      const ry = ly / rect.height
      pointerTiltRef.current.nx = Math.max(-1, Math.min(1, rx * 2 - 1))
      pointerTiltRef.current.ny = Math.max(-1, Math.min(1, ry * 2 - 1))
      pointerTiltRef.current.active = true
      if (heroSpotRef.current) {
        heroSpotRef.current.style.transform = `translate3d(${Math.round(lx - 320)}px, ${Math.round(ly - 320)}px, 0)`
      }
    })
  }

  const handleHeroPointerLeave = () => {
    heroRectRef.current = null
    pointerTiltRef.current.active = false
    pointerTiltRef.current.nx = 0
    pointerTiltRef.current.ny = 0
  }

  const triggerTypingPulse = () => {
    setIsTyping(true)
    setTypingTick((t) => t + 1)
    if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    typingTimerRef.current = window.setTimeout(() => {
      setIsTyping(false)
    }, 680)
  }

  const handleSpriteClick = (sprite: HomeSpriteSpec) => {
    unlockStudioAudio()
    const alreadySelected = sprite.providerId === selectedSpriteId
    const nextCombo = (pokedState[sprite.providerId]?.combo ?? 0) + 1
    if (alreadySelected) {
      playSpritePoke(sprite.providerId, nextCombo)
    } else {
      playSpriteSelect(sprite.providerId)
    }
    setPokedState((prev) => {
      const cur = prev[sprite.providerId]
      return {
        ...prev,
        [sprite.providerId]: {
          combo: (cur?.combo ?? 0) + 1,
          tick: (cur?.tick ?? 0) + 1,
        },
      }
    })
    if (!alreadySelected) {
      onSelectSprite(sprite.providerId)
    }
  }

  const handlePromptSubmit = (e: FormEvent) => {
    e.preventDefault()
    playCameraShutter()
    onLaunchStudio()
  }

  const selectedSpriteIdx = Math.max(
    0,
    sprites.findIndex((s) => s.providerId === selectedSpriteId)
  )
  const activeSprite = sprites[selectedSpriteIdx] ?? sprites[0] ?? null

  return (
    <div className="relative flex w-full flex-col overflow-x-clip">
      {/* ====================================================================
       * STAGE 1 · 无边界「活着的创意暗房桌面」（零黑框！照片可拖拽抛甩 + 3D 小精灵追光）
       * ==================================================================== */}
      <section
        ref={heroRef}
        onPointerEnter={handleHeroPointerEnter}
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        className="relative flex min-h-[calc(100svh-4rem)] w-full flex-col items-center justify-center overflow-hidden px-4 pt-10 pb-14 sm:min-h-[calc(100svh-4.25rem)] sm:px-6 lg:px-10"
      >
        {/* 微妙的纸面追光氛围层（GPU 独立合成层位移，零全屏渐变重绘） */}
        <div
          ref={heroSpotRef}
          aria-hidden="true"
          style={{
            transform: 'translate3d(calc(50vw - 320px), calc(35vh - 320px), 0)',
            background:
              'radial-gradient(320px circle at 50% 50%, rgba(229,169,24,0.13), transparent 68%)',
          }}
          className="pointer-events-none absolute top-0 left-0 z-0 size-[640px]"
        />

        {/* 仅在 xl+ 桌面视口挂载四周 6 张随滚径向飞散的立体作品样片 */}
        {isDesktopXl && plates.length > 0 && (
          <DesktopFloatingDeskPlates
            heroRef={heroRef}
            plates={plates}
            prefersReduced={prefersReduced}
            onQuickRemixPlate={onQuickRemixPlate}
          />
        )}

        {/* 中央主角：首屏主标题立即可见（零 opacity:0 遮挡，优先 LCP） + 3D 模型精灵 + 悬浮指令胶囊 */}
        <div className="relative z-30 mx-auto flex w-full max-w-[760px] flex-col items-center text-center">
          <h1 className="ed-display-serif text-[2.5rem] leading-[1.14] text-foreground sm:text-6xl lg:text-[68px]">
            让每一束灵感，
            <br />
            落笔
            <span className="mx-1 text-[#855B00] dark:text-[#F5C443]">成画</span>
            。
          </h1>

          <InkRevealParagraph
            className="mt-5 max-w-xl text-sm text-muted-foreground sm:text-base"
            segments={[
              '输入一句话直接出图，或先逛',
              <Link
                key="g1"
                to="/gallery"
                onClick={() => playBrassDialTick()}
                className="mx-1 text-foreground underline decoration-foreground/25 underline-offset-4 transition-colors hover:decoration-[#C42F16] dark:hover:decoration-[#F5C443]"
              >
                画廊
              </Link>,
              '。',
            ]}
          />

          {/* 动态 N 只模型精灵：点谁派谁执笔、打字时低头盯字晃笔（接入离屏暂停，滑过首屏后自动停止粒子 CSS 动画） */}
          {sprites.length > 0 && (
            <div
              ref={heroSpritesPauseRef}
              className="relative z-30 mt-10 mb-4 flex flex-wrap items-end justify-center gap-1 sm:gap-3.5 md:gap-5"
            >
              {sprites.map((sprite, idx) => {
                const poke = pokedState[sprite.providerId]
                const isSelected = sprite.providerId === activeSprite?.providerId
                return (
                  <HeroSpriteSlot
                    key={sprite.providerId}
                    sprite={sprite}
                    index={idx}
                    total={sprites.length}
                    selectedIndex={selectedSpriteIdx}
                    isSelected={isSelected}
                    isHovered={hoveredSprite === sprite.providerId}
                    isPromptFocused={isPromptFocused}
                    isTyping={isTyping}
                    typingTick={typingTick}
                    pokeCombo={poke?.combo ?? 0}
                    reactionTick={poke?.tick ?? 0}
                    pointerTiltRef={pointerTiltRef}
                    onHoverChange={(h) =>
                      setHoveredSprite((cur) =>
                        h ? sprite.providerId : cur === sprite.providerId ? null : cur
                      )
                    }
                    onClick={() => handleSpriteClick(sprite)}
                  />
                )
              })}
            </div>
          )}

          {/* 悬浮指令胶囊（顶部微光与左侧火花随所选精灵画笔色联动） */}
          <motion.form
            initial={prefersReduced ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.14, ease: MOTION_EASE_OUT }}
            onSubmit={handlePromptSubmit}
            className="relative z-30 w-full overflow-hidden rounded-[26px] border border-border/80 bg-card/95 p-2 shadow-[0_2.8px_2.2px_rgba(0,0,0,0.025),0_6.7px_5.3px_rgba(0,0,0,0.036),0_12.5px_10px_rgba(0,0,0,0.045),0_22.3px_17.9px_rgba(0,0,0,0.055),0_41.8px_33.4px_rgba(0,0,0,0.065)] backdrop-blur-xl dark:border-white/14 dark:bg-[#161513]/95 dark:shadow-[0_24px_60px_-16px_rgba(0,0,0,0.75)]"
          >
            {activeSprite && (
              <span
                aria-hidden="true"
                style={{
                  background: `linear-gradient(90deg, transparent, ${activeSprite.brushColorHex}, transparent)`,
                }}
                className="pointer-events-none absolute inset-x-12 top-0 h-[2px] opacity-70 transition-[background] duration-300"
              />
            )}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3 px-3.5">
                <SparklesIcon
                  style={{ color: activeSprite?.brushColorHex ?? '#E5A918' }}
                  className="size-4 shrink-0 transition-colors duration-200"
                />
                <input
                  type="text"
                  aria-label="输入画面灵感直接创作"
                  enterKeyHint="send"
                  value={draftPrompt}
                  onFocus={() => setIsPromptFocused(true)}
                  onBlur={() => setIsPromptFocused(false)}
                  onChange={(e) => {
                    onDraftPromptChange(e.target.value)
                    triggerTypingPulse()
                  }}
                  placeholder={
                    activeSprite
                      ? `描述你想生成的画面，交由 ${activeSprite.modelShortName} 绘制…`
                      : '描述你想生成的画面…'
                  }
                  className="h-12 min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(1.04)
                    onLaunchStudio('edit')
                  }}
                  title="上传参考图转绘或编辑"
                  className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-secondary/85 px-3.5 text-xs font-medium text-foreground/85 transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-secondary hover:text-foreground active:scale-[0.97]"
                >
                  <ImagePlusIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  <span>参考转绘</span>
                </button>

                <ViewfinderButton
                  type="submit"
                  tone="vermilion"
                  size="lg"
                  foley="none"
                  className="flex-1 sm:flex-none"
                >
                  <KineticRollText text="开始创作" />
                  <ArrowRightIcon className="size-4" />
                </ViewfinderButton>
              </div>
            </div>
          </motion.form>

          {/* 快捷灵感示例：帮手机与小屏首屏用户一键填词起步 */}
          <div className="relative z-30 mt-3.5 flex flex-wrap items-center justify-center gap-2">
            {HOME_STARTER_PROMPTS.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  playBrassDialTick()
                  onDraftPromptChange(chip.prompt)
                  triggerTypingPulse()
                }}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/85 px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-[#855B00]/50 hover:bg-card hover:text-foreground"
              >
                <SparklesIcon className="size-3 text-[#855B00] dark:text-[#F5C443]" />
                <span>{chip.label}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ====================================================================
       * STAGE 2 · 随滚反向流动的 3D 透视胶片长河（灵动导流 /gallery & /canvas）
       * ==================================================================== */}
      {plates.length > 0 && (
        <ScrollCinemaRibbon
          plates={plates}
          prefersReduced={prefersReduced}
          onQuickRemixPlate={onQuickRemixPlate}
        />
      )}

      {/* ====================================================================
       * STAGE 2.5 · 专事专器垂类工坊入口带（灵感拆图 · 角色设定 · 表情包 · 多人合影 · 盲盒抽卡）
       * ==================================================================== */}
      <AtelierWorkshopsStrip prefersReduced={prefersReduced} />

      {/* ====================================================================
       * STAGE 3 · 双主题博物馆展板合流序列（姿势 · 服装 · 人像 · 自由灵感 → 成片）
       * ==================================================================== */}
      <GoldenThreadTheater onApplyTheaterRecipe={onApplyTheaterRecipe} />
    </div>
  )
}
