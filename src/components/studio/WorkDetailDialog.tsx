import { Suspense, lazy, memo, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import {
  BanIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  ClockIcon,
  CompassIcon,
  ContactRoundIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FileCode2Icon,
  ImagePlusIcon,
  LanguagesIcon,
  LoaderCircleIcon,
  MoreHorizontalIcon,
  Paintbrush2Icon,
  RotateCcwIcon,
  Maximize2Icon,
  ScissorsIcon,
  Share2Icon,
  SmileIcon,
  SparklesIcon,
  Trash2Icon,
  UsersIcon,
  UsersRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { SaveToCharacterDialog } from '@/components/common/SaveToCharacterDialog'
import { ArtistLogo } from '@/components/studio/StudioEmblems'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatAspectRatioLabel, getEstimatedOutputDimensions } from '@/lib/artists'
import { startGenerationStreamApi } from '@/lib/apiClient'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import { formatFullDateTime, formatJobDuration, isWorkshopExclusiveJob } from '@/lib/studioPromptChips'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  getUserEffectiveCreditCost,
  IMAGE_TRANSLATE_LANGUAGES,
  NONE_STYLE_PRESET,
  PUBLIC_CAMERA_PRESETS,
  type ImageProviderId,
  type ImageTranslateTargetLang,
  type StudioAspectRatio,
  type StudioResolution,
  type StylePresetItem,
} from '../../../shared/studio'
import type { GenerationHistoryItem } from '@/types/gallery'

const LayeredSvgEditorDialog = lazy(() =>
  import('@/components/canvas/LayeredSvgEditorDialog').then((m) => ({
    default: m.LayeredSvgEditorDialog,
  }))
)

export interface WorkDetailDialogProps {
  item: GenerationHistoryItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  styleCatalog: StylePresetItem[]
  canPrev?: boolean
  canNext?: boolean
  onPrev?: () => void
  onNext?: () => void
  onZoom: (imageUrl: string) => void
  onCompare: (item: GenerationHistoryItem) => void
  onApplyRecipe: (item: GenerationHistoryItem) => void
  onRegenerate?: (item: GenerationHistoryItem) => void
  regenerateCreditCost?: number
  regenerateWarning?: string | null
  onUseAsExtraRef?: (item: GenerationHistoryItem) => void
  onInpaint?: (item: GenerationHistoryItem) => void
  onShareToGallery?: (item: GenerationHistoryItem) => void
  onFocusMonitor?: (jobId: string) => void
  onCancelQueued?: (jobId: string) => void
  onDelete: (item: GenerationHistoryItem) => void
}

const STATUS_META = {
  succeeded: {
    label: '已完成',
    dot: 'bg-[#116E65] dark:bg-[#4FD1C5]',
    pill: 'bg-[#116E65]/12 text-[#116E65] dark:text-[#4FD1C5]',
  },
  processing: {
    label: '生成中',
    dot: 'animate-pulse bg-[#E5A918] motion-reduce:animate-none',
    pill: 'bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]',
  },
  queued: {
    label: '排队中',
    dot: 'bg-[#E5A918]',
    pill: 'bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]',
  },
  failed: {
    label: '生成失败',
    dot: 'bg-destructive',
    pill: 'bg-destructive/12 text-destructive',
  },
  cancelled: {
    label: '已取消',
    dot: 'bg-muted-foreground/60',
    pill: 'bg-muted text-muted-foreground',
  },
} as const

function WorkDetailDialogInner({
  item,
  open,
  onOpenChange,
  styleCatalog,
  canPrev = false,
  canNext = false,
  onPrev,
  onNext,
  onZoom,
  onCompare,
  onApplyRecipe,
  onRegenerate,
  regenerateCreditCost,
  regenerateWarning,
  onUseAsExtraRef,
  onInpaint,
  onShareToGallery,
  onFocusMonitor,
  onCancelQueued,
  onDelete,
}: WorkDetailDialogProps) {
  const prefersReduced = useReducedMotion()
  const { user, providers } = useStudioShallow((s) => ({
    user: s.user,
    providers: s.providers,
  }))
  const { openAuthModal, openAccountModal, refreshBootstrap, refreshHistory } = useStudioActions()
  const [copiedRecipeForId, setCopiedRecipeForId] = useState<string | null>(null)
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false)
  const [confirmUpscaleOpen, setConfirmUpscaleOpen] = useState(false)
  const [upscaling, setUpscaling] = useState(false)
  const [confirmCutoutOpen, setConfirmCutoutOpen] = useState(false)
  const [cuttingOut, setCuttingOut] = useState(false)
  const [confirmTranslateOpen, setConfirmTranslateOpen] = useState(false)
  const [translateLang, setTranslateLang] = useState<ImageTranslateTargetLang>('en')
  const [translating, setTranslating] = useState(false)
  const [svgEditorOpen, setSvgEditorOpen] = useState(false)
  const [svgEditorMounted, setSvgEditorMounted] = useState(false)
  const [saveCharOpen, setSaveCharOpen] = useState(false)
  const [saveCharMounted, setSaveCharMounted] = useState(false)
  const [loadedFullUrls, setLoadedFullUrls] = useState<Record<string, boolean>>({})
  const quickActionAbortRef = useRef<Set<AbortController>>(new Set())
  useEffect(() => {
    const controllers = quickActionAbortRef.current
    return () => {
      for (const ctrl of controllers) ctrl.abort()
      controllers.clear()
    }
  }, [])
  if (saveCharOpen && !saveCharMounted) setSaveCharMounted(true)
  if (svgEditorOpen && !svgEditorMounted) setSvgEditorMounted(true)

  const enabledI2IModels = providers
    .filter((p) => p.enabled && p.configured)
    .flatMap((prov) =>
      prov.models
        .filter((m) => m.enabled && m.configured && m.supportsImageToImage !== false)
        .map((model) => ({ providerId: prov.providerId, model }))
    )
    .sort((a, b) => Number(b.model.isDefault) - Number(a.model.isDefault))

  const upscaleTarget = (() => {
    for (const { providerId, model } of enabledI2IModels) {
      const highRes =
        model.resolutions.find((r) => r.resolution === '4K') ??
        model.resolutions.find((r) => r.resolution === '8K')
      if (highRes) {
        return {
          providerId,
          profileId: model.profileId,
          profileName: model.displayName,
          resolution: highRes.resolution,
          creditCost: getUserEffectiveCreditCost(highRes.creditCost, user?.role),
        }
      }
    }
    return null
  })()

  const pickEditTarget = (
    predicate?: (entry: (typeof enabledI2IModels)[number]) => boolean
  ): {
    providerId: ImageProviderId
    profileId: string
    profileName: string
    resolution?: StudioResolution
    creditCost: number
  } | null => {
    const matched = predicate ? enabledI2IModels.find(predicate) : enabledI2IModels[0]
    if (!matched) return null
    const { providerId, model } = matched
    const resChoice =
      model.resolutions.find((r) => r.resolution === '2K') ??
      model.resolutions.find((r) => r.resolution === '1K') ??
      model.resolutions[0]
    return {
      providerId,
      profileId: model.profileId,
      profileName: model.displayName,
      resolution: resChoice?.resolution,
      creditCost: getUserEffectiveCreditCost(
        resChoice ? resChoice.creditCost : model.creditCost,
        user?.role
      ),
    }
  }

  const cutoutTarget = pickEditTarget(({ model }) => model.supportsTransparentBackground === true)
  const translateTarget = pickEditTarget()
  const svgAvailable = providers.some(
    (p) =>
      p.enabled &&
      p.configured &&
      p.models.some((m) => m.enabled && m.configured && m.supportsLayeredSvg === true)
  )

  const triggerPrev = useEffectEvent(() => onPrev?.())
  const triggerNext = useEffectEvent(() => onNext?.())

  useEffect(() => {
    if (
      !open ||
      saveCharOpen ||
      confirmRegenOpen ||
      confirmUpscaleOpen ||
      confirmCutoutOpen ||
      confirmTranslateOpen ||
      svgEditorOpen
    ) {
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (document.querySelectorAll('[data-slot="dialog-content"]').length > 1) return
      const el = document.activeElement
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.getAttribute('role') === 'slider' ||
          (el as HTMLElement).isContentEditable)
      ) {
        return
      }
      if (e.key === 'ArrowLeft' && canPrev) {
        e.preventDefault()
        triggerPrev()
      } else if (e.key === 'ArrowRight' && canNext) {
        e.preventDefault()
        triggerNext()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    open,
    saveCharOpen,
    confirmRegenOpen,
    confirmUpscaleOpen,
    confirmCutoutOpen,
    confirmTranslateOpen,
    svgEditorOpen,
    canPrev,
    canNext,
  ])

  const refs = useMemo(() => (item ? comparisonReferences(item) : []), [item])

  if (!item) return null

  const statusMeta = STATUS_META[item.status] ?? STATUS_META.succeeded
  const styleItem =
    item.stylePreset === 'none' || item.stylePreset === 'original'
      ? null
      : styleCatalog.find((s) => s.id === item.stylePreset) ?? null
  const hasCustomStyle = Boolean(item.snapshot?.customStyleDirective?.trim())
  const styleLabel =
    item.stylePreset !== 'none' && item.stylePreset !== 'original'
      ? styleItem?.label || '自定义画风'
      : hasCustomStyle
        ? '自定义画风'
        : NONE_STYLE_PRESET.label
  const dims = getEstimatedOutputDimensions(item.provider, item.aspectRatio, item.resolution)
  const cameraLabel = (() => {
    const dir = item.snapshot?.cameraDirective?.trim()
    if (!dir) return '自动'
    const preset = PUBLIC_CAMERA_PRESETS.find((c) => c.promptPayload === dir)
    return preset?.title || '自定义镜头'
  })()
  const durationLabel = formatJobDuration(item.startedAt ?? item.createdAt, item.finishedAt)
  const isKitJob = isWorkshopExclusiveJob(item)
  const isLocalEditJob = Boolean(item.snapshot?.localEdit)
  const isRunningJob = item.status === 'processing' || item.status === 'queued'
  const isPromptMode = item.snapshot?.generationMode === 'prompt'
  const userPrompt = isPromptMode ? item.snapshot?.userPrompt?.trim() || '' : ''
  const sceneNote = item.snapshot?.sceneNote?.trim() || ''
  const copyPayload = isPromptMode && userPrompt
    ? userPrompt
    : sceneNote
      ? `${item.recipeSummary}\n补充细节：${sceneNote}`
      : item.recipeSummary
  const hasMeaningfulCopy = Boolean(
    (isPromptMode && userPrompt) ||
      sceneNote ||
      (item.recipeSummary &&
        item.recipeSummary.trim() !== '' &&
        item.recipeSummary.trim() !== '自定义合成')
  )

  const effectiveRegenCost = getUserEffectiveCreditCost(
    regenerateCreditCost ?? item.creditsCost,
    user?.role
  )
  const copiedRecipe = copiedRecipeForId === item.id
  const canUpscale = Boolean(
    item.status === 'succeeded' &&
      item.imageUrl &&
      item.resolution !== '4K' &&
      item.resolution !== '8K' &&
      upscaleTarget
  )
  const existingSvgUrl =
    item.status === 'succeeded'
      ? item.snapshot?.svgUrl ||
        ((item.recipeSummary || '').startsWith('活字 SVG') &&
        item.imageUrl?.startsWith('/api/files/')
          ? item.imageUrl.replace(/\.[^.?]+(\?.*)?$/, '.svg')
          : null)
      : null

  const handleConfirmUpscale = async () => {
    if (!upscaleTarget || !item.imageUrl || upscaling) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (user.creditBalance < upscaleTarget.creditCost) {
      toast.error(`积分不足：高清超分需 ${upscaleTarget.creditCost} 积分`)
      openAccountModal('redeem')
      return
    }
    const r2Key = item.imageUrl.startsWith('/api/files/')
      ? item.imageUrl.slice('/api/files/'.length).split('?')[0]
      : undefined
    setConfirmUpscaleOpen(false)
    setUpscaling(true)
    const toastId = toast.loading(`正在发起 ${upscaleTarget.resolution} 高清超分…`)
    const ctrl = new AbortController()
    quickActionAbortRef.current.add(ctrl)
    let seenJobId = false
    try {
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'upscale',
          kitLabel: (item.recipeSummary || '作品').slice(0, 36),
          provider: upscaleTarget.providerId,
          modelProfileId: upscaleTarget.profileId,
          resolution: upscaleTarget.resolution,
          stylePreset: 'none',
          aspectRatio: item.aspectRatio || 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `upscale_${item.id}`,
                name: '待超分原图',
                url: item.imageUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => {
            if (p.jobId && !seenJobId) {
              seenJobId = true
              void refreshHistory()
            }
          },
        }
      )
      void refreshHistory()
      void refreshBootstrap()
      if (res.kind === 'done') {
        toast.success(`${upscaleTarget.resolution} 高清超分完成，已保存至「我的作品」`, {
          id: toastId,
        })
      } else {
        toast.info(`已进入 ${upscaleTarget.resolution} 高清超分队列，稍后可在「我的作品」查看`, {
          id: toastId,
        })
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      toast.error(err instanceof Error ? err.message : '高清超分失败，积分已退还', { id: toastId })
      void refreshBootstrap()
      void refreshHistory()
    } finally {
      quickActionAbortRef.current.delete(ctrl)
      setUpscaling(false)
    }
  }

  const handleConfirmCutout = async () => {
    if (!cutoutTarget || !item.imageUrl || cuttingOut) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (user.creditBalance < cutoutTarget.creditCost) {
      toast.error(`积分不足：透明抠图需 ${cutoutTarget.creditCost} 积分`)
      openAccountModal('redeem')
      return
    }
    const r2Key = item.imageUrl.startsWith('/api/files/')
      ? item.imageUrl.slice('/api/files/'.length).split('?')[0]
      : undefined
    setConfirmCutoutOpen(false)
    setCuttingOut(true)
    const toastId = toast.loading('正在去除背景生成透明底 PNG…')
    const ctrl = new AbortController()
    quickActionAbortRef.current.add(ctrl)
    let seenJobId = false
    try {
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'cutout',
          transparentBackground: true,
          kitLabel: (item.recipeSummary || '作品').slice(0, 36),
          provider: cutoutTarget.providerId,
          modelProfileId: cutoutTarget.profileId,
          resolution: cutoutTarget.resolution,
          stylePreset: 'none',
          aspectRatio: item.aspectRatio || 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `cutout_${item.id}`,
                name: '待抠图原图',
                url: item.imageUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => {
            if (p.jobId && !seenJobId) {
              seenJobId = true
              void refreshHistory()
            }
          },
        }
      )
      void refreshHistory()
      void refreshBootstrap()
      if (res.kind === 'done') {
        toast.success('透明抠图完成，已保存至「我的作品」', { id: toastId })
      } else {
        toast.info('已进入透明抠图队列，稍后可在「我的作品」查看', { id: toastId })
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      toast.error(err instanceof Error ? err.message : '透明抠图失败，积分已退还', { id: toastId })
      void refreshBootstrap()
      void refreshHistory()
    } finally {
      quickActionAbortRef.current.delete(ctrl)
      setCuttingOut(false)
    }
  }

  const handleConfirmTranslate = async () => {
    if (!translateTarget || !item.imageUrl || translating) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (user.creditBalance < translateTarget.creditCost) {
      toast.error(`积分不足：图内翻译需 ${translateTarget.creditCost} 积分`)
      openAccountModal('redeem')
      return
    }
    const r2Key = item.imageUrl.startsWith('/api/files/')
      ? item.imageUrl.slice('/api/files/'.length).split('?')[0]
      : undefined
    const langLabel =
      IMAGE_TRANSLATE_LANGUAGES.find((l) => l.id === translateLang)?.label ?? translateLang
    setConfirmTranslateOpen(false)
    setTranslating(true)
    const toastId = toast.loading(`正在将图内文字翻译为${langLabel}…`)
    const ctrl = new AbortController()
    quickActionAbortRef.current.add(ctrl)
    let seenJobId = false
    try {
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'translate',
          targetLanguage: translateLang,
          kitLabel: (item.recipeSummary || '作品').slice(0, 36),
          provider: translateTarget.providerId,
          modelProfileId: translateTarget.profileId,
          resolution: translateTarget.resolution,
          stylePreset: 'none',
          aspectRatio: item.aspectRatio || 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `translate_${item.id}`,
                name: '待翻译原图',
                url: item.imageUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => {
            if (p.jobId && !seenJobId) {
              seenJobId = true
              void refreshHistory()
            }
          },
        }
      )
      void refreshHistory()
      void refreshBootstrap()
      if (res.kind === 'done') {
        toast.success(`已翻译为${langLabel}，保存至「我的作品」`, { id: toastId })
      } else {
        toast.info('已进入图内翻译队列，稍后可在「我的作品」查看', { id: toastId })
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      toast.error(err instanceof Error ? err.message : '图内翻译失败，积分已退还', { id: toastId })
      void refreshBootstrap()
      void refreshHistory()
    } finally {
      quickActionAbortRef.current.delete(ctrl)
      setTranslating(false)
    }
  }

  const handleCopyRecipe = async () => {
    try {
      await navigator.clipboard.writeText(copyPayload)
      setCopiedRecipeForId(item.id)
      toast.success(isPromptMode ? '已复制画面描述' : '已复制参考摘要')
      window.setTimeout(() => {
        setCopiedRecipeForId((curr) => (curr === item.id ? null : curr))
      }, 1800)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[980px] overflow-y-auto rounded-[24px] border border-border bg-card p-0 text-foreground shadow-2xl sm:max-w-[980px] md:overflow-hidden"
      >
        <div className="relative grid md:h-[min(86dvh,760px)] md:grid-cols-[1.28fr_360px]">
          {/* 左侧：作品展示区 */}
          <div className="relative flex min-h-[300px] flex-col items-center justify-center overflow-hidden bg-secondary/55 p-4 pt-14 sm:min-h-[420px] sm:p-6 sm:pt-16 dark:bg-[#121110]/85">
            {/* 顶部尺寸徽章与快捷图片工具栏（单行 flex 防手机端左右悬浮重叠） */}
            <div className="absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2 sm:inset-x-4 sm:top-4">
              <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-background/90 px-2.5 py-1 font-mono text-xs font-semibold text-foreground backdrop-blur-md">
                <span className="truncate">{dims.label}</span>
                {item.aspectRatio !== 'auto' && (
                  <>
                    <span className="hidden text-muted-foreground sm:inline">·</span>
                    <span className="hidden shrink-0 sm:inline">
                      {formatAspectRatioLabel(item.aspectRatio)}
                    </span>
                  </>
                )}
                {item.resolution && (
                  <>
                    <span className="text-muted-foreground">·</span>
                    <span className="shrink-0">{item.resolution}</span>
                  </>
                )}
              </span>

              <div className="flex shrink-0 items-center gap-1.5">
                {item.status === 'succeeded' && item.imageUrl && (
                  <>
                    {refs.length > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onCompare(item)}
                        className="h-8 rounded-full bg-background/90 px-2.5 text-xs backdrop-blur-md"
                      >
                        <EyeIcon className="size-3.5" />
                        <span className="hidden sm:inline">对比参考</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onZoom(item.imageUrl)}
                      className="h-8 rounded-full bg-background/90 px-2.5 text-xs backdrop-blur-md"
                    >
                      <ZoomInIcon className="size-3.5" />
                      <span className="hidden sm:inline">大图</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      asChild
                      className="h-8 rounded-full bg-background/90 px-2.5 text-xs backdrop-blur-md"
                    >
                      <a
                        href={item.imageUrl}
                        download={downloadFileName(
                          (item.recipeSummary || '').trim() || 'castdeck-work',
                          item.imageUrl
                        )}
                      >
                        <DownloadIcon className="size-3.5" />
                        <span>下载</span>
                      </a>
                    </Button>
                  </>
                )}
                <DialogClose asChild>
                  <button
                    type="button"
                    aria-label="关闭作品详情"
                    className="relative flex size-8 items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1.5 before:content-[''] hover:bg-muted hover:text-foreground active:scale-[0.96] md:hidden"
                  >
                    <XIcon className="size-4" />
                  </button>
                </DialogClose>
              </div>
            </div>

            {/* 左右切换作品箭头 */}
            {canPrev && onPrev && (
              <button
                type="button"
                aria-label="上一张作品"
                onClick={onPrev}
                className="absolute top-1/2 left-3 z-20 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-95"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
            )}
            {canNext && onNext && (
              <button
                type="button"
                aria-label="下一张作品"
                onClick={onNext}
                className="absolute top-1/2 right-3 z-20 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-95"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            )}

            {/* 主视觉内容 */}
            {item.status === 'succeeded' && item.imageUrl ? (
              (() => {
                const thumbSrc = toPrivateThumbUrl(item.imageUrl)
                const showThumbUnderlay =
                  Boolean(thumbSrc && thumbSrc !== item.imageUrl) && !loadedFullUrls[item.imageUrl]
                return (
                  <button
                    type="button"
                    onClick={() => onZoom(item.imageUrl)}
                    className="group relative flex max-h-full max-w-full cursor-zoom-in items-center justify-center"
                  >
                    {showThumbUnderlay && (
                      <img
                        src={thumbSrc}
                        alt=""
                        aria-hidden="true"
                        className="max-h-[54dvh] max-w-full rounded-xl border border-border/70 object-contain shadow-lg md:max-h-[72dvh]"
                      />
                    )}
                    <motion.img
                      key={item.id}
                      initial={prefersReduced || showThumbUnderlay ? false : { opacity: 0, scale: 0.985 }}
                      animate={{ opacity: showThumbUnderlay ? 0 : 1, scale: 1 }}
                      transition={prefersReduced ? { duration: 0 } : { duration: 0.16, ease: MOTION_EASE_OUT }}
                      src={item.imageUrl}
                      alt={item.recipeSummary}
                      decoding="async"
                      onLoad={() =>
                        setLoadedFullUrls((prev) =>
                          prev[item.imageUrl] ? prev : { ...prev, [item.imageUrl]: true }
                        )
                      }
                      className={cn(
                        'max-h-[54dvh] max-w-full rounded-xl border border-border/70 object-contain shadow-lg transition-[filter] duration-150 group-hover:brightness-[1.02] md:max-h-[72dvh]',
                        showThumbUnderlay && 'absolute inset-0 size-full'
                      )}
                    />
                  </button>
                )
              })()
            ) : item.status === 'processing' ? (
              <div className="flex max-w-xs flex-col items-center gap-3 text-center">
                <LoaderCircleIcon className="size-8 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                <div className="text-sm font-bold text-foreground">
                  {item.liveProgress?.message ||
                    (item.profileName ? `${item.profileName} 正在绘制中…` : '正在绘制成图…')}
                </div>
                {onFocusMonitor && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      onOpenChange(false)
                      onFocusMonitor(item.id)
                    }}
                    className="rounded-full text-xs"
                  >
                    在创作台查看
                  </Button>
                )}
              </div>
            ) : item.status === 'queued' ? (
              <div className="flex max-w-xs flex-col items-center gap-3 text-center">
                <ClockIcon className="size-8 text-[#855B00] dark:text-[#F5C443]" />
                <div className="text-sm font-bold text-foreground">
                  排队第 {item.queueInfo?.position ?? '—'} 位
                </div>
                <p className="text-xs text-muted-foreground">
                  {(item.queueInfo?.aheadCount ?? 0) > 0
                    ? `前面还有 ${item.queueInfo!.aheadCount} 个任务等待中`
                    : '即将开始生成'}
                </p>
                <div className="flex items-center gap-2">
                  {onFocusMonitor && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        onOpenChange(false)
                        onFocusMonitor(item.id)
                      }}
                      className="rounded-full text-xs"
                    >
                      在创作台查看
                    </Button>
                  )}
                  {onCancelQueued && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onCancelQueued(item.id)}
                      className="rounded-full border-destructive/40 text-xs text-destructive hover:bg-destructive/10"
                    >
                      取消排队
                    </Button>
                  )}
                </div>
              </div>
            ) : item.status === 'cancelled' ? (
              <div className="flex max-w-xs flex-col items-center gap-2 text-center">
                <BanIcon className="size-7 text-muted-foreground" />
                <div className="text-sm font-bold text-foreground">已取消排队</div>
                {item.errorMessage && (
                  <p className="text-xs leading-relaxed text-muted-foreground">{item.errorMessage}</p>
                )}
              </div>
            ) : (
              <div className="flex max-w-xs flex-col items-center gap-2 text-center">
                <CircleAlertIcon className="size-7 text-destructive" />
                <div className="text-sm font-bold text-destructive">生成失败</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {item.errorMessage || '生成未成功，已自动退还积分'}
                </p>
              </div>
            )}
          </div>

          {/* 右侧：结构化任务信息栏 */}
          <div className="flex flex-col border-t border-border bg-card md:min-h-0 md:border-t-0 md:border-l">
            {/* 头部 */}
            <DialogHeader className="flex shrink-0 flex-row items-center justify-between gap-2 border-b border-border px-5 py-4 text-left">
              <div className="flex items-center gap-2">
                <DialogTitle className="text-base font-extrabold tracking-tight">作品详情</DialogTitle>
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold',
                    statusMeta.pill
                  )}
                >
                  <span className={cn('size-1.5 rounded-full', statusMeta.dot)} />
                  <span>{statusMeta.label}</span>
                </span>
              </div>
              <DialogClose asChild>
                <button
                  type="button"
                  aria-label="关闭作品详情"
                  className="hidden size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:flex"
                >
                  <XIcon className="size-4" />
                </button>
              </DialogClose>
            </DialogHeader>

            {/* 可滚动元信息主体 */}
            <div className="space-y-4 px-5 py-4 md:min-h-0 md:flex-1 md:overflow-y-auto">
              {/* 配方摘要与补充细节 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">
                    {isPromptMode ? '画面描述' : '画面描述与细节'}
                  </span>
                  {hasMeaningfulCopy && (
                    <button
                      type="button"
                      onClick={() => void handleCopyRecipe()}
                      className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 px-2 py-1 text-xs font-medium text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.96]"
                    >
                      {copiedRecipe ? (
                        <>
                          <CheckIcon className="size-3 text-[#116E65]" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <CopyIcon className="size-3" />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="rounded-xl border border-border/80 bg-secondary/55 p-3 text-xs leading-relaxed dark:bg-muted/35">
                  {isPromptMode && userPrompt ? (
                    <div className="whitespace-pre-wrap break-words text-foreground">{userPrompt}</div>
                  ) : (
                    <>
                      <div className="font-bold text-foreground">{item.recipeSummary}</div>
                      {sceneNote && (
                        <div className="mt-1.5 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-foreground">
                          <span className="font-semibold text-muted-foreground">补充细节：</span>
                          {sceneNote}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* 本次参考图缩略条 */}
              {refs.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      使用参考图 ({refs.length})
                    </span>
                    {item.snapshot?.castRefs && item.snapshot.castRefs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {item.snapshot.castRefs.map((cast) => (
                          <Link
                            key={cast.characterId}
                            to="/cast"
                            search={{ id: cast.characterId }}
                            onClick={() => onOpenChange(false)}
                            className="inline-flex h-6 items-center gap-1 rounded-full border border-[#E5A918]/50 bg-[#E5A918]/12 px-2 text-xs font-semibold text-[#855B00] transition-colors hover:bg-[#E5A918]/22 dark:text-[#F5C443]"
                          >
                            <ContactRoundIcon className="size-3 shrink-0" />
                            <span className="max-w-[76px] truncate">@{cast.name}</span>
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {refs.map((ref) => (
                      <button
                        key={ref.id}
                        type="button"
                        onClick={() => {
                          if (item.status === 'succeeded') onCompare(item)
                          else onZoom(ref.url)
                        }}
                        title={ref.label}
                        className={cn(
                          'group relative aspect-square overflow-hidden rounded-xl border border-border',
                          ref.isSheet ? 'bg-[#F8F6F1] p-1 dark:bg-[#1E1D1A]' : 'bg-muted/30'
                        )}
                      >
                        <img
                          src={toPrivateThumbUrl(ref.url)}
                          alt={ref.label}
                          loading="lazy"
                          decoding="async"
                          className={cn(
                            'h-full w-full transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-105 motion-reduce:transform-none dark:brightness-[0.9] dark:contrast-[0.97]',
                            ref.isSheet ? 'object-contain' : 'object-cover object-top'
                          )}
                        />
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 via-black/45 to-transparent px-1.5 pt-3 pb-1 text-center text-xs font-medium text-white">
                          {ref.label.split(/[：·]/)[0]?.trim() || ref.label}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 参数配置瓦片（直出展示，无多余折叠） */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-muted-foreground">参数配置</div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="col-span-2 flex items-center gap-2 rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                    <ArtistLogo providerId={item.provider} />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-muted-foreground">使用画笔</div>
                      <div className="truncate text-xs font-bold text-foreground">
                        {item.profileName || '默认画笔'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                    <div className="text-xs text-muted-foreground">成图画风</div>
                    <div className="mt-0.5 truncate text-xs font-bold text-foreground">
                      {styleLabel}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                    <div className="text-xs text-muted-foreground">镜头视角</div>
                    <div className="mt-0.5 truncate text-xs font-bold text-foreground">
                      {cameraLabel}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                    <div className="text-xs text-muted-foreground">比例与档位</div>
                    <div className="mt-0.5 truncate text-xs font-bold text-foreground">
                      {formatAspectRatioLabel(item.aspectRatio)}
                      {item.resolution ? (
                        <>
                          {' · '}
                          <span className="font-mono tabular-nums">{item.resolution}</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                    <div className="text-xs text-muted-foreground">积分消耗</div>
                    <div className="mt-0.5 truncate text-xs font-bold text-foreground">
                      {item.creditsRefunded > 0 ? (
                        <>
                          已退 <span className="font-mono tabular-nums">{item.creditsRefunded}</span> 积分
                        </>
                      ) : (
                        <>
                          <span className="font-mono tabular-nums">{item.creditsCost}</span> 积分
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 底部固定状态与行动区 */}
            <div className="shrink-0 space-y-2.5 border-t border-border bg-card px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">{formatFullDateTime(item.createdAt)}</span>
                {durationLabel && (
                  <span className="font-semibold text-foreground">
                    耗时 <span className="font-mono tabular-nums">{durationLabel}</span>
                  </span>
                )}
              </div>

              {(() => {
                const showRegenRow = Boolean(
                  item.snapshot?.recipe && !isKitJob && !isLocalEditJob && !existingSvgUrl
                )
                const hasPrimaryRegenBtn = Boolean(showRegenRow && !isRunningJob && onRegenerate)
                const showPanoramaBtn = Boolean(
                  item.status === 'succeeded' &&
                    item.imageUrl &&
                    item.snapshot?.sourceKind === 'panorama'
                )
                return (
                  <>
                    {showRegenRow && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            onApplyRecipe(item)
                            onOpenChange(false)
                          }}
                          className="h-8 flex-1 rounded-xl text-xs font-semibold"
                        >
                          <RotateCcwIcon className="size-3.5" />
                          <span>{isPromptMode ? '套用参数' : '套用参考'}</span>
                        </Button>
                        {!isRunningJob && onRegenerate && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setConfirmRegenOpen(true)}
                            className="ks-keycap h-8 flex-1 rounded-xl border-0 skin-accent-btn text-xs font-bold"
                          >
                            <SparklesIcon className="size-3.5" />
                            <span>
                              {effectiveRegenCost > 0
                                ? `重新生成 · ${effectiveRegenCost} 积分`
                                : '重新生成'}
                            </span>
                          </Button>
                        )}
                      </div>
                    )}

                    {existingSvgUrl && (
                      <Button
                        type="button"
                        variant={hasPrimaryRegenBtn ? 'outline' : 'default'}
                        size="sm"
                        onClick={() => setSvgEditorOpen(true)}
                        className={cn(
                          'h-8 w-full rounded-xl text-xs font-bold',
                          !hasPrimaryRegenBtn && 'ks-keycap border-0 skin-accent-btn'
                        )}
                      >
                        <FileCode2Icon className="size-3.5" />
                        <span>编辑活字排版</span>
                      </Button>
                    )}

                    {showPanoramaBtn && (
                      <Button
                        asChild
                        variant={hasPrimaryRegenBtn || existingSvgUrl ? 'outline' : 'default'}
                        size="sm"
                        className={cn(
                          'h-8 w-full rounded-xl text-xs font-bold',
                          !hasPrimaryRegenBtn && !existingSvgUrl && 'ks-keycap border-0 skin-accent-btn'
                        )}
                      >
                        <Link
                          to="/panorama"
                          search={{ source: item.imageUrl }}
                          onClick={() => onOpenChange(false)}
                        >
                          <CompassIcon className="size-3.5" />
                          <span>进入全景片场</span>
                        </Link>
                      </Button>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.status === 'succeeded' && item.imageUrl && onInpaint && !existingSvgUrl && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            onOpenChange(false)
                            onInpaint(item)
                          }}
                          className="h-8 rounded-xl border-[#D9381E]/35 px-2.5 text-xs font-semibold text-[#D9381E] hover:bg-[#D9381E]/10 dark:text-[#FF7A63]"
                        >
                          <Paintbrush2Icon className="size-3.5" />
                          <span>图片精修</span>
                        </Button>
                      )}
                      {item.status === 'succeeded' && item.imageUrl && onShareToGallery && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => onShareToGallery(item)}
                          className="h-8 rounded-xl border-[#E5A918]/45 bg-[#E5A918]/8 px-2.5 text-xs font-semibold text-foreground hover:bg-[#E5A918]/15"
                        >
                          <Share2Icon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                          <span>投稿画廊</span>
                        </Button>
                      )}
                      {item.status === 'succeeded' && item.imageUrl && onUseAsExtraRef && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            onUseAsExtraRef(item)
                            onOpenChange(false)
                          }}
                          className="h-8 rounded-xl px-2.5 text-xs font-semibold"
                        >
                          <ImagePlusIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                          <span>设为参考</span>
                        </Button>
                      )}
                      <div className="ml-auto flex items-center gap-1.5">
                        {item.status === 'succeeded' && item.imageUrl && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label="更多操作"
                                title="更多操作"
                                className="h-8 cursor-pointer rounded-xl px-2.5 text-xs"
                              >
                                <MoreHorizontalIcon className="size-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" sideOffset={8} className="w-44 rounded-2xl p-1.5">
                              {canUpscale && (
                                <DropdownMenuItem
                                  disabled={upscaling}
                                  onSelect={() => setConfirmUpscaleOpen(true)}
                                  className="cursor-pointer rounded-xl text-xs font-medium"
                                >
                                  <Maximize2Icon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                                  <span>高清超分</span>
                                </DropdownMenuItem>
                              )}
                              {cutoutTarget && (
                                <DropdownMenuItem
                                  disabled={cuttingOut}
                                  onSelect={() => setConfirmCutoutOpen(true)}
                                  className="cursor-pointer rounded-xl text-xs font-medium"
                                >
                                  <ScissorsIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                                  <span>透明抠图</span>
                                </DropdownMenuItem>
                              )}
                              {translateTarget && (
                                <DropdownMenuItem
                                  disabled={translating}
                                  onSelect={() => setConfirmTranslateOpen(true)}
                                  className="cursor-pointer rounded-xl text-xs font-medium"
                                >
                                  <LanguagesIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                                  <span>图内翻译</span>
                                </DropdownMenuItem>
                              )}
                              {svgAvailable && !existingSvgUrl && (
                                <DropdownMenuItem
                                  onSelect={() => setSvgEditorOpen(true)}
                                  className="cursor-pointer rounded-xl text-xs font-medium"
                                >
                                  <FileCode2Icon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                                  <span>活字排版</span>
                                </DropdownMenuItem>
                              )}
                              {(canUpscale || cutoutTarget || translateTarget || (svgAvailable && !existingSvgUrl)) && (
                                <DropdownMenuSeparator />
                              )}
                              <DropdownMenuItem
                                onSelect={() => setSaveCharOpen(true)}
                                className="cursor-pointer rounded-xl text-xs font-medium"
                              >
                                <ContactRoundIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                                <span>存为演员卡</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                                <Link
                                  to="/character-sheet"
                                  search={{ source: item.imageUrl }}
                                  onClick={() => onOpenChange(false)}
                                  className="flex items-center gap-2"
                                >
                                  <UsersIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                                  <span>角色设定</span>
                                </Link>
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                                <Link
                                  to="/group-shot"
                                  search={{ source: item.imageUrl }}
                                  onClick={() => onOpenChange(false)}
                                  className="flex items-center gap-2"
                                >
                                  <UsersRoundIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                                  <span>多人合影</span>
                                </Link>
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                                <Link
                                  to="/stickers"
                                  search={{ source: item.imageUrl }}
                                  onClick={() => onOpenChange(false)}
                                  className="flex items-center gap-2"
                                >
                                  <SmileIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                                  <span>表情包</span>
                                </Link>
                              </DropdownMenuItem>
                              <DropdownMenuItem asChild className="cursor-pointer rounded-xl text-xs font-medium">
                                <Link
                                  to="/extract"
                                  search={{ source: item.imageUrl }}
                                  onClick={() => onOpenChange(false)}
                                  className="flex items-center gap-2"
                                >
                                  <ScissorsIcon className="size-3.5 text-muted-foreground" />
                                  <span>逆向拆图</span>
                                </Link>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                        {item.status !== 'processing' && item.status !== 'queued' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onDelete(item)}
                            aria-label="删除此作品"
                            title="删除此作品"
                            className="h-8 rounded-xl border-border px-2.5 text-xs text-destructive hover:border-destructive/40 hover:bg-destructive/10"
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </div>
        </div>
      </DialogContent>

      <AlertDialog open={confirmRegenOpen} onOpenChange={setConfirmRegenOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认沿用原参数重新生成？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              本次将沿用该作品的创作参数直接发起生图
              {effectiveRegenCost > 0 ? `，预计消耗 ${effectiveRegenCost} 积分` : ''}
              （若生成失败，系统将自动全额退还积分）。如需先修改参数，可点击「
              {isPromptMode ? '套用参数' : '套用参考'}」。
              {regenerateWarning && (
                <span className="mt-2 block rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2.5 py-1.5 font-medium text-foreground">
                  {regenerateWarning}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="skin-accent-btn border-0"
              onClick={() => {
                setConfirmRegenOpen(false)
                onOpenChange(false)
                onRegenerate?.(item)
              }}
            >
              确认重新生成{effectiveRegenCost > 0 ? ` · ${effectiveRegenCost} 积分` : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmUpscaleOpen} onOpenChange={setConfirmUpscaleOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              确认高清超分到 {upscaleTarget?.resolution ?? '4K'}？
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              在不改变原构图与人物特征的前提下增强细节并输出 {upscaleTarget?.resolution ?? '4K'} 高清图
              {upscaleTarget && upscaleTarget.creditCost > 0
                ? `，本次消耗 ${upscaleTarget.creditCost} 积分`
                : ''}
              （失败自动全额退还积分）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="skin-accent-btn border-0"
              onClick={() => void handleConfirmUpscale()}
            >
              确认高清超分
              {upscaleTarget && upscaleTarget.creditCost > 0
                ? ` · ${upscaleTarget.creditCost} 积分`
                : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmCutoutOpen} onOpenChange={setConfirmCutoutOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>一键透明抠图？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              保留画面主体与清晰边缘，直接输出带透明通道的 PNG 素材
              {cutoutTarget && cutoutTarget.creditCost > 0
                ? `，本次消耗 ${cutoutTarget.creditCost} 积分`
                : ''}
              （失败自动全额退还积分）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="skin-accent-btn border-0"
              onClick={() => void handleConfirmCutout()}
            >
              开始透明抠图
              {cutoutTarget && cutoutTarget.creditCost > 0 ? ` · ${cutoutTarget.creditCost} 积分` : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmTranslateOpen} onOpenChange={setConfirmTranslateOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>图内文字多语种翻译</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              保持原图人物、构图与排版质感不变，将图内可见文字精准重排为目标语言
              {translateTarget && translateTarget.creditCost > 0
                ? `（消耗 ${translateTarget.creditCost} 积分，失败自动退还）`
                : ''}
              。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-wrap gap-1.5 py-1">
            {IMAGE_TRANSLATE_LANGUAGES.map((lang) => (
              <button
                key={lang.id}
                type="button"
                onClick={() => setTranslateLang(lang.id)}
                className={cn(
                  'h-8 cursor-pointer rounded-full border px-3 text-xs font-semibold transition-colors',
                  translateLang === lang.id
                    ? 'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                    : 'border-border bg-secondary/50 text-muted-foreground hover:text-foreground'
                )}
              >
                {lang.label}
              </button>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="skin-accent-btn border-0"
              onClick={() => void handleConfirmTranslate()}
            >
              开始翻译
              {translateTarget && translateTarget.creditCost > 0
                ? ` · ${translateTarget.creditCost} 积分`
                : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {svgEditorMounted && (
        <Suspense fallback={null}>
          <LayeredSvgEditorDialog
            open={svgEditorOpen}
            onOpenChange={setSvgEditorOpen}
            initialSvgUrl={existingSvgUrl}
            sourceRef={
              !existingSvgUrl && item.imageUrl
                ? {
                    title: item.recipeSummary || '作品',
                    imageUrl: item.imageUrl,
                    r2Key: item.imageUrl.startsWith('/api/files/')
                      ? item.imageUrl.slice('/api/files/'.length).split('?')[0]
                      : undefined,
                    aspectRatio:
                      item.aspectRatio && item.aspectRatio !== 'auto'
                        ? (item.aspectRatio as StudioAspectRatio)
                        : undefined,
                  }
                : null
            }
          />
        </Suspense>
      )}

      {saveCharMounted && (
        <SaveToCharacterDialog
          open={saveCharOpen}
          onOpenChange={setSaveCharOpen}
          imageUrl={item.imageUrl}
          defaultTitle={item.recipeSummary || ''}
          defaultKind="work"
          sourceJobId={item.id}
        />
      )}
    </Dialog>
  )
}

export const WorkDetailDialog = memo(
  WorkDetailDialogInner,
  (prev, next) => !prev.open && !next.open
)
