import { useRef, type CSSProperties, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { CheckIcon, PlusIcon } from 'lucide-react'
import {
  AnimatedRotateCwIcon,
  type AnimatedIconHandle,
} from '@/components/motion/AnimatedLucideIcons'
import { SpringTiltCard } from '@/components/motion/TactileMotion'
import type { CardAccent } from '@/lib/cardAccents'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface GalleryHoloCardProps {
  title: string
  index?: number
  picked: boolean
  flipped: boolean
  hideFlip?: boolean
  accent: CardAccent
  onFlipToggle: () => void
  onPickToggle: () => void
  onOpenViewer: () => void
  flipAriaLabel?: string
  media: ReactNode
  backMedia: ReactNode
  backExtra?: ReactNode
}

export function GalleryHoloCard({
  title,
  index = 0,
  picked,
  flipped,
  hideFlip = false,
  accent,
  onFlipToggle,
  onPickToggle,
  onOpenViewer,
  flipAriaLabel = '翻转查看背面',
  media,
  backMedia,
  backExtra,
}: GalleryHoloCardProps) {
  const frontFlipIconRef = useRef<AnimatedIconHandle | null>(null)
  const backFlipIconRef = useRef<AnimatedIconHandle | null>(null)

  const handleFlip = () => {
    playBrassDialTick()
    onFlipToggle()
  }

  const handlePick = () => {
    if (!picked) {
      playInkStamp()
    }
    onPickToggle()
  }

  return (
    <SpringTiltCard
      disabled={flipped}
      maxTilt={6.5}
      style={{ '--enter-index': index } as CSSProperties}
      className="md-tile-enter group break-inside-avoid select-none"
    >
      <div
        style={{
          transformStyle: 'preserve-3d',
          transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)',
        }}
        className="relative transition-transform duration-360 ease-[var(--ease-out)] motion-reduce:transition-none"
      >
        {/* 3D 翻转物理厚度卡边（仅在翻面倾斜视角下显现，营造烫金标本厚卡手感） */}
        <span
          aria-hidden="true"
          style={{ transform: 'translateZ(-1.5px)' }}
          className="pointer-events-none absolute inset-0 rounded-[14px] border border-[#E5A918]/35 bg-[#E6E0D3] dark:border-[#E5A918]/28 dark:bg-[#24211C]"
        />
        <span
          aria-hidden="true"
          style={{ transform: 'translateZ(-3px)' }}
          className="pointer-events-none absolute inset-0 rounded-[14px] border border-[#C42F16]/25 bg-[#D8D0C0] dark:border-[#E5A918]/20 dark:bg-[#191714]"
        />

        {/* 正面 */}
        <div
          style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
          className={cn(
            'relative flex flex-col overflow-hidden rounded-[14px] border bg-card transition-[border-color] duration-200',
            picked
              ? 'border-[#C42F16] ring-2 ring-[#C42F16]/25'
              : 'border-border/85 group-hover:border-foreground/25',
            flipped && 'pointer-events-none'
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

            {/* 渐进披露光学液态玻璃悬浮按钮 */}
            <div
              className={cn(
                'pointer-events-none absolute inset-x-1 top-1 z-10 flex items-center gap-1 transition-opacity duration-180 sm:inset-x-2 sm:top-2 sm:gap-1.5',
                hideFlip ? 'justify-end' : 'justify-between',
                picked ? 'opacity-100' : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
              )}
            >
              {!hideFlip && (
                <button
                  type="button"
                  aria-label={flipAriaLabel}
                  title={flipAriaLabel}
                  onPointerEnter={() => frontFlipIconRef.current?.startAnimation()}
                  onPointerLeave={() => frontFlipIconRef.current?.stopAnimation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    frontFlipIconRef.current?.startAnimation()
                    handleFlip()
                  }}
                  className="pointer-events-auto flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:size-7.5"
                >
                  <span className="ks-liquid-glass-dark flex size-8 items-center justify-center rounded-full transition-colors hover:bg-[#151412] sm:size-7.5">
                    <AnimatedRotateCwIcon ref={frontFlipIconRef} className="size-3.5" size={14} />
                  </span>
                </button>
              )}

                <button
                  type="button"
                  aria-label={picked ? '从配方移除' : '加入角色配方'}
                  title={picked ? '已锁入配方（点击移除）' : '加入角色配方'}
                  onClick={(e) => {
                    e.stopPropagation()
                    handlePick()
                  }}
                  className="pointer-events-auto flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:size-7.5"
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
                {picked && (
                  <span className="shrink-0 font-mono text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                    已选
                  </span>
                )}
              </div>
            </button>
          </div>

          {/* 背面（按需翻转展示深度骨骼图与锁入操作） */}
          <div
            style={{
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              transform: 'rotateY(180deg) translateZ(3.5px)',
            }}
            className={cn(
              'absolute inset-0 flex flex-col justify-between overflow-hidden rounded-[14px] border bg-card p-3 text-foreground',
              picked ? 'border-[#C42F16] ring-2 ring-[#C42F16]/25' : 'border-border/90',
              !flipped && 'pointer-events-none'
            )}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">背面视图</span>
              <button
                type="button"
                aria-label="翻回正面"
                onPointerEnter={() => backFlipIconRef.current?.startAnimation()}
                onPointerLeave={() => backFlipIconRef.current?.stopAnimation()}
                onClick={(e) => {
                  e.stopPropagation()
                  backFlipIconRef.current?.startAnimation()
                  handleFlip()
                }}
                className="cursor-pointer rounded-full border border-border bg-muted p-1.5 text-foreground transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-primary hover:text-primary-foreground active:scale-[0.96]"
              >
                <AnimatedRotateCwIcon ref={backFlipIconRef} className="size-3.5" size={14} />
              </button>
            </div>

            <div className="my-2 flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-hidden">
              {flipped ? backMedia : null}
            </div>

            {backExtra && <div className="mb-2">{backExtra}</div>}

            <div className="space-y-1.5">
              <div className="truncate text-center text-xs font-semibold">{title}</div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handlePick()
                }}
                className={cn(
                  'w-full cursor-pointer rounded-full py-1.5 text-xs font-semibold transition-[transform,background-color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                  picked
                    ? 'bg-[#C42F16] text-white'
                    : 'bg-primary text-primary-foreground hover:opacity-90'
                )}
              >
                {picked ? '已锁入配方' : '锁入配方'}
              </button>
            </div>
          </div>
      </div>
    </SpringTiltCard>
  )
}
