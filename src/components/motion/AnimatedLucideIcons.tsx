import {
  forwardRef,
  useCallback,
  useImperativeHandle,
  type HTMLAttributes,
} from 'react'
import { motion, useAnimation, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/utils'

/**
 * 弹簧驱动 Lucide 微交互图标（改编自 pqoqubbw/icons MIT 规范）
 * 严格保留 Lucide 24×24 几何路径与 2px 描边体系，零新增依赖，
 * 支持通过 ref.current?.startAnimation() 与父按钮悬停/点击同步触发。
 */
export interface AnimatedIconHandle {
  startAnimation: () => void
  stopAnimation: () => void
}

export interface AnimatedIconProps extends HTMLAttributes<HTMLSpanElement> {
  size?: number
  strokeWidth?: number
}

const ICON_SPRING = { type: 'spring' as const, stiffness: 420, damping: 24, mass: 0.6 }
const ICON_KEYFRAME_TWEEN = { duration: 0.34, ease: [0.23, 1, 0.32, 1] as const }

export const AnimatedSearchIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({
        x: [0, 0, -2, 0],
        y: [0, -2, 0, 0],
        rotate: [0, -8, 4, 0],
        transition: { duration: 0.42, ease: 'easeOut' },
      })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ x: 0, y: 0, rotate: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full overflow-visible"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedSearchIcon.displayName = 'AnimatedSearchIcon'

export const AnimatedSlidersIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start('animate')
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start('normal')
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-full"
        >
          <line x1="21" x2="14" y1="4" y2="4" />
          <line x1="10" x2="3" y1="4" y2="4" />
          <line x1="21" x2="12" y1="12" y2="12" />
          <line x1="8" x2="3" y1="12" y2="12" />
          <line x1="21" x2="16" y1="20" y2="20" />
          <line x1="12" x2="3" y1="20" y2="20" />
          <motion.line
            x1="14"
            x2="14"
            y1="2"
            y2="6"
            animate={controls}
            variants={{
              normal: { x: 0 },
              animate: { x: [-3, 1.5, 0], transition: ICON_KEYFRAME_TWEEN },
            }}
          />
          <motion.line
            x1="8"
            x2="8"
            y1="10"
            y2="14"
            animate={controls}
            variants={{
              normal: { x: 0 },
              animate: { x: [3.5, -1, 0], transition: { ...ICON_KEYFRAME_TWEEN, delay: 0.04 } },
            }}
          />
          <motion.line
            x1="16"
            x2="16"
            y1="18"
            y2="22"
            animate={controls}
            variants={{
              normal: { x: 0 },
              animate: { x: [-3, 1, 0], transition: { ...ICON_KEYFRAME_TWEEN, delay: 0.08 } },
            }}
          />
        </svg>
      </span>
    )
  }
)
AnimatedSlidersIcon.displayName = 'AnimatedSlidersIcon'

export const AnimatedSunIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({
        rotate: [0, 45],
        scale: [1, 1.08, 1],
        transition: ICON_KEYFRAME_TWEEN,
      })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ rotate: 0, scale: 1, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedSunIcon.displayName = 'AnimatedSunIcon'

export const AnimatedMoonIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({
        rotate: [0, -16, 10, -4, 0],
        transition: { duration: 0.48, ease: 'easeInOut' },
      })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ rotate: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedMoonIcon.displayName = 'AnimatedMoonIcon'

export const AnimatedRotateCwIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({ rotate: [0, 180], transition: ICON_SPRING })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ rotate: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full"
        >
          <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedRotateCwIcon.displayName = 'AnimatedRotateCwIcon'

export const AnimatedRotateCcwIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({ rotate: [0, -180], transition: ICON_SPRING })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ rotate: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full"
        >
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedRotateCcwIcon.displayName = 'AnimatedRotateCcwIcon'

export const AnimatedDicesIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({
        rotate: [0, -14, 14, -8, 0],
        y: [0, -2, 0],
        transition: { duration: 0.42, ease: 'easeInOut' },
      })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ rotate: 0, y: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full"
        >
          <rect width="12" height="12" x="2" y="10" rx="2" ry="2" />
          <path d="m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6" />
          <path d="M6 18h.01" />
          <path d="M10 14h.01" />
          <path d="M15 6h.01" />
          <path d="M18 9h.01" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedDicesIcon.displayName = 'AnimatedDicesIcon'

export const AnimatedSparklesIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start('animate')
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start('normal')
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-full"
        >
          <motion.path
            d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
            style={{ originX: '12px', originY: '12px' }}
            animate={controls}
            variants={{
              normal: { scale: 1, rotate: 0 },
              animate: { scale: [1, 1.14, 1], rotate: [0, 12, 0], transition: ICON_KEYFRAME_TWEEN },
            }}
          />
          <motion.path
            d="M20 3v4"
            animate={controls}
            variants={{
              normal: { opacity: 1, scale: 1 },
              animate: { opacity: [1, 0.35, 1], scale: [1, 1.25, 1], transition: { duration: 0.36 } },
            }}
          />
          <motion.path
            d="M22 5h-4"
            animate={controls}
            variants={{
              normal: { opacity: 1, scale: 1 },
              animate: { opacity: [1, 0.35, 1], scale: [1, 1.25, 1], transition: { duration: 0.36 } },
            }}
          />
        </svg>
      </span>
    )
  }
)
AnimatedSparklesIcon.displayName = 'AnimatedSparklesIcon'

export const AnimatedArrowUpRightIcon = forwardRef<AnimatedIconHandle, AnimatedIconProps>(
  ({ className, size = 16, strokeWidth = 2, ...props }, ref) => {
    const controls = useAnimation()
    const prefersReduced = useReducedMotion()

    const startAnimation = useCallback(() => {
      if (prefersReduced) return
      void controls.start({
        x: [0, 2.5, 1.5],
        y: [0, -2.5, -1.5],
        transition: ICON_KEYFRAME_TWEEN,
      })
    }, [controls, prefersReduced])

    const stopAnimation = useCallback(() => {
      void controls.start({ x: 0, y: 0, transition: ICON_SPRING })
    }, [controls])

    useImperativeHandle(ref, () => ({ startAnimation, stopAnimation }), [startAnimation, stopAnimation])

    return (
      <span
        aria-hidden="true"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
        {...props}
      >
        <motion.svg
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          animate={controls}
          className="size-full overflow-visible"
        >
          <path d="M7 7h10v10" />
          <path d="M7 17 17 7" />
        </motion.svg>
      </span>
    )
  }
)
AnimatedArrowUpRightIcon.displayName = 'AnimatedArrowUpRightIcon'
