import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { CheckIcon, PlusIcon, RotateCcwIcon, ShuffleIcon } from 'lucide-react'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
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

// 稀稀疏疏自然悬挂件数：每件默认侧挂在金属杆上，留出充裕的滑行与碰撞挤开空间
const RAIL_SLOT_COUNT = 10
const CARD_WIDTH_DESKTOP = 144
const CARD_WIDTH_MOBILE = 118
// 侧挂态物理半宽较窄，翻正摆正时物理半宽真实膨胀，自然把相邻侧挂衣架推滑一段距离
const SIDE_HUNG_HALF_RATIO = 0.24
const FRONT_FACING_HALF_RATIO = 0.56
// 真实挂杆滑行摩擦、单摆重力回复与碰撞恢复系数
const SLIDE_FRICTION_PER_SEC = 4.5
const PENDULUM_GRAVITY = 28
const PENDULUM_DAMPING = 4.9
const ACCEL_SWING_COUPLING = 0.011
const COLLISION_RESTITUTION = 0.34
const COLLISION_ITERATIONS = 6
const SLEEP_EPSILON = 0.12

// 有机稀疏排布偏移 + 真实侧挂角度微差（统一朝同一侧悬挂：50°~58°）
const SPARSE_BIAS = [-0.32, -0.05, 0.22, -0.24, 0.08, 0.3, -0.18, 0.2, -0.08, 0.14] as const
const SIDE_YAW_ANGLES = [54, 58, 51, 56, 53, 57, 50, 55, 52, 56] as const

interface HangerBody {
  x: number
  vx: number
  theta: number // 单摆左右摆角（deg）
  omega: number // 角速度（deg/s）
  halfWidth: number // 当前实际物理占据半宽（侧挂窄 / 翻正宽，平滑插值）
  targetHalfWidth: number
  dragging: boolean
}

export function CostumeGarmentRail({
  items,
  isPicked,
  onTogglePick,
  onOpenViewer,
}: CostumeGarmentRailProps) {
  const prefersReduced = useReducedMotion()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const carriageRefs = useRef<Array<HTMLDivElement | null>>([])
  const pendulumRefs = useRef<Array<HTMLDivElement | null>>([])

  const bodiesRef = useRef<HangerBody[]>([])
  const railBoundsRef = useRef<{
    minX: number
    maxX: number
    sideHalf: number
    frontHalf: number
  }>({
    minX: 74,
    maxX: 980,
    sideHalf: 34,
    frontHalf: 80,
  })
  const rafRef = useRef<number | null>(null)
  const lastFrameTimeRef = useRef<number>(0)
  const lastSoundAtRef = useRef<number>(0)
  const lastPointerRef = useRef<{ x: number; t: number } | null>(null)

  const dragStateRef = useRef<{
    index: number
    pointerId: number
    startClientX: number
    grabOffsetX: number
    movedDist: number
    lastClientX: number
    lastTime: number
    releaseVx: number
  } | null>(null)

  const [batch, setBatch] = useState(0)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null)
  const [cardWidth, setCardWidth] = useState(CARD_WIDTH_DESKTOP)

  const railEntries = useMemo(() => {
    if (items.length === 0) return []
    const count = Math.min(RAIL_SLOT_COUNT, items.length)
    const stride = items.length > count ? Math.max(1, Math.floor(items.length / count)) : 1
    const offset = (batch * 5) % items.length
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

  const entryCount = railEntries.length
  const activeIdx = draggingIdx !== null ? draggingIdx : hoveredIdx

  const triggerClink = useCallback((strength = 1) => {
    const now = performance.now()
    if (now - lastSoundAtRef.current < (strength > 1.2 ? 65 : 115)) return
    lastSoundAtRef.current = now
    playBrassDialTick()
  }, [])

  const flushBodiesToDom = useCallback(() => {
    const bodies = bodiesRef.current
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i]!
      const carriage = carriageRefs.current[i]
      if (carriage) {
        carriage.style.transform = `translate3d(${b.x.toFixed(1)}px, 0, 0)`
      }
      const pend = pendulumRefs.current[i]
      if (pend) {
        pend.style.transform = prefersReduced
          ? 'rotateZ(0deg)'
          : `rotateZ(${b.theta.toFixed(2)}deg)`
      }
    }
  }, [prefersReduced])

  const layoutBodiesSparsely = useCallback(
    (preserveMotion = false) => {
      const stage = stageRef.current
      if (!stage || entryCount === 0) return
      const width = stage.clientWidth
      if (!width) return

      const nextCardW = width < 640 ? CARD_WIDTH_MOBILE : CARD_WIDTH_DESKTOP
      setCardWidth(nextCardW)

      const pad = Math.max(nextCardW * 0.56, 66)
      const minX = pad
      const maxX = Math.max(minX + 120, width - pad)
      const span = maxX - minX
      const naturalStep = entryCount > 1 ? span / (entryCount - 1) : 0
      const sideHalf = Math.min(nextCardW * SIDE_HUNG_HALF_RATIO, Math.max(22, naturalStep * 0.34))
      const frontHalf = Math.min(nextCardW * FRONT_FACING_HALF_RATIO, Math.max(sideHalf + 24, 78))

      railBoundsRef.current = { minX, maxX, sideHalf, frontHalf }

      const existing = bodiesRef.current
      if (preserveMotion && existing.length === entryCount) {
        for (let i = 0; i < existing.length; i++) {
          existing[i]!.x = Math.max(minX, Math.min(maxX, existing[i]!.x))
          existing[i]!.targetHalfWidth = sideHalf
        }
        flushBodiesToDom()
        return
      }

      // 稀稀疏疏、有机错落的自然侧挂初始分布
      const jitterAmp = Math.max(0, (naturalStep - sideHalf * 2.2) * 0.48)
      const next: HangerBody[] = []
      for (let i = 0; i < entryCount; i++) {
        const base = entryCount === 1 ? (minX + maxX) * 0.5 : minX + i * naturalStep
        const bias = SPARSE_BIAS[i % SPARSE_BIAS.length] ?? 0
        const rawX = i === 0 || i === entryCount - 1 ? base : base + bias * jitterAmp
        next.push({
          x: Math.max(minX, Math.min(maxX, rawX)),
          vx: 0,
          theta: prefersReduced ? 0 : bias * 4.5,
          omega: 0,
          halfWidth: sideHalf,
          targetHalfWidth: sideHalf,
          dragging: false,
        })
      }

      for (let iter = 0; iter < 4; iter++) {
        for (let i = 0; i < next.length - 1; i++) {
          const a = next[i]!
          const b = next[i + 1]!
          const minDist = a.halfWidth + b.halfWidth
          const overlap = minDist - (b.x - a.x)
          if (overlap > 0) {
            a.x = Math.max(minX, a.x - overlap * 0.5)
            b.x = Math.min(maxX, b.x + overlap * 0.5)
          }
        }
      }

      bodiesRef.current = next
      flushBodiesToDom()
    },
    [entryCount, flushBodiesToDom, prefersReduced]
  )

  // 真实 1D 刚体碰撞 + 动态侧挂/翻正物理占位膨胀 + 阻尼滑行 + 单摆动力学（静止自动休眠）
  const stepPhysics = useCallback(
    function tick(now: number) {
      const bodies = bodiesRef.current
      if (bodies.length === 0) {
        rafRef.current = null
        return
      }
      const prevTime = lastFrameTimeRef.current || now
      const dt = Math.min(0.032, Math.max(0.004, (now - prevTime) / 1000))
      lastFrameTimeRef.current = now

      const { minX, maxX } = railBoundsRef.current
      const slideDecay = Math.exp(-SLIDE_FRICTION_PER_SEC * dt)
      const widthLerp = 1 - Math.exp(-16 * dt)
      let totalEnergy = 0
      let hadCollisionClink = false

      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i]!
        const prevVx = b.vx

        // 翻正时物理占地平滑膨胀、侧挂时收窄，膨胀瞬间会把靠太近的邻衣真实顶开
        const dw = b.targetHalfWidth - b.halfWidth
        if (Math.abs(dw) > 0.2) {
          b.halfWidth += dw * widthLerp
          totalEnergy += Math.abs(dw) * 2
        } else {
          b.halfWidth = b.targetHalfWidth
        }

        if (!b.dragging) {
          b.x += b.vx * dt
          b.vx *= slideDecay
          if (Math.abs(b.vx) < 0.8) b.vx = 0
        }

        if (b.x < minX) {
          b.x = minX
          if (b.vx < -45) hadCollisionClink = true
          b.vx = Math.abs(b.vx) * 0.35
        } else if (b.x > maxX) {
          b.x = maxX
          if (b.vx > 45) hadCollisionClink = true
          b.vx = -Math.abs(b.vx) * 0.35
        }

        const ax = (b.vx - prevVx) / dt
        if (!prefersReduced) {
          const alpha =
            -PENDULUM_GRAVITY * b.theta - PENDULUM_DAMPING * b.omega - ax * ACCEL_SWING_COUPLING
          b.omega += alpha * dt
          b.theta += b.omega * dt
          if (b.theta > 22) {
            b.theta = 22
            b.omega *= -0.3
          } else if (b.theta < -22) {
            b.theta = -22
            b.omega *= -0.3
          }
        } else {
          b.theta = 0
          b.omega = 0
        }
      }

      // 多轮 1D 连锁碰撞挤开求解（根据每件当前的侧挂/翻正物理半宽实时算间距）
      for (let iter = 0; iter < COLLISION_ITERATIONS; iter++) {
        for (let i = 0; i < bodies.length - 1; i++) {
          const left = bodies[i]!
          const right = bodies[i + 1]!
          const minDist = left.halfWidth + right.halfWidth
          const dist = right.x - left.x
          if (dist < minDist) {
            const overlap = minDist - dist
            if (left.dragging && !right.dragging) {
              right.x = Math.min(maxX, right.x + overlap)
              const pushV = Math.max(right.vx, Math.max(left.vx * 0.9, overlap * 10))
              if (pushV - right.vx > 55) hadCollisionClink = true
              right.vx = pushV
              right.omega -= Math.min(90, overlap * 2.1)
            } else if (right.dragging && !left.dragging) {
              left.x = Math.max(minX, left.x - overlap)
              const pushV = Math.min(left.vx, Math.min(right.vx * 0.9, -overlap * 10))
              if (left.vx - pushV > 55) hadCollisionClink = true
              left.vx = pushV
              left.omega += Math.min(90, overlap * 2.1)
            } else {
              // 若一件正在翻正（halfWidth 更大），优先把旁边较窄的侧挂衣向旁轻推滑出小段距离
              const leftWeight = left.halfWidth > right.halfWidth + 8 ? 0.15 : right.halfWidth > left.halfWidth + 8 ? 0.85 : 0.5
              const rightWeight = 1 - leftWeight
              left.x = Math.max(minX, left.x - overlap * leftWeight)
              right.x = Math.min(maxX, right.x + overlap * rightWeight)

              if (leftWeight < 0.3) {
                right.vx = Math.max(right.vx, overlap * 6.5)
                right.omega -= Math.min(55, overlap * 1.4)
              } else if (rightWeight < 0.3) {
                left.vx = Math.min(left.vx, -overlap * 6.5)
                left.omega += Math.min(55, overlap * 1.4)
              }

              const relV = left.vx - right.vx
              if (relV > 0) {
                const impulse = ((1 + COLLISION_RESTITUTION) * relV) * 0.5
                left.vx -= impulse
                right.vx += impulse
                if (relV > 65) hadCollisionClink = true
                left.omega += Math.min(85, relV * 0.16)
                right.omega -= Math.min(85, relV * 0.16)
              }
            }
          }
        }

        for (let i = 0; i < bodies.length; i++) {
          const b = bodies[i]!
          if (b.x < minX) b.x = minX
          if (b.x > maxX) b.x = maxX
        }
      }

      if (hadCollisionClink) {
        triggerClink(1.3)
      }

      flushBodiesToDom()

      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i]!
        totalEnergy += Math.abs(b.vx) + Math.abs(b.theta) * 4 + Math.abs(b.omega)
        if (b.dragging) totalEnergy += 100
      }

      if (totalEnergy > SLEEP_EPSILON) {
        rafRef.current = window.requestAnimationFrame(tick)
      } else {
        for (let i = 0; i < bodies.length; i++) {
          bodies[i]!.vx = 0
          bodies[i]!.theta = 0
          bodies[i]!.omega = 0
        }
        flushBodiesToDom()
        rafRef.current = null
      }
    },
    [flushBodiesToDom, prefersReduced, triggerClink]
  )

  const wakePhysics = useCallback(() => {
    if (rafRef.current !== null) return
    lastFrameTimeRef.current = performance.now()
    rafRef.current = window.requestAnimationFrame(stepPhysics)
  }, [stepPhysics])

  // 当某件衣物被悬停或拖动翻正时，同步更新它的物理半宽并唤醒碰撞引擎把两旁侧挂衣轻轻推开
  useEffect(() => {
    const bodies = bodiesRef.current
    if (bodies.length === 0) return
    const { sideHalf, frontHalf } = railBoundsRef.current
    let changed = false
    for (let i = 0; i < bodies.length; i++) {
      const nextHalf = activeIdx === i ? frontHalf : sideHalf
      if (bodies[i]!.targetHalfWidth !== nextHalf) {
        bodies[i]!.targetHalfWidth = nextHalf
        changed = true
      }
    }
    if (changed) wakePhysics()
  }, [activeIdx, wakePhysics])

  useEffect(() => {
    layoutBodiesSparsely(false)
    const stage = stageRef.current
    if (!stage) return
    const ro = new ResizeObserver(() => layoutBodiesSparsely(true))
    ro.observe(stage)
    return () => {
      ro.disconnect()
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [layoutBodiesSparsely])

  const handleCardBrush = (idx: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || dragStateRef.current) return
    setHoveredIdx(idx)
    if (prefersReduced) return

    const now = performance.now()
    const prev = lastPointerRef.current
    lastPointerRef.current = { x: e.clientX, t: now }
    if (!prev) return

    const dt = Math.max(8, now - prev.t)
    if (dt > 140) return
    const pointerVx = ((e.clientX - prev.x) / dt) * 1000
    if (Math.abs(pointerVx) < 45) return

    const body = bodiesRef.current[idx]
    if (!body) return
    const impulse = Math.max(-340, Math.min(340, pointerVx * 0.22))
    body.vx += impulse
    body.omega -= impulse * 0.14
    triggerClink(Math.abs(impulse) > 140 ? 1.3 : 0.9)
    wakePhysics()
  }

  const handleHangerPointerDown = (idx: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const stage = stageRef.current
    const body = bodiesRef.current[idx]
    if (!stage || !body) return

    e.currentTarget.setPointerCapture(e.pointerId)
    const rect = stage.getBoundingClientRect()
    const localX = e.clientX - rect.left

    body.dragging = true
    body.vx = 0
    setDraggingIdx(idx)
    setHoveredIdx(idx)
    dragStateRef.current = {
      index: idx,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      grabOffsetX: body.x - localX,
      movedDist: 0,
      lastClientX: e.clientX,
      lastTime: performance.now(),
      releaseVx: 0,
    }
    triggerClink(1)
    wakePhysics()
  }

  const handleHangerPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const stage = stageRef.current
    const body = bodiesRef.current[drag.index]
    if (!stage || !body) return

    const now = performance.now()
    const dt = Math.max(6, now - drag.lastTime)
    const instVx = ((e.clientX - drag.lastClientX) / dt) * 1000
    drag.releaseVx = drag.releaseVx * 0.55 + instVx * 0.45
    drag.lastClientX = e.clientX
    drag.lastTime = now
    drag.movedDist = Math.max(drag.movedDist, Math.abs(e.clientX - drag.startClientX))

    const rect = stage.getBoundingClientRect()
    const { minX, maxX } = railBoundsRef.current
    const targetX = Math.max(minX, Math.min(maxX, e.clientX - rect.left + drag.grabOffsetX))

    body.vx = Math.max(-720, Math.min(720, drag.releaseVx))
    body.x = targetX
    wakePhysics()
  }

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, originalIndex: number) => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const body = bodiesRef.current[drag.index]
    dragStateRef.current = null
    setDraggingIdx(null)

    if (body) {
      body.dragging = false
      body.vx = Math.max(-680, Math.min(680, drag.releaseVx * 0.72))
      wakePhysics()
    }

    if (drag.movedDist < 6) {
      onOpenViewer(originalIndex)
    }
  }

  const nudgeRack = () => {
    playBrassDialTick()
    setHoveredIdx(null)
    layoutBodiesSparsely(false)
    if (!prefersReduced) {
      for (let i = 0; i < bodiesRef.current.length; i++) {
        bodiesRef.current[i]!.omega = (i % 2 === 0 ? 1 : -1) * 26
      }
      wakePhysics()
    }
  }

  if (railEntries.length < 3) return null

  const activeEntry = activeIdx !== null && railEntries[activeIdx] ? railEntries[activeIdx]! : null

  return (
    <section
      aria-label="真实物理侧挂挑衣金属杆"
      className="ed-mat relative overflow-hidden rounded-[20px] border border-border/85 px-4 pt-3.5 pb-4 sm:px-5"
    >
      {/* 头部左操右态：左标题与换一批/理齐，右当前触碰衣物名称（卡面本身零文字） */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">
            精品挑衣挂杆
          </h2>
          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setBatch((b) => b + 1)
              setHoveredIdx(null)
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 hover:border-foreground/30 hover:bg-muted/60 active:scale-[0.97]"
          >
            <ShuffleIcon className="size-3" />
            <span>换一批</span>
          </button>
          <button
            type="button"
            onClick={nudgeRack}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 hover:border-foreground/30 hover:bg-muted/60 active:scale-[0.97]"
          >
            <RotateCcwIcon className="size-3" />
            <span>自然理齐</span>
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {activeEntry ? (
            <>
              <span className="max-w-[200px] truncate font-medium text-foreground sm:max-w-[280px]">
                {activeEntry.item.服装名称}
              </span>
              <span aria-hidden="true" className="text-border">
                /
              </span>
              <span className="shrink-0 font-mono text-xs tabular-nums">
                {activeEntry.item.分类 || '服装参考'}
              </span>
            </>
          ) : (
            <span>默认侧挂疏落成列，划过或拖动可摆正衣物并把邻衣推滑挤开</span>
          )}
        </div>
      </div>

      {/* 连续 1D 金属挂杆物理舞台 */}
      <div
        ref={stageRef}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' && !dragStateRef.current) {
            lastPointerRef.current = { x: e.clientX, t: performance.now() }
          }
        }}
        onPointerLeave={() => {
          lastPointerRef.current = null
          if (draggingIdx === null) setHoveredIdx(null)
        }}
        className="relative h-[296px] w-full touch-pan-y select-none sm:h-[338px]"
      >
        {/* 拉丝香槟金属圆杆 + 左右车削黄铜端帽 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-[14px] z-10 flex items-center"
        >
          <span className="h-5 w-3 shrink-0 rounded-l-full border border-[#8E7743]/60 bg-gradient-to-b from-[#F3ECDA] via-[#B49A60] to-[#6E5B32] shadow-xs dark:from-[#5D533E] dark:via-[#3A3427] dark:to-[#1E1B15]" />
          <div
            className="h-[10px] flex-1 shadow-[0_7px_16px_rgba(20,18,14,0.2)] dark:shadow-[0_7px_18px_rgba(0,0,0,0.65)]"
            style={{
              background:
                'linear-gradient(180deg, #FCF9F2 0%, #DFD6C0 30%, #8A7E66 68%, #D4CAB3 100%)',
            }}
          />
          <span className="h-5 w-3 shrink-0 rounded-r-full border border-[#8E7743]/60 bg-gradient-to-b from-[#F3ECDA] via-[#B49A60] to-[#6E5B32] shadow-xs dark:from-[#5D533E] dark:via-[#3A3427] dark:to-[#1E1B15]" />
        </div>

        {/* 侧挂物理悬挂衣物列表 */}
        {railEntries.map(({ item, originalIndex }, idx) => {
          const picked = isPicked(item)
          const isActive = activeIdx === idx
          const useContain = isContainCostumeSource(item.source) && item.source !== 'shisei'
          const isOutfitDb = item.source === 'outfit-db'
          const zIndex = draggingIdx === idx ? 60 : isActive ? 48 : 15 + idx
          const restSideYaw = SIDE_YAW_ANGLES[idx % SIDE_YAW_ANGLES.length] ?? 54

          return (
            <div
              key={item.id}
              ref={(el) => {
                carriageRefs.current[idx] = el
              }}
              style={{
                width: `${cardWidth}px`,
                marginLeft: `-${cardWidth / 2}px`,
                zIndex,
              }}
              onPointerEnter={(e) => handleCardBrush(idx, e)}
              onPointerDown={(e) => handleHangerPointerDown(idx, e)}
              onPointerMove={handleHangerPointerMove}
              onPointerUp={(e) => finishDrag(e, originalIndex)}
              onPointerCancel={(e) => finishDrag(e, originalIndex)}
              className={cn(
                'absolute top-0 left-0 flex flex-col items-center',
                draggingIdx === idx ? 'cursor-grabbing' : 'cursor-grab'
              )}
            >
              {/* 紧套在金属圆杆上的活动挂环 */}
              <span
                aria-hidden="true"
                className={cn(
                  'relative z-30 mt-[10px] h-4 w-4 shrink-0 rounded-full border-[2.5px] shadow-xs transition-colors duration-150',
                  picked
                    ? 'border-[#C42F16] bg-[#FAF6EB] dark:bg-[#191815]'
                    : isActive
                      ? 'border-[#E5A918] bg-[#FAF6EB] dark:bg-[#191815]'
                      : 'border-[#8D7A52] bg-[#EAE5D8] dark:bg-[#1D1B17]'
                )}
              />

              {/* 以挂环为支点的真实单摆悬挂体 */}
              <div
                ref={(el) => {
                  pendulumRefs.current[idx] = el
                }}
                style={{ transformOrigin: '50% 0%', perspective: '1050px' }}
                className="-mt-1 flex w-full flex-col items-center will-change-transform"
              >
                {/* 绕挂钩中轴 3D 侧挂 ↔ 翻正旋转本体（含衣架肩线与无字卡片） */}
                <motion.div
                  animate={{
                    rotateY: prefersReduced || isActive ? 0 : restSideYaw,
                    scale: draggingIdx === idx ? 1.07 : isActive ? 1.05 : 0.96,
                    opacity: activeIdx !== null && !isActive ? 0.84 : 1,
                  }}
                  transition={MOTION_SPRING_TACTILE}
                  style={{
                    transformOrigin: '50% 0%',
                    transformStyle: 'preserve-3d',
                  }}
                  className="flex w-full flex-col items-center"
                >
                  {/* 黄铜衣架肩线 */}
                  <svg
                    viewBox="0 0 120 26"
                    aria-hidden="true"
                    className="pointer-events-none relative z-20 -mb-[3px] h-[23px] w-[104px] shrink-0 overflow-visible"
                  >
                    <line
                      x1="60"
                      y1="0"
                      x2="60"
                      y2="9"
                      stroke={picked ? '#C42F16' : isActive ? '#E5A918' : '#8D7A52'}
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M 15 25 Q 60 6 105 25"
                      fill="none"
                      stroke={picked ? '#C42F16' : isActive ? '#C79326' : '#7B6D52'}
                      strokeWidth="3.1"
                      strokeLinecap="round"
                    />
                  </svg>

                  {/* 纯净无底字服装卡片（默认侧挂带自然侧影，触碰翻正清晰展示） */}
                  <div
                    className={cn(
                      'group relative w-full overflow-hidden rounded-[13px] border bg-card transition-[border-color,box-shadow] duration-200',
                      picked
                        ? 'border-[#C42F16] ring-2 ring-[#C42F16]/35'
                        : isActive
                          ? 'border-[#C79326]/90 shadow-[0_22px_38px_-12px_rgba(20,18,14,0.34)] dark:shadow-[0_24px_42px_-8px_rgba(0,0,0,0.82)]'
                          : 'border-border/85 shadow-[8px_12px_22px_-10px_rgba(20,18,14,0.26)] dark:shadow-[8px_14px_26px_-8px_rgba(0,0,0,0.68)]'
                    )}
                  >
                    <div
                      className={cn(
                        'relative aspect-[2/3] w-full overflow-hidden',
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
                        draggable={false}
                        loading="eager"
                        decoding="async"
                        className={cn(
                          'pointer-events-none size-full transition-transform duration-240 ease-[var(--ease-out)]',
                          useContain ? 'object-contain p-1.5' : 'object-cover object-top',
                          isActive && 'scale-[1.03]'
                        )}
                      />
                      {/* 侧挂态真实侧面阴影，摆正时柔和消散 */}
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none absolute inset-0 transition-opacity duration-220',
                          isActive ? 'opacity-0' : 'opacity-100'
                        )}
                        style={{
                          background:
                            'linear-gradient(270deg, rgba(16,14,10,0.26) 0%, transparent 48%)',
                        }}
                      />
                    </div>

                    {/* 右上角光学液态玻璃锁入按钮 */}
                    <motion.button
                      type="button"
                      aria-label={picked ? '从参考移除' : `选中服装：${item.服装名称}`}
                      animate={{
                        opacity: isActive || picked ? 1 : 0,
                        scale: isActive || picked ? 1 : 0.85,
                      }}
                      transition={MOTION_SPRING_TACTILE}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        playInkStamp()
                        onTogglePick(item)
                      }}
                      className={cn(
                        'absolute top-1.5 right-1.5 z-20 flex size-8 cursor-pointer items-center justify-center rounded-full active:scale-[0.94]',
                        !(isActive || picked) && 'pointer-events-none'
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
                  </div>
                </motion.div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
