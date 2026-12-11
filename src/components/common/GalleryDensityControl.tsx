import { useId } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import type { GalleryDesktopCols } from '@/lib/galleryDensity'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

const COLUMN_OPTIONS: readonly GalleryDesktopCols[] = [3, 4, 5]

export function GalleryDensityControl({
  value,
  onChange,
  className,
}: {
  value: GalleryDesktopCols
  onChange: (next: GalleryDesktopCols) => void
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  const pillId = useId()
  return (
    <div
      role="group"
      aria-label="桌面端网格列数"
      className={cn(
        'ks-recess hidden h-9 shrink-0 items-center rounded-full border border-border/70 p-0.5 lg:inline-flex',
        className
      )}
    >
      {COLUMN_OPTIONS.map((cols) => {
        const active = value === cols
        return (
          <button
            key={cols}
            type="button"
            aria-pressed={active}
            title={`切换为每行 ${cols} 列`}
            onClick={() => onChange(cols)}
            className={cn(
              'relative h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:active:scale-100',
              active
                ? 'text-background dark:text-[#F5C443]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {active && (
              <motion.span
                layoutId={`gallery-density-pill-${pillId}`}
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                className="absolute inset-0 rounded-full bg-foreground dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
              />
            )}
            <span className="relative z-10">
              <span className="font-mono tabular-nums">{cols}</span>列
            </span>
          </button>
        )
      })}
    </div>
  )
}
