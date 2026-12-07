import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/* ============================================================================
 * StageRouteTransition（纯 CSS 轻模块，避免入口拉入 motion/react）
 * 首屏硬加载零透明遮挡（保护 LCP），仅在客户端切页后使用 120ms 纯透明度淡入。
 * ============================================================================ */

export function StageRouteTransition({
  routeKey,
  disabled = false,
  children,
  className,
}: {
  routeKey: string
  disabled?: boolean
  children: ReactNode
  className?: string
}) {
  const [navState, setNavState] = useState({ prevKey: routeKey, navigated: false })
  if (navState.prevKey !== routeKey) {
    setNavState({ prevKey: routeKey, navigated: true })
  }
  const shouldAnimate = !disabled && navState.navigated

  return (
    <div
      key={routeKey}
      className={cn(
        'flex min-h-0 flex-1 flex-col',
        shouldAnimate && 'stage-route-fade-enter',
        className
      )}
    >
      {children}
    </div>
  )
}
