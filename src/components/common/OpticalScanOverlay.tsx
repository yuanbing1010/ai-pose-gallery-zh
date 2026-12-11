import { motion, useReducedMotion } from 'motion/react'
import { MOTION_EASE_IN_OUT } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

/**
 * 全站统一的光学扫描光带（用于逆向拆图、图片精修、活字排版等所有原图处理态），
 * 保留原图清晰可见，以暖金至朱砂红的往复扫描光带统一传达处理进度。
 */
export function OpticalScanOverlay({
  active,
  className,
}: {
  active: boolean
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  if (!active) return null

  return (
    <div
      aria-hidden="true"
      className={cn('pointer-events-none absolute inset-0 z-20 overflow-hidden', className)}
    >
      {prefersReduced ? (
        <motion.div
          initial={{ opacity: 0.6 }}
          animate={{ opacity: [0.6, 1, 0.6] }}
          transition={{ duration: 2.4, repeat: Infinity, ease: MOTION_EASE_IN_OUT }}
          className="absolute inset-0 rounded-[inherit] border-2 border-[#C47F0E]/85 shadow-[inset_0_0_0_1px_rgba(217,56,30,0.32)] dark:border-[#F5C443]/85"
        />
      ) : (
        <motion.div
          initial={{ y: '-100%' }}
          animate={{ y: '0%' }}
          transition={{
            duration: 2.1,
            repeat: Infinity,
            repeatType: 'reverse',
            ease: MOTION_EASE_IN_OUT,
          }}
          className="absolute inset-0 flex flex-col justify-end"
        >
          <div className="h-20 w-full bg-gradient-to-b from-transparent via-[#E5A918]/28 to-[#E5A918]/12" />
          <div className="h-[2.5px] w-full bg-gradient-to-r from-[#E5A918] via-[#FFF4D2] to-[#D9381E] shadow-[0_0_16px_rgba(229,169,24,0.9)]" />
        </motion.div>
      )}
    </div>
  )
}
