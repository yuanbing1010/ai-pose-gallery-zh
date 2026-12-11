import { memo, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRightIcon,
  BookmarkIcon,
  HeartIcon,
  ImageOffIcon,
} from 'lucide-react'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GalleryItemDTO } from '@/types/gallery'
import {
  canPrimaryRemixGalleryItem,
  cleanGalleryTitle,
  hasPublicRecipeSlots,
  type GalleryRemixOptions,
} from './galleryUtils'

export interface GalleryMasonryCardProps {
  item: GalleryItemDTO
  index?: number
  eager?: boolean
  onOpenDetail: (item: GalleryItemDTO) => void
  onToggleLike: (item: GalleryItemDTO) => void
  onToggleBookmark: (item: GalleryItemDTO) => void
  onRemix: (item: GalleryItemDTO, options?: GalleryRemixOptions) => void
}

export const GalleryMasonryCard = memo(function GalleryMasonryCard({
  item,
  index = 0,
  eager: eagerProp,
  onOpenDetail,
  onToggleLike,
  onToggleBookmark,
  onRemix,
}: GalleryMasonryCardProps) {
  const rimRef = useRef<HTMLSpanElement>(null)
  const rectRef = useRef<DOMRect | null>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const [pinnedRefOnCard, setPinnedRefOnCard] = useState(false)
  const [hoveringPip, setHoveringPip] = useState(false)
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({})
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const showingRefOnCard = pinnedRefOnCard ? !hoveringPip : hoveringPip

  const liked = Boolean(item.likedByMe)
  const bookmarked = Boolean(item.bookmarkedByMe)
  const eager = eagerProp ?? index < 10
  const aspectRatioValue =
    item.width && item.height
      ? `${item.width} / ${item.height}`
      : item.aspectRatio
        ? item.aspectRatio.replace(':', ' / ')
        : '3 / 4'
  const isRedraw =
    item.creationKind === 'i2i_redraw' && (item.referenceImages?.length ?? 0) > 0
  const primaryRef = isRedraw ? item.referenceImages[0] : null
  const displaySrc =
    showingRefOnCard && primaryRef
      ? primaryRef.thumbUrl || primaryRef.url
      : item.thumbUrl || item.imageUrl
  const isBroken = Boolean(displaySrc && brokenUrls[displaySrc])
  const isLoaded = Boolean(displaySrc && loadedSrc === displaySrc)
  const cardTitle = cleanGalleryTitle(item.title || item.promptText || item.promptZh)

  useLayoutEffect(() => {
    const img = imgRef.current
    if (displaySrc && img && img.complete && img.naturalWidth > 0) {
      setLoadedSrc(displaySrc)
    }
  }, [displaySrc])

  return (
    <article className="cv-card md-tile-enter @container/card group/card mb-5 break-inside-avoid">
      {/* 画册装裱画框：轻上浮 + 指针暖金边光（缓存 rectRef 避免每帧同步布局读 + 去掉卡片级高半径 backdrop-filter 降低滚动 GPU 开销） */}
      <div
        onPointerEnter={(e) => {
          if (e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
          rectRef.current = e.currentTarget.getBoundingClientRect()
        }}
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
          const rect = rectRef.current ?? e.currentTarget.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
          const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
          const rim = rimRef.current
          if (rim) {
            rim.style.setProperty('--lx', `${(nx * 100).toFixed(1)}%`)
            rim.style.setProperty('--ly', `${(ny * 100).toFixed(1)}%`)
            rim.style.opacity = '1'
          }
        }}
        onPointerLeave={() => {
          rectRef.current = null
          const rim = rimRef.current
          if (rim) rim.style.opacity = '0'
        }}
        className="relative overflow-hidden rounded-[16px] border border-border/80 bg-card/95 p-1.5 shadow-[0_1px_2px_rgba(20,18,14,0.04)] transition-[transform,border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover/card:-translate-y-0.5 group-hover/card:border-[#E5A918]/40 group-hover/card:shadow-[0_14px_30px_-14px_rgba(20,18,14,0.22)] motion-reduce:transform-none dark:border-white/10 dark:bg-[#191815]/95 dark:group-hover/card:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.62)]"
      >
        <span
          ref={rimRef}
          data-kinpaku-rim
          aria-hidden="true"
          style={{
            padding: '1.5px',
            background:
              'radial-gradient(175px circle at var(--lx, 50%) var(--ly, 50%), rgba(229, 169, 24, 0.72), rgba(217, 56, 30, 0.24) 48%, transparent 76%)',
            WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
            WebkitMaskComposite: 'xor',
            maskComposite: 'exclude',
          }}
          className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] opacity-0 transition-opacity duration-200 motion-reduce:hidden"
        />
        <div
          className={cn(
            'relative overflow-hidden rounded-[11px]',
            displaySrc ? 'bg-muted/45' : 'bg-[#F5F1E8] dark:bg-[#221F1B]'
          )}
          style={displaySrc ? { aspectRatio: aspectRatioValue } : undefined}
        >
          <button
            type="button"
            onClick={() => onOpenDetail(item)}
            aria-label={`查看作品：${cardTitle}`}
            className="block size-full cursor-pointer text-left focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none focus-visible:ring-inset"
          >
            {!displaySrc ? (
              <div className="flex min-h-[210px] flex-col justify-between gap-3 border border-[#E5A918]/25 bg-gradient-to-b from-[#FAF7F0] to-[#F1ECE0] p-4 pb-12 text-left dark:from-[#26231F] dark:to-[#1C1A17]">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center rounded-full border border-[#E5A918]/35 bg-[#E5A918]/12 px-2 py-0.5 text-xs font-medium text-[#855B00] dark:text-[#F0C24D]">
                      画面描述
                    </span>
                    {item.category && (
                      <span className="text-xs text-muted-foreground">{item.category}</span>
                    )}
                  </div>
                  {item.title && (
                    <p className="line-clamp-2 text-sm font-semibold leading-snug text-foreground">
                      {cleanGalleryTitle(item.title)}
                    </p>
                  )}
                  <p className="line-clamp-6 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                    {item.promptText || item.promptZh}
                  </p>
                </div>
              </div>
            ) : isBroken ? (
              <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-muted/60 px-3 text-center text-xs text-muted-foreground">
                <ImageOffIcon className="size-5 opacity-60" />
                <span>图片加载失败</span>
              </div>
            ) : (
              <>
                {!isLoaded && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 animate-pulse bg-muted/70 motion-reduce:animate-none"
                  />
                )}
                <img
                  ref={imgRef}
                  src={displaySrc}
                  alt={cardTitle}
                  loading={eager ? 'eager' : 'lazy'}
                  fetchPriority={index < 4 ? 'high' : undefined}
                  decoding="async"
                  onLoad={() => setLoadedSrc(displaySrc)}
                  onError={() =>
                    setBrokenUrls((prev) =>
                      prev[displaySrc] ? prev : { ...prev, [displaySrc]: true }
                    )
                  }
                  className={cn(
                    'block size-full object-cover transition-[transform,opacity] duration-200 ease-[var(--ease-out)] group-hover/card:scale-[1.028] motion-reduce:transform-none motion-reduce:transition-none',
                    isLoaded ? 'opacity-100' : 'opacity-0'
                  )}
                />
              </>
            )}
          </button>

          {primaryRef && (
            <button
              type="button"
              title={showingRefOnCard ? '切回成品图' : '预览参考原图'}
              aria-label={showingRefOnCard ? '切回成品图' : '预览参考原图'}
              aria-pressed={pinnedRefOnCard}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setHoveringPip(true)
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse') setHoveringPip(false)
              }}
              onClick={(e) => {
                e.stopPropagation()
                playMechanicalSwitch(1.04)
                setHoveringPip(false)
                setPinnedRefOnCard((prev) => !prev)
              }}
              className="absolute top-2 left-2 z-20 flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/25 bg-[#121110]/82 p-1 pr-2 text-[#f7f4ec] shadow-sm transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/80 hover:bg-[#121110]/92 active:scale-[0.96]"
            >
              <img
                src={
                  showingRefOnCard
                    ? item.thumbUrl || item.imageUrl
                    : primaryRef.thumbUrl || primaryRef.url
                }
                alt={showingRefOnCard ? '成品图' : '参考原图'}
                loading="lazy"
                decoding="async"
                className="size-7 rounded object-cover ring-1 ring-white/25 sm:size-8"
              />
              <span className="text-xs font-semibold leading-none">
                {showingRefOnCard ? '成品' : '原图'}
              </span>
            </button>
          )}

          {/* 仅在平板及以上显示叠加层；支持悬停时悬停浮现，触屏设备直接常显以便操作 */}
          <div className="pointer-events-none absolute inset-0 hidden bg-gradient-to-t from-black/72 via-black/10 to-black/25 opacity-100 transition-opacity duration-200 sm:block [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:group-focus-within/card:opacity-100" />

          {/* 底部动作条：移动端保持画幅通透，桌面与平板可直接点击 */}
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-20 hidden items-center justify-end gap-1.5 opacity-100 transition-opacity duration-200 sm:flex [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/card:opacity-100 [@media(hover:hover)]:group-focus-within/card:opacity-100">
            <div className="pointer-events-auto flex max-w-full items-center justify-end gap-1.5">
              {!canPrimaryRemixGalleryItem(item) ? (
                item.imageUrl && (
                  <button
                    type="button"
                    title="以此成品图作为参考图继续转绘"
                    onClick={() => onRemix(item, { useArtworkAsReference: true })}
                    className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
                  >
                    <span>以此图转绘</span>
                    <ArrowUpRightIcon className="size-3.5 text-[#D9381E] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </button>
                )
              ) : isRedraw ? (
                <>
                  {(item.promptText || item.promptZh) && (
                    <button
                      type="button"
                      title="连同原参考图与画面描述一起复现"
                      onClick={() => onRemix(item, { includeReferenceImages: true })}
                      className="group hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/22 bg-[#121110]/82 pr-2 pl-2.5 text-xs font-semibold whitespace-nowrap text-[#f7f4ec] shadow-sm transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#121110]/94 active:scale-[0.96] @[210px]/card:inline-flex"
                    >
                      <span>原图复现</span>
                      <ArrowUpRightIcon className="size-3.5 text-white/80 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                  {(item.promptText || item.promptZh) && (
                    <button
                      type="button"
                      title="套用同款转绘画面描述，上传你的图片"
                      onClick={() => onRemix(item, { includeReferenceImages: false })}
                      className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
                    >
                      <span>做同款</span>
                      <ArrowUpRightIcon className="size-3.5 text-[#D9381E] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                </>
              ) : (
                <>
                  {!hasPublicRecipeSlots(item) && item.imageUrl && (
                    <button
                      type="button"
                      title="以此成品图作为参考图继续转绘"
                      onClick={() => onRemix(item, { useArtworkAsReference: true })}
                      className="group hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/22 bg-[#121110]/82 pr-2 pl-2.5 text-xs font-semibold whitespace-nowrap text-[#f7f4ec] shadow-sm transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#121110]/94 active:scale-[0.96] @[210px]/card:inline-flex"
                    >
                      <span>以此图转绘</span>
                      <ArrowUpRightIcon className="size-3.5 text-white/80 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="套用同款画面描述或参考组合生成"
                    onClick={() => onRemix(item, { includeReferenceImages: false })}
                    className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
                  >
                    <span>做同款</span>
                    <ArrowUpRightIcon className="size-3.5 text-[#D9381E] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 单基线画签：左标题 · 右作者（宽卡显示）、点赞与收藏（0 时隐藏数字减少视觉噪点） */}
      <div className="mt-2 flex items-center justify-between gap-2 px-1">
        <button
          type="button"
          onClick={() => onOpenDetail(item)}
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium tracking-tight text-foreground transition-colors hover:text-[#D9381E]"
        >
          {cardTitle}
        </button>

        <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          <span className="hidden max-w-[84px] truncate @[220px]/card:inline">
            {item.xAuthorHandle
              ? `@${item.xAuthorHandle.replace(/^@+/, '')}`
              : item.authorName}
          </span>
          <button
            type="button"
            aria-label={liked ? '取消点赞' : '点赞'}
            onClick={() => onToggleLike(item)}
            className={cn(
              '-m-1.5 inline-flex cursor-pointer items-center gap-0.5 rounded-full p-1.5 font-mono tabular-nums transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-90',
              liked ? 'font-semibold text-[#D9381E]' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <HeartIcon className={cn('size-3', liked && 'fill-current')} />
            {item.likeCount > 0 && <span>{item.likeCount}</span>}
          </button>
          <button
            type="button"
            aria-label={bookmarked ? '取消收藏' : '收藏'}
            onClick={() => onToggleBookmark(item)}
            className={cn(
              '-m-1.5 inline-flex cursor-pointer items-center gap-0.5 rounded-full p-1.5 font-mono tabular-nums transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-90',
              bookmarked
                ? 'font-semibold text-[#855B00] dark:text-[#F5C443]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <BookmarkIcon className={cn('size-3', bookmarked && 'fill-current')} />
            {item.bookmarkCount > 0 && <span>{item.bookmarkCount}</span>}
          </button>
        </div>
      </div>
    </article>
  )
})
