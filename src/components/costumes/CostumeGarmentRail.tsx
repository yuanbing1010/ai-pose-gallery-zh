import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  ShuffleIcon,
} from 'lucide-react'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { HOVER_EXIT_GRACE_MS, MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CostumeItem } from '@/types/gallery'

export interface CostumeGarmentRailProps {
  items: CostumeItem[]
  isPicked: (item: CostumeItem) => boolean
  onTogglePick: (item: CostumeItem) => void
  onOpenViewer: (filteredIndex: number) => void
}

const RAIL_SLOT_COUNT = 14

const RACK_SPRING = {
  type: 'spring' as const,
  stiffness: 310,
  damping: 27,
  mass: 0.9,
}

export function CostumeGarmentRail({
  items,
  isPicked,
  onTogglePick,
  onOpenViewer,
}: CostumeGarmentRailProps) {
  const prefersReduced = useReducedMotion()
  const scrollRef = useRef<HTMLDivElement>(null)
  const lastSoundAtRef = useRef(0)
  const leaveTimerRef = useRef<number | null>(null)
  const [batch, setBatch] = useState(0)
  const [activeKey, setActiveKey] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current !== null) {
        window.clearTimeout(leaveTimerRef.current)
      }
    }
  }, [])

  const railEntries = useMemo(() => {
    if (items.length === 0) return []
    const count = Math.min(RAIL_SLOT_COUNT, items.length)
    const stride = items.length > count ? Math.max(1, Math.floor(items.length / count)) : 1
    const offset = (batch * 7) % items.length
    const out: Array<{ item: CostumeItem; originalIndex: number }> = []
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

  const focusItem = useCallback((id: string, playTick = true) => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    setActiveKey((prev) => {
      if (prev === id) return prev
      if (playTick) {
        const now = performance.now()
        if (now - lastSoundAtRef.current > 85) {
          lastSoundAtRef.current = now
          playBrassDialTick()
        }
      }
      return id
    })
  }, [])

  if (railEntries.length < 3) return null

  const activeIndex = activeKey ? railEntries.findIndex((e) => e.item.id === activeKey) : -1
  const hasActive = activeIndex !== -1
  const activeEntry = hasActive ? railEntries[activeIndex]! : railEntries[0]!

  const scrollRail = (dir: -1 | 1) => {
    const el = scrollRef.current
    if (!el) return
    playBrassDialTick()
    el.scrollBy({ left: dir * 320, behavior: prefersReduced ? 'auto' : 'smooth' })
  }

  return (
    <section
      aria-label="拉丝金属侧挂挑衣杆"
      className="ed-mat relative overflow-hidden rounded-[20px] border border-border/85 px-4 pt-3.5 pb-4 sm:px-5"
    >
      {/* 头部左操右态：左放标题与换一批/翻页，右放当前翻正服装名称与提示 */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            精品挑衣挂杆
          </h2>
          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setBatch((b) => b + 1)
              setActiveKey(null)
              scrollRef.current?.scrollTo({ left: 0, behavior: prefersReduced ? 'auto' : 'smooth' })
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-muted/60 active:scale-[0.97]"
          >
            <ShuffleIcon className="size-3" />
            <span>换一批</span>
          </button>
          <div className="hidden items-center gap-1 sm:inline-flex">
            <button
              type="button"
              aria-label="向左滑动挂衣杆"
              onClick={() => scrollRail(-1)}
              className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-[transform,background-color] duration-150 hover:bg-muted/70 active:scale-[0.95]"
            >
              <ChevronLeftIcon className="size-3.5" />
            </button>
            <button
              type="button"
              aria-label="向右滑动挂衣杆"
              onClick={() => scrollRail(1)}
              className="flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground transition-[transform,background-color] duration-150 hover:bg-muted/70 active:scale-[0.95]"
            >
              <ChevronRightIcon className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {hasActive ? (
            <>
              <span className="max-w-[200px] truncate font-medium text-foreground sm:max-w-[280px]">
                {activeEntry.item.服装名称}
              </span>
              <span aria-hidden="true" className="text-border">
                /
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums">
                {activeEntry.item.分类 || '穿搭参考'}
              </span>
            </>
          ) : (
            <span>悬停或轻点衣架，将衣物转正并顺手推开两旁</span>
          )}
        </div>
      </div>

      {/* 实体拉丝金属横杆与 3D 侧挂衣架舞台 */}
      <div
        className="relative"
        onPointerEnter={() => {
          if (leaveTimerRef.current !== null) {
            window.clearTimeout(leaveTimerRef.current)
            leaveTimerRef.current = null
          }
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== 'mouse') return
          if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current)
          leaveTimerRef.current = window.setTimeout(() => {
            setActiveKey(null)
            leaveTimerRef.current = null
          }, HOVER_EXIT_GRACE_MS)
        }}
      >
        {/* 拉丝香槟金属圆杆 + 两侧车削端帽 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-[14px] z-10 flex items-center"
        >
          <span className="h-4.5 w-2.5 shrink-0 rounded-l-full border border-[#8E7743]/55 bg-gradient-to-b from-[#F3ECDA] via-[#B49A60] to-[#6E5B32] shadow-xs dark:from-[#5D533E] dark:via-[#3A3427] dark:to-[#1E1B15]" />
          <div
            className="h-[9px] flex-1 shadow-[0_6px_14px_rgba(20,18,14,0.18)] dark:shadow-[0_6px_16px_rgba(0,0,0,0.6)]"
            style={{
              background:
                'linear-gradient(180deg, #FCF9F2 0%, #DFD6C0 30%, #8E826B 68%, #D4CAB3 100%)',
            }}
          />
          <span className="h-4.5 w-2.5 shrink-0 rounded-r-full border border-[#8E7743]/55 bg-gradient-to-b from-[#F3ECDA] via-[#B49A60] to-[#6E5B32] shadow-xs dark:from-[#5D533E] dark:via-[#3A3427] dark:to-[#1E1B15]" />
        </div>

        {/* 密集侧挂轨道：两侧与底部留足推开与悬停放大缓冲空间，确保衣物翻正不被裁剪 */}
        <div
          ref={scrollRef}
          className="scrollbar-none -mx-1 overflow-x-auto pt-0.5 pb-8"
        >
          <div className="mx-auto flex w-max items-start px-14 sm:px-20">
          {railEntries.map(({ item, originalIndex }, idx) => {
            const picked = isPicked(item)
            const isFocused = hasActive && idx === activeIndex
            const isLeft = hasActive && idx < activeIndex
            const isRight = hasActive && idx > activeIndex
            const useContain = isContainCostumeSource(item.source) && item.source !== 'shisei'
            const isOutfitDb = item.source === 'outfit-db'

            // 核心挑衣物理：所有衣物始终保持同一侧挂朝向（+54°/+60°）；选中件 0° 摆正，左右两旁顺手向两侧推开让位
            const targetX = isFocused ? 0 : isLeft ? -58 : isRight ? 58 : 0
            const targetRotateY = prefersReduced
              ? 0
              : isFocused
                ? 0
                : hasActive
                  ? 60
                  : 54
            const targetScale = isFocused ? 1.07 : hasActive ? 0.94 : 0.98
            const targetY = isFocused ? 8 : 0
            const zIndex = isFocused ? 50 : 10 + idx

            return (
              <div
                key={item.id}
                style={{ zIndex }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') focusItem(item.id, true)
                }}
                onFocus={() => focusItem(item.id, false)}
                className="relative flex h-[312px] w-[62px] shrink-0 justify-center sm:h-[354px] sm:w-[74px]"
              >
                {/* 挂环滑块 + 3D 旋转衣架本体 */}
                <motion.div
                  animate={{ x: targetX, y: targetY }}
                  transition={prefersReduced ? { duration: 0.01 } : RACK_SPRING}
                  style={{ perspective: '1080px' }}
                  className="relative flex w-[148px] shrink-0 flex-col items-center sm:w-[168px]"
                >
                  {/* 紧扣横杆并随衣物左右滑动的金属挂钩圆环 */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      'relative z-30 mt-[10px] h-3.5 w-3.5 shrink-0 rounded-full border-[2.5px] shadow-xs transition-colors duration-200',
                      picked
                        ? 'border-[#C42F16] bg-[#FAF6EB] dark:bg-[#191815]'
                        : isFocused
                          ? 'border-[#E5A918] bg-[#FAF6EB] dark:bg-[#191815]'
                          : 'border-[#8D7A52] bg-[#EAE5D8] dark:bg-[#1D1B17]'
                    )}
                  />

                  {/* 绕挂钩中轴 3D 旋转的衣架肩线 + 服装卡片 */}
                  <motion.div
                    animate={{
                      rotateY: targetRotateY,
                      scale: targetScale,
                      opacity: hasActive && !isFocused ? 0.78 : 1,
                    }}
                    transition={prefersReduced ? { duration: 0.01 } : RACK_SPRING}
                    style={{
                      transformOrigin: '50% 0%',
                      transformStyle: 'preserve-3d',
                    }}
                    className="relative -mt-1 flex w-full flex-col items-center"
                  >
                    {/* 金属/木质衣架肩线 */}
                    <svg
                      viewBox="0 0 120 26"
                      aria-hidden="true"
                      className="pointer-events-none relative z-20 -mb-[3px] h-[24px] w-[112px] shrink-0 overflow-visible"
                    >
                      <line
                        x1="60"
                        y1="0"
                        x2="60"
                        y2="9"
                        stroke={picked ? '#C42F16' : isFocused ? '#E5A918' : '#8D7A52'}
                        strokeWidth="2.6"
                        strokeLinecap="round"
                      />
                      <path
                        d="M 14 25 Q 60 6 106 25"
                        fill="none"
                        stroke={picked ? '#C42F16' : isFocused ? '#C79326' : '#7B6D52'}
                        strokeWidth="3.2"
                        strokeLinecap="round"
                      />
                    </svg>

                    {/* 服装本体卡片 */}
                    <div
                      className={cn(
                        'group relative w-full overflow-hidden rounded-[13px] border bg-card transition-[border-color,box-shadow] duration-200',
                        picked
                          ? 'border-[#C42F16] ring-2 ring-[#C42F16]/35'
                          : isFocused
                            ? 'border-[#C79326]/85 shadow-[0_22px_40px_-12px_rgba(20,18,14,0.34)] dark:shadow-[0_24px_44px_-8px_rgba(0,0,0,0.8)]'
                            : 'border-border/90 shadow-[8px_10px_20px_-10px_rgba(20,18,14,0.22)] dark:shadow-[8px_12px_22px_-8px_rgba(0,0,0,0.62)]'
                      )}
                    >
                      <button
                        type="button"
                        aria-label={
                          isFocused
                            ? `查看服装详情：${item.服装名称}`
                            : `将服装摆正预览：${item.服装名称}`
                        }
                        onClick={() => {
                          // 触屏或未摆正时首次轻点先翻正推开两旁，已摆正再点击进大图详情
                          if (!isFocused && !prefersReduced) {
                            focusItem(item.id, true)
                            return
                          }
                          onOpenViewer(originalIndex)
                        }}
                        className={cn(
                          'relative block aspect-[2/3] w-full overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset',
                          isFocused ? 'cursor-zoom-in' : 'cursor-pointer',
                          isOutfitDb
                            ? 'bg-[#181715]'
                            : useContain
                              ? 'bg-[#F4F1EA] dark:bg-[#1C1B18]'
                              : 'bg-muted/40'
                        )}
                      >
                        <img
                          src={referenceImageUrl(item.缩略图)}
                          alt={item.服装名称}
                          loading="eager"
                          decoding="async"
                          className={cn(
                            'size-full transition-transform duration-240 ease-[var(--ease-out)] motion-reduce:transform-none',
                            useContain ? 'object-contain p-1.5' : 'object-cover object-top',
                            isFocused && 'scale-[1.03]'
                          )}
                        />
                        {/* 侧挂态轻度侧面阴影，强化真实衣物叠挂层次；摆正后完全消散 */}
                        <span
                          aria-hidden="true"
                          className={cn(
                            'pointer-events-none absolute inset-0 transition-opacity duration-220',
                            isFocused ? 'opacity-0' : 'opacity-100'
                          )}
                          style={{
                            background:
                              'linear-gradient(270deg, rgba(18,16,12,0.22) 0%, transparent 45%)',
                          }}
                        />
                      </button>

                      {/* 摆正或已选时露出右上角光学液态玻璃锁入配方按钮 */}
                      <motion.button
                        type="button"
                        aria-label={picked ? '从配方移除' : '加入角色配方'}
                        animate={{
                          opacity: isFocused || picked ? 1 : 0,
                          scale: isFocused || picked ? 1 : 0.85,
                        }}
                        transition={MOTION_SPRING_TACTILE}
                        onClick={(e) => {
                          e.stopPropagation()
                          playInkStamp()
                          onTogglePick(item)
                        }}
                        className={cn(
                          'absolute top-1.5 right-1.5 z-10 flex size-8 cursor-pointer items-center justify-center rounded-full active:scale-[0.94]',
                          !(isFocused || picked) && 'pointer-events-none'
                        )}
                      >
                        <span
                          className={cn(
                            'flex size-7 items-center justify-center rounded-full transition-colors',
                            picked
                              ? 'bg-[#C42F16] text-white shadow-xs ring-2 ring-background'
                              : 'ks-liquid-glass-dark hover:bg-[#C42F16]'
                          )}
                        >
                          {picked ? (
                            <CheckIcon className="size-3.5 stroke-[2.5]" />
                          ) : (
                            <PlusIcon className="size-3.5" />
                          )}
                        </span>
                      </motion.button>

                      {/* 底部单行衣领签 */}
                      <div className="flex items-center justify-between gap-1.5 border-t border-border/75 bg-card px-2.5 py-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {item.服装名称}
                        </span>
                        {picked && (
                          <span className="shrink-0 font-mono text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                            已选
                          </span>
                        )}
                      </div>
                    </div>
                  </motion.div>
                </motion.div>
              </div>
            )
          })}
          </div>
        </div>
      </div>
    </section>
  )
}
