import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ApertureIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  DicesIcon,
  DownloadIcon,
  EyeIcon,
  ImagePlusIcon,
  ImagesIcon,
  InfoIcon,
  LayersIcon,
  LayoutGridIcon,
  LoaderCircleIcon,
  LogInIcon,
  PaletteIcon,
  PlusIcon,
  RatioIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  Volume2Icon,
  VolumeXIcon,
  WandSparklesIcon,
  WrenchIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ArtistStageSelector } from '@/components/studio/ArtistSprite3D'
import {
  StudioCameraAndCustomStyleRow,
  StudioUnifiedAssetRail,
} from '@/components/studio/StudioDirectorAndVaultBar'
import { StylePresetSelector } from '@/components/studio/StylePresetSelector'
import {
  DarkroomDotMatrixField,
  DarkroomExposureReveal,
  InteractiveRecipeFan,
  MagneticControl,
} from '@/components/motion/TactileMotion'
import {
  KineticRollText,
  TactileHoldButton,
} from '@/components/motion/SignatureBlocks'
import {
  MachinedIrisAperture,
  MechanicalCameraShutter,
} from '@/components/motion/SkeuomorphicInstruments'
import { Textarea } from '@/components/ui/textarea'
import { STUDIO_ARTISTS } from '@/lib/artists'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { rollAnalogInspirationPrompt } from '@/lib/studioPromptChips'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useTheme } from '@/components/theme/ThemeProvider'
import {
  StudioAspectResolutionControls,
  StudioGeneratePrimaryButton,
  StudioGeneratingAndFailedOverlay,
  StudioTextFallbackSwitch,
} from './StudioSharedParts'
import type { StudioLayoutProps } from './types'

type StudioTrayKey = 'assets' | 'brush' | 'style' | 'ratio' | null

const STUDIO_EMPTY_STARTERS: ReadonlyArray<{
  id: string
  tag: string
  title: string
  prompt: string
}> = [
  {
    id: 'film-golden',
    tag: '胶片人像',
    title: '黄昏海岸逆光回眸',
    prompt: '黄昏海岸逆光，少女回眸发丝泛金光，柔和微风吹动衣袂，35mm 柯达胶片细腻颗粒与浅景深',
  },
  {
    id: 'neo-chinese',
    tag: '新中式',
    title: '雨巷素雅执伞光影',
    prompt: '雨后青石板古巷，素雅新中式刺绣长裙执油纸伞，远处暖灯笼微光与清冷青灰电影影调',
  },
  {
    id: 'editorial-studio',
    tag: '棚拍大片',
    title: '极简暖灰先锋廓形',
    prompt: '极简暖灰影棚背景，利落解构西装剪裁与精致金属耳饰，精准硬光勾勒轮廓与高级杂志质感',
  },
]

export function ClassicStudioLayout({
  s,
}: {
  s: StudioLayoutProps
  initialSlotsOpen?: boolean
}) {
  const prefersReduced = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const dockRef = useRef<HTMLDivElement | null>(null)
  const lastInspirationIndicesRef = useRef<[number, number, number] | undefined>(undefined)
  const [inspirationSpinCount, setInspirationSpinCount] = useState(0)
  const [irisDialOpen, setIrisDialOpen] = useState(false)
  const [openTray, setOpenTray] = useState<StudioTrayKey>(null)

  const totalAssetsCount = s.coreCount + s.extraImages.length
  const activeBrushName = s.activeProfile?.displayName || '选择画笔'
  const activeBrushColor = s.activeBrushPalette?.hex || '#E5A918'
  const selectedPainterAway = s.awayProviderIds.includes(s.selectedProvider)
  const showStatusPill =
    s.showForegroundQueued ||
    s.showGeneratingState ||
    Boolean(s.generationError) ||
    Boolean(s.previewUrl) ||
    totalAssetsCount > 0

  // 生成开始进入专注显影模式时自动收起参数浮层，让全屏画布不受遮挡
  const effectiveTray: StudioTrayKey = s.showGeneratingState ? null : openTray

  // 点击浮层外或按 Escape 丝滑收起参数抽屉
  useEffect(() => {
    if (!openTray) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenTray(null)
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('[data-radix-popper-content-wrapper]') ||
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

  // 键盘 ← / → 丝滑翻阅胶片历史成片（焦点不在输入框/弹窗内时生效）
  useEffect(() => {
    if (s.recentHistory.length <= 1) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const activeEl = document.activeElement as HTMLElement | null
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable ||
          activeEl.closest('[role="dialog"]'))
      ) {
        return
      }
      if (s.showGeneratingState) return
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
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [s])

  const toggleTray = (key: Exclude<StudioTrayKey, null>) => {
    playMechanicalSwitch(openTray === key ? 0.92 : 1.05)
    setOpenTray((prev) => (prev === key ? null : key))
  }

  const handleRollInspiration = () => {
    const previousPrompt = s.userPrompt
    const previousRemix = s.remixGallerySource
    const rolled = rollAnalogInspirationPrompt(lastInspirationIndicesRef.current)
    lastInspirationIndicesRef.current = rolled.indices

    playBrassDialTick()
    setInspirationSpinCount((c) => c + 1)

    s.setUserPrompt(rolled.prompt)
    s.setRemixGallerySource(null)

    if (previousPrompt.trim().length > 0) {
      toast.info(`已填入随机灵感：${rolled.summary}`, {
        duration: 4200,
        action: {
          label: '撤销',
          onClick: () => {
            s.setUserPrompt(previousPrompt)
            s.setRemixGallerySource(previousRemix)
          },
        },
      })
    } else {
      toast.info(`已填入随机灵感：${rolled.summary}`)
    }
  }

  // 指令坞内联已选参考缩略图列表（无需点开抽屉也能一眼看到当前载入的参考）
  const inlineRefThumbs: Array<{
    key: string
    label: string
    src: string
    contain?: boolean
    accentClass: string
    onRemove: () => void
  }> = []

  if (s.recipe.pose) {
    inlineRefThumbs.push({
      key: `inline-pose-${s.recipe.pose.id}`,
      label: s.recipe.pose.useDepth ? '姿势(深)' : '姿势',
      src: referenceImageUrl(poseThumbPath(s.recipe.pose)),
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
      accentClass: 'border-[#E5A918]/65',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setPortrait(null)
      },
    })
  }
  for (const extra of s.extraImages.slice(0, 4)) {
    inlineRefThumbs.push({
      key: `inline-extra-${extra.id}`,
      label: extra.name || '附图',
      src: referenceImageUrl(extra.url),
      accentClass: 'border-white/25',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.removeExtraImage(extra.id)
      },
    })
  }

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#F3F0EA] text-foreground dark:bg-[#17171C] dark:text-[#F6F4F0]">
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

        {/* 极细光学四角取景标线 */}
        <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-4 border-t border-l border-[#855B00]/30 sm:top-5 sm:left-6 dark:border-[#E5A918]/40" />
        <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-4 border-t border-r border-[#855B00]/30 sm:top-5 sm:right-6 dark:border-[#E5A918]/40" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-4 border-b border-l border-[#855B00]/22 sm:bottom-5 sm:left-6 dark:border-[#E5A918]/30" />
        <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-4 border-r border-b border-[#855B00]/22 sm:right-6 sm:bottom-5 dark:border-[#E5A918]/30" />

        {/* 顶部极简单行悬浮 HUD：仅在有任务/成片/参考时呈现状态，空态保持绝对通透 */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2 sm:inset-x-6 sm:top-4">
          <div className="pointer-events-auto flex min-w-0 items-center gap-1.5">
            {showStatusPill && (
              <span
                className={cn(
                  'atelier-glass inline-flex h-8 shrink-0 items-center gap-2 rounded-full px-3 font-mono text-xs font-semibold tabular-nums',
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
                      : s.previewUrl
                        ? 'bg-[#19857B] dark:bg-[#2DD4BF]'
                        : 'bg-[#D9381E]'
                  )}
                />
                <span>
                  {s.showForegroundQueued
                    ? `排队 #${s.foregroundJob?.queueInfo?.position ?? 1}`
                    : s.showGeneratingState
                      ? `显影 · ${s.elapsedSeconds}s`
                      : s.generationError
                        ? '生成中断'
                        : s.previewUrl
                          ? `${s.previewResult?.resolution ? `${s.previewResult.resolution} · ` : ''}已显影`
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

            {!s.user && s.bootstrapLoaded && s.platform.allowRegistration && s.platform.registerBonusCredits > 0 && (
              <button
                type="button"
                onClick={() => s.openAuthModal('register')}
                className="atelier-glass hidden h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border-[#D9381E]/45 px-3 text-xs font-semibold text-[#C42F16] transition-colors hover:border-[#D9381E] md:inline-flex dark:text-[#FFB4A6]"
              >
                <LogInIcon className="size-3.5 text-[#D9381E]" />
                <span>注册赠 {s.platform.registerBonusCredits} 积分</span>
              </button>
            )}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center justify-end gap-1.5">
            {!s.showGeneratingState && !s.showFailedStage && s.previewUrl && (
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
                      className="skin-accent-btn inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold sm:px-3"
                    >
                      <Share2Icon className="size-3.5" />
                      <KineticRollText text="分享画廊" className="hidden sm:inline" />
                    </button>
                    <button
                      type="button"
                      title="对比参考与成片"
                      aria-label="对比参考与成片"
                      onClick={() => s.setComparisonResult(s.previewResult!)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground xl:px-2.5"
                    >
                      <EyeIcon className="size-3.5" />
                      <span className="hidden xl:inline">对比</span>
                    </button>
                    <button
                      type="button"
                      title="以这张成片作为参考图继续转绘"
                      aria-label="设为参考附图"
                      onClick={() => s.handleUseImageAsExtraRef(s.previewResult!)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground xl:px-2.5"
                    >
                      <ImagePlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                      <span className="hidden xl:inline">设为附图</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => s.setDetailWorkItem(s.previewResult!)}
                      aria-label="查看作品详情"
                      title="作品详情"
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <InfoIcon className="size-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  aria-pressed={irisDialOpen}
                  aria-label="机械光圈拨盘"
                  title="机械光圈拨盘"
                  onClick={() => {
                    playBrassDialTick()
                    setIrisDialOpen((v) => !v)
                  }}
                  className={cn(
                    'inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium transition-colors',
                    irisDialOpen
                      ? 'bg-[#E5A918]/25 text-[#855B00] dark:text-[#F5C443]'
                      : 'text-foreground/85 hover:bg-foreground/10 hover:text-foreground'
                  )}
                >
                  <ApertureIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="放大查看原图"
                  title="放大查看原图"
                  onClick={() => s.setZoomImageUrl(s.previewUrl)}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground"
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
              </motion.div>
            )}

            <button
              type="button"
              onClick={s.openLocalToolsModal}
              title="本地图片工具"
              aria-label="本地图片工具"
              className="atelier-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 sm:px-3"
            >
              <WrenchIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
              <span className="hidden xl:inline">工具</span>
            </button>

            <button
              type="button"
              aria-label={s.studioMuted ? '开启工作台交互音效' : '静音工作台交互音效'}
              title={s.studioMuted ? '开启音效' : '静音'}
              onClick={s.toggleStudioMute}
              className="atelier-glass flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:border-foreground/30"
            >
              {s.studioMuted ? <VolumeXIcon className="size-3.5 text-muted-foreground" /> : <Volume2Icon className="size-3.5" />}
            </button>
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

              <MachinedIrisAperture
                revealKey={s.previewUrl}
                skipIntro={s.skipResultIntro}
                hidden={s.showDeliveryScene}
                dialOpen={irisDialOpen}
                onDialOpenChange={setIrisDialOpen}
              />
            </div>
          ) : !s.showGeneratingState && !s.showFailedStage ? (
            s.coreCount === 0 ? (
              <div className="relative flex w-full max-w-[680px] flex-col items-center gap-5 text-center">
                <div className="relative flex items-center justify-center gap-5">
                  <div className="relative flex size-28 items-center justify-center rounded-full border border-[#E5A918]/45 bg-gradient-to-br from-white via-[#F4F0E6] to-[#E9E3D6] shadow-[0_20px_50px_rgba(20,18,14,0.14)] sm:size-30 dark:from-[#2C2C35] dark:via-[#1E1E24] dark:to-[#16161B] dark:shadow-[inset_0_2px_16px_rgba(0,0,0,0.65),0_20px_48px_rgba(0,0,0,0.48)]">
                    <span aria-hidden="true" className="size-20 rounded-full border border-dashed border-[#855B00]/30 dark:border-[#E5A918]/35" />
                    <span aria-hidden="true" className="absolute size-11 rounded-full border border-border bg-gradient-to-tr from-[#D9381E]/18 via-transparent to-[#E5A918]/24" />
                    <WandSparklesIcon className="absolute size-5 text-[#855B00] dark:text-[#F5C443]" />
                  </div>

                  <div aria-hidden="true" className="relative flex w-8 shrink-0 items-center justify-center">
                    <div className="h-[1px] w-full border-t border-dashed border-[#855B00]/35 dark:border-[#E5A918]/45" />
                    <ArrowRightIcon className="relative z-10 size-3.5 rounded-full bg-[#F3F0EA] text-[#855B00] dark:bg-[#17171C] dark:text-[#E5A918]" />
                  </div>

                  <motion.button
                    type="button"
                    whileHover={prefersReduced ? undefined : { scale: 1.05, y: -4 }}
                    whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                    transition={MOTION_SPRING_CRISP}
                    onClick={() => s.openStylePicker('all')}
                    aria-label={
                      s.stylePreset !== 'none'
                        ? `更换画风（当前：${s.viewfinderStyleLabel}）`
                        : '当前未指定画风，点击打开画风图鉴选用画风'
                    }
                    className={cn(
                      'group relative flex h-[132px] w-[100px] shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl transition-colors',
                      s.stylePreset !== 'none'
                        ? 'border-2 border-[#E5A918]/80 bg-card shadow-xl'
                        : 'border border-dashed border-foreground/25 bg-card/65 hover:border-[#E5A918]/70 dark:bg-white/[0.05]'
                    )}
                  >
                    {s.stylePreset !== 'none' && s.styleVisual.preview ? (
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
                </div>

                <div className="space-y-1.5">
                  <div className="font-mono text-sm font-bold text-foreground">
                    <span className="text-[#855B00] dark:text-[#F5C443]">
                      {s.extraImages.length > 0 ? '参考转绘画室' : '自由创作画室'}
                    </span>
                    <span className="mx-2 opacity-30">·</span>
                    <span>{s.aspectRatio}</span>
                    {s.activeResolution ? ` · ${s.activeResolution}` : ''}
                  </div>
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    {s.userPrompt.trim()
                      ? `「${s.userPrompt.trim()}」`
                      : '点下方起手灵感直接试画，或拖入 / Ctrl+V 粘贴参考图'}
                  </p>
                </div>

                {/* 一键起手灵感卡片 + 随机参考配方入口：消除空画布冷场 */}
                <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-3">
                  {STUDIO_EMPTY_STARTERS.map((starter) => {
                    const active = s.userPrompt.trim() === starter.prompt
                    return (
                      <button
                        key={starter.id}
                        type="button"
                        onClick={() => {
                          playBrassDialTick()
                          s.setUserPrompt(starter.prompt)
                        }}
                        className={cn(
                          'group/starter atelier-glass flex cursor-pointer flex-col items-start gap-1 rounded-2xl px-3.5 py-2.5 text-left transition-[transform,border-color,background-color] duration-200 ease-[var(--ease-out)] hover:-translate-y-0.5',
                          active
                            ? 'border-[#E5A918]/75 shadow-[0_10px_28px_-14px_rgba(229,169,24,0.45)]'
                            : 'hover:border-[#E5A918]/45'
                        )}
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                            {starter.tag}
                          </span>
                          <ArrowUpRightIcon className="size-3.5 text-muted-foreground/70 transition-transform duration-200 group-hover/starter:translate-x-0.5 group-hover/starter:-translate-y-0.5 group-hover/starter:text-foreground" />
                        </div>
                        <span className="text-xs font-semibold text-foreground">{starter.title}</span>
                      </button>
                    )
                  })}
                </div>

                <button
                  type="button"
                  disabled={s.randomizingAll}
                  onClick={() => void s.handleRandom()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/65 px-3.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#E5A918]/55 hover:text-foreground disabled:opacity-50"
                >
                  <DicesIcon className={cn('size-3.5 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                  <span>随机抽取姿势 · 服装 · 人像直接开画</span>
                </button>
              </div>
            ) : (
              <div className="relative flex max-w-lg flex-col items-center gap-5 text-center">
                <div className="relative flex max-w-full items-center justify-center gap-4 sm:gap-6">
                  <InteractiveRecipeFan
                    cards={s.recipeFanCards.map((c) => ({
                      ...c,
                      onClick: () => {
                        if (c.imageUrl) s.setZoomImageUrl(c.imageUrl)
                      },
                    }))}
                    shuffleTick={s.allDiceSpin}
                    variant={isDark ? 'darkroom' : 'lookbook'}
                    size="lg"
                  />

                  <div aria-hidden="true" className="relative hidden w-10 shrink-0 items-center justify-center sm:flex">
                    <div className="h-[1px] w-full border-t border-dashed border-[#855B00]/35 dark:border-[#E5A918]/45" />
                    <ArrowRightIcon className="relative z-10 size-3.5 rounded-full bg-[#F3F0EA] text-[#855B00] dark:bg-[#17171C] dark:text-[#E5A918]" />
                  </div>

                  <motion.button
                    type="button"
                    whileHover={prefersReduced ? undefined : { scale: 1.05, y: -4 }}
                    whileTap={prefersReduced ? undefined : { scale: 0.97 }}
                    transition={MOTION_SPRING_CRISP}
                    onClick={() => s.openStylePicker('all')}
                    aria-label={`更换画风（当前：${s.viewfinderStyleLabel}）`}
                    className="group relative flex h-[142px] w-[106px] shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-[#E5A918]/80 bg-card shadow-xl"
                  >
                    {s.styleVisual.preview ? (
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
                    ) : (
                      <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
                        <WandSparklesIcon className="size-5 text-[#E5A918]" />
                        <span className="text-xs font-bold text-foreground">{s.styleVisual.shortLabel}</span>
                      </div>
                    )}
                  </motion.button>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
                  {[
                    {
                      label: s.recipe.pose
                        ? `姿势(${s.recipe.pose.角度 ? `${s.recipe.pose.角度}·` : ''}${s.recipe.pose.useDepth ? '深度' : '白模'})`
                        : '选姿势',
                      to: '/poses' as const,
                      ok: Boolean(s.recipe.pose),
                    },
                    { label: s.recipe.costume ? '已选服装' : '选服装', to: '/costumes' as const, ok: Boolean(s.recipe.costume) },
                    { label: s.recipe.portrait ? '已选人像' : '选人像', to: '/portraits' as const, ok: Boolean(s.recipe.portrait) },
                  ].map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-3 py-1 font-medium transition-colors',
                        item.ok
                          ? 'border-[#19857B]/40 bg-[#19857B]/16 text-[#116E65] dark:text-[#5EEAD4]'
                          : 'border-border bg-card/70 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                      )}
                    >
                      {item.ok && <CheckCircle2Icon className="size-3" />}
                      {item.label}
                    </Link>
                  ))}
                </div>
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
            <div className="ed-fade-mask-x no-scrollbar flex min-w-0 flex-1 items-center justify-center gap-1.5 overflow-x-auto py-0.5 pr-4">
              {s.recentHistory.slice(0, 12).map((h, idx) => {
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
                      'group relative h-11 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border transition-all',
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
        )}

        {/* ====================================================================
         * 3. 底部居中极简悬浮指令坞 + 绝对悬浮参数抽屉（零画布跳动 + 单画师直接由画笔胶囊起飞）
         * ==================================================================== */}
        <div
          ref={dockRef}
          className="relative z-30 mx-auto w-full max-w-[940px] shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
        >
          {/* 绝对定位向上浮出的参数抽屉：锚定指令坞顶部并覆盖在成品图上方，成品图尺寸 100% 纹丝不动 */}
          <AnimatePresence mode="wait">
            {effectiveTray && (
              <motion.div
                key={effectiveTray}
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.985 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.985 }}
                transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                className="atelier-glass @container/controls absolute inset-x-3 bottom-full z-40 mb-2.5 max-h-[min(58dvh,430px)] overflow-y-auto overscroll-contain rounded-[22px] p-3.5 shadow-[0_-18px_60px_rgba(0,0,0,0.28)] sm:inset-x-4 sm:p-4 dark:shadow-[0_-18px_64px_rgba(0,0,0,0.68)]"
              >
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-border/80 pb-2">
                  <span className="text-xs font-bold tracking-tight text-foreground">
                    {effectiveTray === 'assets'
                      ? '参考素材托盘（拖入、粘贴或从图库挑选）'
                      : effectiveTray === 'brush'
                        ? 'AI小画家与实体画笔'
                        : effectiveTray === 'style'
                          ? '成图画风与光学镜头机位'
                          : '画幅比例、清晰度与图转文'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {effectiveTray === 'assets' && (
                      <>
                        <button
                          type="button"
                          disabled={s.randomizingAll}
                          onClick={() => void s.handleRandom()}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/50 disabled:opacity-50"
                        >
                          <DicesIcon className={cn('size-3 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                          <span>随机参考</span>
                        </button>
                        {s.hasAnyRef && (
                          <button
                            type="button"
                            onClick={s.handleOpenStitchModal}
                            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 text-xs font-medium text-foreground hover:border-foreground/30"
                          >
                            <LayoutGridIcon className="size-3" />
                            <span>拼图</span>
                          </button>
                        )}
                      </>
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
                        <span>已载入同款灵感描述：点上方「传图」、拖入或 Ctrl+V 粘贴参考图即可转绘。</span>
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
                      collapsible={false}
                      enabled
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
                      showMorphPreview
                      compactMorph
                      layoutIdPrefix="canvas-dock"
                    />
                    <div className="border-t border-border/80 pt-2">
                      <StudioTextFallbackSwitch s={s} layoutIdPrefix="canvas-dock" />
                    </div>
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
            {/* 内联迷你参考缩略图条 + 同款来源标记 */}
            {(inlineRefThumbs.length > 0 || s.remixGallerySource) && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-border/75 px-1 pb-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {inlineRefThumbs.map((thumb) => (
                    <div
                      key={thumb.key}
                      className={cn(
                        'group/thumb relative flex h-10 items-center gap-1.5 rounded-xl border bg-secondary/50 pr-6 pl-1',
                        thumb.accentClass
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => s.setZoomImageUrl(thumb.src)}
                        title={`查看大图：${thumb.label}`}
                        className="h-8 w-6.5 shrink-0 cursor-zoom-in overflow-hidden rounded-lg bg-black/20"
                      >
                        <img
                          src={thumb.src}
                          alt={thumb.label}
                          className={cn('size-full', thumb.contain ? 'object-contain' : 'object-cover object-top')}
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
                      className="inline-flex h-10 cursor-pointer items-center rounded-xl border border-border bg-secondary/60 px-2.5 font-mono text-xs text-[#855B00] hover:border-foreground/30 dark:text-[#F5C443]"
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
                      className="inline-flex size-10 cursor-pointer items-center justify-center rounded-xl border border-dashed border-foreground/25 text-muted-foreground transition-colors hover:border-[#E5A918]/70 hover:text-[#855B00] dark:hover:text-[#F5C443]"
                    >
                      <PlusIcon className="size-4" />
                    </button>
                  )}

                  {s.remixGallerySource && (
                    <span className="inline-flex max-w-[240px] items-center gap-1.5 rounded-full border border-[#E5A918]/40 bg-[#E5A918]/14 px-2.5 py-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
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

                {(s.userPrompt.trim().length > 0 || s.hasAnyRef) && (
                  <TactileHoldButton
                    label="长按清空"
                    holdingLabel="松开取消…"
                    icon={<Trash2Icon className="size-3" />}
                    onConfirm={() => {
                      s.setUserPrompt('')
                      s.setSceneNote('')
                      s.setRemixGallerySource(null)
                      if (s.hasAnyRef) s.clearRecipe()
                    }}
                    className="h-7 px-2.5 text-xs"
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
                      ? '补充光影、情绪或构图细节（留空可直接按参考生成 · ⌘/Ctrl+Enter）…'
                      : '描述你想看到的画面，或直接拖入 / Ctrl+V 粘贴参考图（⌘/Ctrl+Enter 生成）…'
                  }
                  className="max-h-[112px] min-h-[46px] resize-none border-0 bg-transparent px-2 py-1.5 text-sm leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-0"
                />
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <MagneticControl foley="tick" maxOffset={3}>
                  <button
                    type="button"
                    onClick={handleRollInspiration}
                    title="随机填入一条画面灵感"
                    aria-label="随机填入一条画面灵感"
                    className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary/60 text-[#855B00] transition-colors hover:border-[#E5A918]/55 hover:bg-secondary dark:text-[#F5C443]"
                  >
                    <motion.span
                      animate={{ rotate: inspirationSpinCount * 360 }}
                      transition={{ duration: 0.26, ease: MOTION_EASE_OUT }}
                      className="inline-flex items-center"
                    >
                      <DicesIcon className="size-4" />
                    </motion.span>
                  </button>
                </MagneticControl>

                <div className="min-w-0 flex-1 sm:w-auto sm:min-w-[200px] sm:flex-initial">
                  <StudioGeneratePrimaryButton s={s} compact className="ks-keycap h-10" />
                </div>
              </div>
            </div>

            {/* 底部单行仪器参数触发胶囊 */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/75 pt-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => toggleTray('assets')}
                  className={cn(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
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
                    effectiveTray === 'brush' ? undefined : (s.awayProviderIds[0] ?? s.selectedProvider)
                  }
                  title={activeBrushName}
                  onClick={() => toggleTray('brush')}
                  className={cn(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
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
                  <span className="max-w-[190px] truncate">{activeBrushName}</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleTray('style')}
                  className={cn(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                    effectiveTray === 'style'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : s.stylePreset !== 'none'
                        ? 'border-[#E5A918]/45 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <PaletteIcon className="size-3.5" />
                  <span className="max-w-[110px] truncate">
                    {s.stylePreset !== 'none' ? s.styleVisual.shortLabel : '画风 · 镜头'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleTray('ratio')}
                  className={cn(
                    'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 font-mono text-xs font-medium transition-colors',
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

              <Link
                to="/gallery"
                className="hidden h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground sm:inline-flex"
              >
                <span>逛画廊找灵感</span>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
