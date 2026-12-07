import { memo, type CSSProperties, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { CheckIcon, PlusIcon } from 'lucide-react'
import type { CardAccent } from '@/lib/cardAccents'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface GalleryHoloCardProps {
  title: string
  index?: number
  picked: boolean
  accent: CardAccent
  onPickToggle: () => void
  onOpenViewer: () => void
  footerMeta?: string
  secondaryPickedLabel?: string
  pickLabel?: string
  pickedLabel?: string
  media: ReactNode
}

export const GalleryHoloCard = memo(function GalleryHoloCard({
  title,
  index = 0,
  picked,
  accent,
  onPickToggle,
  onOpenViewer,
  footerMeta,
  secondaryPickedLabel,
  pickLabel = '加入配方',
  pickedLabel = '移除已选',
  media,
}: GalleryHoloCardProps) {
  const handlePick = () => {
    if (!picked) {
      playInkStamp()
    }
    onPickToggle()
  }

  return (
    <div
      style={{ '--enter-index': index } as CSSProperties}
      className="md-tile-enter group break-inside-avoid select-none transition-transform duration-180 ease-[var(--ease-out)] hover:-translate-y-0.5 motion-reduce:transform-none"
    >
      <div
        className={cn(
          'relative flex flex-col overflow-hidden rounded-[14px] border bg-card transition-[border-color,box-shadow] duration-200 group-hover:shadow-[0_14px_30px_rgba(10,10,10,0.09)] dark:group-hover:shadow-[0_16px_36px_rgba(0,0,0,0.65)]',
          picked
            ? 'border-[#C42F16] ring-2 ring-[#C42F16]/25'
            : secondaryPickedLabel
              ? 'border-[#C42F16]/45 group-hover:border-[#C42F16]/70'
              : 'border-border/85 group-hover:border-foreground/25'
        )}
      >
        <div className="relative w-full overflow-hidden">
          <button
            type="button"
            aria-label={`查看详情：${title}`}
            onClick={onOpenViewer}
            className="block w-full cursor-zoom-in overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset"
          >
            {media}
          </button>

          <button
            type="button"
            aria-label={picked ? pickedLabel : pickLabel}
            title={picked ? pickedLabel : pickLabel}
            aria-pressed={picked}
            onClick={(e) => {
              e.stopPropagation()
              handlePick()
            }}
            className={cn(
              'absolute top-1 right-1 z-10 flex size-11 cursor-pointer items-center justify-center rounded-full transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:top-2 sm:right-2 sm:size-7.5',
              picked
                ? 'opacity-100'
                : 'opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100'
            )}
          >
            <span
              className={cn(
                'flex size-8 items-center justify-center rounded-full transition-colors sm:size-7.5',
                picked
                  ? 'bg-[#C42F16] text-white shadow-xs ring-2 ring-background'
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

        {/* 单基线画册签 */}
        <button
          type="button"
          onClick={onOpenViewer}
          className="relative w-full cursor-zoom-in overflow-hidden border-t border-border/75 bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <div className="relative flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  picked ? 'bg-[#C42F16]' : accent.dot
                )}
              />
              <span className="line-clamp-1 text-xs font-medium tracking-tight text-foreground">
                {title}
              </span>
            </div>
            {picked ? (
              <span className="shrink-0 text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                已选
              </span>
            ) : secondaryPickedLabel ? (
              <span className="shrink-0 text-xs font-medium text-[#C42F16]/85 dark:text-[#FF7A63]/85">
                {secondaryPickedLabel}
              </span>
            ) : footerMeta ? (
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {footerMeta}
              </span>
            ) : null}
          </div>
        </button>
      </div>
    </div>
  )
})
