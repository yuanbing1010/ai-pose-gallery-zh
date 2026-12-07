import { memo, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { CheckIcon, ImageOffIcon, LayersIcon, PlusIcon, RotateCwIcon } from 'lucide-react'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CostumeItem } from '@/types/gallery'

export interface FashionCardProps {
  item: CostumeItem
  index?: number
  listIndex?: number
  aspect?: '2/3' | '3/4'
  pickMode?: 'recipe' | 'redraw'
  picked: boolean
  secondaryPickedLabel?: string
  eager?: boolean
  onTogglePick: (item: CostumeItem) => void
  onOpenViewer: (index: number) => void
}

export const FashionCard = memo(function FashionCard({
  item,
  listIndex = 0,
  aspect = '2/3',
  pickMode = 'recipe',
  picked,
  secondaryPickedLabel,
  eager = false,
  onTogglePick,
  onOpenViewer,
}: FashionCardProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const rimRef = useRef<HTMLSpanElement>(null)
  const rectRef = useRef<DOMRect | null>(null)
  const [srcIndex, setSrcIndex] = useState(0)
  const [retryTick, setRetryTick] = useState(0)

  const isShisei = item.source === 'shisei'
  const isHotlink = item.source === 'charadb' || item.source === 'gia-anime'
  const isRedraw = pickMode === 'redraw'
  const viewCount = item.views?.length || 0
  const imageCandidates = useMemo(() => {
    const urls: string[] = []
    for (const raw of [item.缩略图, item.预览图, item.原图]) {
      if (!raw) continue
      const resolved = referenceImageUrl(raw)
      if (resolved && !urls.includes(resolved)) urls.push(resolved)
    }
    return urls
  }, [item.缩略图, item.预览图, item.原图])
  const imgError = srcIndex >= imageCandidates.length
  const activeSrc = !imgError ? imageCandidates[srcIndex]! : ''
  const isMixedShisei = isShisei && aspect === '2/3'
  const useContain = isMixedShisei || (isContainCostumeSource(item.source) && !isShisei)

  const handleTogglePick = (e: MouseEvent) => {
    e.stopPropagation()
    playInkStamp()
    onTogglePick(item)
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
    <figure className="cv-card md-tile-enter group select-none transition-transform duration-180 ease-[var(--ease-out)] hover:-translate-y-0.5 active:scale-[0.985] motion-reduce:transform-none">
      <div
        ref={cardRef}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={cn(
          'relative flex w-full flex-col overflow-hidden rounded-[14px] border bg-card transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover:shadow-[0_14px_30px_rgba(10,10,10,0.09)] dark:group-hover:shadow-[0_16px_36px_rgba(0,0,0,0.65)]',
          picked
            ? 'border-[#D9381E] ring-2 ring-[#D9381E]/35'
            : secondaryPickedLabel
              ? 'border-[#D9381E]/45 group-hover:border-[#D9381E]/70'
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

        <div
          className={cn(
            'relative w-full overflow-hidden',
            aspect === '3/4' ? 'aspect-[3/4]' : 'aspect-[2/3]',
            isShisei
              ? 'bg-[#ECE9E2] dark:bg-[#1E1D1A]'
              : 'bg-muted/35'
          )}
        >
          {imgError ? (
            <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted/60 px-3 text-center text-muted-foreground">
              <ImageOffIcon className="size-5 opacity-60" />
              <span className="text-xs">{isHotlink ? '外链图片暂不可用' : '图片暂不可用'}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setSrcIndex(0)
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
              aria-label={`查看服装详情：${item.服装名称}`}
              onClick={() => onOpenViewer(listIndex)}
              className="relative block size-full cursor-zoom-in overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
            >
              <img
                key={`${activeSrc}-${retryTick}`}
                src={activeSrc}
                alt={item.服装名称}
                loading={eager ? 'eager' : 'lazy'}
                fetchPriority={eager ? 'high' : undefined}
                decoding="async"
                onError={() => setSrcIndex((idx) => idx + 1)}
                className={cn(
                  'block size-full transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none dark:brightness-[0.9] dark:contrast-[1.03]',
                  useContain ? 'object-contain' : 'object-cover'
                )}
              />
            </button>
          )}

          {picked && viewCount > 1 && (
            <div className="pointer-events-none absolute bottom-2 left-2 z-[4] opacity-100 transition-opacity duration-200 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
              <span className="inline-flex h-6 items-center gap-1 rounded-full bg-[#121110]/82 px-2 font-mono text-xs font-medium text-[#f7f4ec] shadow-sm ring-1 ring-white/18">
                <LayersIcon className="size-3" />
                <span>{viewCount}</span>
              </span>
            </div>
          )}

          <button
            type="button"
            title={
              isRedraw
                ? picked
                  ? '已选为参考'
                  : '选为参考'
                : picked
                  ? '移除已选'
                  : '加入配方'
            }
            aria-label={
              isRedraw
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
                'flex size-8 items-center justify-center rounded-full shadow-sm transition-colors sm:size-7.5',
                picked
                  ? 'bg-[#C42F16] text-white ring-2 ring-background'
                  : 'bg-[#121110]/82 text-[#f7f4ec] ring-1 ring-white/18 hover:bg-[#C42F16]'
              )}
            >
              <span
                key={picked ? 'checked' : 'plus'}
                className={cn(
                  'inline-flex items-center justify-center',
                  picked && 'pick-pop-anim'
                )}
              >
                {picked ? <CheckIcon className="size-3.5 stroke-[2.5]" /> : <PlusIcon className="size-3.5" />}
              </span>
            </span>
          </button>
        </div>

        <button
          type="button"
          title={item.服装名称}
          onClick={() => onOpenViewer(listIndex)}
          className="w-full cursor-zoom-in border-t border-border/80 bg-card px-3 py-2 text-left transition-colors hover:bg-muted/35"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {picked && <span className="size-1.5 shrink-0 rounded-full bg-[#D9381E]" />}
              <span className="line-clamp-1 text-xs font-medium tracking-tight text-foreground">
                {item.服装名称}
              </span>
            </div>
            {picked ? (
              <span className="shrink-0 text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">已选</span>
            ) : secondaryPickedLabel ? (
              <span className="shrink-0 text-xs font-medium text-[#C42F16]/85 dark:text-[#FF7A63]/85">
                {secondaryPickedLabel}
              </span>
            ) : viewCount > 1 ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                <span className="font-mono tabular-nums">{viewCount}</span>视角
              </span>
            ) : null}
          </div>
        </button>
      </div>
    </figure>
  )
})
