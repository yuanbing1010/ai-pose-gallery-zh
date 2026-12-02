import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import {
  BanIcon,
  BoxIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  ClockIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  ImageIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { SpecimenCubeViewer } from '@/components/motion/TactileMotion'
import { ArtistLogo } from '@/components/studio/StudioEmblems'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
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
import { formatAspectRatioLabel, getEstimatedOutputDimensions } from '@/lib/artists'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import { formatFullDateTime, formatJobDuration } from '@/lib/studioPromptChips'
import { cn } from '@/lib/utils'
import { NONE_STYLE_PRESET, type StylePresetItem } from '../../../shared/studio'
import type { GenerationHistoryItem } from '@/types/gallery'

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
  onUseAsExtraRef?: (item: GenerationHistoryItem) => void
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
    label: '绘制中',
    dot: 'animate-pulse bg-[#E5A918] motion-reduce:animate-none',
    pill: 'bg-[#E5A918]/15 text-[#7A5200] dark:text-[#F5C443]',
  },
  queued: {
    label: '排队中',
    dot: 'bg-[#E5A918]',
    pill: 'bg-[#E5A918]/15 text-[#7A5200] dark:text-[#F5C443]',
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

export function WorkDetailDialog({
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
  onUseAsExtraRef,
  onShareToGallery,
  onFocusMonitor,
  onCancelQueued,
  onDelete,
}: WorkDetailDialogProps) {
  const [paramsExpanded, setParamsExpanded] = useState(true)
  const [stageMode, setStageMode] = useState<'flat' | 'cube'>('flat')
  const [copiedRecipeForId, setCopiedRecipeForId] = useState<string | null>(null)
  const [confirmRegenOpen, setConfirmRegenOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && canPrev && onPrev) {
        e.preventDefault()
        onPrev()
      } else if (e.key === 'ArrowRight' && canNext && onNext) {
        e.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, canPrev, canNext, onPrev, onNext])

  if (!item) return null

  const statusMeta = STATUS_META[item.status] ?? STATUS_META.succeeded
  const styleItem =
    item.stylePreset === 'none'
      ? null
      : styleCatalog.find((s) => s.id === item.stylePreset) ?? null
  const styleLabel =
    item.stylePreset === 'none'
      ? NONE_STYLE_PRESET.label
      : styleItem?.label || item.stylePreset
  const dims = getEstimatedOutputDimensions(item.provider, item.aspectRatio, item.resolution)
  const durationLabel = formatJobDuration(item.startedAt ?? item.createdAt, item.finishedAt)
  const refs = comparisonReferences(item)
  const isPromptMode = item.snapshot?.generationMode === 'prompt'
  const userPrompt = isPromptMode ? item.snapshot?.userPrompt?.trim() || '' : ''
  const sceneNote = item.snapshot?.sceneNote?.trim() || ''
  const copyPayload = isPromptMode && userPrompt
    ? userPrompt
    : sceneNote
      ? `${item.recipeSummary}\n补充细节：${sceneNote}`
      : item.recipeSummary

  const copiedRecipe = copiedRecipeForId === item.id

  const handleCopyRecipe = async () => {
    try {
      await navigator.clipboard.writeText(copyPayload)
      setCopiedRecipeForId(item.id)
      toast.success('已复制配方内容')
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
        className="max-h-[92dvh] w-[96vw] max-w-[980px] overflow-y-auto rounded-[24px] border border-border bg-card p-0 text-foreground shadow-2xl sm:max-w-[980px] md:overflow-hidden"
      >
        <div className="relative grid md:h-[min(86dvh,760px)] md:grid-cols-[1.28fr_360px]">
          {/* 左侧：暗房画框展示区 */}
          <div className="relative flex min-h-[300px] flex-col items-center justify-center overflow-hidden bg-secondary/55 p-4 pt-14 sm:min-h-[420px] sm:p-6 sm:pt-16 dark:bg-black/60">
            {/* 左上角尺寸/比例徽章 + 平面/立体标本盒切换 */}
            <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 sm:top-4 sm:left-4">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background/90 px-2.5 py-1 font-mono text-xs font-semibold text-foreground backdrop-blur-md">
                <span>{dims.label}</span>
                <span className="text-muted-foreground">·</span>
                <span>{formatAspectRatioLabel(item.aspectRatio)}</span>
                {item.resolution && (
                  <>
                    <span className="text-muted-foreground">·</span>
                    <span>{item.resolution}</span>
                  </>
                )}
              </span>

              {item.status === 'succeeded' && item.imageUrl && (
                <div
                  role="radiogroup"
                  aria-label="作品预览模式"
                  className="inline-flex items-center gap-0.5 rounded-full border border-border bg-background/90 p-0.5 backdrop-blur-md"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={stageMode === 'flat'}
                    onClick={() => {
                      if (stageMode !== 'flat') {
                        playMechanicalSwitch(0.96)
                        setStageMode('flat')
                      }
                    }}
                    className={cn(
                      'inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors',
                      stageMode === 'flat'
                        ? 'bg-[#151412] font-semibold text-white dark:bg-[#f5f2eb] dark:text-[#121110]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ImageIcon className="size-3" />
                    <span>平面</span>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={stageMode === 'cube'}
                    onClick={() => {
                      if (stageMode !== 'cube') {
                        playMechanicalSwitch(1.06)
                        setStageMode('cube')
                      }
                    }}
                    className={cn(
                      'inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors',
                      stageMode === 'cube'
                        ? 'bg-[#151412] font-semibold text-white dark:bg-[#f5f2eb] dark:text-[#121110]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <BoxIcon className="size-3" />
                    <span>立体盒</span>
                  </button>
                </div>
              )}
            </div>

            {/* 右上角快捷图片工具栏 */}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5 sm:top-4 sm:right-4">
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
                      download={downloadFileName(`character-${item.id}`, item.imageUrl)}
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
                  aria-label="关闭任务详情"
                  className="relative flex size-8 items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground backdrop-blur-md transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1.5 before:content-[''] hover:bg-muted hover:text-foreground active:scale-[0.96] md:hidden"
                >
                  <XIcon className="size-4" />
                </button>
              </DialogClose>
            </div>

            {/* 左右切换作品箭头 */}
            {canPrev && onPrev && (
              <button
                type="button"
                aria-label="上一张作品"
                onClick={onPrev}
                className="absolute top-1/2 left-3 z-20 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-95"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
            )}
            {canNext && onNext && (
              <button
                type="button"
                aria-label="下一张作品"
                onClick={onNext}
                className="absolute top-1/2 right-3 z-20 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-95"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            )}

            {/* 主视觉内容 */}
            {item.status === 'succeeded' && item.imageUrl ? (
              stageMode === 'cube' ? (
                <SpecimenCubeViewer
                  key={`cube-${item.id}`}
                  faces={[
                    {
                      key: 'result',
                      label: '成品',
                      content: (
                        <div className="relative flex size-full items-center justify-center bg-[#121110]">
                          <img
                            src={item.imageUrl}
                            alt={item.recipeSummary}
                            draggable={false}
                            className="size-full object-contain"
                          />
                          <button
                            type="button"
                            onClick={() => onZoom(item.imageUrl)}
                            className="absolute right-2.5 bottom-2.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-white/20 bg-black/65 px-2.5 text-xs font-medium text-white backdrop-blur-md transition-colors hover:bg-black/85"
                          >
                            <ZoomInIcon className="size-3" />
                            <span>原图</span>
                          </button>
                        </div>
                      ),
                    },
                    {
                      key: 'refs',
                      label: '参考',
                      content: (
                        <div className="flex size-full flex-col justify-between bg-[#f7f6f2] p-4 text-[#0a0a0a] dark:bg-[#161513] dark:text-[#fafafa]">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold">参考标本</span>
                            <span className="font-mono text-xs text-muted-foreground">
                              {refs.length} 项
                            </span>
                          </div>
                          {refs.length > 0 ? (
                            <div className="grid grid-cols-2 gap-2">
                              {refs.slice(0, 4).map((ref) => (
                                <button
                                  key={ref.id}
                                  type="button"
                                  onClick={() => onCompare(item)}
                                  className="relative aspect-square overflow-hidden rounded-xl border border-[#d6d1c6] bg-muted/40 dark:border-white/10"
                                >
                                  <img
                                    src={ref.url}
                                    alt={ref.label}
                                    draggable={false}
                                    className="size-full object-cover object-top"
                                  />
                                  <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 py-0.5 text-center text-xs text-white">
                                    {ref.label.split('：')[0]}
                                  </span>
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                              <SparklesIcon className="size-5 text-[#e5a918]" />
                              <span>纯文本创作 · 未使用参考图</span>
                            </div>
                          )}
                          {refs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onCompare(item)}
                              className="inline-flex h-7.5 w-full cursor-pointer items-center justify-center gap-1 rounded-full bg-[#c42f16] text-xs font-semibold text-white transition-colors hover:bg-[#a82610]"
                            >
                              <EyeIcon className="size-3.5" />
                              <span>打开缩放对比</span>
                            </button>
                          )}
                        </div>
                      ),
                    },
                    {
                      key: 'recipe',
                      label: '配方',
                      content: (
                        <div className="flex size-full flex-col justify-between bg-[#f7f6f2] p-4 text-[#0a0a0a] dark:bg-[#161513] dark:text-[#fafafa]">
                          <div className="flex items-center justify-between border-b border-dashed border-[#d6d1c6] pb-2 dark:border-white/15">
                            <span className="text-xs font-bold">配方票根</span>
                            <span className="rounded-full bg-[#e5a918]/18 px-2 py-0.5 font-mono text-xs text-[#855b00] dark:text-[#f5c443]">
                              {item.profileName || '默认画笔'}
                            </span>
                          </div>
                          <div className="my-3 flex-1 space-y-2 overflow-y-auto text-xs leading-relaxed">
                            <div className="font-bold">
                              {isPromptMode && userPrompt ? userPrompt : item.recipeSummary}
                            </div>
                            {!isPromptMode && sceneNote && (
                              <p className="rounded-lg bg-[#efece5] p-2.5 text-[#52525b] dark:bg-[#1d1c19] dark:text-[#a6a199]">
                                {sceneNote}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center justify-between border-t border-dashed border-[#d6d1c6] pt-2 text-xs text-muted-foreground dark:border-white/15">
                            <span>画风：{styleLabel}</span>
                            <span className="font-mono">
                              {formatAspectRatioLabel(item.aspectRatio)}
                            </span>
                          </div>
                        </div>
                      ),
                    },
                    {
                      key: 'seal',
                      label: '印鉴',
                      content: (
                        <div className="flex size-full flex-col items-center justify-between bg-[#121110] p-5 text-[#fafafa]">
                          <span className="font-mono text-xs tracking-widest text-[#e5a918]">
                            CASTDECK · ARCHIVE
                          </span>
                          <div className="flex flex-col items-center gap-2 text-center">
                            <div className="flex size-16 items-center justify-center rounded-xl border-2 border-[#d9381e] bg-[#d9381e]/12 font-serif text-base font-bold tracking-widest text-[#ff7a63]">
                              存档
                            </div>
                            <div className="font-mono text-sm font-bold text-[#f5c443]">
                              {dims.label}
                            </div>
                            <div className="font-mono text-xs text-[#a6a199]">
                              {formatAspectRatioLabel(item.aspectRatio)}
                              {item.resolution ? ` · ${item.resolution}` : ''}
                              {durationLabel ? ` · ${durationLabel}` : ''}
                            </div>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-[#a6a199]">
                            {formatFullDateTime(item.createdAt)}
                          </span>
                        </div>
                      ),
                    },
                  ]}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => onZoom(item.imageUrl)}
                  className="group relative flex max-h-full max-w-full cursor-zoom-in items-center justify-center"
                >
                  <motion.img
                    key={item.id}
                    initial={{ opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                    src={item.imageUrl}
                    alt={item.recipeSummary}
                    className="max-h-[54dvh] max-w-full rounded-xl border border-border/70 object-contain shadow-lg transition-[filter] duration-150 group-hover:brightness-[1.02] md:max-h-[72dvh]"
                  />
                </button>
              )
            ) : item.status === 'processing' ? (
              <div className="flex max-w-xs flex-col items-center gap-3 text-center">
                <LoaderCircleIcon className="size-8 animate-spin text-[#E5A918]" />
                <div className="text-sm font-bold text-foreground">
                  {item.liveProgress?.message || 'AI小画家正在绘制中…'}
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
                    回到监视器查看
                  </Button>
                )}
              </div>
            ) : item.status === 'queued' ? (
              <div className="flex max-w-xs flex-col items-center gap-3 text-center">
                <ClockIcon className="size-8 text-[#B88300] dark:text-[#E5A918]" />
                <div className="text-sm font-bold text-foreground">
                  排队第 {item.queueInfo?.position ?? '—'} 位
                </div>
                <p className="text-xs text-muted-foreground">
                  前面还有 {item.queueInfo?.aheadCount ?? 0} 个任务等待中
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
                      监视器查看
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
          <div className="flex min-h-0 flex-col border-t border-border bg-card md:border-t-0 md:border-l">
            {/* 头部 */}
            <DialogHeader className="flex shrink-0 flex-row items-center justify-between gap-2 border-b border-border px-5 py-4 text-left">
              <div className="flex items-center gap-2">
                <DialogTitle className="text-base font-extrabold tracking-tight">任务信息</DialogTitle>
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
                  aria-label="关闭任务详情"
                  className="hidden size-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:flex"
                >
                  <XIcon className="size-4" />
                </button>
              </DialogClose>
            </DialogHeader>

            {/* 可滚动元信息主体 */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* 配方摘要与补充细节 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-muted-foreground">
                    {isPromptMode ? '创作文本' : '输入配方与细节'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyRecipe()}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/40 px-2 py-1 text-xs font-medium text-foreground transition hover:bg-muted"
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
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">
                      使用参考图 ({refs.length})
                    </span>
                    {item.status === 'succeeded' && (
                      <button
                        type="button"
                        onClick={() => onCompare(item)}
                        className="text-xs font-semibold text-[#B82914] hover:underline dark:text-[#FF7A59]"
                      >
                        缩放对比 →
                      </button>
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
                        className="group relative aspect-square overflow-hidden rounded-xl border border-border bg-muted/30"
                      >
                        <img
                          src={ref.url}
                          alt={ref.label}
                          className="h-full w-full object-cover object-top transition group-hover:scale-105"
                        />
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 via-black/45 to-transparent px-1.5 pt-3 pb-1 text-center text-xs font-medium text-white">
                          {ref.label.split('：')[0]}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* 参数配置可折叠瓦片 */}
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={() => setParamsExpanded((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  <span>参数配置</span>
                  <ChevronDownIcon
                    className={cn('size-4 transition-transform', paramsExpanded && 'rotate-180')}
                  />
                </button>

                {paramsExpanded && (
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
                      <div className="text-xs text-muted-foreground">比例与档位</div>
                      <div className="mt-0.5 truncate font-mono text-xs font-bold text-foreground">
                        {formatAspectRatioLabel(item.aspectRatio)}
                        {item.resolution ? ` · ${item.resolution}` : ''}
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                      <div className="text-xs text-muted-foreground">生成模式</div>
                      <div className="mt-0.5 truncate text-xs font-bold text-foreground">
                        {isPromptMode
                          ? '文生图'
                          : item.snapshot?.textFallbackOnly
                            ? '图转文纯文'
                            : '直传参考图'}
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/80 bg-secondary/55 px-3 py-2 dark:bg-muted/35">
                      <div className="text-xs text-muted-foreground">积分消耗</div>
                      <div className="mt-0.5 truncate font-mono text-xs font-bold text-foreground">
                        {item.creditsRefunded > 0
                          ? `已退 ${item.creditsRefunded} 积分`
                          : `${item.creditsCost} 积分`}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 底部固定状态与行动区 */}
            <div className="shrink-0 space-y-2.5 border-t border-border bg-card px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">{formatFullDateTime(item.createdAt)}</span>
                {durationLabel && (
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    耗时 {durationLabel}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {item.snapshot?.recipe && (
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
                    <span>套用配方</span>
                  </Button>
                )}
                {item.snapshot?.recipe && onRegenerate && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setConfirmRegenOpen(true)}
                    className="ks-keycap h-8 flex-1 rounded-xl border-0 skin-accent-btn text-xs font-bold"
                  >
                    <SparklesIcon className="size-3.5" />
                    <span>
                      {item.creditsCost > 0 ? `同配重绘 · ${item.creditsCost} 积分` : '同配重绘'}
                    </span>
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {item.status === 'succeeded' && item.imageUrl && onShareToGallery && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onShareToGallery(item)}
                    className="h-8 flex-1 rounded-xl border-[#E5A918]/45 bg-[#E5A918]/8 text-xs font-semibold text-foreground hover:bg-[#E5A918]/15"
                  >
                    <Share2Icon className="size-3.5 text-[#B47B00] dark:text-[#F5C443]" />
                    <span>分享到画廊</span>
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
                    className="h-8 flex-1 rounded-xl text-xs font-semibold"
                  >
                    <ImagePlusIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                    <span>设为附图</span>
                  </Button>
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
          </div>
        </div>
      </DialogContent>

      <AlertDialog open={confirmRegenOpen} onOpenChange={setConfirmRegenOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认使用相同配方重绘？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              本次将沿用该作品的三轨配方与画笔参数直接发起生图
              {item.creditsCost > 0 ? `，预计消耗 ${item.creditsCost} 积分` : ''}
              （若生成失败，系统将自动全额退还积分）。如需先修改参数，可点击「套用配方」。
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
              确认重绘{item.creditsCost > 0 ? `（${item.creditsCost} 积分）` : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}
