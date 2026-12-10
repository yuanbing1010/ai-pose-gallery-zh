import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { BanIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ArtistMesh3D, type SpriteMood, type SpritePoseTarget } from '@/components/studio/ArtistMesh3D'
import { ArtistPaintbrush } from '@/components/studio/ArtistPaintbrush'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  getBrushPalette,
  resolveBrushNibStyle,
  type BrushNibStyle,
} from '@/lib/brushPalettes'
import { MOTION_EASE_OUT, useOffscreenPauseRef } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import {
  playBrushSelect,
  playSpriteHover,
  playSpritePoke,
  playSpriteSelect,
  unlockStudioAudio,
} from '@/lib/studioAudio'
import { cn } from '@/lib/utils'
import '@/styles/studio-sprites.css'
import {
  getProfileModeCompatibility,
  getProviderModelFamilyName,
  getProviderModelShortName,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type ProviderPublicInfo,
  type StudioArtistPersona,
  type StudioGenerationMode,
} from '../../../shared/studio'

export interface PointerTiltState {
  nx: number
  ny: number
  active: boolean
}

export interface ArtistSprite3DProps {
  providerId: ImageProviderId
  selected?: boolean
  hovered?: boolean
  disabled?: boolean
  generating?: boolean
  isWiping?: boolean
  cheering?: boolean
  frustrated?: boolean
  holdingBrush?: boolean
  /** 明确强制隐藏手中画笔（用于 Muse 先掷笔再空手滚转等独立编排，不被 frustrated/generating/cheering 覆盖） */
  hideHeldBrush?: boolean
  /** 穿梭动画进行中（隐藏原地监视台等待决策的静态气泡等装饰） */
  traveling?: boolean
  watchingPainter?: boolean
  watchTargetSelector?: string
  pointerTiltRef?: RefObject<PointerTiltState>
  overridePoseRef?: RefObject<SpritePoseTarget | null>
  pokedCombo?: number
  reactionTick?: number
  brushColorHex?: string
  brushGlowHex?: string
  brushNibStyle?: BrushNibStyle
  brushViewWidth?: number
  size?: 'md' | 'lg'
  className?: string
}

/** 漫画风格小巧汗珠（统一围绕头顶呈放射状持续往外冒） */
function MangaSweatBead({
  className,
  style,
}: {
  className?: string
  style?: CSSProperties
}) {
  return (
    <svg
      viewBox="0 0 14 18"
      aria-hidden="true"
      style={style}
      className={cn('pointer-events-none', className)}
    >
      <path
        d="M7 1.2 C4.2 6.2 1.6 9.3 1.6 12.2 C1.6 15.0 4.0 16.8 7 16.8 C10.0 16.8 12.4 15.0 12.4 12.2 C12.4 9.3 9.8 6.2 7 1.2 Z"
        fill="#38BDF8"
        stroke="#0284C7"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M4.8 10.6 C4.4 12.2 4.8 13.7 6.0 14.4"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  )
}

interface CrownSweatSpec {
  angleDeg: number
  radiusPct: number
  distPx: number
  width: number
  height: number
  dur: string
  delay: string
}

// 9 颗均匀分布在头顶圆弧的小巧汗珠，采用统一放射轨迹 + 负相位错峰循环实现“一直往外冒”
const CROWN_SWEAT_SPECS: CrownSweatSpec[] = [
  { angleDeg: -78, radiusPct: 43, distPx: 16, width: 7.5, height: 9.5, dur: '0.88s', delay: '-0.12s' },
  { angleDeg: -58, radiusPct: 44, distPx: 18, width: 8.5, height: 11, dur: '0.92s', delay: '-0.56s' },
  { angleDeg: -38, radiusPct: 45, distPx: 19, width: 8, height: 10.5, dur: '0.86s', delay: '-0.30s' },
  { angleDeg: -19, radiusPct: 45, distPx: 20, width: 9, height: 11.5, dur: '0.94s', delay: '-0.72s' },
  { angleDeg: 0, radiusPct: 45, distPx: 19, width: 8, height: 10.5, dur: '0.88s', delay: '-0.42s' },
  { angleDeg: 19, radiusPct: 45, distPx: 20, width: 9, height: 11.5, dur: '0.90s', delay: '-0.18s' },
  { angleDeg: 38, radiusPct: 45, distPx: 19, width: 8, height: 10.5, dur: '0.96s', delay: '-0.64s' },
  { angleDeg: 58, radiusPct: 44, distPx: 18, width: 8.5, height: 11, dur: '0.88s', delay: '-0.36s' },
  { angleDeg: 78, radiusPct: 43, distPx: 16, width: 7.5, height: 9.5, dur: '0.92s', delay: '-0.80s' },
]

const SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]

const POKE_LINES: Record<ImageProviderId, string[]> = {
  gpt: ['核心校准完成', '咔哒！灵感 +1', '六瓣全开运转中', '别戳花心啦 > <', '随时准备出图 ✦'],
  grok: ['黑洞视界已锁定', '吸积光流加速中', '小心被吸进去啦', '别戳事件视界 > <', '随时跃迁出图 ✦'],
  gemini: ['棱镜星芒充能中', '灵感色彩流动起来了', '捕捉到高光灵犀', '呀、好痒 > <', '幻彩魔法就绪 ✦'],
  muse: ['灵感波浪同频中', '灵犀笔触流动起来啦', '捕捉到一缕灵犀', '轻点！波纹会痒 > <', '灵感就绪，随时生成 ✦'],
  seedream: ['四重音浪同频中 ♪', '咚咚！灵感字节跳起来啦', '四重幻境，节奏拉满！', '别戳音柱啦，会跑调的 > <', '随时为你跃动出图 ✦'],
  open: ['开源魔方就绪 ✦', '咔嗒！多引擎已切换', '极速草稿与精绘随心选', '别戳棱角啦，会转晕的 > <', '轻快出图，灵感随时启航 ✦'],
}

function getArtistGlowColor(providerId: ImageProviderId): string {
  if (providerId === 'gpt') return '#19857B'
  if (providerId === 'grok') return '#78716C'
  if (providerId === 'muse') return '#B88300'
  if (providerId === 'seedream') return '#0EA5E9'
  if (providerId === 'open') return '#10B981'
  return '#C78F00'
}

interface IdleChoreoPose {
  id: string
  rotateY: number
  rotateX: number
  rotateZ: number
  y: number
  lookX: number
  lookY: number
  durationMs: number
}

const CENTER_POSE: IdleChoreoPose = {
  id: 'center',
  rotateY: 0,
  rotateX: 0,
  rotateZ: 0,
  y: 0,
  lookX: 0,
  lookY: 0,
  durationMs: 2200,
}

/** 实时计算围观小画家朝向目标作画区中心的真实 3D 方位角（支持右下方、正下方及任意方位） */
function computeWatchTargetPose(
  selfEl: HTMLElement | null,
  watchTargetSelector: string
): SpritePoseTarget {
  const fallbackRight =
    typeof window !== 'undefined' ? !window.matchMedia('(max-width: 767px)').matches : true

  let dx = fallbackRight ? 480 : 0
  let dy = fallbackRight ? 220 : 240

  if (selfEl && typeof document !== 'undefined') {
    const selfRect = selfEl.getBoundingClientRect()
    const targetEl = document.querySelector<HTMLElement>(watchTargetSelector)
    const targetRect = targetEl?.getBoundingClientRect()
    if (
      selfRect.width > 0 &&
      selfRect.height > 0 &&
      targetRect &&
      targetRect.width > 0 &&
      targetRect.height > 0
    ) {
      const sx = selfRect.left + selfRect.width * 0.5
      const sy = selfRect.top + selfRect.height * 0.5
      const tx = targetRect.left + targetRect.width * 0.5
      const ty = targetRect.top + targetRect.height * 0.5
      dx = tx - sx
      dy = ty - sy
    }
  }

  const dist = Math.hypot(dx, dy)
  if (dist < 10) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, lookX: 0, lookY: 0, liftY: 0 }
  }

  // 对纵向视差作适度透视增强，使右下方目标时的「向右转 + 向下看」俯仰一眼可辨
  const dyPerceived =
    dy > 0 ? Math.max(dy * 1.75, Math.min(Math.abs(dx) * 0.56, dy * 2.5)) : dy * 1.3
  const screenTheta = Math.atan2(dyPerceived, dx)
  const turnDeg = Math.max(26, Math.min(48, dist * 0.14))
  const turnRad = (turnDeg * Math.PI) / 180
  const sinT = Math.sin(turnRad)
  const cosT = Math.cos(turnRad)

  const nx = sinT * Math.cos(screenTheta)
  const ny = sinT * Math.sin(screenTheta)
  const nz = cosT

  const yawDeg = (Math.asin(Math.max(-0.98, Math.min(0.98, nx))) * 180) / Math.PI
  const pitchDeg = (-Math.atan2(ny, nz) * 180) / Math.PI
  const rollDeg = Math.cos(screenTheta) * 2.4

  return {
    yawDeg,
    pitchDeg,
    rollDeg,
    lookX: Math.cos(screenTheta) * 0.92,
    lookY: Math.sin(screenTheta) * 0.92,
    liftY: 0,
  }
}

// 真 3D 实体建模支持大角度空间转头与歪头（rotateX 负值=低头向下看，正值=抬头向上看，与 lookY 方向完全一致）
const IDLE_CHOREO_SCRIPTS: Record<ImageProviderId, IdleChoreoPose[]> = {
  gpt: [
    { id: 'peek-right', rotateY: 26, rotateX: 4, rotateZ: 3, y: -1, lookX: 0.72, lookY: -0.1, durationMs: 1700 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2100 },
    { id: 'tilt-ponder', rotateY: -20, rotateX: -12, rotateZ: -7, y: -1.5, lookX: -0.55, lookY: 0.45, durationMs: 1750 },
    { id: 'nod-agree', rotateY: 6, rotateX: -14, rotateZ: 0, y: -2.5, lookX: 0.18, lookY: 0.55, durationMs: 1200 },
    { id: 'peek-left', rotateY: -28, rotateX: 5, rotateZ: -3.5, y: 0, lookX: -0.75, lookY: -0.22, durationMs: 1600 },
    CENTER_POSE,
  ],
  grok: [
    { id: 'peek-left', rotateY: -28, rotateX: -6, rotateZ: -3, y: -1, lookX: -0.75, lookY: 0.2, durationMs: 1550 },
    { id: 'peek-right', rotateY: 28, rotateX: 6, rotateZ: 3.5, y: -1.5, lookX: 0.75, lookY: -0.2, durationMs: 1550 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2300 },
    { id: 'tilt-orbit', rotateY: -18, rotateX: -13, rotateZ: 7, y: -2.5, lookX: -0.45, lookY: 0.5, durationMs: 1700 },
    { id: 'hop-peek', rotateY: 14, rotateX: 11, rotateZ: -4.5, y: -3, lookX: 0.4, lookY: -0.45, durationMs: 1350 },
    CENTER_POSE,
  ],
  gemini: [
    { id: 'peek-left', rotateY: -26, rotateX: -6, rotateZ: -5.5, y: -1.5, lookX: -0.72, lookY: 0.22, durationMs: 1600 },
    { id: 'nod-hop', rotateY: 18, rotateX: 12, rotateZ: 6, y: -3, lookX: 0.48, lookY: -0.45, durationMs: 1500 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2000 },
    { id: 'peek-right', rotateY: 24, rotateX: -8, rotateZ: 4.5, y: -1, lookX: 0.65, lookY: 0.28, durationMs: 1550 },
    { id: 'tilt-dream', rotateY: -18, rotateX: -11, rotateZ: -8, y: -1, lookX: -0.48, lookY: 0.42, durationMs: 1700 },
    CENTER_POSE,
  ],
  muse: [
    { id: 'peek-right', rotateY: 22, rotateX: -3, rotateZ: 3.5, y: 0, lookX: 0.68, lookY: 0.16, durationMs: 1650 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2150 },
    { id: 'tilt-muse', rotateY: -20, rotateX: -6, rotateZ: -5, y: 0, lookX: -0.58, lookY: 0.32, durationMs: 1700 },
    { id: 'peek-left', rotateY: -22, rotateX: 4, rotateZ: 3.5, y: 0, lookX: -0.68, lookY: -0.2, durationMs: 1550 },
    CENTER_POSE,
  ],
  seedream: [
    { id: 'precess-left', rotateY: -22, rotateX: -8, rotateZ: -9, y: -1.5, lookX: -0.65, lookY: 0.25, durationMs: 1550 },
    { id: 'precess-right', rotateY: 22, rotateX: 6, rotateZ: 7, y: -2, lookX: 0.65, lookY: -0.2, durationMs: 1550 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2050 },
    { id: 'spin-nod', rotateY: 14, rotateX: -12, rotateZ: -5, y: -2.5, lookX: 0.4, lookY: 0.45, durationMs: 1400 },
    CENTER_POSE,
  ],
  open: [
    { id: 'cube-peek-r', rotateY: 28, rotateX: -6, rotateZ: 4, y: -1.5, lookX: 0.7, lookY: 0.18, durationMs: 1600 },
    { id: 'center-a', rotateY: 0, rotateX: 0, rotateZ: 0, y: 0, lookX: 0, lookY: 0, durationMs: 2000 },
    { id: 'cube-peek-l', rotateY: -28, rotateX: 8, rotateZ: -5, y: -1, lookX: -0.7, lookY: -0.22, durationMs: 1600 },
    { id: 'cube-nod', rotateY: 10, rotateX: -14, rotateZ: 2, y: -2, lookX: 0.28, lookY: 0.5, durationMs: 1350 },
    CENTER_POSE,
  ],
}

const GPT_BUBBLES = [
  { x: '8%', y: '62%', size: 8, dx: '-4px', dur: '2.9s', delay: '0s', rim: '#10B981', glow: '#34D399' },
  { x: '82%', y: '54%', size: 9.5, dx: '4px', dur: '3.2s', delay: '0.7s', rim: '#059669', glow: '#6EE7B7' },
  { x: '16%', y: '78%', size: 6.5, dx: '3px', dur: '2.7s', delay: '1.45s', rim: '#14B8A6', glow: '#5EEAD4' },
  { x: '84%', y: '34%', size: 6.5, dx: '3px', dur: '3.0s', delay: '2.15s', rim: '#10B981', glow: '#6EE7B7' },
]

const GEMINI_STAR_COLORS = [
  '#F59E0B',
  '#3B82F6',
  '#EC4899',
  '#10B981',
  '#8B5CF6',
  '#06B6D4',
] as const

const GEMINI_SLOT_DURS = ['1.95s', '2.35s', '2.15s', '2.65s', '2.45s'] as const

interface GeminiRandomStarSpec {
  x: string
  y: string
  size: number
  color: string
  delay: string
}

function sampleGeminiStarSpec(slotIdx: number, isInitial = false): GeminiRandomStarSpec {
  // 每次循环结束在透明度为 0 时随机重采身周环形位置、尺寸与颜色（避开中央眼睛区域）
  const baseAngle = (slotIdx * Math.PI * 2) / GEMINI_SLOT_DURS.length + (Math.random() - 0.5) * 1.35
  const radiusPct = 32 + Math.random() * 15
  const cx = 50 + Math.cos(baseAngle) * radiusPct
  const cy = 50 + Math.sin(baseAngle) * radiusPct
  const size = Number((5.8 + Math.random() * 5.2).toFixed(1))
  const color = GEMINI_STAR_COLORS[Math.floor(Math.random() * GEMINI_STAR_COLORS.length)]
  return {
    x: `${Math.max(5, Math.min(89, cx)).toFixed(1)}%`,
    y: `${Math.max(5, Math.min(89, cy)).toFixed(1)}%`,
    size,
    color,
    delay: isInitial ? `${(slotIdx * 0.42).toFixed(2)}s` : '0s',
  }
}

const GROK_HALO_WAVES = [
  { delay: '0s', dur: '1.6s' },
  { delay: '-0.4s', dur: '1.6s' },
  { delay: '-0.8s', dur: '1.6s' },
  { delay: '-1.2s', dur: '1.6s' },
]

const GROK_INFALL_STREAKS = [
  { angle: '10deg', len: 11, dur: '1.0s', delay: '-0.08s', tone: 'starlight' },
  { angle: '82deg', len: 13, dur: '1.18s', delay: '-0.42s', tone: 'void' },
  { angle: '118deg', len: 10, dur: '0.96s', delay: '-0.76s', tone: 'starlight' },
  { angle: '158deg', len: 12, dur: '1.12s', delay: '-0.24s', tone: 'void' },
  { angle: '196deg', len: 11, dur: '1.05s', delay: '-0.58s', tone: 'starlight' },
  { angle: '264deg', len: 13, dur: '1.22s', delay: '-0.92s', tone: 'void' },
  { angle: '302deg', len: 10.5, dur: '0.98s', delay: '-0.32s', tone: 'starlight' },
  { angle: '340deg', len: 12, dur: '1.1s', delay: '-0.68s', tone: 'void' },
] as const

function GeminiRandomStars({
  isLg,
  prefersReduced,
}: {
  isLg: boolean
  prefersReduced: boolean
}) {
  const scaleFactor = isLg ? 1.32 : 1
  const [stars] = useState<GeminiRandomStarSpec[]>(() =>
    GEMINI_SLOT_DURS.map((_, idx) => sampleGeminiStarSpec(idx, true))
  )

  return (
    <span
      aria-hidden="true"
      data-particle-kind="gemini-star"
      className="pointer-events-none absolute inset-[-4%] z-20"
      style={{ transform: `translateZ(${isLg ? 18 : 13}px)` }}
    >
      {stars.map((s, idx) => {
        const px = s.size * scaleFactor
        return (
          <svg
            key={idx}
            viewBox="0 0 24 24"
            className="st-star-sparkle absolute overflow-visible"
            style={
              {
                left: s.x,
                top: s.y,
                width: px,
                height: px,
                opacity: prefersReduced ? 0.8 : undefined,
                '--star-dur': GEMINI_SLOT_DURS[idx],
                '--star-delay': s.delay,
              } as CSSProperties
            }
          >
            <path
              d="M12 0.8 L14.5 9.5 L23.2 12 L14.5 14.5 L12 23.2 L9.5 14.5 L0.8 12 L9.5 9.5 Z"
              fill={s.color}
            />
            <path
              d="M12 5.2 L13.4 10.6 L18.8 12 L13.4 13.4 L12 18.8 L10.6 13.4 L5.2 12 L10.6 10.6 Z"
              fill="#FFFFFF"
              opacity="0.94"
            />
          </svg>
        )
      })}
    </span>
  )
}

const MUSE_ORBIT_SATELLITES = [
  { kind: 'moon', size: 13.5, delay: '-0.8s', staticX: -0.78, staticY: 0.62, fill: '#F5B942' },
  { kind: 'cloud', size: 16.5, delay: '-4.0s', staticX: 0.78, staticY: 0.62, fill: '#60A5FA' },
  { kind: 'bead', size: 5.5, delay: '-2.4s', staticX: 0.12, staticY: 0.99, fill: '#F79B92' },
] as const

function MuseOrbitSatelliteSvg({
  kind,
  size,
  fill,
}: {
  kind: (typeof MUSE_ORBIT_SATELLITES)[number]['kind']
  size: number
  fill: string
}) {
  if (kind === 'bead') {
    return (
      <span
        className="block rounded-full border border-white/95"
        style={{
          width: size,
          height: size,
          background: `radial-gradient(circle at 32% 30%, #FFFFFF 0%, ${fill} 68%, #E11D48 100%)`,
          boxShadow: `0 0 6px ${fill}99`,
        }}
      />
    )
  }

  const isCloud = kind === 'cloud'
  return (
    <svg
      viewBox={isCloud ? '0 0 24 18' : '0 0 20 20'}
      fill="none"
      className="block overflow-visible"
      style={{
        width: size,
        height: isCloud ? size * 0.75 : size,
      }}
    >
      {isCloud ? (
        <path
          d="M6.4 15.2 H17.8 C20.1 15.2 21.8 13.5 21.8 11.4 C21.8 9.5 20.4 7.9 18.5 7.6 C18.1 4.8 15.7 2.8 12.8 2.8 C10.3 2.8 8.2 4.3 7.4 6.5 C4.8 6.7 2.8 8.7 2.8 11.2 C2.8 13.5 4.4 15.2 6.4 15.2 Z"
          fill={fill}
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinejoin="round"
          style={{ paintOrder: 'stroke' }}
        />
      ) : (
        <path
          d="M12.3 3.0 A7.4 7.4 0 1 0 14.7 15.7 A6.6 6.6 0 0 1 12.3 3.0 Z"
          fill={fill}
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinejoin="round"
          style={{ paintOrder: 'stroke' }}
        />
      )}
    </svg>
  )
}

function MuseDreamCharms({
  active,
  isLg,
  prefersReduced,
}: {
  active: boolean
  isLg: boolean
  prefersReduced: boolean
}) {
  const uid = useId().replace(/:/g, '')
  const scaleFactor = isLg ? 1.28 : 1
  const orbitRx = isLg ? 56 : 42
  const orbitRy = isLg ? 17 : 12.8
  const orbitVars = {
    '--orbit-rx': `${orbitRx}px`,
    '--orbit-ry': `${orbitRy}px`,
    '--orbit-dur': '6.4s',
    '--silk-dur': '4.4s',
  } as CSSProperties

  const renderOrbitRibbon = (half: 'back' | 'front') => {
    const clipId = `muse-clip-${half}-${uid}`
    const gradId = `muse-grad-${half}-${uid}`
    const cometGradId = `muse-comet-${half}-${uid}`
    const isFront = half === 'front'
    return (
      <svg
        viewBox="0 0 120 120"
        fill="none"
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="-10" y={isFront ? 68 : -10} width="140" height={isFront ? 62 : 78} />
          </clipPath>
          <linearGradient id={gradId} x1="12" y1="68" x2="108" y2="68" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F5B942" stopOpacity={isFront ? (active ? '0.92' : '0.62') : '0.32'} />
            <stop offset="50%" stopColor="#FFF7ED" stopOpacity={isFront ? (active ? '0.88' : '0.56') : '0.24'} />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity={isFront ? (active ? '0.92' : '0.62') : '0.32'} />
          </linearGradient>
          <linearGradient id={cometGradId} x1="12" y1="68" x2="108" y2="68" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FDE68A" />
            <stop offset="52%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#7DD3FC" />
          </linearGradient>
        </defs>
        <g transform="rotate(-14 60 68)" clipPath={`url(#${clipId})`}>
          <ellipse
            cx="60"
            cy="68"
            rx="47"
            ry="14.2"
            stroke={`url(#${gradId})`}
            strokeWidth={isFront ? 1.55 : 1.15}
          />
          {!prefersReduced && active && (
            <ellipse
              cx="60"
              cy="68"
              rx="47"
              ry="14.2"
              pathLength={200}
              stroke={`url(#${cometGradId})`}
              strokeWidth={isFront ? 2.1 : 1.4}
              strokeLinecap="round"
              strokeDasharray="28 172"
              opacity={isFront ? 0.95 : 0.45}
              className="st-muse-silk-comet"
            />
          )}
        </g>
      </svg>
    )
  }

  const renderSatellites = (half: 'back' | 'front') => (
    <span
      className="pointer-events-none absolute"
      style={{
        left: '50%',
        top: '56.67%',
        transform: 'rotate(-14deg)',
      }}
    >
      {MUSE_ORBIT_SATELLITES.map((sat, idx) => {
        if (prefersReduced && half === 'back') return null
        const px = sat.size * scaleFactor
        const staticTransform = prefersReduced
          ? `translate3d(${(sat.staticX * orbitRx).toFixed(1)}px, ${(sat.staticY * orbitRy).toFixed(1)}px, 0)`
          : undefined
        return (
          <span
            key={idx}
            className={cn(
              'absolute left-0 top-0',
              !prefersReduced && (half === 'front' ? 'st-muse-orbit-front' : 'st-muse-orbit-back')
            )}
            style={
              {
                marginLeft: -px * 0.5,
                marginTop: -(sat.kind === 'cloud' ? px * 0.375 : px * 0.5),
                transform: staticTransform,
                '--orbit-delay': sat.delay,
              } as CSSProperties
            }
          >
            {/* 反旋 +14° 让月亮与小云朵在倾斜 3D 轨道上始终保持端正朝向 */}
            <span className="block" style={{ transform: 'rotate(14deg)' }}>
              <MuseOrbitSatelliteSvg kind={sat.kind} size={px} fill={sat.fill} />
            </span>
          </span>
        )
      })}
    </span>
  )

  return (
    <>
      {/* 景深后层（z-0，位于 Muse 3D 本体之后）：暖蓝顶晕 + 织梦轨道后半弧 + 绕到身后的卫星 */}
      <span
        aria-hidden="true"
        data-particle-kind="muse-dreams-back"
        className="pointer-events-none absolute inset-[-14%] z-0"
        style={orbitVars}
      >
        <span
          className={cn(
            'absolute inset-[14%] rounded-full',
            active && !prefersReduced && 'st-muse-crown-halo'
          )}
          style={{
            background: active
              ? 'radial-gradient(circle at 50% 24%, rgba(0,130,251,0.24) 0%, rgba(56,189,248,0.12) 34%, transparent 62%), radial-gradient(circle at 50% 58%, rgba(234,184,128,0.22) 22%, transparent 74%)'
              : 'radial-gradient(circle at 50% 24%, rgba(0,130,251,0.12) 0%, transparent 56%), radial-gradient(circle at 50% 58%, rgba(234,184,128,0.12) 22%, transparent 74%)',
          }}
        />
        {renderOrbitRibbon('back')}
        {renderSatellites('back')}
      </span>

      {/* 景深前层（z-20，位于 Muse 3D 本体之前）：织梦流光前半弧 + 拂过腰腹前的弯月与云朵 */}
      <span
        aria-hidden="true"
        data-particle-kind="muse-dreams"
        className="pointer-events-none absolute inset-[-14%] z-20"
        style={orbitVars}
      >
        {renderOrbitRibbon('front')}
        {renderSatellites('front')}
      </span>
    </>
  )
}

const SEEDREAM_MUSIC_NOTES = [
  { kind: 'single', x: '4%', y: '34%', size: 12.5, dx: '-6px', tilt: '-14deg', dur: '2.8s', delay: '0s', fill: '#2563EB' },
  { kind: 'double', x: '82%', y: '27%', size: 14, dx: '6px', tilt: '12deg', dur: '3.1s', delay: '0.75s', fill: '#0EA5E9' },
  { kind: 'double', x: '7%', y: '70%', size: 12, dx: '-5px', tilt: '14deg', dur: '3.0s', delay: '1.45s', fill: '#38BDF8' },
  { kind: 'single', x: '81%', y: '66%', size: 12.5, dx: '6px', tilt: '-12deg', dur: '2.7s', delay: '2.1s', fill: '#2DD4BF' },
] as const

function SeedreamRhythmNotes({
  active,
  isLg,
  prefersReduced,
}: {
  active: boolean
  isLg: boolean
  prefersReduced: boolean
}) {
  const scaleFactor = isLg ? 1.28 : 1

  return (
    <span
      aria-hidden="true"
      data-particle-kind="seedream-notes"
      className="pointer-events-none absolute inset-[-10%] z-20"
    >
      <span
        className="absolute inset-[10%] rounded-full"
        style={{
          background: active
            ? 'radial-gradient(circle, rgba(56,189,248,0.26) 28%, rgba(45,212,191,0.12) 56%, transparent 76%)'
            : 'radial-gradient(circle, rgba(56,189,248,0.14) 28%, rgba(45,212,191,0.06) 56%, transparent 74%)',
        }}
      />

      {/* 随四重音浪跃动的蓝青光谱白边小音符 */}
      {SEEDREAM_MUSIC_NOTES.map((n, idx) => {
        const px = n.size * scaleFactor
        const isDouble = n.kind === 'double'
        return (
          <svg
            key={idx}
            viewBox={isDouble ? '0 0 22 20' : '0 0 18 20'}
            fill="none"
            className={cn('absolute overflow-visible', !prefersReduced && 'st-muse-note')}
            style={
              {
                left: n.x,
                top: n.y,
                width: px,
                height: px * (isDouble ? 0.91 : 1.11),
                opacity: prefersReduced ? 0.82 : undefined,
                '--note-dx': n.dx,
                '--note-tilt': n.tilt,
                '--note-dur': n.dur,
                '--note-delay': n.delay,
              } as CSSProperties
            }
          >
            {isDouble ? (
              <g
                fill={n.fill}
                stroke="#FFFFFF"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
              >
                <path d="M7.6 14.8 V5.0 L17.6 3.2 V13.2" fill="none" stroke="#FFFFFF" strokeWidth="3.2" />
                <path d="M7.6 14.8 V5.0 L17.6 3.2 V13.2" fill="none" stroke={n.fill} strokeWidth="2.1" />
                <path d="M7.0 5.1 L18.2 3.1" stroke={n.fill} strokeWidth="3.1" />
                <ellipse cx="5.1" cy="15.0" rx="3.3" ry="2.4" transform="rotate(-20 5.1 15.0)" />
                <ellipse cx="15.1" cy="13.4" rx="3.3" ry="2.4" transform="rotate(-20 15.1 13.4)" />
              </g>
            ) : (
              <g
                fill={n.fill}
                stroke="#FFFFFF"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{ paintOrder: 'stroke' }}
              >
                <path d="M8.6 14.5 V3.6 C11.4 3.8 14.8 5.6 14.6 9.2" fill="none" stroke="#FFFFFF" strokeWidth="3.3" />
                <path d="M8.6 14.5 V3.6 C11.4 3.8 14.8 5.6 14.6 9.2" fill="none" stroke={n.fill} strokeWidth="2.2" />
                <ellipse cx="5.9" cy="14.6" rx="3.4" ry="2.5" transform="rotate(-20 5.9 14.6)" />
              </g>
            )}
          </svg>
        )
      })}
    </span>
  )
}

const OPEN_SOURCE_GLYPHS = [
  {
    kind: 'code' as const,
    x: '0%',
    y: '10%',
    size: 19,
    dx: '-6px',
    dy: '-7px',
    dur: '3.1s',
    delay: '0s',
    primary: '#059669',
    accent: '#D97706',
  },
  {
    kind: 'fork' as const,
    x: '76%',
    y: '6%',
    size: 18,
    dx: '6px',
    dy: '-7px',
    dur: '3.3s',
    delay: '0.8s',
    primary: '#D97706',
    accent: '#10B981',
  },
  {
    kind: 'braces' as const,
    x: '1%',
    y: '66%',
    size: 17.5,
    dx: '-5px',
    dy: '5px',
    dur: '3.0s',
    delay: '1.55s',
    primary: '#047857',
    accent: '#34D399',
  },
  {
    kind: 'terminal' as const,
    x: '75%',
    y: '65%',
    size: 18,
    dx: '6px',
    dy: '5px',
    dur: '3.2s',
    delay: '2.25s',
    primary: '#059669',
    accent: '#F59E0B',
  },
] as const

function OpenModularVoxels({
  active,
  isLg,
  prefersReduced,
}: {
  active: boolean
  isLg: boolean
  prefersReduced: boolean
}) {
  const scaleFactor = isLg ? 1.3 : 1

  return (
    <span
      aria-hidden="true"
      data-particle-kind="open-source"
      className="pointer-events-none absolute inset-[-12%] z-20"
    >
      {/* 暖金箔 + 翠玉开源光晕底衬（与 GPT 泡泡、Grok 黑洞、Muse 星环完全区隔） */}
      <span
        className="absolute inset-[10%] rounded-full"
        style={{
          background: active
            ? 'radial-gradient(circle, rgba(245,196,67,0.22) 18%, rgba(16,185,129,0.19) 48%, transparent 76%)'
            : 'radial-gradient(circle, rgba(245,196,67,0.11) 18%, rgba(16,185,129,0.1) 48%, transparent 74%)',
        }}
      />

      {/* 4 枚高辨识度白边开源符号粒子：</>、Git 分支、{ }、>_ 终端脉冲 */}
      {OPEN_SOURCE_GLYPHS.map((item, idx) => {
        const px = item.size * scaleFactor
        const motionStyle = {
          left: item.x,
          top: item.y,
          opacity: prefersReduced ? 0.88 : undefined,
          '--vx-dx': item.dx,
          '--vx-dy': item.dy,
          '--vx-dur': item.dur,
          '--vx-delay': item.delay,
        } as CSSProperties

        if (item.kind === 'code') {
          return (
            <svg
              key={idx}
              viewBox="0 0 26 20"
              fill="none"
              className={cn('absolute overflow-visible', !prefersReduced && 'st-open-glyph')}
              style={{ ...motionStyle, width: px * 1.24, height: px * 0.96 }}
            >
              <g strokeLinecap="round" strokeLinejoin="round">
                <path d="M8.5 4.2 L2.8 10 L8.5 15.8 M17.5 4.2 L23.2 10 L17.5 15.8 M14.8 3.2 L11.2 16.8" stroke="#FFFFFF" strokeWidth="5.2" />
                <path d="M8.5 4.2 L2.8 10 L8.5 15.8 M17.5 4.2 L23.2 10 L17.5 15.8" stroke={item.primary} strokeWidth="2.5" />
                <path d="M14.8 3.2 L11.2 16.8" stroke={item.accent} strokeWidth="2.4" />
              </g>
            </svg>
          )
        }

        if (item.kind === 'fork') {
          return (
            <svg
              key={idx}
              viewBox="0 0 22 22"
              fill="none"
              className={cn('absolute overflow-visible', !prefersReduced && 'st-open-voxel')}
              style={{ ...motionStyle, width: px, height: px }}
            >
              <g strokeLinecap="round" strokeLinejoin="round">
                <path d="M6.5 6.8 V15.2 M6.5 11.4 C6.5 11.4 15.5 11.4 15.5 6.8" stroke="#FFFFFF" strokeWidth="5.2" />
                <path d="M6.5 6.8 V15.2 M6.5 11.4 C6.5 11.4 15.5 11.4 15.5 6.8" stroke={item.primary} strokeWidth="2.5" />
              </g>
              <circle cx="6.5" cy="4.8" r="3" fill={item.accent} stroke="#FFFFFF" strokeWidth="1.6" />
              <circle cx="15.5" cy="4.8" r="3" fill={item.primary} stroke="#FFFFFF" strokeWidth="1.6" />
              <circle cx="6.5" cy="17.2" r="3" fill={item.accent} stroke="#FFFFFF" strokeWidth="1.6" />
            </svg>
          )
        }

        if (item.kind === 'braces') {
          return (
            <svg
              key={idx}
              viewBox="0 0 24 22"
              fill="none"
              className={cn('absolute overflow-visible', !prefersReduced && 'st-open-voxel')}
              style={{ ...motionStyle, width: px * 1.08, height: px }}
            >
              <g strokeLinecap="round" strokeLinejoin="round">
                <path
                  d="M9 3.5 C6.2 3.5 5.8 5.2 5.8 7.5 C5.8 9.4 4.8 10.6 3.2 11 C4.8 11.4 5.8 12.6 5.8 14.5 C5.8 16.8 6.2 18.5 9 18.5 M15 3.5 C17.8 3.5 18.2 5.2 18.2 7.5 C18.2 9.4 19.2 10.6 20.8 11 C19.2 11.4 18.2 12.6 18.2 14.5 C18.2 16.8 17.8 18.5 15 18.5"
                  stroke="#FFFFFF"
                  strokeWidth="5.0"
                />
                <path
                  d="M9 3.5 C6.2 3.5 5.8 5.2 5.8 7.5 C5.8 9.4 4.8 10.6 3.2 11 C4.8 11.4 5.8 12.6 5.8 14.5 C5.8 16.8 6.2 18.5 9 18.5"
                  stroke={item.primary}
                  strokeWidth="2.4"
                />
                <path
                  d="M15 3.5 C17.8 3.5 18.2 5.2 18.2 7.5 C18.2 9.4 19.2 10.6 20.8 11 C19.2 11.4 18.2 12.6 18.2 14.5 C18.2 16.8 17.8 18.5 15 18.5"
                  stroke={item.accent}
                  strokeWidth="2.4"
                />
              </g>
            </svg>
          )
        }

        return (
          <svg
            key={idx}
            viewBox="0 0 24 20"
            fill="none"
            className={cn('absolute overflow-visible', !prefersReduced && 'st-open-glyph')}
            style={{ ...motionStyle, width: px * 1.15, height: px * 0.96 }}
          >
            <g strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 5 L10.5 10 L4 15 M12.5 15 H20.5" stroke="#FFFFFF" strokeWidth="5.2" />
              <path d="M4 5 L10.5 10 L4 15" stroke={item.primary} strokeWidth="2.6" />
              <path d="M12.5 15 H20.5" stroke={item.accent} strokeWidth="2.6" />
            </g>
          </svg>
        )
      })}
    </span>
  )
}

function AmbientSpriteParticles({
  providerId,
  active,
  isLg,
  prefersReduced,
}: {
  providerId: ImageProviderId
  active: boolean
  isLg: boolean
  prefersReduced: boolean
}) {
  const scaleFactor = isLg ? 1.32 : 1
  if (providerId === 'grok') {
    const infallRadius = isLg ? 58 : 44
    return (
      <span
        aria-hidden="true"
        data-particle-kind="grok-blackhole"
        className="pointer-events-none absolute inset-[-12%] z-0"
      >
        {/* 连续厚实的深空黑洞引力光晕底衬（纯冷黑深空 + 星尘玄灰，closest-side 完整羽化至 0） */}
        <span
          className="absolute inset-[-4%] rounded-full"
          style={{
            background: active
              ? 'radial-gradient(circle closest-side, rgba(2,4,10,0.84) 26%, rgba(12,17,30,0.58) 48%, rgba(51,65,85,0.24) 68%, rgba(100,116,139,0.08) 84%, transparent 100%)'
              : 'radial-gradient(circle closest-side, rgba(2,4,10,0.66) 26%, rgba(12,17,30,0.40) 48%, rgba(51,65,85,0.16) 68%, rgba(100,116,139,0.05) 84%, transparent 100%)',
          }}
        />
        {/* 4 层宽幅羽化、首尾无缝叠加的深空引力向心光晕流 */}
        {GROK_HALO_WAVES.map((w, idx) => (
          <span
            key={idx}
            className="st-bh-pulse-wave absolute inset-[-8%] rounded-full"
            style={
              {
                background: active
                  ? 'radial-gradient(circle closest-side, transparent 18%, rgba(6,10,20,0.22) 36%, rgba(23,32,52,0.34) 54%, rgba(100,116,139,0.22) 70%, rgba(148,163,184,0.07) 85%, transparent 100%)'
                  : 'radial-gradient(circle closest-side, transparent 18%, rgba(6,10,20,0.14) 36%, rgba(23,32,52,0.22) 54%, rgba(100,116,139,0.14) 70%, rgba(148,163,184,0.04) 85%, transparent 100%)',
                '--bh-dur': w.dur,
                '--bh-delay': w.delay,
              } as CSSProperties
            }
          />
        ))}
        {/* 8 道被强潮汐引力极速拉长吸入事件视界的冷星光 / 深空星尘丝 */}
        {!prefersReduced &&
          GROK_INFALL_STREAKS.map((st, idx) => (
            <span
              key={idx}
              className="st-bh-infall absolute top-1/2 left-1/2 block rounded-full"
              style={
                {
                  width: isLg ? 2.4 : 2,
                  height: st.len * scaleFactor,
                  background:
                    st.tone === 'starlight'
                      ? 'linear-gradient(180deg, rgba(148,163,184,0) 0%, rgba(203,213,225,0.88) 54%, rgba(255,255,255,1) 100%)'
                      : 'linear-gradient(180deg, rgba(15,23,42,0) 0%, rgba(30,41,59,0.9) 52%, rgba(148,163,184,0.96) 100%)',
                  boxShadow:
                    st.tone === 'starlight'
                      ? '0 0 4px rgba(226,232,240,0.55)'
                      : '0 0 3px rgba(15,23,42,0.5)',
                  '--bh-a': st.angle,
                  '--bh-r': `${infallRadius}px`,
                  '--bh-dur': st.dur,
                  '--bh-delay': st.delay,
                } as CSSProperties
              }
            />
          ))}
      </span>
    )
  }

  if (providerId === 'gemini') {
    return <GeminiRandomStars isLg={isLg} prefersReduced={prefersReduced} />
  }

  if (providerId === 'muse') {
    return <MuseDreamCharms active={active} isLg={isLg} prefersReduced={prefersReduced} />
  }

  if (providerId === 'seedream') {
    return <SeedreamRhythmNotes active={active} isLg={isLg} prefersReduced={prefersReduced} />
  }

  if (providerId === 'open') {
    return <OpenModularVoxels active={active} isLg={isLg} prefersReduced={prefersReduced} />
  }

  return (
    <span
      aria-hidden="true"
      data-particle-kind="gpt-bubbles"
      className="pointer-events-none absolute inset-[-8%] z-20"
    >
      {/* 翡翠微光底晕 + 持续上浮的通透翡翠玻璃泡泡（纯 GPU transform/opacity） */}
      <span
        className="absolute inset-[10%] rounded-full"
        style={{
          background: active
            ? 'radial-gradient(circle, rgba(16,185,129,0.24) 32%, rgba(45,212,191,0.1) 56%, transparent 76%)'
            : 'radial-gradient(circle, rgba(16,185,129,0.12) 32%, rgba(45,212,191,0.05) 56%, transparent 76%)',
        }}
      />

      {GPT_BUBBLES.map((b, idx) => {
        const px = b.size * scaleFactor
        return (
          <span
            key={idx}
            className="st-gpt-bubble absolute block rounded-full"
            style={
              {
                left: b.x,
                top: b.y,
                width: px,
                height: px,
                border: `1px solid ${b.rim}`,
                background:
                  'radial-gradient(circle at 30% 26%, rgba(255,255,255,0.96) 0%, rgba(255,255,255,0.92) 14%, rgba(167,243,208,0.7) 38%, rgba(16,185,129,0.34) 76%, rgba(5,150,105,0.52) 100%)',
                '--bub-dx': b.dx,
                '--bub-dur': b.dur,
                '--bub-delay': b.delay,
              } as CSSProperties
            }
          />
        )
      })}
    </span>
  )
}

export const ArtistSprite3D = memo(function ArtistSprite3D({
  providerId,
  selected = false,
  hovered = false,
  disabled = false,
  generating = false,
  isWiping = false,
  cheering = false,
  frustrated = false,
  holdingBrush = false,
  hideHeldBrush = false,
  traveling = false,
  watchingPainter = false,
  watchTargetSelector = '[data-monitor-sprite-slot]',
  pointerTiltRef,
  overridePoseRef,
  pokedCombo = 0,
  reactionTick = 0,
  brushColorHex,
  brushGlowHex,
  brushNibStyle = 'round',
  brushViewWidth = 224,
  size = 'md',
  className,
}: ArtistSprite3DProps) {
  const prefersReducedMotion = useReducedMotion()
  const spriteRootRef = useRef<HTMLDivElement | null>(null)
  const brushWrapperRef = useRef<HTMLDivElement | null>(null)
  // 眨眼与自主编舞改由 Ref 驱动并叠加视口检测，保持 100% 视觉动作同时彻底消除待机 React 重渲染
  const isBlinkingRef = useRef(false)
  const inViewRef = useRef(true)
  const [settledReactionTick, setSettledReactionTick] = useState(0)
  const choreoIdxRef = useRef(0)
  const watchPoseRef = useRef<SpritePoseTarget>({
    yawDeg: 38,
    pitchDeg: -22,
    rollDeg: 2,
    lookX: 0.78,
    lookY: 0.45,
    liftY: 0,
  })

  useEffect(() => {
    const el = spriteRootRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) inViewRef.current = entry.isIntersecting
      },
      { threshold: 0.01 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // 错峰自然眨眼（离屏与后台页签自动休眠，零 React 重渲染）
  useEffect(() => {
    if (disabled) {
      isBlinkingRef.current = false
      return
    }
    const baseDelay =
      providerId === 'gpt'
        ? 3400
        : providerId === 'grok'
          ? 4200
          : providerId === 'muse'
            ? 3700
            : providerId === 'seedream'
              ? 3200
              : 2900
    let blinkTimer: number | undefined
    let nextTimer: number | undefined

    const clearTimers = () => {
      if (nextTimer) {
        window.clearTimeout(nextTimer)
        nextTimer = undefined
      }
      if (blinkTimer) {
        window.clearTimeout(blinkTimer)
        blinkTimer = undefined
      }
    }

    const scheduleBlink = () => {
      if (document.visibilityState === 'hidden') return
      const jitter = Math.random() * 1400
      nextTimer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') return
        if (!inViewRef.current) {
          scheduleBlink()
          return
        }
        isBlinkingRef.current = true
        blinkTimer = window.setTimeout(() => {
          isBlinkingRef.current = false
          scheduleBlink()
        }, 125)
      }, baseDelay + jitter)
    }

    const onVisibility = () => {
      clearTimers()
      if (document.visibilityState === 'visible') {
        scheduleBlink()
      } else {
        isBlinkingRef.current = false
      }
    }

    scheduleBlink()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      clearTimers()
      isBlinkingRef.current = false
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [providerId, disabled])

  const isPeerWatching = Boolean(
    watchingPainter && !disabled && !generating && !cheering && !frustrated
  )

  // 实时跟踪围观目标画布坐标（rAF 节流滚动读取，避免多精灵同帧触发同步重排）
  useEffect(() => {
    if (!isPeerWatching) return
    let watchRaf = 0
    const refreshWatchPose = () => {
      watchRaf = 0
      watchPoseRef.current = computeWatchTargetPose(spriteRootRef.current, watchTargetSelector)
    }
    const scheduleRefreshWatchPose = () => {
      if (watchRaf) return
      watchRaf = requestAnimationFrame(refreshWatchPose)
    }
    refreshWatchPose()

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleRefreshWatchPose)
        : null
    const targetEl =
      typeof document !== 'undefined'
        ? document.querySelector<HTMLElement>(watchTargetSelector)
        : null
    if (observer && spriteRootRef.current) observer.observe(spriteRootRef.current)
    if (observer && targetEl) observer.observe(targetEl)

    window.addEventListener('resize', scheduleRefreshWatchPose, { passive: true })
    window.addEventListener('scroll', scheduleRefreshWatchPose, { capture: true, passive: true })
    window.addEventListener('pointerup', scheduleRefreshWatchPose, { passive: true })

    return () => {
      if (watchRaf) cancelAnimationFrame(watchRaf)
      observer?.disconnect()
      window.removeEventListener('resize', scheduleRefreshWatchPose)
      window.removeEventListener('scroll', scheduleRefreshWatchPose, { capture: true })
      window.removeEventListener('pointerup', scheduleRefreshWatchPose)
    }
  }, [isPeerWatching, watchTargetSelector])

  // 自主 3D 动作编排器：左顾右盼、好奇歪头、轻跳点头（后台页签与穿梭中自动休眠）
  useEffect(() => {
    if (disabled || generating || cheering || frustrated || traveling || hovered || isPeerWatching || prefersReducedMotion) return
    const script = IDLE_CHOREO_SCRIPTS[providerId]
    const initialOffset =
      providerId === 'gpt'
        ? 750
        : providerId === 'grok'
          ? 1650
          : providerId === 'muse'
            ? 2050
            : providerId === 'seedream'
              ? 2400
              : 1200
    let stepTimer: number | undefined

    const advance = (waitMs: number) => {
      if (document.visibilityState === 'hidden') return
      stepTimer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') return
        if (!inViewRef.current) {
          advance(1800)
          return
        }
        const nextIdx = (choreoIdxRef.current + 1) % script.length
        choreoIdxRef.current = nextIdx
        const nextPose = script[nextIdx]
        if (spriteRootRef.current) {
          spriteRootRef.current.dataset.idleAction = nextPose.id
        }
        advance(nextPose.durationMs + Math.round(Math.random() * 550))
      }, waitMs)
    }

    const onVisibility = () => {
      if (stepTimer) {
        window.clearTimeout(stepTimer)
        stepTimer = undefined
      }
      if (document.visibilityState === 'visible') {
        advance(initialOffset)
      }
    }

    advance(initialOffset)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (stepTimer) window.clearTimeout(stepTimer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [providerId, disabled, generating, cheering, frustrated, traveling, hovered, isPeerWatching, prefersReducedMotion])

  // 触发点击/换笔开心反应态
  useEffect(() => {
    if (reactionTick <= 0) return
    const timer = window.setTimeout(() => setSettledReactionTick(reactionTick), 760)
    return () => window.clearTimeout(timer)
  }, [reactionTick])

  const justReacted = reactionTick > 0 && reactionTick !== settledReactionTick

  const mood: SpriteMood = disabled
    ? 'sleep'
    : cheering
      ? 'cheer'
      : frustrated
        ? 'frustrated'
        : pokedCombo >= 3 && justReacted
          ? 'dizzy'
          : generating && isWiping
            ? 'wipe'
            : generating
              ? 'focus'
              : justReacted
                ? 'happy'
                : hovered
                  ? 'hover'
                  : 'idle'

  const activeScript = IDLE_CHOREO_SCRIPTS[providerId]
  const accentGlow = brushColorHex || getArtistGlowColor(providerId)
  const isLg = size === 'lg'
  const sizePx = isLg ? 112 : 84
  const activeColor = brushColorHex || '#D9381E'
  const activeGlow = brushGlowHex || brushColorHex || '#FF7A59'

  const getTargetPose = useCallback((): SpritePoseTarget => {
    if (disabled) {
      return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, lookX: 0, lookY: 0, liftY: 0 }
    }
    if (cheering) {
      return { yawDeg: 0, pitchDeg: 8, rollDeg: 0, lookX: 0, lookY: -0.2, liftY: 0 }
    }
    if (frustrated) {
      return { yawDeg: -8, pitchDeg: -14, rollDeg: -6, lookX: -0.18, lookY: 0.42, liftY: 4 }
    }
    if (traveling) {
      return { yawDeg: 0, pitchDeg: -4, rollDeg: 0, lookX: 0, lookY: 0.1, liftY: 0 }
    }
    if (generating) {
      if (isWiping) {
        return { yawDeg: 0, pitchDeg: -8, rollDeg: 0, lookX: 0, lookY: 0.25, liftY: 0 }
      }
      return { yawDeg: 4, pitchDeg: -16, rollDeg: 2, lookX: 0.12, lookY: 0.45, liftY: 0 }
    }
    if (isPeerWatching) {
      return watchPoseRef.current
    }
    if (hovered) {
      const pt = pointerTiltRef?.current
      if (pt && pt.active) {
        return {
          yawDeg: pt.nx * 32,
          pitchDeg: -pt.ny * 26,
          rollDeg: pt.nx * 4.5,
          lookX: pt.nx * 0.78,
          lookY: pt.ny * 0.68,
          liftY: 0,
        }
      }
      return { yawDeg: 0, pitchDeg: 0, rollDeg: 0, lookX: 0, lookY: 0, liftY: 0 }
    }
    const rawIdlePose =
      prefersReducedMotion
        ? CENTER_POSE
        : activeScript[choreoIdxRef.current % activeScript.length] ?? CENTER_POSE
    return {
      yawDeg: rawIdlePose.rotateY,
      pitchDeg: rawIdlePose.rotateX,
      rollDeg: rawIdlePose.rotateZ,
      lookX: rawIdlePose.lookX,
      lookY: rawIdlePose.lookY,
      liftY: rawIdlePose.y,
    }
  }, [
    disabled,
    cheering,
    frustrated,
    traveling,
    generating,
    isWiping,
    isPeerWatching,
    hovered,
    pointerTiltRef,
    prefersReducedMotion,
    activeScript,
  ])

  const getGlareOffset = useCallback(() => {
    if (hovered && !isPeerWatching && pointerTiltRef?.current?.active) {
      return { x: pointerTiltRef.current.nx, y: pointerTiltRef.current.ny }
    }
    return { x: -0.35, y: -0.45 }
  }, [hovered, isPeerWatching, pointerTiltRef])

  const lastPoseTransformRef = useRef('')

  const handlePoseFrame = useCallback(
    ({
      yawDeg,
      pitchDeg,
      rollDeg,
      bobY,
      scaleX,
      scaleY,
    }: {
      yawDeg: number
      pitchDeg: number
      rollDeg: number
      bobY: number
      scaleX: number
      scaleY: number
    }) => {
      const el = brushWrapperRef.current
      if (!el) return
      const zPx = isLg ? 20 : 15
      const nextTransform = `perspective(520px) translate3d(0px, ${bobY.toFixed(2)}px, 0px) rotateZ(${rollDeg.toFixed(2)}deg) rotateX(${pitchDeg.toFixed(2)}deg) rotateY(${yawDeg.toFixed(2)}deg) translateZ(${zPx}px) scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)})`
      if (nextTransform === lastPoseTransformRef.current) return
      lastPoseTransformRef.current = nextTransform
      el.style.transform = nextTransform
    },
    [isLg]
  )

  return (
    <div
      ref={spriteRootRef}
      data-watching-painter={isPeerWatching ? 'true' : 'false'}
      data-idle-action={isPeerWatching ? 'watch-target' : hovered ? 'hover-track' : CENTER_POSE.id}
      className={cn(
        'st-sprite-perspective relative flex items-center justify-center select-none',
        isLg ? 'size-28' : 'size-[84px]',
        disabled && 'opacity-50 grayscale-[0.55]',
        className
      )}
    >
      {/* 悬浮底座物理接触投影（飞行穿梭时隐藏，避免投影悬空倒转） */}
      {!traveling && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1.5 left-1/2 rounded-full transition-[transform,opacity] duration-240 ease-[var(--ease-out)]"
          style={{
            width: isLg ? '84%' : '88%',
            height: isLg ? 18 : 14,
            transform: `translateX(-50%) scaleX(${isLg || selected || hovered ? 1 : 0.79})`,
            background:
              'radial-gradient(ellipse at center, rgba(20, 18, 14, 0.34) 0%, rgba(20, 18, 14, 0.14) 52%, transparent 78%)',
            opacity: disabled ? 0.14 : frustrated ? 0.18 : generating ? 0.45 : selected ? 0.38 : hovered ? 0.3 : 0.18,
          }}
        />
      )}

      {/* 点击/落笔星尘爆裂粒子 */}
      {reactionTick > 0 && (
        <span
          key={`sparks-${reactionTick}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20"
        >
          {SPARK_ANGLES.map((deg, idx) => (
            <span
              key={deg}
              className="st-ink-dot absolute top-1/2 left-1/2 rounded-full"
              style={
                {
                  width: idx % 2 === 0 ? (isLg ? 6 : 4.5) : isLg ? 4 : 3,
                  height: idx % 2 === 0 ? (isLg ? 6 : 4.5) : isLg ? 4 : 3,
                  backgroundColor: idx % 2 === 0 ? accentGlow : getArtistGlowColor(providerId),
                  '--ink-a': `${deg}deg`,
                } as CSSProperties
              }
            />
          ))}
        </span>
      )}

      {/* 环境光效粒子层 */}
      {!disabled && (
        <AmbientSpriteParticles
          providerId={providerId}
          active={!frustrated && (selected || hovered || generating)}
          isLg={isLg}
          prefersReduced={Boolean(prefersReducedMotion)}
        />
      )}

      {/* 真 3D 立体画师渲染层（支持任意 360° 空间视角、贴面弯曲表情与实心景深） */}
      <div className="pointer-events-none relative z-10 flex size-full items-center justify-center overflow-visible">
        <ArtistMesh3D
          providerId={providerId}
          mood={mood}
          isBlinking={false}
          isBlinkingRef={isBlinkingRef}
          selected={selected}
          hovered={hovered}
          disabled={disabled}
          generating={generating}
          isWiping={isWiping}
          cheering={cheering}
          frustrated={frustrated}
          traveling={traveling}
          reactionTick={reactionTick}
          prefersReducedMotion={Boolean(prefersReducedMotion)}
          sizePx={sizePx}
          getTargetPose={getTargetPose}
          overridePoseRef={overridePoseRef}
          getGlareOffset={getGlareOffset}
          onPoseFrame={handlePoseFrame}
          className="pointer-events-none shrink-0"
        />
      </div>

      {/* 小精灵握持的完整画笔（与 3D 骨架姿态实时同步；Muse 穿梭等独立掷笔场景通过 hideHeldBrush 彻底隐藏，避免重复粘连） */}
      {(generating || cheering || frustrated || (selected && holdingBrush)) && !disabled && !hideHeldBrush && (
        <div
          ref={brushWrapperRef}
          aria-hidden="true"
          className={cn(
            'st-preserve-3d pointer-events-none absolute inset-0 z-20',
            (generating || cheering || traveling) && 'will-change-transform'
          )}
          style={{ transform: `translateZ(${isLg ? 20 : 15}px)` }}
        >
          <div
            className={cn(
              'absolute origin-center',
              isLg ? '-right-8 bottom-0' : '-right-2 bottom-2.5',
              cheering
                ? '-rotate-45 -translate-y-2'
                : frustrated
                  ? 'rotate-[22deg] translate-y-2.5 opacity-80 transition-transform duration-300'
                  : generating
                    ? isWiping
                      ? 'st-brush-rest'
                      : 'st-brush-paint'
                    : 'st-held-brush-sway'
            )}
          >
            <ArtistPaintbrush
              variant="chunky"
              viewWidth={brushViewWidth}
              colorHex={activeColor}
              glowHex={activeGlow}
              nibStyle={brushNibStyle}
              active={Boolean((selected || generating || cheering) && !frustrated)}
              style={{
                width: isLg ? 100 : 68,
                aspectRatio: `${brushViewWidth} / 48`,
              }}
            />
          </div>
        </div>
      )}

      {/* 埋头猛画阶段：统一围绕头顶呈放射状持续往外冒的小巧汗珠 */}
      {isLg && generating && !isWiping && !cheering && (
        <div
          data-manga-sweat="true"
          className="pointer-events-none absolute inset-0 z-30"
        >
          {CROWN_SWEAT_SPECS.map((sp, idx) => {
            const rad = (sp.angleDeg * Math.PI) / 180
            const ux = Math.sin(rad)
            const uy = -Math.cos(rad)
            const leftPct = 50 + ux * sp.radiusPct
            const topPct = 46 + uy * sp.radiusPct
            const dx = ux * sp.distPx
            const dy = uy * sp.distPx
            return (
              <MangaSweatBead
                key={idx}
                className="st-sweat-burst absolute"
                style={
                  {
                    left: `${leftPct.toFixed(1)}%`,
                    top: `${topPct.toFixed(1)}%`,
                    width: sp.width,
                    height: sp.height,
                    marginLeft: -sp.width * 0.5,
                    marginTop: -sp.height * 0.5,
                    '--sweat-dx': `${dx.toFixed(1)}px`,
                    '--sweat-dy': `${dy.toFixed(1)}px`,
                    '--sweat-rot': `${sp.angleDeg + 180}deg`,
                    '--sweat-dur': sp.dur,
                    '--sweat-delay': sp.delay,
                  } as CSSProperties
                }
              />
            )
          })}
        </div>
      )}

      {/* 擦汗休息阶段：抹汗小毛巾与休息气泡 */}
      {isLg && generating && isWiping && !cheering && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <div className="st-wipe-paw absolute -top-2.5 left-1/2 -translate-x-1/2">
            <div className="flex h-4 w-7 items-center justify-center rounded-full border border-black/15 bg-white shadow-sm">
              <span className="h-0.5 w-3.5 rounded-full bg-zinc-300" />
            </div>
          </div>

          <motion.span
            initial={{ opacity: 0, y: 4, scale: 0.85 }}
            animate={{ opacity: 1, y: -4, scale: 1 }}
            className="absolute -top-7 -right-8 rounded-full border border-border/80 bg-card px-2 py-0.5 text-xs font-bold whitespace-nowrap text-foreground shadow-sm"
          >
            呼…擦擦汗继续画 ✦
          </motion.span>
        </div>
      )}

      {/* 交作业欢呼雀跃阶段的庆祝星尘与气泡 */}
      {isLg && cheering && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <span className="pointer-events-none absolute inset-0">
            {SPARK_ANGLES.map((deg, idx) => (
              <span
                key={deg}
                className="st-ink-dot absolute top-1/2 left-1/2 rounded-full"
                style={
                  {
                    width: idx % 2 === 0 ? 6 : 4,
                    height: idx % 2 === 0 ? 6 : 4,
                    backgroundColor: idx % 2 === 0 ? activeGlow : '#FACC15',
                    '--ink-a': `${deg}deg`,
                  } as CSSProperties
                }
              />
            ))}
          </span>
          <motion.span
            initial={{ opacity: 0, y: 6, scale: 0.85 }}
            animate={{ opacity: 1, y: -6, scale: 1 }}
            className="absolute -top-8 left-1/2 -translate-x-1/2 rounded-full border border-border/80 bg-card px-2.5 py-0.5 text-xs font-extrabold whitespace-nowrap text-foreground shadow-md"
          >
            画好啦！交作业 ✦
          </motion.span>
        </div>
      )}

      {/* 生成失败后在原地等待决策的沮丧黑线与委屈气泡（穿梭飞行/滚转途中隐藏避免随体倒转挤压） */}
      {isLg && frustrated && !generating && !cheering && !traveling && (
        <div className="pointer-events-none absolute inset-0 z-30">
          <svg
            viewBox="0 0 18 22"
            aria-hidden="true"
            className="absolute top-1.5 right-0.5 h-5 w-4 text-slate-400/85 dark:text-slate-300/70"
          >
            <path
              d="M3 2 L3 17 M9 1 L9 20 M15 3 L15 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          <motion.span
            initial={prefersReducedMotion ? false : { opacity: 0, y: 4, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.22 }}
            className="absolute -top-5 left-1/2 -translate-x-1/2 rounded-full border border-[#E5A918]/45 bg-card px-2.5 py-0.5 text-xs font-bold whitespace-nowrap text-foreground shadow-sm"
          >
            呜…这次没画成
          </motion.span>
        </div>
      )}
    </div>
  )
})

/**
 * 右侧生成监视器专属「画师作画 + 静止画纸」舞台：
 * 画纸独立固定在桌面，不随画师上下浮动；画师停下来擦汗时，画纸上的笔触也会同步停下。
 * 支持进入入场(entering)、排队待命(queued)、作画(working)、沮丧等待决策(frustrated)、欢呼交作业(cheering)、甩纸飞回(returning)六阶段。
 */
export function GeneratingSpriteStage({
  providerId,
  brushColorHex,
  brushGlowHex,
  stagePhase = 'working',
  previewImageUrl,
  reactionTick = 0,
}: {
  providerId: ImageProviderId
  brushColorHex: string
  brushGlowHex: string
  stagePhase?: 'entering' | 'queued' | 'working' | 'frustrated' | 'cheering' | 'returning'
  previewImageUrl?: string | null
  reactionTick?: number
}) {
  const prefersReduced = useReducedMotion()
  const offscreenRef = useOffscreenPauseRef<HTMLDivElement>()
  const [workPhase, setWorkPhase] = useState<'painting' | 'wiping'>('painting')

  useEffect(() => {
    if (stagePhase !== 'working' || prefersReduced) return
    const resetRaf = requestAnimationFrame(() => setWorkPhase('painting'))
    let phase: 'painting' | 'wiping' = 'painting'
    let timer: number | undefined
    const tick = () => {
      if (document.visibilityState === 'hidden') return
      const wait = phase === 'painting' ? 3000 : 1450
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') return
        phase = phase === 'painting' ? 'wiping' : 'painting'
        setWorkPhase(phase)
        tick()
      }, wait)
    }
    const onVisibility = () => {
      if (timer) {
        window.clearTimeout(timer)
        timer = undefined
      }
      if (document.visibilityState === 'visible') tick()
    }
    tick()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(resetRaf)
      if (timer) window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [providerId, stagePhase, prefersReduced])

  const isWiping = stagePhase === 'working' && !prefersReduced && workPhase === 'wiping'
  const isCheering = stagePhase === 'cheering'
  const isFrustrated = stagePhase === 'frustrated'
  const isQueued = stagePhase === 'queued'
  const showSpriteBody = stagePhase === 'working' || isQueued || isCheering || isFrustrated
  const showDeskPaper = stagePhase !== 'returning'

  return (
    <div
      ref={offscreenRef}
      className="relative flex h-34 w-44 shrink-0 items-center justify-center sm:h-44 sm:w-56"
    >
      <div className="relative flex h-44 w-56 shrink-0 scale-[0.76] flex-col items-center justify-center pt-2 sm:scale-100 sm:pt-0">
      {/* 3D 画师小精灵落位槽（舞台刻度环与高度在工作/失败态保持一致，零 44px 跳变） */}
      <div
        data-monitor-sprite-slot
        className="relative z-20 -mt-2 flex size-28 items-center justify-center sm:-mt-5"
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -inset-2 rounded-full border border-dashed border-foreground/15',
            !isFrustrated && 'st-spin-slow'
          )}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-0.5 rounded-full border border-foreground/[0.07]"
        />
        {isQueued && (
          <span className="pointer-events-none absolute -top-2 left-1/2 z-30 -translate-x-1/2 rounded-full border border-[#E5A918]/50 bg-card px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-[#855B00] shadow-xs dark:text-[#F5C443]">
            握笔排队待命中…
          </span>
        )}
        {showSpriteBody && (
          <ArtistSprite3D
            providerId={providerId}
            selected
            generating={stagePhase === 'working'}
            holdingBrush={isQueued}
            cheering={isCheering}
            frustrated={isFrustrated}
            isWiping={isWiping}
            reactionTick={stagePhase === 'working' ? reactionTick : 0}
            brushColorHex={brushColorHex}
            brushGlowHex={brushGlowHex}
            size="lg"
          />
        )}
      </div>

      {/* 静止固定在桌面的画纸（带 data-monitor-paper-slot 作为交作业甩出起点） */}
      <div
        data-monitor-paper-slot
        className={cn(
          'relative z-10 -mt-1 flex flex-col items-center transition-opacity duration-150',
          !showDeskPaper && 'opacity-0'
        )}
      >
        <div
          className={cn(
            'relative h-12 w-32 overflow-hidden rounded-lg border border-border/90 bg-[#FFFDF8] px-2.5 py-1.5 shadow-[0_6px_14px_-6px_rgba(20,20,18,0.22)] transition-transform duration-300 dark:bg-[#1E1D1A]',
            isCheering && '-translate-y-1 scale-105 border-[#E5A918]/70 shadow-md',
            isFrustrated && 'border-[#E5A918]/45 opacity-85'
          )}
        >
          <span
            aria-hidden="true"
            className="absolute top-0.5 left-1.5 z-10 h-1.5 w-3.5 -rotate-12 rounded-[1px] bg-[#E5A918]/45"
          />
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-1.5 z-10 h-1.5 w-3.5 rotate-12 rounded-[1px] bg-[#E5A918]/45"
          />

          {isCheering && previewImageUrl ? (
            <img
              src={previewImageUrl}
              alt="画好啦"
              className="size-full rounded-[4px] object-cover object-top"
            />
          ) : (
            <svg viewBox="0 0 112 36" aria-hidden="true" className="h-full w-full overflow-visible">
              <path
                d="M14 28 C26 14, 42 12, 54 22 C66 30, 82 12, 98 16"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.12"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M14 25 Q 32 10, 48 22 T 86 15"
                fill="none"
                stroke={brushColorHex}
                strokeWidth="4.2"
                strokeLinecap="round"
                strokeDasharray="48 26"
                className={
                  stagePhase === 'working' && !isWiping
                    ? 'st-paint-trail'
                    : 'st-paint-trail-paused'
                }
              />
              <circle cx="94" cy="19" r="2.6" fill={brushGlowHex} fillOpacity={isWiping ? 0.55 : 0.9} />
              <circle cx="22" cy="14" r="1.8" fill={brushColorHex} fillOpacity={isWiping ? 0.45 : 0.75} />
            </svg>
          )}
        </div>
        <span
          aria-hidden="true"
          className="-mt-0.5 h-2 w-28 rounded-full opacity-25 dark:opacity-55"
          style={{
            background: 'radial-gradient(closest-side, #000000 0%, transparent 100%)',
          }}
        />
      </div>
      </div>
    </div>
  )
}

export interface HoveredBrushInfo {
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  colorHex: string
  glowHex: string
}

export interface ArtistStageSelectorProps {
  artists: StudioArtistPersona[]
  providers: ProviderPublicInfo[]
  providersLoaded: boolean
  selectedProvider: ImageProviderId
  selectedProfileId?: string | null
  selectedProfileByProvider?: Partial<Record<ImageProviderId, string>>
  studioMode?: StudioGenerationMode
  refCount?: number
  autoStitchSupported?: boolean
  textFallbackEnabled?: boolean
  activeBrushColorHex?: string
  activeBrushGlowHex?: string
  brushReactionTick?: number
  generatingProviderId?: ImageProviderId | null
  awayProviderIds?: ImageProviderId[]
  frustratedAwayProviderId?: ImageProviderId | null
  onSelectProvider: (providerId: ImageProviderId) => void
  onSelectProfile?: (providerId: ImageProviderId, profileId: string) => void
  onHoverBrushChange?: (info: HoveredBrushInfo | null) => void
}

function resolveCardActiveProfileId(
  models: ProviderModelPublicInfo[],
  preferredId: string | null | undefined
): string | null {
  if (models.length === 0) return null
  if (preferredId && models.some((m) => m.profileId === preferredId)) return preferredId
  return models.find((m) => m.isDefault)?.profileId ?? models[0]?.profileId ?? null
}

const PRESET_BRUSH_WIDTH = 220
const RACK_BRUSH_HEIGHT = 52
const RACK_BRUSH_CAP_LEFT = 52
const RACK_BRUSH_CAP_RIGHT = Math.ceil((28 * RACK_BRUSH_HEIGHT) / 48)
const RACK_BARREL_H_PADDING = 28
const HELD_BRUSH_WIDTH = 68

interface FlyingBrushFlight {
  id: number
  providerId: ImageProviderId
  hex: string
  glowHex: string
  nibStyle: BrushNibStyle
  viewWidth: number
  label: string
  baseWidth: number
  baseHeight: number
  x: number[]
  y: number[]
  rotate: number[]
  scale: number[]
  times: number[]
}

function buildSmoothBrushFlightTrack(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  startRotate: number,
  endRotate: number,
  baseWidth: number,
  baseHeight: number,
  startScale: number,
  endScale: number
) {
  const dx = endX - startX
  const ctrlX = (startX + endX) * 0.5 + (dx >= 0 ? -34 : 34)
  const ctrlY = Math.min(startY, endY) - 46

  const LUT = 48
  const rawX: number[] = []
  const rawY: number[] = []
  const cumLen: number[] = [0]
  for (let i = 0; i <= LUT; i++) {
    const t = i / LUT
    const inv = 1 - t
    const px = inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX
    const py = inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY
    rawX.push(px)
    rawY.push(py)
    if (i > 0) {
      cumLen.push(cumLen[i - 1] + Math.hypot(px - rawX[i - 1], py - rawY[i - 1]))
    }
  }
  const totalLen = Math.max(1, cumLen[LUT])

  const STEPS = 18
  const x: number[] = []
  const y: number[] = []
  const rotate: number[] = []
  const scale: number[] = []
  const times: number[] = []
  let lutIdx = 0

  for (let k = 0; k <= STEPS; k++) {
    const s = k / STEPS
    const u = 1 - Math.pow(1 - s, 1.8)
    const targetDist = u * totalLen
    while (lutIdx < LUT - 1 && cumLen[lutIdx + 1] < targetDist) {
      lutIdx += 1
    }
    const segStart = cumLen[lutIdx]
    const segSpan = Math.max(1e-4, cumLen[lutIdx + 1] - segStart)
    const alpha = Math.max(0, Math.min(1, (targetDist - segStart) / segSpan))
    const px = rawX[lutIdx] + (rawX[lutIdx + 1] - rawX[lutIdx]) * alpha
    const py = rawY[lutIdx] + (rawY[lutIdx + 1] - rawY[lutIdx]) * alpha

    x.push(px - baseWidth * 0.5)
    y.push(py - baseHeight * 0.5)
    rotate.push(startRotate + (endRotate - startRotate) * u)
    // 从一开始的巨型状态在飞往画师手中过程中逐渐等比缩小
    const shrinkT = Math.pow(u, 0.85)
    scale.push(startScale + (endScale - startScale) * shrinkT)
    times.push(s)
  }
  return { x, y, rotate, scale, times }
}

export const ArtistStageSelector = memo(function ArtistStageSelector({
  artists,
  providers,
  providersLoaded,
  selectedProvider,
  selectedProfileId = null,
  selectedProfileByProvider,
  studioMode,
  refCount,
  autoStitchSupported = false,
  textFallbackEnabled = true,
  activeBrushColorHex,
  activeBrushGlowHex,
  brushReactionTick = 0,
  generatingProviderId = null,
  awayProviderIds = [],
  frustratedAwayProviderId = null,
  onSelectProvider,
  onSelectProfile,
  onHoverBrushChange,
}: ArtistStageSelectorProps) {
  const prefersReducedMotion = useReducedMotion()
  const stageContainerRef = useOffscreenPauseRef<HTMLDivElement>()
  const activeWorkingArtistId = generatingProviderId ?? awayProviderIds[0] ?? null
  const [prevWorkingId, setPrevWorkingId] = useState<ImageProviderId | null>(activeWorkingArtistId)
  const [interactedWatcherIds, setInteractedWatcherIds] = useState<ImageProviderId[]>([])
  const [localBrushReactionTick, setLocalBrushReactionTick] = useState(0)
  const [flyingBrush, setFlyingBrush] = useState<FlyingBrushFlight | null>(null)
  const [uniformBrushWidth, setUniformBrushWidth] = useState(PRESET_BRUSH_WIDTH)
  const measureContainerRef = useRef<HTMLDivElement | null>(null)
  const flightIdRef = useRef(0)
  const flightTimerRef = useRef<number | null>(null)
  const flightRafRef = useRef<number | null>(null)

  const allBrushLabels = useMemo(() => {
    const seen = new Set<string>()
    for (const p of providers) {
      for (const m of p.models ?? []) {
        if (!m.enabled) continue
        const lbl = m.displayName?.trim() || '默认画笔'
        if (lbl) seen.add(lbl)
      }
    }
    return Array.from(seen)
  }, [providers])

  useLayoutEffect(() => {
    const container = measureContainerRef.current
    if (!container) return
    let maxTextWidth = 0
    for (const child of Array.from(container.children)) {
      const w = (child as HTMLElement).getBoundingClientRect().width
      if (w > maxTextWidth) maxTextWidth = w
    }
    const neededWidth = Math.ceil(
      RACK_BRUSH_CAP_LEFT + maxTextWidth + RACK_BARREL_H_PADDING + RACK_BRUSH_CAP_RIGHT
    )
    const nextWidth = Math.max(PRESET_BRUSH_WIDTH, neededWidth)
    setUniformBrushWidth((prev) => (prev === nextWidth ? prev : nextWidth))
  }, [allBrushLabels])

  const brushViewWidth = Math.round((uniformBrushWidth * 48) / RACK_BRUSH_HEIGHT)

  useEffect(() => {
    return () => {
      if (flightTimerRef.current) window.clearTimeout(flightTimerRef.current)
      if (flightRafRef.current) window.cancelAnimationFrame(flightRafRef.current)
    }
  }, [])

  if (prevWorkingId !== activeWorkingArtistId) {
    setPrevWorkingId(activeWorkingArtistId)
    if (interactedWatcherIds.length > 0) setInteractedWatcherIds([])
  }

  const activeProviderInfo = providers.find((p) => p.providerId === selectedProvider)
  const activeEnabledModels = (activeProviderInfo?.models ?? []).filter((m) => m.enabled)
  const activeArtistReady =
    providersLoaded &&
    Boolean(activeProviderInfo?.enabled) &&
    Boolean(activeProviderInfo?.configured) &&
    activeEnabledModels.length > 0

  const effectiveSelectedProfileId = resolveCardActiveProfileId(
    activeEnabledModels,
    selectedProfileId ?? selectedProfileByProvider?.[selectedProvider]
  )

  const handlePickBrush = useCallback(
    (modelOpt: ProviderModelPublicInfo, idx: number, sourceEl?: HTMLElement | null) => {
      unlockStudioAudio()
      if (!modelOpt.configured) {
        toast.info(`「${modelOpt.displayName || '默认画笔'}」暂未配置，请选择其他画笔`)
        return
      }
      if (studioMode) {
        const compat = getProfileModeCompatibility(modelOpt, studioMode, {
          textFallbackEnabled,
          refCount,
          autoStitchSupported,
        })
        if (!compat.compatible) {
          toast.info(
            compat.incompatibleReason ||
              `「${modelOpt.displayName || '默认画笔'}」暂不支持当前创作方式，请选择其他画笔`
          )
          return
        }
      }
      playBrushSelect(idx)
      onSelectProfile?.(selectedProvider, modelOpt.profileId)

      const isAway = awayProviderIds.includes(selectedProvider)
      if (prefersReducedMotion || isAway || typeof document === 'undefined') {
        setLocalBrushReactionTick((n) => n + 1)
        return
      }

      if (flightRafRef.current) {
        window.cancelAnimationFrame(flightRafRef.current)
        flightRafRef.current = null
      }

      const fid = ++flightIdRef.current
      flightRafRef.current = window.requestAnimationFrame(() => {
        flightRafRef.current = null
        if (fid !== flightIdRef.current) return

        const scopeRoot = stageContainerRef.current ?? document
        const fromEl =
          sourceEl ??
          scopeRoot.querySelector<HTMLElement>(`[data-brush-option="${modelOpt.profileId}"]`) ??
          scopeRoot.querySelector<HTMLElement>('[data-pen-rest-brush="true"]')
        const targetEl = scopeRoot.querySelector<HTMLElement>(
          `[data-artist-sprite-target="${selectedProvider}"]`
        )

        if (!fromEl || !targetEl) {
          setLocalBrushReactionTick((n) => n + 1)
          return
        }

        const fromRect = fromEl.getBoundingClientRect()
        const toRect = targetEl.getBoundingClientRect()
        if (fromRect.width <= 0 || toRect.width <= 0) {
          setLocalBrushReactionTick((n) => n + 1)
          return
        }

        const palette = getBrushPalette(idx)
        const nibStyle = resolveBrushNibStyle(modelOpt)
        const label = modelOpt.displayName?.trim() || '默认画笔'
        const sourceWidth = fromEl.offsetWidth || Math.round(fromRect.width) || uniformBrushWidth
        const baseWidth = uniformBrushWidth
        const baseHeight = RACK_BRUSH_HEIGHT
        const startScale = Math.min(1.04, Math.max(0.5, sourceWidth / baseWidth) * 1.04)
        const endScale = Math.min(1, Math.max(0.2, HELD_BRUSH_WIDTH / baseWidth))
        const startX = fromRect.left + fromRect.width * 0.5
        const startY = fromRect.top + fromRect.height * 0.5
        // 对齐精灵右掌持笔位置 (-right-2 bottom-2.5, 宽度 68px, 角度 -28deg)
        const endX = toRect.right - 26
        const endY = toRect.bottom - 17.5
        // 顺时针旋转一圈后平稳落至 -28deg（332deg），并在飞行过程中从巨型逐渐缩小到掌中尺寸
        const track = buildSmoothBrushFlightTrack(
          startX,
          startY,
          endX,
          endY,
          -2,
          332,
          baseWidth,
          baseHeight,
          startScale,
          endScale
        )

        if (flightTimerRef.current) window.clearTimeout(flightTimerRef.current)
        setFlyingBrush({
          id: fid,
          providerId: selectedProvider,
          hex: palette.hex,
          glowHex: palette.glowHex,
          nibStyle,
          viewWidth: brushViewWidth,
          label,
          baseWidth,
          baseHeight,
          ...track,
        })

        flightTimerRef.current = window.setTimeout(() => {
          flightTimerRef.current = null
          setFlyingBrush((curr) => (curr?.id === fid ? null : curr))
          setLocalBrushReactionTick((n) => n + 1)
        }, 420)
      })
    },
    [awayProviderIds, brushViewWidth, onSelectProfile, prefersReducedMotion, refCount, selectedProvider, stageContainerRef, studioMode, textFallbackEnabled, uniformBrushWidth]
  )

  return (
    <div ref={stageContainerRef} className="space-y-1.5">
      {/* 离屏精确测算当前全站最长画笔名称所需的统一笔身宽度 */}
      <div
        ref={measureContainerRef}
        aria-hidden="true"
        className="pointer-events-none invisible fixed -top-[9999px] -left-[9999px] flex flex-col items-start"
      >
        {allBrushLabels.map((lbl) => (
          <span
            key={lbl}
            className="whitespace-nowrap text-xs font-extrabold leading-none tracking-tight"
          >
            {lbl}
          </span>
        ))}
      </div>
      <div
        role="radiogroup"
        aria-label="选择生图模型"
        style={
          artists.length < 6
            ? { maxWidth: `${artists.length * 136 + Math.max(0, artists.length - 1) * 6}px` }
            : undefined
        }
        className={cn(
          'max-@[520px]/controls:ed-fade-mask-x no-scrollbar flex snap-x gap-1.5 overflow-x-auto overscroll-x-contain pt-7 pr-6 pb-0.5 @[520px]/controls:overflow-visible @[520px]/controls:pt-7 @[520px]/controls:pr-0 @[520px]/controls:pb-0',
          artists.length === 1
            ? 'grid grid-cols-1 overflow-visible pr-0'
            : artists.length === 2
              ? '@[240px]/controls:grid @[240px]/controls:grid-cols-2 @[240px]/controls:overflow-visible @[240px]/controls:pr-0'
              : artists.length === 3
                ? '@[340px]/controls:grid @[340px]/controls:grid-cols-3 @[340px]/controls:overflow-visible @[340px]/controls:pr-0'
                : artists.length === 4
                  ? '@[420px]/controls:grid @[420px]/controls:grid-cols-4 @[420px]/controls:overflow-visible @[420px]/controls:pr-0'
                  : artists.length === 5
                    ? '@[480px]/controls:grid @[480px]/controls:grid-cols-5 @[480px]/controls:overflow-visible @[480px]/controls:pr-0'
                    : '@[520px]/controls:grid @[520px]/controls:grid-cols-6'
        )}
      >
        {artists.map((artist, artistIdx) => {
          const pInfo = providers.find((p) => p.providerId === artist.id)
          const enabled = pInfo ? pInfo.enabled : true
          const configured = pInfo ? pInfo.configured : false
          const selected = selectedProvider === artist.id
          const available = enabled && configured
          const enabledModels = (pInfo?.models ?? []).filter((m) => m.enabled)
          const cardActiveProfileId = resolveCardActiveProfileId(
            enabledModels,
            selected ? effectiveSelectedProfileId : selectedProfileByProvider?.[artist.id]
          )
          const cardActiveIndex = cardActiveProfileId
            ? Math.max(
                0,
                enabledModels.findIndex((m) => m.profileId === cardActiveProfileId)
              )
            : 0
          const cardBrushPalette =
            enabledModels.length > 0 ? getBrushPalette(cardActiveIndex) : null
          const cardActiveModel =
            enabledModels.find((m) => m.profileId === cardActiveProfileId) ??
            enabledModels[0] ??
            null
          const cardBrushNibStyle = resolveBrushNibStyle(cardActiveModel)
          const isWatchingPainter = Boolean(
            activeWorkingArtistId &&
              activeWorkingArtistId !== artist.id &&
              !interactedWatcherIds.includes(artist.id)
          )

          return (
            <ArtistPedestalCard
              key={artist.id}
              artist={artist}
              bubbleAlign={
                artistIdx === 0
                  ? 'left'
                  : artistIdx === artists.length - 1
                    ? 'right'
                    : 'center'
              }
              selected={selected}
              enabled={enabled}
              available={available}
              providersLoaded={providersLoaded}
              generating={generatingProviderId === artist.id}
              away={awayProviderIds.includes(artist.id)}
              awayFrustrated={frustratedAwayProviderId === artist.id}
              watchingPainter={isWatchingPainter}
              holdingBrush={selected && available && Boolean(activeBrushColorHex || cardBrushPalette)}
              hideHeldBrush={Boolean(flyingBrush && flyingBrush.providerId === artist.id)}
              brushColorHex={selected ? activeBrushColorHex || cardBrushPalette?.hex : undefined}
              brushGlowHex={selected ? activeBrushGlowHex || cardBrushPalette?.glowHex : undefined}
              brushNibStyle={cardBrushNibStyle}
              brushViewWidth={brushViewWidth}
              externalReactionTick={selected ? brushReactionTick + localBrushReactionTick : 0}
              models={enabledModels}
              activeProfileId={cardActiveProfileId}
              onInteract={() => {
                if (activeWorkingArtistId && activeWorkingArtistId !== artist.id) {
                  setInteractedWatcherIds((prev) =>
                    prev.includes(artist.id) ? prev : [...prev, artist.id]
                  )
                }
              }}
              onSelect={() => {
                if (flightRafRef.current) {
                  window.cancelAnimationFrame(flightRafRef.current)
                  flightRafRef.current = null
                }
                if (flightTimerRef.current) {
                  window.clearTimeout(flightTimerRef.current)
                  flightTimerRef.current = null
                }
                setFlyingBrush(null)
                onHoverBrushChange?.(null)
                onSelectProvider(artist.id)
              }}
            />
          )
        })}
      </div>

      {activeArtistReady && (
        <ArtistBrushRack
          providerId={selectedProvider}
          models={activeEnabledModels}
          selectedProfileId={effectiveSelectedProfileId}
          studioMode={studioMode}
          refCount={refCount}
          autoStitchSupported={autoStitchSupported}
          textFallbackEnabled={textFallbackEnabled}
          onPickBrush={handlePickBrush}
        />
      )}

      {/* 点击画笔或切换箭头后：画笔旋转着沿着弧线飞入当前选中画家的手中 */}
      {typeof document !== 'undefined' &&
        flyingBrush &&
        createPortal(
          <motion.div
            key={flyingBrush.id}
            aria-hidden="true"
            data-flying-brush="true"
            className="pointer-events-none fixed top-0 left-0 z-50"
            initial={{
              x: flyingBrush.x[0],
              y: flyingBrush.y[0],
              scale: flyingBrush.scale[0],
              rotate: flyingBrush.rotate[0],
              opacity: 1,
            }}
            animate={{
              x: flyingBrush.x,
              y: flyingBrush.y,
              scale: flyingBrush.scale,
              rotate: flyingBrush.rotate,
              opacity: 1,
            }}
            transition={{
              duration: 0.42,
              ease: 'linear',
              times: flyingBrush.times,
            }}
            style={{
              filter: `drop-shadow(0 8px 16px ${flyingBrush.glowHex})`,
            }}
          >
            <ArtistPaintbrush
              variant="chunky"
              viewWidth={flyingBrush.viewWidth}
              label={flyingBrush.label}
              colorHex={flyingBrush.hex}
              glowHex={flyingBrush.glowHex}
              nibStyle={flyingBrush.nibStyle}
              active
              style={{
                width: flyingBrush.baseWidth,
                height: flyingBrush.baseHeight,
              }}
            />
          </motion.div>,
          document.body
        )}
    </div>
  )
})

function formatBrushModeTag(modeTag: '双模' | '仅文生图' | '仅图生图'): string {
  if (modeTag === '仅文生图') return '仅纯文字描述'
  if (modeTag === '仅图生图') return '仅支持参考图'
  return '支持参考图与文字'
}

function ArtistBrushRack({
  providerId,
  models,
  selectedProfileId,
  studioMode,
  refCount,
  autoStitchSupported = false,
  textFallbackEnabled = true,
  onPickBrush,
}: {
  providerId: ImageProviderId
  models: ProviderModelPublicInfo[]
  selectedProfileId: string | null
  studioMode?: StudioGenerationMode
  refCount?: number
  autoStitchSupported?: boolean
  textFallbackEnabled?: boolean
  onPickBrush: (
    modelOpt: ProviderModelPublicInfo,
    idx: number,
    sourceEl?: HTMLElement | null
  ) => void
}) {
  const prefersReducedMotion = useReducedMotion()
  const railRef = useRef<HTMLDivElement | null>(null)
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  })

  const activeIdx = Math.max(
    0,
    models.findIndex((m) => m.profileId === selectedProfileId)
  )
  const activeModel = models[activeIdx] ?? models[0] ?? null
  const activeCompat =
    studioMode && activeModel
      ? getProfileModeCompatibility(activeModel, studioMode, {
          textFallbackEnabled,
          refCount,
          autoStitchSupported,
        })
      : null
  const activeTagline = activeModel?.tagline?.trim() || ''

  const syncOverflow = useCallback(() => {
    const el = railRef.current
    if (!el) return
    const left = el.scrollLeft > 4
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4
    setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  // 监测单行画笔轨是否溢出（含窄栏容器缩放与切换分组），动态展示左右轻滑箭头
  useEffect(() => {
    const el = railRef.current
    if (!el) return
    syncOverflow()
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('scroll', syncOverflow, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncOverflow) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('scroll', syncOverflow)
      ro?.disconnect()
    }
  }, [models.length, providerId, syncOverflow])

  // 切换分组或打开抽屉时确保当前选中画笔位于可视区域内
  useEffect(() => {
    const btn = buttonRefs.current[activeIdx]
    if (!btn) return
    btn.scrollIntoView({
      behavior: 'auto',
      inline: 'nearest',
      block: 'nearest',
    })
    syncOverflow()
  }, [providerId, activeIdx, syncOverflow])

  const nudgeRail = (dir: -1 | 1) => {
    const el = railRef.current
    if (!el) return
    el.scrollBy({
      left: dir * Math.max(140, Math.round(el.clientWidth * 0.55)),
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    })
  }

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (models.length <= 1) return
    let delta = 0
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') delta = 1
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') delta = -1
    if (delta === 0) return

    e.preventDefault()
    for (let step = 1; step <= models.length; step++) {
      const nextIdx = (activeIdx + delta * step + models.length) % models.length
      const nextModel = models[nextIdx]
      if (!nextModel) continue
      const compat = studioMode
        ? getProfileModeCompatibility(nextModel, studioMode, {
            textFallbackEnabled,
            refCount,
            autoStitchSupported,
          })
        : null
      if (!nextModel.configured || (compat && !compat.compatible)) {
        if (step < models.length) continue
      }
      const btn = buttonRefs.current[nextIdx]
      onPickBrush(nextModel, nextIdx, btn)
      btn?.focus()
      btn?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      return
    }
  }

  return (
    <div
      data-brush-rack="true"
      data-brush-count={models.length}
      className="space-y-1.5 pt-1"
    >
      {activeModel && (
        <div className="flex min-h-[20px] flex-wrap items-center justify-between gap-1.5 px-1">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            <span className="font-semibold text-foreground">
              {getProviderModelFamilyName(providerId)}
            </span>
            <span className="mx-1 text-muted-foreground/60">·</span>
            <span>{activeModel.displayName?.trim() || '默认画笔'}</span>
            {activeTagline && (
              <>
                <span className="mx-1 text-muted-foreground/60">·</span>
                <span>{activeTagline}</span>
              </>
            )}
          </span>
          {activeCompat && (activeCompat.modeTag !== '双模' || activeModel.maxRefImages) && (
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold leading-none',
                !activeCompat.compatible
                  ? 'bg-destructive/15 text-destructive'
                  : activeCompat.requiresTextFallback
                    ? 'bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                    : 'bg-foreground/[0.06] text-muted-foreground dark:bg-white/[0.08]'
              )}
            >
              {(() => {
                const capLabel =
                  !activeCompat.supportsT2I && studioMode === 'prompt'
                    ? formatBrushModeTag(activeCompat.modeTag)
                    : activeModel.maxRefImages === 1
                      ? '仅单图编辑'
                      : activeModel.maxRefImages
                        ? `最多 ${activeModel.maxRefImages} 图`
                        : formatBrushModeTag(activeCompat.modeTag)
                if (!activeCompat.compatible) return `${capLabel} · 不适配`
                if (activeCompat.requiresTextFallback) return `${capLabel} · 自动文字还原`
                return capLabel
              })()}
            </span>
          )}
        </div>
      )}

      {/* 固定单行精密画笔轨：绝不换行、单支与多支高度和样式 100% 统一，溢出时提供左右渐隐与轻滑箭头 */}
      <div className="relative max-w-full">
        <div
          ref={railRef}
          role="radiogroup"
          aria-label="选择画笔"
          onKeyDown={handleKeyDown}
          data-brush-pen-rest="true"
          data-impeccable-ignore="nested-cards"
          className="ks-recess no-scrollbar inline-flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto overscroll-x-contain rounded-xl bg-[#EFECE4]/90 p-1 dark:bg-[#161513]/90"
        >
        {models.map((modelOpt, idx) => {
          const palette = getBrushPalette(idx)
          const label = modelOpt.displayName?.trim() || '默认画笔'
          const isActive = modelOpt.profileId === activeModel?.profileId
          const compat = studioMode
            ? getProfileModeCompatibility(modelOpt, studioMode, {
                textFallbackEnabled,
                refCount,
                autoStitchSupported,
              })
            : null
          const isUnconfigured = !modelOpt.configured
          const isIncompatible = Boolean(compat && !compat.compatible)
          const isBlocked = isUnconfigured || isIncompatible
          const tooltipText = isUnconfigured
            ? `${label} · 暂未配置`
            : isIncompatible && compat
              ? `${label} · ${compat.incompatibleReason || `${formatBrushModeTag(compat.modeTag)}，当前不适配`}`
              : modelOpt.tagline?.trim()
                ? `${label} · ${modelOpt.tagline.trim()}`
                : label

          return (
            <button
              key={modelOpt.profileId}
              ref={(el) => {
                buttonRefs.current[idx] = el
              }}
              type="button"
              role="radio"
              aria-checked={isActive}
              aria-disabled={isBlocked}
              aria-label={tooltipText}
              title={tooltipText}
              data-brush-option={modelOpt.profileId}
              data-brush-name={label}
              data-active-brush={isActive ? 'true' : 'false'}
              data-pen-rest-brush={isActive ? 'true' : undefined}
              onClick={(e) => {
                onPickBrush(modelOpt, idx, e.currentTarget)
                if (!isBlocked) {
                  e.currentTarget.scrollIntoView({
                    behavior: prefersReducedMotion ? 'auto' : 'smooth',
                    inline: 'center',
                    block: 'nearest',
                  })
                }
              }}
              className={cn(
                'group relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs whitespace-nowrap transition-[transform,color,opacity] duration-150 ease-[var(--ease-out)] select-none active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-ring',
                isActive
                  ? 'font-semibold text-foreground dark:text-white'
                  : isBlocked
                    ? 'font-medium text-muted-foreground/60 opacity-65 hover:text-muted-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground'
              )}
            >
              {isActive && (
                <motion.span
                  layoutId={
                    prefersReducedMotion ? undefined : `brush-rail-active-${providerId}`
                  }
                  transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-lg bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-[#272522] dark:ring-white/[0.12]"
                />
              )}
              <span
                aria-hidden="true"
                className="relative z-10 size-2 shrink-0 rounded-full transition-transform duration-150 group-hover:scale-110"
                style={{
                  backgroundColor: palette.hex,
                  boxShadow: isActive ? `0 0 8px ${palette.glowHex}` : undefined,
                }}
              />
              <span className="relative z-10">{label}</span>
              {isBlocked && (
                <BanIcon
                  aria-hidden="true"
                  className="relative z-10 size-3 shrink-0 text-destructive/75"
                />
              )}
            </button>
          )
        })}
        </div>

        {overflow.left && (
          <div className="pointer-events-none absolute inset-y-0 left-0 z-20 flex items-center rounded-l-xl bg-gradient-to-r from-[#EFECE4] via-[#EFECE4]/92 to-transparent pr-3 pl-1 dark:from-[#161513] dark:via-[#161513]/92">
            <button
              type="button"
              aria-label="向左查看更多画笔"
              onClick={() => nudgeRail(-1)}
              className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card text-foreground shadow-xs transition-colors hover:border-foreground/35 hover:bg-background"
            >
              <ChevronLeftIcon className="size-3.5" />
            </button>
          </div>
        )}

        {overflow.right && (
          <div className="pointer-events-none absolute inset-y-0 right-0 z-20 flex items-center rounded-r-xl bg-gradient-to-l from-[#EFECE4] via-[#EFECE4]/92 to-transparent pr-1 pl-3 dark:from-[#161513] dark:via-[#161513]/92">
            <button
              type="button"
              aria-label="向右查看更多画笔"
              onClick={() => nudgeRail(1)}
              className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card text-foreground shadow-xs transition-colors hover:border-foreground/35 hover:bg-background"
            >
              <ChevronRightIcon className="size-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function ArtistPedestalCard({
  artist,
  selected,
  enabled,
  available,
  providersLoaded,
  generating,
  away,
  awayFrustrated = false,
  watchingPainter,
  holdingBrush,
  hideHeldBrush = false,
  brushColorHex,
  brushGlowHex,
  brushNibStyle = 'round',
  brushViewWidth = 224,
  bubbleAlign = 'center',
  externalReactionTick,
  models,
  activeProfileId,
  onInteract,
  onSelect,
}: {
  artist: StudioArtistPersona
  selected: boolean
  enabled: boolean
  available: boolean
  providersLoaded: boolean
  generating: boolean
  away: boolean
  awayFrustrated?: boolean
  watchingPainter: boolean
  holdingBrush: boolean
  hideHeldBrush?: boolean
  brushColorHex?: string
  brushGlowHex?: string
  brushNibStyle?: BrushNibStyle
  brushViewWidth?: number
  bubbleAlign?: 'left' | 'center' | 'right'
  externalReactionTick: number
  models: ProviderModelPublicInfo[]
  activeProfileId?: string | null
  onInteract?: () => void
  onSelect: () => void
}) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const prefersReducedMotion = useReducedMotion()
  const pointerTiltRef = useRef<PointerTiltState>({ nx: 0, ny: 0, active: false })
  const resetTimerRef = useRef<number | null>(null)
  const bubbleTimerRef = useRef<number | null>(null)
  const [hovered, setHovered] = useState(false)
  const [pokeCombo, setPokeCombo] = useState(0)
  const [localReactionTick, setLocalReactionTick] = useState(0)
  const [bubbleText, setBubbleText] = useState<string | null>(null)

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current)
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current)
    }
  }, [])

  const updatePointerTilt = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = cardRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1))
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1))
    pointerTiltRef.current = { nx, ny, active: true }
  }

  const clearPointerTilt = () => {
    pointerTiltRef.current = { nx: 0, ny: 0, active: false }
  }

  const showBubble = (text: string) => {
    setBubbleText(text)
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current)
    bubbleTimerRef.current = window.setTimeout(() => setBubbleText(null), 1150)
  }

  const modelShortName = getProviderModelShortName(artist.id)
  const modelFamilyName = getProviderModelFamilyName(artist.id)

  const handleArtistClick = () => {
    unlockStudioAudio()
    if (!providersLoaded) {
      toast.info(`${modelFamilyName} 正在加载配置，请稍候`)
      return
    }
    if (!enabled || !available) {
      setLocalReactionTick((n) => n + 1)
      toast.info(`${modelFamilyName} 暂未开放，换个模型试试`)
      return
    }
    onInteract?.()
    setLocalReactionTick((n) => n + 1)

    if (selected) {
      const nextCombo = pokeCombo + 1
      setPokeCombo(nextCombo)
      playSpritePoke(artist.id, nextCombo)
      const lines = POKE_LINES[artist.id]
      const msg = away
        ? awayFrustrated
          ? '在预览区那边沮丧中…'
          : '努力创作中，马上好 ✦'
        : nextCombo >= 3
          ? lines[3]
          : lines[(nextCombo - 1) % lines.length]
      showBubble(msg)
    } else {
      setPokeCombo(1)
      playSpriteSelect(artist.id)
      showBubble(
        away
          ? awayFrustrated
            ? '在预览区那边等你重试'
            : '正在出勤生成中 ✦'
          : POKE_LINES[artist.id][4]
      )
      onSelect()
    }

    if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current)
    resetTimerRef.current = window.setTimeout(() => setPokeCombo(0), 1900)
  }

  const combinedReactionTick = localReactionTick + externalReactionTick
  const spotColor = brushColorHex || artist.accent
  const statusFallback = !providersLoaded
    ? '加载中'
    : !enabled
      ? '未开放'
      : !available
        ? '不可用'
        : null
  const activeModel = models.find((m) => m.profileId === activeProfileId) || models[0] || null
  const showBrushPips = !statusFallback && models.length > 0
  const brushPreviewNames = models
    .map((m) => m.displayName?.trim())
    .filter((name): name is string => Boolean(name))
  const brushTooltipText =
    brushPreviewNames.length > 0
      ? `${modelFamilyName} · 可选画笔（${brushPreviewNames.length}）：${brushPreviewNames.slice(0, 4).join(' · ')}${brushPreviewNames.length > 4 ? ' …' : ''}`
      : statusFallback
        ? `${modelFamilyName} · ${statusFallback}`
        : modelFamilyName

  return (
    <div
      ref={cardRef}
      onPointerEnter={(e) => {
        if (e.pointerType !== 'mouse') return
        if (!away) {
          setHovered(true)
          updatePointerTilt(e)
        }
        if (enabled) playSpriteHover(artist.id)
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return
        if (!away) updatePointerTilt(e)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        setHovered(false)
        clearPointerTilt()
      }}
      className={cn(
        'ks-paper-keycap group relative flex min-h-[118px] min-w-[78px] shrink-0 snap-start flex-col items-center justify-between overflow-visible rounded-xl border px-1.5 pt-1 pb-2 text-center transition-[transform,scale,translate,border-color,background-color] duration-150 ease-[var(--ease-out)] @[320px]/controls:min-h-[124px] @[460px]/controls:min-w-0',
        (!enabled || (providersLoaded && !available)) && 'opacity-55',
        selected
          ? 'z-20 -translate-y-0.5 bg-white text-foreground dark:bg-[#23211E] dark:text-white'
          : 'border-border/80 bg-[#FAF8F4] text-foreground hover:z-10 hover:-translate-y-0.5 hover:border-foreground/45 dark:bg-muted/35'
      )}
      style={
        selected
          ? {
              borderColor: spotColor,
              boxShadow: `0 10px 22px -10px ${spotColor}66, 0 0 0 1px ${spotColor}38, inset 0 1px 0 rgba(255,255,255,0.92)`,
            }
          : undefined
      }
    >
      {brushTooltipText ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={
                statusFallback
                  ? `${modelFamilyName}（${statusFallback}）`
                  : away
                    ? `${modelFamilyName}（${awayFrustrated ? '失落中' : '出勤中'}）`
                    : activeModel
                      ? `${modelFamilyName} · ${activeModel.displayName}`
                      : modelFamilyName
              }
              onClick={handleArtistClick}
              className="absolute inset-0 z-0 cursor-pointer rounded-[inherit] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            />
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-[240px] text-xs">
            {brushTooltipText}
          </TooltipContent>
        </Tooltip>
      ) : (
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          aria-label={
            statusFallback
              ? `${modelFamilyName}（${statusFallback}）`
              : away
                ? `${modelFamilyName}（${awayFrustrated ? '失落中' : '出勤中'}）`
                : activeModel
                  ? `${modelFamilyName} · ${activeModel.displayName}`
                  : modelFamilyName
          }
          onClick={handleArtistClick}
          className="absolute inset-0 z-0 cursor-pointer rounded-[inherit] active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
      )}

      {/* 柔和选中底光 */}
      {selected && (
        <span
          aria-hidden="true"
          data-selected-stage-frame="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
        >
          <span
            className="absolute inset-0"
            style={{
              background: `radial-gradient(96% 88% at 50% 42%, ${spotColor}20 0%, ${spotColor}08 52%, transparent 80%)`,
            }}
          />
        </span>
      )}

      {/* 交互浮现小气泡 */}
      <AnimatePresence mode="wait">
        {bubbleText && (
          <motion.span
            key={bubbleText}
            data-artist-poke-bubble="true"
            initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.92 }}
            transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
            className={cn(
              'pointer-events-none absolute -top-5 z-30 max-w-[180px] truncate rounded-full border border-border/90 bg-popover px-2.5 py-1 text-xs font-bold leading-none whitespace-nowrap text-popover-foreground shadow-md',
              bubbleAlign === 'left'
                ? 'left-0 origin-bottom-left'
                : bubbleAlign === 'right'
                  ? 'right-0 origin-bottom-right'
                  : 'left-1/2 origin-bottom -translate-x-1/2'
            )}
          >
            {bubbleText}
          </motion.span>
        )}
      </AnimatePresence>

      {/* 3D 互动精灵主体（出勤中占位与实体小精灵维持完全相同的 74×74 盒尺寸与槽位偏移，避免起落返程移位） */}
      <div
        data-artist-sprite-target={artist.id}
        className="pointer-events-none relative z-10 flex size-[74px] shrink-0 items-center justify-center"
      >
        {away ? (
          <div className="st-away-pulse flex size-16 items-center justify-center rounded-full border border-dashed border-current/30 bg-current/[0.06]">
            <div
              key={combinedReactionTick > 0 ? `away-pop-${combinedReactionTick}` : 'away-init'}
              className={cn(
                'flex size-full flex-col items-center justify-center',
                combinedReactionTick > 0 && 'st-squish-pop'
              )}
            >
              <span
                aria-hidden="true"
                className="size-3 rounded-full opacity-75"
                style={{ backgroundColor: spotColor }}
              />
              <span className="mt-1 text-xs font-semibold leading-none opacity-75">
                {awayFrustrated ? '失落中' : '出勤中'}
              </span>
            </div>
          </div>
        ) : (
          <ArtistSprite3D
            providerId={artist.id}
            selected={selected}
            hovered={hovered}
            disabled={!enabled || (providersLoaded && !available)}
            generating={generating}
            watchingPainter={watchingPainter}
            pointerTiltRef={pointerTiltRef}
            holdingBrush={holdingBrush}
            hideHeldBrush={hideHeldBrush}
            pokedCombo={pokeCombo}
            reactionTick={combinedReactionTick}
            brushColorHex={brushColorHex}
            brushGlowHex={brushGlowHex}
            brushNibStyle={brushNibStyle}
            brushViewWidth={brushViewWidth}
            size="md"
          />
        )}
      </div>

      {/* 底部铭牌区：与上方 3D 精灵及握笔留出充足净空，杜绝倾斜画笔遮挡文字 */}
      <div className="pointer-events-none relative z-30 mt-2.5 flex w-full flex-col items-center gap-1">
        <span
          aria-hidden="true"
          className={cn(
            'max-w-full truncate px-0.5 text-xs leading-tight tracking-tight transition-colors duration-150',
            selected
              ? 'font-bold text-foreground dark:text-white'
              : 'font-medium text-muted-foreground group-hover:text-foreground'
          )}
        >
          {modelShortName}
        </span>

        {/* 底部紧凑色阶宝石胶囊指示条（指示画笔数量与当前激活画笔） */}
        {showBrushPips && (
          <div
            aria-hidden="true"
            className="flex max-w-full items-center justify-center gap-0.5 overflow-hidden px-1"
          >
            {models.slice(0, 6).map((modelOpt, idx) => {
              const palette = getBrushPalette(idx)
              const isActivePip = modelOpt.profileId === activeModel?.profileId
              return (
                <span
                  key={modelOpt.profileId}
                  className={cn(
                    'h-1.5 w-1.5 rounded-full transition-[transform,scale,translate,background-color,opacity] duration-150 ease-[var(--ease-out)]',
                    isActivePip
                      ? selected
                        ? 'scale-x-[1.65] opacity-100'
                        : 'scale-x-[1.25] opacity-85'
                      : selected
                        ? 'scale-x-[0.8] opacity-55'
                        : 'scale-x-[0.8] opacity-35'
                  )}
                  style={{
                    backgroundColor: palette.hex,
                  }}
                />
              )
            })}
            {models.length > 6 && (
              <span className="size-1 shrink-0 rounded-full bg-muted-foreground/50" />
            )}
          </div>
        )}

        {statusFallback && (
          <span
            className={cn(
              'shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold leading-none',
              selected
                ? 'bg-foreground/10 text-foreground dark:bg-white/15 dark:text-white'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {statusFallback}
          </span>
        )}
      </div>
    </div>
  )
}
