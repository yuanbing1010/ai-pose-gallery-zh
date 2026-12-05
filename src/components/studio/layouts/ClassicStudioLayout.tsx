import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  ChevronDownIcon,
  DicesIcon,
  DownloadIcon,
  EyeIcon,
  ImagePlusIcon,
  ImagesIcon,
  InfoIcon,
  LayersIcon,
  LoaderCircleIcon,
  MapPinIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PlusIcon,
  RatioIcon,
  ScissorsIcon,
  Share2Icon,
  SmileIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  UsersIcon,
  UsersRoundIcon,
  Volume2Icon,
  VolumeXIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ArtistStageSelector } from '@/components/studio/ArtistSprite3D'
import { StudioInspirationDrawer } from '@/components/studio/StudioInspirationDrawer'
import {
  StudioCameraAndCustomStyleRow,
  StudioUnifiedAssetRail,
} from '@/components/studio/StudioDirectorAndVaultBar'
import { StylePresetSelector } from '@/components/studio/StylePresetSelector'
import {
  DarkroomDotMatrixField,
  DarkroomExposureReveal,
  InteractiveRecipeFan,
} from '@/components/motion/TactileMotion'
import { TactileHoldButton } from '@/components/motion/SignatureBlocks'
import { MechanicalCameraShutter } from '@/components/motion/SkeuomorphicInstruments'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { STUDIO_ARTISTS } from '@/lib/artists'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, poseImagePath, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { useTheme } from '@/components/theme/ThemeProvider'
import {
  StudioAspectResolutionControls,
  StudioGeneratePrimaryButton,
  StudioGeneratingAndFailedOverlay,
} from './StudioSharedParts'
import type { StudioLayoutProps } from './types'

type StudioTrayKey = 'assets' | 'brush' | 'style' | 'ratio' | null

export function ClassicStudioLayout({
  s,
  initialSlotsOpen = false,
}: {
  s: StudioLayoutProps
  initialSlotsOpen?: boolean
}) {
  const prefersReduced = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const { activeCustomStyleCard, activeCameraCard } = useStudioShallow((st) => ({
    activeCustomStyleCard: st.activeCustomStyleCard,
    activeCameraCard: st.activeCameraCard,
  }))
  const { setActiveCustomStyleCard, setActiveCameraCard, applyRecipe } = useStudioActions()
  const dockRef = useRef<HTMLDivElement | null>(null)
  const autoOpenedRemixIdRef = useRef<string | null>(null)
  const [inspirationDrawerOpen, setInspirationDrawerOpen] = useState(false)
  const [openTray, setOpenTray] = useState<StudioTrayKey>(() =>
    initialSlotsOpen ? 'assets' : null
  )
  const hasActiveStyle = Boolean(s.stylePreset !== 'none' || activeCustomStyleCard)
  const hasAnyStyleOrCamera = Boolean(hasActiveStyle || activeCameraCard)
  const previewHasRefs = Boolean(
    s.previewResult && comparisonReferences(s.previewResult).length > 0
  )
  const hasClearableContent = Boolean(
    s.userPrompt.trim().length > 0 || s.hasAnyRef || hasAnyStyleOrCamera || s.remixGallerySource
  )
  const activeStyleName = activeCustomStyleCard
    ? activeCustomStyleCard.title
    : s.stylePreset !== 'none'
      ? s.styleVisual.shortLabel
      : null
  const resolvedStyleChipLabel = activeStyleName
    ? activeStyleName
    : activeCameraCard
      ? activeCameraCard.title
      : '画风 · 镜头'
  const resolvedStyleChipTitle =
    activeStyleName && activeCameraCard
      ? `画风：${activeStyleName} · 镜头：${activeCameraCard.title}`
      : activeStyleName
        ? `画风：${activeStyleName}`
        : activeCameraCard
          ? `镜头：${activeCameraCard.title}`
          : '选择画风与镜头'

  const totalAssetsCount = s.coreCount + s.extraImages.length
  const activeBrushName = s.activeProfile?.displayName || '选择画笔'
  const activeBrushColor = s.activeBrushPalette?.hex || '#E5A918'
  const selectedPainterAway = s.awayProviderIds.includes(s.selectedProvider)
  const showStatusPill =
    s.showForegroundQueued ||
    s.showGeneratingState ||
    Boolean(s.generationError) ||
    Boolean(s.previewUrl)

  // 生成或交付动画期间真正收起参数浮层，避免生图结束后旧抽屉又自动弹回
  const isBusyStage = s.showGeneratingState || s.showDeliveryScene
  if (isBusyStage && openTray !== null) {
    setOpenTray(null)
  }
  const effectiveTray: StudioTrayKey = isBusyStage ? null : openTray

  // 从灵感词库/画廊选择「换我的图做同款」时自动展开参考托盘，方便立即传图
  useEffect(() => {
    const src = s.remixGallerySource
    if (
      src?.mode === 'redraw_own' &&
      s.extraImages.length === 0 &&
      autoOpenedRemixIdRef.current !== src.itemId
    ) {
      autoOpenedRemixIdRef.current = src.itemId
      setOpenTray('assets')
    }
  }, [s.remixGallerySource, s.extraImages.length])

  // 点击浮层外或按 Escape 丝滑收起参数抽屉（若上方开着弹窗/下拉框，先让顶层浮层处理）
  useEffect(() => {
    if (!openTray) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (
        document.querySelector(
          '[role="dialog"], [data-slot="select-content"], [role="listbox"], [role="menu"]'
        )
      ) {
        return
      }
      setOpenTray(null)
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('[data-radix-popper-content-wrapper]') ||
        target.closest('[data-slot="select-content"]') ||
        target.closest('[role="listbox"]') ||
        target.closest('[role="menu"]') ||
        target.closest('[role="dialog"]')
      ) {
        return
      }
      if (dockRef.current && !dockRef.current.contains(target)) {
        setOpenTray(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [openTray])

  // 键盘 ← / → 丝滑翻阅胶片历史成片（焦点不在输入框/抽屉/弹窗内时生效）
  const handleHistoryArrowKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (openTray !== null || inspirationDrawerOpen || s.showGeneratingState) return
    const activeEl = document.activeElement as HTMLElement | null
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable ||
        activeEl.closest('[role="dialog"]') ||
        activeEl.closest('[data-radix-popper-content-wrapper]'))
    ) {
      return
    }
    const idx = s.recentHistory.findIndex((h) => h.imageUrl === s.previewUrl)
    if (idx === -1) return
    const nextIdx =
      e.key === 'ArrowRight'
        ? (idx + 1) % s.recentHistory.length
        : (idx - 1 + s.recentHistory.length) % s.recentHistory.length
    const nextItem = s.recentHistory[nextIdx]
    if (nextItem) {
      e.preventDefault()
      playBrassDialTick()
      s.selectHistoryPreview(nextItem)
    }
  })

  const hasMultipleRecent = s.recentHistory.length > 1
  useEffect(() => {
    if (!hasMultipleRecent) return
    const onKeyDown = (e: KeyboardEvent) => handleHistoryArrowKey(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasMultipleRecent])

  const toggleTray = (key: Exclude<StudioTrayKey, null>) => {
    playMechanicalSwitch(openTray === key ? 0.92 : 1.05)
    setOpenTray((prev) => (prev === key ? null : key))
  }

  // 指令坞内联已选参考缩略图列表（无需点开抽屉也能一眼看到当前载入的参考）
  const inlineRefThumbs: Array<{
    key: string
    label: string
    src: string
    fullSrc: string
    contain?: boolean
    accentClass: string
    onRemove: () => void
  }> = []

  if (s.recipe.pose) {
    inlineRefThumbs.push({
      key: `inline-pose-${s.recipe.pose.id}`,
      label: s.recipe.pose.useDepth ? '姿势(深)' : '姿势',
      src: referenceImageUrl(poseThumbPath(s.recipe.pose)),
      fullSrc: referenceImageUrl(poseImagePath(s.recipe.pose)),
      contain: true,
      accentClass: 'border-[#D9381E]/60',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setPose(null)
      },
    })
  }
  if (s.recipe.costume) {
    inlineRefThumbs.push({
      key: `inline-costume-${s.recipe.costume.id}`,
      label: '服装',
      src: referenceImageUrl(s.recipe.costume.缩略图),
      fullSrc: referenceImageUrl(
        s.recipe.costume.预览图 || s.recipe.costume.原图 || s.recipe.costume.缩略图
      ),
      contain: isContainCostumeSource(s.recipe.costume.source),
      accentClass: 'border-[#19857B]/65',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setCostume(null)
      },
    })
  }
  if (s.recipe.portrait) {
    inlineRefThumbs.push({
      key: `inline-portrait-${s.recipe.portrait.id}`,
      label: '人像',
      src: referenceImageUrl(s.recipe.portrait.缩略图),
      fullSrc: referenceImageUrl(s.recipe.portrait.原图 || s.recipe.portrait.缩略图),
      accentClass: 'border-[#E5A918]/65',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setPortrait(null)
      },
    })
  }
  for (const [idx, extra] of s.extraImages.slice(0, 4).entries()) {
    const extraUrl = referenceImageUrl(extra.url)
    const rawName = extra.name || '参考图'
    inlineRefThumbs.push({
      key: `inline-extra-${extra.id}`,
      label: s.extraImages.length > 1 ? `图${idx + 1} ${rawName}` : rawName,
      src: extraUrl,
      fullSrc: extraUrl,
      accentClass: 'border-border',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.removeExtraImage(extra.id)
      },
    })
  }

  const handleClearCanvasAll = () => {
    const snapshot = {
      userPrompt: s.userPrompt,
      sceneNote: s.sceneNote,
      remixGallerySource: s.remixGallerySource,
      stylePreset: s.stylePreset,
      activeCustomStyleCard,
      activeCameraCard,
      previewUrl: s.previewUrl,
      recipe: {
        portrait: s.recipe.portrait ?? null,
        costume: s.recipe.costume ?? null,
        pose: s.recipe.pose ?? null,
        extraImages: [...(s.recipe.extraImages || [])],
      },
    }
    s.setUserPrompt('')
    s.setSceneNote('')
    s.setRemixGallerySource(null)
    s.setStylePreset('none')
    setActiveCustomStyleCard(null)
    setActiveCameraCard(null)
    if (s.previewUrl) {
      s.dismissPreview()
    }
    if (s.hasAnyRef) {
      applyRecipe({ portrait: null, costume: null, pose: null, extraImages: [] })
    }
    toast.info('已清空当前画布与创作配置', {
      duration: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          s.setUserPrompt(snapshot.userPrompt)
          s.setSceneNote(snapshot.sceneNote)
          s.setRemixGallerySource(snapshot.remixGallerySource)
          s.setStylePreset(snapshot.stylePreset)
          setActiveCustomStyleCard(snapshot.activeCustomStyleCard)
          setActiveCameraCard(snapshot.activeCameraCard)
          if (snapshot.previewUrl) {
            s.setPreviewUrl(snapshot.previewUrl)
          }
          applyRecipe(snapshot.recipe)
        },
      },
    })
  }

  const renderCanvasStyleCard = (sizeClass: string) => (
    <motion.button
      type="button"
      whileHover={prefersReduced ? undefined : { scale: 1.05, y: -4 }}
      whileTap={prefersReduced ? undefined : { scale: 0.97 }}
      transition={MOTION_SPRING_CRISP}
      onClick={() => s.openStylePicker('all')}
      aria-label={
        activeCustomStyleCard
          ? `更换画风（当前：${activeCustomStyleCard.title}）`
          : s.stylePreset !== 'none'
            ? `更换画风（当前：${s.viewfinderStyleLabel}）`
            : '当前未指定画风，点击打开画风图鉴选用画风'
      }
      className={cn(
        'group relative flex shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl transition-colors',
        sizeClass,
        s.stylePreset !== 'none' || activeCustomStyleCard
          ? 'border-2 border-[#E5A918]/80 bg-card shadow-xl'
          : 'border border-dashed border-foreground/25 bg-card/65 hover:border-[#E5A918]/70 dark:bg-white/[0.05]'
      )}
    >
      {activeCustomStyleCard ? (
        activeCustomStyleCard.previewUrl ? (
          <>
            <img
              src={activeCustomStyleCard.previewUrl}
              alt={activeCustomStyleCard.title}
              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2 pt-5 pb-2 text-center">
              <span className="block truncate text-xs font-bold text-[#F5C443]">
                {activeCustomStyleCard.title}
              </span>
            </div>
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
            <WandSparklesIcon className="size-5 text-[#E5A918]" />
            <span className="line-clamp-2 text-xs font-bold text-foreground">
              {activeCustomStyleCard.title}
            </span>
          </div>
        )
      ) : s.stylePreset !== 'none' && s.styleVisual.preview ? (
        <>
          <img
            src={s.styleVisual.preview}
            alt={s.viewfinderStyleLabel}
            className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2 pt-5 pb-2 text-center">
            <span className="block truncate text-xs font-bold text-[#F5C443]">
              {s.styleVisual.shortLabel}
            </span>
          </div>
        </>
      ) : s.stylePreset !== 'none' ? (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
          <WandSparklesIcon className="size-5 text-[#E5A918]" />
          <span className="text-xs font-bold text-foreground">{s.styleVisual.shortLabel}</span>
        </div>
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
          <LayersIcon className="size-5 text-muted-foreground transition-colors group-hover:text-[#E5A918]" />
          <span className="text-xs font-semibold text-foreground">自由画风</span>
          <span className="text-xs text-muted-foreground">点此挑选</span>
        </div>
      )}
    </motion.button>
  )

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#F3F0EA] text-foreground dark:bg-[#121110] dark:text-[#F6F4F0]">
      {/* ====================================================================
       * 1. 全屏温润影棚画布（日间暖光画室 / 暗间暖炭灰暗房，抽屉悬浮其上绝不挤压成品图）
       * ==================================================================== */}
      <div
        className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(72% 58% at 50% 34%, rgba(255,235,194,0.13) 0%, rgba(229,169,24,0.05) 44%, transparent 76%)'
            : 'radial-gradient(74% 58% at 50% 30%, rgba(255,255,255,0.82) 0%, rgba(229,169,24,0.07) 48%, transparent 78%)',
        }}
      >
        {/* 暖金箔点阵呼吸场 */}
        <DarkroomDotMatrixField
          active={s.showGeneratingState || s.showForegroundQueued}
          mode={s.showForegroundQueued ? 'ripple' : 'warp'}
        />

        {/* 8 叶片徕卡机械快门 */}
        <MechanicalCameraShutter triggerTick={s.shutterTick} />

        {/* 全屏拖入图片时的投片吸附反馈层 */}
        <AnimatePresence>
          {s.isDragging && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-none absolute inset-4 z-50 flex flex-col items-center justify-center gap-3 rounded-[26px] border-2 border-dashed border-[#E5A918]/85 bg-background/86 backdrop-blur-md"
            >
              <div className="flex size-16 items-center justify-center rounded-full border border-[#E5A918]/55 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]">
                <UploadIcon className="size-7" />
              </div>
              <div className="text-base font-bold text-foreground">松手即载入参考图</div>
              <div className="text-xs text-muted-foreground">自动接入当前画室，支持多图叠加与自由转绘</div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 顶部极简单行悬浮 HUD：左右边缘与顶栏 1420px 基准线严格对齐 */}
        <div className="pointer-events-none absolute inset-x-0 top-3 z-20 px-3 sm:top-4 sm:px-5 lg:px-7">
          <div className="mx-auto flex w-full max-w-[1420px] items-center justify-between gap-2">
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            {showStatusPill && (
              <span
                className={cn(
                  'atelier-glass h-8 shrink-0 items-center gap-2 rounded-full px-3 font-mono text-xs font-semibold tabular-nums',
                  !s.showGeneratingState && !s.generationError && s.previewUrl
                    ? 'hidden sm:inline-flex'
                    : 'inline-flex',
                  s.showGeneratingState
                    ? 'border-[#E5A918]/50 text-[#855B00] dark:text-[#F5C443]'
                    : s.generationError
                      ? 'border-destructive/50 text-destructive'
                      : s.previewUrl
                        ? 'border-[#19857B]/45 text-[#116E65] dark:text-[#5EEAD4]'
                        : 'text-foreground/85'
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    s.showGeneratingState
                      ? 'animate-pulse bg-[#E5A918] motion-reduce:animate-none'
                      : s.generationError
                        ? 'bg-destructive'
                        : s.previewUrl
                          ? 'bg-[#19857B] dark:bg-[#2DD4BF]'
                          : 'bg-[#D9381E]'
                  )}
                />
                <span>
                  {s.showForegroundQueued
                    ? `排队 #${s.foregroundJob?.queueInfo?.position ?? 1}`
                    : s.showGeneratingState
                      ? `绘制中 · ${s.elapsedSeconds}s`
                      : s.generationError
                        ? '生成中断'
                        : s.previewUrl
                          ? `${s.previewResult?.resolution ? `${s.previewResult.resolution} · ` : ''}已完成`
                          : `参考 · ${totalAssetsCount}`}
                </span>
              </span>
            )}

            {(s.history.length > 0 || s.activeJobsCount > 0) && (
              <button
                type="button"
                onClick={s.openGalleryModal}
                className={cn(
                  'atelier-glass inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                  s.activeJobsCount > 0
                    ? 'border-[#E5A918]/60 text-[#855B00] dark:text-[#F5C443]'
                    : 'text-foreground hover:border-foreground/30'
                )}
              >
                {s.activeJobsCount > 0 ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin text-[#E5A918]" />
                ) : (
                  <ImagesIcon className="size-3.5 text-[#E5A918]" />
                )}
                <span className="hidden sm:inline">作品集</span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">{s.history.length}</span>
                {s.activeBadgeLabel && (
                  <span className="rounded-full bg-[#E5A918]/20 px-1.5 py-0.5 text-xs font-bold leading-none text-[#855B00] dark:text-[#F5C443]">
                    {s.activeBadgeLabel}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center justify-end gap-1.5">
            {!s.showGeneratingState && !s.showDeliveryScene && !s.showFailedStage && s.previewUrl && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: MOTION_EASE_OUT }}
                className="atelier-glass flex items-center gap-0.5 rounded-full px-1.5 py-1"
              >
                {s.previewResult && (
                  <>
                    <button
                      type="button"
                      onClick={() => s.setShareGalleryJob(s.previewResult!)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 sm:px-3"
                    >
                      <Share2Icon className="size-3.5" />
                      <span className="hidden sm:inline">分享画廊</span>
                    </button>
                    {previewHasRefs && (
                      <button
                        type="button"
                        title="对比参考与成片"
                        aria-label="对比参考与成片"
                        onClick={() => s.setComparisonResult(s.previewResult!)}
                        className="hidden h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground md:inline-flex xl:px-2.5"
                      >
                        <EyeIcon className="size-3.5" />
                        <span className="hidden xl:inline">对比</span>
                      </button>
                    )}
                    <button
                      type="button"
                      title="以这张成片作为参考图继续转绘"
                      aria-label="设为参考图"
                      onClick={() => s.handleUseImageAsExtraRef(s.previewResult!)}
                      className="hidden h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground md:inline-flex xl:px-2.5"
                    >
                      <ImagePlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                      <span className="hidden xl:inline">设为参考</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => s.setDetailWorkItem(s.previewResult!)}
                      aria-label="查看作品详情"
                      title="作品详情"
                      className="hidden size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground sm:inline-flex"
                    >
                      <InfoIcon className="size-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  aria-label="局部改图"
                  title="局部改图"
                  onClick={() => {
                    playBrassDialTick()
                    s.openLocalInpaintModal()
                  }}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-semibold text-[#D9381E] transition-colors hover:bg-[#D9381E]/12 dark:text-[#FF7A63]"
                >
                  <MapPinIcon className="size-3.5" />
                  <span className="hidden sm:inline">局部改图</span>
                </button>
                <button
                  type="button"
                  aria-label="放大查看原图"
                  title="放大查看原图"
                  onClick={() => s.setZoomImageUrl(s.previewUrl)}
                  className="hidden size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground sm:inline-flex"
                >
                  <ZoomInIcon className="size-3.5" />
                </button>
                <a
                  href={s.previewUrl}
                  download={downloadFileName('character', s.previewUrl)}
                  aria-label="下载原图"
                  title="下载原图"
                  className="inline-flex size-7 items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <DownloadIcon className="size-3.5" />
                </a>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="更多作品操作与衍生创作"
                      title="更多操作"
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <MoreHorizontalIcon className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={8} className="w-44 rounded-2xl p-1.5">
                    {s.previewResult && (
                      <>
                        {previewHasRefs && (
                          <DropdownMenuItem
                            onSelect={() => s.setComparisonResult(s.previewResult!)}
                            className="cursor-pointer rounded-xl text-xs font-medium md:hidden"
                          >
                            <EyeIcon className="size-3.5" />
                            <span>对比参考</span>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onSelect={() => s.handleUseImageAsExtraRef(s.previewResult!)}
                          className="cursor-pointer rounded-xl text-xs font-medium md:hidden"
                        >
                          <ImagePlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                          <span>设为参考图</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => s.setDetailWorkItem(s.previewResult!)}
                          className="cursor-pointer rounded-xl text-xs font-medium sm:hidden"
                        >
                          <InfoIcon className="size-3.5" />
                          <span>作品详情</span>
                        </DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuItem
                      onSelect={() => s.setZoomImageUrl(s.previewUrl)}
                      className="cursor-pointer rounded-xl text-xs font-medium sm:hidden"
                    >
                      <ZoomInIcon className="size-3.5" />
                      <span>放大查看原图</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator className="md:hidden" />
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                      <Link
                        to="/character-sheet"
                        search={{ source: s.previewUrl }}
                        className="flex items-center gap-2"
                      >
                        <UsersIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                        <span>角色设定</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                      <Link
                        to="/two-shot"
                        search={{ source: s.previewUrl }}
                        className="flex items-center gap-2"
                      >
                        <UsersRoundIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                        <span>多人合影</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                      <Link
                        to="/stickers"
                        search={{ source: s.previewUrl }}
                        className="flex items-center gap-2"
                      >
                        <SmileIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        <span>表情包</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                      <Link
                        to="/extract"
                        search={{ source: s.previewUrl }}
                        className="flex items-center gap-2"
                      >
                        <ScissorsIcon className="size-3.5 text-muted-foreground" />
                        <span>灵感拆图</span>
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border/80" />
                <button
                  type="button"
                  aria-label="收起画布预览"
                  title="收起预览（作品保留在作品集）"
                  onClick={() => {
                    playBrassDialTick()
                    s.dismissPreview()
                  }}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              </motion.div>
            )}

            <button
              type="button"
              aria-label={s.studioMuted ? '开启工作台交互音效' : '静音工作台交互音效'}
              title={s.studioMuted ? '开启音效' : '静音'}
              onClick={s.toggleStudioMute}
              className="atelier-glass flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:border-foreground/30 dark:border-white/20 dark:bg-white/[0.08] dark:text-foreground/90 dark:hover:border-white/35 dark:hover:text-white"
            >
              {s.studioMuted ? <VolumeXIcon className="size-3.5 text-muted-foreground dark:text-foreground/75" /> : <Volume2Icon className="size-3.5" />}
            </button>
          </div>
          </div>
        </div>

        {/* 主画布核心区域（高度完全恒定，不受抽屉开关挤压；小画家作画/交作业浮层绝对居中，绝不被成品图顶偏到左侧） */}
        <div className="relative flex min-h-0 w-full flex-1 items-center justify-center px-4 pt-14 pb-2 sm:px-8">
          {(s.showGeneratingState || s.showDeliveryScene || s.showFailedStage) && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-4 pt-14 pb-2 sm:px-8">
              <div className="pointer-events-auto flex w-full justify-center">
                <StudioGeneratingAndFailedOverlay s={s} surface={isDark ? 'darkroom' : 'default'} />
              </div>
            </div>
          )}

          {!s.showGeneratingState && !s.showFailedStage && s.previewUrl ? (
            <div className="relative flex size-full max-w-[1160px] items-center justify-center">
              <div className="absolute inset-0">
                <DarkroomExposureReveal
                  previewUrl={s.previewUrl}
                  hiddenForDelivery={s.showDeliveryScene}
                  skipIntro={s.skipResultIntro}
                  onImageReady={() => s.setResultImgLoadedUrl(s.previewUrl)}
                  onZoom={() => s.setZoomImageUrl(s.previewUrl)}
                  variant={isDark ? 'darkroom' : 'lookbook'}
                />
              </div>
            </div>
          ) : !s.showGeneratingState && !s.showFailedStage ? (
            !s.hasAnyRef ? (
              <div className="relative flex w-full max-w-[520px] flex-col items-center gap-4 text-center">
                <div className="space-y-2">
                  <h2 className="ed-display-serif text-2xl text-foreground sm:text-[32px]">
                    写下画面，或拖入参考图
                  </h2>
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    {s.userPrompt.trim()
                      ? `「${s.userPrompt.trim()}」`
                      : '支持中英文描述、粘贴截图，或直接挑选参考素材'}
                  </p>
                </div>

                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setOpenTray(null)
                      setInspirationDrawerOpen(true)
                    }}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-4 text-xs font-medium text-foreground/90 transition-colors hover:border-[#C79326]/60 hover:bg-card hover:text-foreground"
                  >
                    <SparklesIcon className="size-3.5 text-[#C79326] dark:text-[#E5A918]" />
                    <span>浏览灵感词库</span>
                  </button>
                  <button
                    type="button"
                    disabled={s.randomizingAll}
                    onClick={() => void s.handleRandom()}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-4 text-xs font-medium text-muted-foreground transition-colors hover:border-[#C79326]/60 hover:bg-card hover:text-foreground disabled:opacity-50"
                  >
                    <DicesIcon className={cn('size-3.5 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                    <span>随机组合参考图</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="relative flex w-full max-w-lg flex-col items-center gap-5 text-center">
                <div className="relative flex max-w-full items-center justify-center gap-3 sm:gap-6">
                  <InteractiveRecipeFan
                    cards={
                      s.coreCount > 0
                        ? s.recipeFanCards.map((c) => ({
                            ...c,
                            onClick: () => {
                              if (c.key === 'pose' && s.recipe.pose) {
                                s.setZoomImageUrl(referenceImageUrl(poseImagePath(s.recipe.pose)))
                              } else if (c.key === 'costume' && s.recipe.costume) {
                                s.setZoomImageUrl(
                                  referenceImageUrl(
                                    s.recipe.costume.预览图 || s.recipe.costume.原图 || s.recipe.costume.缩略图
                                  )
                                )
                              } else if (c.key === 'portrait' && s.recipe.portrait) {
                                s.setZoomImageUrl(
                                  referenceImageUrl(s.recipe.portrait.原图 || s.recipe.portrait.缩略图)
                                )
                              } else if (c.imageUrl) {
                                s.setZoomImageUrl(c.imageUrl)
                              }
                            },
                          }))
                        : s.extraImages.slice(0, 3).map((extra, idx) => {
                            const url = referenceImageUrl(extra.url)
                            return {
                              key: `extra-${extra.id}`,
                              label: s.extraImages.length > 1 ? `图${idx + 1}` : (extra.name || '参考图'),
                              subtitle: s.extraImages.length > 1 ? extra.name : undefined,
                              imageUrl: url,
                              onClick: () => s.setZoomImageUrl(url),
                            }
                          })
                    }
                    shuffleTick={s.allDiceSpin}
                    variant={isDark ? 'darkroom' : 'lookbook'}
                    size={s.isMobile ? 'sm' : 'lg'}
                  />

                  <div aria-hidden="true" className="relative hidden w-10 shrink-0 items-center justify-center sm:flex">
                    <div className="h-[1px] w-full border-t border-dashed border-[#855B00]/35 dark:border-[#E5A918]/45" />
                    <ArrowRightIcon className="relative z-10 size-3.5 rounded-full bg-[#F3F0EA] text-[#855B00] dark:bg-[#121110] dark:text-[#E5A918]" />
                  </div>

                  {renderCanvasStyleCard('h-[116px] w-[86px] sm:h-[142px] sm:w-[106px]')}
                </div>

                {s.userPrompt.trim() ? (
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    「{s.userPrompt.trim()}」
                  </p>
                ) : s.coreCount === 0 ? (
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    已载入 {s.extraImages.length} 张参考图，输入修改描述或直接生成
                  </p>
                ) : null}
              </div>
            )
          ) : null}

          {/* 抽屉展开时的柔暗焦点遮罩（悬浮于成品图之上，点击空白即收起，成品图尺寸纹丝不动） */}
          <AnimatePresence>
            {effectiveTray && (
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setOpenTray(null)}
                className="absolute inset-0 z-25 bg-black/22 backdrop-blur-[2px] dark:bg-black/38"
              />
            )}
          </AnimatePresence>
        </div>

        {/* ====================================================================
         * 2. 底部胶片历史缩略带（常驻稳定高度，支持键盘 ←/→ 翻阅）
         * ==================================================================== */}
        {s.recentHistory.length > 0 && (
          <div className="z-20 mx-auto mb-2 flex w-full max-w-[940px] items-center gap-2 px-3 sm:px-4">
            <div className="ed-fade-mask-x no-scrollbar min-w-0 flex-1 overflow-x-auto py-0.5 pr-4">
              <div className="mx-auto flex w-max items-center gap-1.5">
                {s.recentHistory.map((h, idx) => {
                  const active = h.imageUrl === s.previewUrl
                  return (
                    <motion.button
                      key={h.id}
                      type="button"
                      whileHover={prefersReduced ? undefined : { y: -3, scale: 1.06 }}
                      whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                      transition={MOTION_SPRING_CRISP}
                      aria-label={`切换到成图：${h.recipeSummary}`}
                      onClick={() => {
                        playBrassDialTick()
                        s.selectHistoryPreview(h)
                      }}
                      className={cn(
                        'group relative h-11 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border transition-[opacity,border-color]',
                        active
                          ? 'border-[#E5A918] ring-2 ring-[#E5A918]/45'
                          : 'border-border/90 opacity-75 hover:opacity-100'
                      )}
                    >
                      <img src={h.imageUrl} alt={h.recipeSummary} className="size-full object-cover" />
                      <span
                        className={cn(
                          'pointer-events-none absolute top-0.5 left-0.5 rounded px-1 font-mono text-xs font-bold leading-none',
                          active ? 'bg-[#D9381E] text-white' : 'bg-black/70 text-[#E5A918]'
                        )}
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    </motion.button>
                  )
                })}
                <button
                  type="button"
                  onClick={s.openGalleryModal}
                  className="atelier-glass inline-flex h-11 shrink-0 cursor-pointer items-center gap-1 rounded-[8px] px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/50"
                >
                  <span>全部</span>
                  <span className="font-mono text-[#855B00] tabular-nums dark:text-[#F5C443]">{s.history.length}</span>
                </button>
                {s.recentHistory.length > 1 && (
                  <span className="hidden pl-1 font-mono text-xs text-muted-foreground/60 xl:inline">← →</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ====================================================================
         * 3. 底部居中极简悬浮指令坞 + 绝对悬浮参数抽屉（零画布跳动 + 单画师直接由画笔胶囊起飞）
         * ==================================================================== */}
        <div
          ref={dockRef}
          className="relative z-30 mx-auto w-full max-w-[940px] shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
        >
          {/* 绝对定位向上浮出的参数抽屉：锚定指令坞顶部并覆盖在成品图上方，成品图尺寸 100% 纹丝不动 */}
          <AnimatePresence>
            {effectiveTray && (
              <motion.div
                key={effectiveTray}
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
                transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                className="@container/controls absolute inset-x-3 bottom-full z-40 mb-2.5 max-h-[min(58dvh,430px)] origin-bottom overflow-y-auto overscroll-contain rounded-[22px] border border-border/90 bg-card/96 p-3.5 shadow-[0_-18px_60px_rgba(0,0,0,0.22)] backdrop-blur-xl sm:inset-x-4 sm:p-4 dark:border-white/14 dark:bg-[#191815]/96 dark:shadow-[0_-18px_64px_rgba(0,0,0,0.68)]"
              >
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/80 pb-2">
                  <span className="text-xs font-bold tracking-tight text-foreground">
                    {effectiveTray === 'assets'
                      ? '参考素材'
                      : effectiveTray === 'brush'
                        ? '选择画笔'
                        : effectiveTray === 'style'
                          ? '画风与镜头'
                          : s.activeProfileResolutions.length >= 2
                            ? '画幅与清晰度'
                            : '画幅比例'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {effectiveTray === 'assets' && (
                      <button
                        type="button"
                        disabled={s.randomizingAll}
                        onClick={() => void s.handleRandom()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/50 disabled:opacity-50"
                      >
                        <DicesIcon className={cn('size-3 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                        <span>随机参考</span>
                      </button>
                    )}
                    {effectiveTray === 'ratio' && (
                      <span className="font-mono text-xs text-muted-foreground">
                        {s.displayRatio.hint} · {s.displayRatioDims.label}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label="收起参数面板"
                      onClick={() => setOpenTray(null)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <ChevronDownIcon className="size-4" />
                    </button>
                  </div>
                </div>

                {effectiveTray === 'assets' && (
                  <div className="space-y-2.5">
                    <StudioUnifiedAssetRail s={s} />
                    {s.remixGallerySource?.mode === 'redraw_own' && s.extraImages.length === 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#19857B]/35 bg-[#19857B]/12 px-3 py-2 text-xs text-[#116E65] dark:text-[#5EEAD4]">
                        <span>
                          已载入同款灵感描述：点上方「传图」、拖入或 {formatShortcut('V')}{' '}
                          粘贴参考图即可转绘。
                        </span>
                        <button
                          type="button"
                          onClick={s.triggerExtraFileUpload}
                          className="shrink-0 cursor-pointer font-semibold underline underline-offset-2"
                        >
                          立即上传参考图
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {effectiveTray === 'brush' && (
                  <ArtistStageSelector
                    artists={STUDIO_ARTISTS}
                    providers={s.providers}
                    providersLoaded={s.providersLoaded}
                    selectedProvider={s.selectedProvider}
                    selectedProfileId={s.activeProfile?.profileId ?? null}
                    selectedProfileByProvider={s.selectedProfileByProvider}
                    studioMode={s.hasAnyRef ? 'recipe' : 'prompt'}
                    textFallbackEnabled={s.textFallbackFeatureEnabled}
                    activeBrushColorHex={s.activeBrushPalette?.hex}
                    activeBrushGlowHex={s.activeBrushPalette?.glowHex}
                    brushReactionTick={s.artistReturnTick}
                    generatingProviderId={s.showGeneratingState ? s.runningArtistId : null}
                    awayProviderIds={s.awayProviderIds}
                    frustratedAwayProviderId={s.frustratedAwayProviderId}
                    onSelectProvider={(providerId) => s.setSelectedProvider(providerId)}
                    onSelectProfile={(providerId, profileId) =>
                      s.setSelectedProfileForProvider(providerId, profileId)
                    }
                  />
                )}

                {effectiveTray === 'style' && (
                  <div className="space-y-3">
                    <StylePresetSelector
                      value={s.stylePreset}
                      allowFaceStyleShift={s.allowFaceStyleShift}
                      allowPoseStyleShift={s.allowPoseStyleShift}
                      onChange={s.setStylePreset}
                      onAllowFaceStyleShiftChange={s.setAllowFaceStyleShift}
                      onAllowPoseStyleShiftChange={s.setAllowPoseStyleShift}
                      onOpenBrowser={s.openStylePicker}
                      showReferenceLocks={s.coreCount > 0}
                    />
                    <div className="border-t border-border/80 pt-2">
                      <StudioCameraAndCustomStyleRow />
                    </div>
                  </div>
                )}

                {effectiveTray === 'ratio' && (
                  <div className="space-y-3">
                    <StudioAspectResolutionControls
                      s={s}
                      layoutIdPrefix="canvas-dock"
                    />
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* 核心悬浮创作指令坞 */}
          <div
            className={cn(
              'atelier-glass rounded-[24px] p-2.5 transition-opacity duration-300 sm:p-3',
              s.showGeneratingState && 'opacity-70 hover:opacity-100'
            )}
          >
            {/* 内联迷你参考缩略图条 + 同款来源标记（移动端单行顺滑横滚，绝不折行撑高指令坞） */}
            {(inlineRefThumbs.length > 0 || s.remixGallerySource) && (
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/75 px-1 pb-2">
                <div className="max-sm:ed-fade-mask-x no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain pr-4 sm:flex-wrap sm:overflow-visible sm:pr-0">
                  {inlineRefThumbs.map((thumb) => (
                    <div
                      key={thumb.key}
                      className={cn(
                        'group/thumb relative flex h-9 shrink-0 items-center gap-1 rounded-xl border bg-secondary/50 pr-5 pl-1 sm:h-10 sm:gap-1.5 sm:pr-6',
                        thumb.accentClass
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => s.setZoomImageUrl(thumb.fullSrc)}
                        title={`查看大图：${thumb.label}`}
                        className={cn(
                          'h-7 w-5.5 shrink-0 cursor-zoom-in overflow-hidden rounded-lg sm:h-8 sm:w-6.5',
                          thumb.contain ? 'bg-[#F5F2EB] dark:bg-[#DFDCD4]' : 'bg-muted'
                        )}
                      >
                        <img
                          src={thumb.src}
                          alt={thumb.label}
                          className={cn(
                            'size-full',
                            thumb.contain
                              ? 'object-contain dark:brightness-[0.88] dark:contrast-[0.96]'
                              : 'object-cover object-top'
                          )}
                        />
                      </button>
                      <span className="max-w-[64px] truncate text-xs font-medium text-foreground">
                        {thumb.label}
                      </span>
                      <button
                        type="button"
                        aria-label={`移除${thumb.label}`}
                        onClick={thumb.onRemove}
                        className="absolute top-1/2 right-1 flex size-4.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive hover:text-white"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                  ))}
                  {s.extraImages.length > 4 && (
                    <button
                      type="button"
                      onClick={() => toggleTray('assets')}
                      className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-xl border border-border bg-secondary/60 px-2.5 font-mono text-xs text-[#855B00] hover:border-foreground/30 dark:text-[#F5C443]"
                    >
                      +{s.extraImages.length - 4}
                    </button>
                  )}
                  {inlineRefThumbs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => toggleTray('assets')}
                      aria-label="添加或管理更多参考图"
                      title="添加或管理更多参考图"
                      className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-dashed border-foreground/25 text-muted-foreground transition-colors hover:border-[#E5A918]/70 hover:text-[#855B00] dark:hover:text-[#F5C443]"
                    >
                      <PlusIcon className="size-4" />
                    </button>
                  )}

                  {s.remixGallerySource && (
                    <span className="inline-flex max-w-[240px] shrink-0 items-center gap-1.5 rounded-full border border-[#E5A918]/40 bg-[#E5A918]/14 px-2.5 py-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                      <SparklesIcon className="size-3 shrink-0" />
                      <span className="truncate">
                        {s.remixGallerySource.mode === 'redraw_own'
                          ? `同款转绘：${s.remixGallerySource.title}`
                          : `同款灵感：${s.remixGallerySource.title}`}
                      </span>
                      <button
                        type="button"
                        aria-label="清除同款来源标记"
                        onClick={() => s.setRemixGallerySource(null)}
                        className="cursor-pointer rounded-full p-0.5 hover:bg-foreground/10"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  )}
                </div>

                {hasClearableContent && (
                  <TactileHoldButton
                    label="长按清空"
                    holdingLabel="松开取消…"
                    icon={<Trash2Icon className="size-3" />}
                    onConfirm={handleClearCanvasAll}
                    className="h-7 shrink-0 px-2.5 text-xs dark:border-white/20 dark:bg-white/[0.06] dark:text-foreground/85 dark:hover:text-white"
                  />
                )}
              </div>
            )}

            {/* 主输入行：描述框 + 随机灵感 + 唯一朱砂生成按钮 */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="relative min-w-0 flex-1">
                <Textarea
                  id="studio-t2i-prompt"
                  aria-label="画面描述或补充要求"
                  rows={2}
                  maxLength={8000}
                  value={s.userPrompt}
                  onChange={(e) => s.setUserPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      (e.metaKey || e.ctrlKey) &&
                      e.key === 'Enter' &&
                      s.hydrated &&
                      !s.showGeneratingState &&
                      !s.userQueueFull &&
                      s.uploadingSlot === null
                    ) {
                      e.preventDefault()
                      s.handleGenerate()
                    }
                  }}
                  placeholder={
                    totalAssetsCount > 0
                      ? '补充细节描述，留空可按参考直接生成…'
                      : '描述你想生成的画面，或拖入 / 粘贴参考图…'
                  }
                  className="max-h-[112px] min-h-[46px] resize-none border-0 bg-transparent px-2 py-1.5 text-base leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-0 sm:text-sm"
                />
              </div>

              <div className="shrink-0 sm:min-w-[200px]">
                <StudioGeneratePrimaryButton s={s} compact className="h-10 w-full justify-between" />
              </div>
            </div>

            {/* 底部单行仪器参数触发胶囊（移动端单行横滚防折行，桌面端左右对齐） */}
            <div className="max-sm:ed-fade-mask-x no-scrollbar mt-2 flex flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain border-t border-border/75 pt-2 pr-5 sm:flex-wrap sm:justify-between sm:overflow-visible sm:pr-0">
              <div className="flex shrink-0 flex-nowrap items-center gap-1.5 sm:flex-wrap">
                <button
                  type="button"
                  onClick={() => toggleTray('assets')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    effectiveTray === 'assets'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : totalAssetsCount > 0
                        ? 'border-[#19857B]/45 bg-[#19857B]/15 text-[#116E65] dark:text-[#5EEAD4]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <ImagePlusIcon className="size-3.5" />
                  <span>{totalAssetsCount > 0 ? `参考 · ${totalAssetsCount}` : '添加参考'}</span>
                </button>

                <button
                  type="button"
                  data-artist-sprite-target={
                    effectiveTray === 'brush'
                      ? undefined
                      : (s.deliveryState?.providerId ??
                          (s.showGeneratingState
                            ? s.runningArtistId
                            : s.awayProviderIds[0] ?? s.selectedProvider))
                  }
                  title={activeBrushName}
                  onClick={() => toggleTray('brush')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    effectiveTray === 'brush'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : selectedPainterAway
                        ? 'border-[#E5A918]/55 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      selectedPainterAway && 'animate-pulse motion-reduce:animate-none'
                    )}
                    style={{ backgroundColor: activeBrushColor }}
                  />
                  <span className="max-w-[140px] truncate sm:max-w-[190px]">{activeBrushName}</span>
                </button>

                <button
                  type="button"
                  title={resolvedStyleChipTitle}
                  onClick={() => toggleTray('style')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors',
                    effectiveTray === 'style'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : hasAnyStyleOrCamera
                        ? 'border-[#E5A918]/45 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <PaletteIcon className="size-3.5 shrink-0" />
                  <span className="max-w-[110px] truncate">{resolvedStyleChipLabel}</span>
                  {activeCameraCard && hasActiveStyle && (
                    <span className="shrink-0 rounded-full bg-[#19857B]/18 px-1.5 py-0.5 text-xs font-semibold leading-none text-[#116E65] dark:text-[#5EEAD4]">
                      +镜头
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => toggleTray('ratio')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-medium whitespace-nowrap transition-colors',
                    effectiveTray === 'ratio'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <RatioIcon className="size-3.5" />
                  <span>
                    {s.aspectRatio}
                    {s.activeResolution ? ` · ${s.activeResolution}` : ''}
                  </span>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {inlineRefThumbs.length === 0 && !s.remixGallerySource && hasClearableContent && (
                  <TactileHoldButton
                    label="长按清空"
                    holdingLabel="松开取消…"
                    icon={<Trash2Icon className="size-3" />}
                    onConfirm={handleClearCanvasAll}
                    className="h-8 shrink-0 px-2.5 text-xs dark:border-white/20 dark:bg-white/[0.06] dark:text-foreground/85 dark:hover:text-white"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    setOpenTray(null)
                    setInspirationDrawerOpen(true)
                  }}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-secondary/50 px-3 text-xs font-medium whitespace-nowrap text-foreground/85 transition-colors hover:border-[#E5A918]/55 hover:text-foreground"
                >
                  <SparklesIcon className="size-3.5 text-[#E5A918]" />
                  <span>灵感词库</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <StudioInspirationDrawer
        open={inspirationDrawerOpen}
        onOpenChange={setInspirationDrawerOpen}
      />
    </div>
  )
}
