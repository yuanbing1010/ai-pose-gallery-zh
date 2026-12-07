import { memo, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { motion } from 'motion/react'
import { CheckIcon, ImageOffIcon, PlusIcon, RotateCwIcon } from 'lucide-react'
import { MOTION_EASE_OUT, prefersReducedMotionNow } from '@/lib/motionTokens'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { PortraitItem } from '@/types/gallery'

export interface PortraitCardProps {
  item: PortraitItem
  picked: boolean
  isRedrawPick?: boolean
  eager?: boolean
  onTogglePick: () => void
  onOpenViewer: () => void
}

export const PortraitCard = memo(function PortraitCard({
  item,
  picked,
  isRedrawPick = false,
  eager = false,
  onTogglePick,
  onOpenViewer,
}: PortraitCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const rimRef = useRef<HTMLSpanElement>(null)
  const rectRef = useRef<DOMRect | null>(null)
  const [imgError, setImgError] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const displayLabel =
    item.发型名称 === '标准基础款'
      ? [item.发长, item.分区].filter(Boolean).join(' · ') || item.标题
      : item.发型名称

  const handleTogglePick = (e: MouseEvent) => {
    e.stopPropagation()
    playInkStamp()
    onTogglePick()
  }

  const handlePointerEnter = () => {
    const el = cardRef.current
    if (el) rectRef.current = el.getBoundingClientRect()
  }

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el || e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
    const rect = rectRef.current ?? el.getBoundingClientRect()
    rectRef.current = rect
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)))
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
    if (rimRef.current) {
      rimRef.current.style.setProperty('--lx', `${(nx * 100).toFixed(1)}%`)
      rimRef.current.style.setProperty('--ly', `${(ny * 100).toFixed(1)}%`)
      rimRef.current.style.opacity = '1'
    }
  }

  const handlePointerLeave = () => {
    rectRef.current = null
    if (rimRef.current) {
      rimRef.current.style.opacity = '0'
    }
  }

  return (
    <figure className="md-tile-enter group select-none transition-transform duration-180 ease-[var(--ease-out)] hover:-translate-y-0.5 active:scale-[0.985] motion-reduce:transform-none">
      <div
        ref={cardRef}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={cn(
          'relative flex w-full flex-col overflow-hidden rounded-[14px] border bg-card transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover:shadow-[0_14px_30px_rgba(10,10,10,0.09)] dark:group-hover:shadow-[0_16px_36px_rgba(0,0,0,0.65)]',
          picked
            ? 'border-[#D9381E] ring-2 ring-[#D9381E]/35'
            : 'border-border/90 group-hover:border-foreground/30'
        )}
      >
        {/* 指针驱动暖金箔镜面边棱（对齐 GalleryHoloCard，零父级样式重算） */}
        <span
          ref={rimRef}
          aria-hidden="true"
          style={{
            padding: '1.5px',
            background:
              'radial-gradient(150px circle at var(--lx, 50%) var(--ly, 50%), rgba(229, 169, 24, 0.72), rgba(217, 56, 30, 0.24) 46%, transparent 74%)',
            WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
            WebkitMaskComposite: 'xor',
            maskComposite: 'exclude',
          }}
          className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] opacity-0 transition-opacity duration-200 motion-reduce:hidden"
        />

        <div className="relative aspect-[4/5] w-full overflow-hidden bg-muted/35">
          {imgError ? (
            <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted/60 px-3 text-center text-muted-foreground">
              <ImageOffIcon className="size-5 opacity-60" />
              <span className="text-xs">人像加载失败</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setImgError(false)
                  setRetryTick((t) => t + 1)
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <RotateCwIcon className="size-3" />
                <span>重试</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label={`查看人像详情：${displayLabel} #${item.id}`}
              onClick={onOpenViewer}
              className="relative block size-full cursor-zoom-in overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
            >
              <img
                key={`${item.id}-${retryTick}`}
                src={referenceImageUrl(item.缩略图)}
                alt={item.标题}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={eager ? 'high' : undefined}
                decoding="async"
                onError={() => setImgError(true)}
                className="block size-full object-cover object-top transition-transform duration-220 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none"
              />
            </button>
          )}

          <button
            type="button"
            title={
              isRedrawPick
                ? picked
                  ? '已选为参考'
                  : '选为参考'
                : picked
                  ? '移除已选'
                  : '加入配方'
            }
            aria-label={
              isRedrawPick
                ? picked
                  ? '已选为参考'
                  : '选为参考'
                : picked
                  ? '移除已选'
                  : '加入配方'
            }
            aria-pressed={picked}
            onClick={handleTogglePick}
            className={cn(
              'absolute top-1 right-1 z-[4] flex size-11 cursor-pointer items-center justify-center rounded-full transition-[transform,scale,translate,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:top-2.5 sm:right-2.5 sm:size-7.5',
              picked
                ? 'opacity-100'
                : 'opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100'
            )}
          >
            <span
              className={cn(
                'flex size-7 items-center justify-center rounded-full shadow-sm transition-colors sm:size-7.5',
                picked
                  ? 'bg-[#C42F16] text-white ring-2 ring-background'
                  : 'ks-liquid-glass-dark hover:bg-[#C42F16]'
              )}
            >
              <motion.span
                key={picked ? 'checked' : 'plus'}
                initial={false}
                animate={picked ? { scale: [0.8, 1.12, 1] } : { scale: 1 }}
                transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                className="inline-flex items-center justify-center"
              >
                {picked ? <CheckIcon className="size-3.5 stroke-[2.5]" /> : <PlusIcon className="size-3.5" />}
              </motion.span>
            </span>
          </button>
        </div>

        <button
          type="button"
          aria-label={`查看人像详情：${displayLabel} #${item.id}`}
          onClick={onOpenViewer}
          className="w-full cursor-zoom-in border-t border-border/80 bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {picked && <span className="size-1.5 shrink-0 rounded-full bg-[#D9381E]" />}
              <span
                title={displayLabel}
                className="line-clamp-1 text-xs font-medium tracking-tight text-foreground"
              >
                {displayLabel}
              </span>
            </div>
            {picked && (
              <span className="shrink-0 text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">已选</span>
            )}
          </div>
        </button>
      </div>
    </figure>
  )
})
