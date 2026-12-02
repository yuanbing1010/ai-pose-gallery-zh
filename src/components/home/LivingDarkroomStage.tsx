import {
  useEffect,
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
  LayersIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SparklesIcon,
  WandSparklesIcon,
} from 'lucide-react'
import { AtelierKineticShowcase } from '@/components/home/AtelierKineticShowcase'
import {
  FormulaShowcaseStage,
  type FormulaApplyPayload,
} from '@/components/home/FormulaShowcaseStage'
import type { HomeSpriteSpec } from '@/components/home/homeSprites'
import {
  EditorialInkAnnotation,
  EditorialTextEffect,
  InkRevealParagraph,
  KineticRollText,
  VariableProximityText,
  ViewfinderButton,
  ViewfinderCorners,
} from '@/components/motion/SignatureBlocks'
import type { SpritePoseTarget } from '@/components/studio/ArtistMesh3D'
import { ArtistSprite3D, type PointerTiltState } from '@/components/studio/ArtistSprite3D'
import { MOTION_EASE_OUT, MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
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
import type {
  CostumeItem,
  GalleryItemDTO,
  ImageProviderId,
  PortraitItem,
  PoseItem,
} from '@/types/gallery'

export interface DarkroomPlate {
  id: string
  title: string
  tag: string
  imageUrl: string
  to: '/gallery' | '/studio' | '/canvas' | '/extract'
  galleryItem?: GalleryItemDTO
}

export interface LivingDarkroomStageProps {
  plates: DarkroomPlate[]
  sprites: HomeSpriteSpec[]
  selectedSpriteId: ImageProviderId
  onSelectSprite: (providerId: ImageProviderId) => void
  onApplyFormula: (payload: FormulaApplyPayload) => void
  atelierPoses: PoseItem[]
  atelierCostumes: CostumeItem[]
  atelierPortraits: PortraitItem[]
  archiveCounts: {
    poses: number
    costumes: number
    portraits: number
  }
  draftPrompt: string
  onDraftPromptChange: (next: string) => void
  onLaunchStudio: (mode: 'prompt' | 'edit') => void
  onQuickRemixPlate: (plate: DarkroomPlate) => void
  totalArchiveCount: number
}

const QUICK_MOODS = [
  { label: '电影逆光', text: '黄金时刻逆光人像，发丝泛起暖金边缘光，35mm 电影景深，细腻胶片颗粒' },
  { label: '雨夜霓虹', text: '雨夜都市电影剧照，湿润玻璃折射柔和霓虹散景，高定风衣，强情绪氛围' },
  { label: '东方华服', text: '丝绸垂坠质感与工笔光影，暖金细闪与青玉冷光交织，博物馆典藏摄影' },
  { label: '先锋杂志', text: '高定时尚画报摄影，极简建筑光影与雕塑感构图，高质感皮肤纹理' },
] as const

/** 单只首屏活画笔精灵：自动按 N 算弧度、点选即切换执笔画师、输入框打字时低头盯字挥笔 */
function HeroSpriteSlot({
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
  const showLabel = Boolean(sprite.brushLabel) && (isHovered || isSelected)

  return (
    <div
      style={{ transform: `translateY(${isSelected ? arcY - 6 : arcY}px)` }}
      className="relative flex flex-col items-center transition-transform duration-300 ease-out"
    >
      {/* 仅展示管理员后台配置的画笔名（绝不暴露画师代号）；未配置时不显示废话气泡 */}
      <AnimatePresence>
        {showLabel && (
          <motion.div
            key={`${sprite.providerId}-label`}
            initial={{ opacity: 0, y: 5, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -3, scale: 0.94 }}
            transition={MOTION_SPRING_TACTILE}
            className="pointer-events-none absolute -top-8 z-40 inline-flex items-center gap-1.5 rounded-full border border-[#e5a918]/45 bg-[#121110]/92 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-[#fafafa] shadow-lg backdrop-blur-md"
          >
            <span
              style={{ backgroundColor: sprite.brushColorHex }}
              className="size-1.5 rounded-full"
            />
            <span>{sprite.brushLabel}</span>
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
            className="pointer-events-none absolute top-1/2 left-1/2 z-0 size-14 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
          />
        )}
      </AnimatePresence>

      {/* 当前执笔待命底座微晕 */}
      {isSelected && (
        <span
          aria-hidden="true"
          style={{
            background: `radial-gradient(circle, ${sprite.brushGlowHex} 0%, transparent 72%)`,
          }}
          className="pointer-events-none absolute -bottom-1 left-1/2 z-0 h-5 w-16 -translate-x-1/2 rounded-full blur-md"
        />
      )}

      <button
        type="button"
        aria-pressed={isSelected}
        aria-label={sprite.brushLabel ? `切换画笔：${sprite.brushLabel}` : '切换执笔画笔'}
        onMouseEnter={() => {
          onHoverChange(true)
          unlockStudioAudio()
          playSpriteHover(sprite.providerId)
        }}
        onMouseLeave={() => onHoverChange(false)}
        onClick={onClick}
        className={cn(
          'group relative flex cursor-pointer items-end justify-center rounded-2xl focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none',
          compact ? 'h-[64px] w-[54px] sm:h-[76px] sm:w-[70px]' : 'h-[68px] w-[62px] sm:h-[82px] sm:w-[82px]'
        )}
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
            'transition-transform duration-200 group-hover:-translate-y-1.5',
            compact
              ? 'scale-[0.66] sm:scale-[0.78]'
              : isSelected
                ? 'scale-[0.78] sm:scale-[0.94]'
                : 'scale-[0.7] opacity-90 hover:opacity-100 sm:scale-[0.84]'
          )}
        />
      </button>

      {/* 极细待命色点指示器（与指令条主色呼应） */}
      <span
        aria-hidden="true"
        style={{ backgroundColor: isSelected ? sprite.brushColorHex : 'transparent' }}
        className={cn(
          'mt-0.5 h-1 rounded-full transition-[width,background-color,opacity] duration-200',
          isSelected ? 'w-5 opacity-95' : 'w-1 opacity-0'
        )}
      />
    </div>
  )
}

// 6 张桌面临界悬浮印相片布局：围绕中心留白呼吸，滚动时沿径向景深飞散
const FLOATING_CARD_LAYOUT = [
  {
    posClass: 'left-[2%] top-[7%] xl:left-[4%]',
    widthClass: 'w-[146px] xl:w-[168px]',
    rotate: -9,
    burstX: -190,
    burstY: -110,
    burstRot: -24,
  },
  {
    posClass: 'right-[2.5%] top-[6%] xl:right-[4.5%]',
    widthClass: 'w-[148px] xl:w-[170px]',
    rotate: 8,
    burstX: 195,
    burstY: -115,
    burstRot: 22,
  },
  {
    posClass: 'left-[0.5%] top-[44%] xl:left-[2.2%]',
    widthClass: 'w-[138px] xl:w-[156px]',
    rotate: 6,
    burstX: -220,
    burstY: 18,
    burstRot: 18,
  },
  {
    posClass: 'right-[0.8%] top-[43%] xl:right-[2.5%]',
    widthClass: 'w-[140px] xl:w-[158px]',
    rotate: -7,
    burstX: 220,
    burstY: 22,
    burstRot: -20,
  },
  {
    posClass: 'left-[7%] bottom-[4%] xl:left-[10%]',
    widthClass: 'w-[132px] xl:w-[150px]',
    rotate: -5,
    burstX: -165,
    burstY: 120,
    burstRot: -16,
  },
  {
    posClass: 'right-[7%] bottom-[4%] xl:right-[10%]',
    widthClass: 'w-[134px] xl:w-[152px]',
    rotate: 7,
    burstX: 165,
    burstY: 125,
    burstRot: 17,
  },
] as const

/** 单张可拖拽抛甩、带实体厚度与滚轮飞散的桌面印相片 */
function DraggableDeskPlate({
  plate,
  layout,
  zIndex,
  resetKey,
  scrollProgress,
  prefersReduced,
  onBringToFront,
  onDragged,
  onQuickRemix,
}: {
  plate: DarkroomPlate
  layout: (typeof FLOATING_CARD_LAYOUT)[number]
  zIndex: number
  resetKey: number
  scrollProgress: ReturnType<typeof useSpring>
  prefersReduced: boolean | null
  onBringToFront: () => void
  onDragged: () => void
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
  const burstOpacity = useTransform(scrollProgress, [0, 0.72, 1], [1, 0.92, 0.2])

  return (
    <motion.div
      style={{ x: burstX, y: burstY, rotate: burstRotate, opacity: burstOpacity, zIndex }}
      className={cn('pointer-events-auto absolute hidden lg:block', layout.posClass, layout.widthClass)}
    >
      <motion.div
        key={resetKey}
        drag={!prefersReduced}
        dragElastic={0.16}
        dragMomentum
        dragTransition={{ bounceStiffness: 260, bounceDamping: 22 }}
        whileHover={prefersReduced ? undefined : { scale: 1.07, y: -6 }}
        whileDrag={{ scale: 1.1, cursor: 'grabbing' }}
        transition={MOTION_SPRING_TACTILE}
        onPointerDown={() => {
          onBringToFront()
          playBrassDialTick()
        }}
        onDragStart={onDragged}
        className="group relative cursor-grab rounded-[14px] border border-black/10 bg-[#ffffff] p-1.5 shadow-[0_6px_0_rgba(20,18,14,0.12),0_22px_42px_-12px_rgba(20,18,14,0.28)] select-none dark:border-white/14 dark:bg-[#1e1d1a] dark:shadow-[0_6px_0_rgba(0,0,0,0.45),0_24px_46px_-10px_rgba(0,0,0,0.65)]"
      >
        <div className="relative aspect-[3/4] overflow-hidden rounded-[9px] bg-[#efece5] dark:bg-[#121110]">
          <img
            src={plate.imageUrl}
            alt={plate.title}
            draggable={false}
            loading="eager"
            className="pointer-events-none size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.04]"
          />
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onQuickRemix(plate)
            }}
            className="absolute right-2 bottom-2 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-[#121110]/85 px-2.5 text-xs font-semibold text-white opacity-0 backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 hover:bg-[#c42f16]"
          >
            <WandSparklesIcon className="size-3" />
            <span>同款</span>
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-1 px-1">
          <span className="truncate text-xs font-semibold text-foreground">{plate.title}</span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{plate.tag}</span>
        </div>
      </motion.div>
    </motion.div>
  )
}

/** 独立子组件：仅在 plates 非空时挂载，保证 useScroll target ref 100% 已水合不报控制台错 */
function ScrollCinemaRibbon({
  plates,
  prefersReduced,
  onQuickRemixPlate,
}: {
  plates: DarkroomPlate[]
  prefersReduced: boolean | null
  onQuickRemixPlate: (plate: DarkroomPlate) => void
}) {
  const ribbonRef = useRef<HTMLElement | null>(null)
  const { scrollYProgress: ribbonScrollRaw } = useScroll({
    target: ribbonRef,
    offset: ['start end', 'end start'],
  })
  const ribbonSmooth = useSpring(ribbonScrollRaw, { stiffness: 100, damping: 24, mass: 0.35 })
  const topRowX = useTransform(ribbonSmooth, [0, 1], prefersReduced ? [0, 0] : [50, -240])
  const bottomRowX = useTransform(ribbonSmooth, [0, 1], prefersReduced ? [0, 0] : [-220, 60])

  const ribbonRowA = plates.slice(0, 7)
  const ribbonRowB =
    plates.length > 5 ? [...plates.slice(3), ...plates.slice(0, 3)].slice(0, 7) : plates

  return (
    <section
      ref={ribbonRef}
      className="relative w-full overflow-hidden border-t border-border/60 py-20 lg:py-26"
    >
      <div className="mx-auto mb-10 flex max-w-[1380px] flex-wrap items-end justify-between gap-5 px-4 sm:px-6 lg:px-10">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="ed-oval-stamp text-[#855B00] dark:text-[#F5C443]">NO. 02</span>
            <VariableProximityText
              text="GALLERY & CANVAS"
              className="text-xs tracking-[0.08em] text-muted-foreground"
            />
          </div>
          <h2 className="ed-display-serif text-3xl text-foreground sm:text-[42px]">
            灵感在流动，画布
            <EditorialInkAnnotation variant="kinpaku-mark">无边界</EditorialInkAnnotation>。
          </h2>
          <InkRevealParagraph
            className="max-w-lg text-sm text-muted-foreground"
            segments={['看见喜欢的，直接带回创作台。']}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <motion.div
            whileHover={prefersReduced ? undefined : 'hover'}
            whileTap={prefersReduced ? undefined : 'tap'}
            initial="rest"
            className="inline-flex"
          >
            <Link
              to="/gallery"
              onClick={() => playInkStamp()}
              className="ed-viewfinder-clip group relative inline-flex h-10 items-center gap-1.5 rounded-full bg-[#121110] px-5 text-xs font-semibold text-[#fafafa] shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(18,17,16,0.42)] transition-colors hover:bg-[#1f1e1b] dark:bg-[#f6f4f0] dark:text-[#121110] dark:hover:bg-white"
            >
              <ViewfinderCorners tone="obsidian" />
              <KineticRollText text="探索灵感画廊" className="relative z-10" />
              <ArrowRightIcon className="relative z-10 size-3.5" />
            </Link>
          </motion.div>
          <motion.div
            whileHover={prefersReduced ? undefined : 'hover'}
            whileTap={prefersReduced ? undefined : 'tap'}
            initial="rest"
            className="inline-flex"
          >
            <Link
              to="/canvas"
              onClick={() => playMechanicalSwitch(1.06)}
              className="ed-viewfinder-clip group relative inline-flex h-10 items-center gap-1.5 rounded-full bg-[#efece5] px-5 text-xs font-semibold text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.75),inset_0_0_0_1px_rgba(20,18,14,0.12)] transition-colors hover:bg-[#e6e1d6] dark:bg-[#22211e] dark:text-[#fafafa] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_0_0_1px_rgba(255,255,255,0.14)] dark:hover:bg-[#2c2a26]"
            >
              <ViewfinderCorners tone="paper" />
              <LayersIcon className="relative z-10 size-3.5 text-[#D9381E]" />
              <KineticRollText text="无限画布" className="relative z-10" />
            </Link>
          </motion.div>
        </div>
      </div>

      <div
        style={{
          perspective: '1200px',
          maskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
          WebkitMaskImage: 'linear-gradient(to right, transparent, black 5%, black 95%, transparent)',
        }}
        className="w-full space-y-4"
      >
        <motion.div style={{ x: topRowX }} className="flex w-max gap-4 px-6">
          {[...ribbonRowA, ...ribbonRowA].map((plate, i) => (
            <motion.div
              key={`row-a-${plate.id}-${i}`}
              whileHover={prefersReduced ? undefined : { y: -10, rotate: 0, scale: 1.04 }}
              transition={MOTION_SPRING_TACTILE}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') playBrassDialTick()
              }}
              className="group relative w-[200px] shrink-0 overflow-hidden rounded-[16px] border border-border/80 bg-card p-1.5 shadow-[0_14px_32px_-16px_rgba(20,18,14,0.28)] sm:w-[232px]"
            >
              <div className="relative aspect-[4/5] overflow-hidden rounded-[11px] bg-muted">
                <img
                  src={plate.imageUrl}
                  alt={plate.title}
                  loading="lazy"
                  className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                />
                <button
                  type="button"
                  onClick={() => onQuickRemixPlate(plate)}
                  className="absolute right-2.5 bottom-2.5 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-[#121110]/85 px-3 text-xs font-semibold text-white opacity-0 backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 hover:bg-[#c42f16]"
                >
                  <WandSparklesIcon className="size-3" />
                  <span>一键同款</span>
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 pb-0.5 text-xs">
                <span className="truncate font-semibold text-foreground">{plate.title}</span>
                <span className="shrink-0 font-mono text-muted-foreground">{plate.tag}</span>
              </div>
            </motion.div>
          ))}
        </motion.div>

        <motion.div style={{ x: bottomRowX }} className="flex w-max gap-4 px-6">
          {[...ribbonRowB, ...ribbonRowB].map((plate, i) => (
            <motion.div
              key={`row-b-${plate.id}-${i}`}
              whileHover={prefersReduced ? undefined : { y: -10, scale: 1.04 }}
              transition={MOTION_SPRING_TACTILE}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') playBrassDialTick()
              }}
              className="group relative w-[200px] shrink-0 overflow-hidden rounded-[16px] border border-border/80 bg-card p-1.5 shadow-[0_14px_32px_-16px_rgba(20,18,14,0.28)] sm:w-[232px]"
            >
              <div className="relative aspect-[4/5] overflow-hidden rounded-[11px] bg-muted">
                <img
                  src={plate.imageUrl}
                  alt={plate.title}
                  loading="lazy"
                  className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                />
                <button
                  type="button"
                  onClick={() => onQuickRemixPlate(plate)}
                  className="absolute right-2.5 bottom-2.5 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-[#121110]/85 px-3 text-xs font-semibold text-white opacity-0 backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100 hover:bg-[#c42f16]"
                >
                  <WandSparklesIcon className="size-3" />
                  <span>一键同款</span>
                </button>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 px-1.5 pb-0.5 text-xs">
                <span className="truncate font-semibold text-foreground">{plate.title}</span>
                <span className="shrink-0 font-mono text-muted-foreground">{plate.tag}</span>
              </div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    </section>
  )
}

export function LivingDarkroomStage({
  plates,
  sprites,
  selectedSpriteId,
  onSelectSprite,
  onApplyFormula,
  atelierPoses,
  atelierCostumes,
  atelierPortraits,
  archiveCounts,
  draftPrompt,
  onDraftPromptChange,
  onLaunchStudio,
  onQuickRemixPlate,
  totalArchiveCount,
}: LivingDarkroomStageProps) {
  const prefersReduced = useReducedMotion()

  // ==================== 1. 活桌面状态：动态精灵执笔选择、打字盯字联动、拖拽层级 ====================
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

  const [plateZMap, setPlateZMap] = useState<Record<string, number>>({})
  const zCounterRef = useRef(25)
  const [hasDraggedPlates, setHasDraggedPlates] = useState(false)
  const [resetDeskKey, setResetDeskKey] = useState(0)

  useEffect(() => {
    return () => {
      if (typingTimerRef.current !== null) window.clearTimeout(typingTimerRef.current)
    }
  }, [])

  const { scrollYProgress: heroScrollRaw } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  })
  const heroScroll = useSpring(heroScrollRaw, { stiffness: 120, damping: 24, mass: 0.3 })

  const handleHeroPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || prefersReduced) return
    const el = heroRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const rx = (e.clientX - rect.left) / rect.width
    const ry = (e.clientY - rect.top) / rect.height
    pointerTiltRef.current.nx = Math.max(-1, Math.min(1, rx * 2 - 1))
    pointerTiltRef.current.ny = Math.max(-1, Math.min(1, ry * 2 - 1))
    pointerTiltRef.current.active = true
    if (heroSpotRef.current) {
      heroSpotRef.current.style.setProperty('--hx', `${(rx * 100).toFixed(1)}%`)
      heroSpotRef.current.style.setProperty('--hy', `${(ry * 100).toFixed(1)}%`)
    }
  }

  const handleHeroPointerLeave = () => {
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
    setPokedState((prev) => {
      const cur = prev[sprite.providerId]
      const nextCombo = (cur?.combo ?? 0) + 1
      if (alreadySelected) {
        playSpritePoke(sprite.providerId, nextCombo)
      } else {
        playSpriteSelect(sprite.providerId)
      }
      return {
        ...prev,
        [sprite.providerId]: {
          combo: nextCombo,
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
    onLaunchStudio('prompt')
  }

  const deskPlates = plates.slice(0, 6)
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
        onPointerMove={handleHeroPointerMove}
        onPointerLeave={handleHeroPointerLeave}
        className="relative flex min-h-[calc(100svh-3.75rem)] w-full flex-col items-center justify-center overflow-hidden px-4 pt-10 pb-14 sm:px-6 lg:px-10"
      >
        {/* 微妙的暗房纸面追光氛围层（仅作用于当前桌面背景，非紫蓝霓虹） */}
        <div
          ref={heroSpotRef}
          aria-hidden="true"
          style={
            {
              '--hx': '50%',
              '--hy': '42%',
              background:
                'radial-gradient(640px circle at var(--hx) var(--hy), rgba(229,169,24,0.13), transparent 64%)',
            } as React.CSSProperties
          }
          className="pointer-events-none absolute inset-0 z-0"
        />

        {/* 建筑点阵桌布微纹 */}
        <div
          aria-hidden="true"
          style={{
            backgroundImage:
              'radial-gradient(circle, currentColor 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
          className="pointer-events-none absolute inset-0 z-0 text-foreground/[0.06] dark:text-white/[0.06]"
        />

        {/* 四周 6 张真实可拖拽抛甩的立体印相样片（滚动时沿径向景深飞散出屏） */}
        <div className="pointer-events-none absolute inset-0 z-10 mx-auto max-w-[1520px]">
          {deskPlates.map((plate, idx) => {
            const layout = FLOATING_CARD_LAYOUT[idx]
            if (!layout) return null
            return (
              <DraggableDeskPlate
                key={plate.id}
                plate={plate}
                layout={layout}
                zIndex={plateZMap[plate.id] ?? 12 + idx}
                resetKey={resetDeskKey}
                scrollProgress={heroScroll}
                prefersReduced={prefersReduced}
                onBringToFront={() => {
                  zCounterRef.current += 1
                  setPlateZMap((prev) => ({ ...prev, [plate.id]: zCounterRef.current }))
                }}
                onDragged={() => setHasDraggedPlates(true)}
                onQuickRemix={onQuickRemixPlate}
              />
            )
          })}
        </div>

        {/* 中央主角：东方画册宋体宣言 × 可变字重眉标 + 趴在启动条上的 3 只活物 3D 小精灵 + 光学取景器实体快门键 */}
        <div className="relative z-30 mx-auto flex w-full max-w-[760px] flex-col items-center text-center">
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: MOTION_EASE_OUT }}
            className="mb-6 flex flex-wrap items-center justify-center gap-2.5 text-xs text-muted-foreground"
          >
            <span className="ed-oval-stamp bg-card/85 text-foreground backdrop-blur-md">
              <span className="size-1.5 rounded-full bg-[#D9381E]" />
              <VariableProximityText
                text="CASTDECK ATELIER"
                fromWeight={500}
                toWeight={860}
                className="tracking-[0.09em]"
              />
            </span>
            <span aria-hidden="true" className="text-[#D9381E] dark:text-[#F5C443]">
              ✦
            </span>
            <span className="ed-oval-stamp bg-card/75 text-[#855B00] backdrop-blur-md dark:text-[#F5C443]">
              {totalArchiveCount.toLocaleString('zh-CN')}+ 实体标本
            </span>
          </motion.div>

          <motion.h1
            initial={prefersReduced ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.04, ease: MOTION_EASE_OUT }}
            className="ed-display-serif text-[2.5rem] leading-[1.14] text-foreground sm:text-6xl lg:text-[68px]"
          >
            <EditorialTextEffect text="让每一束灵感，" stagger={0.032} />
            <br />
            <EditorialTextEffect text="在暗房里" delay={0.18} stagger={0.032} />
            <EditorialInkAnnotation
              variant="kinpaku-mark"
              className="mx-1 text-[#855B00] dark:text-[#F5C443]"
            >
              活过来
            </EditorialInkAnnotation>
            。
          </motion.h1>

          <InkRevealParagraph
            className="mt-5 max-w-xl text-sm text-muted-foreground sm:text-base"
            segments={[
              '一句话显影，',
              '或带图重绘、',
              <EditorialInkAnnotation key="e1" variant="vermilion-underline" className="mx-1 text-foreground">
                灵感拆图
              </EditorialInkAnnotation>,
              '与无限画布。',
            ]}
          />

          {/* 动态 N 只活画笔小精灵：点谁派谁执笔、打字时低头盯字晃笔（零画师代号，自动响应增删） */}
          {sprites.length > 0 && (
            <div className="relative z-30 mt-10 -mb-2 flex flex-wrap items-end justify-center gap-1 sm:gap-3.5 md:gap-5">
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

          {/* 悬浮暗房指令条（顶部微光与左侧火花随所选精灵画笔色联动） */}
          <motion.form
            initial={prefersReduced ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.14, ease: MOTION_EASE_OUT }}
            onSubmit={handlePromptSubmit}
            className="relative z-30 w-full overflow-hidden rounded-[24px] border border-border/90 bg-card/95 p-2.5 shadow-[0_8px_0_rgba(20,18,14,0.06),0_26px_60px_-18px_rgba(20,18,14,0.22)] backdrop-blur-xl dark:border-white/14 dark:bg-[#161513]/95 dark:shadow-[0_8px_0_rgba(0,0,0,0.4),0_28px_64px_-16px_rgba(0,0,0,0.68)]"
          >
            {activeSprite && (
              <span
                aria-hidden="true"
                style={{
                  background: `linear-gradient(90deg, transparent, ${activeSprite.brushColorHex}, transparent)`,
                }}
                className="pointer-events-none absolute inset-x-10 top-0 h-[2px] opacity-65 transition-[background] duration-300"
              />
            )}
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-2.5 px-3">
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
                  placeholder="描述主体、光影或胶片情绪，按 Enter 立即进入暗房…"
                  className="h-11 min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
                />
              </div>

              {/* 主显影快门胶囊按钮 */}
              <ViewfinderButton
                type="submit"
                tone="vermilion"
                size="lg"
                foley="none"
                className="w-full sm:w-auto"
              >
                <KineticRollText text="立即显影" />
                <ArrowRightIcon className="size-4" />
              </ViewfinderButton>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-2 pt-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_MOODS.map((m) => (
                  <button
                    key={m.label}
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      onDraftPromptChange(m.text)
                      triggerTypingPulse()
                    }}
                    className="ed-oval-stamp cursor-pointer bg-secondary/45 text-foreground/85 transition-colors hover:border-[#D9381E]/60 hover:bg-[#D9381E]/8 hover:text-foreground dark:hover:border-[#F5C443]/60"
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <button
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(1.04)
                    onLaunchStudio('edit')
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium transition-colors hover:text-foreground"
                >
                  <WandSparklesIcon className="size-3.5 text-[#E5A918]" />
                  <span>带图重绘</span>
                </button>
                <span aria-hidden="true" className="h-3 w-px bg-border" />
                <Link
                  to="/extract"
                  onClick={() => playMechanicalSwitch(1.02)}
                  className="inline-flex items-center gap-1 font-medium transition-colors hover:text-foreground"
                >
                  <ScissorsIcon className="size-3.5 text-[#19857B]" />
                  <span>灵感拆图</span>
                </Link>
              </div>
            </div>
          </motion.form>

          {hasDraggedPlates && (
            <div className="mt-4 flex items-center justify-center">
              <button
                type="button"
                onClick={() => {
                  playInkStamp()
                  setResetDeskKey((k) => k + 1)
                  setHasDraggedPlates(false)
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/60"
              >
                <RotateCcwIcon className="size-3" />
                <span>整理桌面</span>
              </button>
            </div>
          )}

          {/* 移动端专属轻量横向样片窥视条（替代桌面四周漂浮卡，绝非长瀑布流） */}
          {deskPlates.length > 0 && (
            <div className="no-scrollbar mt-7 flex w-full snap-x snap-mandatory gap-3 overflow-x-auto pb-1 lg:hidden">
              {deskPlates.map((plate) => (
                <button
                  key={plate.id}
                  type="button"
                  onClick={() => onQuickRemixPlate(plate)}
                  className="w-[136px] shrink-0 snap-start overflow-hidden rounded-[12px] border border-border bg-card p-1 text-left shadow-sm"
                >
                  <div className="aspect-[3/4] overflow-hidden rounded-[8px] bg-muted">
                    <img
                      src={plate.imageUrl}
                      alt={plate.title}
                      loading="eager"
                      className="size-full object-cover object-top"
                    />
                  </div>
                  <div className="mt-1 truncate px-1 text-xs font-semibold text-foreground">
                    {plate.title}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
       * STAGE 2 · 姿势 + 服装 + 人像 + ？ = 一张成品（真实素材对应真实成片）
       * ==================================================================== */}
      <FormulaShowcaseStage onApplyFormula={onApplyFormula} />

      {/* ====================================================================
       * STAGE 3 · 随滚反向流动的 3D 透视胶片长河（灵动导流 /gallery & /canvas）
       * ==================================================================== */}
      {plates.length > 0 && (
        <ScrollCinemaRibbon
          plates={plates}
          prefersReduced={prefersReduced}
          onQuickRemixPlate={onQuickRemixPlate}
        />
      )}

      {/* ====================================================================
       * STAGE 4 · 全屏滚轴四幕变形剧场（寻姿 → 挑衣 → 定妆 → 镜头显影）
       * ==================================================================== */}
      <AtelierKineticShowcase
        sprites={sprites}
        poses={atelierPoses}
        costumes={atelierCostumes}
        portraits={atelierPortraits}
        counts={archiveCounts}
      />
    </div>
  )
}
