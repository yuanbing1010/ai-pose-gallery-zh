import { lazy, Suspense, useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowUpRightIcon,
  CircleAlertIcon,
  ClockIcon,
  CoinsIcon,
  FileTextIcon,
  LoaderCircleIcon,
  LogInIcon,
  RotateCcwIcon,
  SparklesIcon,
} from 'lucide-react'
const GeneratingSpriteStage = lazy(() =>
  import('@/components/studio/ArtistSprite3D').then((m) => ({
    default: m.GeneratingSpriteStage,
  }))
)
import { AspectRatioLogo } from '@/components/studio/StudioEmblems'
import { Button } from '@/components/ui/button'
import {
  getProviderModelShortName,
  STUDIO_ASPECT_RATIOS,
  type StudioAspectRatio,
} from '@/lib/artists'
import { MOTION_SPRING_CRISP, useOffscreenPauseRef } from '@/lib/motionTokens'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { STUDIO_RESOLUTION_META } from '../../../../shared/studio'
import type { StudioLayoutProps } from './types'

/* ============================================================================
 * 1. 生成主按钮（全工作台唯一允许展示积分消耗的位置）
 * ============================================================================ */

export function StudioGeneratePrimaryButton({
  s,
  compact = false,
  className,
}: {
  s: StudioLayoutProps
  compact?: boolean
  className?: string
}) {
  const disabled =
    !s.hydrated ||
    s.showGeneratingState ||
    s.uploadingSlot !== null ||
    (Boolean(s.user) && !s.userQueueFull && (!s.activeProviderReady || !s.activeProfileModeCompatible))

  const readableModeTag =
    s.activeProfileModeTag === '仅文生图'
      ? '仅纯文字描述'
      : s.activeProfileModeTag === '仅图生图'
        ? '仅支持参考图'
        : '支持参考图与文字'

  const hasPromptRefs = s.extraImages.length > 0 || s.mentionedCast.length > 0
  const actionVerb =
    s.studioMode === 'recipe' && s.effectiveTextToImageMode
      ? '文字描述还原'
      : s.coreCount > 0
        ? '立即生成'
        : hasPromptRefs && s.userPrompt.trim().length >= 2
          ? '参考转绘'
          : hasPromptRefs
            ? '立即生成'
            : '文生图'

  const effectiveBatch = s.inpaintMode ? 1 : s.batchCount
  const totalCost = s.activeCost * effectiveBatch
  const batchTag = effectiveBatch > 1 ? `（${effectiveBatch} 张）` : ''
  const costSep = batchTag ? '· ' : ' · '

  const glintPauseRef = useOffscreenPauseRef<HTMLDivElement>()

  return (
    <div ref={glintPauseRef} className={compact ? 'shrink-0' : 'w-full'}>
      <Button
        type="button"
        onClick={() => s.handleGenerate()}
        disabled={disabled}
        className={cn(
          'group relative overflow-hidden border-0 font-bold tracking-tight transition-[transform,scale,translate,opacity] duration-150',
          compact
            ? 'h-10 rounded-full py-1 pr-1.5 pl-4 text-xs sm:text-sm'
            : 'h-11 w-full justify-between rounded-full py-1.5 pr-1.5 pl-5 text-sm',
          s.insufficientCredits || s.userQueueFull
            ? 'bg-[#855B00] text-white hover:bg-[#6E4B00] dark:bg-[#B88300] dark:hover:bg-[#9E7000]'
            : 'skin-accent-btn',
          className
        )}
      >
        {!disabled && !s.insufficientCredits && !s.userQueueFull && (
          <span
            aria-hidden="true"
            className="ks-cta-glint pointer-events-none absolute inset-y-0 left-0 w-12 bg-gradient-to-r from-transparent via-white/35 to-transparent"
          />
        )}
        <span className="relative z-10 flex min-w-0 items-center gap-2">
          {s.showForegroundQueued ? (
            <span className="truncate">排队中（第 {s.foregroundJob?.queueInfo?.position ?? 1} 位）…</span>
          ) : s.showGeneratingState ? (
            <span className="truncate">
              {compact ? '绘制中…' : `${s.runningBrushName} 绘制中…`}
            </span>
          ) : s.userQueueFull ? (
            <>
              <ClockIcon className="size-4 shrink-0" />
              <span className="truncate">
                {compact
                  ? '队列已满 · 查看我的作品'
                  : `队列已满（${s.processingJobsCount} 生成中 · ${s.queuedJobsCount} 排队）· 查看我的作品`}
              </span>
            </>
          ) : !s.user ? (
            <>
              <LogInIcon className="size-4 shrink-0" />
              <span className="truncate">
                {s.providersLoaded && s.activeProviderReady
                  ? `登录后${actionVerb}${batchTag}${costSep}${totalCost} 积分`
                  : `登录后${actionVerb}${batchTag}`}
              </span>
            </>
          ) : !s.activeProviderReady ? (
            <>
              <CircleAlertIcon className="size-4 shrink-0" />
              <span className="truncate">
                {compact
                  ? '画笔暂不可用'
                  : `${s.activeProfile?.displayName?.trim() || getProviderModelShortName(s.selectedProvider)} 暂不可用，请更换画笔`}
              </span>
            </>
          ) : !s.activeProfileModeCompatible ? (
            <>
              <CircleAlertIcon className="size-4 shrink-0" />
              <span className="truncate">
                {compact
                  ? `${readableModeTag} · 请换笔`
                  : `当前画笔${readableModeTag}，请切换方式或更换画笔`}
              </span>
            </>
          ) : s.insufficientCredits ? (
            <>
              <CoinsIcon className="size-4 shrink-0" />
              <span className="truncate">
                {compact
                  ? `积分不足（需 ${totalCost} 积分）`
                  : `积分不足（需 ${totalCost} / 剩 ${s.user.creditBalance}）· 兑换积分`}
              </span>
            </>
          ) : s.studioMode === 'recipe' && s.effectiveTextToImageMode ? (
            <>
              <FileTextIcon className="size-4 shrink-0" />
              <span className="truncate">{`文字描述还原${batchTag}${costSep}${totalCost} 积分`}</span>
            </>
          ) : (
            <>
              <SparklesIcon className="size-4 shrink-0" />
              <span className="truncate">{`${actionVerb}${batchTag}${costSep}${totalCost} 积分`}</span>
            </>
          )}
        </span>

        {/* Landingly / FinalLap 式内嵌圆形触发徽章 */}
        <span
          aria-hidden="true"
          className="ml-2 flex size-8 shrink-0 items-center justify-center rounded-full bg-white/20 text-white transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
        >
          {s.showForegroundQueued ? (
            <ClockIcon className="size-4" />
          ) : s.showGeneratingState ? (
            <LoaderCircleIcon className="size-4 animate-spin" />
          ) : (
            <ArrowUpRightIcon className="size-4" />
          )}
        </span>
      </Button>
    </div>
  )
}

/**
 * 局部实时秒表：将 500ms 定时器隔离在最小叶节点，避免拖动整个 StudioPage / 3D 精灵重渲染
 */
export function LiveElapsedSeconds({
  startedAt,
  className,
}: {
  startedAt: number | null
  className?: string
}) {
  const [nowTick, setNowTick] = useState(() => Date.now())
  useEffect(() => {
    if (!startedAt) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      setNowTick(Date.now())
    }, 500)
    return () => window.clearInterval(timer)
  }, [startedAt])
  const elapsed = startedAt ? Math.max(0, Math.floor((nowTick - startedAt) / 1000)) : 0
  return <span className={className ?? 'font-mono tabular-nums'}>{elapsed}s</span>
}

function LiveGeneratingProgressBar({
  jobId,
  startedAt,
  isDrawingStage,
  liveStageOrder,
  effectiveProgressPercent,
  prefersReduced,
}: {
  jobId: string | null
  startedAt: number | null
  isDrawingStage: boolean
  liveStageOrder: number
  effectiveProgressPercent: number | null
  prefersReduced: boolean
}) {
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [highWater, setHighWater] = useState<{ jobId: string | null; value: number }>({
    jobId: null,
    value: 0,
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      setNowTick(Date.now())
    }, 500)
    return () => window.clearInterval(timer)
  }, [jobId, startedAt])

  const elapsedSeconds = startedAt ? Math.max(0, Math.floor((nowTick - startedAt) / 1000)) : 0
  const smoothWaitPercent = Math.min(
    78,
    Math.round(32 + (1 - Math.exp(-elapsedSeconds / 24)) * 46)
  )
  const rawProgressPercent = isDrawingStage
    ? Math.max(effectiveProgressPercent ?? 32, smoothWaitPercent)
    : effectiveProgressPercent ?? (liveStageOrder === 0 ? 18 : 88)

  if (highWater.jobId !== jobId) {
    const nextVal =
      highWater.jobId === null && jobId !== null
        ? Math.max(highWater.value, rawProgressPercent)
        : rawProgressPercent
    setHighWater({ jobId, value: nextVal })
  } else if (rawProgressPercent > highWater.value) {
    setHighWater({ jobId, value: rawProgressPercent })
  }

  const effectiveHighWater =
    highWater.jobId === jobId || (highWater.jobId === null && jobId !== null)
      ? highWater.value
      : 0
  const barWidth = Math.max(effectiveHighWater, rawProgressPercent)

  return (
    <div className="relative h-2 overflow-hidden rounded-full border border-border bg-card">
      <div
        className="h-full w-full origin-left bg-[var(--skin-accent)] transition-transform duration-300 ease-[var(--ease-out)]"
        style={{ transform: `scaleX(${Math.max(0, Math.min(100, barWidth)) / 100})` }}
      />
      {isDrawingStage && !prefersReduced && (
        <motion.div
          aria-hidden="true"
          animate={{ x: ['-40%', '220%'] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
          className="absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/45 to-transparent"
        />
      )}
    </div>
  )
}

/* ============================================================================
 * 2. 生成中 / 排队中 / 失败 / 交付舞台（共用 3D 小画家舞台，跨主题无缝联动）
 * ============================================================================ */

export function StudioGeneratingAndFailedOverlay({
  s,
  surface = 'default',
}: {
  s: StudioLayoutProps
  surface?: 'default' | 'darkroom' | 'lookbook'
}) {
  const prefersReduced = useReducedMotion()
  if (!s.showGeneratingState && !s.showDeliveryScene && !s.showFailedStage) {
    return null
  }

  const showLivePartialPreview = Boolean(
    s.showGeneratingState && !s.showForegroundQueued && !s.showDeliveryScene && !s.showFailedStage && s.partialPreviewUrl
  )

  return (
    <div
      className={cn(
        'relative z-10 flex w-full flex-col items-center text-center',
        surface === 'darkroom' && 'dark text-[#F5F1E8]',
        s.showFailedStage
          ? 'max-h-full max-w-md gap-2 overflow-y-auto px-2 py-1'
          : showLivePartialPreview
            ? 'max-w-md gap-2.5'
            : 'max-w-sm gap-1.5 sm:gap-3'
      )}
    >
      {showLivePartialPreview && s.partialPreviewUrl ? (
        <motion.div
          key="live-partial-preview"
          initial={prefersReduced ? { opacity: 0.9 } : { opacity: 0.4, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={MOTION_SPRING_CRISP}
          className={cn(
            'relative overflow-hidden rounded-2xl border p-1.5 shadow-lg',
            surface === 'darkroom'
              ? 'border-white/15 bg-[#161513]/92'
              : 'border-[#E5A918]/40 bg-card/95'
          )}
        >
          <img
            src={s.partialPreviewUrl}
            alt="实时绘制预览"
            className="max-h-[260px] w-auto rounded-xl object-contain sm:max-h-[320px]"
          />
          <span className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-md">
            <span className="size-1.5 animate-pulse rounded-full bg-[#E5A918]" />
            实时预览
          </span>
        </motion.div>
      ) : (
        <Suspense
          fallback={
            <div className="flex h-36 items-center justify-center">
              <LoaderCircleIcon className="size-6 animate-spin text-[#855B00] dark:text-[#F5C443]" />
            </div>
          }
        >
          <GeneratingSpriteStage
            providerId={
              s.deliveryState
                ? s.deliveryState.providerId
                : s.showFailedStage && s.failedStageArtist
                  ? s.failedStageArtist.providerId
                  : s.runningArtistId
            }
            brushColorHex={
              s.deliveryState
                ? s.deliveryState.brushHex
                : s.showFailedStage && s.failedStageArtist
                  ? s.failedStageArtist.brushHex
                  : s.runningBrushColorHex
            }
            brushGlowHex={
              s.deliveryState
                ? s.deliveryState.brushGlow
                : s.showFailedStage && s.failedStageArtist
                  ? s.failedStageArtist.brushGlow
                  : s.runningBrushGlowHex
            }
            stagePhase={
              s.deliveryState?.phase === 'cheering'
                ? 'cheering'
                : s.deliveryState?.phase === 'throwing'
                  ? 'returning'
                  : s.showFailedStage
                    ? 'frustrated'
                    : s.isEnteringMonitor
                      ? 'entering'
                      : s.showForegroundQueued
                        ? 'queued'
                        : 'working'
            }
            previewImageUrl={s.deliveryState?.imageUrl}
            reactionTick={s.stageResumeTick}
          />
        </Suspense>
      )}

      {s.showForegroundQueued && s.foregroundJob ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'w-full space-y-2.5 rounded-2xl border p-3.5 text-center',
            surface === 'darkroom'
              ? 'border-white/15 bg-[#161513]/92 backdrop-blur-xl'
              : 'border-[#E5A918]/45 bg-card/95 shadow-sm'
          )}
        >
          <div className="flex items-center justify-center gap-1.5 text-sm font-extrabold text-foreground">
            <ClockIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
            <span>排队等待中 · 第 {s.foregroundJob.queueInfo?.position ?? 1} 位</span>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {s.foregroundJob.queueInfo
              ? `${
                  s.foregroundJob.queueInfo.aheadCount > 0
                    ? `前面还有 ${s.foregroundJob.queueInfo.aheadCount} 个任务`
                    : '即将开始生成'
                } · ${
                  s.foregroundJob.queueInfo.reason === 'model_busy'
                    ? `当前画笔并发已满${
                        s.foregroundJob.queueInfo.modelAheadCount > 0
                          ? `（同画笔前有 ${s.foregroundJob.queueInfo.modelAheadCount} 个）`
                          : ''
                      }`
                    : s.foregroundJob.queueInfo.reason === 'user_busy'
                      ? '您同时生成的任务数已达上限'
                      : '当前全站生成并发较高'
                }`
              : '正在等待空闲并发槽位，轮到后将自动开始生成…'}
          </p>
          <div className="relative h-1.5 overflow-hidden rounded-full border border-border bg-background">
            {!prefersReduced ? (
              <motion.div
                aria-hidden="true"
                animate={{ x: ['-40%', '220%'] }}
                transition={{ duration: 2.2, repeat: Infinity, ease: 'linear' }}
                className="h-full w-1/3 rounded-full bg-[#E5A918]/75"
              />
            ) : (
              <div aria-hidden="true" className="h-full w-1/2 rounded-full bg-[#E5A918]/60" />
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
            <span className="text-muted-foreground">
              已等待 <LiveElapsedSeconds startedAt={s.effectiveStartedAt} />
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={s.isForegroundCancelling}
                onClick={() => void s.handleCancelForegroundQueued()}
                className="h-7 rounded-full border-destructive/40 px-2.5 text-xs font-semibold text-destructive hover:bg-destructive/10"
              >
                {s.isForegroundCancelling
                  ? '取消中…'
                  : `取消排队（退 ${s.foregroundJob.creditsCost} 积分）`}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={s.handleMoveToBackground}
                title="先放进后台排队，按钮立即解锁可继续创作下一张"
                className="h-7 rounded-full px-2.5 text-xs font-semibold"
              >
                后台排队
              </Button>
            </div>
          </div>
        </div>
      ) : s.showGeneratingState ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            'w-full space-y-2 rounded-2xl p-2.5 sm:space-y-2.5 sm:p-3',
            surface === 'darkroom'
              ? 'border border-white/10 bg-[#161513]/94 shadow-md'
              : 'border border-border/80 bg-card/96 shadow-sm'
          )}
        >
          <div className="text-sm font-bold text-foreground">
            {s.runningBrushName} 绘制中
          </div>
          <div className="space-y-1.5">
            <LiveGeneratingProgressBar
              jobId={s.activeCloudJobId}
              startedAt={s.effectiveStartedAt}
              isDrawingStage={s.isDrawingStage}
              liveStageOrder={s.liveStageOrder}
              effectiveProgressPercent={s.effectiveProgressPercent}
              prefersReduced={Boolean(prefersReduced)}
            />
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {s.liveStage === 'transcribing_refs'
                  ? '正在理解参考图…'
                  : s.liveStage === 'text_generating'
                    ? '正在绘制画面…'
                    : s.liveStage === 'downloading_output'
                      ? '获取原图中…'
                      : s.liveStageOrder === 0
                        ? '准备素材中…'
                        : s.liveStageOrder === 1
                          ? '正在绘制画面…'
                          : '保存成图中…'}
              </span>
              <div className="flex items-center gap-2">
                <LiveElapsedSeconds startedAt={s.effectiveStartedAt} />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={s.activeCloudJobId ? s.handleMoveToBackground : s.handleCancelBeforeJob}
                  title={
                    s.activeCloudJobId
                      ? '转入后台继续生成，可立即发起下一个任务，完成后自动保存'
                      : '取消本次上传与生成请求'
                  }
                  className="h-6 rounded-full px-2.5 text-xs"
                >
                  {s.activeCloudJobId ? '后台生成' : '取消'}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : s.showFailedStage ? (
        <div role="alert" className="w-full space-y-2.5 rounded-2xl border border-destructive/30 bg-card/95 p-3.5 text-center shadow-sm">
          <div className="flex items-center justify-center gap-1.5 text-sm font-bold text-destructive">
            <CircleAlertIcon className="size-4 shrink-0" />
            <span>生成失败（已自动退还积分）</span>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{s.generationError}</p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
            <Button
              type="button"
              size="sm"
              disabled={
                s.lastFailedWasLocalEdit && s.previewUrl
                  ? s.showGeneratingState
                  : !s.hydrated ||
                    s.showGeneratingState ||
                    s.uploadingSlot !== null ||
                    (Boolean(s.user) && !s.userQueueFull && (!s.activeProviderReady || !s.activeProfileModeCompatible))
              }
              className="rounded-full bg-foreground text-xs font-bold text-background hover:opacity-90"
              onClick={() => {
                if (s.lastFailedWasLocalEdit && s.previewUrl) {
                  s.retryFailedLocalEdit()
                } else {
                  s.handleGenerate()
                }
              }}
            >
              <RotateCcwIcon className="size-3.5" />
              {s.lastFailedWasLocalEdit && s.previewUrl ? '返回标注重试' : '重试生成'}
            </Button>
            {!(s.lastFailedWasLocalEdit && s.previewUrl) &&
              s.studioMode === 'recipe' &&
              s.textFallbackFeatureEnabled &&
              s.activeProfileSupportsTextFallback &&
              !s.effectiveTextToImageMode && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={
                    !s.hydrated ||
                    s.showGeneratingState ||
                    s.uploadingSlot !== null ||
                    (Boolean(s.user) && !s.userQueueFull && !s.activeProviderReady)
                  }
                  className="rounded-full border-[#E5A918]/55 text-xs font-semibold hover:bg-[#E5A918]/10"
                  onClick={() => {
                    s.handleGenerate({ textToImage: true })
                  }}
                >
                  <FileTextIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  改用文字描述还原
                </Button>
              )}
            {s.previewUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full text-xs"
                onClick={() => s.setZoomImageUrl(s.previewUrl)}
              >
                查看上一张作品
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full text-xs text-muted-foreground hover:text-foreground"
              onClick={s.clearFailedAndPreview}
            >
              返回
            </Button>
          </div>
        </div>
      ) : (
        <div className="text-xs font-bold text-muted-foreground">生成完成 · 正在展示…</div>
      )}
    </div>
  )
}

/* ============================================================================
 * 3. 画幅比例 + 分辨率选择器
 * ============================================================================ */

export function StudioAspectResolutionControls({
  s,
  layoutIdPrefix = 'studio',
  resolutionOnly = false,
  onHoverRatioChange,
}: {
  s: StudioLayoutProps
  layoutIdPrefix?: string
  resolutionOnly?: boolean
  onHoverRatioChange?: (r: StudioAspectRatio | null) => void
}) {
  const prefersReduced = useReducedMotion()
  const pillTransition = prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP
  const setHover = onHoverRatioChange ?? s.setHoveredRatio

  return (
    <div className="space-y-2.5">
      {!resolutionOnly && (
        <div className="space-y-1.5">
        <div
          role="group"
          aria-label="选择成图画幅比例"
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setHover(null)
          }}
          className="grid grid-cols-5 gap-1 rounded-xl border border-border/80 bg-secondary/50 p-1"
        >
          {STUDIO_ASPECT_RATIOS.map((opt) => {
            const selected = s.aspectRatio === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selected}
                aria-label={`${opt.label} ${opt.hint}`}
                onClick={() => {
                  playBrassDialTick()
                  s.setAspectRatio(opt.id)
                }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') setHover(opt.id)
                }}
                onFocus={(e) => {
                  if (e.currentTarget.matches(':focus-visible')) setHover(opt.id)
                }}
                onBlur={() => setHover(null)}
                className={cn(
                  'relative flex h-11 min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 transition-[transform,scale,translate,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:h-9 sm:flex-row sm:gap-1.5 sm:px-1.5 sm:py-0',
                  selected
                    ? 'text-white dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {selected && (
                  <motion.span
                    layoutId={`${layoutIdPrefix}-ratio-pill`}
                    transition={pillTransition}
                    className="pointer-events-none absolute inset-0 rounded-lg bg-[#181715] shadow-xs dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/45"
                  />
                )}
                <AspectRatioLogo
                  ratio={opt.id}
                  selected={selected}
                  compact
                  className="relative z-10 size-3.5 shrink-0"
                />
                <span className="relative z-10 font-mono text-xs font-bold leading-none">{opt.label}</span>
              </button>
            )
          })}
        </div>
      </div>
      )}

      {s.activeProfile && s.activeProfileResolutions.length >= 2 && (
        <div className="space-y-1.5">
          <span className="text-xs font-medium text-muted-foreground">清晰度</span>
          <div
            role="radiogroup"
            aria-label="选择分辨率"
            className={cn(
              'grid gap-1 rounded-xl border border-border/80 bg-secondary/50 p-1',
              s.activeProfileResolutions.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
            )}
          >
            {s.activeProfileResolutions.map((resOpt) => {
              const selected = s.activeResolution === resOpt.resolution
              const resMeta = STUDIO_RESOLUTION_META[resOpt.resolution]
              return (
                <button
                  key={resOpt.resolution}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    playBrassDialTick()
                    s.setSelectedResolutionForProfile(s.activeProfile!.profileId, resOpt.resolution)
                  }}
                  className={cn(
                    'relative flex h-9 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-lg px-2 transition-[transform,scale,translate,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                    selected
                      ? 'text-white dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {selected && (
                    <motion.span
                      layoutId={`${layoutIdPrefix}-res-pill`}
                      transition={pillTransition}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-[#181715] shadow-xs dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/45"
                    />
                  )}
                  <span className="relative z-10 font-mono text-xs font-bold leading-none">
                    {resOpt.resolution}
                  </span>
                  <span
                    className={cn(
                      'relative z-10 shrink-0 whitespace-nowrap text-xs font-medium leading-none',
                      selected ? 'text-white/80 dark:text-[#F5C443]/80' : 'text-muted-foreground'
                    )}
                  >
                    {resMeta.hint}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}


