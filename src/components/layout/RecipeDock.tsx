import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from '@tanstack/react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  LayersIcon,
  LoaderCircleIcon,
  PaperclipIcon,
  PersonStandingIcon,
  ShirtIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import {
  AnimatedDicesIcon,
  AnimatedSparklesIcon,
  type AnimatedIconHandle,
} from '@/components/motion/AnimatedLucideIcons'
import { TactileHoldButton } from '@/components/motion/SignatureBlocks'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { isContainCostumeSource, selectCostumeView } from '@/lib/costumeSources'
import { MOTION_EASE_OUT, MOTION_SPRING_TACTILE, useOffscreenPauseRef } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl, toPrivateThumbUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'

type CoreSlot = 'portrait' | 'costume' | 'pose'

const SLOT_SPARK_ANGLES = [-55, -22, 12, 46, 130, 215]
const SLOT_SPARK_COLORS: Record<CoreSlot, string> = {
  portrait: '#E5A918',
  costume: '#19857B',
  pose: '#D9381E',
}

function SlotSparkBurst({ slot, burstKey }: { slot: CoreSlot; burstKey: number }) {
  if (!burstKey) return null
  const color = SLOT_SPARK_COLORS[slot]
  return (
    <span
      key={burstKey}
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 left-1/2 z-20 size-0"
    >
      {SLOT_SPARK_ANGLES.map((deg, idx) => (
        <span
          key={deg}
          className="hp-spark-dot absolute top-0 left-0 size-1.5 rounded-full"
          style={{
            backgroundColor: idx % 2 === 0 ? color : '#FFFFFF',
            boxShadow: `0 0 6px ${color}`,
            ['--spark-a' as string]: `${deg}deg`,
          }}
        />
      ))}
    </span>
  )
}

export function RecipeDock() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const isRedrawPick = useLocation({ select: (l) => l.searchStr.includes('pickFor=redraw') })
  const { recipe, hasRunningJob } = useStudioShallow((s) => ({
    recipe: s.recipe,
    hasRunningJob:
      s.isSubmitting ||
      s.history.some((item) => item.status === 'processing' || item.status === 'queued'),
  }))
  const {
    setPortrait,
    setCostume,
    setPose,
    removeExtraImage,
    toggleRecipePoseDepth,
    clearRecipe,
    randomizeRecipe,
  } = useStudioActions()
  const qc = useQueryClient()
  const prefersReduced = useReducedMotion()
  const dockPauseRef = useOffscreenPauseRef<HTMLDivElement>()

  const slotCardExit = prefersReduced
    ? { opacity: 0, transition: { duration: 0.08 } }
    : {
        opacity: 0,
        y: -18,
        scale: 0.84,
        rotate: -6,
        filter: 'blur(3px)',
        transition: { duration: 0.22, ease: MOTION_EASE_OUT },
      }

  const removePoseCard = () => setPose(null)
  const removeCostumeCard = () => setCostume(null)
  const removePortraitCard = () => setPortrait(null)

  const [randomizing, setRandomizing] = useState(false)
  const diceIconRef = useRef<AnimatedIconHandle | null>(null)
  const miniDiceIconRef = useRef<AnimatedIconHandle | null>(null)
  const sparklesIconRef = useRef<AnimatedIconHandle | null>(null)
  const dockGlassRef = useRef<HTMLDivElement | null>(null)
  const ctaLinkRef = useRef<HTMLAnchorElement | null>(null)
  const impactTimerRef = useRef<number | null>(null)
  const igniteTimerRef = useRef<number | null>(null)
  const [sparkKeys, setSparkKeys] = useState<Record<CoreSlot, number>>({
    portrait: 0,
    costume: 0,
    pose: 0,
  })
  const [ctaIgniteKey, setCtaIgniteKey] = useState(0)

  const extraImages = recipe.extraImages || []
  const extraCount = extraImages.length
  const coreSlotsFilled = [recipe.portrait, recipe.costume, recipe.pose].filter(Boolean).length
  const hasAnyItem = coreSlotsFilled > 0 || extraCount > 0
  const isFullReady = coreSlotsFilled === 3
  const prevReadyRef = useRef(isFullReady)
  const isHome = pathname === '/blindbox'
  const isReferenceLibrary =
    pathname.startsWith('/poses') ||
    pathname.startsWith('/costumes') ||
    pathname.startsWith('/portraits')

  // 三大参考库进入时默认折叠为迷你胶囊不遮挡参考图，首次选入或点击时再展开；盲盒页始终展开作为落槽台
  const [minimized, setMinimized] = useState(true)
  const prevHasAnyRef = useRef(hasAnyItem)

  useEffect(() => {
    if (!prevHasAnyRef.current && hasAnyItem) {
      setMinimized(false)
    }
    prevHasAnyRef.current = hasAnyItem
  }, [hasAnyItem])

  // 监听盲盒单卡或整包落槽撞击：槽位 Q 弹 + 星芒迸发 + 整条配方坞按落点左/中/右微倾抖动 + 三槽满员点燃主按钮
  useEffect(() => {
    const slotPopTimers = new Set<number>()
    const onImpact = (e: Event) => {
      const detail = (e as CustomEvent<{ slot?: CoreSlot; index?: number; isFinal?: boolean }>).detail
      const slot = detail?.slot
      if (!slot) return

      const slotEl = document.querySelector<HTMLElement>(`[data-dock-slot="${slot}"]`)
      if (slotEl) {
        slotEl.classList.remove('hp-slot-pop')
        void slotEl.offsetWidth
        slotEl.classList.add('hp-slot-pop')
        const tid = window.setTimeout(() => {
          slotPopTimers.delete(tid)
          slotEl.classList.remove('hp-slot-pop')
        }, 480)
        slotPopTimers.add(tid)
      }
      setSparkKeys((prev) => ({ ...prev, [slot]: prev[slot] + 1 }))

      const glass = dockGlassRef.current
      if (glass) {
        // 槽位物理顺序：左 pose、中 costume、右 portrait
        const cls =
          slot === 'pose'
            ? 'dock-impact-left'
            : slot === 'costume'
              ? 'dock-impact-center'
              : 'dock-impact-right'
        glass.classList.remove('dock-impact-left', 'dock-impact-center', 'dock-impact-right')
        void glass.offsetWidth
        glass.classList.add(cls)
        if (impactTimerRef.current) window.clearTimeout(impactTimerRef.current)
        impactTimerRef.current = window.setTimeout(() => {
          glass.classList.remove('dock-impact-left', 'dock-impact-center', 'dock-impact-right')
        }, 300)
      }

      if (detail?.isFinal) {
        setCtaIgniteKey((k) => k + 1)
      }
    }

    window.addEventListener('recipe-dock-impact', onImpact)
    return () => {
      window.removeEventListener('recipe-dock-impact', onImpact)
      if (impactTimerRef.current) window.clearTimeout(impactTimerRef.current)
      slotPopTimers.forEach((tid) => window.clearTimeout(tid))
      slotPopTimers.clear()
    }
  }, [])

  // 任意方式补齐第 3 个槽位时，点燃「立即合成」按钮唤醒波纹
  useEffect(() => {
    if (!prevReadyRef.current && isFullReady) {
      setCtaIgniteKey((k) => k + 1)
    }
    prevReadyRef.current = isFullReady
  }, [isFullReady])

  useEffect(() => {
    if (!ctaIgniteKey) return
    const btn = ctaLinkRef.current
    if (!btn) return
    btn.classList.remove('cta-ignite')
    void btn.offsetWidth
    btn.classList.add('cta-ignite')
    if (igniteTimerRef.current) window.clearTimeout(igniteTimerRef.current)
    igniteTimerRef.current = window.setTimeout(() => {
      btn.classList.remove('cta-ignite')
    }, 560)
    return () => {
      if (igniteTimerRef.current) window.clearTimeout(igniteTimerRef.current)
    }
  }, [ctaIgniteKey])

  // 严格白名单：仅在三大参考库与盲盒抽卡页出现，且转绘选图模式 (?pickFor=redraw) 下隐藏
  if ((!isHome && !isReferenceLibrary) || isRedrawPick) {
    return null
  }

  const handleRandom = async () => {
    if (randomizing) return
    setRandomizing(true)
    try {
      const [posesRes, costumes, portraits] = await Promise.all([
        qc.ensureQueryData(posesQuery),
        qc.ensureQueryData(costumesQuery),
        qc.ensureQueryData(portraitsQuery),
      ])
      randomizeRecipe({
        poses: posesRes.items,
        costumes,
        portraits,
      })
    } catch {
      toast.error('素材库加载失败，请稍后重试')
    } finally {
      setRandomizing(false)
    }
  }

  const toggleMinimized = (next: boolean) => {
    setMinimized(next)
  }

  if (!isHome && minimized) {
    return (
      <motion.div
        key="dock-mini"
        layout="position"
        initial={prefersReduced ? false : { opacity: 0, y: 10, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={MOTION_SPRING_TACTILE}
        className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto mt-2 w-fit max-w-[calc(100vw-1rem)] px-2 sm:max-w-[calc(100vw-1.5rem)]"
      >
        <div
          data-frosted-surface
          className="flex items-center gap-1.5 rounded-full border border-border/90 bg-card/95 px-1.5 py-1 text-foreground shadow-[0_12px_32px_-10px_rgba(20,18,14,0.16)] backdrop-blur-md sm:px-2 sm:py-1.5 dark:bg-[#191815]/95 dark:shadow-[0_14px_38px_rgba(0,0,0,0.55)]"
        >
          <button
            type="button"
            onClick={() => toggleMinimized(false)}
            aria-label="展开底部参考组合栏"
            title="展开底部参考组合栏"
            className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-secondary/75 px-3.5 text-xs font-semibold text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.97] sm:h-8 sm:px-3"
          >
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className={cn('size-2 rounded-full', recipe.pose ? 'bg-[#D9381E]' : 'bg-foreground/20')} />
              <span className={cn('size-2 rounded-full', recipe.costume ? 'bg-[#19857B]' : 'bg-foreground/20')} />
              <span className={cn('size-2 rounded-full', recipe.portrait ? 'bg-[#E5A918]' : 'bg-foreground/20')} />
            </span>
            <span className="whitespace-nowrap">
              参考组合 {coreSlotsFilled}/3{extraCount > 0 ? ` +${extraCount}` : ''}
            </span>
            <ChevronUpIcon className="size-3.5 text-muted-foreground" />
          </button>

          <button
            type="button"
            disabled={randomizing}
            onClick={handleRandom}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') miniDiceIconRef.current?.startAnimation()
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') miniDiceIconRef.current?.stopAnimation()
            }}
            aria-label="随机抽一套参考组合"
            title="随机抽一套参考组合"
            className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95 disabled:cursor-wait disabled:opacity-50 sm:size-8"
          >
            <AnimatedDicesIcon
              ref={miniDiceIconRef}
              className={cn('size-4 text-[#855B00] sm:size-3.5 dark:text-[#E5A918]', randomizing && 'animate-spin')}
              size={15}
            />
          </button>

          <Link
            to="/studio"
            search={{ mode: 'recipe' }}
            data-dock-cta
            className={cn(
              'inline-flex h-11 items-center gap-1 rounded-full px-4 text-xs font-semibold whitespace-nowrap transition-[scale,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:h-8 sm:px-3',
              isHome
                ? 'border border-border bg-card text-foreground hover:bg-muted'
                : isFullReady
                  ? 'skin-accent-btn'
                  : 'bg-foreground text-background hover:opacity-90'
            )}
          >
            <span>{hasRunningJob ? '绘制中…' : '去创作台'}</span>
            <ArrowRightIcon className="size-3" />
          </Link>
        </div>
      </motion.div>
    )
  }

  return (
    <motion.div
      ref={dockPauseRef}
      key="dock-expanded"
      layout="position"
      initial={prefersReduced ? false : { opacity: 0, y: 12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={MOTION_SPRING_TACTILE}
      className={cn(
        isHome
          ? 'z-30 mx-auto w-fit max-w-[calc(100vw-0.75rem)] shrink-0 px-1.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:max-w-[calc(100vw-1.5rem)] sm:px-2'
          : 'sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto mt-2 w-fit max-w-[calc(100vw-0.75rem)] px-1.5 sm:max-w-[calc(100vw-1.5rem)] sm:px-2 [@media(max-height:30rem)]:static'
      )}
    >
      <div
        ref={dockGlassRef}
        data-frosted-surface
        data-impeccable-ignore="nested-cards"
        className={cn(
          'relative overflow-visible rounded-[22px] border border-border/90 bg-card/95 p-2 text-foreground shadow-[0_14px_38px_-12px_rgba(20,18,14,0.16)] backdrop-blur-md sm:rounded-[24px] sm:px-3.5 sm:py-3 dark:bg-[#191815]/95 dark:shadow-[0_18px_46px_rgba(0,0,0,0.55)]',
          isFullReady && 'border-[#C42F16]/35 dark:border-[#E5A918]/40'
        )}
      >
        {!isHome && (
          <button
            type="button"
            onClick={() => toggleMinimized(true)}
            aria-label="收起底部参考组合栏"
            title="收起底部参考组合栏"
            className="absolute -top-5 right-1 z-20 inline-flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] sm:-top-3 sm:right-2.5 sm:size-7"
          >
            <span className="inline-flex size-7 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-xs transition-colors hover:bg-muted hover:text-foreground">
              <ChevronDownIcon className="size-3.5" />
            </span>
          </button>
        )}

        {/* 底部极细进度指示线 */}
        <div className="pointer-events-none absolute inset-x-5 bottom-0 h-[2px] overflow-hidden rounded-b-[24px] bg-border/60">
          <motion.div
            animate={{ scaleX: coreSlotsFilled / 3 }}
            transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
            className={cn(
              'h-full w-full origin-left transition-colors duration-250',
              isFullReady ? 'bg-[#C42F16] dark:bg-[#E5A918]' : 'bg-foreground/75'
            )}
          />
        </div>

        <div
          className={cn(
            'flex gap-2 sm:flex-row sm:items-center sm:gap-3.5',
            extraCount > 0 ? 'flex-col sm:flex-row' : 'flex-row items-center'
          )}
        >
          {/* 三张纯图像配方卡槽 + 可选附加参考卡管理 */}
          <div className="flex shrink-0 items-center gap-1.5 rounded-xl bg-muted/70 p-1 sm:gap-2 sm:rounded-2xl sm:p-1.5">
            {/* Slot 1: Pose */}
            <div data-dock-slot="pose" className="group/slot relative shrink-0">
              <SlotSparkBurst slot="pose" burstKey={sparkKeys.pose} />
              <AnimatePresence mode="popLayout" initial={false}>
                {recipe.pose ? (
                  <motion.div
                    key={`${recipe.pose.id}-${Boolean(recipe.pose.useDepth)}`}
                    initial={{ opacity: 0.5, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={slotCardExit}
                    transition={MOTION_SPRING_TACTILE}
                    className="relative"
                  >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title={`${recipe.pose.姿势名称}${recipe.pose.角度 ? ` · ${recipe.pose.角度}` : ''}`}
                        aria-label={`检查姿势参考：${recipe.pose.姿势名称}`}
                        className={cn(
                          'block h-[58px] w-[44px] cursor-pointer overflow-hidden rounded-lg border border-[#D9381E]/55 shadow-xs ring-1 ring-[#D9381E]/30 transition-transform duration-180 ease-[var(--ease-out)] hover:scale-[1.03] hover:ring-[#D9381E]/75 sm:h-[92px] sm:w-[70px] sm:rounded-xl',
                          recipe.pose.useDepth ? 'bg-[#22211E]' : 'bg-[#F5F2EB] dark:bg-[#EAE5DA]'
                        )}
                      >
                        <img
                          src={referenceImageUrl(poseThumbPath(recipe.pose))}
                          alt={recipe.pose.姿势名称}
                          className="size-full object-contain"
                        />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="center" sideOffset={10} className="w-64 rounded-2xl p-3">
                      <div className="flex items-start gap-3">
                        <img
                          src={referenceImageUrl(poseThumbPath(recipe.pose))}
                          alt={recipe.pose.姿势名称}
                          className={cn(
                            'h-20 w-15 shrink-0 rounded-xl border border-border object-contain',
                            recipe.pose.useDepth ? 'bg-[#22211E]' : 'bg-[#F5F2EB] dark:bg-[#EAE5DA]'
                          )}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold text-[#D9381E]">姿势</div>
                          <div className="line-clamp-2 text-xs font-bold leading-snug">
                            {recipe.pose.姿势名称}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {[recipe.pose.角度, recipe.pose.useDepth ? '深度图' : '原图']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                      </div>
                      <DropdownMenuSeparator className="my-2.5" />
                      <div className="flex flex-col gap-1.5">
                        {hasPoseDepthMap(recipe.pose) && (
                          <button
                            type="button"
                            onClick={toggleRecipePoseDepth}
                            className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
                          >
                            <span>底图模式：{recipe.pose.useDepth ? '深度图' : '原图'}</span>
                            <span className="text-xs text-[#D9381E]">切换</span>
                          </button>
                        )}
                        <div className="flex items-center gap-1.5">
                          <DropdownMenuItem
                            asChild
                            className="flex-1 cursor-pointer justify-center gap-1 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus:bg-muted"
                          >
                            <Link to="/poses">
                              <ExternalLinkIcon className="size-3" />
                              <span>去素材库换卡</span>
                            </Link>
                          </DropdownMenuItem>
                          <button
                            type="button"
                            onClick={removePoseCard}
                            className="inline-flex cursor-pointer items-center justify-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
                          >
                            <Trash2Icon className="size-3" />
                            <span>移除</span>
                          </button>
                        </div>
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  {hasPoseDepthMap(recipe.pose) && (
                    <button
                      type="button"
                      onClick={toggleRecipePoseDepth}
                      title="切换原图或深度图"
                      aria-label={`切换原图或深度图，当前为${recipe.pose.useDepth ? '深度图' : '原图'}`}
                      className={cn(
                        'absolute bottom-1 left-1 z-10 hidden h-5 cursor-pointer items-center rounded-md px-1.5 text-xs font-bold leading-none shadow-xs backdrop-blur-xs transition-colors sm:inline-flex',
                        recipe.pose.useDepth
                          ? 'bg-[#C42F16] text-white'
                          : 'border border-white/15 bg-[#1A1916]/85 text-white hover:bg-[#1A1916]'
                      )}
                    >
                      {recipe.pose.useDepth ? '深' : '原'}
                    </button>
                  )}
                  <button
                    type="button"
                    title="清除姿势参考图"
                    aria-label="清除姿势参考图"
                    onClick={removePoseCard}
                    className="absolute -top-1.5 -right-1.5 z-10 hidden size-5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:border-destructive/40 hover:bg-destructive hover:text-white sm:flex"
                  >
                    <XIcon className="size-3" />
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="pose-empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
                >
                  <Link
                    to="/poses"
                    title="选择姿势参考图"
                    aria-label="选择姿势参考图"
                    className="group/empty relative flex h-[58px] w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border/90 bg-card/55 text-muted-foreground transition-colors duration-150 hover:border-[#D9381E]/75 hover:bg-card hover:text-foreground sm:h-[92px] sm:w-[70px] sm:gap-1 sm:rounded-xl"
                  >
                    <PersonStandingIcon className="size-4 text-[#D9381E] transition-transform group-hover/empty:scale-110 sm:size-5" />
                    <span className="text-xs font-medium leading-none">姿势</span>
                  </Link>
                </motion.div>
              )}
              </AnimatePresence>
            </div>

            {/* Slot 2: Costume */}
            <div data-dock-slot="costume" className="group/slot relative shrink-0">
              <SlotSparkBurst slot="costume" burstKey={sparkKeys.costume} />
              <AnimatePresence mode="popLayout" initial={false}>
              {recipe.costume ? (
                <motion.div
                  key={`${recipe.costume.id}-${recipe.costume.selectedView || 'front'}`}
                  initial={{ opacity: 0.5, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={slotCardExit}
                  transition={MOTION_SPRING_TACTILE}
                  className="relative"
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title={recipe.costume.服装名称}
                        aria-label={`检查服装参考：${recipe.costume.服装名称}`}
                        className="block h-[58px] w-[44px] cursor-pointer overflow-hidden rounded-lg border border-[#19857B]/55 bg-card shadow-xs ring-1 ring-[#19857B]/30 transition-transform duration-180 ease-[var(--ease-out)] hover:scale-[1.03] hover:ring-[#19857B]/75 sm:h-[92px] sm:w-[70px] sm:rounded-xl"
                      >
                        <img
                          src={referenceImageUrl(recipe.costume.缩略图)}
                          alt={recipe.costume.服装名称}
                          className={cn(
                            'size-full',
                            isContainCostumeSource(recipe.costume.source)
                              ? 'bg-[#ECE9E2] object-contain dark:bg-[#1E1D1A]'
                              : 'object-cover object-[50%_15%]'
                          )}
                        />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="center" sideOffset={10} className="w-64 rounded-2xl p-3">
                      <div className="flex items-start gap-3">
                        <img
                          src={referenceImageUrl(recipe.costume.缩略图)}
                          alt={recipe.costume.服装名称}
                          className={cn(
                            'h-20 w-15 shrink-0 rounded-xl border border-border bg-muted/30',
                            isContainCostumeSource(recipe.costume.source)
                              ? 'object-contain'
                              : 'object-cover object-top'
                          )}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold text-[#116E65] dark:text-[#4FD1C5]">服装</div>
                          <div className="line-clamp-2 text-xs font-bold leading-snug">
                            {recipe.costume.服装名称}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {recipe.costume.分类}
                            {recipe.costume.selectedView && recipe.costume.views?.length
                              ? ` · ${recipe.costume.views.find((v) => v.id === recipe.costume?.selectedView)?.label || recipe.costume.selectedView}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      {recipe.costume.views && recipe.costume.views.length > 1 && (
                        <>
                          <DropdownMenuSeparator className="my-2.5" />
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                              <LayersIcon className="size-3" />
                              <span>切换服装视角</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1">
                              {recipe.costume.views.map((v) => {
                                const active = (recipe.costume?.selectedView || 'front') === v.id
                                return (
                                  <button
                                    key={v.id}
                                    type="button"
                                    onClick={() => {
                                      if (recipe.costume) {
                                        setCostume(selectCostumeView(recipe.costume, v.id))
                                      }
                                    }}
                                    className={cn(
                                      'cursor-pointer rounded-lg py-1 text-xs font-medium transition-colors',
                                      active
                                        ? 'bg-[#19857B] text-white'
                                        : 'border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                                    )}
                                  >
                                    {v.label}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </>
                      )}
                      <DropdownMenuSeparator className="my-2.5" />
                      <div className="flex items-center gap-1.5">
                        <DropdownMenuItem
                          asChild
                          className="flex-1 cursor-pointer justify-center gap-1 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus:bg-muted"
                        >
                          <Link to="/costumes">
                            <ExternalLinkIcon className="size-3" />
                            <span>去素材库换卡</span>
                          </Link>
                        </DropdownMenuItem>
                        <button
                          type="button"
                          onClick={removeCostumeCard}
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
                        >
                          <Trash2Icon className="size-3" />
                          <span>移除</span>
                        </button>
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <button
                    type="button"
                    title="清除服装参考图"
                    aria-label="清除服装参考图"
                    onClick={removeCostumeCard}
                    className="absolute -top-1.5 -right-1.5 z-10 hidden size-5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:border-destructive/40 hover:bg-destructive hover:text-white sm:flex"
                  >
                    <XIcon className="size-3" />
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="costume-empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
                >
                  <Link
                    to="/costumes"
                    title="选择服装参考图"
                    aria-label="选择服装参考图"
                    className="group/empty relative flex h-[58px] w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border/90 bg-card/55 text-muted-foreground transition-colors duration-150 hover:border-[#19857B]/75 hover:bg-card hover:text-foreground sm:h-[92px] sm:w-[70px] sm:gap-1 sm:rounded-xl"
                  >
                    <ShirtIcon className="size-4 text-[#19857B] transition-transform group-hover/empty:scale-110 sm:size-5" />
                    <span className="text-xs font-medium leading-none">服装</span>
                  </Link>
                </motion.div>
              )}
              </AnimatePresence>
            </div>

            {/* Slot 3: Portrait */}
            <div data-dock-slot="portrait" className="group/slot relative shrink-0">
              <SlotSparkBurst slot="portrait" burstKey={sparkKeys.portrait} />
              <AnimatePresence mode="popLayout" initial={false}>
              {recipe.portrait ? (
                <motion.div
                  key={recipe.portrait.id}
                  initial={{ opacity: 0.5, scale: 0.92 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={slotCardExit}
                  transition={MOTION_SPRING_TACTILE}
                  className="relative"
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        title={recipe.portrait.发型名称 || recipe.portrait.标题}
                        aria-label={`检查人像参考：${recipe.portrait.发型名称}`}
                        className="block h-[58px] w-[44px] cursor-pointer overflow-hidden rounded-lg border border-[#E5A918]/55 bg-card shadow-xs ring-1 ring-[#E5A918]/30 transition-transform duration-180 ease-[var(--ease-out)] hover:scale-[1.03] hover:ring-[#E5A918]/75 sm:h-[92px] sm:w-[70px] sm:rounded-xl"
                      >
                        <img
                          src={referenceImageUrl(recipe.portrait.缩略图)}
                          alt={recipe.portrait.标题 || recipe.portrait.发型名称}
                          className="size-full object-cover object-top"
                        />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="center" sideOffset={10} className="w-64 rounded-2xl p-3">
                      <div className="flex items-start gap-3">
                        <img
                          src={referenceImageUrl(recipe.portrait.缩略图)}
                          alt={recipe.portrait.标题 || recipe.portrait.发型名称}
                          className="h-20 w-15 shrink-0 rounded-xl border border-border bg-muted/30 object-cover object-top"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="text-xs font-semibold text-[#855B00] dark:text-[#E5A918]">人像</div>
                          <div className="line-clamp-2 text-xs font-bold leading-snug">
                            {recipe.portrait.标题 || recipe.portrait.发型名称}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {[recipe.portrait.分区, recipe.portrait.发长].filter(Boolean).join(' · ')}
                          </div>
                        </div>
                      </div>
                      <DropdownMenuSeparator className="my-2.5" />
                      <div className="flex items-center gap-1.5">
                        <DropdownMenuItem
                          asChild
                          className="flex-1 cursor-pointer justify-center gap-1 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-muted focus:bg-muted"
                        >
                          <Link to="/portraits">
                            <ExternalLinkIcon className="size-3" />
                            <span>去素材库换卡</span>
                          </Link>
                        </DropdownMenuItem>
                        <button
                          type="button"
                          onClick={removePortraitCard}
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-border px-2.5 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/10"
                        >
                          <Trash2Icon className="size-3" />
                          <span>移除</span>
                        </button>
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <button
                    type="button"
                    title="清除人像参考图"
                    aria-label="清除人像参考图"
                    onClick={removePortraitCard}
                    className="absolute -top-1.5 -right-1.5 z-10 hidden size-5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-sm transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:border-destructive/40 hover:bg-destructive hover:text-white sm:flex"
                  >
                    <XIcon className="size-3" />
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="portrait-empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
                >
                  <Link
                    to="/portraits"
                    title="选择人像参考图"
                    aria-label="选择人像参考图"
                    className="group/empty relative flex h-[58px] w-[44px] flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border/90 bg-card/55 text-muted-foreground transition-colors duration-150 hover:border-[#E5A918]/75 hover:bg-card hover:text-foreground sm:h-[92px] sm:w-[70px] sm:gap-1 sm:rounded-xl"
                  >
                    <UserRoundIcon className="size-4 text-[#E5A918] transition-transform group-hover/empty:scale-110 sm:size-5" />
                    <span className="text-xs font-medium leading-none">人像</span>
                  </Link>
                </motion.div>
              )}
              </AnimatePresence>
            </div>

            {extraCount > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`查看或移除 ${extraCount} 张附加参考图`}
                    title="查看或移除附加参考图"
                    className="flex h-[58px] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-border bg-card/85 px-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-card sm:h-[92px] sm:rounded-xl sm:px-2.5"
                  >
                    <PaperclipIcon className="size-3.5 text-muted-foreground" />
                    <span className="font-mono">+{extraCount}</span>
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="center" sideOffset={10} className="w-64 rounded-2xl p-3">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-bold">附加参考图 ({extraCount})</span>
                    <DropdownMenuItem
                      asChild
                      className="h-auto cursor-pointer rounded px-1.5 py-0.5 text-xs text-muted-foreground underline hover:text-foreground"
                    >
                      <Link to="/studio" search={{ mode: 'recipe' }}>
                        创作台管理
                      </Link>
                    </DropdownMenuItem>
                  </div>
                  <div className="max-h-56 space-y-2 overflow-y-auto">
                    {extraImages.map((img) => (
                      <div
                        key={img.id}
                        className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 p-1.5"
                      >
                        <img
                          src={toPrivateThumbUrl(referenceImageUrl(img.url))}
                          alt={img.name}
                          className="size-10 shrink-0 rounded-lg border border-border object-cover"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-medium">{img.name}</span>
                        <button
                          type="button"
                          aria-label={`移除附图 ${img.name}`}
                          onClick={() => removeExtraImage(img.id)}
                          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {/* 右侧上下两行操作区：上排整理配方，下排主 CTA */}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5 sm:min-w-[208px] sm:gap-2">
            {(pathname !== '/blindbox' || hasAnyItem) && (
              <div className="flex items-center gap-1.5">
                {pathname !== '/blindbox' && (
                  <button
                    type="button"
                    disabled={randomizing}
                    onClick={handleRandom}
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse') diceIconRef.current?.startAnimation()
                    }}
                    onPointerLeave={(e) => {
                      if (e.pointerType === 'mouse') diceIconRef.current?.stopAnimation()
                    }}
                    className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:cursor-wait disabled:opacity-50 sm:h-9 sm:gap-1.5 sm:px-3.5"
                  >
                    <AnimatedDicesIcon
                      ref={diceIconRef}
                      className={cn('size-3.5 text-[#855B00] dark:text-[#E5A918]', randomizing && 'animate-spin')}
                      size={14}
                    />
                    <span>随机</span>
                  </button>
                )}

                {hasAnyItem && (
                  <TactileHoldButton
                    label="长按清空"
                    holdingLabel="松开取消…"
                    icon={<Trash2Icon className="size-3.5" />}
                    onConfirm={clearRecipe}
                    className={cn(
                      'h-11 shrink-0 px-2.5 sm:h-9 sm:px-3',
                      pathname === '/blindbox' && 'flex-1 justify-center'
                    )}
                  />
                )}
              </div>
            )}

            {/* 立即合成主按钮（三槽就位触发冲击波纹 + 周期性高光流光） */}
            <div className="relative w-full">
              {ctaIgniteKey > 0 && isFullReady && !isHome && (
                <span
                  key={ctaIgniteKey}
                  aria-hidden="true"
                  className="cta-ripple-ring pointer-events-none absolute inset-0 rounded-full border-2 border-[#D9381E]/75 dark:border-[#E5A918]/80"
                />
              )}
              <Link
                ref={ctaLinkRef}
                to="/studio"
                search={{ mode: 'recipe' }}
                data-dock-cta
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') sparklesIconRef.current?.startAnimation()
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse') sparklesIconRef.current?.stopAnimation()
                }}
                className={cn(
                  'group relative inline-flex h-11 w-full items-center justify-center gap-1.5 overflow-hidden rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-[scale,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:h-10 sm:px-5 sm:text-sm',
                  isHome
                    ? 'border border-border bg-card text-foreground hover:bg-muted'
                    : isFullReady
                      ? 'skin-accent-btn'
                      : 'bg-foreground text-background hover:opacity-90'
                )}
              >
                {isFullReady && !isHome && !hasRunningJob && (
                  <span
                    aria-hidden="true"
                    className="cta-sheen-bar pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/45 to-transparent"
                  />
                )}
                {hasRunningJob ? (
                  <>
                    <LoaderCircleIcon className="relative z-10 size-3.5 animate-spin sm:size-4" />
                    <span className="relative z-10">绘制中…</span>
                  </>
                ) : (
                  <>
                    <AnimatedSparklesIcon
                      ref={sparklesIconRef}
                      className="relative z-10 size-3.5 shrink-0 sm:size-4"
                      size={16}
                    />
                    <span className="relative z-10">
                      {`去创作台 (${coreSlotsFilled + extraCount})`}
                    </span>
                    <ArrowRightIcon className="relative z-10 size-3.5 shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5" />
                  </>
                )}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  )
}
