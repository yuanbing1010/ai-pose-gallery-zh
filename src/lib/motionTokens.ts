import { useEffect, useRef } from 'react'

/**
 * 全站统一物理动效与缓动曲线契约（对齐 DESIGN.md & src/index.css）
 * - EASE_OUT: 常规 UI 进出场与反馈（与 CSS --ease-out 一致）
 * - EASE_IN_OUT: 屏内位移动效（与 CSS --ease-in-out 一致）
 * - EASE_DRAWER: 抽屉/面板滑入曲线（与 CSS --ease-drawer 一致）
 * - EASE_REVEAL: 成图长落定揭示曲线（快进长收，适配 AI 图像揭示）
 */
export const MOTION_EASE_OUT = [0.23, 1, 0.32, 1] as const
export const MOTION_EASE_IN_OUT = [0.77, 0, 0.175, 1] as const
export const MOTION_EASE_DRAWER = [0.32, 0.72, 0, 1] as const
export const MOTION_EASE_REVEAL = [0.16, 1, 0.3, 1] as const

/** 意图感知悬停延迟契约（同组首悬预热 / 热态瞬切） */
export const HOVER_INTENT_WARMUP_MS = 380
export const HOVER_INTENT_RESET_MS = 400

export const MOTION_SPRING_CRISP = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 34,
}

export const MOTION_SPRING_TACTILE = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 26,
  mass: 0.85,
}

/** 滚动驱动阻尼弹簧（首页滚动交互统一阻尼） */
export const MOTION_SPRING_SCROLL = {
  stiffness: 112,
  damping: 24,
  mass: 0.3,
}

let cachedReducedMotionMql: MediaQueryList | null = null

/**
 * 复用单例 MediaQueryList 读取系统减动偏好，避免在 60–120fps pointermove 中重复构造 matchMedia。
 */
export function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (!cachedReducedMotionMql) {
    cachedReducedMotionMql = window.matchMedia('(prefers-reduced-motion: reduce)')
  }
  return cachedReducedMotionMql.matches
}

export type OffscreenPauseRef<T extends HTMLElement = HTMLDivElement> = ((
  el: T | null
) => void) & { current: T | null }

/**
 * 零 React 重渲染的离屏/切后台动画暂停守卫：
 * 节点滑出视口或页面进入后台时直接切换 `.is-offscreen` 与 `data-animation-active`，
 * 配合 src/index.css 暂停 marquee 与按钮扫光等无限 CSS 动画。
 * 同时兼容 callback ref（支持延迟挂载的 RecipeDock）与 `.current` 读取。
 */
export function useOffscreenPauseRef<
  T extends HTMLElement = HTMLDivElement,
>(): OffscreenPauseRef<T> {
  const cleanupRef = useRef<(() => void) | null>(null)
  const refFnRef = useRef<OffscreenPauseRef<T> | null>(null)

  if (!refFnRef.current) {
    const fn = ((el: T | null) => {
      fn.current = el
      if (cleanupRef.current) {
        cleanupRef.current()
        cleanupRef.current = null
      }
      if (!el || typeof window === 'undefined') return

      let inView = true

      const sync = () => {
        const active = inView && document.visibilityState !== 'hidden'
        el.classList.toggle('is-offscreen', !active)
        el.dataset.animationActive = active ? 'true' : 'false'
      }

      let io: IntersectionObserver | null = null
      if (typeof IntersectionObserver !== 'undefined') {
        io = new IntersectionObserver(
          (entries) => {
            const entry = entries[0]
            if (!entry) return
            inView = entry.isIntersecting
            sync()
          },
          { threshold: 0.01 }
        )
        io.observe(el)
      }

      sync()
      document.addEventListener('visibilitychange', sync)
      cleanupRef.current = () => {
        io?.disconnect()
        document.removeEventListener('visibilitychange', sync)
      }
    }) as OffscreenPauseRef<T>
    fn.current = null
    refFnRef.current = fn
  }

  useEffect(() => {
    return () => {
      if (cleanupRef.current) {
        cleanupRef.current()
        cleanupRef.current = null
      }
      if (refFnRef.current) {
        refFnRef.current.current = null
      }
    }
  }, [])

  return refFnRef.current
}
