import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  BookmarkIcon,
  LoaderCircleIcon,
  LogInIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  WandSparklesIcon,
} from 'lucide-react'
import { motion } from 'motion/react'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/ui/button'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP, prefersReducedMotionNow } from '@/lib/motionTokens'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GalleryDesktopCols } from '@/lib/galleryDensity'
import type { GalleryItemDTO, GenerationHistoryItem, PublicUser } from '@/types/gallery'
import { GalleryMasonryCard } from './GalleryMasonryCard'
import {
  cleanGalleryTitle,
  distributeMasonryCols,
  formatRelativeTime,
  STATUS_BADGE_META,
  type GalleryRemixOptions,
  type MineSubTab,
} from './galleryUtils'

export interface GalleryMineSectionProps {
  user: PublicUser | null
  mineSubTab: MineSubTab
  succeededWorks: GenerationHistoryItem[]
  submissionByJobId: Map<string, GalleryItemDTO>
  myBookmarks: GalleryItemDTO[]
  myBookmarksTotal?: number
  distributedBookmarkCols: Array<Array<{ item: GalleryItemDTO; idx: number }>>
  masonryColCount: number
  density: GalleryDesktopCols
  bookmarksLoading: boolean
  bookmarksError: unknown
  bookmarksHasNextPage: boolean
  bookmarksFetchingNextPage: boolean
  mySubmissions: GalleryItemDTO[]
  mySubmissionsTotal: number
  submissionsLoading: boolean
  submissionsError: unknown
  submissionsHasNextPage: boolean
  submissionsFetchingNextPage: boolean
  busyMineId: string | null
  onChangeSubTab: (sub: MineSubTab) => void
  onSwitchToPublic: () => void
  onOpenAuth: () => void
  onZoom: (url: string) => void
  onPublishJob: (job: GenerationHistoryItem) => void
  onOpenDetail: (item: GalleryItemDTO) => void
  onToggleLike: (item: GalleryItemDTO) => void
  onToggleBookmark: (item: GalleryItemDTO) => void
  onRemix: (item: GalleryItemDTO, options?: GalleryRemixOptions) => void
  onRetryBookmarks: () => void
  onLoadMoreBookmarks: () => void
  onRetrySubmissions: () => void
  onLoadMoreSubmissions: () => void
  onRequestAction: (action: { type: 'withdraw' | 'delete'; item: GalleryItemDTO }) => void
}

const SUB_TABS: readonly MineSubTab[] = ['works', 'bookmarks', 'submissions']

function formatWorkTitle(job: GenerationHistoryItem): string {
  const userPrompt = (job.snapshot?.userPrompt || '').trim()
  if (job.snapshot?.generationMode === 'prompt' && userPrompt) {
    return userPrompt
  }
  const summary = (job.recipeSummary || '').trim()
  if (!summary) return '云端作品'
  // 去掉冗长的多段「+」内部配方串，仅保留首段主题
  const firstSegment = summary.split(/\s*\+\s*/)[0]?.trim() || summary
  return firstSegment.replace(/^角色衍生\s*[·・]\s*/, '')
}

function getWorkAspectStyle(aspectRatio?: string | null): { aspectRatio: string } | undefined {
  if (!aspectRatio || aspectRatio === 'auto') return undefined
  const parts = aspectRatio.split(':').map(Number)
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return { aspectRatio: `${parts[0]} / ${parts[1]}` }
  }
  return undefined
}

export function GalleryMineSection({
  user,
  mineSubTab,
  succeededWorks,
  submissionByJobId,
  myBookmarks,
  myBookmarksTotal,
  distributedBookmarkCols,
  masonryColCount,
  density,
  bookmarksLoading,
  bookmarksError,
  bookmarksHasNextPage,
  bookmarksFetchingNextPage,
  mySubmissions,
  mySubmissionsTotal,
  submissionsLoading,
  submissionsError,
  submissionsHasNextPage,
  submissionsFetchingNextPage,
  busyMineId,
  onChangeSubTab,
  onSwitchToPublic,
  onOpenAuth,
  onZoom,
  onPublishJob,
  onOpenDetail,
  onToggleLike,
  onToggleBookmark,
  onRemix,
  onRetryBookmarks,
  onLoadMoreBookmarks,
  onRetrySubmissions,
  onLoadMoreSubmissions,
  onRequestAction,
}: GalleryMineSectionProps) {
  const [mineSubTabDir, setMineSubTabDir] = useState<1 | -1>(1)
  const distributedWorksCols = useMemo(
    () => distributeMasonryCols(succeededWorks, masonryColCount),
    [succeededWorks, masonryColCount]
  )

  return (
    <div className="mx-auto w-full max-w-[1476px] space-y-6 px-3 pt-6 pb-28 sm:px-5 lg:px-7">
      {!user ? (
        <EmptyState
          icon={LogInIcon}
          title="登录以进入我的空间"
          description="管理你的云端作品、查看收藏的灵感提示词，或将得意之作投稿到灵感画廊。"
          action={
            <Button
              type="button"
              onClick={onOpenAuth}
              className="skin-accent-btn rounded-full border-0 px-6 text-xs font-semibold"
            >
              登录 / 注册
            </Button>
          }
        />
      ) : (
        <>
          <div
            role="tablist"
            aria-label="我的空间子分区"
            className="ks-recess inline-flex flex-wrap items-center gap-1 rounded-full p-1"
          >
            {(
              [
                ['works', `云端作品 (${succeededWorks.length})`],
                [
                  'bookmarks',
                  `我的收藏${typeof myBookmarksTotal === 'number' ? ` (${myBookmarksTotal})` : ''}`,
                ],
                ['submissions', `我的投稿 (${mySubmissionsTotal})`],
              ] as const
            ).map(([key, label], idx) => {
              const active = mineSubTab === key
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (active) return
                    const prevIdx = SUB_TABS.indexOf(mineSubTab)
                    setMineSubTabDir(idx >= prevIdx ? 1 : -1)
                    playMechanicalSwitch(0.96 + idx * 0.05)
                    onChangeSubTab(key)
                  }}
                  className={cn(
                    'relative h-8 cursor-pointer rounded-full px-4 text-xs transition-colors',
                    active
                      ? 'font-semibold text-background dark:text-[#F5C443]'
                      : 'font-medium text-muted-foreground hover:text-foreground'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="gallery-mine-subtab-pill"
                      transition={
                        prefersReducedMotionNow() ? { duration: 0 } : MOTION_SPRING_CRISP
                      }
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-foreground shadow-sm dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
                    />
                  )}
                  <span className="relative z-10">{label}</span>
                </button>
              )
            })}
          </div>

          <motion.div
            key={mineSubTab}
            initial={prefersReducedMotionNow() ? false : { opacity: 0, x: mineSubTabDir * 18 }}
            animate={{ opacity: 1, x: 0 }}
            transition={
              prefersReducedMotionNow()
                ? { duration: 0.12 }
                : { duration: 0.22, ease: MOTION_EASE_OUT }
            }
          >
            {mineSubTab === 'works' &&
              (succeededWorks.length === 0 ? (
                <EmptyState
                  icon={SparklesIcon}
                  title="还没有已完成的云端作品"
                  description="前往创作台生成作品后，可随时在此一键分享至灵感画廊。"
                  action={
                    <Link
                      to="/studio"
                      className="skin-accent-btn inline-flex h-9 items-center gap-1.5 rounded-full px-5 text-xs font-semibold"
                    >
                      <WandSparklesIcon className="size-3.5" />
                      <span>前往创作台</span>
                    </Link>
                  }
                />
              ) : (
                <div
                  className={cn('grid items-start', density === 5 ? 'gap-4' : 'gap-5')}
                  style={{ gridTemplateColumns: `repeat(${masonryColCount}, minmax(0, 1fr))` }}
                >
                  {distributedWorksCols.map((col, colIdx) => (
                    <div key={colIdx} className="flex min-w-0 flex-col">
                      {col.map(({ item: job }) => {
                        const sub = submissionByJobId.get(job.id)
                        const statusMeta = sub ? STATUS_BADGE_META[sub.status] : null
                        const canShare = !sub || sub.status === 'rejected' || sub.status === 'hidden'
                        const workTitle = formatWorkTitle(job)
                        const aspectStyle = getWorkAspectStyle(job.aspectRatio)

                        return (
                          <article key={job.id} className="group mb-5 flex flex-col break-inside-avoid">
                            <div className="atelier-glass relative overflow-hidden rounded-[16px] p-1.5 transition-[transform,border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover:-translate-y-0.5 group-hover:border-[#E5A918]/40 group-hover:shadow-[0_14px_30px_-14px_rgba(20,18,14,0.22)] motion-reduce:transform-none dark:group-hover:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.62)]">
                              <div
                                className="relative overflow-hidden rounded-[11px] bg-muted"
                                style={aspectStyle}
                              >
                                <button
                                  type="button"
                                  aria-label={`放大查看作品：${workTitle}`}
                                  onClick={() => onZoom(job.imageUrl)}
                                  className="block size-full cursor-zoom-in"
                                >
                                  <img
                                    src={job.imageUrl}
                                    alt={workTitle}
                                    loading="lazy"
                                    decoding="async"
                                    className={cn(
                                      'block w-full transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.025]',
                                      aspectStyle ? 'h-full object-cover' : 'h-auto'
                                    )}
                                  />
                                </button>
                                {statusMeta && (
                                  <span
                                    className={cn(
                                      'pointer-events-none absolute top-2 left-2 rounded-full px-2.5 py-0.5 text-xs font-semibold backdrop-blur-md',
                                      statusMeta.cls
                                    )}
                                  >
                                    {statusMeta.label}
                                  </span>
                                )}
                                <div className="absolute inset-x-2.5 bottom-2.5 opacity-100 transition-opacity duration-200 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                                  {canShare ? (
                                    <button
                                      type="button"
                                      onClick={() => onPublishJob(job)}
                                      className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-black/10 bg-[#FAF8F3]/95 text-xs font-bold text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.22)] backdrop-blur-md hover:bg-white"
                                    >
                                      <Share2Icon
                                        className="size-3.5"
                                        style={{ color: 'var(--skin-accent)' }}
                                      />
                                      <span>{sub ? '重新投稿' : '分享到灵感画廊'}</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => sub && onOpenDetail(sub)}
                                      className="inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-full bg-black/75 text-xs font-semibold text-white backdrop-blur-md hover:bg-black/90"
                                    >
                                      查看详情
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-2 px-1">
                              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground/90">
                                {workTitle}
                              </span>
                              {job.createdAt > 0 && (
                                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                                  {formatRelativeTime(job.createdAt)}
                                </span>
                              )}
                            </div>
                          </article>
                        )
                      })}
                    </div>
                  ))}
                </div>
              ))}

            {mineSubTab === 'bookmarks' &&
              (bookmarksError ? (
                <EmptyState
                  icon={BookmarkIcon}
                  title="收藏加载失败"
                  description={
                    bookmarksError instanceof Error
                      ? bookmarksError.message
                      : '网络连接异常，请稍后重试'
                  }
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full text-xs"
                      onClick={onRetryBookmarks}
                    >
                      重试
                    </Button>
                  }
                />
              ) : bookmarksLoading ? (
                <div className="flex min-h-[260px] items-center justify-center">
                  <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" />
                </div>
              ) : myBookmarks.length === 0 ? (
                <EmptyState
                  icon={BookmarkIcon}
                  title="还没有收藏任何作品"
                  description="在灵感画廊看到喜欢的提示词或构图时，点一下收藏即可随时在此复用。"
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full text-xs"
                      onClick={onSwitchToPublic}
                    >
                      去画廊逛逛
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-5">
                  <div
                    className={cn('grid items-start', density === 5 ? 'gap-4' : 'gap-5')}
                    style={{ gridTemplateColumns: `repeat(${masonryColCount}, minmax(0, 1fr))` }}
                  >
                    {distributedBookmarkCols.map((col, colIdx) => (
                      <div key={colIdx} className="flex min-w-0 flex-col">
                        {col.map(({ item, idx }) => (
                          <GalleryMasonryCard
                            key={item.id}
                            item={item}
                            index={idx}
                            onOpenDetail={onOpenDetail}
                            onToggleLike={onToggleLike}
                            onToggleBookmark={onToggleBookmark}
                            onRemix={onRemix}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  {bookmarksHasNextPage && (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={bookmarksFetchingNextPage}
                        onClick={onLoadMoreBookmarks}
                        className="rounded-full px-5 text-xs"
                      >
                        {bookmarksFetchingNextPage && (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        )}
                        <span>
                          {bookmarksFetchingNextPage
                            ? '加载中…'
                            : `加载更多收藏 (${myBookmarks.length}/${myBookmarksTotal ?? myBookmarks.length})`}
                        </span>
                      </Button>
                    </div>
                  )}
                </div>
              ))}

            {mineSubTab === 'submissions' &&
              (submissionsError ? (
                <EmptyState
                  icon={Share2Icon}
                  title="投稿记录加载失败"
                  description={
                    submissionsError instanceof Error
                      ? submissionsError.message
                      : '网络连接异常，请稍后重试'
                  }
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full text-xs"
                      onClick={onRetrySubmissions}
                    >
                      重试
                    </Button>
                  }
                />
              ) : submissionsLoading ? (
                <div className="flex min-h-[260px] items-center justify-center">
                  <LoaderCircleIcon className="size-4 animate-spin text-muted-foreground" />
                </div>
              ) : mySubmissions.length === 0 ? (
                <EmptyState
                  icon={Share2Icon}
                  title="还没有投稿记录"
                  description="在「云端作品」挑选满意的成图即可提交至灵感画廊审核。"
                  action={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full text-xs"
                      onClick={() => onChangeSubTab('works')}
                    >
                      去挑选作品
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {mySubmissions.map((item) => {
                      const meta = STATUS_BADGE_META[item.status]
                      const StatusIcon = meta.icon
                      const isBusy = busyMineId === item.id
                      const cleanTitle = cleanGalleryTitle(item.title)
                      return (
                        <article
                          key={item.id}
                          className="flex gap-3.5 rounded-2xl border border-border bg-card p-3.5"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenDetail(item)}
                            aria-label={`查看投稿：${cleanTitle}`}
                            className="h-28 w-22 shrink-0 cursor-pointer overflow-hidden rounded-xl"
                          >
                            <img
                              src={item.thumbUrl || item.imageUrl}
                              alt={cleanTitle}
                              loading="lazy"
                              decoding="async"
                              className="size-full object-cover"
                            />
                          </button>
                          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
                                    meta.cls
                                  )}
                                >
                                  <StatusIcon className="size-3" />
                                  <span>{meta.label}</span>
                                </span>
                                <span className="text-xs text-muted-foreground">
                                  {formatRelativeTime(item.createdAt)}
                                </span>
                              </div>
                              <h3 className="line-clamp-1 text-sm font-semibold text-foreground">
                                {cleanTitle}
                              </h3>
                              {item.status === 'rejected' && item.reviewNote && (
                                <p className="text-xs text-destructive">驳回：{item.reviewNote}</p>
                              )}
                              <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
                                <span>赞 {item.likeCount}</span>
                                <span>藏 {item.bookmarkCount}</span>
                                <span>同款 {item.remixCount}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => onOpenDetail(item)}
                                className="h-7 rounded-full border-border bg-secondary/45 px-3 text-xs text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                              >
                                查看
                              </Button>
                              {(item.status === 'published' || item.status === 'pending') && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => onRequestAction({ type: 'withdraw', item })}
                                  className="h-7 rounded-full border-border bg-secondary/45 px-3 text-xs text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
                                >
                                  撤回
                                </Button>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => onRequestAction({ type: 'delete', item })}
                                className="h-7 rounded-full px-2 text-xs text-muted-foreground hover:text-destructive"
                                aria-label="删除投稿"
                              >
                                <Trash2Icon className="size-3.5" />
                              </Button>
                            </div>
                          </div>
                        </article>
                      )
                    })}
                  </div>
                  {submissionsHasNextPage && (
                    <div className="flex justify-center pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={submissionsFetchingNextPage}
                        onClick={onLoadMoreSubmissions}
                        className="rounded-full px-5 text-xs"
                      >
                        {submissionsFetchingNextPage && (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        )}
                        <span>
                          {submissionsFetchingNextPage
                            ? '加载中…'
                            : `加载更多投稿 (${mySubmissions.length}/${mySubmissionsTotal})`}
                        </span>
                      </Button>
                    </div>
                  )}
                </div>
              ))}
          </motion.div>
        </>
      )}
    </div>
  )
}
