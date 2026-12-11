import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Link } from '@tanstack/react-router'
import { motion } from 'motion/react'
import {
  AlertCircleIcon,
  ApertureIcon,
  ArrowRightIcon,
  BookmarkPlusIcon,
  CameraIcon,
  CheckIcon,
  ContactRoundIcon,
  CopyIcon,
  DicesIcon,
  DownloadIcon,
  GitBranchIcon,
  GroupIcon,
  ImageIcon,
  ImageOffIcon,
  InfoIcon,
  LayersIcon,
  Link2Icon,
  LoaderCircleIcon,
  LogInIcon,
  MoreHorizontalIcon,
  Paintbrush2Icon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SendIcon,
  SmileIcon,
  SparklesIcon,
  TypeIcon,
  UngroupIcon,
  UsersIcon,
  UsersRoundIcon,
  XIcon,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { NAV_ITEM_BY_PATH } from '@/components/layout/nav'
import { CastMentionPopover } from '@/components/cast/CastMentionPopover'
import {
  detectActiveMention,
  extractMentionedActors,
  filterMentionCandidates,
  insertActorMention,
  recordRecentActorUse,
  type ActiveMentionRange,
} from '@/lib/castMentions'
import {
  MechanicalCameraShutter,
  VermilionHankoStamp,
} from '@/components/motion/SkeuomorphicInstruments'
import { STUDIO_ASPECT_RATIOS } from '@/lib/artists'
import { MOTION_EASE_OUT, useOffscreenPauseRef } from '@/lib/motionTokens'
import {
  downloadFileName,
  hasPoseDepthMap,
  poseThumbPath,
  toPrivateThumbUrl,
} from '@/lib/recipeImages'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import {
  getEffectiveProfileCreditCost,
  getProviderModelFamilyName,
  getUserEffectiveCreditCost,
} from '../../../shared/studio'
import type {
  GenerationHistoryItem,
  ImageProviderId,
  ProviderModelPublicInfo,
  StudioAspectRatio,
  StudioResolution,
  StylePresetItem,
  UserCharacterDTO,
} from '@/types/gallery'
import {
  getNodeDimensions,
  resolveUpstreamInputs,
} from './canvasEngine'
import type {
  CanvasAssetNode,
  CanvasEdge,
  CanvasGroupNode,
  CanvasImageNode,
  CanvasNode,
  CanvasTextNode,
} from './types'

export interface FlatCanvasBrushOption {
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
}

// oxlint-disable-next-line react/only-export-components
export function pickDefaultCanvasBrush(
  brushes: FlatCanvasBrushOption[]
): FlatCanvasBrushOption | undefined {
  return (
    brushes.find((b) => b.profile.isDefault && b.profile.supportsTextToImage !== false) ??
    brushes.find((b) => b.profile.isDefault) ??
    brushes.find((b) => b.profile.supportsTextToImage !== false) ??
    brushes[0]
  )
}

export interface CanvasNodeCardProps {
  node: CanvasNode
  allNodes: CanvasNode[]
  allEdges: CanvasEdge[]
  selected: boolean
  selectedCount: number
  isConnecting: boolean
  isValidDropTarget: boolean
  isWireTargetHovered?: boolean
  pickingTargetId: string | null
  isPickedUpstream: boolean
  canPickAsUpstream: boolean
  brushes: FlatCanvasBrushOption[]
  stylePresets: StylePresetItem[]
  userCharacters?: readonly UserCharacterDTO[]
  isAuthenticated: boolean
  isAdmin?: boolean
  sendStitchedSheet?: boolean
  textFallbackEnabled?: boolean
  userCredits: number
  providersLoaded: boolean
  isCancelling?: boolean
  measuredHeights?: ReadonlyMap<string, number>
  onRegisterNodeEl?: (nodeId: string, el: HTMLDivElement | null) => void
  shouldSuppressClick?: () => boolean
  onPointerDownNode: (e: ReactPointerEvent<HTMLDivElement>, node: CanvasNode) => void
  onContextMenuNode: (e: ReactMouseEvent<HTMLDivElement>, node: CanvasNode) => void
  onStartWireFromOut: (e: ReactPointerEvent<HTMLButtonElement>, node: CanvasNode) => void
  onCompleteWireToIn: (e: ReactPointerEvent<HTMLButtonElement>, node: CanvasNode) => void
  onStartPickRefs: (nodeId: string) => void
  onTogglePickRef: (sourceNodeId: string) => void
  onResizeGroupStart?: (e: ReactPointerEvent<HTMLDivElement>, group: CanvasGroupNode) => void
  onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void
  onDeleteNode: (nodeId: string) => void
  onDuplicateNode: (nodeId: string) => void
  onSavePromptToVault?: (node: CanvasTextNode) => void
  onSaveImageToVault?: (node: CanvasImageNode) => void
  onSaveImageToCast?: (node: CanvasImageNode) => void
  onCycleTextPreset: (node: CanvasTextNode) => void
  onSpawnImageFromNode: (sourceNode: CanvasNode) => void
  onSpawnBranchesFromNode: (sourceNode: CanvasImageNode) => void
  onDecomposeLayersFromNode?: (sourceNode: CanvasImageNode | CanvasAssetNode) => void
  onOpenLayeredSvgFromNode?: (sourceNode: CanvasImageNode | CanvasAssetNode) => void
  onRunImageNode: (node: CanvasImageNode) => void
  onCancelImageNode: (nodeId: string) => void
  onUngroupNode: (groupId: string) => void
  onZoomImage: (url: string, title: string) => void
  onPublishJob: (job: GenerationHistoryItem) => void
  onOpenInpaint: (node: CanvasImageNode) => void
}

function EditableNodeTitle({
  title,
  ariaLabel,
  onCommit,
}: {
  title: string
  ariaLabel: string
  onCommit: (nextTitle: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(title)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const startEdit = (e: ReactMouseEvent) => {
    e.stopPropagation()
    setDraft(title)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    const clean = draft.trim().slice(0, 64)
    if (clean && clean !== title) {
      onCommit(clean)
    }
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        aria-label={ariaLabel}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setEditing(false)
          }
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="min-w-0 flex-1 rounded bg-background/85 px-1.5 py-0.5 text-base font-bold text-foreground ring-1 ring-[#E5A918] outline-none sm:text-xs"
      />
    )
  }

  return (
    <div className="group/title flex min-w-0 flex-1 items-center gap-1">
      <span
        onDoubleClick={startEdit}
        title="双击重命名"
        className="min-w-0 truncate text-xs font-bold text-foreground select-none"
      >
        {title}
      </span>
      <button
        type="button"
        aria-label={`重命名${ariaLabel}`}
        title="重命名"
        onClick={startEdit}
        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground opacity-60 transition-opacity hover:bg-secondary hover:text-foreground hover:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/title:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
      >
        <PencilIcon className="size-2.5" />
      </button>
    </div>
  )
}

function PortHandle({
  side,
  topPx,
  activeTarget,
  hoveredTarget,
  title,
  onPointerDown,
  onPointerUp,
}: {
  side: 'in' | 'out'
  topPx: number
  activeTarget?: boolean
  hoveredTarget?: boolean
  title: string
  onPointerDown?: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerUp?: (e: ReactPointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      type="button"
      data-canvas-port={side}
      title={title}
      aria-label={title}
      onPointerDown={(e) => {
        e.stopPropagation()
        onPointerDown?.(e)
      }}
      onPointerUp={(e) => {
        e.stopPropagation()
        onPointerUp?.(e)
      }}
      style={{ top: `${topPx}px` }}
      className={cn(
        "absolute z-30 flex size-5 -translate-y-1/2 touch-none cursor-crosshair items-center justify-center rounded-full border-2 transition-transform before:absolute before:-inset-2.5 before:content-[''] hover:scale-125",
        side === 'in' ? '-left-2.5' : '-right-2.5',
        hoveredTarget
          ? 'scale-135 border-[#FDE68A] bg-[#D9381E] shadow-[0_4px_12px_rgba(0,0,0,0.42)]'
          : activeTarget
            ? 'scale-125 border-[#FDE68A] bg-[#D9381E] shadow-[0_2px_8px_rgba(0,0,0,0.45)]'
            : side === 'out'
              ? 'border-[#FAF8F2] bg-[#E5A918] shadow-[0_2px_6px_rgba(0,0,0,0.35)] dark:border-[#151412]'
              : 'border-[#FAF8F2] bg-[#19857B] shadow-[0_2px_6px_rgba(0,0,0,0.35)] dark:border-[#151412]'
      )}
    >
      <span className="size-1.5 rounded-full bg-white" />
    </button>
  )
}

export const CanvasNodeCard = memo(function CanvasNodeCard({
  node,
  allNodes,
  allEdges,
  selected,
  selectedCount,
  isConnecting,
  isValidDropTarget,
  isWireTargetHovered = false,
  pickingTargetId,
  isPickedUpstream,
  canPickAsUpstream,
  brushes,
  stylePresets,
  userCharacters = [],
  isAuthenticated,
  isAdmin = false,
  sendStitchedSheet = false,
  textFallbackEnabled = true,
  userCredits,
  providersLoaded,
  isCancelling = false,
  measuredHeights,
  onRegisterNodeEl,
  shouldSuppressClick,
  onPointerDownNode,
  onContextMenuNode,
  onStartWireFromOut,
  onCompleteWireToIn,
  onStartPickRefs,
  onTogglePickRef,
  onResizeGroupStart,
  onUpdateNode,
  onDeleteNode,
  onDuplicateNode,
  onSavePromptToVault,
  onSaveImageToVault,
  onSaveImageToCast,
  onCycleTextPreset,
  onSpawnImageFromNode,
  onSpawnBranchesFromNode,
  onDecomposeLayersFromNode,
  onOpenLayeredSvgFromNode,
  onRunImageNode,
  onCancelImageNode,
  onUngroupNode,
  onZoomImage,
  onPublishJob,
  onOpenInpaint,
}: CanvasNodeCardProps) {
  const [shutterTick, setShutterTick] = useState(0)
  const [stampTick, setStampTick] = useState(0)
  const [prevStatus, setPrevStatus] = useState(node.kind === 'image' ? node.status : 'idle')
  const [failedThumbSrc, setFailedThumbSrc] = useState<string | null>(null)
  const [failedResultSrc, setFailedResultSrc] = useState<string | null>(null)
  const [imgRetryTick, setImgRetryTick] = useState(0)
  const [brokenPreviewIds, setBrokenPreviewIds] = useState<Record<string, boolean>>({})
  const [errorExpanded, setErrorExpanded] = useState(false)
  const glintPauseRef = useOffscreenPauseRef<HTMLButtonElement>()
  const mentionInputRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null)
  const isComposingRef = useRef(false)
  const [activeMention, setActiveMention] = useState<ActiveMentionRange | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [mentionExpandedCharId, setMentionExpandedCharId] = useState<string | null>(null)

  // 稳定 DOM ref 回调，避免每次节点重渲染触发 ResizeObserver 卸载再重绑风暴
  const nodeElRef = useCallback(
    (el: HTMLDivElement | null) => {
      onRegisterNodeEl?.(node.id, el)
    },
    [node.id, onRegisterNodeEl]
  )

  const mentionCandidates = useMemo(
    () =>
      activeMention
        ? filterMentionCandidates(activeMention, userCharacters, mentionExpandedCharId)
        : { mode: 'actors' as const, actors: [], looks: [] },
    [activeMention, userCharacters, mentionExpandedCharId]
  )
  const resolvedUpstream = useMemo(
    () =>
      node.kind === 'image'
        ? resolveUpstreamInputs(node, allNodes, allEdges, measuredHeights)
        : null,
    [node, allNodes, allEdges, measuredHeights]
  )
  const boundActors = useMemo(
    () =>
      resolvedUpstream
        ? extractMentionedActors(resolvedUpstream.combinedPrompt, userCharacters)
        : node.kind === 'text'
          ? extractMentionedActors(node.text, userCharacters)
          : [],
    [resolvedUpstream, node, userCharacters]
  )
  const mentionListLength =
    mentionCandidates.mode === 'looks'
      ? mentionCandidates.looks.length
      : mentionCandidates.actors.length
  const safeMentionIdx = mentionListLength > 0 ? Math.min(mentionIdx, mentionListLength - 1) : 0

  const syncNodeMention = (val: string, cursor: number | null | undefined) => {
    if (!isAuthenticated || isComposingRef.current) {
      setActiveMention(null)
      return
    }
    const detected = detectActiveMention(val, typeof cursor === 'number' ? cursor : val.length)
    setActiveMention(detected)
    if (!detected) {
      setMentionExpandedCharId(null)
      setMentionIdx(0)
    } else if (detected.hasLookSlash) {
      setMentionIdx(0)
    }
  }

  const handleSelectNodeMention = (
    currentText: string,
    applyText: (nextText: string) => void,
    char: UserCharacterDTO,
    lookItem?: UserCharacterDTO['previewItems'][number] | null
  ) => {
    const range = activeMention ?? { start: currentText.length, end: currentText.length }
    const { nextText, nextCursor } = insertActorMention(
      currentText,
      range,
      char.name,
      lookItem && lookItem.id !== char.anchorItemId ? lookItem.title || null : null
    )
    playBrassDialTick()
    recordRecentActorUse(char.id)
    applyText(nextText)
    setActiveMention(null)
    setMentionExpandedCharId(null)
    setMentionIdx(0)
    window.requestAnimationFrame(() => {
      const el = mentionInputRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const handleNodeMentionKeyDown = (
    e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
    currentText: string,
    applyText: (nextText: string) => void
  ) => {
    if (!activeMention || !isAuthenticated || isComposingRef.current) return
    if (e.key === 'Escape') {
      e.preventDefault()
      setActiveMention(null)
      setMentionExpandedCharId(null)
      return
    }
    if (e.key === 'ArrowDown' && mentionListLength > 0) {
      e.preventDefault()
      setMentionIdx((prev) => (prev + 1) % mentionListLength)
      return
    }
    if (e.key === 'ArrowUp' && mentionListLength > 0) {
      e.preventDefault()
      setMentionIdx((prev) => (prev - 1 + mentionListLength) % mentionListLength)
      return
    }
    if (
      e.key === 'ArrowRight' &&
      mentionCandidates.mode === 'actors' &&
      mentionCandidates.actors[safeMentionIdx]
    ) {
      const focused = mentionCandidates.actors[safeMentionIdx]!
      if ((focused.previewItems?.length ?? 0) > 1) {
        e.preventDefault()
        setMentionExpandedCharId(focused.id)
        setMentionIdx(0)
      }
      return
    }
    if (e.key === 'ArrowLeft' && mentionCandidates.mode === 'looks') {
      e.preventDefault()
      setMentionExpandedCharId(null)
      setMentionIdx(0)
      return
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey && mentionListLength > 0) {
      e.preventDefault()
      if (mentionCandidates.mode === 'looks' && mentionCandidates.targetActor) {
        handleSelectNodeMention(
          currentText,
          applyText,
          mentionCandidates.targetActor,
          mentionCandidates.looks[safeMentionIdx] ?? null
        )
      } else if (mentionCandidates.actors[safeMentionIdx]) {
        handleSelectNodeMention(
          currentText,
          applyText,
          mentionCandidates.actors[safeMentionIdx]!,
          null
        )
      }
    }
  }

  if (node.kind === 'image' && node.status !== prevStatus) {
    setPrevStatus(node.status)
    if (node.status === 'succeeded' && (prevStatus === 'generating' || prevStatus === 'queued')) {
      setStampTick((t) => t + 1)
    }
    if (node.status !== 'failed') {
      setErrorExpanded(false)
    }
  }

  const dims = getNodeDimensions(node, measuredHeights)
  const portTopPx = Math.min(118, Math.round(dims.height * 0.42))
  const isPickingSelf = pickingTargetId === node.id
  const isPickingMode = Boolean(pickingTargetId)

  const handleRootPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isPickingMode && !isPickingSelf) {
      e.stopPropagation()
      if (canPickAsUpstream) {
        onTogglePickRef(node.id)
      }
      return
    }
    onPointerDownNode(e, node)
  }

  const handleRootClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (shouldSuppressClick?.()) {
      e.stopPropagation()
      e.preventDefault()
    }
  }

  const pickOverlayBadge =
    isPickingMode && !isPickingSelf && canPickAsUpstream ? (
      <div
        className={cn(
          'pointer-events-none absolute -top-3 right-3 z-30 inline-flex h-6 items-center gap-1 rounded-full border px-2 text-xs font-bold shadow-md',
          isPickedUpstream
            ? 'border-[#19857B] bg-[#19857B] text-white'
            : 'border-[#E5A918]/70 bg-card text-[#855B00] dark:text-[#F5C443]'
        )}
      >
        {isPickedUpstream ? (
          <>
            <CheckIcon className="size-3" />
            <span>已接入</span>
          </>
        ) : (
          <>
            <PlusIcon className="size-3" />
            <span>点选接入</span>
          </>
        )}
      </div>
    ) : null

  /* ====================== 1. 编组容器节点（GROUP） ====================== */
  if (node.kind === 'group') {
    return (
      <div
        ref={nodeElRef}
        data-canvas-interactive="true"
        data-canvas-node-id={node.id}
        onPointerDown={handleRootPointerDown}
        onClickCapture={handleRootClickCapture}
        onContextMenu={(e) => onContextMenuNode(e, node)}
        style={{
          transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
          width: dims.width,
          height: dims.height,
        }}
        className={cn(
          'absolute top-0 left-0 z-0 rounded-[24px] border-2 border-dashed bg-[#E5A918]/[0.05] transition-colors dark:bg-[#E5A918]/[0.04]',
          isPickingMode && canPickAsUpstream
            ? 'cursor-pointer'
            : 'cursor-grab active:cursor-grabbing',
          isPickedUpstream
            ? 'border-[#19857B] ring-2 ring-[#19857B]/30'
            : selected
              ? 'border-[#E5A918] ring-2 ring-[#E5A918]/25'
              : 'border-[#E5A918]/45 hover:border-[#E5A918]/75'
        )}
      >
        {pickOverlayBadge}
        <div className="flex items-center justify-between gap-2 rounded-t-[22px] border-b border-[#E5A918]/25 bg-[#E5A918]/12 px-3.5 py-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <GroupIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
            <EditableNodeTitle
              title={node.title}
              ariaLabel="编组名称"
              onCommit={(nextTitle) => onUpdateNode(node.id, { title: nextTitle })}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="复制编组"
              title="复制编组"
              onClick={() => onDuplicateNode(node.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-card/80 hover:text-foreground"
            >
              <CopyIcon className="size-3" />
            </button>
            <button
              type="button"
              aria-label="解散编组"
              title="解散编组"
              onClick={() => onUngroupNode(node.id)}
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/90 px-2 text-xs font-medium text-foreground hover:border-foreground/40"
            >
              <UngroupIcon className="size-3" />
              <span>解散编组</span>
            </button>
            <button
              type="button"
              aria-label="删除编组"
              title="删除编组"
              onClick={() => onDeleteNode(node.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>

        <PortHandle
          side="out"
          topPx={portTopPx}
          title="拖线将整组内容接入生图节点"
          onPointerDown={(e) => onStartWireFromOut(e, node)}
        />

        {/* 右下角尺寸缩放拉手（支持拖拽与方向键微调） */}
        <div
          role="button"
          tabIndex={0}
          aria-label="调整编组尺寸，支持拖动或方向键微调"
          onPointerDown={(e) => {
            e.stopPropagation()
            onResizeGroupStart?.(e, node)
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 40 : 16
            if (e.key === 'ArrowRight') {
              e.preventDefault()
              onUpdateNode(node.id, { width: Math.min(2000, node.width + step) })
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault()
              onUpdateNode(node.id, { width: Math.max(260, node.width - step) })
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              onUpdateNode(node.id, { height: Math.min(1600, node.height + step) })
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              onUpdateNode(node.id, { height: Math.max(200, node.height - step) })
            }
          }}
          title="拖动或使用方向键调整编组尺寸"
          className="absolute right-2 bottom-2 flex size-5 touch-none cursor-nwse-resize items-center justify-center rounded-md border border-[#E5A918]/45 bg-card/85 font-mono text-xs text-[#855B00] dark:text-[#F5C443]"
        >
          ⤡
        </div>
      </div>
    )
  }

  /* ====================== 2. 文本 / 画面描述节点（TEXT） ====================== */
  if (node.kind === 'text') {
    const accent =
      node.role === 'optics' ? '#E5A918' : node.role === 'atmos' ? '#19857B' : '#D9381E'

    return (
      <div
        ref={nodeElRef}
        data-canvas-interactive="true"
        data-canvas-node-id={node.id}
        onPointerDown={handleRootPointerDown}
        onClickCapture={handleRootClickCapture}
        onContextMenu={(e) => onContextMenuNode(e, node)}
        style={{
          transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
          width: dims.width,
        }}
        className={cn(
          'absolute top-0 left-0 rounded-[18px] border bg-card/98 p-3 shadow-[0_10px_24px_rgba(20,16,10,0.09)] transition-[border-color] duration-150 dark:bg-[#191714]/98 dark:shadow-[0_12px_28px_rgba(0,0,0,0.45)]',
          isPickingMode && canPickAsUpstream
            ? 'cursor-pointer'
            : 'cursor-grab active:cursor-grabbing',
          isPickedUpstream
            ? 'z-20 border-[#19857B] ring-2 ring-[#19857B]/35'
            : selected
              ? 'z-20 border-[#E5A918] ring-2 ring-[#E5A918]/30'
              : 'z-10 border-border/90 hover:border-foreground/30',
          node.muted && 'opacity-60'
        )}
      >
        {pickOverlayBadge}
        <div className="mb-2 flex items-center justify-between gap-1.5 border-b border-border/75 pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              aria-label={node.muted ? '恢复参与' : '暂停参与'}
              title={node.muted ? '恢复参与' : '暂停参与'}
              onClick={() => {
                playMechanicalSwitch(node.muted ? 1.08 : 0.92)
                onUpdateNode(node.id, { muted: !node.muted })
              }}
              className="flex size-4 shrink-0 cursor-pointer items-center justify-center"
            >
              <span
                className="size-2.5 rounded-full transition-[transform,scale,translate,background-color] duration-150"
                style={{
                  backgroundColor: node.muted ? 'rgba(130,124,114,0.4)' : accent,
                }}
              />
            </button>
            <EditableNodeTitle
              title={node.title}
              ariaLabel="节点标题"
              onCommit={(nextTitle) => onUpdateNode(node.id, { title: nextTitle })}
            />
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {onSavePromptToVault && (
              <button
                type="button"
                aria-label="存为素材"
                title="存为素材"
                onClick={() => onSavePromptToVault(node)}
                className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-[#855B00] dark:hover:text-[#F5C443]"
              >
                <BookmarkPlusIcon className="size-3" />
              </button>
            )}
            <button
              type="button"
              aria-label="复制节点"
              title="复制节点"
              onClick={() => onDuplicateNode(node.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <CopyIcon className="size-3" />
            </button>
            <button
              type="button"
              aria-label="删除节点"
              title="删除节点"
              onClick={() => onDeleteNode(node.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="relative">
          <CastMentionPopover
            open={Boolean(activeMention && isAuthenticated)}
            mention={activeMention}
            characters={userCharacters}
            activeIndex={safeMentionIdx}
            expandedCharId={mentionExpandedCharId}
            onActiveIndexChange={setMentionIdx}
            onExpandedCharChange={setMentionExpandedCharId}
            onSelectActor={(char, look) =>
              handleSelectNodeMention(
                node.text,
                (nextText) => onUpdateNode(node.id, { text: nextText }),
                char,
                look
              )
            }
            onClose={() => {
              setActiveMention(null)
              setMentionExpandedCharId(null)
            }}
            placement="top"
          />
          <textarea
            ref={(el) => {
              mentionInputRef.current = el
            }}
            rows={3}
            aria-label="画面描述内容"
            value={node.text}
            onCompositionStart={() => {
              isComposingRef.current = true
            }}
            onCompositionEnd={(e) => {
              isComposingRef.current = false
              syncNodeMention(e.currentTarget.value, e.currentTarget.selectionStart)
            }}
            onChange={(e) => {
              const val = e.target.value
              onUpdateNode(node.id, { text: val })
              syncNodeMention(val, e.target.selectionStart)
            }}
            onClick={(e) => syncNodeMention(e.currentTarget.value, e.currentTarget.selectionStart)}
            onBlur={() => {
              window.setTimeout(() => {
                setActiveMention(null)
                setMentionExpandedCharId(null)
              }, 120)
            }}
            onKeyDown={(e) =>
              handleNodeMentionKeyDown(e, node.text, (nextText) =>
                onUpdateNode(node.id, { text: nextText })
              )
            }
            placeholder="输入主体、光影、氛围，支持 @ 引用演员…"
            className="min-h-[84px] w-full resize-none rounded-xl border border-border/80 bg-background/85 px-2.5 py-2 text-base leading-relaxed text-foreground outline-none focus:border-[#E5A918] sm:min-h-0 sm:text-xs"
          />
          {boundActors.length > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1">
              {boundActors.map((m) => (
                <span
                  key={m.character.id}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E5A918]/50 bg-[#E5A918]/12 py-0.5 pr-2 pl-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]"
                >
                  <img
                    src={toPrivateThumbUrl(m.imageUrl)}
                    alt={m.character.name}
                    className={cn(
                      'size-4 rounded-full',
                      m.anchorKind === 'sheet'
                        ? 'bg-white object-contain dark:bg-[#1E1D1A]'
                        : 'object-cover object-top'
                    )}
                  />
                  <span className="max-w-[72px] truncate">@{m.character.name}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {node.text.trim().length} 字
            </span>
            {(node.role === 'optics' || node.role === 'atmos') && (
              <button
                type="button"
                aria-label="切换下一档预设"
                onClick={() => onCycleTextPreset(node)}
                title="切换下一档预设"
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/75 px-2 text-xs font-semibold text-foreground transition-[transform,scale,translate,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/35 active:scale-[0.97]"
              >
                <DicesIcon className="size-3 text-[#D9381E]" />
                <span>换档</span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => onSpawnImageFromNode(node)}
            className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-xs font-semibold text-foreground transition-[transform,scale,translate,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-[#D9381E]/55 hover:text-[#D9381E] active:scale-[0.97]"
          >
            <SparklesIcon className="size-3 text-[#D9381E]" />
            <span>派生生图</span>
            <ArrowRightIcon className="size-3" />
          </button>
        </div>

        <PortHandle
          side="out"
          topPx={portTopPx}
          title="拖线连接到生图节点"
          onPointerDown={(e) => onStartWireFromOut(e, node)}
        />
      </div>
    )
  }

  /* ====================== 3. 参考素材节点（ASSET） ====================== */
  if (node.kind === 'asset') {
    const assetNode: CanvasAssetNode = node
    const canToggleDepth = assetNode.sourceKind === 'pose' && hasPoseDepthMap(assetNode.poseItem)
    const activeThumb =
      assetNode.sourceKind === 'pose' && assetNode.poseItem
        ? poseThumbPath(assetNode.poseItem, Boolean(assetNode.useDepth))
        : assetNode.thumbUrl
    const thumbBroken = !activeThumb || failedThumbSrc === activeThumb

    return (
      <div
        ref={nodeElRef}
        data-canvas-interactive="true"
        data-canvas-node-id={node.id}
        onPointerDown={handleRootPointerDown}
        onClickCapture={handleRootClickCapture}
        onContextMenu={(e) => onContextMenuNode(e, node)}
        style={{
          transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
          width: dims.width,
        }}
        className={cn(
          'absolute top-0 left-0 rounded-[18px] border bg-card/98 p-2.5 shadow-[0_10px_24px_rgba(20,16,10,0.09)] transition-[border-color] duration-150 dark:bg-[#191714]/98 dark:shadow-[0_12px_28px_rgba(0,0,0,0.45)]',
          isPickingMode && canPickAsUpstream
            ? 'cursor-pointer'
            : 'cursor-grab active:cursor-grabbing',
          isPickedUpstream
            ? 'z-20 border-[#19857B] ring-2 ring-[#19857B]/35'
            : selected
              ? 'z-20 border-[#E5A918] ring-2 ring-[#E5A918]/30'
              : 'z-10 border-border/90 hover:border-foreground/30',
          node.muted && 'opacity-60'
        )}
      >
        {pickOverlayBadge}
        <div className="mb-2 flex items-center justify-between gap-1.5 border-b border-border/75 pb-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              aria-label={node.muted ? '恢复参与' : '暂停参与'}
              title={node.muted ? '恢复参与' : '暂停参与'}
              onClick={() => {
                playMechanicalSwitch(node.muted ? 1.06 : 0.92)
                onUpdateNode(node.id, { muted: !node.muted })
              }}
              className="flex size-4 shrink-0 cursor-pointer items-center justify-center"
            >
              <span
                className="size-2.5 rounded-full transition-[transform,scale,translate,background-color] duration-150"
                style={{
                  backgroundColor: node.muted ? 'rgba(130,124,114,0.4)' : '#19857B',
                }}
              />
            </button>
            <EditableNodeTitle
              title={assetNode.title}
              ariaLabel="参考节点名称"
              onCommit={(nextTitle) => onUpdateNode(node.id, { title: nextTitle })}
            />
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              aria-label="复制参考节点"
              title="复制节点"
              onClick={() => onDuplicateNode(node.id)}
              className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <CopyIcon className="size-3" />
            </button>
            <button
              type="button"
              aria-label="删除参考节点"
              title="删除节点"
              onClick={() => onDeleteNode(node.id)}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        </div>

        <div className="ed-mat group relative aspect-[4/3.6] w-full overflow-hidden rounded-xl p-1">
          {thumbBroken ? (
            <div className="flex size-full flex-col items-center justify-center gap-1.5 rounded-lg bg-secondary/70 text-xs text-muted-foreground">
              <ImageOffIcon className="size-5 opacity-60" />
              <span>图片加载失败</span>
              {activeThumb && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setFailedThumbSrc(null)
                    setImgRetryTick((t) => t + 1)
                  }}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2 text-xs text-foreground"
                >
                  <RotateCcwIcon className="size-3" />
                  <span>重试</span>
                </button>
              )}
            </div>
          ) : (
            <img
              key={`${activeThumb}-${imgRetryTick}`}
              src={activeThumb}
              alt={assetNode.caption}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setFailedThumbSrc(activeThumb)}
              onClick={(e) => {
                if (isPickingMode || shouldSuppressClick?.()) return
                e.stopPropagation()
                onZoomImage(assetNode.fullUrl || activeThumb, assetNode.caption)
              }}
              className={cn(
                'size-full rounded-lg',
                isPickingMode ? 'cursor-pointer' : 'cursor-zoom-in',
                assetNode.contain || assetNode.sourceKind === 'pose'
                  ? 'bg-secondary/70 object-contain p-1 dark:bg-[#121110]'
                  : 'object-cover object-top'
              )}
            />
          )}
          {canToggleDepth && (
            <button
              type="button"
              aria-label="切换原图或深度图"
              onClick={() => {
                playMechanicalSwitch(assetNode.useDepth ? 0.94 : 1.08)
                onUpdateNode(node.id, { useDepth: !assetNode.useDepth })
              }}
              className="absolute bottom-2 left-2 cursor-pointer rounded-full border border-[#E5A918]/55 bg-background/88 px-2 py-0.5 text-xs font-bold text-[#855B00] backdrop-blur-md hover:bg-background dark:bg-[#161513]/88 dark:text-[#F5C443]"
            >
              {assetNode.useDepth ? '深度图 ⇄' : '原图 ⇄'}
            </button>
          )}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-semibold text-foreground">
            {assetNode.caption}
          </span>
          <button
            type="button"
            onClick={() => onSpawnImageFromNode(node)}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2 text-xs font-semibold text-foreground hover:border-[#19857B]"
          >
            <span>派生生图</span>
            <ArrowRightIcon className="size-3" />
          </button>
        </div>

        <PortHandle
          side="out"
          topPx={portTopPx}
          title="拖线连接到生图节点"
          onPointerDown={(e) => onStartWireFromOut(e, node)}
        />
      </div>
    )
  }

  /* ====================== 4. 生图 / 成品节点（IMAGE / RENDER） ====================== */
  const imgNode: CanvasImageNode = node
  const resolved = resolvedUpstream!

  // 解析当前节点选中的画笔（仅展示管理员配置的画笔名称，绝不暴露画师名）
  const activeBrush =
    brushes.find(
      (b) => b.providerId === imgNode.providerId && b.profile.profileId === imgNode.profileId
    ) ?? pickDefaultCanvasBrush(brushes)
  const visibleResolutions = activeBrush
    ? (() => {
        const non8k = activeBrush.profile.resolutions.filter((r) => r.resolution !== '8K')
        return non8k.length > 0 ? non8k : activeBrush.profile.resolutions
      })()
    : []
  const activeResolution: StudioResolution | undefined =
    visibleResolutions.find((r) => r.resolution === imgNode.resolution)?.resolution ??
    (activeBrush?.profile.defaultResolution &&
    visibleResolutions.some((r) => r.resolution === activeBrush.profile.defaultResolution)
      ? activeBrush.profile.defaultResolution
      : visibleResolutions[0]?.resolution)

  const rawCreditCost = activeBrush
    ? getEffectiveProfileCreditCost(activeBrush.profile, activeResolution)
    : 0
  const creditCost = getUserEffectiveCreditCost(rawCreditCost, isAdmin ? 'admin' : 'user')
  const isBusy = imgNode.status === 'generating' || imgNode.status === 'queued'
  const isPrimarySelected = selected && selectedCount === 1
  const effectiveRefCount = resolved.refCount + boundActors.length
  const effectiveCheckRefCount = imgNode.pendingLocalEdit
    ? Math.max(effectiveRefCount, imgNode.pendingLocalEdit.guideUrl ? 2 : 1)
    : effectiveRefCount
  const checkBrushAutoStitch = (b: FlatCanvasBrushOption) => {
    const threshold = b.profile.stitchedAboveRefCount
    return Boolean(
      !imgNode.pendingLocalEdit &&
        boundActors.length === 0 &&
        resolved.refCount >= 2 &&
        (sendStitchedSheet ||
          b.profile.needsStitchedSheet ||
          (typeof threshold === 'number' && effectiveCheckRefCount > threshold))
    )
  }
  const activeBrushNeedsStitched = activeBrush ? checkBrushAutoStitch(activeBrush) : false
  const canActiveBrushTextFallback = Boolean(
    activeBrush &&
      !resolved.combinedPrompt &&
      textFallbackEnabled &&
      activeBrush.profile.supportsTextFallback !== false
  )
  const selectableBrushes = (() => {
    const compatible = brushes.filter((b) => {
      if (effectiveCheckRefCount === 0) return b.profile.supportsTextToImage !== false
      if (b.profile.supportsImageToImage === false) {
        return (
          !resolved.combinedPrompt &&
          textFallbackEnabled &&
          b.profile.supportsTextFallback !== false
        )
      }
      if (
        !checkBrushAutoStitch(b) &&
        typeof b.profile.maxRefImages === 'number' &&
        b.profile.maxRefImages > 0 &&
        effectiveCheckRefCount > b.profile.maxRefImages
      ) {
        return false
      }
      return true
    })
    if (compatible.length === 0) return brushes
    if (
      activeBrush &&
      !compatible.some(
        (b) =>
          b.providerId === activeBrush.providerId &&
          b.profile.profileId === activeBrush.profile.profileId
      )
    ) {
      return [activeBrush, ...compatible]
    }
    return compatible
  })()
  const isKnownStyle =
    imgNode.stylePreset === 'none' || stylePresets.some((st) => st.id === imgNode.stylePreset)
  const effectiveStyleValue = isKnownStyle ? imgNode.stylePreset : 'none'
  const resultBroken = Boolean(imgNode.resultUrl) && failedResultSrc === imgNode.resultUrl
  const hasMetadata = Boolean(
    imgNode.resultUrl &&
      (imgNode.lastProfileName ||
        typeof imgNode.lastRefCount === 'number' ||
        imgNode.lastPromptUsed)
  )

  const handleRunClick = () => {
    setShutterTick((t) => t + 1)
    onRunImageNode({
      ...imgNode,
      providerId: activeBrush?.providerId,
      profileId: activeBrush?.profile.profileId,
      resolution: activeResolution,
    })
  }

  const insufficientCredits =
    isAuthenticated && !isAdmin && creditCost > 0 && userCredits < creditCost

  return (
    <div
      ref={nodeElRef}
      data-canvas-interactive="true"
      data-canvas-node-id={node.id}
      onPointerDown={handleRootPointerDown}
      onClickCapture={handleRootClickCapture}
      onContextMenu={(e) => onContextMenuNode(e, node)}
      style={{
        transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
        width: dims.width,
      }}
      className={cn(
        'absolute top-0 left-0 rounded-[22px] border bg-card/98 p-3.5 text-foreground shadow-[0_14px_34px_rgba(20,18,14,0.12)] transition-[border-color] duration-150 dark:bg-[#161513]/98 dark:shadow-[0_16px_38px_rgba(0,0,0,0.46)]',
        isPickingMode && !isPickingSelf && canPickAsUpstream
          ? 'cursor-pointer'
          : 'cursor-grab active:cursor-grabbing',
        isWireTargetHovered && isConnecting && isValidDropTarget
          ? 'z-30 border-[#D9381E] ring-2 ring-[#D9381E]/60'
          : isPickingSelf
            ? 'z-25 border-[#D9381E] ring-2 ring-[#D9381E]/35'
            : isPickedUpstream
              ? 'z-25 border-[#19857B] ring-2 ring-[#19857B]/35'
              : selected
                ? 'z-25 border-[#E5A918] ring-2 ring-[#E5A918]/35'
                : isValidDropTarget && isConnecting
                  ? 'z-20 border-[#D9381E] ring-2 ring-[#D9381E]/40'
                  : 'z-15 border-[#E5A918]/38'
      )}
    >
      {pickOverlayBadge}
      {isPickingSelf && (
        <div className="pointer-events-none absolute -top-3 right-3 z-30 inline-flex h-6 items-center gap-1 rounded-full bg-[#D9381E] px-2.5 text-xs font-bold text-white shadow-md">
          <Link2Icon className="size-3" />
          <span>正在添加参考</span>
        </div>
      )}
      <span
        aria-hidden="true"
        className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
      />

      {/* 左输入端 & 右输出端 */}
      <PortHandle
        side="in"
        topPx={portTopPx}
        activeTarget={isConnecting && isValidDropTarget}
        hoveredTarget={isWireTargetHovered && isConnecting && isValidDropTarget}
        title="松开将上游节点接入此生图节点"
        onPointerUp={(e) => onCompleteWireToIn(e, node)}
      />
      <PortHandle
        side="out"
        topPx={portTopPx}
        title="拖线将成图接入下游生图节点"
        onPointerDown={(e) => onStartWireFromOut(e, node)}
      />

      {/* 节点顶条 */}
      <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-border/80 pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <ApertureIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#E5A918]" />
          <EditableNodeTitle
            title={imgNode.title}
            ariaLabel="生图节点标题"
            onCommit={(nextTitle) => onUpdateNode(node.id, { title: nextTitle })}
          />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasMetadata && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label="本次生成记录"
                  title="本次生成记录"
                  className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-[#855B00] dark:hover:text-[#F5C443]"
                >
                  <InfoIcon className="size-3" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="end"
                data-canvas-interactive="true"
                className="w-64 rounded-2xl border border-border bg-popover p-3 text-xs shadow-xl"
              >
                <div className="mb-2 font-bold text-foreground">本次生成记录</div>
                <dl className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">使用画笔</dt>
                    <dd className="truncate font-medium text-foreground">
                      {imgNode.lastProfileName || '默认画笔'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-muted-foreground">参考数量</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {imgNode.lastRefCount ?? 0} 张
                    </dd>
                  </div>
                  {imgNode.lastPromptUsed && (
                    <div className="space-y-1 pt-1">
                      <dt className="text-muted-foreground">画面描述</dt>
                      <dd className="max-h-28 overflow-y-auto rounded-lg border border-border/70 bg-secondary/50 p-2 leading-relaxed text-foreground">
                        {imgNode.lastPromptUsed}
                      </dd>
                    </div>
                  )}
                </dl>
              </PopoverContent>
            </Popover>
          )}
          <button
            type="button"
            aria-label="复制此生图分支"
            title="复制分支"
            onClick={() => onDuplicateNode(node.id)}
            className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <CopyIcon className="size-3" />
          </button>
          <button
            type="button"
            aria-label="删除节点"
            title="删除节点"
            onClick={() => onDeleteNode(node.id)}
            className="flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 上游接入信号条（支持点选连参考 + 缩略预览） */}
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-label={isPickingSelf ? '结束选择参考' : '选择上游参考'}
          onClick={() => onStartPickRefs(node.id)}
          title={isPickingSelf ? '结束选择参考' : '点选画布上的节点快速连线'}
          className={cn(
            'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 text-xs font-semibold transition-colors',
            isPickingSelf
              ? 'border-[#D9381E] bg-[#D9381E] text-white'
              : 'border-border/85 bg-secondary/65 text-foreground hover:border-[#E5A918]/70 hover:text-[#855B00] dark:hover:text-[#F5C443]'
          )}
        >
          {isPickingSelf ? (
            <>
              <CheckIcon className="size-3" />
              <span>完成</span>
            </>
          ) : (
            <>
              <Link2Icon className="size-3" />
              <span>连参考</span>
            </>
          )}
        </button>

        {resolved.previews.length === 0 ? (
          <span className="truncate text-xs text-muted-foreground">
            {resolved.pendingImageNodeCount > 0 ? '上游待生成' : '未接入上游参考'}
          </span>
        ) : (
          <>
            {resolved.previews.slice(0, 4).map((p) =>
              p.thumbUrl && !brokenPreviewIds[p.nodeId] ? (
                <img
                  key={p.nodeId}
                  src={p.thumbUrl}
                  alt={p.label}
                  loading="lazy"
                  decoding="async"
                  title={`已接入：${p.label}`}
                  onError={() =>
                    setBrokenPreviewIds((prev) => ({ ...prev, [p.nodeId]: true }))
                  }
                  className="size-6 rounded-md border border-[#E5A918]/45 object-cover"
                />
              ) : (
                <span
                  key={p.nodeId}
                  title={p.label}
                  className="max-w-[118px] truncate rounded-full border border-[#E5A918]/30 bg-[#E5A918]/10 px-2 py-0.5 text-xs text-[#855B00] dark:text-[#F5C443]"
                >
                  {p.label}
                </span>
              )
            )}
            {resolved.previews.length > 4 && (
              <span className="font-mono text-xs text-muted-foreground">
                +{resolved.previews.length - 4}
              </span>
            )}
            {resolved.pendingImageNodeCount > 0 && (
              <span className="rounded-full border border-border bg-secondary/60 px-1.5 py-0.5 text-xs text-muted-foreground">
                {resolved.pendingImageNodeCount} 路待出图
              </span>
            )}
          </>
        )}
      </div>

      {/* 图像视窗 */}
      <div
        data-impeccable-ignore="nested-cards"
        className="relative overflow-hidden rounded-xl bg-[#EAE5DA] shadow-[inset_0_1px_3px_rgba(20,18,14,0.12)] dark:bg-[#121110] dark:shadow-[inset_0_1px_4px_rgba(0,0,0,0.68)]"
      >
        <MechanicalCameraShutter triggerTick={shutterTick} />
        <VermilionHankoStamp
          stampTick={stampTick}
          label="生成完成"
          sublabel="画布"
          className="right-3 bottom-3 scale-75"
        />

        {imgNode.resultUrl ? (
          <div className="group relative aspect-[4/4.2] w-full overflow-hidden bg-secondary">
            {resultBroken ? (
              <div className="flex size-full flex-col items-center justify-center gap-2 px-3 text-center text-xs text-muted-foreground">
                <ImageOffIcon className="size-6 opacity-60" />
                <span>成品图片加载失败</span>
                <button
                  type="button"
                  onClick={() => {
                    setFailedResultSrc(null)
                    setImgRetryTick((t) => t + 1)
                  }}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground"
                >
                  <RotateCcwIcon className="size-3" />
                  <span>重新加载</span>
                </button>
              </div>
            ) : (
              <img
                key={`${imgNode.resultUrl}-${imgRetryTick}`}
                src={imgNode.resultUrl}
                alt={imgNode.title}
                loading="lazy"
                decoding="async"
                draggable={false}
                onError={() => setFailedResultSrc(imgNode.resultUrl || null)}
                onClick={(e) => {
                  if (isPickingMode || shouldSuppressClick?.()) return
                  e.stopPropagation()
                  onZoomImage(imgNode.resultUrl!, imgNode.title)
                }}
                className={cn(
                  'size-full object-cover',
                  isPickingMode ? 'cursor-pointer' : 'cursor-zoom-in'
                )}
              />
            )}

            {/* 成品操作浮条（平板常显，桌面悬停浮现） */}
            <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1 rounded-full border border-border/60 bg-background/88 px-2 py-1 text-foreground opacity-100 shadow-lg backdrop-blur-md transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 dark:border-white/15 dark:bg-[#161513]/88 dark:text-white">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  title="局部重绘"
                  aria-label="局部重绘"
                  onClick={() => onOpenInpaint(imgNode)}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-full text-[#C42F16] hover:bg-secondary dark:text-[#FF8A75] dark:hover:bg-white/15"
                >
                  <Paintbrush2Icon className="size-3.5" />
                </button>
                <a
                  href={imgNode.resultUrl}
                  download={downloadFileName(imgNode.title || 'canvas-render', imgNode.resultUrl, 'png')}
                  title="下载原图"
                  aria-label="下载原图"
                  className="flex size-7 items-center justify-center rounded-full text-foreground hover:bg-secondary dark:text-white dark:hover:bg-white/15"
                >
                  <DownloadIcon className="size-3.5" />
                </a>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title="更多操作"
                      aria-label="更多操作"
                      className="flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground hover:bg-secondary dark:text-white dark:hover:bg-white/15"
                    >
                      <MoreHorizontalIcon className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    side="top"
                    data-canvas-interactive="true"
                    className="w-40 rounded-xl border border-border bg-popover p-1 shadow-xl"
                  >
                    <DropdownMenuItem
                      onClick={() => onSpawnBranchesFromNode(imgNode)}
                      className="cursor-pointer rounded-lg text-xs"
                    >
                      <GitBranchIcon className="mr-2 size-3.5 text-muted-foreground" />
                      <span>衍生 3 路分支</span>
                    </DropdownMenuItem>
                    {onDecomposeLayersFromNode && (
                      <DropdownMenuItem
                        onClick={() => onDecomposeLayersFromNode(imgNode)}
                        className="cursor-pointer rounded-lg text-xs"
                      >
                        <LayersIcon className="mr-2 size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        <span>拆分图层</span>
                      </DropdownMenuItem>
                    )}
                    {onOpenLayeredSvgFromNode && (
                      <DropdownMenuItem
                        onClick={() => onOpenLayeredSvgFromNode(imgNode)}
                        className="cursor-pointer rounded-lg text-xs"
                      >
                        <TypeIcon className="mr-2 size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                        <span>活字排版</span>
                      </DropdownMenuItem>
                    )}
                    {onSaveImageToVault && (
                      <DropdownMenuItem
                        onClick={() => onSaveImageToVault(imgNode)}
                        className="cursor-pointer rounded-lg text-xs"
                      >
                        <BookmarkPlusIcon className="mr-2 size-3.5 text-muted-foreground" />
                        <span>存为素材</span>
                      </DropdownMenuItem>
                    )}
                    {onSaveImageToCast && (
                      <DropdownMenuItem
                        onClick={() => onSaveImageToCast(imgNode)}
                        className="cursor-pointer rounded-lg text-xs"
                      >
                        <ContactRoundIcon className="mr-2 size-3.5 text-muted-foreground" />
                        <span>存为演员卡</span>
                      </DropdownMenuItem>
                    )}
                    {imgNode.resultJob && (
                      <DropdownMenuItem
                        onClick={() => onPublishJob(imgNode.resultJob!)}
                        className="cursor-pointer rounded-lg text-xs"
                      >
                        <SendIcon className="mr-2 size-3.5 text-muted-foreground" />
                        <span>投稿画廊</span>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild className="cursor-pointer rounded-lg text-xs">
                      <Link to="/character-sheet" search={{ source: imgNode.resultUrl }}>
                        <UsersIcon className="mr-2 size-3.5" />
                        <span>{NAV_ITEM_BY_PATH['/character-sheet']?.title ?? '角色设定'}</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-lg text-xs">
                      <Link to="/group-shot" search={{ source: imgNode.resultUrl }}>
                        <UsersRoundIcon className="mr-2 size-3.5" />
                        <span>{NAV_ITEM_BY_PATH['/group-shot']?.title ?? '多人合影'}</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-lg text-xs">
                      <Link to="/stickers" search={{ source: imgNode.resultUrl }}>
                        <SmileIcon className="mr-2 size-3.5" />
                        <span>{NAV_ITEM_BY_PATH['/stickers']?.title ?? '表情包'}</span>
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="cursor-pointer rounded-lg text-xs">
                      <Link to="/extract" search={{ source: imgNode.resultUrl }}>
                        <ScissorsIcon className="mr-2 size-3.5" />
                        <span>{NAV_ITEM_BY_PATH['/extract']?.title ?? '逆向拆图'}</span>
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <button
                type="button"
                onClick={() => onSpawnImageFromNode(imgNode)}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-[#E5A918] px-2.5 text-xs font-bold text-[#151412] hover:bg-[#F5C443]"
              >
                <GitBranchIcon className="size-3" />
                <span>派生生图</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex min-h-[120px] flex-col items-center justify-center gap-1.5 px-3 py-4 text-center">
            <ImageIcon className="size-6 text-[#855B00]/45 dark:text-[#E5A918]/45" />
            <div className="line-clamp-3 text-xs leading-relaxed text-muted-foreground">
              {resolved.combinedPrompt || '接入上游参考，或在下方直接输入画面描述'}
            </div>
          </div>
        )}

        {/* 生成中 / 排队中进度遮罩 */}
        {isBusy && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-background/88 px-4 text-center text-foreground backdrop-blur-md dark:bg-[#161513]/88 dark:text-white">
            <LoaderCircleIcon className="size-6 animate-spin text-[#855B00] dark:text-[#E5A918]" />
            <div className="text-xs font-bold">
              {imgNode.progressMessage || (imgNode.status === 'queued' ? '排队等待生成…' : '正在绘制成图…')}
            </div>
            <div className="h-1.5 w-full max-w-[200px] overflow-hidden rounded-full bg-foreground/15 dark:bg-white/15">
              <motion.div
                className="h-full w-full origin-left rounded-full bg-gradient-to-r from-[#D9381E] via-[#E5A918] to-[#FDE68A]"
                animate={{ scaleX: Math.max(0.12, (imgNode.progressPercent ?? 18) / 100) }}
                transition={{ duration: 0.3, ease: MOTION_EASE_OUT }}
              />
            </div>
            {imgNode.status === 'queued' ? (
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => onCancelImageNode(imgNode.id)}
                className="cursor-pointer rounded-full border border-border bg-card/90 px-3 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/40 disabled:opacity-50 dark:border-white/25 dark:bg-white/10 dark:text-[#EAE5DA] dark:hover:border-white/50 dark:hover:text-white"
              >
                {isCancelling ? '正在取消…' : '取消排队并退还积分'}
              </button>
            ) : (
              <div className="rounded-full border border-border/70 bg-card/75 px-3 py-0.5 text-xs text-muted-foreground dark:border-white/15 dark:bg-white/8 dark:text-[#D6CEC0]">
                后台继续生成中，刷新页面也不会中断
              </div>
            )}
          </div>
        )}
      </div>

      {imgNode.status === 'failed' && imgNode.errorMessage && (
        <div className="mt-2 rounded-xl border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">
          <div className="flex items-start gap-1.5">
            <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            <span className={cn('min-w-0 flex-1 break-words', !errorExpanded && 'line-clamp-2')}>
              {imgNode.errorMessage}
            </span>
          </div>
          {imgNode.errorMessage.length > 42 && (
            <button
              type="button"
              onClick={() => setErrorExpanded((v) => !v)}
              className="mt-1 cursor-pointer text-xs font-semibold text-destructive underline-offset-2 hover:underline"
            >
              {errorExpanded ? '收起详情' : '查看完整原因'}
            </button>
          )}
        </div>
      )}

      {resolved.truncatedRefCount > 0 && (
        <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2 py-1 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:text-[#F5C443]">
          <AlertCircleIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
          <span>已超 6 张上限，仅前 6 张生效</span>
        </div>
      )}

      {/* 节点局部微调词（支持 @ 引用演员） */}
      <div className="relative mt-2.5">
        <CastMentionPopover
          open={Boolean(activeMention && isAuthenticated)}
          mention={activeMention}
          characters={userCharacters}
          activeIndex={safeMentionIdx}
          expandedCharId={mentionExpandedCharId}
          onActiveIndexChange={setMentionIdx}
          onExpandedCharChange={setMentionExpandedCharId}
          onSelectActor={(char, look) =>
            handleSelectNodeMention(
              imgNode.localPrompt,
              (nextText) => onUpdateNode(node.id, { localPrompt: nextText }),
              char,
              look
            )
          }
          onClose={() => {
            setActiveMention(null)
            setMentionExpandedCharId(null)
          }}
          placement="top"
        />
        <input
          ref={(el) => {
            mentionInputRef.current = el
          }}
          type="text"
          aria-label="补充局部画面描述"
          value={imgNode.localPrompt}
          onCompositionStart={() => {
            isComposingRef.current = true
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false
            syncNodeMention(e.currentTarget.value, e.currentTarget.selectionStart)
          }}
          onChange={(e) => {
            const val = e.target.value
            onUpdateNode(node.id, { localPrompt: val })
            syncNodeMention(val, e.target.selectionStart)
          }}
          onClick={(e) => syncNodeMention(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => {
            window.setTimeout(() => {
              setActiveMention(null)
              setMentionExpandedCharId(null)
            }, 120)
          }}
          onKeyDown={(e) =>
            handleNodeMentionKeyDown(e, imgNode.localPrompt, (nextText) =>
              onUpdateNode(node.id, { localPrompt: nextText })
            )
          }
          placeholder="补充局部描述，支持 @ 引用演员…"
          className="h-9 w-full rounded-xl border border-border/85 bg-secondary/55 px-2.5 text-base text-foreground placeholder:text-muted-foreground focus:border-[#E5A918]/65 focus:outline-none sm:h-8 sm:text-xs dark:bg-[#121110]"
        />
        {boundActors.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {boundActors.map((m) => (
              <span
                key={m.character.id}
                className="inline-flex items-center gap-1 rounded-full border border-[#E5A918]/50 bg-[#E5A918]/12 py-0.5 pr-2 pl-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]"
              >
                <img
                  src={toPrivateThumbUrl(m.imageUrl)}
                  alt={m.character.name}
                  className={cn(
                    'size-4 rounded-full',
                    m.anchorKind === 'sheet'
                      ? 'bg-white object-contain dark:bg-[#1E1D1A]'
                      : 'object-cover object-top'
                  )}
                />
                <span className="max-w-[72px] truncate">@{m.character.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 精密参数选择行（画笔名 + 画幅 + 清晰度 + 画风） */}
      <div className="mt-2 grid grid-cols-[1.32fr_1fr] gap-1.5">
        <select
          aria-label="选择画笔"
          value={activeBrush ? `${activeBrush.providerId}::${activeBrush.profile.profileId}` : ''}
          onChange={(e) => {
            playBrassDialTick()
            const [pid, profId] = e.target.value.split('::')
            const found = brushes.find(
              (b) => b.providerId === pid && b.profile.profileId === profId
            )
            if (found) {
              const non8k = found.profile.resolutions.filter((r) => r.resolution !== '8K')
              const pool = non8k.length > 0 ? non8k : found.profile.resolutions
              const nextRes =
                found.profile.defaultResolution &&
                pool.some((r) => r.resolution === found.profile.defaultResolution)
                  ? found.profile.defaultResolution
                  : pool[0]?.resolution
              onUpdateNode(node.id, {
                providerId: found.providerId,
                profileId: found.profile.profileId,
                resolution: nextRes,
              })
            }
          }}
          className="h-9 w-full truncate rounded-lg border border-border/85 bg-secondary/65 px-2 text-base whitespace-nowrap text-foreground outline-none focus:border-[#E5A918] sm:h-8 sm:text-xs dark:bg-[#1A1916] dark:text-[#FAFAFA]"
        >
          {selectableBrushes.length === 0 ? (
            <option value="" className="dark:bg-[#1A1916] dark:text-[#FAFAFA]">
              {providersLoaded ? '暂无可用画笔' : '画笔加载中…'}
            </option>
          ) : (
            (() => {
              const groups = new Map<ImageProviderId, FlatCanvasBrushOption[]>()
              for (const b of selectableBrushes) {
                const list = groups.get(b.providerId)
                if (list) list.push(b)
                else groups.set(b.providerId, [b])
              }
              return Array.from(groups.entries()).map(([providerId, list]) => (
                <optgroup
                  key={providerId}
                  label={getProviderModelFamilyName(providerId)}
                  className="dark:bg-[#1A1916] dark:text-[#FAFAFA]"
                >
                  {list.map((b) => {
                    const modeSuffix =
                      b.profile.supportsTextToImage === false
                        ? ' · 仅参考转绘'
                        : b.profile.supportsImageToImage === false
                          ? ' · 仅文生图'
                          : ''
                    return (
                      <option
                        key={`${b.providerId}::${b.profile.profileId}`}
                        value={`${b.providerId}::${b.profile.profileId}`}
                        className="dark:bg-[#1A1916] dark:text-[#FAFAFA]"
                      >
                        {(b.profile.displayName || '默认画笔') + modeSuffix}
                      </option>
                    )
                  })}
                </optgroup>
              ))
            })()
          )}
        </select>

        <div className="flex gap-1">
          <select
            aria-label="选择画幅"
            value={imgNode.aspectRatio}
            onChange={(e) => {
              playBrassDialTick()
              onUpdateNode(node.id, { aspectRatio: e.target.value as StudioAspectRatio })
            }}
            className="h-9 min-w-0 flex-1 rounded-lg border border-border/85 bg-secondary/65 px-1.5 font-mono text-base text-foreground outline-none focus:border-[#E5A918] sm:h-8 sm:text-xs dark:bg-[#1A1916] dark:text-[#FAFAFA]"
          >
            {STUDIO_ASPECT_RATIOS.map((r) => (
              <option key={r.id} value={r.id} className="dark:bg-[#1A1916] dark:text-[#FAFAFA]">
                {r.label}
              </option>
            ))}
          </select>

          {activeBrush && visibleResolutions.length > 1 && (
            <select
              aria-label="选择清晰度"
              value={activeResolution || ''}
              onChange={(e) => {
                playBrassDialTick()
                onUpdateNode(node.id, { resolution: e.target.value as StudioResolution })
              }}
              className="h-9 w-[58px] shrink-0 rounded-lg border border-border/85 bg-secondary/65 px-1 font-mono text-base text-[#855B00] outline-none focus:border-[#E5A918] sm:h-8 sm:text-xs dark:bg-[#1A1916] dark:text-[#F5C443]"
            >
              {visibleResolutions.map((res) => (
                <option
                  key={res.resolution}
                  value={res.resolution}
                  className="dark:bg-[#1A1916] dark:text-[#FAFAFA]"
                >
                  {res.resolution}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {stylePresets.length > 0 && (
        <select
          aria-label="选择画风预设"
          value={effectiveStyleValue}
          onChange={(e) => {
            playBrassDialTick()
            onUpdateNode(node.id, { stylePreset: e.target.value })
          }}
          className="mt-1.5 h-9 w-full rounded-lg border border-border/85 bg-secondary/65 px-2 text-base text-foreground outline-none focus:border-[#E5A918] sm:h-8 sm:text-xs dark:bg-[#1A1916] dark:text-[#FAFAFA]"
        >
          <option value="none" className="dark:bg-[#1A1916] dark:text-[#FAFAFA]">
            画风：默认直出
          </option>
          {stylePresets.map((st) => (
            <option key={st.id} value={st.id} className="dark:bg-[#1A1916] dark:text-[#FAFAFA]">
              画风：{st.label}
            </option>
          ))}
        </select>
      )}

      {brushes.length === 0 && providersLoaded && (
        <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2 py-1 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:text-[#F5C443]">
          <AlertCircleIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
          <span>当前暂无可用画笔，请稍后刷新或联系管理员开启画笔</span>
        </div>
      )}

      {activeBrush && effectiveCheckRefCount === 0 && activeBrush.profile.supportsTextToImage === false && (
        <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2 py-1 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:text-[#F5C443]">
          <AlertCircleIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
          <span>该画笔仅支持参考转绘，请连入参考图、@ 演员或更换画笔</span>
        </div>
      )}
      {activeBrush &&
        !activeBrushNeedsStitched &&
        effectiveCheckRefCount > 0 &&
        activeBrush.profile.supportsImageToImage !== false &&
        typeof activeBrush.profile.maxRefImages === 'number' &&
        activeBrush.profile.maxRefImages > 0 &&
        effectiveCheckRefCount > activeBrush.profile.maxRefImages && (
          <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2 py-1 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:text-[#F5C443]">
            <AlertCircleIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
            <span>
              {activeBrush.profile.maxRefImages === 1
                ? `该画笔仅支持 1 张参考图（当前 ${effectiveCheckRefCount} 张），请减少连线或更换画笔`
                : `该画笔最多支持 ${activeBrush.profile.maxRefImages} 张参考图（当前 ${effectiveCheckRefCount} 张），请减少连线或更换画笔`}
            </span>
          </div>
        )}
      {activeBrush && effectiveCheckRefCount > 0 && activeBrush.profile.supportsImageToImage === false && (
        <div className="mt-1.5 flex items-center gap-1.5 rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2 py-1 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:text-[#F5C443]">
          <AlertCircleIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
          <span>
            {canActiveBrushTextFallback
              ? '纯文生图画笔 · 将自动识别参考图内容后生成'
              : '该画笔仅支持纯文生图，请断开图片/演员引用或更换画笔'}
          </span>
        </div>
      )}

      {/* 唯一展示积分费用的主行动生成按钮（仅单选时呈朱砂红，避免多红按钮竞争） */}
      <button
        ref={glintPauseRef}
        type="button"
        disabled={isBusy || brushes.length === 0}
        onClick={handleRunClick}
        className={cn(
          'group relative mt-3 flex h-9.5 w-full cursor-pointer items-center justify-center gap-1.5 overflow-hidden rounded-full text-xs font-bold disabled:cursor-not-allowed disabled:opacity-45',
          isPrimarySelected
            ? 'skin-accent-btn'
            : 'bg-foreground text-background transition-opacity hover:opacity-90'
        )}
      >
        {isPrimarySelected && (
          <span
            aria-hidden="true"
            className="ks-cta-glint pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-transparent via-white/35 to-transparent"
          />
        )}
        {!isAuthenticated ? (
          <LogInIcon className="relative z-10 size-3.5" />
        ) : imgNode.resultUrl ? (
          <RefreshCwIcon className="relative z-10 size-3.5" />
        ) : (
          <CameraIcon className="relative z-10 size-3.5" />
        )}
        <span className="relative z-10">
          {brushes.length === 0
            ? '暂无可用画笔'
            : !isAuthenticated
              ? '登录后生成'
              : insufficientCredits
                ? `积分不足（需 ${creditCost} 积分）`
                : imgNode.status === 'failed'
                  ? creditCost > 0
                    ? `重试 · ${creditCost} 积分`
                    : '重试'
                  : imgNode.resultUrl
                    ? creditCost > 0
                      ? `重新生成 · ${creditCost} 积分`
                      : '重新生成'
                    : creditCost > 0
                      ? `生成图片 · ${creditCost} 积分`
                      : '生成图片'}
        </span>
      </button>
    </div>
  )
})
