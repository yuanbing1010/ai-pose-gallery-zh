import { useState } from 'react'
import {
  ArrowUpRightIcon,
  BookmarkIcon,
  HeartIcon,
  ImageOffIcon,
} from 'lucide-react'
import { motion } from 'motion/react'
import { SpringBurstRing } from '@/components/motion/TactileMotion'
import { MOTION_EASE_OUT, prefersReducedMotionNow } from '@/lib/motionTokens'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GalleryItemDTO } from '@/types/gallery'
import { cleanGalleryTitle, type GalleryRemixOptions } from './galleryUtils'

export interface GalleryMasonryCardProps {
  item: GalleryItemDTO
  index?: number
  onOpenDetail: (item: GalleryItemDTO) => void
  onToggleLike: (item: GalleryItemDTO) => void
  onToggleBookmark: (item: GalleryItemDTO) => void
  onRemix: (item: GalleryItemDTO, options?: GalleryRemixOptions) => void
}

export function GalleryMasonryCard({
  item,
  index = 0,
  onOpenDetail,
  onToggleLike,
  onToggleBookmark,
  onRemix,
}: GalleryMasonryCardProps) {
  const [showingRefOnCard, setShowingRefOnCard] = useState(false)
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({})

  const liked = Boolean(item.likedByMe)
  const bookmarked = Boolean(item.bookmarkedByMe)
  const eager = index < 6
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
  const cardTitle = cleanGalleryTitle(item.title || item.promptZh || item.promptText)

  return (
    <motion.article
      initial={eager ? false : { opacity: 0, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.05 }}
      transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
      className="group/card mb-5 break-inside-avoid"
    >
      {/* 画册装裱画框：轻上浮 + 指针暖金边光（去 3D 歪头与红金折角贴纸） */}
      <div
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
          const el = e.currentTarget
          const rect = el.getBoundingClientRect()
          if (!rect.width || !rect.height) return
          const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
          const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
          const rim = el.querySelector<HTMLElement>('[data-kinpaku-rim]')
          if (rim) {
            rim.style.setProperty('--lx', `${(nx * 100).toFixed(1)}%`)
            rim.style.setProperty('--ly', `${(ny * 100).toFixed(1)}%`)
            rim.style.opacity = '1'
          }
        }}
        onPointerLeave={(e) => {
          const rim = e.currentTarget.querySelector<HTMLElement>('[data-kinpaku-rim]')
          if (rim) rim.style.opacity = '0'
        }}
        className="atelier-glass relative overflow-hidden rounded-[16px] p-1.5 transition-[transform,border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover/card:-translate-y-0.5 group-hover/card:border-[#E5A918]/40 group-hover/card:shadow-[0_14px_30px_-14px_rgba(20,18,14,0.22)] motion-reduce:transform-none dark:group-hover/card:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.62)]"
      >
        <span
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
            '@container/card relative overflow-hidden rounded-[11px]',
            displaySrc ? 'bg-black/30' : 'bg-[#F5F1E8] dark:bg-[#221F1B]'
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
                    <span className="inline-flex items-center rounded-full border border-[#E5A918]/35 bg-[#E5A918]/12 px-2 py-0.5 text-xs font-medium text-[#9A6B08] dark:text-[#F0C24D]">
                      纯提示词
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
              <img
                src={displaySrc}
                alt={cardTitle}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={index < 4 ? 'high' : undefined}
                decoding="async"
                onError={() =>
                  setBrokenUrls((prev) =>
                    prev[displaySrc] ? prev : { ...prev, [displaySrc]: true }
                  )
                }
                className="block size-full object-cover transition-transform duration-200 ease-[var(--ease-out)] group-hover/card:scale-[1.028] motion-reduce:transform-none"
              />
            )}
          </button>

          {primaryRef && (
            <button
              type="button"
              title={showingRefOnCard ? '切回成品图' : '预览参考原图'}
              aria-label={showingRefOnCard ? '切回成品图' : '预览参考原图'}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') setShowingRefOnCard(true)
              }}
              onPointerLeave={(e) => {
                if (e.pointerType === 'mouse') setShowingRefOnCard(false)
              }}
              onClick={() => {
                playMechanicalSwitch(1.04)
                setShowingRefOnCard((prev) => !prev)
              }}
              className="ks-liquid-glass-dark absolute top-2 left-2 z-20 flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/30 p-1 pr-2 transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/80 hover:bg-black/80 active:scale-[0.96]"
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

          {/* 仅桌面端悬停浮现渐变暗底，移动端保持画幅通透不遮图 */}
          <div className="pointer-events-none absolute inset-0 hidden bg-gradient-to-t from-black/72 via-black/10 to-black/25 opacity-0 transition-opacity duration-200 sm:block sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100" />

          {/* 右上角快捷点赞/收藏（桌面端悬停浮现，与底部动作条分离避免 5 列窄卡挤爆截断） */}
          <div className="absolute top-2.5 right-2.5 z-20 hidden items-center gap-1.5 opacity-0 transition-opacity duration-200 sm:flex sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              aria-label={liked ? '取消点赞' : '点赞'}
              onClick={() => onToggleLike(item)}
              className={cn(
                'relative inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 ease-[var(--ease-out)]',
                liked ? 'bg-[#C42F16] text-white' : 'ks-liquid-glass-dark hover:bg-black/80'
              )}
            >
              <SpringBurstRing active={liked} colorClass="border-rose-400" />
              <HeartIcon className={cn('relative z-10 size-3.5', liked && 'fill-current')} />
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              aria-label={bookmarked ? '取消收藏' : '收藏'}
              onClick={() => onToggleBookmark(item)}
              className={cn(
                'relative inline-flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 ease-[var(--ease-out)]',
                bookmarked
                  ? 'bg-[#E5A918] text-zinc-950'
                  : 'ks-liquid-glass-dark hover:bg-black/80'
              )}
            >
              <SpringBurstRing active={bookmarked} colorClass="border-amber-300" />
              <BookmarkIcon className={cn('relative z-10 size-3.5', bookmarked && 'fill-current')} />
            </motion.button>
          </div>

          {/* 底部动作条：仅桌面端悬停浮现（移动端不遮图）；宽卡双钮、窄卡单钮；双主题下主钮始终亮暖白区分主次 */}
          <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 z-20 hidden items-center justify-end gap-1.5 opacity-0 transition-opacity duration-200 sm:flex sm:group-hover/card:opacity-100 sm:group-focus-within/card:opacity-100">
            <div className="pointer-events-auto flex max-w-full items-center justify-end gap-1.5">
              {!(item.promptText || item.promptZh || item.sourceType === 'user_recipe') ? (
                item.imageUrl && (
                  <button
                    type="button"
                    title="以此成品图作为参考图继续转绘"
                    onClick={() => onRemix(item, { useArtworkAsReference: true })}
                    className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] backdrop-blur-md transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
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
                      title="连同原参考图与提示词一起复现"
                      onClick={() => onRemix(item, { includeReferenceImages: true })}
                      className="ks-liquid-glass-dark group hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/25 pr-2 pl-2.5 text-xs font-semibold whitespace-nowrap transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-black/85 active:scale-[0.96] @[210px]/card:inline-flex"
                    >
                      <span>原图复现</span>
                      <ArrowUpRightIcon className="size-3.5 text-white/80 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                  {(item.promptText || item.promptZh) && (
                    <button
                      type="button"
                      title="套用同款转绘提示词，上传你的图片"
                      onClick={() => onRemix(item, { includeReferenceImages: false })}
                      className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] backdrop-blur-md transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
                    >
                      <span>做同款</span>
                      <ArrowUpRightIcon className="size-3.5 text-[#D9381E] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                </>
              ) : (
                <>
                  {item.sourceType !== 'user_recipe' && item.imageUrl && (
                    <button
                      type="button"
                      title="以此成品图作为底图继续转绘"
                      onClick={() => onRemix(item, { useArtworkAsReference: true })}
                      className="ks-liquid-glass-dark group hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-white/25 pr-2 pl-2.5 text-xs font-semibold whitespace-nowrap transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-black/85 active:scale-[0.96] @[210px]/card:inline-flex"
                    >
                      <span>以此图转绘</span>
                      <ArrowUpRightIcon className="size-3.5 text-white/80 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    title="套用同款提示词或配方生成"
                    onClick={() => onRemix(item, { includeReferenceImages: false })}
                    className="group inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-black/10 bg-[#FAF8F3]/95 pr-2 pl-2.5 text-xs font-bold whitespace-nowrap text-zinc-950 shadow-[0_6px_18px_rgba(0,0,0,0.24)] backdrop-blur-md transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.96]"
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

        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="hidden max-w-[84px] truncate @[220px]/card:inline">
            {item.xAuthorHandle ? `@${item.xAuthorHandle}` : item.authorName}
          </span>
          <button
            type="button"
            aria-label={liked ? '取消点赞' : '点赞'}
            onClick={() => onToggleLike(item)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-0.5 font-mono tabular-nums transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-90',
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
              'inline-flex cursor-pointer items-center gap-0.5 font-mono tabular-nums transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-90',
              bookmarked
                ? 'font-semibold text-[#B88300] dark:text-[#E5A918]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <BookmarkIcon className={cn('size-3', bookmarked && 'fill-current')} />
            {item.bookmarkCount > 0 && <span>{item.bookmarkCount}</span>}
          </button>
        </div>
      </div>
    </motion.article>
  )
}
