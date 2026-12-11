import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRightIcon,
  BookmarkIcon,
  ImageOffIcon,
  LoaderCircleIcon,
  LogInIcon,
  Share2Icon,
  Trash2Icon,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { EmptyState } from '@/components/common/EmptyState'
import { GalleryDensityControl } from '@/components/common/GalleryDensityControl'
import { Button } from '@/components/ui/button'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'
import type { GalleryDesktopCols } from '@/lib/galleryDensity'
import type { GalleryItemDTO, PublicUser } from '@/types/gallery'
import { GalleryMasonryCard } from './GalleryMasonryCard'
import {
  cleanGalleryTitle,
  formatRelativeTime,
  STATUS_BADGE_META,
  type GalleryRemixOptions,
} from './galleryUtils'

export interface GalleryMineSectionProps {
  user: PublicUser | null
  activeTab: 'bookmarks' | 'submissions'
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
  mySubmissionsTotal?: number
  submissionsLoading: boolean
  submissionsError: unknown
  submissionsHasNextPage: boolean
  submissionsFetchingNextPage: boolean
  busyMineId: string | null
  onChangeDensity?: (cols: GalleryDesktopCols) => void
  onSwitchToPublic: () => void
  onOpenAuth: () => void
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

export function GalleryMineSection({
  user,
  activeTab,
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
  onChangeDensity,
  onSwitchToPublic,
  onOpenAuth,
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
  const prefersReduced = useReducedMotion()
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({})

  return (
    <div className="mx-auto w-full max-w-[1476px] space-y-5 px-3 pt-5 pb-28 sm:px-5 lg:px-7">
      {!user ? (
        <EmptyState
          icon={LogInIcon}
          title={activeTab === 'bookmarks' ? '登录以查看我的收藏' : '登录以管理我的投稿'}
          description={
            activeTab === 'bookmarks'
              ? '收藏画廊中喜欢的作品后，可随时在此集中回看与一键同款。'
              : '查看已投稿作品的审核状态、互动数据，或随时撤回公开展示。'
          }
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
        <motion.div
          key={activeTab}
          initial={prefersReduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={
            prefersReduced
              ? { duration: 0.12 }
              : { duration: 0.2, ease: MOTION_EASE_OUT }
          }
          className="space-y-5"
        >
          {activeTab === 'bookmarks' ? (
            bookmarksError ? (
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
                description="在画廊看到喜欢的画面描述或构图时，点一下收藏即可随时在此复用。"
                action={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rounded-full text-xs"
                    onClick={onSwitchToPublic}
                  >
                    去广场逛逛
                  </Button>
                }
              />
            ) : (
              <div className="space-y-4">
                {onChangeDensity && (
                  <div className="hidden items-center justify-end lg:flex">
                    <GalleryDensityControl value={density} onChange={onChangeDensity} />
                  </div>
                )}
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
            )
          ) : submissionsError ? (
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
              description="在「我的作品」挑选满意的成图即可分享至画廊审核。"
              action={
                <Link
                  to="/works"
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-secondary/45 px-4 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                >
                  <span>前往我的作品投稿</span>
                  <ArrowUpRightIcon className="size-3.5" />
                </Link>
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-end">
                <Link
                  to="/works"
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-secondary/45 px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                >
                  <span>前往我的作品投稿</span>
                  <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
                </Link>
              </div>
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
                        className="h-28 w-22 shrink-0 cursor-pointer overflow-hidden rounded-xl bg-muted/50"
                      >
                        {(() => {
                          const thumb = item.thumbUrl || item.imageUrl
                          if (!thumb || brokenUrls[thumb]) {
                            return (
                              <span className="flex size-full items-center justify-center text-muted-foreground">
                                <ImageOffIcon className="size-5 opacity-60" />
                              </span>
                            )
                          }
                          return (
                            <img
                              src={thumb}
                              alt={cleanTitle}
                              loading="lazy"
                              decoding="async"
                              onError={() =>
                                setBrokenUrls((prev) =>
                                  prev[thumb] ? prev : { ...prev, [thumb]: true }
                                )
                              }
                              className="size-full object-cover"
                            />
                          )
                        })()}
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
                          <div className="flex items-center gap-3 text-xs text-muted-foreground">
                            <span>
                              赞 <span className="font-mono tabular-nums">{item.likeCount}</span>
                            </span>
                            <span>
                              藏 <span className="font-mono tabular-nums">{item.bookmarkCount}</span>
                            </span>
                            <span>
                              同款 <span className="font-mono tabular-nums">{item.remixCount}</span>
                            </span>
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
                        : `加载更多投稿 (${mySubmissions.length}/${mySubmissionsTotal ?? mySubmissions.length})`}
                    </span>
                  </Button>
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}
    </div>
  )
}
