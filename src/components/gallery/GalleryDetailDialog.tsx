import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowUpRightIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  HeartIcon,
  ImageOffIcon,
  ImagesIcon,
  LayersIcon,
  Link2Icon,
  LoaderCircleIcon,
  MessageCircleIcon,
  ReplyIcon,
  RotateCwIcon,
  SendIcon,
  SparklesIcon,
  Trash2Icon,
  UserPlusIcon,
  UserRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { GalleryModelBadge } from '@/components/gallery/GalleryModelBadge'
import { SourcePlatformLogo } from '@/components/gallery/SourcePlatformIcon'
import {
  OpticalSplitCurtain,
  VermilionHankoStamp,
} from '@/components/motion/SkeuomorphicInstruments'
import { SpringBurstRing } from '@/components/motion/TactileMotion'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import {
  createGalleryCommentApi,
  deleteGalleryCommentApi,
  fetchGalleryCommentsApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { formatAspectRatioLabel, referenceImageUrl } from '../../../shared/studio'
import type { GalleryCommentDTO, GalleryItemDTO, PublicUser } from '@/types/gallery'
import {
  canPrimaryRemixGalleryItem,
  cleanGalleryTitle,
  formatRelativeTime,
  hasPublicRecipeSlots,
  type DetailViewMode,
  type GalleryRemixOptions,
} from './galleryUtils'

export interface GalleryDetailDialogProps {
  item: GalleryItemDTO | null
  loadingDeepLink?: boolean
  user: PublicUser | null
  zoomOpen: boolean
  canToggleLike: boolean
  canToggleBookmark: boolean
  prevItem: GalleryItemDTO | null
  nextItem: GalleryItemDTO | null
  positionLabel?: string
  onClose: () => void
  onNavigateItem: (item: GalleryItemDTO) => void
  onOpenAuth: () => void
  onZoom: (url: string) => void
  onToggleLike: (item: GalleryItemDTO) => Promise<void>
  onToggleBookmark: (item: GalleryItemDTO) => Promise<void>
  onRemix: (item: GalleryItemDTO, options?: GalleryRemixOptions) => void
  onSaveToCast?: (item: GalleryItemDTO) => void
  onPatchItem: (itemId: string, patch: Partial<GalleryItemDTO>) => void
  onFilterByAuthor?: (authorQuery: string) => void
  onFilterByCategory?: (category: string) => void
  onFilterByAspect?: (aspect: string) => void
}

export function GalleryDetailDialog({
  item,
  loadingDeepLink = false,
  user,
  zoomOpen,
  canToggleLike,
  canToggleBookmark,
  prevItem,
  nextItem,
  positionLabel,
  onClose,
  onNavigateItem,
  onOpenAuth,
  onZoom,
  onToggleLike,
  onToggleBookmark,
  onRemix,
  onSaveToCast,
  onPatchItem,
  onFilterByAuthor,
  onFilterByCategory,
  onFilterByAspect,
}: GalleryDetailDialogProps) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null)
  // 关闭退场动画期间保留最后一份作品快照，避免 130ms 退场瞬间塌缩为空白弹窗
  const [lastItem, setLastItem] = useState<GalleryItemDTO | null>(null)
  if (item && item !== lastItem) setLastItem(item)
  const displayItem = item ?? lastItem

  const [prevItemId, setPrevItemId] = useState<string | null>(null)
  const [detailViewMode, setDetailViewMode] = useState<DetailViewMode>('result')
  const [activeRefIndex, setActiveRefIndex] = useState(0)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [copiedShareId, setCopiedShareId] = useState<string | null>(null)
  const [stampTick, setStampTick] = useState(0)
  const [stampLabel, setStampLabel] = useState('已复制')
  const [brokenAvatarUrls, setBrokenAvatarUrls] = useState<Record<string, boolean>>({})
  const [brokenImageUrls, setBrokenImageUrls] = useState<Record<string, boolean>>({})
  const [retryImageTicks, setRetryImageTicks] = useState<Record<string, number>>({})
  const [loadedFullUrls, setLoadedFullUrls] = useState<Record<string, boolean>>({})

  // 评论区状态
  const [commentInput, setCommentInput] = useState('')
  const [replyTarget, setReplyTarget] = useState<GalleryCommentDTO | null>(null)
  const [postingComment, setPostingComment] = useState(false)
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null)

  if (item && item.id !== prevItemId) {
    setPrevItemId(item.id)
    setActiveRefIndex(0)
    setDetailViewMode(
      item.creationKind === 'i2i_redraw' && (item.referenceImages?.length ?? 0) > 0
        ? 'curtain'
        : 'result'
    )
    setCommentInput('')
    setReplyTarget(null)
  } else if (!item && prevItemId !== null) {
    setPrevItemId(null)
    setReplyTarget(null)
  }

  const stepNavigate = (dir: -1 | 1) => {
    const target = dir === -1 ? prevItem : nextItem
    if (!target) return
    playBrassDialTick()
    onNavigateItem(target)
  }

  const handleKeyNavigate = useEffectEvent((dir: -1 | 1) => {
    stepNavigate(dir)
  })

  // 详情弹窗内支持 ← / → 连续切图（避开输入框、拉帘滑块与高清灯箱）
  useEffect(() => {
    if (!item || zoomOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.getAttribute('role') === 'slider')
      ) {
        return
      }
      if (e.key === 'ArrowLeft' && prevItem) {
        e.preventDefault()
        handleKeyNavigate(-1)
      } else if (e.key === 'ArrowRight' && nextItem) {
        e.preventDefault()
        handleKeyNavigate(1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [item, zoomOpen, prevItem, nextItem])

  const commentsQuery = useQuery({
    queryKey: ['gallery-comments', item?.id, user?.id ?? 'anon'],
    queryFn: () => fetchGalleryCommentsApi(item!.id),
    enabled: Boolean(item && item.status === 'published'),
    staleTime: 10_000,
  })
  const comments = commentsQuery.data?.items ?? []

  const handleCopyPrompt = async (target: GalleryItemDTO) => {
    const text = target.promptText || target.promptZh
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(target.id)
      setStampLabel('已复制')
      setStampTick((t) => t + 1)
      toast.success('已复制画面描述')
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === target.id ? null : curr))
      }, 1800)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  const handleCopyShareLink = async (target: GalleryItemDTO) => {
    const shareUrl = `${window.location.origin}/gallery?item=${encodeURIComponent(target.id)}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setCopiedShareId(target.id)
      setStampLabel('链接已复制')
      setStampTick((t) => t + 1)
      toast.success('已复制作品直达链接')
      window.setTimeout(() => {
        setCopiedShareId((curr) => (curr === target.id ? null : curr))
      }, 1800)
    } catch {
      toast.error('复制失败，请手动复制地址栏链接')
    }
  }

  const handlePostComment = async () => {
    if (!item || postingComment) return
    if (!user) {
      toast.info('登录后即可发表评论交流')
      onOpenAuth()
      return
    }
    const clean = commentInput.trim()
    if (!clean) return
    setPostingComment(true)
    try {
      const res = await createGalleryCommentApi(item.id, {
        content: clean,
        replyToId: replyTarget?.id ?? null,
      })
      setCommentInput('')
      setReplyTarget(null)
      onPatchItem(item.id, { commentCount: res.commentCount })
      void queryClient.invalidateQueries({ queryKey: ['gallery-comments', item.id] })
      toast.success('评论已发布')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '评论发布失败')
    } finally {
      setPostingComment(false)
    }
  }

  const handleDeleteComment = async (comment: GalleryCommentDTO) => {
    if (!item || deletingCommentId) return
    setDeletingCommentId(comment.id)
    try {
      const res = await deleteGalleryCommentApi(comment.id)
      onPatchItem(item.id, { commentCount: res.commentCount })
      void queryClient.invalidateQueries({ queryKey: ['gallery-comments', item.id] })
      toast.success('评论已删除')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除评论失败')
    } finally {
      setDeletingCommentId(null)
    }
  }

  return (
    <Dialog
      open={item !== null || loadingDeepLink}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        overlayClassName="data-closed:pointer-events-none"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.focus()
        }}
        className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[1060px] overflow-y-auto rounded-[24px] border border-border bg-card p-0 text-foreground shadow-2xl focus:outline-none data-closed:pointer-events-none sm:max-w-[1060px] md:overflow-hidden"
      >
        <div
          className={cn(
            'pointer-events-none sticky top-0 z-30 flex h-0 justify-end',
            !(!item && loadingDeepLink) && 'md:hidden'
          )}
        >
          <DialogClose asChild>
            <button
              type="button"
              aria-label="关闭"
              className="pointer-events-auto mt-3.5 mr-3.5 flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-foreground shadow-xs backdrop-blur-md transition-[scale,background-color] duration-150 ease-[var(--ease-out)] active:scale-92 dark:border-white/15 dark:bg-black/60 dark:text-white"
            >
              <XIcon className="size-4" />
            </button>
          </DialogClose>
        </div>
        {!item && loadingDeepLink && (
          <div className="flex min-h-[360px] flex-col items-center justify-center gap-2.5 p-8 text-xs text-muted-foreground">
            <DialogTitle className="sr-only">加载画廊作品详情</DialogTitle>
            <LoaderCircleIcon className="size-5 animate-spin text-foreground" />
            <span>正在加载作品详情…</span>
          </div>
        )}
        {displayItem &&
          !(loadingDeepLink && !item) &&
          ((item) => {
            const detailRefs = item.referenceImages || []
            const hasDetailRefs = detailRefs.length > 0
            const selectedRef = hasDetailRefs
              ? detailRefs[Math.min(activeRefIndex, detailRefs.length - 1)]
              : null
            const isDetailRedraw = item.creationKind === 'i2i_redraw' || hasDetailRefs
            const externalLinkUrl = item.externalUrl || item.xTweetUrl

            return (
              <div className="relative grid md:h-[min(88dvh,780px)] md:grid-cols-[1.24fr_410px]">
                <div className="relative flex min-h-[240px] flex-col items-center justify-center overflow-hidden bg-[#F2EEE6] px-4 pt-14 pb-4 text-foreground md:min-h-[420px] md:p-8 dark:bg-[#131210] dark:text-[#F5F1E8]">
                  <span
                    aria-hidden="true"
                    className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
                  />

                  {positionLabel && (
                    <span className="pointer-events-none absolute top-3.5 left-3.5 z-20 rounded-full border border-border bg-background/90 px-2.5 py-0.5 font-mono text-xs font-medium text-foreground/80 shadow-xs backdrop-blur-md md:top-4 md:left-4 dark:border-white/15 dark:bg-black/55 dark:text-white/80">
                      {positionLabel}
                    </span>
                  )}

                  {prevItem && (
                    <button
                      type="button"
                      aria-label="上一件作品"
                      title="上一件作品 (←)"
                      onClick={() => stepNavigate(-1)}
                      className={cn(
                        'absolute left-3 z-20 flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#C79326]/60 hover:bg-background active:scale-92 focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none dark:border-white/15 dark:bg-black/55 dark:text-white dark:hover:border-[#E5A918]/60 dark:hover:bg-black/85',
                        hasDetailRefs && detailViewMode === 'curtain'
                          ? 'bottom-3'
                          : 'top-1/2 -translate-y-1/2'
                      )}
                    >
                      <ChevronLeftIcon className="size-4.5" />
                    </button>
                  )}

                  {nextItem && (
                    <button
                      type="button"
                      aria-label="下一件作品"
                      title="下一件作品 (→)"
                      onClick={() => stepNavigate(1)}
                      className={cn(
                        'absolute right-3 z-20 flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#C79326]/60 hover:bg-background active:scale-92 focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none dark:border-white/15 dark:bg-black/55 dark:text-white dark:hover:border-[#E5A918]/60 dark:hover:bg-black/85',
                        hasDetailRefs && detailViewMode === 'curtain'
                          ? 'bottom-3'
                          : 'top-1/2 -translate-y-1/2'
                      )}
                    >
                      <ChevronRightIcon className="size-4.5" />
                    </button>
                  )}

                  {hasDetailRefs && (
                    <div className="relative z-20 mb-3 flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-border/80 bg-background/85 p-1 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-black/55">
                      {(
                        [
                          ['curtain', '拉帘对比'],
                          ['side_by_side', '并排对比'],
                          ['result', '仅看成品'],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            playMechanicalSwitch(1.02)
                            setDetailViewMode(mode)
                          }}
                          className={cn(
                            'h-7 cursor-pointer rounded-full px-3 text-xs font-semibold transition-colors',
                            detailViewMode === mode
                              ? 'bg-foreground text-background dark:bg-[#E5A918]/18 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                              : 'text-muted-foreground hover:bg-muted hover:text-foreground dark:text-white/75 dark:hover:bg-white/10 dark:hover:text-white'
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}

                  <VermilionHankoStamp
                    stampTick={stampTick}
                    label={stampLabel}
                    sublabel="画廊"
                    playSound={stampLabel === '已复制' || stampLabel === '链接已复制'}
                    className="right-6 bottom-16"
                  />

                  {hasDetailRefs && selectedRef && detailViewMode === 'curtain' ? (
                    <div className="relative z-10 w-full max-w-[560px]">
                      <OpticalSplitCurtain
                        leftSrc={selectedRef.url}
                        rightSrc={item.imageUrl}
                        leftLabel={selectedRef.label || '参考原图'}
                        rightLabel="转绘成品"
                        heading="原图 ⇄ 成品"
                        title={cleanGalleryTitle(item.title, '原图与成品对比')}
                        hintText="左右拖动滑块或按方向键对比参考原图与成品"
                        valueTextPrefix="参考原图占比"
                        countLabel="参考对比"
                        hideHeader
                        className="border-0 bg-transparent p-0 shadow-none dark:shadow-none"
                        viewportClassName="h-[300px] sm:h-[440px] bg-card dark:bg-[#141311]"
                      />
                    </div>
                  ) : hasDetailRefs && selectedRef && detailViewMode === 'side_by_side' ? (
                    <div className="relative z-10 grid w-full max-w-[600px] grid-cols-2 gap-3">
                      <div className="space-y-1.5 text-center">
                        {brokenImageUrls[selectedRef.url] ? (
                          <div className="flex h-[240px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-border/80 bg-muted/60 text-xs text-muted-foreground">
                            <ImageOffIcon className="size-5 opacity-60" />
                            <span>参考原图加载失败</span>
                          </div>
                        ) : (
                          <img
                            src={selectedRef.url}
                            alt={selectedRef.label || '参考原图'}
                            onClick={() => onZoom(selectedRef.url)}
                            onError={() =>
                              setBrokenImageUrls((prev) =>
                                prev[selectedRef.url] ? prev : { ...prev, [selectedRef.url]: true }
                              )
                            }
                            className="max-h-[60dvh] w-full cursor-zoom-in rounded-xl border border-border/80 bg-background/80 object-contain shadow-sm dark:border-white/15 dark:bg-black/40"
                          />
                        )}
                        <div className="text-xs text-muted-foreground dark:text-white/75">
                          {selectedRef.label || '参考原图'}
                        </div>
                      </div>
                      <div className="space-y-1.5 text-center">
                        {brokenImageUrls[item.imageUrl] ? (
                          <div className="flex h-[240px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-[#C79326]/50 bg-muted/60 text-xs text-muted-foreground">
                            <ImageOffIcon className="size-5 opacity-60" />
                            <span>成品图加载失败</span>
                          </div>
                        ) : (
                          <img
                            src={item.imageUrl}
                            alt={cleanGalleryTitle(item.title)}
                            onClick={() => onZoom(item.imageUrl)}
                            onError={() =>
                              setBrokenImageUrls((prev) =>
                                prev[item.imageUrl] ? prev : { ...prev, [item.imageUrl]: true }
                              )
                            }
                            className="max-h-[60dvh] w-full cursor-zoom-in rounded-xl border border-[#C79326]/50 bg-background/80 object-contain shadow-sm dark:border-[#E5A918]/40 dark:bg-black/40"
                          />
                        )}
                        <div className="text-xs font-medium text-[#855B00] dark:text-[#F5C443]">转绘成品</div>
                      </div>
                    </div>
                  ) : !item.imageUrl ? (
                    <div className="relative z-10 flex w-full max-w-lg flex-col gap-3 rounded-2xl border border-[#C79326]/35 bg-[#FAF7F0] p-6 text-left text-[#1F1C18] shadow-[0_18px_46px_-18px_rgba(18,16,12,0.2)] md:max-h-[70dvh] md:overflow-y-auto dark:border-[#E5A918]/30 dark:bg-[#23201C] dark:text-[#F4EFE4] dark:shadow-[0_20px_50px_rgba(0,0,0,0.5)]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex w-fit items-center rounded-full border border-[#E5A918]/40 bg-[#E5A918]/15 px-2.5 py-0.5 text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
                          画面描述 · 可直接做同款
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyPrompt(item)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                          >
                            {copiedId === item.id ? (
                              <>
                                <CheckIcon className="size-3.5 text-emerald-500" />
                                <span className="text-emerald-500">已复制</span>
                              </>
                            ) : (
                              <>
                                <CopyIcon className="size-3.5" />
                                <span>复制</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {item.promptText || item.promptZh || ''}
                      </p>
                    </div>
                  ) : brokenImageUrls[item.imageUrl] ? (
                    <div className="relative z-10 flex min-h-[260px] w-full max-w-sm flex-col items-center justify-center gap-2.5 rounded-2xl border border-border bg-card/80 p-6 text-center text-muted-foreground">
                      <ImageOffIcon className="size-6 opacity-60" />
                      <span className="text-xs">图片加载失败</span>
                      <button
                        type="button"
                        onClick={() => {
                          setBrokenImageUrls((prev) => ({ ...prev, [item.imageUrl]: false }))
                          setRetryImageTicks((prev) => ({
                            ...prev,
                            [item.imageUrl]: (prev[item.imageUrl] || 0) + 1,
                          }))
                        }}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                      >
                        <RotateCwIcon className="size-3.5" />
                        <span>重试</span>
                      </button>
                    </div>
                  ) : (
                    (() => {
                      const hasThumbUpgrade = Boolean(
                        item.thumbUrl && item.thumbUrl !== item.imageUrl
                      )
                      const fullLoaded = Boolean(loadedFullUrls[item.imageUrl])
                      const showThumbUnderlay = hasThumbUpgrade && !fullLoaded
                      return (
                        <div className="relative z-10 inline-flex items-center justify-center">
                          {showThumbUnderlay && (
                            <img
                              src={item.thumbUrl}
                              alt=""
                              aria-hidden="true"
                              className="max-h-[42dvh] w-auto max-w-full rounded-xl border border-border/80 object-contain shadow-[0_18px_46px_-18px_rgba(18,16,12,0.22)] md:max-h-[72dvh] dark:border-white/10 dark:shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
                            />
                          )}
                          <img
                            key={`${item.imageUrl}-${retryImageTicks[item.imageUrl] || 0}`}
                            src={item.imageUrl}
                            alt={cleanGalleryTitle(item.title)}
                            decoding="async"
                            onClick={() => onZoom(item.imageUrl)}
                            onLoad={() =>
                              setLoadedFullUrls((prev) =>
                                prev[item.imageUrl] ? prev : { ...prev, [item.imageUrl]: true }
                              )
                            }
                            onError={() =>
                              setBrokenImageUrls((prev) =>
                                prev[item.imageUrl] ? prev : { ...prev, [item.imageUrl]: true }
                              )
                            }
                            className={cn(
                              'max-h-[42dvh] w-auto max-w-full cursor-zoom-in rounded-xl border border-border/80 object-contain shadow-[0_18px_46px_-18px_rgba(18,16,12,0.22)] transition-opacity duration-200 md:max-h-[72dvh] dark:border-white/10 dark:shadow-[0_20px_50px_rgba(0,0,0,0.65)]',
                              showThumbUnderlay ? 'absolute inset-0 size-full' : 'relative',
                              showThumbUnderlay ? 'opacity-0' : 'opacity-100'
                            )}
                          />
                        </div>
                      )
                    })()
                  )}

                  {item.imageUrl && !brokenImageUrls[item.imageUrl] && (
                    <button
                      type="button"
                      onClick={() => onZoom(item.imageUrl)}
                      aria-label="放大查看"
                      className={cn(
                        'absolute z-20 flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-sm backdrop-blur-md transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#C79326]/60 hover:bg-background active:scale-92 dark:border-white/15 dark:bg-black/65 dark:text-white dark:hover:border-[#E5A918]/60 dark:hover:bg-black/85',
                        hasDetailRefs && detailViewMode === 'curtain'
                          ? 'right-14 bottom-3'
                          : 'right-4 bottom-4'
                      )}
                    >
                      <ZoomInIcon className="size-4" />
                    </button>
                  )}
                </div>

                <div className="flex flex-col border-t border-border bg-card md:min-h-0 md:border-t-0 md:border-l">
                  <DialogHeader className="flex shrink-0 flex-row items-start justify-between gap-3 border-b border-border py-4 pr-14 pl-6 text-left md:pr-6">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full border border-border/80 bg-secondary/50 px-2 py-0.5 text-xs font-medium text-muted-foreground">
                          {isDetailRedraw
                            ? '参考转绘'
                            : item.creationKind === 'recipe'
                              ? '参考组合'
                              : item.creationKind === 'visual_ref' ||
                                  !(item.promptText || item.promptZh)
                                ? '纯图参考'
                                : '文生图'}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {formatRelativeTime(item.publishedAt || item.createdAt)}
                        </span>
                      </div>
                      <DialogTitle className="line-clamp-2 text-base font-bold leading-snug">
                        {cleanGalleryTitle(item.title)}
                      </DialogTitle>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {(() => {
                          const cleanHandle = (item.xAuthorHandle || '').replace(/^@+/, '').trim()
                          const rawName = (item.authorName || '').trim()
                          const normalizedName = rawName.replace(/^@+/, '').trim()
                          const isDuplicate =
                            Boolean(cleanHandle) &&
                            normalizedName.toLowerCase() === cleanHandle.toLowerCase()
                          const primaryName =
                            rawName && !isDuplicate
                              ? rawName
                              : cleanHandle
                                ? `@${cleanHandle}`
                                : '匿名创作者'
                          const secondaryHandle =
                            cleanHandle && !isDuplicate ? `@${cleanHandle}` : null
                          const initial = (normalizedName || cleanHandle || '?')
                            .slice(0, 1)
                            .toUpperCase()
                          const hasExternalLogo =
                            item.sourcePlatform === 'x' || item.sourcePlatform === 'linux_do'
                          const sourceLinkTitle =
                            item.sourcePlatform === 'linux_do'
                              ? '在 Linux.do 查看原帖'
                              : '在 X 查看原帖'
                          const authorSearchQuery = cleanHandle || rawName
                          const canFilterAuthor = Boolean(onFilterByAuthor && authorSearchQuery)
                          const authorChipBody = (
                            <>
                              {item.xAuthorAvatar && !brokenAvatarUrls[item.xAuthorAvatar] ? (
                                <img
                                  src={item.xAuthorAvatar}
                                  alt={primaryName}
                                  referrerPolicy="no-referrer"
                                  onError={() => {
                                    const failedUrl = item.xAuthorAvatar
                                    if (failedUrl) {
                                      setBrokenAvatarUrls((prev) =>
                                        prev[failedUrl] ? prev : { ...prev, [failedUrl]: true }
                                      )
                                    }
                                  }}
                                  className="size-5 shrink-0 rounded-full object-cover ring-1 ring-border/70"
                                />
                              ) : (
                                <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/10 font-mono text-xs font-bold text-foreground/80">
                                  {initial}
                                </span>
                              )}
                              <span className="truncate font-semibold text-foreground">
                                {primaryName}
                              </span>
                              {secondaryHandle && (
                                <span className="truncate font-mono text-muted-foreground">
                                  {secondaryHandle}
                                </span>
                              )}
                            </>
                          )
                          return (
                            <div className="inline-flex max-w-full items-center overflow-hidden rounded-full border border-border/80 bg-secondary/55">
                              {canFilterAuthor ? (
                                <button
                                  type="button"
                                  title={`查看 ${primaryName} 的全部作品`}
                                  onClick={() => onFilterByAuthor!(authorSearchQuery)}
                                  className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 py-0.5 pr-2.5 pl-1 transition-colors hover:bg-secondary"
                                >
                                  {authorChipBody}
                                </button>
                              ) : (
                                <span className="inline-flex min-w-0 items-center gap-1.5 py-0.5 pr-2.5 pl-1">
                                  {authorChipBody}
                                </span>
                              )}
                              {hasExternalLogo &&
                                (externalLinkUrl ? (
                                  <a
                                    href={externalLinkUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={sourceLinkTitle}
                                    aria-label={sourceLinkTitle}
                                    className="inline-flex h-6 shrink-0 items-center gap-0.5 border-l border-border/80 bg-card/60 px-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                                  >
                                    <SourcePlatformLogo platform={item.sourcePlatform} />
                                    <ArrowUpRightIcon className="size-3 opacity-75" />
                                  </a>
                                ) : (
                                  <span className="inline-flex h-6 shrink-0 items-center border-l border-border/80 bg-card/60 px-2">
                                    <SourcePlatformLogo platform={item.sourcePlatform} />
                                  </span>
                                ))}
                            </div>
                          )
                        })()}
                        {externalLinkUrl &&
                          item.sourcePlatform !== 'x' &&
                          item.sourcePlatform !== 'linux_do' && (
                            <a
                              href={externalLinkUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 hover:underline"
                              style={{ color: 'var(--skin-accent)' }}
                            >
                              <span>查看原帖</span>
                              <ArrowUpRightIcon className="size-3" />
                            </a>
                          )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {item.status === 'published' && (
                        <button
                          type="button"
                          aria-label="复制作品链接"
                          title="复制作品直达链接"
                          onClick={() => void handleCopyShareLink(item)}
                          className="flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-secondary hover:text-foreground active:scale-92"
                        >
                          {copiedShareId === item.id ? (
                            <CheckIcon className="size-4 text-emerald-500" />
                          ) : (
                            <Link2Icon className="size-4" />
                          )}
                        </button>
                      )}
                      <DialogClose asChild>
                        <button
                          type="button"
                          aria-label="关闭"
                          className="hidden size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-secondary hover:text-foreground active:scale-92 md:flex"
                        >
                          <XIcon className="size-4" />
                        </button>
                      </DialogClose>
                    </div>
                  </DialogHeader>

                  <div className="space-y-5 px-6 py-5 md:min-h-0 md:flex-1 md:overflow-y-auto">
                    {hasDetailRefs && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-muted-foreground">
                            参考原图 ({detailRefs.length})
                          </span>
                          {selectedRef && (
                            <button
                              type="button"
                              onClick={() => onZoom(selectedRef.url)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <ZoomInIcon className="size-3" />
                              <span>放大原图</span>
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {detailRefs.map((ref, idx) => {
                            const isSelected = idx === activeRefIndex
                            return (
                              <button
                                key={`${ref.r2Key}-${idx}`}
                                type="button"
                                onClick={() => {
                                  setActiveRefIndex(idx)
                                  if (detailViewMode === 'result') setDetailViewMode('curtain')
                                }}
                                onDoubleClick={() => onZoom(ref.url)}
                                className={cn(
                                  'group/ref relative h-18 w-16 cursor-pointer overflow-hidden rounded-xl border-2 bg-muted transition-[scale,border-color,box-shadow] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                                  isSelected
                                    ? 'border-[#19857B] ring-2 ring-[#19857B]/25'
                                    : 'border-border hover:border-foreground/40'
                                )}
                              >
                                {(() => {
                                  const refThumb = ref.thumbUrl || ref.url
                                  if (brokenImageUrls[refThumb]) {
                                    return (
                                      <span className="flex size-full items-center justify-center text-muted-foreground">
                                        <ImageOffIcon className="size-4 opacity-60" />
                                      </span>
                                    )
                                  }
                                  return (
                                    <img
                                      src={refThumb}
                                      alt={ref.label || `参考图 ${idx + 1}`}
                                      onError={() =>
                                        setBrokenImageUrls((prev) =>
                                          prev[refThumb] ? prev : { ...prev, [refThumb]: true }
                                        )
                                      }
                                      className="size-full object-cover"
                                    />
                                  )
                                })()}
                                <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-1 py-0.5 text-center text-[12px] leading-tight text-white">
                                  {ref.label || `参考 ${idx + 1}`}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {Boolean(item.imageUrl) &&
                      item.sourceType !== 'user_recipe' &&
                      (item.promptText || item.promptZh ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-muted-foreground">
                                {isDetailRedraw ? '转绘画面描述' : '画面描述'}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyPrompt(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-muted-foreground transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-secondary hover:text-foreground active:scale-[0.96]"
                            >
                              {copiedId === item.id ? (
                                <>
                                  <CheckIcon className="size-3.5 text-emerald-500" />
                                  <span className="text-emerald-500">已复制</span>
                                </>
                              ) : (
                                <>
                                  <CopyIcon className="size-3.5" />
                                  <span>复制</span>
                                </>
                              )}
                            </button>
                          </div>

                          <div className="rounded-2xl bg-secondary/70 p-3.5 text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground/90 md:max-h-56 md:overflow-y-auto">
                            {item.promptText || item.promptZh || ''}
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-2xl bg-secondary/50 p-3.5 text-xs text-muted-foreground">
                          暂无原始画面描述，可将此图作为参考图继续创作。
                        </div>
                      ))}

                    {hasPublicRecipeSlots(item) && item.recipePublic && (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                          <LayersIcon className="size-3.5" />
                          <span>参考组合</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {(
                            [
                              ['姿势', item.recipePublic.pose],
                              ['服装', item.recipePublic.costume],
                              ['人像', item.recipePublic.portrait],
                            ] as const
                          ).map(([label, ref]) =>
                            ref ? (
                              <div
                                key={label}
                                className="overflow-hidden rounded-xl bg-secondary/50 ring-1 ring-border"
                              >
                                {ref.thumb && (() => {
                                  const refSrc = referenceImageUrl(ref.thumb)
                                  return brokenImageUrls[refSrc] ? (
                                    <div className="flex aspect-square w-full items-center justify-center bg-muted/60 text-muted-foreground">
                                      <ImageOffIcon className="size-4 opacity-60" />
                                    </div>
                                  ) : (
                                    <img
                                      src={refSrc}
                                      alt={ref.name}
                                      loading="lazy"
                                      decoding="async"
                                      onError={() =>
                                        setBrokenImageUrls((prev) =>
                                          prev[refSrc] ? prev : { ...prev, [refSrc]: true }
                                        )
                                      }
                                      className="aspect-square w-full object-cover"
                                    />
                                  )
                                })()}
                                <div className="space-y-0.5 p-1.5">
                                  <div className="text-xs text-muted-foreground">{label}</div>
                                  <div className="truncate text-xs font-medium text-foreground">
                                    {ref.name}
                                  </div>
                                </div>
                              </div>
                            ) : null
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {onFilterByCategory ? (
                        <button
                          type="button"
                          title={`查看「${item.category || '时尚写真'}」分类`}
                          onClick={() => onFilterByCategory(item.category || '时尚写真')}
                          className="cursor-pointer rounded-full border border-border/80 bg-secondary/55 px-2.5 py-0.5 text-foreground transition-colors hover:border-[#E5A918]/60 hover:bg-secondary"
                        >
                          {item.category || '时尚写真'}
                        </button>
                      ) : (
                        <span>{item.category || '时尚写真'}</span>
                      )}
                      {onFilterByAspect &&
                      ['3:4', '9:16', '1:1', '4:3', '16:9'].includes(item.aspectRatio) ? (
                        <button
                          type="button"
                          title={`筛选 ${item.aspectRatio} 画幅`}
                          onClick={() => onFilterByAspect(item.aspectRatio)}
                          className="cursor-pointer rounded-full border border-border/80 bg-secondary/55 px-2.5 py-0.5 font-mono text-foreground transition-colors hover:border-foreground/40 hover:bg-secondary"
                        >
                          {item.aspectRatio}
                        </button>
                      ) : (
                        <span className="font-mono">{formatAspectRatioLabel(item.aspectRatio)}</span>
                      )}
                      <GalleryModelBadge profileName={item.profileName} />
                    </div>

                    <div className="flex items-center gap-2">
                      {item.status === 'published' && (
                        <>
                          <button
                            type="button"
                            aria-label={item.likedByMe ? `取消点赞（当前 ${item.likeCount}）` : `点赞（当前 ${item.likeCount}）`}
                            aria-pressed={Boolean(item.likedByMe)}
                            onClick={() => {
                              if (user && canToggleLike && !item.likedByMe) {
                                setStampLabel('已点赞')
                                setStampTick((t) => t + 1)
                              }
                              void onToggleLike(item)
                            }}
                            className={cn(
                              'relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.95]',
                              item.likedByMe
                                ? 'border-[#D9381E]/40 bg-[#D9381E]/12 text-[#D9381E] dark:text-[#FF7A63]'
                                : 'border-border bg-secondary/40 text-foreground hover:bg-secondary'
                            )}
                          >
                            <SpringBurstRing active={Boolean(item.likedByMe)} colorClass="border-[#D9381E]" />
                            <HeartIcon
                              className={cn('relative z-10 size-4', item.likedByMe && 'fill-current')}
                            />
                            <span className="relative z-10 tabular-nums">{item.likeCount}</span>
                          </button>

                          <button
                            type="button"
                            aria-label={item.bookmarkedByMe ? `取消收藏（当前 ${item.bookmarkCount}）` : `收藏（当前 ${item.bookmarkCount}）`}
                            aria-pressed={Boolean(item.bookmarkedByMe)}
                            onClick={() => {
                              if (user && canToggleBookmark && !item.bookmarkedByMe) {
                                setStampLabel('已收藏')
                                setStampTick((t) => t + 1)
                              }
                              void onToggleBookmark(item)
                            }}
                            className={cn(
                              'relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.95]',
                              item.bookmarkedByMe
                                ? 'border-[#E5A918]/50 bg-[#E5A918]/14 text-[#855B00] dark:border-[#E5A918]/50 dark:bg-[#E5A918]/16 dark:text-[#F5C443]'
                                : 'border-border bg-secondary/40 text-foreground hover:bg-secondary'
                            )}
                          >
                            <SpringBurstRing active={Boolean(item.bookmarkedByMe)} colorClass="border-[#E5A918]" />
                            <BookmarkIcon
                              className={cn('relative z-10 size-4', item.bookmarkedByMe && 'fill-current')}
                            />
                            <span className="relative z-10 tabular-nums">{item.bookmarkCount}</span>
                          </button>
                        </>
                      )}

                      {canPrimaryRemixGalleryItem(item) ? (
                        <Button
                          type="button"
                          onClick={() => onRemix(item, { includeReferenceImages: false })}
                          className="skin-accent-btn h-10 flex-1 rounded-full border-0 text-xs font-bold"
                        >
                          <SparklesIcon className="size-4" />
                          <span>做同款</span>
                          {item.remixCount > 0 && (
                            <span className="font-mono opacity-85">({item.remixCount})</span>
                          )}
                        </Button>
                      ) : (
                        item.imageUrl && (
                          <Button
                            type="button"
                            title="以当前成品图作为参考图继续转绘或换装换人"
                            onClick={() => onRemix(item, { useArtworkAsReference: true })}
                            className="skin-accent-btn h-10 flex-1 rounded-full border-0 text-xs font-bold"
                          >
                            <ImagesIcon className="size-4" />
                            <span>以此图转绘</span>
                          </Button>
                        )
                      )}
                    </div>

                    {(() => {
                      const hasPrimaryRemix = canPrimaryRemixGalleryItem(item)
                      const showReplayWithRef = Boolean(
                        isDetailRedraw && hasDetailRefs && (item.promptText || item.promptZh)
                      )
                      const showRedrawFromResult = Boolean(
                        hasPrimaryRemix && !hasPublicRecipeSlots(item) && item.imageUrl
                      )
                      const showSaveToCast = Boolean(item.imageUrl)
                      const showDownload = Boolean(item.imageUrl)
                      const actionCount =
                        (showReplayWithRef ? 1 : 0) +
                        (showRedrawFromResult ? 1 : 0) +
                        (showSaveToCast ? 1 : 0) +
                        (showDownload ? 1 : 0)
                      if (actionCount === 0) return null
                      return (
                        <div
                          className={cn(
                            'grid gap-2',
                            actionCount >= 2 ? 'grid-cols-2' : 'grid-cols-1'
                          )}
                        >
                          {showReplayWithRef && (
                            <Button
                              type="button"
                              variant="outline"
                              title="连同原参考图与画面描述一起带入创作台复现"
                              onClick={() => onRemix(item, { includeReferenceImages: true })}
                              className="h-9 w-full rounded-full border-border bg-secondary/45 text-xs font-semibold text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                            >
                              <ImagesIcon className="size-3.5 text-[#19857B]" />
                              <span>原图复现</span>
                            </Button>
                          )}
                          {showRedrawFromResult && (
                            <Button
                              type="button"
                              variant="outline"
                              title="以当前成品图作为参考图继续转绘或换装换人"
                              onClick={() => onRemix(item, { useArtworkAsReference: true })}
                              className="h-9 w-full rounded-full border-border bg-secondary/45 text-xs font-semibold text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                            >
                              <ImagesIcon className="size-3.5 text-primary" />
                              <span>以此图转绘</span>
                            </Button>
                          )}
                          {showSaveToCast && (
                            <Button
                              type="button"
                              variant="outline"
                              title="以此图为原型创建我的专属演员卡"
                              onClick={() => {
                                if (!user) {
                                  toast.info('请先登录后再存为演员卡')
                                  onOpenAuth()
                                  return
                                }
                                if (onSaveToCast) {
                                  onSaveToCast(item)
                                  return
                                }
                                onClose()
                                void navigate({
                                  to: '/cast',
                                  search: {
                                    forge: 'image',
                                    proto: item.imageUrl,
                                    protoTitle: cleanGalleryTitle(item.title),
                                  },
                                })
                              }}
                              className="h-9 w-full rounded-full border-border bg-secondary/45 text-xs font-semibold text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                            >
                              <UserPlusIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                              <span>存为演员卡</span>
                            </Button>
                          )}
                          {showDownload && (
                            <Button
                              type="button"
                              variant="outline"
                              title="下载成品"
                              onClick={() => {
                                const a = document.createElement('a')
                                a.href = referenceImageUrl(item.imageUrl)
                                a.download = downloadFileName(
                                  cleanGalleryTitle(item.title) || '画廊作品',
                                  item.imageUrl
                                )
                                a.rel = 'noopener'
                                document.body.appendChild(a)
                                a.click()
                                a.remove()
                              }}
                              className="h-9 w-full rounded-full border-border bg-secondary/45 text-xs font-semibold text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                            >
                              <DownloadIcon className="size-3.5 text-muted-foreground" />
                              <span>下载成品</span>
                            </Button>
                          )}
                        </div>
                      )
                    })()}

                    {item.status === 'published' && (
                      <div className="space-y-3 border-t border-border pt-4">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                          <MessageCircleIcon className="size-3.5 text-muted-foreground" />
                          <span>评论 ({item.commentCount})</span>
                        </div>

                        {commentsQuery.isError ? (
                          <div className="flex flex-col items-center gap-2 py-4 text-center text-xs text-muted-foreground">
                            <span>评论加载失败</span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 rounded-full px-3 text-xs"
                              onClick={() => void commentsQuery.refetch()}
                            >
                              重试
                            </Button>
                          </div>
                        ) : commentsQuery.isLoading ? (
                          <div className="py-4 text-center text-xs text-muted-foreground">
                            加载评论中…
                          </div>
                        ) : comments.length === 0 ? (
                          <div className="py-4 text-center text-xs text-muted-foreground">
                            还没有评论，来写下第一条灵感交流吧
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {comments.map((cmt) => (
                              <div key={cmt.id} className="group flex items-start gap-2.5">
                                {cmt.authorAvatar && !brokenAvatarUrls[cmt.authorAvatar] ? (
                                  <img
                                    src={cmt.authorAvatar}
                                    alt={cmt.authorName}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    onError={() => {
                                      const failedUrl = cmt.authorAvatar
                                      if (failedUrl) {
                                        setBrokenAvatarUrls((prev) =>
                                          prev[failedUrl] ? prev : { ...prev, [failedUrl]: true }
                                        )
                                      }
                                    }}
                                    className="mt-0.5 size-7 shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
                                    <UserRoundIcon className="size-3.5" />
                                  </span>
                                )}
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
                                      <span className="font-semibold text-foreground">
                                        {cmt.authorName}
                                      </span>
                                      {cmt.replyToAuthorName && (
                                        <span className="text-muted-foreground">
                                          回复 <span className="text-foreground">@{cmt.replyToAuthorName}</span>
                                        </span>
                                      )}
                                      <span className="text-muted-foreground">
                                        {formatRelativeTime(cmt.createdAt)}
                                      </span>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (!user) {
                                            toast.info('请先登录后再回复评论')
                                            onOpenAuth()
                                            return
                                          }
                                          setReplyTarget(cmt)
                                          window.setTimeout(() => commentInputRef.current?.focus(), 0)
                                        }}
                                        className="inline-flex cursor-pointer items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground"
                                      >
                                        <ReplyIcon className="size-3" />
                                        <span>回复</span>
                                      </button>
                                      {cmt.canDelete && (
                                        <button
                                          type="button"
                                          disabled={deletingCommentId === cmt.id}
                                          onClick={() => void handleDeleteComment(cmt)}
                                          className="inline-flex cursor-pointer items-center rounded-full p-1 text-muted-foreground hover:text-destructive"
                                          aria-label="删除评论"
                                        >
                                          <Trash2Icon className="size-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground/90">
                                    {cmt.content}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {item.status === 'published' && (
                    <div className="shrink-0 space-y-2 border-t border-border bg-card px-5 py-3.5">
                      {replyTarget && (
                        <div className="flex items-center justify-between rounded-full bg-secondary px-3 py-1 text-xs text-muted-foreground">
                          <span className="truncate">回复 @{replyTarget.authorName}</span>
                          <button
                            type="button"
                            aria-label="取消回复"
                            onClick={() => setReplyTarget(null)}
                            className="cursor-pointer rounded-full p-1 hover:text-foreground"
                          >
                            <XIcon className="size-3" />
                          </button>
                        </div>
                      )}
                      <div className="flex items-end gap-2">
                        <Textarea
                          ref={commentInputRef}
                          rows={1}
                          maxLength={300}
                          aria-label="输入评论内容"
                          value={commentInput}
                          onChange={(e) => setCommentInput(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                              e.preventDefault()
                              void handlePostComment()
                            }
                          }}
                          placeholder={
                            user
                              ? replyTarget
                                ? `回复 @${replyTarget.authorName}…`
                                : '说说你的看法或出图心得…'
                              : '登录后参与评论交流…'
                          }
                          className="min-h-[38px] max-h-24 flex-1 resize-none rounded-2xl bg-secondary/70 px-3.5 py-2 text-base sm:text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          aria-label="发送评论"
                          disabled={postingComment || (Boolean(user) && !commentInput.trim())}
                          onClick={() => void handlePostComment()}
                          className="h-9 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                        >
                          {postingComment ? (
                            <LoaderCircleIcon className="size-3.5 animate-spin" />
                          ) : (
                            <SendIcon className="size-3.5" />
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )
          })(displayItem)}
      </DialogContent>
    </Dialog>
  )
}
