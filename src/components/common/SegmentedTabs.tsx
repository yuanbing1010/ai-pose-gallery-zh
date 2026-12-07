import { motion, useReducedMotion } from 'motion/react'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface SegmentedTabItem<T extends string = string> {
  id: T
  label: string
  count?: number
  active?: boolean
  onClick?: () => void
}

export interface SegmentedTabsProps<T extends string = string> {
  items: ReadonlyArray<SegmentedTabItem<T>>
  value?: T
  onChange?: (id: T) => void
  layoutId: string
  ariaLabel: string
  foley?: 'dial' | 'switch' | 'none'
  className?: string
}

/**
 * 全站统一的暖纸凹槽分段滑槽（用于 ≤ 5 项的固定互斥分区/状态切换）。
 * 多项可横滑分类请使用独立的 `h-8.5` 筛选胶囊 + `HorizontalFilterStrip`。
 */
export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onChange,
  layoutId,
  ariaLabel,
  foley = 'dial',
  className,
}: SegmentedTabsProps<T>) {
  const prefersReduced = useReducedMotion()

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'ks-recess relative inline-flex max-w-full shrink-0 items-center gap-1 rounded-full p-1 ring-1 ring-black/[0.06] dark:ring-white/[0.08]',
        className
      )}
    >
      {items.map((item, idx) => {
        const active = item.active ?? item.id === value
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => {
              if (!active) {
                if (foley === 'switch') playMechanicalSwitch(0.96 + idx * 0.05)
                else if (foley === 'dial') playBrassDialTick()
              }
              item.onClick?.()
              if (!active) onChange?.(item.id)
            }}
            className={cn(
              'relative inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs whitespace-nowrap transition-colors',
              active
                ? 'font-semibold text-background dark:text-[#F5C443]'
                : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-[0_2px_8px_-2px_rgba(18,17,16,0.28)] dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
              />
            )}
            <span className="relative z-10">{item.label}</span>
            {item.count !== undefined && (
              <span
                className={cn(
                  'relative z-10 font-mono text-xs tabular-nums',
                  active ? 'opacity-75' : 'text-muted-foreground'
                )}
              >
                {item.count.toLocaleString('zh-CN')}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
