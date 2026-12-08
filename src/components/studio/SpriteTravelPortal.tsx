import { memo, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Mat3, SpritePoseTarget } from '@/components/studio/ArtistMesh3D'
import { ArtistPaintbrush } from '@/components/studio/ArtistPaintbrush'
import { ArtistSprite3D } from '@/components/studio/ArtistSprite3D'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import type { ImageProviderId } from '../../../shared/studio'

export interface SpriteTravelTask {
  id: number
  providerId: ImageProviderId
  direction: 'to_canvas' | 'to_home'
  brushColorHex: string
  brushGlowHex: string
  frustrated?: boolean
  fromRect: { left: number; top: number; width: number; height: number }
  toRect: { left: number; top: number; width: number; height: number }
}

export interface HomeworkThrowTask {
  id: number
  imageUrl: string
  fromRect: { left: number; top: number; width: number; height: number }
  toRect: { left: number; top: number; width: number; height: number }
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
const easeInOutSine = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t)

function resolveTravelEndpointScales(task: SpriteTravelTask) {
  const fromIsCompactChip = task.direction === 'to_canvas' && task.fromRect.height < 52
  const toIsCompactChip = task.direction === 'to_home' && task.toRect.height < 52
  const stageRect = task.direction === 'to_canvas' ? task.toRect : task.fromRect
  const stageScale = clamp(stageRect.width / 112, 0.68, 1.05)
  const dockScale = 84 / 112
  const baseScale =
    task.direction === 'to_canvas' ? (fromIsCompactChip ? 0.34 : dockScale) : stageScale
  const targetScale =
    task.direction === 'to_canvas' ? stageScale : toIsCompactChip ? 0.32 : dockScale
  return { baseScale, targetScale, fromIsCompactChip, toIsCompactChip }
}

export const SpriteTravelPortal = memo(function SpriteTravelPortal({
  spriteTasks,
  homeworkTask,
  onSpriteArrive,
  onHomeworkLand,
}: {
  spriteTasks: SpriteTravelTask[]
  homeworkTask: HomeworkThrowTask | null
  onSpriteArrive: (taskId: number) => void
  onHomeworkLand: (taskId: number) => void
}) {
  const paperNodeRef = useRef<HTMLDivElement | null>(null)
  const onHomeworkLandRef = useRef(onHomeworkLand)

  useEffect(() => {
    onHomeworkLandRef.current = onHomeworkLand
  }, [onHomeworkLand])

  // 交作业 3D 卡牌飞投动画：双面 3D 卡牌急速翻滚冲向镜头，放大过冲后再丝滑落框贴合屏幕
  const cardInnerRef = useRef<HTMLDivElement | null>(null)
  const glareRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!homeworkTask) return
    if (prefersReducedMotionNow()) {
      const rafId = requestAnimationFrame(() => onHomeworkLandRef.current(homeworkTask.id))
      return () => cancelAnimationFrame(rafId)
    }
    const outer = paperNodeRef.current
    const card = cardInnerRef.current
    if (!outer || !card) return

    const duration = 880
    let start: number | null = null
    const { fromRect, toRect } = homeworkTask
    const baseW = Math.max(1, toRect.width)
    const baseH = Math.max(1, toRect.height)
    const fromCx = fromRect.left + fromRect.width * 0.5
    const fromCy = fromRect.top + fromRect.height * 0.5
    const toCx = toRect.left + toRect.width * 0.5
    const toCy = toRect.top + toRect.height * 0.5

    let rafId = 0
    const step = (now: number) => {
      if (start === null) start = now
      const t = Math.min(1, Math.max(0, (now - start) / duration))
      // 平滑推进 + 末段丝滑制动（避免过陡指数曲线造成首帧跳越）
      const easeOutPos = 1 - Math.pow(1 - t, 3.4)
      const easeOutSize = 1 - Math.pow(1 - t, 2.8)

      // 抛物线先抛起冲向镜头（Scale 在 0.74 附近轻冲过 1.12 形成纵深感），再精准回落贴合 1.000
      const arc = Math.sin(t * Math.PI)
      const cameraLunge = t < 0.74
        ? Math.sin((t / 0.74) * (Math.PI * 0.5)) * 0.12
        : 0.12 * Math.pow(1 - (t - 0.74) / 0.26, 2)
      const popScale = 1 + cameraLunge

      const curW = lerp(fromRect.width, toRect.width, easeOutSize)
      const curH = lerp(fromRect.height, toRect.height, easeOutSize)
      const curCx = lerp(fromCx, toCx, easeOutPos)
      const curCy = lerp(fromCy, toCy, easeOutPos) - arc * 48

      // 360° 翻转一圈闪现炫彩卡背后再正面落框
      const rotY = 360 * (t < 0.88 ? easeInOutCubic(t / 0.88) : 1)
      const rotX = t < 0.5
        ? lerp(22, -12, easeInOutSine(t / 0.5))
        : lerp(-12, 0, easeInOutSine((t - 0.5) / 0.5))
      const rotZ = -10 * (1 - easeOutSize) + Math.sin(t * Math.PI * 1.4) * 6 * (1 - t)

      const scaleX = (curW / baseW) * popScale
      const scaleY = (curH / baseH) * popScale
      const tx = curCx - baseW * 0.5
      const ty = curCy - baseH * 0.5

      outer.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) perspective(1100px) scale3d(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)}, 1) rotateZ(${rotZ.toFixed(2)}deg)`
      card.style.transform = `rotateY(${rotY.toFixed(2)}deg) rotateX(${rotX.toFixed(2)}deg)`

      if (glareRef.current) {
        const sweep = t > 0.58 ? Math.sin(((t - 0.58) / 0.42) * Math.PI) : 0
        glareRef.current.style.opacity = (sweep * 0.65).toFixed(2)
        glareRef.current.style.transform = `translateX(${(-110 + Math.max(0, t - 0.5) * 440).toFixed(0)}%) skewX(-18deg)`
      }

      if (t < 1) {
        rafId = requestAnimationFrame(step)
      } else {
        onHomeworkLandRef.current(homeworkTask.id)
      }
    }

    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [homeworkTask])

  if (spriteTasks.length === 0 && !homeworkTask) return null
  if (typeof document === 'undefined') return null

  const reducedMotion = prefersReducedMotionNow()
  const hwBaseW = homeworkTask ? Math.max(1, homeworkTask.toRect.width) : 1
  const hwBaseH = homeworkTask ? Math.max(1, homeworkTask.toRect.height) : 1
  const hwInitTx = homeworkTask
    ? homeworkTask.fromRect.left + homeworkTask.fromRect.width * 0.5 - hwBaseW * 0.5
    : 0
  const hwInitTy = homeworkTask
    ? homeworkTask.fromRect.top + homeworkTask.fromRect.height * 0.5 - hwBaseH * 0.5
    : 0
  const hwInitSx = homeworkTask ? homeworkTask.fromRect.width / hwBaseW : 1
  const hwInitSy = homeworkTask ? homeworkTask.fromRect.height / hwBaseH : 1

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
      {homeworkTask && !reducedMotion && (
        <div
          key={`hw-${homeworkTask.id}`}
          ref={paperNodeRef}
          style={{
            position: 'fixed',
            left: 0,
            top: 0,
            width: hwBaseW,
            height: hwBaseH,
            transformOrigin: 'center center',
            transform: `translate3d(${hwInitTx.toFixed(1)}px, ${hwInitTy.toFixed(1)}px, 0) perspective(1100px) scale3d(${hwInitSx.toFixed(4)}, ${hwInitSy.toFixed(4)}, 1) rotateZ(-11deg)`,
            transformStyle: 'preserve-3d',
            willChange: 'transform',
          }}
        >
          <div
            ref={cardInnerRef}
            data-homework-card
            className="relative size-full rounded-xl shadow-[0_24px_48px_-12px_rgba(15,15,25,0.42)]"
            style={{
              transformStyle: 'preserve-3d',
              willChange: 'transform',
            }}
          >
            {/* 3D 卡牌正面：成图作品 + 扫光高光 */}
            <div
              className="absolute inset-0 overflow-hidden rounded-xl border border-border/80 bg-[#FFFDF8] p-1 dark:bg-[#1E1D1A]"
              style={{ backfaceVisibility: 'hidden' }}
            >
              <img
                src={homeworkTask.imageUrl}
                alt=""
                className="size-full rounded-[8px] object-cover object-center"
              />
              <div
                ref={glareRef}
                className="pointer-events-none absolute inset-y-0 -left-1/2 w-1/2 bg-gradient-to-r from-transparent via-white/75 to-transparent"
                style={{ opacity: 0 }}
              />
            </div>

            {/* 3D 卡牌背面：旋转翻面时一闪而过的极简收藏箔金卡背 */}
            <div
              className="absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-[#E5A918]/70 bg-gradient-to-br from-[#171614] via-[#23211D] to-[#100F0D] p-3 text-center text-[#FAF8F4]"
              style={{
                backfaceVisibility: 'hidden',
                transform: 'rotateY(180deg)',
              }}
            >
              <div className="flex size-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#E5A918]/45">
                <span className="font-mono text-xs font-black tracking-[0.2em] text-[#E5A918]">
                  CAST · DECK
                </span>
                <span className="h-px w-10 bg-white/25" />
                <span className="text-xs font-bold tracking-widest text-white/85">
                  AI 作品卡
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {spriteTasks.map((task) => (
        <SpriteTravelActor key={`sp-${task.id}`} task={task} onArrive={onSpriteArrive} />
      ))}
    </div>,
    document.body
  )
})

const MUSE_TRAIL_NOTES = [
  { lag: 0.08, dy: -18, dx: -10, rot: -14, fill: '#0082FB', double: false },
  { lag: 0.17, dy: -28, dx: 8, rot: 12, fill: '#38BDF8', double: true },
  { lag: 0.26, dy: -16, dx: -14, rot: -10, fill: '#F48C82', double: false },
] as const

const GEMINI_BLINK_COLORS = ['#F59E0B', '#38BDF8', '#EC4899'] as const

const SEEDREAM_PAD_COLORS = [
  { bg: 'linear-gradient(90deg, #0EA5E9, #38BDF8)', ring: '#38BDF8' },
  { bg: 'linear-gradient(90deg, #06B6D4, #2DD4BF)', ring: '#2DD4BF' },
  { bg: 'linear-gradient(90deg, #2563EB, #38BDF8)', ring: '#60A5FA' },
] as const

const OPEN_CODE_PACKETS = [
  { kind: 'token' as const, label: '</>', lane: -1.15, burstX: -40, burstY: -24, lag: 0, bg: '#059669', fg: '#FFFFFF', spin: -220 },
  { kind: 'cube' as const, label: '', lane: -0.55, burstX: -24, burstY: 26, lag: 0.05, bg: '#F59E0B', fg: '#151412', spin: 290 },
  { kind: 'token' as const, label: '{}', lane: 0, burstX: 0, burstY: -36, lag: 0.02, bg: '#10B981', fg: '#FFFFFF', spin: 180 },
  { kind: 'cube' as const, label: '', lane: 0.55, burstX: 28, burstY: 24, lag: 0.07, bg: '#047857', fg: '#FFFFFF', spin: -260 },
  { kind: 'token' as const, label: '>_', lane: 1.15, burstX: 42, burstY: -20, lag: 0.04, bg: '#D97706', fg: '#FFFFFF', spin: 240 },
  { kind: 'cube' as const, label: '', lane: 0.15, burstX: -8, burstY: 32, lag: 0.09, bg: '#34D399', fg: '#064E3B', spin: -310 },
] as const

const SpriteTravelActor = memo(function SpriteTravelActor({
  task,
  onArrive,
}: {
  task: SpriteTravelTask
  onArrive: (taskId: number) => void
}) {
  const spriteNodeRef = useRef<HTMLDivElement | null>(null)
  const museBrushRef = useRef<HTMLDivElement | null>(null)
  const noteNodeRefs = useRef<Array<SVGSVGElement | null>>([])
  const grokOriginPortalRef = useRef<HTMLDivElement | null>(null)
  const grokDestPortalRef = useRef<HTMLDivElement | null>(null)
  const grokRiftBeamRef = useRef<HTMLDivElement | null>(null)
  const geminiGhostRefs = useRef<Array<SVGSVGElement | null>>([])
  const geminiStreakRefs = useRef<Array<HTMLDivElement | null>>([])
  const geminiBurstRef = useRef<SVGSVGElement | null>(null)
  const gptWindRingRefs = useRef<Array<HTMLDivElement | null>>([])
  const gptRotorHaloRef = useRef<HTMLDivElement | null>(null)
  const gptBrushRef = useRef<HTMLDivElement | null>(null)
  const seedreamPadRefs = useRef<Array<HTMLDivElement | null>>([])
  const seedreamRippleRefs = useRef<Array<HTMLDivElement | null>>([])
  const openPacketRefs = useRef<Array<HTMLDivElement | null>>([])
  const openFrameRef = useRef<HTMLDivElement | null>(null)
  const overridePoseRef = useRef<SpritePoseTarget | null>(null)
  const onArriveRef = useRef(onArrive)

  useEffect(() => {
    onArriveRef.current = onArrive
  }, [onArrive])

  // 画师小精灵跨栏移动动画（GPT 蹦跳 / Grok 黑洞滚动 / Gemini 闪现 / Muse 就地躺下利用胶囊圆柱面 3D 翻滚）
  useEffect(() => {
    if (prefersReducedMotionNow()) {
      const rafId = requestAnimationFrame(() => onArriveRef.current(task.id))
      return () => cancelAnimationFrame(rafId)
    }
    const node = spriteNodeRef.current
    if (!node) return

    const fromCx = task.fromRect.left + task.fromRect.width * 0.5
    const fromCy = task.fromRect.top + task.fromRect.height * 0.5
    let toCx = task.toRect.left + task.toRect.width * 0.5
    let toCy = task.toRect.top + task.toRect.height * 0.5
    let dx = toCx - fromCx
    let dy = toCy - fromCy
    const travelDistInit = Math.hypot(dx, dy)
    // 建立“原卡片 <-> 绘画台”之间的真实 3D 平坦路面坐标系：
    // 相机俯角 alpha = 32°，屏幕 +x 右、+y 下、+z 朝向观众
    // 路面向上法线 N_floor = (0, -cosα, sinα)；沿路直行方向 R 在路面上且投影严格重合屏幕直线 (dx, dy)
    const ROAD_ALPHA = (32 * Math.PI) / 180
    const cosA = Math.cos(ROAD_ALPHA)
    const sinA = Math.sin(ROAD_ALPHA)
    const tanA = sinA / cosA
    const nFloor = { x: 0, y: -cosA, z: sinA }
    const normVec = (v: { x: number; y: number; z: number }) => {
      const len = Math.hypot(v.x, v.y, v.z) || 1
      return { x: v.x / len, y: v.y / len, z: v.z / len }
    }
    const crossVec = (
      a: { x: number; y: number; z: number },
      b: { x: number; y: number; z: number }
    ) => ({
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    })

    let roadDir = { x: 1, y: 0, z: 0 }
    let cylAxis = { x: 0, y: 1, z: 0 }
    let fwdX = 1
    let fwdY = 0
    let perpX = 0
    let perpY = -1
    let isMostlyVertical = false
    let throwSpin = 334
    let toHandX = toCx
    let toHandY = toCy
    let plantedBrushX = toCx
    let plantedBrushY = toCy
    let throwPeak = 90

    const { baseScale, targetScale, fromIsCompactChip, toIsCompactChip } =
      resolveTravelEndpointScales(task)
    const dirSign = task.direction === 'to_canvas' ? 1 : -1

    const syncTargetCoords = (nextToCx: number, nextToCy: number) => {
      toCx = nextToCx
      toCy = nextToCy
      dx = toCx - fromCx
      dy = toCy - fromCy
      const dist = Math.hypot(dx, dy)
      if (dist >= 1) {
        fwdX = dx / dist
        fwdY = dy / dist
      } else {
        fwdX = 0
        fwdY = -1
      }
      isMostlyVertical = Math.abs(dx) < Math.abs(dy) * 0.65
      if (isMostlyVertical) {
        // 纵向（底部指令坞 <-> 中央画布）飞行时，法向量指向侧向，让弧线、S 摆动与步跳清晰可见
        perpX = dirSign
        perpY = 0
      } else {
        // 横向飞行时，法向量始终朝上，让跳跃与抛物线自然向上拱起
        const candX = fwdY
        const candY = -fwdX
        if (candY <= 0) {
          perpX = candX
          perpY = candY
        } else {
          perpX = -candX
          perpY = -candY
        }
      }
      roadDir =
        dist >= 1
          ? normVec({ x: dx, y: dy, z: dy / tanA })
          : { x: 1, y: 0, z: 0 }
      // 胶囊圆柱轴线 C 严格垂直于行驶方向 R 且躺平在路面上（保持头偏上/左、不倒立）
      cylAxis = normVec(crossVec(nFloor, roadDir))
      if (cylAxis.y < -1e-4 || (Math.abs(cylAxis.y) <= 1e-4 && cylAxis.x < 0)) {
        cylAxis = { x: -cylAxis.x, y: -cylAxis.y, z: -cylAxis.z }
      }
      throwSpin = dx >= 0 ? 334 : -386
      toHandX = toCx + 44 * targetScale
      toHandY = toCy + 40 * targetScale
      plantedBrushX = toCx
      plantedBrushY = toCy + 10 * targetScale
      throwPeak = Math.min(132, 66 + dist * 0.16)
    }

    syncTargetCoords(toCx, toCy)

    const targetSelector =
      task.direction === 'to_canvas'
        ? '[data-monitor-sprite-slot]'
        : `[data-artist-sprite-target="${task.providerId}"]`
    let cachedTargetEl: HTMLElement | null = document.querySelector<HTMLElement>(targetSelector)

    const extractEulerDeg = (m: Mat3) => {
      const pitch = Math.asin(Math.max(-1, Math.min(1, m[7]))) * (180 / Math.PI)
      const yaw = Math.atan2(-m[6], m[8]) * (180 / Math.PI)
      const roll = Math.atan2(-m[1], m[4]) * (180 / Math.PI)
      return { yawDeg: yaw, pitchDeg: pitch, rollDeg: roll }
    }

    const makeBasisFromYZ = (
      yRaw: { x: number; y: number; z: number },
      zRaw: { x: number; y: number; z: number }
    ): Mat3 => {
      const y = normVec(yRaw)
      const x = normVec(crossVec(y, zRaw))
      const z = normVec(crossVec(x, y))
      return [x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z]
    }

    const sampleRollMatrix = (phiRad: number): Mat3 => {
      const c = Math.cos(phiRad)
      const s = Math.sin(phiRad)
      // phi=0 时正面朝上（+N_floor），随着滚动向前倒向 +R、贴向路面 -N_floor，形成严格无打滑直滚
      const faceDir = {
        x: c * nFloor.x + s * roadDir.x,
        y: c * nFloor.y + s * roadDir.y,
        z: c * nFloor.z + s * roadDir.z,
      }
      return makeBasisFromYZ(cylAxis, faceDir)
    }

    const museTurns = travelDistInit >= 340 ? 2 : 1
    const museTotalPhi = Math.PI * 2 * museTurns
    const seedreamPadCount = travelDistInit < 260 ? 1 : travelDistInit < 400 ? 2 : 3
    const geminiHopCount = travelDistInit < 290 ? 1 : 2
    const distFactor = clamp((travelDistInit - 220) / 480, 0, 1)

    const duration =
      task.providerId === 'gemini'
        ? geminiHopCount === 1
          ? 960
          : Math.round(1280 + 120 * distFactor)
        : task.providerId === 'muse'
          ? museTurns === 2
            ? 1760
            : 1480
          : task.providerId === 'seedream'
            ? seedreamPadCount === 1
              ? 960
              : seedreamPadCount === 2
                ? 1180
                : 1420
            : task.providerId === 'grok'
              ? Math.round(1340 + 120 * distFactor)
              : task.providerId === 'open'
                ? Math.round(1380 + 140 * distFactor)
                : Math.round(1420 + 140 * distFactor)
    // 延迟至首帧 rAF 再锁定起点时间，彻底消除组件挂载/上传同步耗时造成的首帧跳越
    let start: number | null = null

    const standY = { x: 0, y: 1, z: 0 }
    const standZ = { x: 0, y: 0, z: 1 }

    // Muse 独立飞投画笔轨迹：先把笔甩到终点插立待命，确认空手后才躺平贴地滚过去，滚抵起身后再接回手里
    const fromHandX = fromCx + 44 * baseScale
    const fromHandY = fromCy + (task.frustrated ? 46 : 40) * baseScale
    const startBrushRot = task.frustrated ? 12 : -24

    const sampleMuseBrush = (kRaw: number) => {
      const k = Math.min(1, Math.max(0, kRaw))
      if (k < 0.06) {
        // 原地向后拧身蓄力
        const u = k / 0.06
        const wind = Math.sin(u * Math.PI * 0.5)
        return {
          x: fromHandX - 10 * wind * baseScale,
          y: fromHandY - 5 * wind * baseScale,
          rotDeg: lerp(startBrushRot, -46, wind),
          scale: baseScale,
        }
      }
      if (k < 0.34) {
        // 高弧线甩向终点，空中翻滚 1 周后笔尖朝下斜插到终点
        const u = (k - 0.06) / 0.28
        const easeOut = 1 - Math.pow(1 - u, 1.55)
        const arc = Math.sin(u * Math.PI)
        const windStartX = fromHandX - 10 * baseScale
        const windStartY = fromHandY - 5 * baseScale
        return {
          x: lerp(windStartX, plantedBrushX, easeOut),
          y: lerp(windStartY, plantedBrushY, easeOut) - arc * throwPeak,
          rotDeg: -46 + throwSpin * easeOut,
          scale: lerp(baseScale, targetScale, easeOut) * (1 + 0.12 * arc),
        }
      }
      if (k < 0.87) {
        // 斜插在终点地面轻颤两下后安静待命，不碍着胶囊在地上滚
        const u = (k - 0.34) / 0.53
        const wobble = Math.exp(-u * 9.5) * Math.sin(u * Math.PI * 6) * 14
        const impactBounce = Math.exp(-u * 12) * Math.sin(u * Math.PI * 2) * 3
        return {
          x: plantedBrushX,
          y: plantedBrushY + impactBounce,
          rotDeg: -72 + wobble,
          scale: targetScale,
        }
      }
      // Muse 滚抵终点起身，把插在地上的画笔挑起来接回手里
      const u = (k - 0.87) / 0.13
      const catchEase = 1 - Math.pow(1 - u, 2.2)
      return {
        x: lerp(plantedBrushX, toHandX, catchEase),
        y: lerp(plantedBrushY, toHandY, catchEase) - Math.sin(u * Math.PI) * 14 * targetScale,
        rotDeg: lerp(-72, -24, catchEase),
        scale: targetScale,
      }
    }

    const sampleMuseRoll = (uRaw: number) => {
      const k = Math.min(1, Math.max(0, uRaw))
      // 从收起的胶囊按钮起飞时，在蓄力前段迅速展开至正常身形，让扔笔与滚地全过程清晰可见
      const museStartScale = fromIsCompactChip ? Math.max(baseScale, 84 / 112) : baseScale
      const popIn = fromIsCompactChip && k < 0.08 ? lerp(baseScale, museStartScale, easeInOutSine(k / 0.08)) : null
      const sc = popIn ?? lerp(museStartScale, targetScale, k)
      const lieLiftY = 10
      if (k < 0.14) {
        // 第1段：站在原地蓄力挥腕把画笔扔向终点
        const u = k / 0.14
        let yawDeg = 0
        let pitchDeg = 0
        let rollDeg = 0
        let stretch = 0
        if (u < 0.43) {
          const p = Math.sin((u / 0.43) * Math.PI * 0.5)
          yawDeg = -18 * p
          pitchDeg = 9 * p
          rollDeg = -10 * p
          stretch = -0.04 * p
        } else {
          const p = (u - 0.43) / 0.57
          const flick = Math.sin(p * Math.PI)
          const settle = Math.cos(Math.min(1, p * 1.45) * Math.PI * 0.5)
          yawDeg = -18 * settle + 16 * flick * dirSign
          pitchDeg = 9 * settle - 11 * flick
          rollDeg = -10 * settle + 12 * flick
          stretch = 0.05 * flick
        }
        return {
          x: fromCx,
          y: fromCy,
          matrix: undefined,
          yawDeg,
          pitchDeg,
          rollDeg,
          liftY: 0,
          sx: sc * (1 - stretch * 0.65),
          sy: sc * (1 + stretch),
        }
      }
      if (k < 0.28) {
        // 第2段：画笔已飞出，确认空手后就地平稳倒伏到 3D 平坦路面上，零弹跳
        const u = (k - 0.14) / 0.14
        const tipEase = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2
        const thud = u > 0.72 ? Math.sin(((u - 0.72) / 0.28) * Math.PI) : 0
        const mat = makeBasisFromYZ(
          {
            x: lerp(standY.x, cylAxis.x, tipEase),
            y: lerp(standY.y, cylAxis.y, tipEase),
            z: lerp(standY.z, cylAxis.z, tipEase),
          },
          {
            x: lerp(standZ.x, nFloor.x, tipEase),
            y: lerp(standZ.y, nFloor.y, tipEase),
            z: lerp(standZ.z, nFloor.z, tipEase),
          }
        )
        const euler = extractEulerDeg(mat)
        return {
          x: fromCx,
          y: fromCy,
          matrix: mat,
          ...euler,
          liftY: lieLiftY * tipEase,
          sx: sc * (1 + 0.05 * thud),
          sy: sc * (1 - 0.05 * thud),
        }
      }
      if (k < 0.87) {
        // 第3段：无笔轻装、圆柱面完全贴合平坦路面，沿唯一直线轨迹平稳慢速滚转过去
        const u = (k - 0.28) / 0.59
        const rollEase = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2
        const mat = sampleRollMatrix(museTotalPhi * rollEase)
        const euler = extractEulerDeg(mat)
        return {
          x: lerp(fromCx, toCx, rollEase),
          y: lerp(fromCy, toCy, rollEase),
          matrix: mat,
          ...euler,
          liftY: lieLiftY,
          sx: sc,
          sy: sc,
        }
      }
      // 第4段：滚抵终点后从路面平稳站直并接回画笔
      const u = (k - 0.87) / 0.13
      const standEase = 1 - Math.pow(1 - u, 2.2)
      const pop = Math.sin(u * Math.PI)
      const mat = makeBasisFromYZ(
        {
          x: lerp(cylAxis.x, standY.x, standEase),
          y: lerp(cylAxis.y, standY.y, standEase),
          z: lerp(cylAxis.z, standY.z, standEase),
        },
        {
          x: lerp(nFloor.x, standZ.x, standEase),
          y: lerp(nFloor.y, standZ.y, standEase),
          z: lerp(nFloor.z, standZ.z, standEase),
        }
      )
      const euler = extractEulerDeg(mat)
      return {
        x: toCx,
        y: toCy,
        matrix: mat,
        ...euler,
        liftY: lieLiftY * (1 - standEase),
        sx: sc * (1 - 0.04 * pop),
        sy: sc * (1 + 0.06 * pop),
      }
    }

    let targetDirty = false
    const markTargetDirty = () => {
      targetDirty = true
    }
    const targetRo =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(markTargetDirty) : null
    if (targetRo && cachedTargetEl) targetRo.observe(cachedTargetEl)
    window.addEventListener('resize', markTargetDirty, { passive: true })
    window.addEventListener('scroll', markTargetDirty, { capture: true, passive: true })

    let rafId = 0
    const step = (now: number) => {
      // 仅在目标节点重连、尺寸变化或窗口滚动/缩放时刷新终点坐标，避免每帧强制同步重排
      if (!cachedTargetEl || !cachedTargetEl.isConnected) {
        cachedTargetEl = document.querySelector<HTMLElement>(targetSelector)
        if (targetRo && cachedTargetEl) {
          targetRo.disconnect()
          targetRo.observe(cachedTargetEl)
        }
        targetDirty = true
      }
      if (targetDirty && cachedTargetEl) {
        targetDirty = false
        const liveRect = cachedTargetEl.getBoundingClientRect()
        if (liveRect.width > 0 && liveRect.height > 0) {
          syncTargetCoords(
            liveRect.left + liveRect.width * 0.5,
            liveRect.top + liveRect.height * 0.5
          )
        }
      }

      if (start === null) start = now
      const t = Math.min(1, Math.max(0, (now - start) / duration))
      // 从收起胶囊起飞时，前 7% 迅速展开到标准精灵尺寸，确保全部 6 位精灵的开场演出都清晰可辨
      const fullStartScale = fromIsCompactChip ? Math.max(baseScale, 84 / 112) : baseScale
      const storyEndScale = toIsCompactChip ? Math.max(targetScale, 84 / 112) : targetScale
      const baseSizeScale =
        fromIsCompactChip && t < 0.07
          ? lerp(baseScale, fullStartScale, easeInOutSine(t / 0.07))
          : toIsCompactChip && t > 0.9
            ? lerp(storyEndScale, targetScale, easeInOutSine((t - 0.9) / 0.1))
            : lerp(fullStartScale, storyEndScale, easeInOutSine(t))

      let curX = fromCx
      let curY = fromCy
      let rotDeg = 0
      let sx = baseSizeScale
      let sy = baseSizeScale
      let opacity = 1

      if (task.providerId === 'gpt') {
        // GPT：画笔架到头顶变身竹蜻蜓起降（画笔上头 3D 水平高速旋转 -> 垂直升空 -> 悠闲倾斜巡航 -> 悬停缓降 -> 画笔优雅回手）
        const hoverY = Math.min(fromCy, toCy) - 68
        const takeOffApexX = fromCx
        const takeOffApexY = fromCy - 56
        const landingHoverX = toCx
        const landingHoverY = toCy - 56
        const cruiseDir = Math.abs(dx) >= 12 ? Math.sign(dx) : dirSign
        const headOffset = 46 * baseSizeScale
        let bodyPitch = 0
        let bodyYaw = 0
        let bodyRoll = 0
        let lookX = 0
        let lookY = 0
        let petalSpinRad = t * Math.PI * 1.6 * dirSign

        if (t < 0.24) {
          // 1. 原地抬头仰望头顶的画笔竹蜻蜓起旋，脚下吹出翠绿起飞气流
          const u = t / 0.24
          const lookUp = easeInOutSine(Math.min(1, u / 0.65))
          curX = fromCx
          curY = fromCy - Math.sin(u * Math.PI) * 3
          bodyPitch = 10 * lookUp
          lookY = -0.55 * lookUp
          const rev = u > 0.4 ? Math.sin(((u - 0.4) / 0.6) * Math.PI * 2) * 0.025 : 0
          sx = baseSizeScale * (1 + rev)
          sy = baseSizeScale * (1 - rev)
        } else if (t < 0.44) {
          // 2. 竹蜻蜓呼呼拉起，垂直升空悬停
          const u = (t - 0.24) / 0.2
          const lift = easeInOutCubic(u)
          curX = fromCx
          curY = lerp(fromCy, takeOffApexY, lift)
          bodyPitch = lerp(10, -4, lift)
          lookY = lerp(-0.55, 0.15, lift)
          sx = baseSizeScale * (1 - 0.03 * Math.sin(u * Math.PI))
          sy = baseSizeScale * (1 + 0.05 * Math.sin(u * Math.PI))
        } else if (t < 0.78) {
          // 3. 像哆啦A梦戴竹蜻蜓一样悠闲轻倾巡航至终点正上方
          const u = (t - 0.44) / 0.34
          const cruise = easeInOutCubic(u)
          const arch = Math.sin(u * Math.PI)
          curX = lerp(takeOffApexX, landingHoverX, cruise) + (isMostlyVertical ? perpX * arch * 46 : 0)
          curY = lerp(takeOffApexY, landingHoverY, cruise) + (hoverY - lerp(takeOffApexY, landingHoverY, 0.5)) * arch * 0.55
          rotDeg = cruiseDir * 11 * arch
          bodyPitch = -4 - 8 * arch
          bodyYaw = cruiseDir * 18 * arch
          bodyRoll = cruiseDir * 12 * arch
          lookX = cruiseDir * 0.55 * arch
          lookY = 0.22 * arch
        } else {
          // 4. 终点正上方悬停缓降 -> 轻压落地回弹
          const u = (t - 0.78) / 0.22
          const drop = easeInOutCubic(u)
          curX = toCx
          curY = lerp(landingHoverY, toCy, drop)
          bodyPitch = -4 * (1 - drop)
          lookY = 0.15 * (1 - drop)
          const thud = u > 0.68 ? Math.sin(((u - 0.68) / 0.32) * Math.PI) : 0
          sx = baseSizeScale * (1 + 0.13 * thud)
          sy = baseSizeScale * (1 - 0.13 * thud)
        }

        // 头顶竹蜻蜓挂载点（随机身倾角严丝合缝贴合头顶正中）
        const rotRad = (rotDeg * Math.PI) / 180
        const headX = curX + Math.sin(rotRad) * headOffset
        const headY = curY - Math.cos(rotRad) * headOffset

        // 画笔竹蜻蜓三段编排：0..0.14 跳上头顶放平 -> 0.14..0.86 水平 3D 高速旋满 5 圈（1800°）-> 0.86..1.00 优雅落回右掌
        let brushX = headX
        let brushY = headY
        let brushRotX = 68
        let brushRotZ = 0
        let haloOpacity = 0
        if (t < 0.14) {
          const u = easeInOutCubic(t / 0.14)
          const hopArc = Math.sin((t / 0.14) * Math.PI) * 16
          brushX = lerp(fromHandX, headX, u)
          brushY = lerp(fromHandY, headY, u) - hopArc
          brushRotX = lerp(0, 68, u)
          brushRotZ = lerp(startBrushRot, 0, u)
        } else if (t < 0.86) {
          const s = (t - 0.14) / 0.72
          const spinEase = s < 0.5 ? 2 * s * s : 1 - Math.pow(-2 * s + 2, 2) / 2
          brushX = headX
          brushY = headY
          brushRotX = 68
          brushRotZ = 1800 * spinEase * dirSign
          haloOpacity = Math.sin(s * Math.PI) * 0.88
        } else {
          const u = easeInOutCubic((t - 0.86) / 0.14)
          const hopArc = Math.sin(((t - 0.86) / 0.14) * Math.PI) * 14
          brushX = lerp(headX, toHandX, u)
          brushY = lerp(headY, toHandY, u) - hopArc
          brushRotX = lerp(68, 0, u)
          brushRotZ = lerp(0, -24, u)
        }

        overridePoseRef.current = {
          yawDeg: bodyYaw,
          pitchDeg: bodyPitch,
          rollDeg: bodyRoll,
          lookX,
          lookY,
          liftY: 0,
          spinRad: petalSpinRad,
        }

        const gptBrushEl = gptBrushRef.current
        if (gptBrushEl) {
          let bOp = 1
          if (fromIsCompactChip && t < 0.08) bOp = easeInOutSine(t / 0.08)
          else if (toIsCompactChip && t > 0.9) bOp = easeInOutSine((1 - t) / 0.1)
          gptBrushEl.style.opacity = bOp.toFixed(3)
          gptBrushEl.style.transform = `translate3d(${brushX.toFixed(2)}px, ${brushY.toFixed(2)}px, 0) rotate(${rotDeg.toFixed(1)}deg) perspective(420px) rotateX(${brushRotX.toFixed(1)}deg) rotateZ(${brushRotZ.toFixed(1)}deg) scale(${baseSizeScale.toFixed(4)})`
        }

        // 头顶竹蜻蜓半透明旋转风盘（精确贴合画笔 3D 水平旋转椭圆）
        const haloEl = gptRotorHaloRef.current
        if (haloEl) {
          haloEl.style.opacity = haloOpacity.toFixed(3)
          haloEl.style.transform = `translate3d(${headX.toFixed(2)}px, ${headY.toFixed(2)}px, 0) rotate(${rotDeg.toFixed(1)}deg) scale(${(baseSizeScale * 1.12).toFixed(3)}, ${(baseSizeScale * 0.36).toFixed(3)}) rotate(${brushRotZ.toFixed(1)}deg)`
        }
        // 起飞与着陆两道翠绿下洗气流环
        const takeoffRing = gptWindRingRefs.current[0]
        if (takeoffRing) {
          if (t > 0.08 && t < 0.46) {
            const wu = (t - 0.08) / 0.38
            const wScale = 0.4 + wu * 1.45
            takeoffRing.style.opacity = (Math.sin(wu * Math.PI) * 0.8).toFixed(3)
            takeoffRing.style.transform = `translate3d(${fromCx.toFixed(2)}px, ${(fromCy + 16).toFixed(2)}px, 0) scale(${wScale.toFixed(3)}, ${(wScale * 0.36).toFixed(3)})`
          } else {
            takeoffRing.style.opacity = '0'
          }
        }
        const landRing = gptWindRingRefs.current[1]
        if (landRing) {
          if (t > 0.82 && t < 1) {
            const wu = (t - 0.82) / 0.18
            const wScale = 0.45 + wu * 1.35
            landRing.style.opacity = ((1 - wu) * 0.85).toFixed(3)
            landRing.style.transform = `translate3d(${toCx.toFixed(2)}px, ${(toCy + 20).toFixed(2)}px, 0) scale(${wScale.toFixed(3)}, ${(wScale * 0.36).toFixed(3)})`
          } else {
            landRing.style.opacity = '0'
          }
        }
      } else if (task.providerId === 'grok') {
        // Grok：黑洞虫洞撕裂传送（起点黑洞漩涡打开 -> 螺旋吸入奇点消失 -> 空间折跃光丝 -> 终点黑洞撕开破洞弹出）
        const originEl = grokOriginPortalRef.current
        const destEl = grokDestPortalRef.current
        const beamEl = grokRiftBeamRef.current

        // 起点虫洞生命周期 0..0.52
        if (originEl) {
          if (t < 0.52) {
            const openU = t < 0.2 ? easeInOutSine(t / 0.2) : t > 0.4 ? 1 - easeInOutCubic((t - 0.4) / 0.12) : 1
            originEl.style.opacity = (openU * 0.96).toFixed(3)
            originEl.style.transform = `translate3d(${fromCx.toFixed(2)}px, ${fromCy.toFixed(2)}px, 0) scale(${(0.2 + openU * 1.05).toFixed(3)}) rotate(${(t * 720 * dirSign).toFixed(1)}deg)`
          } else {
            originEl.style.opacity = '0'
          }
        }
        // 终点虫洞生命周期 0.48..1.0
        if (destEl) {
          if (t > 0.48) {
            const openU = t < 0.62 ? easeInOutSine((t - 0.48) / 0.14) : t > 0.86 ? 1 - easeInOutCubic((t - 0.86) / 0.14) : 1
            destEl.style.opacity = (openU * 0.96).toFixed(3)
            destEl.style.transform = `translate3d(${toCx.toFixed(2)}px, ${toCy.toFixed(2)}px, 0) scale(${(0.2 + openU * 1.1).toFixed(3)}) rotate(${(-t * 760 * dirSign).toFixed(1)}deg)`
          } else {
            destEl.style.opacity = '0'
          }
        }
        // 空间折跃光丝 0.42..0.64
        if (beamEl) {
          if (t > 0.42 && t < 0.64) {
            const bu = (t - 0.42) / 0.22
            const bAngle = (Math.atan2(dy, dx) * 180) / Math.PI
            const bLen = Math.max(20, Math.hypot(dx, dy))
            const bOpacity = Math.sin(bu * Math.PI)
            const bScaleX = Math.sin(bu * Math.PI * 0.85)
            beamEl.style.opacity = (bOpacity * 0.92).toFixed(3)
            beamEl.style.width = `${bLen.toFixed(1)}px`
            beamEl.style.transform = `translate3d(${fromCx.toFixed(2)}px, ${fromCy.toFixed(2)}px, 0) rotate(${bAngle.toFixed(2)}deg) scaleX(${bScaleX.toFixed(3)})`
          } else {
            beamEl.style.opacity = '0'
          }
        }

        if (t < 0.22) {
          // 1. 好奇低头看脚下打开的黑洞，微微后仰蓄力
          const u = easeInOutSine(t / 0.22)
          curX = fromCx
          curY = fromCy - Math.sin(u * Math.PI) * 12
          sx = baseSizeScale * (1 + 0.06 * Math.sin(u * Math.PI))
          sy = baseSizeScale * (1 - 0.04 * Math.sin(u * Math.PI))
          overridePoseRef.current = {
            yawDeg: -22 * u * dirSign,
            pitchDeg: -24 * u,
            rollDeg: -10 * u * dirSign,
            lookX: 0,
            lookY: 0.6 * u,
            liftY: 0,
          }
        } else if (t < 0.46) {
          // 2. 螺旋扭曲吸入奇点（面条化收缩至 0）
          const u = (t - 0.22) / 0.24
          const suck = Math.pow(u, 1.8)
          const swirlAngle = u * Math.PI * 2.4 * dirSign
          const swirlR = (1 - suck) * 14 * Math.sin(u * Math.PI)
          curX = fromCx + Math.cos(swirlAngle) * swirlR
          curY = fromCy + Math.sin(swirlAngle) * swirlR
          const shrink = Math.max(0.02, 1 - suck)
          sx = baseSizeScale * shrink * (1 - 0.28 * Math.sin(u * Math.PI))
          sy = baseSizeScale * shrink * (1 + 0.35 * Math.sin(u * Math.PI))
          rotDeg = 420 * suck * dirSign
          opacity = 1 - Math.pow(u, 2.2)
          overridePoseRef.current = {
            yawDeg: (-22 + 380 * suck) * dirSign,
            pitchDeg: -24 + 44 * suck,
            rollDeg: 28 * suck * dirSign,
            lookX: 0,
            lookY: 0,
            liftY: 0,
          }
        } else if (t < 0.58) {
          // 3. 虫洞通道隐身折跃
          curX = toCx
          curY = toCy
          sx = 0.02
          sy = 0.02
          opacity = 0
          overridePoseRef.current = { yawDeg: 0, pitchDeg: 0, rollDeg: 0, lookX: 0, lookY: 0, liftY: 0 }
        } else {
          // 4. 从终点黑洞高速破洞冲出 + 帅气回弹落稳
          const u = (t - 0.58) / 0.42
          const popEase = easeInOutCubic(Math.min(1, u / 0.72))
          const overshoot = Math.sin(u * Math.PI) * 0.26 * (1 - u * 0.35)
          const popScale = lerp(0.06, 1, popEase) + overshoot
          curX = toCx
          curY = toCy - Math.sin(u * Math.PI) * 26
          sx = baseSizeScale * popScale
          sy = baseSizeScale * popScale
          rotDeg = (1 - easeInOutCubic(u)) * -220 * dirSign
          opacity = Math.min(1, u / 0.16)
          overridePoseRef.current = {
            yawDeg: (1 - easeInOutCubic(u)) * 360 * dirSign,
            pitchDeg: Math.sin(u * Math.PI) * 24,
            rollDeg: Math.sin(u * Math.PI) * -18 * dirSign,
            lookX: 0,
            lookY: 0,
            liftY: 0,
          }
        }
      } else if (task.providerId === 'muse') {
        const pose = sampleMuseRoll(t)
        curX = pose.x
        curY = pose.y
        sx = pose.sx
        sy = pose.sy
        overridePoseRef.current = {
          yawDeg: pose.yawDeg,
          pitchDeg: pose.pitchDeg,
          rollDeg: pose.rollDeg,
          lookX: 0,
          lookY: 0,
          liftY: pose.liftY,
          matrix: pose.matrix,
        }

        const brushEl = museBrushRef.current
        if (brushEl) {
          const bp = sampleMuseBrush(t)
          brushEl.style.transform = `translate3d(${bp.x.toFixed(2)}px, ${bp.y.toFixed(2)}px, 0) rotate(${bp.rotDeg.toFixed(2)}deg) scale(${bp.scale.toFixed(4)})`
        }

        MUSE_TRAIL_NOTES.forEach((spec, idx) => {
          const noteEl = noteNodeRefs.current[idx]
          if (!noteEl) return
          const tRoll = t - 0.28
          const tNote = tRoll - spec.lag
          if (tNote <= 0 || t >= 0.96) {
            noteEl.style.opacity = '0'
            return
          }
          const pNote = sampleMuseRoll(0.28 + tNote)
          const life = Math.sin(Math.min(1, tNote / 0.85) * Math.PI)
          const fadeOut = t > 0.82 ? Math.max(0, (0.96 - t) / 0.14) : 1
          const nx = pNote.x + spec.dx * dirSign
          const ny = pNote.y + spec.dy - (t - tNote) * 28
          const nScale = (0.7 + 0.35 * life) * pNote.sx
          noteEl.style.opacity = (life * fadeOut * 0.92).toFixed(3)
          noteEl.style.transform = `translate3d(${nx.toFixed(2)}px, ${ny.toFixed(2)}px, 0) rotate(${(spec.rot + Math.sin(t * 14 + idx) * 8).toFixed(2)}deg) scale(${nScale.toFixed(3)})`
        })
      } else if (task.providerId === 'seedream') {
        // Seedream：按飞行距离自适应 1~3 块发光悬浮音浪琴键踏板（短距 1 跳、中距 2 跳、长距 3 跳），每踩一块下陷并荡开音波环
        const padLateral = clamp(Math.hypot(dx, dy) * 0.24, 44, isMostlyVertical ? 82 : 66)
        const pads =
          seedreamPadCount === 1
            ? [
                {
                  x: lerp(fromCx, toCx, 0.5) - perpX * padLateral,
                  y: lerp(fromCy, toCy, 0.5) - perpY * padLateral + (isMostlyVertical ? 0 : -18),
                  hitAt: 0.48,
                },
              ]
            : seedreamPadCount === 2
              ? [
                  {
                    x: lerp(fromCx, toCx, 0.34) - perpX * padLateral,
                    y: lerp(fromCy, toCy, 0.34) - perpY * padLateral + (isMostlyVertical ? 0 : -16),
                    hitAt: 0.32,
                  },
                  {
                    x: lerp(fromCx, toCx, 0.68) + perpX * padLateral,
                    y: lerp(fromCy, toCy, 0.68) + perpY * padLateral + (isMostlyVertical ? 0 : -20),
                    hitAt: 0.66,
                  },
                ]
              : [
                  {
                    x: lerp(fromCx, toCx, 0.26) - perpX * padLateral,
                    y: lerp(fromCy, toCy, 0.26) - perpY * padLateral + (isMostlyVertical ? 0 : -14),
                    hitAt: 0.24,
                  },
                  {
                    x: lerp(fromCx, toCx, 0.54) + perpX * padLateral,
                    y: lerp(fromCy, toCy, 0.54) + perpY * padLateral + (isMostlyVertical ? 0 : -26),
                    hitAt: 0.5,
                  },
                  {
                    x: lerp(fromCx, toCx, 0.8) - perpX * (padLateral * 0.65),
                    y: lerp(fromCy, toCy, 0.8) - perpY * (padLateral * 0.65) + (isMostlyVertical ? 0 : -16),
                    hitAt: 0.76,
                  },
                ]

        // 更新发光琴键与被踩中的音波涟漪（短距未用到的槽位保持隐藏）
        for (let idx = 0; idx < SEEDREAM_PAD_COLORS.length; idx++) {
          const pad = pads[idx]
          const padEl = seedreamPadRefs.current[idx]
          const ripEl = seedreamRippleRefs.current[idx]
          if (!pad) {
            if (padEl) padEl.style.opacity = '0'
            if (ripEl) ripEl.style.opacity = '0'
            continue
          }
          const appearAt = Math.max(0, pad.hitAt - 0.18)
          const vanishAt = Math.min(1, pad.hitAt + 0.26)
          if (padEl) {
            if (t >= appearAt && t <= vanishAt) {
              const fadeIn = Math.min(1, (t - appearAt) / 0.08)
              const fadeOut = t > vanishAt - 0.1 ? Math.max(0, (vanishAt - t) / 0.1) : 1
              const sinceHit = t - pad.hitAt
              const pressDepth =
                sinceHit >= -0.02 && sinceHit < 0.12
                  ? Math.sin(((sinceHit + 0.02) / 0.14) * Math.PI) * 10
                  : 0
              const glowBoost = sinceHit >= -0.02 && sinceHit < 0.14 ? 1.18 : 1
              padEl.style.opacity = (fadeIn * fadeOut * 0.96).toFixed(3)
              padEl.style.transform = `translate3d(${pad.x.toFixed(2)}px, ${(pad.y + 34 + pressDepth).toFixed(2)}px, 0) scale(${(fadeIn * glowBoost).toFixed(3)}, ${(fadeIn * (1 - pressDepth * 0.02)).toFixed(3)})`
            } else {
              padEl.style.opacity = '0'
            }
          }
          if (ripEl) {
            const sinceHit = t - pad.hitAt
            if (sinceHit >= 0 && sinceHit < 0.24) {
              const ru = sinceHit / 0.24
              const rScale = 0.5 + ru * 1.85
              ripEl.style.opacity = ((1 - ru) * 0.88).toFixed(3)
              ripEl.style.transform = `translate3d(${pad.x.toFixed(2)}px, ${(pad.y + 34).toFixed(2)}px, 0) scale(${rScale.toFixed(3)}, ${(rScale * 0.42).toFixed(3)})`
            } else {
              ripEl.style.opacity = '0'
            }
          }
        }

        // 弹性连跳：P0 -> Pad0 -> ... -> Dest，最后一段高跃 360° 旋体落位
        const waypoints = [
          { x: fromCx, y: fromCy, at: 0 },
          ...pads.map((p) => ({ x: p.x, y: p.y, at: p.hitAt })),
          { x: toCx, y: toCy, at: 1 },
        ]
        const lastSeg = waypoints.length - 2
        let seg = 0
        while (seg < lastSeg && t >= waypoints[seg + 1]!.at) seg++
        const wpA = waypoints[seg]!
        const wpB = waypoints[seg + 1]!
        const u = clamp((t - wpA.at) / Math.max(0.001, wpB.at - wpA.at), 0, 1)
        const jumpArc = Math.sin(u * Math.PI)
        const jumpHeight = seg === lastSeg ? 58 : 44
        curX = lerp(wpA.x, wpB.x, easeInOutSine(u))
        curY = lerp(wpA.y, wpB.y, easeInOutSine(u)) - jumpArc * jumpHeight
        // 踩键瞬间强弹性挤压、腾空拉伸
        const impact = u < 0.14 ? Math.sin((u / 0.14) * Math.PI) : u > 0.86 ? Math.sin(((1 - u) / 0.14) * Math.PI) : 0
        sx = baseSizeScale * (1 + impact * 0.2 - jumpArc * 0.08)
        sy = baseSizeScale * (1 - impact * 0.2 + jumpArc * 0.12)
        const leanDir = wpB.x >= wpA.x ? 1 : -1
        rotDeg = seg === lastSeg ? 360 * easeInOutCubic(u) * dirSign : leanDir * 14 * jumpArc
        overridePoseRef.current = {
          yawDeg: seg === lastSeg ? 360 * easeInOutCubic(u) * dirSign : leanDir * 28 * jumpArc,
          pitchDeg: jumpArc * 18 - impact * 16,
          rollDeg: leanDir * 16 * jumpArc,
          lookX: leanDir * 0.65 * jumpArc,
          lookY: -jumpArc * 0.35,
          liftY: 0,
        }
      } else if (task.providerId === 'open') {
        // Open：开源魔方解构分流（Git Fork -> 三路并行数据包 -> 终点磁吸拼装 + 编译框 [ ] 锁紧）
        const frameEl = openFrameRef.current
        if (frameEl) {
          if (t > 0.78 && t < 1) {
            const fu = (t - 0.78) / 0.22
            const snap = easeInOutCubic(Math.min(1, fu / 0.45))
            const fade = fu > 0.55 ? 1 - (fu - 0.55) / 0.45 : 1
            frameEl.style.opacity = (snap * fade * 0.95).toFixed(3)
            frameEl.style.transform = `translate3d(${toCx.toFixed(2)}px, ${toCy.toFixed(2)}px, 0) scale(${lerp(1.42, 1.0, snap).toFixed(3)})`
          } else {
            frameEl.style.opacity = '0'
          }
        }

        // 6 枚代码包与小方块：爆散 -> 三路并行弧轨传输 -> 汇聚磁吸拼回
        const laneSpread = isMostlyVertical ? 82 : 68
        OPEN_CODE_PACKETS.forEach((pkt, idx) => {
          const pktEl = openPacketRefs.current[idx]
          if (!pktEl) return
          if (t < 0.06 || t > 0.9) {
            pktEl.style.opacity = '0'
            return
          }
          let px = fromCx
          let py = fromCy
          let pScale = 1
          let pOp = 1
          let pRot = 0
          if (t < 0.26) {
            const u = easeInOutCubic((t - 0.06) / 0.2)
            px = fromCx + pkt.burstX * u
            py = fromCy + pkt.burstY * u
            pScale = lerp(0.25, 1.05, u)
            pOp = Math.min(1, u * 1.6)
            pRot = pkt.spin * 0.25 * u
          } else if (t < 0.72) {
            const rawU = clamp((t - 0.26 - pkt.lag) / (0.46 - pkt.lag * 0.5), 0, 1)
            const u = easeInOutCubic(rawU)
            const railArc = Math.sin(rawU * Math.PI)
            const startPx = fromCx + pkt.burstX * (1 - u)
            const startPy = fromCy + pkt.burstY * (1 - u)
            px = lerp(startPx, toCx, u) + perpX * pkt.lane * laneSpread * railArc
            py = lerp(startPy, toCy, u) + perpY * pkt.lane * laneSpread * railArc
            pScale = 1.05 + 0.12 * railArc
            pOp = 0.96
            pRot = pkt.spin * (0.25 + rawU * 1.15)
          } else {
            const u = easeInOutCubic((t - 0.72) / 0.18)
            px = toCx
            py = toCy
            pScale = lerp(1.0, 0.18, u)
            pOp = 1 - u
            pRot = pkt.spin * 1.4
          }
          pktEl.style.opacity = pOp.toFixed(3)
          pktEl.style.transform = `translate3d(${px.toFixed(2)}px, ${py.toFixed(2)}px, 0) rotate(${pRot.toFixed(1)}deg) scale(${(pScale * baseSizeScale).toFixed(3)})`
        })

        if (t < 0.24) {
          // 1. 原地 3D 拧转并解构收缩隐去
          const u = easeInOutCubic(t / 0.24)
          curX = fromCx
          curY = fromCy
          const shrink = lerp(1, 0.18, u)
          sx = baseSizeScale * shrink
          sy = sx
          opacity = 1 - u
          overridePoseRef.current = {
            yawDeg: 180 * u * dirSign,
            pitchDeg: 28 * u,
            rollDeg: -20 * u * dirSign,
            lookX: 0,
            lookY: 0,
            liftY: 0,
          }
        } else if (t < 0.72) {
          // 2. 本体隐身，由 6 枚模块数据包在空中并行传输
          curX = toCx
          curY = toCy
          sx = 0.15
          sy = 0.15
          opacity = 0
          overridePoseRef.current = { yawDeg: 180 * dirSign, pitchDeg: 24, rollDeg: 0, lookX: 0, lookY: 0, liftY: 0 }
        } else {
          // 3. 终点磁吸重装魔方实体化 + 3D 咔哒拧正
          const u = (t - 0.72) / 0.28
          const assemble = easeInOutCubic(Math.min(1, u / 0.72))
          const lockPop = Math.sin(u * Math.PI) * 0.18
          curX = toCx
          curY = toCy
          sx = baseSizeScale * (lerp(0.24, 1, assemble) + lockPop)
          sy = sx
          opacity = Math.min(1, u / 0.22)
          overridePoseRef.current = {
            yawDeg: (180 + 180 * assemble) * dirSign,
            pitchDeg: 24 * (1 - assemble),
            rollDeg: Math.sin(u * Math.PI) * 14 * dirSign,
            lookX: 0,
            lookY: 0,
            liftY: 0,
          }
        }
      } else {
        // Gemini：按飞行距离自适应折线瞬移（短距 1 次中转闪现、长距 2 次左右折线瞬移 + 彩虹星芒残影与激光轨迹）
        const zigSpan = clamp(Math.hypot(dx, dy) * 0.28, 56, isMostlyVertical ? 112 : 96)
        const pts =
          geminiHopCount === 1
            ? [
                { x: fromCx, y: fromCy },
                {
                  x: lerp(fromCx, toCx, 0.5) - perpX * zigSpan,
                  y: lerp(fromCy, toCy, 0.5) - perpY * zigSpan,
                },
                { x: toCx, y: toCy },
              ]
            : [
                { x: fromCx, y: fromCy },
                {
                  x: lerp(fromCx, toCx, 0.34) - perpX * zigSpan,
                  y: lerp(fromCy, toCy, 0.34) - perpY * zigSpan,
                },
                {
                  x: lerp(fromCx, toCx, 0.7) + perpX * zigSpan,
                  y: lerp(fromCy, toCy, 0.7) + perpY * zigSpan,
                },
                { x: toCx, y: toCy },
              ]
        const blinkTimes = geminiHopCount === 1 ? [0.22, 0.62] : [0.16, 0.44, 0.7]
        const finalArriveAt = blinkTimes[blinkTimes.length - 1]!

        // 更新彩虹四角星残影 + 瞬闪折线光束（短距未用到的槽位保持隐藏）
        for (let idx = 0; idx < GEMINI_BLINK_COLORS.length; idx++) {
          const bt = blinkTimes[idx]
          const ghostEl = geminiGhostRefs.current[idx]
          const streakEl = geminiStreakRefs.current[idx]
          if (bt === undefined) {
            if (ghostEl) ghostEl.style.opacity = '0'
            if (streakEl) streakEl.style.opacity = '0'
            continue
          }
          const pA = pts[idx]!
          const pB = pts[idx + 1]!
          if (ghostEl) {
            const since = t - bt
            if (since >= 0 && since < 0.34) {
              const gu = since / 0.34
              const gScale = lerp(0.95, 1.45, easeInOutSine(gu)) * baseSizeScale
              ghostEl.style.opacity = ((1 - gu) * 0.92).toFixed(3)
              ghostEl.style.transform = `translate3d(${pA.x.toFixed(2)}px, ${pA.y.toFixed(2)}px, 0) rotate(${(idx * 35 + gu * 90).toFixed(1)}deg) scale(${gScale.toFixed(3)})`
            } else {
              ghostEl.style.opacity = '0'
            }
          }
          if (streakEl) {
            const since = t - bt
            if (since >= 0 && since < 0.22) {
              const su = since / 0.22
              const sDx = pB.x - pA.x
              const sDy = pB.y - pA.y
              const sLen = Math.max(16, Math.hypot(sDx, sDy))
              const sAng = (Math.atan2(sDy, sDx) * 180) / Math.PI
              streakEl.style.opacity = ((1 - su) * 0.95).toFixed(3)
              streakEl.style.width = `${sLen.toFixed(1)}px`
              streakEl.style.transform = `translate3d(${pA.x.toFixed(2)}px, ${pA.y.toFixed(2)}px, 0) rotate(${sAng.toFixed(2)}deg) scaleY(${(1 - su * 0.75).toFixed(3)})`
            } else {
              streakEl.style.opacity = '0'
            }
          }
        }

        // 终点星芒大绽放环
        const burstEl = geminiBurstRef.current
        if (burstEl) {
          if (t >= finalArriveAt && t < 1) {
            const bu = (t - finalArriveAt) / (1 - finalArriveAt)
            const bScale = lerp(0.35, 1.95, easeInOutCubic(bu)) * baseSizeScale
            burstEl.style.opacity = ((1 - bu) * 0.95).toFixed(3)
            burstEl.style.transform = `translate3d(${toCx.toFixed(2)}px, ${toCy.toFixed(2)}px, 0) rotate(${(bu * 75).toFixed(1)}deg) scale(${bScale.toFixed(3)})`
          } else {
            burstEl.style.opacity = '0'
          }
        }

        const firstBlink = blinkTimes[0]!
        if (t < firstBlink) {
          // 起点聚光闪缩准备第一闪
          const u = easeInOutSine(t / firstBlink)
          curX = pts[0]!.x
          curY = pts[0]!.y - u * 8
          const shrink = lerp(1, 0.35, u)
          sx = baseSizeScale * shrink
          sy = sx
          opacity = lerp(1, 0.85, u)
          overridePoseRef.current = { yawDeg: 140 * u * dirSign, pitchDeg: -10 * u, rollDeg: 12 * u * dirSign, lookX: 0, lookY: 0, liftY: 0 }
        } else if (t < finalArriveAt) {
          // 中转折线点（短距仅 1 个中转点，长距 2 个左右交替中转点）
          const midIdx = geminiHopCount === 2 && t >= blinkTimes[1]! ? 2 : 1
          const segStart = blinkTimes[midIdx - 1]!
          const segEnd = blinkTimes[midIdx]!
          const u = (t - segStart) / Math.max(0.001, segEnd - segStart)
          const poseSide = midIdx === 1 ? -1 : 1
          curX = pts[midIdx]!.x
          curY = pts[midIdx]!.y
          const popIn = u < 0.32 ? easeInOutSine(u / 0.32) : 1
          const popOut = u > 0.74 ? easeInOutSine((u - 0.74) / 0.26) : 0
          const sc = lerp(0.32, 1.05, popIn) * lerp(1, 0.34, popOut)
          sx = baseSizeScale * sc
          sy = sx
          rotDeg = 14 * poseSide * (1 - popOut)
          opacity = lerp(0.95, 0.75, popOut)
          overridePoseRef.current = {
            yawDeg: -28 * poseSide * dirSign,
            pitchDeg: 8 * poseSide,
            rollDeg: 16 * poseSide,
            lookX: -0.75 * poseSide,
            lookY: -0.2,
            liftY: 0,
          }
        } else {
          // 终闪：瞬现终点 + 弹性星光绽放落稳
          const u = (t - finalArriveAt) / (1 - finalArriveAt)
          const s = easeInOutSine(u)
          const bloom = lerp(0.3, 1, s) + Math.sin(u * Math.PI) * 0.26 * (1 - u * 0.35)
          curX = toCx
          curY = toCy
          sx = baseSizeScale * bloom
          sy = sx
          rotDeg = 0
          opacity = lerp(0.85, 1, s)
          overridePoseRef.current = {
            yawDeg: (1 - s) * 240 * dirSign,
            pitchDeg: (1 - s) * -14,
            rollDeg: 0,
            lookX: 0,
            lookY: 0,
            liftY: 0,
          }
        }
      }

      if (fromIsCompactChip && t < 0.08) {
        opacity *= easeInOutSine(t / 0.08)
      } else if (toIsCompactChip && t > 0.9) {
        opacity *= easeInOutSine((1 - t) / 0.1)
      }

      node.style.transform = `translate3d(${(curX - fromCx).toFixed(2)}px, ${(curY - fromCy).toFixed(2)}px, 0) rotate(${rotDeg.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`
      node.style.opacity = opacity.toFixed(3)

      if (t < 1) {
        rafId = requestAnimationFrame(step)
      } else {
        onArriveRef.current(task.id)
      }
    }

    rafId = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(rafId)
      targetRo?.disconnect()
      window.removeEventListener('resize', markTargetDirty)
      window.removeEventListener('scroll', markTargetDirty, { capture: true })
    }
  }, [task])

  if (prefersReducedMotionNow()) return null
  const { baseScale: initScale, fromIsCompactChip: initFromCompact } =
    resolveTravelEndpointScales(task)

  return (
    <>
      {/* GPT 专属：起飞/降落翠绿气流环 + 螺旋桨风环 */}
      {task.providerId === 'gpt' && (
        <>
          {[0, 1].map((idx) => (
            <div
              key={`gpt-ring-${idx}`}
              ref={(el) => {
                gptWindRingRefs.current[idx] = el
              }}
              style={{
                position: 'fixed',
                left: -42,
                top: -42,
                width: 84,
                height: 84,
                opacity: 0,
                borderRadius: '9999px',
                border: '3px solid rgba(16, 185, 129, 0.72)',
                background: 'radial-gradient(circle, rgba(52, 211, 153, 0.18) 0%, transparent 70%)',
                willChange: 'transform, opacity',
              }}
            />
          ))}
          <div
            ref={gptRotorHaloRef}
            style={{
              position: 'fixed',
              left: -58,
              top: -58,
              width: 116,
              height: 116,
              opacity: 0,
              borderRadius: '9999px',
              border: '2.5px dashed rgba(16, 185, 129, 0.75)',
              background: 'conic-gradient(from 0deg, rgba(16,185,129,0.28), transparent 28%, rgba(52,211,153,0.24) 50%, transparent 78%, rgba(16,185,129,0.28))',
              willChange: 'transform, opacity',
            }}
          />
        </>
      )}

      {/* Grok 专属：纯黑事件视界 + 冷星白光子环虫洞漩涡与深空银白折跃光丝（对齐 Grok 自身深空光晕色系） */}
      {task.providerId === 'grok' && (
        <>
          <div
            ref={grokRiftBeamRef}
            style={{
              position: 'fixed',
              left: 0,
              top: -2,
              height: 4,
              opacity: 0,
              transformOrigin: '0 50%',
              borderRadius: '9999px',
              background:
                'linear-gradient(90deg, rgba(148,163,184,0.12), rgba(226,232,240,0.88) 44%, #FFFFFF 54%, rgba(51,65,85,0.2))',
              willChange: 'transform, opacity',
            }}
          />
          {[grokOriginPortalRef, grokDestPortalRef].map((portalRef, idx) => (
            <div
              key={`grok-portal-${idx}`}
              ref={portalRef}
              style={{
                position: 'fixed',
                left: -54,
                top: -54,
                width: 108,
                height: 108,
                opacity: 0,
                borderRadius: '9999px',
                background:
                  'radial-gradient(circle, #000000 0%, #02040A 40%, #0F172A 53%, rgba(226,232,240,0.82) 60%, rgba(100,116,139,0.34) 71%, transparent 82%)',
                border: '1.5px dashed rgba(226, 232, 240, 0.68)',
                willChange: 'transform, opacity',
              }}
            />
          ))}
        </>
      )}

      {/* Seedream 专属：3 块发光悬浮琴键踏板 + 踩键音波环 */}
      {task.providerId === 'seedream' &&
        SEEDREAM_PAD_COLORS.map((pad, idx) => (
          <div key={`sd-pad-wrap-${idx}`}>
            <div
              ref={(el) => {
                seedreamRippleRefs.current[idx] = el
              }}
              style={{
                position: 'fixed',
                left: -44,
                top: -44,
                width: 88,
                height: 88,
                opacity: 0,
                borderRadius: '9999px',
                border: `2.5px solid ${pad.ring}`,
                willChange: 'transform, opacity',
              }}
            />
            <div
              ref={(el) => {
                seedreamPadRefs.current[idx] = el
              }}
              style={{
                position: 'fixed',
                left: -34,
                top: -8,
                width: 68,
                height: 14,
                opacity: 0,
                borderRadius: '9999px',
                background: pad.bg,
                border: '1.5px solid rgba(255,255,255,0.85)',
                willChange: 'transform, opacity',
              }}
            />
          </div>
        ))}

      {/* Gemini 专属：三道瞬闪折线光束 + 三枚彩虹四角星残影 + 终点大星芒 */}
      {task.providerId === 'gemini' && (
        <>
          {GEMINI_BLINK_COLORS.map((color, idx) => (
            <div
              key={`gem-streak-${idx}`}
              ref={(el) => {
                geminiStreakRefs.current[idx] = el
              }}
              style={{
                position: 'fixed',
                left: 0,
                top: -2.5,
                height: 5,
                opacity: 0,
                transformOrigin: '0 50%',
                borderRadius: '9999px',
                background: `linear-gradient(90deg, transparent, ${color} 40%, #FFFFFF 75%, ${color})`,
                willChange: 'transform, opacity',
              }}
            />
          ))}
          {GEMINI_BLINK_COLORS.map((color, idx) => (
            <svg
              key={`gem-ghost-${idx}`}
              ref={(el) => {
                geminiGhostRefs.current[idx] = el
              }}
              viewBox="0 0 48 48"
              fill="none"
              style={{
                position: 'fixed',
                left: -26,
                top: -26,
                width: 52,
                height: 52,
                opacity: 0,
                willChange: 'transform, opacity',
              }}
            >
              <path
                d="M24 2 C24 15.2 15.2 24 2 24 C15.2 24 24 32.8 24 46 C24 32.8 32.8 24 46 24 C32.8 24 24 15.2 24 2 Z"
                fill={color}
                fillOpacity="0.45"
                stroke="#FFFFFF"
                strokeWidth="2.2"
              />
            </svg>
          ))}
          <svg
            ref={geminiBurstRef}
            viewBox="0 0 64 64"
            fill="none"
            style={{
              position: 'fixed',
              left: -34,
              top: -34,
              width: 68,
              height: 68,
              opacity: 0,
              willChange: 'transform, opacity',
            }}
          >
            <path
              d="M32 2 C32 19 19 32 2 32 C19 32 32 45 32 62 C32 45 45 32 62 32 C45 32 32 19 32 2 Z"
              fill="none"
              stroke="#F59E0B"
              strokeWidth="2.8"
            />
            <circle cx="32" cy="32" r="14" stroke="#38BDF8" strokeWidth="2" strokeDasharray="5 5" />
          </svg>
        </>
      )}

      {/* Open 专属：6 枚模块方块与代码令牌数据包 + 终点重装编译方框 [ ] */}
      {task.providerId === 'open' && (
        <>
          {OPEN_CODE_PACKETS.map((pkt, idx) => (
            <div
              key={`open-pkt-${idx}`}
              ref={(el) => {
                openPacketRefs.current[idx] = el
              }}
              style={{
                position: 'fixed',
                left: pkt.kind === 'token' ? -18 : -11,
                top: -11,
                width: pkt.kind === 'token' ? 36 : 22,
                height: 22,
                opacity: 0,
                borderRadius: 6,
                backgroundColor: pkt.bg,
                color: pkt.fg,
                border: '1.5px solid rgba(255,255,255,0.88)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: '-0.02em',
                willChange: 'transform, opacity',
              }}
            >
              {pkt.label}
            </div>
          ))}
          <div
            ref={openFrameRef}
            style={{
              position: 'fixed',
              left: -52,
              top: -52,
              width: 104,
              height: 104,
              opacity: 0,
              borderRadius: 18,
              border: '2.5px dashed rgba(16, 185, 129, 0.85)',
              willChange: 'transform, opacity',
            }}
          />
        </>
      )}

      {task.providerId === 'muse' &&
        MUSE_TRAIL_NOTES.map((n, idx) => (
          <svg
            key={idx}
            ref={(el) => {
              noteNodeRefs.current[idx] = el
            }}
            viewBox={n.double ? '0 0 22 20' : '0 0 18 20'}
            fill="none"
            style={{
              position: 'fixed',
              left: -8,
              top: -8,
              width: n.double ? 18 : 15,
              height: 16,
              opacity: 0,
              willChange: 'transform, opacity',
            }}
          >
            {n.double ? (
              <g fill={n.fill} stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
                <path d="M7.6 14.8 V5.0 L17.6 3.2 V13.2" fill="none" stroke="#FFFFFF" strokeWidth="3.2" />
                <path d="M7.6 14.8 V5.0 L17.6 3.2 V13.2" fill="none" stroke={n.fill} strokeWidth="2.1" />
                <path d="M7.0 5.1 L18.2 3.1" stroke={n.fill} strokeWidth="3.1" />
                <ellipse cx="5.1" cy="15.0" rx="3.3" ry="2.4" transform="rotate(-20 5.1 15.0)" />
                <ellipse cx="15.1" cy="13.4" rx="3.3" ry="2.4" transform="rotate(-20 15.1 13.4)" />
              </g>
            ) : (
              <g fill={n.fill} stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
                <path d="M8.6 14.5 V3.6 C11.4 3.8 14.8 5.6 14.6 9.2" fill="none" stroke="#FFFFFF" strokeWidth="3.3" />
                <path d="M8.6 14.5 V3.6 C11.4 3.8 14.8 5.6 14.6 9.2" fill="none" stroke={n.fill} strokeWidth="2.2" />
                <ellipse cx="5.9" cy="14.6" rx="3.4" ry="2.5" transform="rotate(-20 5.9 14.6)" />
              </g>
            )}
          </svg>
        ))}

      <div
        ref={spriteNodeRef}
        style={{
          position: 'fixed',
          left: task.fromRect.left + task.fromRect.width * 0.5 - 56,
          top: task.fromRect.top + task.fromRect.height * 0.5 - 56,
          width: 112,
          height: 112,
          opacity: initFromCompact ? 0 : 1,
          transform: `translate3d(0, 0, 0) scale(${initScale.toFixed(4)})`,
          willChange: 'transform, opacity',
        }}
        className="flex items-center justify-center"
      >
        <ArtistSprite3D
          providerId={task.providerId}
          selected
          holdingBrush={task.providerId !== 'muse' && task.providerId !== 'gpt'}
          hideHeldBrush={task.providerId === 'muse' || task.providerId === 'gpt'}
          traveling
          frustrated={task.frustrated}
          overridePoseRef={overridePoseRef}
          brushColorHex={task.brushColorHex}
          brushGlowHex={task.brushGlowHex}
          size="lg"
        />
      </div>

      {/* GPT 专属：跳上头顶变身 3D 水平旋转竹蜻蜓的独立画笔 */}
      {task.providerId === 'gpt' && (
        <div
          ref={gptBrushRef}
          style={{
            position: 'fixed',
            left: -44,
            top: -14,
            width: 88,
            height: 28,
            opacity: initFromCompact ? 0 : 1,
            transformOrigin: 'center center',
            transform: `translate3d(${(
              task.fromRect.left +
              task.fromRect.width * 0.5 +
              44 * initScale
            ).toFixed(2)}px, ${(
              task.fromRect.top +
              task.fromRect.height * 0.5 +
              (task.frustrated ? 46 : 40) * initScale
            ).toFixed(2)}px, 0) rotate(${task.frustrated ? 12 : -24}deg) scale(${initScale.toFixed(4)})`,
            willChange: 'transform, opacity',
          }}
        >
          <ArtistPaintbrush
            variant="chunky"
            colorHex={task.brushColorHex}
            glowHex={task.brushGlowHex}
            active={!task.frustrated}
            style={{ width: 96, aspectRatio: '224 / 48' }}
          />
        </div>
      )}

      {/* Muse 专属先抛后滚的独立飞投画笔（避免滚地时画笔磕绊） */}
      {task.providerId === 'muse' && (
        <div
          ref={museBrushRef}
          style={{
            position: 'fixed',
            left: -44,
            top: -14,
            width: 88,
            height: 28,
            transformOrigin: 'center center',
            transform: `translate3d(${(
              task.fromRect.left +
              task.fromRect.width * 0.5 +
              44 * initScale
            ).toFixed(2)}px, ${(
              task.fromRect.top +
              task.fromRect.height * 0.5 +
              (task.frustrated ? 46 : 40) * initScale
            ).toFixed(2)}px, 0) rotate(${task.frustrated ? 12 : -24}deg) scale(${initScale.toFixed(4)})`,
            willChange: 'transform',
          }}
        >
          <ArtistPaintbrush
            variant="chunky"
            colorHex={task.brushColorHex}
            glowHex={task.brushGlowHex}
            active={!task.frustrated}
            style={{ width: 96, aspectRatio: '224 / 48' }}
          />
        </div>
      )}
    </>
  )
})
