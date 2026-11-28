import { useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { CheckIcon, PlusIcon, RotateCwIcon } from 'lucide-react'
import type { CardAccent } from '@/lib/cardAccents'
import { MOTION_EASE_OUT, prefersReducedMotionNow } from '@/lib/motionTokens'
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

const MAX_TILT_DEG = 5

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
  const tiltShellRef = useRef<HTMLDivElement | null>(null)
  const rimRef = useRef<HTMLSpanElement | null>(null)

  // 翻面时归零 3D 指针倾斜与金箔边棱，避免与 rotateY(180deg) 叠加产生视觉漂移
  useEffect(() => {
    if (flipped) {
      if (tiltShellRef.current) {
        tiltShellRef.current.style.transform = 'rotateX(0deg) rotateY(0deg)'
      }
      if (rimRef.current) {
        rimRef.current.style.opacity = '0'
      }
    }
  }, [flipped])

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (flipped || e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
    const shell = tiltShellRef.current
    if (!shell) return
    const rect = shell.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const px = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
    const py = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100))
    const rx = -((py / 100) * 2 - 1) * MAX_TILT_DEG
    const ry = ((px / 100) * 2 - 1) * MAX_TILT_DEG

    // 作用域隔离：仅写入当前卡片外壳与边棱节点，严禁写到列表祖先，避免整棵 DOM 子树样式重算
    shell.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`
    if (rimRef.current) {
      rimRef.current.style.setProperty('--lx', `${px.toFixed(1)}%`)
      rimRef.current.style.setProperty('--ly', `${py.toFixed(1)}%`)
      rimRef.current.style.opacity = '1'
    }
  }

  const handlePointerLeave = () => {
    if (tiltShellRef.current) {
      tiltShellRef.current.style.transform = 'rotateX(0deg) rotateY(0deg)'
    }
    if (rimRef.current) {
      rimRef.current.style.opacity = '0'
    }
  }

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
    <div
      style={{ '--enter-index': index, perspective: '960px' } as CSSProperties}
      className="md-tile-enter group break-inside-avoid select-none"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      {/* 3D 指针微倾外壳（与内部 180° 翻转层解耦） */}
      <div
        ref={tiltShellRef}
        style={{
          transformStyle: 'preserve-3d',
          transform: 'rotateX(0deg) rotateY(0deg)',
        }}
        className={cn(
          'relative rounded-[14px] transition-[transform,box-shadow] duration-220 ease-[var(--ease-out)] motion-reduce:transition-none',
          'group-hover:shadow-[0_14px_30px_-12px_rgba(20,18,14,0.18)] dark:group-hover:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.62)]'
        )}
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
            {/* 指针驱动暖金箔镜面边棱（mask-composite: exclude 仅在 1.5px 边线显影，零蓝紫光晕） */}
            <span
              ref={rimRef}
              aria-hidden="true"
              style={{
                padding: '1.5px',
                background:
                  'radial-gradient(150px circle at var(--lx, 50%) var(--ly, 50%), rgba(229, 169, 24, 0.72), rgba(217, 56, 30, 0.26) 46%, transparent 74%)',
                WebkitMask: 'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
                WebkitMaskComposite: 'xor',
                maskComposite: 'exclude',
              }}
              className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] opacity-0 transition-opacity duration-200 motion-reduce:hidden"
            />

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
                    onClick={(e) => {
                      e.stopPropagation()
                      handleFlip()
                    }}
                    className="pointer-events-auto flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:size-7.5"
                  >
                    <span className="ks-liquid-glass-dark flex size-8 items-center justify-center rounded-full transition-colors hover:bg-[#151412] sm:size-7.5">
                      <RotateCwIcon className="size-3.5" />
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
                onClick={(e) => {
                  e.stopPropagation()
                  handleFlip()
                }}
                className="cursor-pointer rounded-full border border-border bg-muted p-1.5 text-foreground transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-primary hover:text-primary-foreground active:scale-[0.96]"
              >
                <RotateCwIcon className="size-3.5" />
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
      </div>
    </div>
  )
}
