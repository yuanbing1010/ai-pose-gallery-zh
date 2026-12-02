import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { InboxIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { EditorialTextEffect } from '@/components/motion/SignatureBlocks'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'

export function EmptyState({
  icon: Icon = InboxIcon,
  title,
  description,
  action,
}: {
  icon?: LucideIcon
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
      className="ed-mat flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-[22px] px-6 py-14 text-center"
    >
      <div className="ed-oval-stamp text-muted-foreground">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-[#D9381E]" />
        <span>ARCHIVE · EMPTY</span>
      </div>
      <div className="ed-display-serif flex items-center justify-center gap-2.5 text-xl text-foreground sm:text-2xl">
        <Icon className="size-4.5 shrink-0 text-[var(--skin-accent)]" />
        <EditorialTextEffect text={title} stagger={0.02} />
      </div>
      {description && (
        <p className="ed-editorial-prose max-w-md text-xs text-muted-foreground sm:text-sm">
          {description}
        </p>
      )}
      {action && <div className="pt-1.5">{action}</div>}
    </motion.div>
  )
}
