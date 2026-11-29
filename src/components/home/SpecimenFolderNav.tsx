import { useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import { ArrowUpRightIcon } from 'lucide-react'
import { MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface SpecimenFolderEntry {
  to: '/poses' | '/costumes' | '/portraits'
  title: string
  subtitle: string
  count: string
  dotClass: string
  accentHex: string
  thumbnails: Array<{
    src: string
    alt: string
    contain?: boolean
  }>
}

// 静息态：三张参考卡自然露出纸夹口约 24px，一眼看出夹内有图且绝不遮挡顶部索引耳数字
const CARD_FAN_REST = [
  { x: -16, y: 14, rotate: -6, scale: 0.92 },
  { x: 0, y: 8, rotate: 0, scale: 0.96 },
  { x: 16, y: 14, rotate: 6, scale: 0.92 },
] as const

// 展开态：大幅向上弹出并张开扇面，直接看清三张真实参考图的主体内容
const CARD_FAN_OPEN = [
  { x: -38, y: -44, rotate: -15, scale: 1.04 },
  { x: 0, y: -56, rotate: 0, scale: 1.1 },
  { x: 38, y: -44, rotate: 15, scale: 1.04 },
] as const

export function SpecimenFolderNav({ entries }: { entries: SpecimenFolderEntry[] }) {
  const prefersReduced = useReducedMotion()
  const [openTo, setOpenTo] = useState<string | null>(null)
  const lastSoundAtRef = useRef(0)

  const activate = (to: string, playSound: boolean) => {
    setOpenTo(to)
    if (playSound) {
      const now = performance.now()
      if (now - lastSoundAtRef.current > 90) {
        lastSoundAtRef.current = now
        playBrassDialTick()
      }
    }
  }

  return (
    <nav
      aria-label="三大参考图库入口"
      className="grid grid-cols-3 gap-3 pt-6 sm:gap-4 sm:pt-8"
    >
      {entries.map((folder) => {
        const isOpen = openTo === folder.to
        const thumbs = folder.thumbnails.slice(0, 3)

        return (
          <Link
            key={folder.to}
            to={folder.to}
            onMouseEnter={() => activate(folder.to, true)}
            onMouseLeave={() => setOpenTo((cur) => (cur === folder.to ? null : cur))}
            onFocus={() => activate(folder.to, false)}
            onBlur={() => setOpenTo((cur) => (cur === folder.to ? null : cur))}
            className={cn(
              'group relative block rounded-[14px] outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-4 focus-visible:ring-offset-background',
              isOpen ? 'z-30' : 'z-10'
            )}
          >
            {/* 统一固定舞台高度：顶部 22px 留给索引耳，底边对齐前盖与背板 */}
            <div
              style={{ perspective: '820px' }}
              className="relative h-[138px] w-full sm:h-[148px]"
            >
              {/* 1. 顶部实体索引耳（始终位于背板上方，前盖永不遮挡数字） */}
              <div
                aria-hidden="true"
                className="absolute top-0 left-2 z-10 inline-flex h-[24px] items-center gap-1.5 rounded-t-[8px] border border-b-0 border-border/90 bg-[#E6E0D3] px-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-white/12 dark:bg-[#23211D] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', folder.dotClass)} />
                <span className="font-mono text-xs leading-none font-semibold text-foreground/80 tabular-nums">
                  {folder.count}
                </span>
              </div>

              {/* 2. 档案夹背板（严格从 top-[23px] 到底部 bottom-0） */}
              <div
                aria-hidden="true"
                className="absolute inset-x-0 top-[23px] bottom-0 z-0 rounded-[12px] rounded-tl-[4px] border border-border/90 bg-[#E6E0D3] shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] dark:border-white/12 dark:bg-[#23211D]"
              />

              {/* 3. 夹内 3 张真实标本卡片：悬停时高幅弹出并扇形展开 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-[22px] bottom-2 flex items-start justify-center"
              >
                {thumbs.map((thumb, i) => {
                  const slot = Math.min(i, 2)
                  const target =
                    isOpen && !prefersReduced ? CARD_FAN_OPEN[slot]! : CARD_FAN_REST[slot]!
                  return (
                    <motion.div
                      key={`${folder.to}-${i}`}
                      animate={{
                        x: target.x,
                        y: target.y,
                        rotate: target.rotate,
                        scale: target.scale,
                      }}
                      transition={MOTION_SPRING_TACTILE}
                      style={{ zIndex: isOpen ? (slot === 1 ? 35 : 30 + slot) : slot === 1 ? 15 : 12 }}
                      className="absolute top-0 h-[88px] w-[66px] overflow-hidden rounded-[9px] border border-black/14 bg-white p-[2px] shadow-[0_8px_18px_rgba(18,16,12,0.2)] sm:h-[98px] sm:w-[74px] dark:border-white/18 dark:bg-[#1A1916] dark:shadow-[0_10px_22px_rgba(0,0,0,0.68)]"
                    >
                      <div className="size-full overflow-hidden rounded-[7px] bg-[#F4F1EA] dark:bg-[#141311]">
                        <img
                          src={thumb.src}
                          alt={thumb.alt}
                          loading="lazy"
                          decoding="async"
                          className={cn(
                            'size-full',
                            thumb.contain ? 'object-contain p-0.5' : 'object-cover object-top'
                          )}
                        />
                      </div>
                    </motion.div>
                  )
                })}
              </div>

              {/* 4. 实体档案袋前盖：严丝合缝贴底（bottom-0），悬停时绕底边 3D 向前掀开 */}
              <motion.div
                animate={
                  prefersReduced
                    ? { y: isOpen ? 2 : 0 }
                    : {
                        rotateX: isOpen ? -36 : 0,
                        y: isOpen ? 2 : 0,
                      }
                }
                transition={MOTION_SPRING_TACTILE}
                style={{
                  transformOrigin: '50% 100%',
                  transformStyle: 'preserve-3d',
                }}
                className={cn(
                  'absolute inset-x-0 bottom-0 z-40 flex h-[86px] flex-col justify-between overflow-hidden rounded-[12px] border bg-gradient-to-b from-[#FAF8F2] to-[#EFECE3] p-2.5 transition-[border-color,box-shadow] duration-200 sm:h-[92px] sm:p-3 dark:from-[#262420] dark:to-[#181714]',
                  isOpen
                    ? 'border-[#C79326]/80 shadow-[0_16px_28px_-10px_rgba(18,16,12,0.28)] dark:border-[#E5A918]/60 dark:shadow-[0_18px_30px_-8px_rgba(0,0,0,0.78)]'
                    : 'border-border/90 shadow-[0_6px_14px_-8px_rgba(18,16,12,0.16)] dark:border-white/12'
                )}
              >
                {/* 前盖顶缘纸脊高光 */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-px bg-white/90 dark:bg-white/15"
                />

                <div className="flex items-center justify-between gap-1.5">
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: folder.accentHex }}
                    className="h-[3px] w-5 rounded-full opacity-85"
                  />
                  <ArrowUpRightIcon className="size-3.5 text-muted-foreground transition-transform duration-200 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                </div>

                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold tracking-tight text-foreground sm:text-sm">
                    {folder.title}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    {folder.subtitle}
                  </div>
                </div>
              </motion.div>
            </div>
          </Link>
        )
      })}
    </nav>
  )
}
