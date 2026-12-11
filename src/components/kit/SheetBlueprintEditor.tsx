import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useReducedMotion } from 'motion/react'
import {
  AlertTriangleIcon,
  Columns2Icon,
  Rows2Icon,
  XIcon,
} from 'lucide-react'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import backASprite from '@/assets/blueprint/back-a.webp'
import backNaturalSprite from '@/assets/blueprint/back-natural.webp'
import backTSprite from '@/assets/blueprint/back-t.webp'
import bustBackSprite from '@/assets/blueprint/bust-back.webp'
import bustFrontSprite from '@/assets/blueprint/bust-front.webp'
import bustSideSprite from '@/assets/blueprint/bust-side.webp'
import frontASprite from '@/assets/blueprint/front-a.webp'
import frontNaturalSprite from '@/assets/blueprint/front-natural.webp'
import frontTSprite from '@/assets/blueprint/front-t.webp'
import heroSprite from '@/assets/blueprint/hero.webp'
import sideASprite from '@/assets/blueprint/side-a.webp'
import sideNaturalSprite from '@/assets/blueprint/side-natural.webp'
import sideTSprite from '@/assets/blueprint/side-t.webp'
import threeQuarterASprite from '@/assets/blueprint/three-quarter-a.webp'
import threeQuarterNaturalSprite from '@/assets/blueprint/three-quarter-natural.webp'
import threeQuarterTSprite from '@/assets/blueprint/three-quarter-t.webp'
import {
  getAddonSelectedLabels,
  isBlueprintBlockOvercrowded,
  resolveMagneticAutoReflow,
  SHEET_ADDONS,
  SHEET_ASPECT_RATIOS,
  SHEET_LAYOUTS,
  SHEET_POSE_SPECS,
  type BlueprintArrangement,
  type SheetAddonId,
  type SheetAddonSelectionsMap,
  type SheetAspectRatioId,
  type SheetBlueprintBlock,
  type SheetBlueprintBlockKind,
  type SheetLayoutId,
  type SheetPoseSpecId,
} from '../../../shared/characterKit'

interface SheetBlueprintEditorProps {
  layoutId: SheetLayoutId
  layoutLabel?: string
  poseSpecId: SheetPoseSpecId
  poseLabel?: string
  aspectRatio: SheetAspectRatioId
  arrangement: BlueprintArrangement
  addonOrder: SheetAddonId[]
  blocks: SheetBlueprintBlock[]
  addonSelections: SheetAddonSelectionsMap
  addonLabelMap?: Partial<Record<SheetAddonId, string>>
  addonOptionsMap?: Partial<
    Record<
      SheetAddonId,
      ReadonlyArray<{ id: string; label: string; defaultSelected?: boolean; fullBodyOnly?: boolean }>
    >
  >
  focusedAddonId: SheetAddonId | null
  disabled?: boolean
  onChangeAspectRatio: (next: SheetAspectRatioId) => void
  onSelectAddon: (id: SheetAddonId | null) => void
  onCommitMagneticReflow: (next: {
    arrangement: BlueprintArrangement
    addonOrder: SheetAddonId[]
    blocks: SheetBlueprintBlock[]
  }) => void
  onAutoLayout: (arrangement: BlueprintArrangement) => void
  onRemoveAddon: (id: SheetAddonId) => void
}

type BlueprintSpriteKind =
  | 'front'
  | 'three-quarter'
  | 'side-r'
  | 'side-l'
  | 'back'
  | 'hero'
  | 'bust-front'
  | 'bust-side'
  | 'bust-back'

interface ViewFrameSlot {
  kind: BlueprintSpriteKind
  label: string
  wide?: boolean
}

const LAYOUT_VIEW_FRAMES: Record<SheetLayoutId, readonly ViewFrameSlot[]> = {
  'front-back': [
    { kind: 'front', label: '正' },
    { kind: 'back', label: '背' },
  ],
  'three-view': [
    { kind: 'front', label: '正' },
    { kind: 'side-r', label: '侧' },
    { kind: 'back', label: '背' },
  ],
  'four-view-lr': [
    { kind: 'front', label: '正' },
    { kind: 'side-l', label: '左' },
    { kind: 'side-r', label: '右' },
    { kind: 'back', label: '背' },
  ],
  'four-view-34': [
    { kind: 'front', label: '正' },
    { kind: 'three-quarter', label: '45°' },
    { kind: 'side-r', label: '侧' },
    { kind: 'back', label: '背' },
  ],
  'hero-front-back': [
    { kind: 'hero', label: '立绘', wide: true },
    { kind: 'front', label: '正' },
    { kind: 'back', label: '背' },
  ],
  'bust-three-view': [
    { kind: 'bust-front', label: '正' },
    { kind: 'bust-side', label: '侧' },
    { kind: 'bust-back', label: '背' },
  ],
}

function resolveBlueprintSprite(
  kind: BlueprintSpriteKind,
  poseSpecId: SheetPoseSpecId
): { src: string; flipX?: boolean } {
  switch (kind) {
    case 'front':
      if (poseSpecId === 't-pose') return { src: frontTSprite }
      if (poseSpecId === 'a-pose') return { src: frontASprite }
      return { src: frontNaturalSprite }
    case 'three-quarter':
      if (poseSpecId === 't-pose') return { src: threeQuarterTSprite }
      if (poseSpecId === 'a-pose') return { src: threeQuarterASprite }
      return { src: threeQuarterNaturalSprite }
    case 'side-r':
      if (poseSpecId === 't-pose') return { src: sideTSprite }
      if (poseSpecId === 'a-pose') return { src: sideASprite }
      return { src: sideNaturalSprite }
    case 'side-l':
      if (poseSpecId === 't-pose') return { src: sideTSprite, flipX: true }
      if (poseSpecId === 'a-pose') return { src: sideASprite, flipX: true }
      return { src: sideNaturalSprite, flipX: true }
    case 'back':
      if (poseSpecId === 't-pose') return { src: backTSprite }
      if (poseSpecId === 'a-pose') return { src: backASprite }
      return { src: backNaturalSprite }
    case 'hero':
      return { src: heroSprite }
    case 'bust-front':
      return { src: bustFrontSprite }
    case 'bust-side':
      return { src: bustSideSprite }
    case 'bust-back':
      return { src: bustBackSprite }
  }
}

function MannequinMask({
  src,
  flipX = false,
  accent = false,
}: {
  src: string
  flipX?: boolean
  accent?: boolean
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'block size-full',
        accent
          ? 'bg-[#6A4807]/90 dark:bg-[#FFD369]/92'
          : 'bg-[#73510F]/82 dark:bg-[#F5C443]/86',
        flipX && '-scale-x-100'
      )}
      style={{
        maskImage: `url("${src}")`,
        WebkitMaskImage: `url("${src}")`,
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskPosition: 'center',
        maskSize: 'contain',
        WebkitMaskSize: 'contain',
      }}
    />
  )
}

function MainViewsFrameGrid({
  layoutId,
  poseSpecId,
  isBust = false,
}: {
  layoutId: SheetLayoutId
  poseSpecId: SheetPoseSpecId
  isBust?: boolean
}) {
  const slots = LAYOUT_VIEW_FRAMES[layoutId] ?? LAYOUT_VIEW_FRAMES['three-view']

  return (
    <div className="relative flex size-full items-center justify-center gap-1.5 px-2 py-1.5 @[240px]/blk:gap-2 @[240px]/blk:px-3">
      {/* 水平对齐参考线：全身双基准线，半身视线 + 裁切线 */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-2.5 border-t border-dashed border-[#855B00]/16 dark:border-[#F5C443]/16',
          isBust ? 'top-[40%]' : 'top-[22%]'
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-2.5 border-t border-dashed border-[#855B00]/14 dark:border-[#F5C443]/14',
          isBust ? 'bottom-[16%]' : 'top-[54%]'
        )}
      />
      {slots.map((slot, i) => {
        const sprite = resolveBlueprintSprite(slot.kind, poseSpecId)
        const isTPoseWide =
          (slot.kind === 'front' || slot.kind === 'back') && poseSpecId === 't-pose'
        const isAPoseWide =
          (slot.kind === 'front' || slot.kind === 'back') && poseSpecId === 'a-pose'
        const is34Spread =
          slot.kind === 'three-quarter' && (poseSpecId === 't-pose' || poseSpecId === 'a-pose')
        const isNarrowSide = slot.kind === 'side-r' || slot.kind === 'side-l'
        const tickColor = slot.wide
          ? 'border-[#855B00]/55 dark:border-[#F5C443]/65'
          : 'border-[#855B00]/35 dark:border-[#F5C443]/40'

        return (
          <div
            key={`${slot.label}-${i}`}
            className={cn(
              'relative z-10 flex min-h-0 min-w-0 items-center justify-center gap-1.5 @[240px]/blk:gap-2',
              slot.wide
                ? 'flex-[1.35]'
                : isTPoseWide
                  ? 'flex-[1.55]'
                  : isAPoseWide || is34Spread
                    ? 'flex-[1.18]'
                    : isNarrowSide
                      ? 'flex-[0.68]'
                      : 'flex-1',
              isBust ? 'h-[78%] max-h-44 min-h-14' : 'h-full max-h-56 min-h-16'
            )}
          >
            <div
              className={cn(
                'relative flex size-full flex-col items-center justify-center rounded-lg border px-1 pt-1.5 pb-1',
                slot.wide
                  ? 'border-[#855B00]/30 bg-[#855B00]/[0.06] dark:border-[#F5C443]/32 dark:bg-[#F5C443]/[0.07]'
                  : 'border-[#855B00]/18 bg-[#855B00]/[0.03] dark:border-[#F5C443]/18 dark:bg-[#F5C443]/[0.035]'
              )}
            >
              {/* 四角细取景刻度 */}
              <span
                aria-hidden="true"
                className={cn('pointer-events-none absolute top-1 left-1 size-1.5 border-t border-l', tickColor)}
              />
              <span
                aria-hidden="true"
                className={cn('pointer-events-none absolute top-1 right-1 size-1.5 border-t border-r', tickColor)}
              />
              <span
                aria-hidden="true"
                className={cn('pointer-events-none absolute bottom-1 left-1 size-1.5 border-b border-l', tickColor)}
              />
              <span
                aria-hidden="true"
                className={cn('pointer-events-none absolute right-1 bottom-1 size-1.5 border-r border-b', tickColor)}
              />
              <div className="min-h-0 w-full flex-1 px-0.5">
                <MannequinMask src={sprite.src} flipX={sprite.flipX} accent={slot.wide} />
              </div>
              <span
                className={cn(
                  'mt-0.5 shrink-0 select-none text-xs leading-none font-medium',
                  slot.wide ? 'text-[#855B00] dark:text-[#F5C443]' : 'text-muted-foreground'
                )}
              >
                {slot.label}
              </span>
            </div>
            {layoutId === 'hero-front-back' && i === 0 && (
              <div className="h-[72%] max-h-28 w-px shrink-0 bg-border" />
            )}
          </div>
        )
      })}
    </div>
  )
}

export function SheetBlueprintEditor({
  layoutId,
  layoutLabel,
  poseSpecId,
  poseLabel,
  aspectRatio,
  arrangement,
  addonOrder,
  blocks,
  addonSelections,
  addonLabelMap,
  addonOptionsMap,
  focusedAddonId,
  disabled = false,
  onChangeAspectRatio,
  onSelectAddon,
  onCommitMagneticReflow,
  onAutoLayout,
  onRemoveAddon,
}: SheetBlueprintEditorProps) {
  const prefersReduced = useReducedMotion()
  const stageRef = useRef<HTMLDivElement | null>(null)

  const [draggingMove, setDraggingMove] = useState<{
    id: SheetBlueprintBlockKind
    floating: SheetBlueprintBlock
    previewArrangement: BlueprintArrangement
    previewAddonOrder: SheetAddonId[]
    previewBlocks: SheetBlueprintBlock[]
  } | null>(null)

  const dragMetaRef = useRef<{
    id: SheetBlueprintBlockKind
    pointerId: number
    startClientX: number
    startClientY: number
    stageRect: DOMRect
    orig: SheetBlueprintBlock
    moved: boolean
    lastSnapSig: string
  } | null>(null)
  const dragMoveRafRef = useRef<number | null>(null)
  const pendingDragClientRef = useRef<{ clientX: number; clientY: number } | null>(null)

  useEffect(() => {
    return () => {
      if (dragMoveRafRef.current !== null) {
        cancelAnimationFrame(dragMoveRafRef.current)
        dragMoveRafRef.current = null
      }
    }
  }, [])

  const activeLayout = SHEET_LAYOUTS.find((l) => l.id === layoutId) ?? SHEET_LAYOUTS[0]!
  const activePose = SHEET_POSE_SPECS.find((p) => p.id === poseSpecId) ?? SHEET_POSE_SPECS[0]!
  const resolvedLayoutLabel = layoutLabel || activeLayout.label
  const resolvedPoseLabel = poseLabel || activePose.label

  const displayBlocks = draggingMove ? draggingMove.previewBlocks : blocks

  const startDrag = (block: SheetBlueprintBlock, e: ReactPointerEvent<HTMLElement>) => {
    if (disabled || blocks.length <= 1) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const stage = stageRef.current
    if (!stage) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragMetaRef.current = {
      id: block.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      stageRect: stage.getBoundingClientRect(),
      orig: { ...block },
      moved: false,
      lastSnapSig: `${arrangement}:${addonOrder.join(',')}`,
    }
    if (block.id !== 'main-views') {
      onSelectAddon(block.id)
    }
  }

  const flushMoveDrag = (clientX: number, clientY: number) => {
    const meta = dragMetaRef.current
    if (!meta) return
    const rect = meta.stageRect
    if (rect.width < 10 || rect.height < 10) return

    const dxPx = clientX - meta.startClientX
    const dyPx = clientY - meta.startClientY
    if (!meta.moved && Math.hypot(dxPx, dyPx) < 3) return
    meta.moved = true

    const dxPct = (dxPx / rect.width) * 100
    const dyPct = (dyPx / rect.height) * 100

    const floatX = Math.max(0, Math.min(100 - meta.orig.w, meta.orig.x + dxPct))
    const floatY = Math.max(0, Math.min(100 - meta.orig.h, meta.orig.y + dyPct))
    const pointerX = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100))
    const pointerY = Math.max(0, Math.min(100, ((clientY - rect.top) / rect.height) * 100))

    const reflowed = resolveMagneticAutoReflow({
      draggedId: meta.id,
      pointerX,
      pointerY,
      currentArrangement: arrangement,
      currentAddonOrder: addonOrder,
      currentBlocks: blocks,
      allowHorizontal: aspectRatio !== '3:4',
    })

    const sig = `${reflowed.arrangement}:${reflowed.addonOrder.join(',')}`
    if (sig !== meta.lastSnapSig) {
      meta.lastSnapSig = sig
      playBrassDialTick()
    }

    setDraggingMove({
      id: meta.id,
      floating: { ...meta.orig, x: floatX, y: floatY },
      previewArrangement: reflowed.arrangement,
      previewAddonOrder: reflowed.addonOrder,
      previewBlocks: reflowed.snappedBlocks,
    })
  }

  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const meta = dragMetaRef.current
    if (!meta || meta.pointerId !== e.pointerId) return
    e.stopPropagation()
    pendingDragClientRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (dragMoveRafRef.current === null) {
      dragMoveRafRef.current = requestAnimationFrame(() => {
        dragMoveRafRef.current = null
        const pos = pendingDragClientRef.current
        pendingDragClientRef.current = null
        if (pos) flushMoveDrag(pos.clientX, pos.clientY)
      })
    }
  }

  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const meta = dragMetaRef.current
    if (!meta) return
    e.stopPropagation()
    if (dragMoveRafRef.current !== null) {
      cancelAnimationFrame(dragMoveRafRef.current)
      dragMoveRafRef.current = null
    }
    pendingDragClientRef.current = null
    dragMetaRef.current = null

    if (draggingMove) {
      playMechanicalSwitch(1.04)
      onCommitMagneticReflow({
        arrangement: draggingMove.previewArrangement,
        addonOrder: draggingMove.previewAddonOrder,
        blocks: draggingMove.previewBlocks,
      })
      setDraggingMove(null)
    }
  }

  const cancelDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const meta = dragMetaRef.current
    if (!meta) return
    e.stopPropagation()
    if (dragMoveRafRef.current !== null) {
      cancelAnimationFrame(dragMoveRafRef.current)
      dragMoveRafRef.current = null
    }
    pendingDragClientRef.current = null
    dragMetaRef.current = null
    setDraggingMove(null)
  }

  const ghostBlock = draggingMove
    ? draggingMove.previewBlocks.find((b) => b.id === draggingMove.id) ?? null
    : null

  const isPortraitRatio = aspectRatio === '3:4'
  const arrangementStatusLabel =
    addonOrder.length === 0
      ? '单主视图'
      : arrangement === 'right-main'
        ? '主图在右'
        : arrangement === 'top-main'
          ? '主图在上'
          : arrangement === 'bottom-main'
            ? '主图在下'
            : '主图在左'

  const stageAspectClass =
    aspectRatio === '4:3'
      ? 'aspect-[4/3] min-h-[248px] sm:min-h-0'
      : aspectRatio === '3:4'
        ? 'mx-auto aspect-[3/4] max-w-[340px]'
        : 'aspect-video min-h-[248px] sm:min-h-0'

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-foreground">版面</span>
          <div className="inline-flex h-7 items-center rounded-full border border-border/85 bg-secondary/50 p-0.5">
            {SHEET_ASPECT_RATIOS.map((r) => {
              const active = aspectRatio === r.id
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled}
                  onClick={() => {
                    playBrassDialTick()
                    onChangeAspectRatio(r.id)
                  }}
                  className={cn(
                    'h-full cursor-pointer rounded-full px-2 font-mono text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                    active
                      ? 'bg-foreground font-semibold text-background dark:bg-[#E5A918]/25 dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {r.label}
                </button>
              )
            })}
          </div>

          {addonOrder.length > 0 && (() => {
            const isHorizontal =
              !isPortraitRatio && (arrangement === 'left-main' || arrangement === 'right-main')
            const isVertical =
              isPortraitRatio || arrangement === 'top-main' || arrangement === 'bottom-main'
            return (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-pressed={isHorizontal}
                  title={
                    isPortraitRatio
                      ? '3:4 竖版仅支持上下排布'
                      : arrangement === 'left-main'
                        ? '主图在左，再点切换主图在右'
                        : arrangement === 'right-main'
                          ? '主图在右，再点切换主图在左'
                          : '切换为左右排列'
                  }
                  disabled={disabled || isPortraitRatio}
                  onClick={() => {
                    if (isPortraitRatio) return
                    playBrassDialTick()
                    onAutoLayout(arrangement === 'left-main' ? 'right-main' : 'left-main')
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                    isHorizontal
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/65 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border/85 bg-secondary/55 text-muted-foreground hover:border-foreground/30 hover:bg-card hover:text-foreground'
                  )}
                >
                  <Columns2Icon className="size-3.5" />
                  <span>左右</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isVertical}
                  title={
                    arrangement === 'top-main'
                      ? '主图在上，再点切换主图在下'
                      : arrangement === 'bottom-main'
                        ? '主图在下，再点切换主图在上'
                        : '切换为上下排列'
                  }
                  disabled={disabled}
                  onClick={() => {
                    playBrassDialTick()
                    onAutoLayout(arrangement === 'top-main' ? 'bottom-main' : 'top-main')
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                    isVertical
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/65 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border/85 bg-secondary/55 text-muted-foreground hover:border-foreground/30 hover:bg-card hover:text-foreground'
                  )}
                >
                  <Rows2Icon className="size-3.5" />
                  <span>上下</span>
                </button>
              </div>
            )
          })()}
        </div>

        <span className="text-xs text-muted-foreground">
          <span className="font-mono">{aspectRatio}</span> · {arrangementStatusLabel}
        </span>
      </div>

      <div
        ref={stageRef}
        className={cn(
          'relative w-full overflow-hidden rounded-2xl border border-border/90 bg-[#F3F0E8] bg-[linear-gradient(to_right,rgba(18,17,16,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(18,17,16,0.06)_1px,transparent_1px)] bg-[length:10%_10%] select-none dark:bg-[#161513] dark:bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)]',
          stageAspectClass
        )}
      >
        {ghostBlock && (
          <div
            aria-hidden="true"
            style={{
              left: `${ghostBlock.x}%`,
              top: `${ghostBlock.y}%`,
              width: `${ghostBlock.w}%`,
              height: `${ghostBlock.h}%`,
            }}
            className={cn(
              'pointer-events-none absolute z-10 rounded-xl border-2 border-dashed border-[#E5A918]/90 bg-[#E5A918]/15',
              !prefersReduced && 'transition-[left,top,width,height] duration-180 ease-[var(--ease-out)]'
            )}
          />
        )}

        {displayBlocks.map((block) => {
          const isBeingDragged = draggingMove?.id === block.id
          const renderRect = isBeingDragged ? draggingMove.floating : block
          const isMain = block.id === 'main-views'
          const addonSpec = !isMain ? SHEET_ADDONS.find((a) => a.id === block.id) : null
          const accent = isMain ? '#E5A918' : addonSpec?.accentHex || '#19857B'
          const title = isMain
            ? resolvedLayoutLabel
            : addonLabelMap?.[block.id as SheetAddonId] || addonSpec?.label || block.id
          const isFocused = !isMain && focusedAddonId === block.id
          const subLabels = !isMain
            ? getAddonSelectedLabels(
                block.id as SheetAddonId,
                addonSelections[block.id as SheetAddonId],
                addonOptionsMap?.[block.id as SheetAddonId],
                Boolean(activeLayout.isBust)
              )
            : []
          const isOvercrowded = !isMain && isBlueprintBlockOvercrowded(block, subLabels.length)
          const isCompactAddonBody = !isMain && (renderRect.h <= 34 || renderRect.w <= 34)
          const canDragMove = !disabled && displayBlocks.length > 1

          return (
            <div
              key={block.id}
              onClick={() => {
                if (!isMain && !disabled) onSelectAddon(block.id as SheetAddonId)
              }}
              style={{
                left: `${renderRect.x}%`,
                top: `${renderRect.y}%`,
                width: `${renderRect.w}%`,
                height: `${renderRect.h}%`,
                borderColor: isOvercrowded
                  ? '#855B00'
                  : isBeingDragged || isFocused
                    ? accent
                    : `${accent}70`,
              }}
              className={cn(
                'group/blk @container/blk absolute flex flex-col overflow-hidden rounded-xl border bg-card/95 shadow-[0_4px_14px_rgba(20,18,14,0.08)] dark:bg-[#1E1D1A]/95 dark:shadow-[0_6px_18px_rgba(0,0,0,0.45)]',
                !isMain && !disabled && 'cursor-pointer',
                !isBeingDragged &&
                  !prefersReduced &&
                  'transition-[left,top,width,height] duration-200 ease-[var(--ease-out)]',
                isBeingDragged &&
                  'z-30 opacity-95 shadow-[0_14px_32px_rgba(20,18,14,0.22)] ring-2 ring-[#E5A918]/75',
                !isBeingDragged && isFocused && 'z-20 ring-1 ring-foreground/25'
              )}
            >
              <div
                onPointerDown={canDragMove ? (e) => startDrag(block, e) : undefined}
                onPointerMove={canDragMove ? moveDrag : undefined}
                onPointerUp={canDragMove ? endDrag : undefined}
                onPointerCancel={canDragMove ? cancelDrag : undefined}
                onLostPointerCapture={canDragMove ? cancelDrag : undefined}
                className={cn(
                  'flex shrink-0 items-center justify-between gap-1 border-b border-border/70 px-2 py-1',
                  canDragMove ? 'touch-none cursor-grab active:cursor-grabbing' : 'cursor-default'
                )}
                style={{ backgroundColor: `${accent}14` }}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: accent }}
                  />
                  <span className="truncate text-xs font-semibold text-foreground">
                    {title}
                    {isMain && activeLayout.supportsPoseSpec && (
                      <span className="hidden font-normal text-muted-foreground @[180px]/blk:inline">
                        {' '}
                        · {resolvedPoseLabel}
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {isOvercrowded && (
                    <span
                      title="内容较密，建议减少子项或特写数量"
                      className="inline-flex items-center gap-0.5 rounded-full bg-[#E5A918]/20 px-1 py-0.5 text-xs font-medium text-[#855B00] @[150px]/blk:px-1.5 dark:text-[#F5C443]"
                    >
                      <AlertTriangleIcon className="size-3 shrink-0" />
                      <span className="hidden @[150px]/blk:inline">偏密</span>
                    </span>
                  )}
                  {!isMain && !disabled && (
                    <button
                      type="button"
                      aria-label={`移除 ${title}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation()
                        playMechanicalSwitch(0.92)
                        onRemoveAddon(block.id as SheetAddonId)
                      }}
                      className="relative z-30 -mr-0.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-destructive"
                    >
                      <XIcon className="size-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="pointer-events-none flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-1.5">
                {isMain ? (
                  <MainViewsFrameGrid
                    layoutId={activeLayout.id}
                    poseSpecId={poseSpecId}
                    isBust={activeLayout.isBust}
                  />
                ) : isCompactAddonBody ? (
                  <p className="w-full truncate px-1 text-center text-xs text-muted-foreground">
                    {subLabels.join(' · ')}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-1 overflow-hidden">
                    {subLabels.slice(0, 6).map((lbl) => (
                      <span
                        key={lbl}
                        className="max-w-full truncate rounded-md border border-border/75 bg-secondary/65 px-1.5 py-0.5 text-xs text-foreground/85"
                      >
                        {lbl}
                      </span>
                    ))}
                    {subLabels.length > 6 && (
                      <span className="rounded-md border border-border/75 bg-secondary/65 px-1.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                        +{subLabels.length - 6}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
