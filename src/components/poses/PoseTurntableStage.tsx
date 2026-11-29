import { useCallback, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  Rotate3dIcon,
  ScanLineIcon,
  ShuffleIcon,
  ZoomInIcon,
} from 'lucide-react'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { PoseGroup, PoseItem } from '@/types/gallery'

export interface PoseTurntableStageProps {
  groups: PoseGroup[]
  defaultDepthMode: boolean
  isPicked: (item: PoseItem) => boolean
  onPickPose: (item: PoseItem, useDepth: boolean) => void
  onOpenViewer: (groupIndex: number, item: PoseItem, useDepth: boolean) => void
}

type TurntableOpticalMode = 'white' | 'xray' | 'depth'

const STAGE_SLOT_COUNT = 8

export function PoseTurntableStage({
  groups,
  defaultDepthMode,
  isPicked,
  onPickPose,
  onOpenViewer,
}: PoseTurntableStageProps) {
  const prefersReduced = useReducedMotion()
  const [batch, setBatch] = useState(0)
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null)
  const [angleState, setAngleState] = useState<{ groupKey: string; index: number }>({
    groupKey: '',
    index: 0,
  })
  const [opticalMode, setOpticalMode] = useState<TurntableOpticalMode>(
    defaultDepthMode ? 'depth' : 'xray'
  )
  const [scanY, setScanY] = useState(50)
  const [draggingTurntable, setDraggingTurntable] = useState(false)

  const dragOriginRef = useRef<{ x: number; startAngleIdx: number } | null>(null)
  const lastSoundAtRef = useRef(0)

  // 优先挑选包含多视角（>=3 角度）且支持深度图的姿势组，确保转台旋转和透视体验饱满
  const stageEntries = useMemo(() => {
    if (groups.length === 0) return []
    const indexed = groups.map((group, originalIndex) => ({ group, originalIndex }))
    const multiAngle = indexed.filter((e) => e.group.order.length >= 3)
    const pool = multiAngle.length >= 4 ? multiAngle : indexed
    const count = Math.min(STAGE_SLOT_COUNT, pool.length)
    const stride = pool.length > count ? Math.max(1, Math.floor(pool.length / count)) : 1
    const offset = (batch * 5) % pool.length
    const out: Array<{ group: PoseGroup; originalIndex: number }> = []
    const seen = new Set<string>()
    for (let i = 0; i < count; i++) {
      const entry = pool[(offset + i * stride) % pool.length]!
      if (seen.has(entry.group.key)) continue
      seen.add(entry.group.key)
      out.push(entry)
    }
    return out
  }, [groups, batch])

  const triggerTick = useCallback(() => {
    const now = performance.now()
    if (now - lastSoundAtRef.current > 70) {
      lastSoundAtRef.current = now
      playBrassDialTick()
    }
  }, [])

  if (stageEntries.length === 0) return null

  const activeEntry =
    stageEntries.find((e) => e.group.key === selectedGroupKey) ?? stageEntries[0]!
  const activeGroup = activeEntry.group
  const angles = activeGroup.order
  const rawAngleIdx =
    angleState.groupKey === activeGroup.key ? angleState.index : 0
  const safeAngleIdx = angles.length > 0 ? ((rawAngleIdx % angles.length) + angles.length) % angles.length : 0
  const activeItem = angles[safeAngleIdx] ?? activeGroup.items[0]!
  const canDepth = hasPoseDepthMap(activeItem)
  const effectiveMode: TurntableOpticalMode = canDepth ? opticalMode : 'white'
  const picked = isPicked(activeItem)
  const turntableDeg = angles.length > 1 ? Math.round((safeAngleIdx / angles.length) * 360) : 0

  const setAngleIndex = (nextIdx: number) => {
    if (angles.length <= 1) return
    const wrapped = ((nextIdx % angles.length) + angles.length) % angles.length
    if (wrapped === safeAngleIdx) return
    triggerTick()
    setAngleState({ groupKey: activeGroup.key, index: wrapped })
  }

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (angles.length <= 1) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragOriginRef.current = { x: e.clientX, startAngleIdx: safeAngleIdx }
    setDraggingTurntable(true)
  }

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    if (effectiveMode === 'xray' && rect.height > 0) {
      const pct = Math.max(12, Math.min(88, ((e.clientY - rect.top) / rect.height) * 100))
      setScanY(pct)
    }
    if (!dragOriginRef.current || angles.length <= 1) return
    const dx = e.clientX - dragOriginRef.current.x
    const stepPx = Math.max(36, Math.min(72, rect.width / (angles.length + 1)))
    const deltaSteps = Math.round(dx / stepPx)
    const targetIdx = dragOriginRef.current.startAngleIdx + deltaSteps
    setAngleIndex(targetIdx)
  }

  const handleStagePointerUp = () => {
    dragOriginRef.current = null
    setDraggingTurntable(false)
  }

  const scanBandTop = Math.max(0, scanY - 18)
  const scanBandBottom = Math.max(0, 100 - (scanY + 18))

  return (
    <section
      aria-label="360° 姿势雕塑转台与骨骼透视台"
      className="ed-mat relative overflow-hidden rounded-[20px] border border-border/85 p-4 sm:p-5"
    >
      {/* 头部左操右态：左放标题、换一批与光学模式，右放当前姿势名与视角数 */}
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold tracking-tight text-foreground">
            <Rotate3dIcon className="size-4 text-[#C42F16] dark:text-[#F5C443]" />
            <span>360° 雕塑转台</span>
          </h2>
          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setBatch((b) => b + 1)
              setSelectedGroupKey(null)
            }}
            className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 hover:border-foreground/30 hover:bg-muted/60 active:scale-[0.97]"
          >
            <ShuffleIcon className="size-3" />
            <span>换一批</span>
          </button>

          {canDepth && (
            <div
              role="group"
              aria-label="转台光学显影模式"
              className="inline-flex h-7.5 items-center rounded-full border border-border bg-card p-0.5"
            >
              {(
                [
                  { id: 'white', label: '白模' },
                  { id: 'xray', label: '透视扫描' },
                  { id: 'depth', label: '深度骨骼' },
                ] as const
              ).map((tab) => {
                const active = effectiveMode === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      playMechanicalSwitch(active ? 0.95 : 1.06)
                      setOpticalMode(tab.id)
                    }}
                    className={cn(
                      'inline-flex h-full cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-foreground text-background'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {tab.id === 'xray' && <ScanLineIcon className="size-3" />}
                    <span>{tab.label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="max-w-[200px] truncate font-medium text-foreground sm:max-w-[260px]">
            {activeGroup.name}
          </span>
          <span aria-hidden="true" className="text-border">
            /
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums">
            {activeItem.角度 || '标准视角'} · {angles.length} 机位
          </span>
        </div>
      </div>

      {/* 主舞台：左区 360° 旋转雕塑底座 + 右区多视角雕塑切换架 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 左区：可拖拽旋转 + 骨骼透视扫描雕塑台 */}
        <div className="flex flex-col gap-2.5 lg:col-span-7">
          <div
            role="application"
            aria-label={`姿势转台：${activeGroup.name}，左右拖动旋转视角`}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            style={{
              touchAction: 'pan-y',
              backgroundImage:
                effectiveMode === 'depth'
                  ? 'radial-gradient(circle at 50% 42%, rgba(229,169,24,0.10), transparent 62%), linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)'
                  : 'radial-gradient(circle at 50% 42%, rgba(229,169,24,0.08), transparent 62%), linear-gradient(to right, rgba(20,18,14,0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(20,18,14,0.045) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 24px 24px, 24px 24px',
            }}
            className={cn(
              'relative flex h-[284px] select-none items-center justify-center overflow-hidden rounded-[16px] border transition-colors duration-200 sm:h-[316px]',
              effectiveMode === 'depth'
                ? 'border-[#E5A918]/25 bg-[#151412]'
                : 'border-border/90 bg-[#F7F5EE] dark:bg-[#191815]',
              angles.length > 1
                ? draggingTurntable
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-default'
            )}
          >
            {/* 底部透视椭圆黄铜雕塑转盘底座（随视角切换旋转刻度） */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-3 left-1/2 h-[66px] w-[240px] -translate-x-1/2 sm:w-[290px]"
            >
              <svg viewBox="0 0 300 72" className="size-full overflow-visible">
                <ellipse
                  cx="150"
                  cy="40"
                  rx="132"
                  ry="24"
                  fill="rgba(229, 169, 24, 0.06)"
                  stroke={effectiveMode === 'depth' ? 'rgba(229,169,24,0.42)' : 'rgba(133,91,0,0.34)'}
                  strokeWidth="1.2"
                />
                <ellipse
                  cx="150"
                  cy="40"
                  rx="108"
                  ry="18"
                  fill="none"
                  stroke={effectiveMode === 'depth' ? 'rgba(255,255,255,0.22)' : 'rgba(20,18,14,0.18)'}
                  strokeWidth="1"
                  strokeDasharray="3 5"
                  style={{
                    transformOrigin: '150px 40px',
                    transform: `rotate(${(turntableDeg * 0.15).toFixed(1)}deg)`,
                    transition: prefersReduced ? 'none' : 'transform 260ms var(--ease-out)',
                  }}
                />
                <line
                  x1="150"
                  y1="14"
                  x2="150"
                  y2="66"
                  stroke="rgba(217, 56, 30, 0.35)"
                  strokeWidth="1"
                />
              </svg>
            </div>

            {/* 雕塑人像本体：外框紧贴人像自身宽度，避免 X 光深色扫描带左右溢出黑翼 */}
            <div className="pointer-events-none relative z-10 inline-flex h-[86%] max-w-[82%] items-center justify-center overflow-hidden rounded-lg">
              <motion.img
                key={`${activeItem.id}-${effectiveMode === 'depth' ? 'depth' : 'white'}`}
                src={referenceImageUrl(
                  poseThumbPath(activeItem, effectiveMode === 'depth')
                )}
                alt={`${activeGroup.name} ${activeItem.角度 || ''}`}
                initial={prefersReduced ? false : { opacity: 0.72, scale: 0.985 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                draggable={false}
                className="h-full w-auto max-w-full object-contain drop-shadow-[0_14px_20px_rgba(18,16,12,0.16)]"
              />

              {/* X 光透视扫描带：严格裁剪在人像画面边界内显影骨骼深度图 */}
              {effectiveMode === 'xray' && canDepth && (
                <div
                  aria-hidden="true"
                  style={{
                    clipPath: `inset(${scanBandTop.toFixed(1)}% 0% ${scanBandBottom.toFixed(1)}% 0%)`,
                  }}
                  className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#141311]/92"
                >
                  <img
                    src={referenceImageUrl(poseThumbPath(activeItem, true))}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-contain"
                  />
                </div>
              )}
            </div>

            {/* X 光朱砂金箔激光扫描细线 */}
            {effectiveMode === 'xray' && canDepth && (
              <div
                aria-hidden="true"
                style={{ top: `${scanBandTop.toFixed(1)}%`, bottom: `${scanBandBottom.toFixed(1)}%` }}
                className="pointer-events-none absolute inset-x-4 z-20 border-y border-[#E5A918]/80 shadow-[0_0_16px_rgba(229,169,24,0.22)]"
              >
                <span className="absolute -top-2.5 right-2 rounded-sm bg-[#161513]/90 px-1.5 py-0.5 font-mono text-xs leading-none text-[#F5C443]">
                  DEPTH X-RAY
                </span>
              </div>
            )}

            {/* 左上角方位角度刻度牌 */}
            <div className="pointer-events-none absolute top-3 left-3 z-20 flex items-center gap-1.5">
              <span className="ks-liquid-glass-dark inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-xs font-semibold tabular-nums">
                <span>{turntableDeg}°</span>
                <span className="opacity-50">·</span>
                <span>{activeItem.角度 || '正面'}</span>
              </span>
            </div>

            {/* 左右机位步进按钮 */}
            {angles.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="上一机位角度"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setAngleIndex(safeAngleIdx - 1)}
                  className="ks-liquid-glass-dark absolute top-1/2 left-2.5 z-20 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-transform active:scale-95"
                >
                  <ChevronLeftIcon className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="下一机位角度"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setAngleIndex(safeAngleIdx + 1)}
                  className="ks-liquid-glass-dark absolute top-1/2 right-2.5 z-20 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-transform active:scale-95"
                >
                  <ChevronRightIcon className="size-4" />
                </button>
              </>
            )}

            {/* 底部交互提示 */}
            <span className="pointer-events-none absolute bottom-2 left-1/2 z-20 -translate-x-1/2 rounded-full bg-background/80 px-2.5 py-0.5 text-xs text-muted-foreground backdrop-blur-xs">
              {angles.length > 1
                ? effectiveMode === 'xray'
                  ? '左右拖动旋转机位 · 上下移动扫描骨骼'
                  : '左右拖动或点选下方机位 360° 旋转'
                : '上下移动扫描骨骼深度'}
            </span>
          </div>

          {/* 黄铜机位快捷拨盘条 */}
          {angles.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {angles.map((pose, idx) => {
                const isCur = idx === safeAngleIdx
                return (
                  <button
                    key={pose.id}
                    type="button"
                    onMouseEnter={() => setAngleIndex(idx)}
                    onClick={() => setAngleIndex(idx)}
                    className={cn(
                      'inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97]',
                      isCur
                        ? 'border-[#C42F16] bg-[#C42F16] text-white'
                        : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                    )}
                  >
                    <span>{pose.角度 || `视角 ${idx + 1}`}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* 右区：多视角雕塑快速切换架 + 锁入配方行动条 */}
        <div className="flex flex-col justify-between gap-3 lg:col-span-5">
          <div className="grid grid-cols-4 gap-2">
            {stageEntries.map(({ group }) => {
              const lead = group.order[0] ?? group.items[0]!
              const isSelected = group.key === activeGroup.key
              return (
                <button
                  key={group.key}
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(1.02)
                    setSelectedGroupKey(group.key)
                    setAngleState({ groupKey: group.key, index: 0 })
                  }}
                  className={cn(
                    'group relative flex flex-col overflow-hidden rounded-[11px] border bg-card text-left transition-[transform,border-color,box-shadow] duration-150 active:scale-[0.97]',
                    isSelected
                      ? 'border-[#C42F16] ring-2 ring-[#C42F16]/25'
                      : 'border-border/85 hover:border-foreground/30'
                  )}
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-white dark:bg-[#171613]">
                    <img
                      src={referenceImageUrl(poseThumbPath(lead, false))}
                      alt={group.name}
                      loading="eager"
                      decoding="async"
                      className="size-full object-contain p-1 transition-transform duration-200 group-hover:scale-[1.04]"
                    />
                    <span className="absolute right-1 bottom-1 rounded-sm bg-[#161513]/78 px-1 font-mono text-xs leading-tight text-white tabular-nums">
                      {group.order.length}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>

          {/* 雕塑信息与直达操作 */}
          <div className="flex flex-col gap-2.5 rounded-[14px] border border-border/85 bg-card p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-foreground">
                  {activeGroup.name}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {[activeGroup.category, activeItem.角度, canDepth ? '支持 3D 骨骼深度控制' : '素体白模参考']
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                #{activeGroup.number || activeItem.id}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onOpenViewer(
                    activeEntry.originalIndex,
                    activeItem,
                    effectiveMode === 'depth'
                  )
                }
                className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted/60"
              >
                <ZoomInIcon className="size-3.5" />
                <span>高清检视</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playInkStamp()
                  onPickPose(activeItem, effectiveMode === 'depth')
                }}
                className={cn(
                  'inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-opacity hover:opacity-90',
                  picked ? 'bg-[#C42F16] text-white' : 'bg-foreground text-background'
                )}
              >
                {picked ? (
                  <>
                    <CheckIcon className="size-3.5 stroke-[2.5]" />
                    <span>已锁入配方</span>
                  </>
                ) : (
                  <>
                    <PlusIcon className="size-3.5" />
                    <span>锁入此角度</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
