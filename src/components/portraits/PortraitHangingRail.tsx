import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { motion, useMotionValue, useReducedMotion, useSpring } from 'motion/react'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FlameIcon,
  PlusIcon,
  RotateCwIcon,
  ShuffleIcon,
  ZoomInIcon,
} from 'lucide-react'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { PortraitItem } from '@/types/gallery'

export interface PortraitHangingRailProps {
  items: PortraitItem[]
  isPicked: (item: PortraitItem) => boolean
  onTogglePick: (item: PortraitItem) => void
  onOpenViewer: (filteredIndex: number) => void
}

const STRING_SLOT_COUNT = 7
// 轻微自然静息倾角，模拟真实晾片夹夹住相纸后的有机错落感
const REST_TILTS = [-2.2, 1.4, -1.1, 0.8, -1.6, 1.8, -1.2] as const

interface HangingCardItemProps {
  item: PortraitItem
  sagOffset: number
  restTilt: number
  picked: boolean
  flipped: boolean
  prefersReduced: boolean
  onFocusMeta: () => void
  onToggleFlip: () => void
  onTogglePick: () => void
  onOpenViewer: () => void
}

function HangingPortraitCard({
  item,
  sagOffset,
  restTilt,
  picked,
  flipped,
  prefersReduced,
  onFocusMeta,
  onToggleFlip,
  onTogglePick,
  onOpenViewer,
}: HangingCardItemProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const resetTimerRef = useRef<number | null>(null)
  const lastKickAtRef = useRef(0)

  const targetAngle = useMotionValue(prefersReduced ? 0 : restTilt)
  const swingAngle = useSpring(targetAngle, {
    stiffness: 105,
    damping: 7,
    mass: 1.1,
  })

  useEffect(() => {
    targetAngle.set(prefersReduced ? 0 : restTilt)
  }, [prefersReduced, restTilt, targetAngle])

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  const kickPendulum = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (prefersReduced || e.pointerType !== 'mouse') return
    const now = performance.now()
    if (now - lastKickAtRef.current < 150) return
    lastKickAtRef.current = now

    const el = cardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width)
    const impulse = relX < 0.5 ? 7.5 : -7.5
    targetAngle.set(restTilt + impulse)
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current)
    }
    resetTimerRef.current = window.setTimeout(() => {
      targetAngle.set(restTilt)
      resetTimerRef.current = null
    }, 115)
  }

  const label = item.发型名称 || item.标题

  return (
    <motion.div
      ref={cardRef}
      style={{
        marginTop: sagOffset,
        rotate: prefersReduced ? 0 : swingAngle,
        transformOrigin: '50% 4px',
      }}
      onPointerEnter={(e) => {
        onFocusMeta()
        kickPendulum(e)
      }}
      onFocus={onFocusMeta}
      className="relative flex w-[144px] shrink-0 flex-col items-center sm:w-[156px]"
    >
      {/* 夹在弧形麻绳上的实体木/黄铜晾片夹 */}
      <div
        aria-hidden="true"
        className="relative z-20 -mb-2.5 flex flex-col items-center"
      >
        <span
          className={cn(
            'flex h-7 w-3.5 flex-col items-center justify-between rounded-[3px] border py-1 shadow-[0_4px_8px_rgba(0,0,0,0.45)] transition-colors',
            picked
              ? 'border-[#8D1D0B] bg-gradient-to-b from-[#E54B30] to-[#B62710]'
              : 'border-[#735A24] bg-gradient-to-b from-[#EED286] via-[#C79326] to-[#8C6416]'
          )}
        >
          <span className="h-[1.5px] w-2 rounded-full bg-black/35" />
          <span className="h-1 w-2.5 rounded-full bg-[#191714]/70" />
        </span>
      </div>

      {/* 3D 可翻转暗房白边印相卡（Polaroid / Contact Print 质感） */}
      <div style={{ perspective: '960px' }} className="w-full">
        <motion.div
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={
            prefersReduced
              ? { duration: 0.01 }
              : { duration: 0.42, ease: MOTION_EASE_OUT }
          }
          style={{ transformStyle: 'preserve-3d' }}
          className="relative w-full"
        >
          {/* 正面：暖和纸宽白边印相相纸 */}
          <div
            style={{ backfaceVisibility: 'hidden', WebkitBackfaceVisibility: 'hidden' }}
            className={cn(
              'group relative overflow-hidden rounded-[6px] border bg-[#FAF7F0] p-2 pb-2.5 text-[#141311] shadow-[0_18px_34px_-10px_rgba(0,0,0,0.65)] transition-[border-color,box-shadow] duration-200',
              picked
                ? 'border-[#D9381E] ring-2 ring-[#D9381E]/55'
                : 'border-[#E6DFD0] hover:border-[#E5A918]/85',
              flipped && 'pointer-events-none'
            )}
          >
            <div className="relative aspect-[4/5] w-full overflow-hidden rounded-[3px] bg-[#E8E3D8]">
              <button
                type="button"
                aria-label={`翻转查看人像属性：${label}`}
                onClick={() => {
                  playBrassDialTick()
                  onToggleFlip()
                }}
                className="block size-full cursor-pointer overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-[#141311] focus-visible:ring-inset"
              >
                <img
                  src={referenceImageUrl(item.缩略图)}
                  alt={item.标题}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover object-top transition-transform duration-240 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none"
                />
              </button>

              {/* 左上角翻面提示 */}
              <button
                type="button"
                aria-label="翻转查看背面暗房印记"
                onClick={(e) => {
                  e.stopPropagation()
                  playBrassDialTick()
                  onToggleFlip()
                }}
                className="absolute top-1.5 left-1.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 active:scale-[0.94]"
              >
                <span className="ks-liquid-glass-dark flex size-7 items-center justify-center rounded-full">
                  <RotateCwIcon className="size-3" />
                </span>
              </button>

              {/* 右上角锁入配方 */}
              <button
                type="button"
                aria-label={picked ? '从配方移除' : '加入角色配方'}
                onClick={(e) => {
                  e.stopPropagation()
                  playInkStamp()
                  onTogglePick()
                }}
                className="absolute top-1.5 right-1.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 active:scale-[0.94]"
              >
                <span
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full transition-colors',
                    picked
                      ? 'bg-[#C42F16] text-white shadow-xs ring-2 ring-[#FAF7F0]'
                      : 'ks-liquid-glass-dark hover:bg-[#C42F16]'
                  )}
                >
                  {picked ? (
                    <CheckIcon className="size-3.5 stroke-[2.5]" />
                  ) : (
                    <PlusIcon className="size-3.5" />
                  )}
                </span>
              </button>
            </div>

            {/* 印相纸底边宽留白铭文 */}
            <div className="mt-2 flex items-center justify-between gap-1 px-0.5">
              <span className="truncate text-xs font-semibold tracking-tight text-[#1A1815]">
                {label}
              </span>
              {picked ? (
                <span className="shrink-0 font-mono text-xs font-semibold text-[#C42F16]">
                  已选
                </span>
              ) : item.热门 ? (
                <FlameIcon className="size-3 shrink-0 text-[#D9381E]" />
              ) : (
                <span className="shrink-0 font-mono text-xs text-[#6E675C] tabular-nums">
                  {item.发长 || '人像'}
                </span>
              )}
            </div>
          </div>

          {/* 背面：暗房底片档案背面 */}
          <div
            style={{
              backfaceVisibility: 'hidden',
              WebkitBackfaceVisibility: 'hidden',
              transform: 'rotateY(180deg)',
            }}
            className={cn(
              'absolute inset-0 flex flex-col justify-between rounded-[6px] border bg-[#F5F1E6] p-3 text-[#141311] shadow-[0_18px_34px_-10px_rgba(0,0,0,0.72)]',
              picked ? 'border-[#C42F16] ring-2 ring-[#C42F16]/45' : 'border-[#C79326]/70',
              !flipped && 'pointer-events-none'
            )}
          >
            <div className="flex items-center justify-between gap-1 border-b border-black/10 pb-1.5">
              <span className="font-mono text-xs text-[#6E675C] tabular-nums">
                NO.{item.id}
              </span>
              <button
                type="button"
                aria-label="翻回相纸正面"
                onClick={() => {
                  playBrassDialTick()
                  onToggleFlip()
                }}
                className="flex size-6.5 cursor-pointer items-center justify-center rounded-full border border-black/15 bg-white text-[#141311] transition-colors hover:bg-[#EAE4D7]"
              >
                <RotateCwIcon className="size-3" />
              </button>
            </div>

            <div className="my-1.5 space-y-2">
              <div className="line-clamp-2 text-xs leading-snug font-semibold text-[#141311]">
                {label}
              </div>
              <div className="flex flex-wrap gap-1">
                {item.分区 && (
                  <span className="rounded-sm border border-black/12 bg-white px-1.5 py-0.5 text-xs text-[#524C42]">
                    {item.分区}
                  </span>
                )}
                {item.发长 && (
                  <span className="rounded-sm border border-black/12 bg-white px-1.5 py-0.5 text-xs text-[#524C42]">
                    {item.发长}
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onOpenViewer}
                className="inline-flex h-7.5 w-full cursor-pointer items-center justify-center gap-1 rounded-full border border-black/15 bg-white text-xs font-medium text-[#141311] transition-colors hover:bg-[#EAE4D7]"
              >
                <ZoomInIcon className="size-3" />
                <span>查看大图</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playInkStamp()
                  onTogglePick()
                }}
                className={cn(
                  'inline-flex h-7.5 w-full cursor-pointer items-center justify-center gap-1 rounded-full text-xs font-semibold transition-opacity hover:opacity-90',
                  picked ? 'bg-[#C42F16] text-white' : 'bg-[#141311] text-[#FAF7F0]'
                )}
              >
                {picked ? '已锁入配方' : '锁入配方'}
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </motion.div>
  )
}

export function PortraitHangingRail({
  items,
  isPicked,
  onTogglePick,
  onOpenViewer,
}: PortraitHangingRailProps) {
  const prefersReduced = Boolean(useReducedMotion())
  const scrollRef = useRef<HTMLDivElement>(null)
  const [batch, setBatch] = useState(0)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({})

  const entries = useMemo(() => {
    if (items.length === 0) return []
    const count = Math.min(STRING_SLOT_COUNT, items.length)
    const stride = items.length > count ? Math.max(1, Math.floor(items.length / count)) : 1
    const offset = (batch * 5) % items.length
    const out: Array<{ item: PortraitItem; originalIndex: number }> = []
    const seen = new Set<string>()
    for (let i = 0; i < count; i++) {
      const idx = (offset + i * stride) % items.length
      const item = items[idx]!
      if (seen.has(item.id)) continue
      seen.add(item.id)
      out.push({ item, originalIndex: idx })
    }
    return out
  }, [items, batch])

  if (entries.length < 3) return null

  const activeEntry = entries.find((e) => e.item.id === activeId) ?? entries[0]!
  const hasAnyFlipped = entries.some((e) => flippedIds[e.item.id])

  const scrollLine = (dir: -1 | 1) => {
    const el = scrollRef.current
    if (!el) return
    playBrassDialTick()
    el.scrollBy({ left: dir * 340, behavior: prefersReduced ? 'auto' : 'smooth' })
  }

  return (
    <section
      aria-label="暗房弧线晾片人像带"
      className="ks-obsidian-stage relative overflow-hidden rounded-[20px] px-4 pt-3.5 pb-5 text-[#F5F1E8] sm:px-5"
    >
      {/* 暗房顶部微弱暖琥珀安全灯晕（克制暗金，无霓虹） */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-28"
        style={{
          background:
            'radial-gradient(62% 100% at 50% 0%, rgba(229, 169, 24, 0.12) 0%, rgba(217, 56, 30, 0.05) 48%, transparent 100%)',
        }}
      />

      {/* 头部左操右态：左放标题与换一批/翻正，右放当前暗房印相信息 */}
      <div className="relative z-10 mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-[#FAF7F0]">
            暗房晾片弧绳
          </h2>
          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setBatch((b) => b + 1)
              setFlippedIds({})
              setActiveId(null)
              scrollRef.current?.scrollTo({ left: 0, behavior: prefersReduced ? 'auto' : 'smooth' })
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-xs font-medium text-[#FAF7F0] transition-[transform,background-color] duration-150 hover:bg-white/14 active:scale-[0.97]"
          >
            <ShuffleIcon className="size-3" />
            <span>换一批</span>
          </button>
          {hasAnyFlipped && (
            <button
              type="button"
              onClick={() => {
                playBrassDialTick()
                setFlippedIds({})
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-xs font-medium text-[#F5C443] transition-colors hover:bg-white/14"
            >
              <RotateCwIcon className="size-3" />
              <span>全部翻正</span>
            </button>
          )}
          <div className="hidden items-center gap-1 sm:inline-flex">
            <button
              type="button"
              aria-label="向左查看晾片绳"
              onClick={() => scrollLine(-1)}
              className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/8 text-[#FAF7F0] transition-[transform,background-color] duration-150 hover:bg-white/14 active:scale-[0.95]"
            >
              <ChevronLeftIcon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="向右查看晾片绳"
              onClick={() => scrollLine(1)}
              className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/8 text-[#FAF7F0] transition-[transform,background-color] duration-150 hover:bg-white/14 active:scale-[0.95]"
            >
              <ChevronRightIcon className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-2 text-xs text-[#A6A199]">
          <span className="max-w-[180px] truncate font-medium text-[#F5C443] sm:max-w-[260px]">
            {activeEntry.item.发型名称 || activeEntry.item.标题}
          </span>
          <span aria-hidden="true" className="text-white/25">
            /
          </span>
          <span className="shrink-0">
            {[activeEntry.item.分区, activeEntry.item.发长].filter(Boolean).join(' · ') || '轻扫摆动 · 点击翻面'}
          </span>
        </div>
      </div>

      {/* 自然垂坠的弧形麻绳 + 白边相纸晾晒轨道 */}
      <div className="relative z-10">
        <div
          ref={scrollRef}
          className="scrollbar-none -mx-1 overflow-x-auto pb-4"
        >
          <div className="relative mx-auto w-max px-5 pt-2">
            {/* 二次贝塞尔垂坠麻绳（两端黄铜墙钉固定，中间自然下垂 24px） */}
            <svg
              viewBox="0 0 1000 56"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[56px] w-full overflow-visible"
            >
              {/* 麻绳柔影 */}
              <path
                d="M 6 12 Q 500 62 994 12"
                fill="none"
                stroke="rgba(0, 0, 0, 0.55)"
                strokeWidth="3"
                transform="translate(0, 4)"
              />
              {/* 暗金编织麻绳本体 */}
              <path
                d="M 6 12 Q 500 62 994 12"
                fill="none"
                stroke="#C9B07A"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              {/* 左右两侧黄铜墙钉 */}
              <circle cx="8" cy="12" r="4.5" fill="#E5A918" stroke="#5A4210" strokeWidth="1.5" />
              <circle cx="992" cy="12" r="4.5" fill="#E5A918" stroke="#5A4210" strokeWidth="1.5" />
            </svg>

            <div className="relative z-10 flex items-start gap-4 sm:gap-5">
              {entries.map(({ item, originalIndex }, idx) => {
                // 沿二次贝塞尔曲线 Q(t) = (1-t)^2*12 + 2(1-t)t*62 + t^2*12 精准定位每个黄铜夹高度
                const t = entries.length > 1 ? (idx + 0.5) / entries.length : 0.5
                const ropeY = (1 - t) * (1 - t) * 12 + 2 * (1 - t) * t * 62 + t * t * 12
                const sagOffset = Math.max(4, Math.round(ropeY - 12))

                return (
                  <HangingPortraitCard
                    key={item.id}
                    item={item}
                    sagOffset={sagOffset}
                    restTilt={REST_TILTS[idx % REST_TILTS.length]!}
                    picked={isPicked(item)}
                    flipped={Boolean(flippedIds[item.id])}
                    prefersReduced={prefersReduced}
                    onFocusMeta={() => setActiveId(item.id)}
                    onToggleFlip={() =>
                      setFlippedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    onTogglePick={() => onTogglePick(item)}
                    onOpenViewer={() => onOpenViewer(originalIndex)}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
