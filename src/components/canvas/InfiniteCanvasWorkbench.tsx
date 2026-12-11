import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import {
  ApertureIcon,
  BookmarkPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardPasteIcon,
  CloudIcon,
  CloudOffIcon,
  CombineIcon,
  CopyIcon,
  DownloadIcon,
  FolderPlusIcon,
  GitBranchIcon,
  GridIcon,
  GroupIcon,
  HandIcon,
  HelpCircleIcon,
  ImagePlusIcon,
  ImagesIcon,
  LayersIcon,
  LayoutGridIcon,
  LayoutTemplateIcon,
  Link2Icon,
  LoaderCircleIcon,
  MapIcon,
  Maximize2Icon,
  MinusIcon,
  MoreHorizontalIcon,
  MousePointer2Icon,
  NetworkIcon,
  PencilIcon,
  PlusIcon,
  Redo2Icon,
  SparklesIcon,
  SunIcon,
  Trash2Icon,
  TypeIcon,
  Undo2Icon,
  UngroupIcon,
  UploadIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from 'lucide-react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'

const ImageViewer = lazy(() =>
  import('@/components/common/ImageViewer').then((m) => ({ default: m.ImageViewer }))
)
const PublishToGalleryDialog = lazy(() =>
  import('@/components/gallery/PublishToGalleryDialog').then((m) => ({
    default: m.PublishToGalleryDialog,
  }))
)
const SaveToCharacterDialog = lazy(() =>
  import('@/components/common/SaveToCharacterDialog').then((m) => ({
    default: m.SaveToCharacterDialog,
  }))
)
const CanvasAssetDrawer = lazy(() =>
  import('./CanvasAssetDrawer').then((m) => ({ default: m.CanvasAssetDrawer }))
)
const CanvasInpaintDialog = lazy(() =>
  import('./CanvasInpaintDialog').then((m) => ({ default: m.CanvasInpaintDialog }))
)
const LayeredSvgEditorDialog = lazy(() =>
  import('./LayeredSvgEditorDialog').then((m) => ({ default: m.LayeredSvgEditorDialog }))
)
const CANVAS_ASSET_DRAG_MIME = 'application/x-castdeck-canvas-asset'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  cancelQueuedGenerationApi,
  createUserAssetApi,
  decomposeCanvasLayersApi,
  deleteCloudCanvasProjectApi,
  fetchCloudCanvasProjectsApi,
  fetchCharactersApi,
  fetchGenerationByIdApi,
  saveCloudCanvasProjectApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
  ApiError,
} from '@/lib/apiClient'
import {
  extractMentionedActors,
  recordRecentActorUse,
  toCastReferenceInputs,
} from '@/lib/castMentions'
import { idbGet, idbSet } from '@/lib/idbStorage'
import { toast } from '@/lib/notifications'
import {
  playBrassDialTick,
  playInkStamp,
  playMechanicalSwitch,
  playTypewriterKey,
} from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  getEffectiveProfileCreditCost,
  getEffectiveStyleCatalog,
  getLayerDecomposeCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  type ProviderModelPublicInfo,
  type StudioResolution,
} from '../../../shared/studio'
import type { CostumeItem, GenerationHistoryItem, PortraitItem, PoseItem } from '@/types/gallery'
import type {
  CanvasAssetInsertPayload,
  CanvasDrawerTab,
  CanvasGalleryWorkflowPayload,
} from './CanvasAssetDrawer'
import type { InpaintSubmission } from './CanvasInpaintDialog'
import type { LayeredSvgSourceRef } from './LayeredSvgEditorDialog'
import { CanvasMiniMap } from './CanvasMiniMap'
import {
  CanvasNodeCard,
  pickDefaultCanvasBrush,
  type FlatCanvasBrushOption,
} from './CanvasNodeCard'
import {
  ATMOS_PRESETS,
  autoLayoutCanvas,
  buildBezierPath,
  buildGroupMemberMap,
  buildWorkflowTemplateProject,
  CANVAS_PROJECTS_IDB_KEY,
  CANVAS_WORKFLOW_TEMPLATES,
  cloneNodesSubset,
  compactResultJobForStorage,
  createAssetNodeFromExternal,
  createBlankProject,
  createGroupNode,
  createImageNode,
  createStarterProject,
  createTextNode,
  findNonOverlappingPosition,
  getBezierMidpoint,
  getGroupMemberIds,
  getNodeDimensions,
  getPortCoords,
  makeId,
  OPTICS_PRESETS,
  parseAndValidateCanvasProjectJson,
  resolveUpstreamInputs,
  sanitizeProjectForStorage,
  wouldCreateCycle,
  type CanvasWorkflowTemplateId,
} from './canvasEngine'
import type {
  CanvasAssetNode,
  CanvasBgPattern,
  CanvasEdge,
  CanvasGroupNode,
  CanvasHistorySnapshot,
  CanvasImageNode,
  CanvasNode,
  CanvasProject,
  CanvasTextNode,
  CanvasWorkspaceStore,
} from './types'

const BG_CYCLE: Array<{ id: CanvasBgPattern; label: string }> = [
  { id: 'dots', label: '点阵' },
  { id: 'grid', label: '网格' },
  { id: 'blank', label: '纯纸' },
]

function getCleanProjectContentFingerprint(clean: CanvasProject): string {
  return JSON.stringify({
    id: clean.id,
    name: clean.name,
    bgPattern: clean.bgPattern,
    nodes: clean.nodes,
    edges: clean.edges,
  })
}

function getProjectContentFingerprint(project: CanvasProject): string {
  return getCleanProjectContentFingerprint(sanitizeProjectForStorage(project))
}

interface EdgeGeometryItem {
  edge: CanvasEdge
  from: CanvasNode
  d: string
  mid: { x: number; y: number }
  muted: boolean
}

const CanvasEdgeLayer = memo(function CanvasEdgeLayer({
  edgeGeometries,
  wiringDraft,
  wiringDraftPathRef,
  onCutEdge,
}: {
  edgeGeometries: EdgeGeometryItem[]
  wiringDraft: { fromId: string; x1: number; y1: number; x2: number; y2: number } | null
  wiringDraftPathRef: RefObject<SVGPathElement | null>
  onCutEdge: (edgeId: string) => void
}) {
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)

  return (
    <>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 h-[4000px] w-[4000px] overflow-visible"
      >
        <defs>
          <linearGradient id="v2-cable-gold" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#E5A918" />
            <stop offset="52%" stopColor="#D9381E" />
            <stop offset="100%" stopColor="#F5C443" />
          </linearGradient>
          <linearGradient id="v2-cable-jade" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#19857B" />
            <stop offset="100%" stopColor="#E5A918" />
          </linearGradient>
        </defs>

        {edgeGeometries.map(({ edge, from, d, muted }) => {
          const hovered = hoveredEdgeId === edge.id
          return (
            <g key={edge.id} data-canvas-edge-group={edge.id}>
              <path
                data-canvas-edge-path={edge.id}
                d={d}
                fill="none"
                stroke="rgba(16,14,10,0.18)"
                strokeWidth={hovered ? 7 : 5}
                strokeLinecap="round"
              />
              <path
                data-canvas-edge-path={edge.id}
                d={d}
                fill="none"
                stroke={
                  muted
                    ? 'rgba(130,124,114,0.38)'
                    : from.kind === 'asset'
                      ? 'url(#v2-cable-jade)'
                      : 'url(#v2-cable-gold)'
                }
                strokeWidth={hovered ? 3.6 : 2.6}
                strokeDasharray={muted ? '6 6' : undefined}
                strokeLinecap="round"
              />
              <path
                data-canvas-edge-path={edge.id}
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={18}
                strokeLinecap="round"
                style={{ pointerEvents: 'stroke' }}
                onPointerEnter={(e) => {
                  if (e.pointerType === 'mouse') setHoveredEdgeId(edge.id)
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === 'mouse') {
                    setHoveredEdgeId((curr) => (curr === edge.id ? null : curr))
                  }
                }}
              />
            </g>
          )
        })}

        {wiringDraft && (
          <path
            ref={wiringDraftPathRef}
            d={buildBezierPath(wiringDraft.x1, wiringDraft.y1, wiringDraft.x2, wiringDraft.y2)}
            fill="none"
            stroke="#F5C443"
            strokeWidth={3}
            strokeDasharray="7 5"
            strokeLinecap="round"
          />
        )}
      </svg>

      {edgeGeometries.map(({ edge, mid }) => {
        const isEdgeHovered = hoveredEdgeId === edge.id
        return (
          <button
            key={`cut-${edge.id}`}
            type="button"
            data-canvas-interactive="true"
            data-canvas-edge-cut={edge.id}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') setHoveredEdgeId(edge.id)
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') {
                setHoveredEdgeId((curr) => (curr === edge.id ? null : curr))
              }
            }}
            onClick={(e) => {
              e.stopPropagation()
              onCutEdge(edge.id)
            }}
            title="断开连线"
            aria-label="断开连线"
            style={{
              transform: `translate3d(${mid.x - 12}px, ${mid.y - 12}px, 0)`,
            }}
            className={cn(
              "absolute top-0 left-0 z-15 flex size-6 cursor-pointer items-center justify-center rounded-full border shadow-sm transition-[scale,opacity,background-color,border-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-2.5 before:content-[''] active:scale-95",
              isEdgeHovered
                ? 'scale-110 border-[#D9381E] bg-[#D9381E] text-white opacity-100'
                : 'border-border/90 bg-card/95 text-muted-foreground opacity-85 hover:scale-110 hover:border-[#D9381E] hover:bg-[#D9381E] hover:text-white hover:opacity-100 [@media(hover:hover)]:opacity-30'
            )}
          >
            <XIcon className="size-3" />
          </button>
        )
      })}
    </>
  )
})

function getStarterShapeFingerprint(project: CanvasProject): string {
  const clean = sanitizeProjectForStorage(project)
  return JSON.stringify({
    name: clean.name,
    bgPattern: clean.bgPattern,
    nodes: clean.nodes,
    edges: clean.edges,
  })
}

function getNextCanvasName(projects: CanvasProject[]): string {
  let maxNum = 0
  for (const p of projects) {
    const m = p.name.match(/^创作画布\s*(\d+)$/)
    if (m) {
      const num = Number.parseInt(m[1], 10)
      if (Number.isFinite(num) && num > maxNum) maxNum = num
    }
  }
  return `创作画布 ${maxNum + 1}`
}

function mergeLiveImageStateOnRestore(
  restoredNodes: CanvasNode[],
  currentNodes: CanvasNode[]
): CanvasNode[] {
  const liveImageMap = new Map<string, CanvasImageNode>()
  for (const n of currentNodes) {
    if (n.kind === 'image') liveImageMap.set(n.id, n)
  }
  return restoredNodes.map((n) => {
    if (n.kind !== 'image') return n
    const live = liveImageMap.get(n.id)
    if (!live) return n
    return {
      ...n,
      status: live.status,
      jobId: live.jobId,
      progressPercent: live.progressPercent,
      progressMessage: live.progressMessage,
      errorMessage: live.errorMessage,
      resultUrl: live.resultUrl,
      resultR2Key: live.resultR2Key,
      resultJob: live.resultJob,
      lastPromptUsed: live.lastPromptUsed,
      lastProfileName: live.lastProfileName,
      lastRefCount: live.lastRefCount,
    }
  })
}

export function InfiniteCanvasWorkbench({
  initialSourceUrl,
  initialSourceLabel,
}: {
  initialSourceUrl?: string
  initialSourceLabel?: string
} = {}) {
  const prefersReduced = useReducedMotion()
  const qc = useQueryClient()
  const { user, bootstrapLoaded, providersLoaded, providers, platform, history } =
    useStudioShallow((s) => ({
      user: s.user,
      bootstrapLoaded: s.bootstrapLoaded,
      providersLoaded: s.providersLoaded,
      providers: s.providers,
      platform: s.platform,
      history: s.history,
    }))
  const { openAuthModal, openAccountModal, refreshBootstrap, refreshHistory } = useStudioActions()
  const guestBlobUrlsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    const blobSet = guestBlobUrlsRef.current
    return () => {
      for (const url of blobSet) {
        try {
          URL.revokeObjectURL(url)
        } catch {}
      }
      blobSet.clear()
    }
  }, [])

  const userCharactersQuery = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    enabled: Boolean(user),
    staleTime: 30_000,
    queryFn: () => fetchCharactersApi(),
  })
  const userCharacters = useMemo(
    () => userCharactersQuery.data?.characters ?? [],
    [userCharactersQuery.data?.characters]
  )

  const starter = useMemo(() => createStarterProject('创作画布 1'), [])
  const starterShapeFingerprint = useMemo(
    () => getStarterShapeFingerprint(starter),
    [starter]
  )
  const [projects, setProjects] = useState<CanvasProject[]>([starter])
  const [activeProjectId, setActiveProjectId] = useState<string>(starter.id)
  const [hydrated, setHydrated] = useState(false)
  const [cloudInitialSettled, setCloudInitialSettled] = useState(false)
  const [cloudSyncState, setCloudSyncState] = useState<'local' | 'syncing' | 'synced' | 'error'>(
    'local'
  )
  const effectiveCloudSyncState: 'local' | 'syncing' | 'synced' | 'error' = user?.id
    ? cloudSyncState
    : 'local'
  const cloudLoadedUserRef = useRef<string | null>(null)
  const lastCloudFingerprintByIdRef = useRef<Map<string, string>>(new Map())
  const dirtyProjectIdsRef = useRef<Set<string>>(new Set())
  const lastSyncErrorMsgRef = useRef<string>('')
  const projectsRef = useRef<CanvasProject[]>(projects)
  const activeProjectIdRef = useRef<string>(activeProjectId)

  useEffect(() => {
    projectsRef.current = projects
  }, [projects])

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId
  }, [activeProjectId])

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  )

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [toolMode, setToolMode] = useState<'pan' | 'select'>('pan')
  const [spacePanActive, setSpacePanActive] = useState(false)
  const [pickingTargetId, setPickingTargetId] = useState<string | null>(null)
  const [minimapOpen, setMinimapOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerRequestedTab, setDrawerRequestedTab] = useState<{
    tab: CanvasDrawerTab
    seq: number
  } | null>(null)
  const autoConnectNextUploadRef = useRef(false)
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 760 })
  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)
  const [inpaintNode, setInpaintNode] = useState<CanvasImageNode | null>(null)
  const [pendingDecompose, setPendingDecompose] = useState<{
    node: CanvasImageNode | CanvasAssetNode
    imageUrl: string
    r2Key?: string
  } | null>(null)
  const [decomposingLayers, setDecomposingLayers] = useState(false)
  const [svgDialog, setSvgDialog] = useState<{
    open: boolean
    sourceRef: LayeredSvgSourceRef | null
    fromNodeId?: string
  }>({ open: false, sourceRef: null })
  const reopenInpaintNodeIdRef = useRef<string | null>(null)
  const [cancellingNodeIds, setCancellingNodeIds] = useState<Set<string>>(() => new Set())
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [renameDialogOpen, setRenameDialogOpen] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [contextMenu, setContextMenu] = useState<{
    screenX: number
    screenY: number
    worldX: number
    worldY: number
    targetNodeId?: string
  } | null>(null)
  const marqueeRectRef = useRef<{
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const marqueeOverlayRef = useRef<HTMLDivElement | null>(null)
  const wiringDraftPathRef = useRef<SVGPathElement | null>(null)
  const viewportRectRef = useRef<DOMRect | null>(null)
  const pendingNodeDragDeltaRef = useRef<{ dx: number; dy: number } | null>(null)
  const pendingGroupResizeRef = useRef<{ groupId: string; width: number; height: number } | null>(
    null
  )
  const [contentVersion, setContentVersion] = useState(0)
  const [wiringDraft, setWiringDraft] = useState<{
    fromId: string
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const wiringDraftRef = useRef(wiringDraft)
  useEffect(() => {
    wiringDraftRef.current = wiringDraft
  }, [wiringDraft])
  const [hoveredWireTargetId, setHoveredWireTargetId] = useState<string | null>(null)
  const [isDraggingFileOver, setIsDraggingFileOver] = useState(false)
  const fileDragDepthRef = useRef(0)

  // 真实节点 DOM 高度测量（ResizeObserver）
  const nodeHeightsRef = useRef<Map<string, number>>(new Map())
  const nodeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map())
  const nodeResizeObserverRef = useRef<ResizeObserver | null>(null)
  const measureFlushRafRef = useRef<number | null>(null)
  const [measuredHeights, setMeasuredHeights] = useState<Map<string, number>>(() => new Map())

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const el = entry.target as HTMLElement
        const id = el.dataset.canvasNodeId
        if (!id) continue
        const boxHeight = entry.borderBoxSize?.[0]?.blockSize
        const h = Math.round(
          typeof boxHeight === 'number' && boxHeight > 0
            ? boxHeight
            : entry.contentRect.height > 0
              ? entry.contentRect.height
              : el.offsetHeight
        )
        if (h <= 0) continue
        const prev = nodeHeightsRef.current.get(id)
        if (prev === undefined || Math.abs(prev - h) >= 2) {
          nodeHeightsRef.current.set(id, h)
          changed = true
        }
      }
      if (changed && measureFlushRafRef.current === null) {
        measureFlushRafRef.current = requestAnimationFrame(() => {
          measureFlushRafRef.current = null
          setMeasuredHeights(new Map(nodeHeightsRef.current))
        })
      }
    })
    nodeResizeObserverRef.current = observer
    for (const el of nodeElMapRef.current.values()) {
      observer.observe(el)
    }
    return () => {
      observer.disconnect()
      nodeResizeObserverRef.current = null
      if (measureFlushRafRef.current !== null) {
        cancelAnimationFrame(measureFlushRafRef.current)
        measureFlushRafRef.current = null
      }
    }
  }, [])

  const registerNodeEl = useCallback((nodeId: string, el: HTMLDivElement | null) => {
    const prevEl = nodeElMapRef.current.get(nodeId)
    if (prevEl === el) return
    if (prevEl) {
      nodeResizeObserverRef.current?.unobserve(prevEl)
      nodeElMapRef.current.delete(nodeId)
    }
    if (el) {
      el.dataset.canvasNodeId = nodeId
      nodeElMapRef.current.set(nodeId, el)
      nodeResizeObserverRef.current?.observe(el)
    }
  }, [])

  // 撤销 / 重做历史栈与画布内剪贴板
  const undoStackRef = useRef<CanvasHistorySnapshot[]>([])
  const redoStackRef = useRef<CanvasHistorySnapshot[]>([])
  const clipboardRef = useRef<{
    nodes: CanvasNode[]
    edges: CanvasEdge[]
    markerText: string
    copiedAt: number
    markerSynced: boolean
  } | null>(null)
  const [hasClipboard, setHasClipboard] = useState(false)
  const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 })

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    })
  }, [])

  const clearHistory = useCallback(() => {
    undoStackRef.current = []
    redoStackRef.current = []
    syncHistoryCounts()
  }, [syncHistoryCounts])

  // 正在运行中的生图 AbortControllers（支持多分支并行生图与独立取消）
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map())
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const worldRef = useRef<HTMLDivElement | null>(null)
  const pendingPanRef = useRef<{ x: number; y: number } | null>(null)
  const dragMoveRafRef = useRef<number | null>(null)
  const pendingPointerPosRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const suppressClickUntilRef = useRef<number>(0)
  const touchPointersRef = useRef<Map<number, { clientX: number; clientY: number }>>(new Map())
  const pinchStateRef = useRef<{
    startDist: number
    startZoom: number
    midWorldX: number
    midWorldY: number
    latestZoom: number
    latestPan: { x: number; y: number }
  } | null>(null)
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null)
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null)
  const initialSourceAppliedRef = useRef<string | null>(null)

  const dragRef = useRef<
    | {
        mode: 'pan'
        startClientX: number
        startClientY: number
        originPanX: number
        originPanY: number
      }
    | {
        mode: 'nodes'
        startClientX: number
        startClientY: number
        origins: Map<string, { x: number; y: number }>
        moved: boolean
      }
    | {
        mode: 'resize-group'
        groupId: string
        startClientX: number
        startClientY: number
        originW: number
        originH: number
        moved: boolean
      }
    | {
        mode: 'marquee'
        startClientX: number
        startClientY: number
        rectLeft: number
        rectTop: number
      }
    | null
  >(null)

  // 从 IndexedDB 恢复多项目画布状态（等 bootstrapLoaded 就绪并校验 ownerUserId，防止跨账号泄露或误上传）
  const idbHydrationStartedRef = useRef(false)
  useEffect(() => {
    if (!bootstrapLoaded || idbHydrationStartedRef.current) return
    idbHydrationStartedRef.current = true
    let alive = true
    const currentUid = user?.id ?? null
    void idbGet<CanvasWorkspaceStore>(CANVAS_PROJECTS_IDB_KEY).then((saved) => {
      if (!alive) return
      const ownerMismatch = Boolean(saved?.ownerUserId && saved.ownerUserId !== currentUid)
      if (ownerMismatch) {
        const fresh = createStarterProject()
        setProjects([fresh])
        setActiveProjectId(fresh.id)
        void idbSet(CANVAS_PROJECTS_IDB_KEY, {
          version: 2,
          ownerUserId: currentUid,
          activeProjectId: fresh.id,
          projects: [sanitizeProjectForStorage(fresh)],
        })
      } else if (
        saved &&
        saved.version === 2 &&
        Array.isArray(saved.projects) &&
        saved.projects.length > 0
      ) {
        const cleanedProjects = saved.projects.map((proj) => {
          const validNodes = proj.nodes.filter(
            (n) =>
              !(
                n.kind === 'asset' &&
                !n.r2Key &&
                (n.thumbUrl.startsWith('blob:') || n.fullUrl.startsWith('blob:'))
              )
          )
          const validIds = new Set(validNodes.map((n) => n.id))
          return {
            ...proj,
            nodes: validNodes,
            edges: proj.edges.filter((e) => validIds.has(e.fromId) && validIds.has(e.toId)),
          }
        })
        setProjects(cleanedProjects)
        setActiveProjectId(
          cleanedProjects.some((p) => p.id === saved.activeProjectId)
            ? saved.activeProjectId
            : cleanedProjects[0].id
        )
      }
      setHydrated(true)
    })
    return () => {
      alive = false
    }
  }, [bootstrapLoaded, user?.id])

  // 防抖写入 IndexedDB（仅在内容版本或活跃项目变更后写入，避免纯平移/缩放反复全量序列化所有画布）
  useEffect(() => {
    if (!hydrated) return
    const timer = window.setTimeout(() => {
      const payload: CanvasWorkspaceStore = {
        version: 2,
        ownerUserId: user?.id ?? null,
        activeProjectId,
        projects: projectsRef.current.map(sanitizeProjectForStorage),
      }
      void idbSet(CANVAS_PROJECTS_IDB_KEY, payload)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [contentVersion, activeProjectId, hydrated, user?.id])

  const flushProjectToCloud = useCallback(
    async (
      projectId: string,
      opts?: { showSuccessToast?: boolean; forceErrorToast?: boolean }
    ) => {
      if (!user?.id) return
      const target = projectsRef.current.find((p) => p.id === projectId)
      if (!target) return
      const clean = sanitizeProjectForStorage(target)
      const fp = getCleanProjectContentFingerprint(clean)
      if (!opts?.showSuccessToast && lastCloudFingerprintByIdRef.current.get(projectId) === fp) {
        dirtyProjectIdsRef.current.delete(projectId)
        return
      }
      setCloudSyncState('syncing')
      try {
        await saveCloudCanvasProjectApi(clean)
        lastCloudFingerprintByIdRef.current.set(projectId, fp)
        dirtyProjectIdsRef.current.delete(projectId)
        lastSyncErrorMsgRef.current = ''
        setCloudSyncState('synced')
        if (opts?.showSuccessToast) {
          toast.success('已将当前画布同步至云端')
        }
      } catch (err) {
        setCloudSyncState('error')
        const msg = err instanceof Error ? err.message : '云端同步失败，请稍后重试'
        const isLimitErr = err instanceof ApiError && (err.status === 400 || err.status === 413)
        if (opts?.forceErrorToast || (isLimitErr && lastSyncErrorMsgRef.current !== msg)) {
          lastSyncErrorMsgRef.current = msg
          toast.error(msg)
        }
      }
    },
    [user?.id]
  )

  // 退出登录或切换账号时清空上个账号的本地画布与 IDB，防止私图与项目跨号串号上传
  const prevCanvasUserIdRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!hydrated || !bootstrapLoaded) return
    const nextUid = user?.id ?? null
    const prevUid = prevCanvasUserIdRef.current
    prevCanvasUserIdRef.current = nextUid
    if (prevUid !== undefined && prevUid !== null && prevUid !== nextUid) {
      for (const ctrl of abortControllersRef.current.values()) ctrl.abort()
      abortControllersRef.current.clear()
      lastCloudFingerprintByIdRef.current.clear()
      dirtyProjectIdsRef.current.clear()
      undoStackRef.current = []
      redoStackRef.current = []
      syncHistoryCounts()
      const fresh = createStarterProject()
      setProjects([fresh])
      setActiveProjectId(fresh.id)
      setSelectedIds(new Set())
      setInpaintNode(null)
      setPendingDecompose(null)
      setSvgDialog({ open: false, sourceRef: null })
      void idbSet(CANVAS_PROJECTS_IDB_KEY, {
        version: 2,
        ownerUserId: nextUid,
        activeProjectId: fresh.id,
        projects: [sanitizeProjectForStorage(fresh)],
      })
    }
  }, [hydrated, bootstrapLoaded, user?.id, syncHistoryCounts])

  // 登录后自动从 D1 拉取并合并云端画布项目（仅当引导画布未被编辑时自动切到云端首个画布）
  useEffect(() => {
    if (!hydrated || !bootstrapLoaded) return
    if (!user?.id) {
      cloudLoadedUserRef.current = null
      setCloudInitialSettled(true)
      return
    }
    if (cloudLoadedUserRef.current === user.id) return
    cloudLoadedUserRef.current = user.id
    setCloudInitialSettled(false)

    let alive = true
    void Promise.resolve()
      .then(() => {
        if (alive) setCloudSyncState('syncing')
        return fetchCloudCanvasProjectsApi()
      })
      .then((res) => {
        if (!alive) return
        const cloudProjects = (res.projects || []) as unknown as CanvasProject[]
        for (const cp of cloudProjects) {
          lastCloudFingerprintByIdRef.current.set(cp.id, getProjectContentFingerprint(cp))
        }

        const currLocal = projectsRef.current
        const currId = activeProjectIdRef.current
        const currStarter = currLocal.find((p) => p.id === starter.id)
        const isStarterUntouched = Boolean(
          currId === starter.id &&
            currStarter &&
            getStarterShapeFingerprint(currStarter) === starterShapeFingerprint
        )

        if (cloudProjects.length > 0) {
          setProjects((localProjects) => {
            const merged = new Map<string, CanvasProject>()
            for (const lp of localProjects) {
              // 仅在默认引导画布完全未修改时丢弃它，避免每次登录堆出多余空白模板
              if (isStarterUntouched && lp.id === starter.id) continue
              merged.set(lp.id, lp)
            }
            for (const cp of cloudProjects) {
              const existing = merged.get(cp.id)
              if (!existing || cp.updatedAt >= existing.updatedAt) {
                merged.set(cp.id, cp)
              }
            }
            return Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt)
          })
          if (isStarterUntouched) {
            setActiveProjectId(cloudProjects[0].id)
          }
        }
        setCloudSyncState('synced')
      })
      .catch(() => {
        if (!alive) return
        setCloudSyncState('error')
      })
      .finally(() => {
        if (alive) setCloudInitialSettled(true)
      })

    return () => {
      alive = false
    }
  }, [hydrated, bootstrapLoaded, user?.id, starter.id, starterShapeFingerprint])

  // 仅在画布内容（非纯 pan/zoom）发生变动后自动防抖推送当前活跃画布至 Cloudflare D1
  useEffect(() => {
    if (!hydrated || !user?.id || !cloudInitialSettled || contentVersion === 0) return
    const projId = activeProject.id
    const timer = window.setTimeout(() => {
      const target = projectsRef.current.find((p) => p.id === projId)
      if (!target) return
      const isUntouchedStarter =
        projId === starter.id &&
        getStarterShapeFingerprint(target) === starterShapeFingerprint
      if (isUntouchedStarter) return
      const fp = getProjectContentFingerprint(target)
      if (lastCloudFingerprintByIdRef.current.get(projId) === fp) {
        dirtyProjectIdsRef.current.delete(projId)
        return
      }
      dirtyProjectIdsRef.current.add(projId)
      void flushProjectToCloud(projId)
    }, 950)
    return () => window.clearTimeout(timer)
  }, [
    hydrated,
    user?.id,
    cloudInitialSettled,
    contentVersion,
    activeProject.id,
    starter.id,
    starterShapeFingerprint,
    flushProjectToCloud,
  ])

  const handleManualCloudSync = async () => {
    if (!user) {
      openAuthModal('login')
      toast.info('登录后即可开启画布项目跨设备云端同步')
      return
    }
    await flushProjectToCloud(activeProject.id, {
      showSuccessToast: true,
      forceErrorToast: true,
    })
  }

  // 监听视口尺寸并缓存 DOMRect（避免滚轮缩放、捏合与拖线每帧同步调用 getBoundingClientRect）
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => {
      viewportRectRef.current = el.getBoundingClientRect()
      setViewportSize({
        width: el.clientWidth || 1280,
        height: el.clientHeight || 760,
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    const onWindowLayout = () => {
      viewportRectRef.current = el.getBoundingClientRect()
    }
    window.addEventListener('resize', onWindowLayout, { passive: true })
    window.addEventListener('scroll', onWindowLayout, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onWindowLayout)
      window.removeEventListener('scroll', onWindowLayout)
    }
  }, [])

  // 卸载时中止所有正在进行的生图流
  useEffect(() => {
    const controllers = abortControllersRef.current
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort()
      controllers.clear()
    }
  }, [])

  // 扁平化可用画笔列表（仅展示管理员配置的画笔名称，严禁暴露画师名）
  const availableBrushes = useMemo<FlatCanvasBrushOption[]>(() => {
    const list: FlatCanvasBrushOption[] = []
    for (const provider of providers) {
      if (!provider.enabled || !provider.configured) continue
      for (const profile of provider.models) {
        if (!profile.enabled || !profile.configured) continue
        list.push({ providerId: provider.providerId, profile })
      }
    }
    return list
  }, [providers])

  const stylePresets = useMemo(() => getEffectiveStyleCatalog(platform), [platform])

  const updateActiveProject = useCallback(
    (
      updater: (prev: CanvasProject) => CanvasProject,
      recordHistory = false,
      viewportOnly = false
    ) => {
      const currentProj = projectsRef.current.find((p) => p.id === activeProject.id)
      if (!currentProj) return
      if (recordHistory) {
        undoStackRef.current.push({
          nodes: currentProj.nodes,
          edges: currentProj.edges,
        })
        if (undoStackRef.current.length > 40) undoStackRef.current.shift()
        redoStackRef.current = []
        syncHistoryCounts()
      }
      if (!viewportOnly) {
        dirtyProjectIdsRef.current.add(activeProject.id)
        setContentVersion((v) => v + 1)
      }
      setProjects((list) =>
        list.map((proj) =>
          proj.id === activeProject.id
            ? { ...updater(proj), updatedAt: viewportOnly ? proj.updatedAt : Date.now() }
            : proj
        )
      )
    },
    [activeProject.id, syncHistoryCounts]
  )

  const updateProjectNodeById = useCallback(
    (projectId: string, nodeId: string, patch: Partial<CanvasNode>) => {
      dirtyProjectIdsRef.current.add(projectId)
      setContentVersion((v) => v + 1)
      setProjects((list) =>
        list.map((proj) => {
          if (proj.id !== projectId) return proj
          return {
            ...proj,
            nodes: proj.nodes.map((n) => (n.id === nodeId ? ({ ...n, ...patch } as CanvasNode) : n)),
            updatedAt: Date.now(),
          }
        })
      )
    },
    []
  )

  const handleUndo = useCallback(() => {
    const snap = undoStackRef.current.pop()
    if (!snap) return
    const currentProj = projectsRef.current.find((p) => p.id === activeProject.id)
    if (currentProj) {
      redoStackRef.current.push({ nodes: currentProj.nodes, edges: currentProj.edges })
    }
    playMechanicalSwitch(0.92)
    dirtyProjectIdsRef.current.add(activeProject.id)
    setContentVersion((v) => v + 1)
    setProjects((list) =>
      list.map((proj) =>
        proj.id === activeProject.id
          ? {
              ...proj,
              nodes: mergeLiveImageStateOnRestore(snap.nodes, proj.nodes),
              edges: snap.edges,
              updatedAt: Date.now(),
            }
          : proj
      )
    )
    syncHistoryCounts()
  }, [activeProject.id, syncHistoryCounts])

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop()
    if (!snap) return
    const currentProj = projectsRef.current.find((p) => p.id === activeProject.id)
    if (currentProj) {
      undoStackRef.current.push({ nodes: currentProj.nodes, edges: currentProj.edges })
    }
    playMechanicalSwitch(1.06)
    dirtyProjectIdsRef.current.add(activeProject.id)
    setContentVersion((v) => v + 1)
    setProjects((list) =>
      list.map((proj) =>
        proj.id === activeProject.id
          ? {
              ...proj,
              nodes: mergeLiveImageStateOnRestore(snap.nodes, proj.nodes),
              edges: snap.edges,
              updatedAt: Date.now(),
            }
          : proj
      )
    )
    syncHistoryCounts()
  }, [activeProject.id, syncHistoryCounts])

  const getViewportWorldCenter = useCallback(() => {
    return {
      x: Math.round((viewportSize.width / 2 - activeProject.pan.x) / activeProject.zoom),
      y: Math.round((viewportSize.height / 2 - activeProject.pan.y) / activeProject.zoom),
    }
  }, [activeProject.pan, activeProject.zoom, viewportSize])

  const handleGroupSelected = useCallback(() => {
    const picked = activeProject.nodes.filter(
      (n) => selectedIds.has(n.id) && n.kind !== 'group'
    )
    if (picked.length < 2) {
      toast.info(`请先框选或按住 Shift 点选至少 2 个节点后再编组（${formatShortcut('G')}）`)
      return
    }
    playInkStamp()
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of picked) {
      const dims = getNodeDimensions(n, measuredHeights)
      minX = Math.min(minX, n.x)
      minY = Math.min(minY, n.y)
      maxX = Math.max(maxX, n.x + dims.width)
      maxY = Math.max(maxY, n.y + dims.height)
    }
    const padX = 28
    const padTop = 56
    const padBottom = 32
    const group = createGroupNode(
      minX - padX,
      minY - padTop,
      maxX - minX + padX * 2,
      maxY - minY + padTop + padBottom,
      '素材编组'
    )
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [group, ...p.nodes],
      }),
      true
    )
    setSelectedIds(new Set([group.id]))
    toast.success('已创建编组，拖出编组右端即可打包连线')
  }, [activeProject.nodes, measuredHeights, selectedIds, updateActiveProject])

  const handleDeleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return
    playMechanicalSwitch(0.86)
    for (const id of selectedIds) {
      const ctrl = abortControllersRef.current.get(id)
      if (ctrl) {
        ctrl.abort()
        abortControllersRef.current.delete(id)
      }
    }
    if (pickingTargetId && selectedIds.has(pickingTargetId)) {
      setPickingTargetId(null)
    }
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: p.nodes.filter((n) => !selectedIds.has(n.id)),
        edges: p.edges.filter(
          (edge) => !selectedIds.has(edge.fromId) && !selectedIds.has(edge.toId)
        ),
      }),
      true
    )
    setSelectedIds(new Set())
  }, [pickingTargetId, selectedIds, updateActiveProject])

  const handleCopySelected = useCallback(
    (clipboardEvent?: ClipboardEvent) => {
      if (selectedIds.size === 0) return
      const pickedNodes = activeProject.nodes.filter((n) => selectedIds.has(n.id))
      if (pickedNodes.length === 0) return
      const pickedEdges = activeProject.edges.filter(
        (e) => selectedIds.has(e.fromId) && selectedIds.has(e.toId)
      )
      const markerText =
        pickedNodes
          .map((n) => (n.kind === 'text' && n.text.trim() ? n.text.trim() : n.title))
          .join('\n') || `[画布节点] ${pickedNodes.length} 项`

      let markerSynced = false
      if (clipboardEvent?.clipboardData) {
        clipboardEvent.preventDefault()
        clipboardEvent.clipboardData.setData('text/plain', markerText)
        markerSynced = true
      }

      const clipEntry = {
        nodes: pickedNodes,
        edges: pickedEdges,
        markerText,
        copiedAt: Date.now(),
        markerSynced,
      }
      clipboardRef.current = clipEntry
      setHasClipboard(true)

      if (!markerSynced && navigator.clipboard?.writeText) {
        void navigator.clipboard
          .writeText(markerText)
          .then(() => {
            if (clipboardRef.current === clipEntry) {
              clipEntry.markerSynced = true
            }
          })
          .catch(() => {})
      }
      toast.success(`已复制 ${pickedNodes.length} 个节点`)
    },
    [activeProject.edges, activeProject.nodes, selectedIds]
  )

  const handlePasteClipboard = useCallback(
    (anchorWorld?: { x: number; y: number }) => {
      const clip = clipboardRef.current
      if (!clip || clip.nodes.length === 0) return false
      let offsetX = 48
      let offsetY = 48
      if (anchorWorld) {
        const minX = Math.min(...clip.nodes.map((n) => n.x))
        const minY = Math.min(...clip.nodes.map((n) => n.y))
        offsetX = anchorWorld.x - minX
        offsetY = anchorWorld.y - minY
      }
      const { nodes: clonedNodes, edges: clonedEdges } = cloneNodesSubset(
        clip.nodes,
        clip.edges,
        offsetX,
        offsetY
      )
      playTypewriterKey()
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: [...p.nodes, ...clonedNodes],
          edges: [...p.edges, ...clonedEdges],
        }),
        true
      )
      setSelectedIds(new Set(clonedNodes.map((n) => n.id)))
      // 再次粘贴时自动错开坐标，避免重叠
      clipboardRef.current = {
        ...clip,
        nodes: clonedNodes,
        edges: clonedEdges,
      }
      return true
    },
    [updateActiveProject]
  )

  const handleStartPickRefs = useCallback((nodeId: string) => {
    playMechanicalSwitch(1.06)
    setPickingTargetId((curr) => (curr === nodeId ? null : nodeId))
    setContextMenu(null)
  }, [])

  const handleTogglePickRef = useCallback(
    (sourceNodeId: string) => {
      if (!pickingTargetId || sourceNodeId === pickingTargetId) return
      const existing = activeProject.edges.find(
        (e) => e.fromId === sourceNodeId && e.toId === pickingTargetId
      )
      if (existing) {
        playMechanicalSwitch(0.88)
        updateActiveProject(
          (p) => ({
            ...p,
            edges: p.edges.filter((e) => e.id !== existing.id),
          }),
          true
        )
        return
      }
      if (
        wouldCreateCycle(
          activeProject.edges,
          sourceNodeId,
          pickingTargetId,
          activeProject.nodes,
          measuredHeights
        )
      ) {
        toast.error('不能形成循环连线')
        return
      }
      playInkStamp()
      updateActiveProject(
        (p) => ({
          ...p,
          edges: [...p.edges, { id: makeId('edge'), fromId: sourceNodeId, toId: pickingTargetId }],
        }),
        true
      )
    },
    [activeProject.edges, activeProject.nodes, measuredHeights, pickingTargetId, updateActiveProject]
  )

  // 鼠标滚轮 / 触控板双指捏合：先直接改写 worldRef DOM transform，滚轮停稳 110ms 后再提交 React 状态，避免缩放过程整树重渲染
  const pendingWheelTransformRef = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(
    null
  )
  const wheelCommitTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current)
      }
    }
  }, [])

  const getLiveViewportTransform = useCallback(() => {
    const pending = pendingWheelTransformRef.current
    return pending
      ? { pan: pending.pan, zoom: pending.zoom }
      : { pan: activeProject.pan, zoom: activeProject.zoom }
  }, [activeProject.pan, activeProject.zoom])

  const flushPendingWheelTransform = useCallback(() => {
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
      wheelCommitTimerRef.current = null
    }
    const committed = pendingWheelTransformRef.current
    pendingWheelTransformRef.current = null
    if (!committed) return null
    updateActiveProject(
      (p) => ({
        ...p,
        zoom: committed.zoom,
        pan: committed.pan,
      }),
      false,
      true
    )
    return committed
  }, [updateActiveProject])

  const getViewportRect = useCallback(() => {
    if (viewportRectRef.current) return viewportRectRef.current
    const el = viewportRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    viewportRectRef.current = rect
    return rect
  }, [])

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = getViewportRect()
      const live = getLiveViewportTransform()
      if (!rect) return { x: 200, y: 200 }
      return {
        x: (clientX - rect.left - live.pan.x) / live.zoom,
        y: (clientY - rect.top - live.pan.y) / live.zoom,
      }
    },
    [getLiveViewportTransform, getViewportRect]
  )

  const handleNativeWheel = useEffectEvent((e: WheelEvent) => {
    if ((e.target as HTMLElement).closest('textarea, select, [data-canvas-scrollable="true"]')) {
      return
    }
    e.preventDefault()
    if (contextMenu) setContextMenu(null)
    const rect = getViewportRect()
    if (!rect) return
    const curZoom = pendingWheelTransformRef.current?.zoom ?? activeProject.zoom
    const curPan = pendingWheelTransformRef.current?.pan ?? activeProject.pan
    const clampedDelta = Math.max(-120, Math.min(120, e.deltaY))
    const intensity = e.ctrlKey ? 0.006 : 0.0014
    const factor = Math.exp(-clampedDelta * intensity)
    const nextZoom = Math.min(2, Math.max(0.25, Number((curZoom * factor).toFixed(3))))
    if (nextZoom === curZoom) return
    const pointerX = e.clientX - rect.left
    const pointerY = e.clientY - rect.top
    const worldX = (pointerX - curPan.x) / curZoom
    const worldY = (pointerY - curPan.y) / curZoom
    const nextPan = {
      x: Math.round(pointerX - worldX * nextZoom),
      y: Math.round(pointerY - worldY * nextZoom),
    }
    pendingWheelTransformRef.current = { zoom: nextZoom, pan: nextPan }
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${nextPan.x}px, ${nextPan.y}px, 0) scale(${nextZoom})`
    }
    if (
      viewportRef.current &&
      (activeProject.bgPattern === 'dots' || activeProject.bgPattern === 'grid')
    ) {
      const gridStep = Math.round((activeProject.bgPattern === 'dots' ? 24 : 32) * nextZoom)
      viewportRef.current.style.backgroundSize = `${gridStep}px ${gridStep}px`
      viewportRef.current.style.backgroundPosition = `${nextPan.x}px ${nextPan.y}px`
    }
    if (wheelCommitTimerRef.current !== null) {
      window.clearTimeout(wheelCommitTimerRef.current)
    }
    wheelCommitTimerRef.current = window.setTimeout(() => {
      flushPendingWheelTransform()
    }, 110)
  })

  // 原生非 passive wheel 监听，避免 React 合成 onWheel 在 Chromium 下触发 passive preventDefault 警告并阻止浏览器 Ctrl+滚轮缩放
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const listener = (e: WheelEvent) => handleNativeWheel(e)
    el.addEventListener('wheel', listener, { passive: false })
    return () => el.removeEventListener('wheel', listener)
  }, [])

  const setZoomCentered = useCallback(
    (targetZoom: number) => {
      const live = flushPendingWheelTransform() ?? {
        pan: activeProject.pan,
        zoom: activeProject.zoom,
      }
      const nextZoom = Math.min(2, Math.max(0.25, Number(targetZoom.toFixed(2))))
      const cx = viewportSize.width / 2
      const cy = viewportSize.height / 2
      const wx = (cx - live.pan.x) / live.zoom
      const wy = (cy - live.pan.y) / live.zoom
      updateActiveProject(
        (p) => ({
          ...p,
          zoom: nextZoom,
          pan: { x: Math.round(cx - wx * nextZoom), y: Math.round(cy - wy * nextZoom) },
        }),
        false,
        true
      )
    },
    [activeProject.pan, activeProject.zoom, flushPendingWheelTransform, updateActiveProject, viewportSize]
  )

  const adjustZoomCenter = (delta: number) => {
    playBrassDialTick()
    setZoomCentered(activeProject.zoom + delta)
  }

  const handleResetZoom = () => {
    playBrassDialTick()
    setZoomCentered(1)
  }

  const computeFitViewport = useCallback(
    (nodes: CanvasNode[]) => {
      if (nodes.length === 0) {
        return { pan: { x: 0, y: 0 }, zoom: 1 }
      }
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const n of nodes) {
        const d = getNodeDimensions(n, measuredHeights)
        minX = Math.min(minX, n.x)
        minY = Math.min(minY, n.y)
        maxX = Math.max(maxX, n.x + d.width)
        maxY = Math.max(maxY, n.y + d.height)
      }
      const contentW = Math.max(360, maxX - minX + 160)
      const contentH = Math.max(260, maxY - minY + 180)
      const fitZoom = Math.min(
        1.12,
        Math.max(0.28, Math.min(viewportSize.width / contentW, viewportSize.height / contentH))
      )
      const midX = (minX + maxX) / 2
      const midY = (minY + maxY) / 2
      return {
        zoom: Number(fitZoom.toFixed(2)),
        pan: {
          x: Math.round(viewportSize.width / 2 - midX * fitZoom),
          y: Math.round(viewportSize.height / 2 - midY * fitZoom),
        },
      }
    },
    [measuredHeights, viewportSize.height, viewportSize.width]
  )

  const handleFitView = () => {
    playBrassDialTick()
    const fit = computeFitViewport(activeProject.nodes)
    updateActiveProject((p) => ({ ...p, ...fit }), false, true)
  }

  const groupMemberMap = useMemo(
    () => buildGroupMemberMap(activeProject.nodes, measuredHeights),
    [activeProject.nodes, measuredHeights]
  )

  const isValidWireDropTarget = useCallback(
    (fromId: string, candidate: CanvasNode): boolean => {
      if (candidate.kind !== 'image' || candidate.id === fromId) return false
      if (activeProject.edges.some((edge) => edge.fromId === fromId && edge.toId === candidate.id)) {
        return false
      }
      return !wouldCreateCycle(
        activeProject.edges,
        fromId,
        candidate.id,
        activeProject.nodes,
        measuredHeights,
        groupMemberMap
      )
    },
    [activeProject.edges, activeProject.nodes, groupMemberMap, measuredHeights]
  )

  const wiringFromId = wiringDraft?.fromId ?? null
  const validWireTargetIds = useMemo(() => {
    const set = new Set<string>()
    if (!wiringFromId) return set
    for (const cand of activeProject.nodes) {
      if (isValidWireDropTarget(wiringFromId, cand)) {
        set.add(cand.id)
      }
    }
    return set
  }, [wiringFromId, activeProject.nodes, isValidWireDropTarget])

  const findWireTargetAtClientPoint = useCallback(
    (fromId: string, clientX: number, clientY: number): CanvasImageNode | null => {
      const checkValid = (cand: CanvasNode) =>
        wiringDraftRef.current?.fromId === fromId
          ? validWireTargetIds.has(cand.id)
          : isValidWireDropTarget(fromId, cand)
      if (typeof document.elementsFromPoint === 'function') {
        const els = document.elementsFromPoint(clientX, clientY)
        for (const el of els) {
          const holder = (el as HTMLElement).closest?.('[data-canvas-node-id]') as HTMLElement | null
          const nid = holder?.dataset.canvasNodeId
          if (!nid) continue
          const cand = activeProject.nodes.find((n) => n.id === nid)
          if (cand && cand.kind === 'image' && checkValid(cand)) {
            return cand
          }
        }
      }
      const worldPt = screenToWorld(clientX, clientY)
      for (let i = activeProject.nodes.length - 1; i >= 0; i--) {
        const cand = activeProject.nodes[i]
        if (!cand || cand.kind !== 'image') continue
        const dims = getNodeDimensions(cand, measuredHeights)
        if (
          worldPt.x >= cand.x - 18 &&
          worldPt.x <= cand.x + dims.width + 8 &&
          worldPt.y >= cand.y - 8 &&
          worldPt.y <= cand.y + dims.height + 8 &&
          checkValid(cand)
        ) {
          return cand
        }
      }
      return null
    },
    [activeProject.nodes, isValidWireDropTarget, measuredHeights, screenToWorld, validWireTargetIds]
  )

  const completeWireConnection = useCallback(
    (fromId: string, targetNode: CanvasNode) => {
      if (fromId === targetNode.id) return
      if (targetNode.kind !== 'image') {
        toast.info('请将连线接入「生图节点」')
        return
      }
      const alreadyExists = activeProject.edges.some(
        (edge) => edge.fromId === fromId && edge.toId === targetNode.id
      )
      if (alreadyExists) {
        toast.info('这两个节点已经连线')
        return
      }
      if (
        wouldCreateCycle(
          activeProject.edges,
          fromId,
          targetNode.id,
          activeProject.nodes,
          measuredHeights
        )
      ) {
        toast.error('不能形成循环连线')
        return
      }
      playInkStamp()
      updateActiveProject(
        (p) => ({
          ...p,
          edges: [...p.edges, { id: makeId('edge'), fromId, toId: targetNode.id }],
        }),
        true
      )
    },
    [activeProject.edges, activeProject.nodes, measuredHeights, updateActiveProject]
  )

  const handleViewportPointerDownCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return
    if ((e.target as HTMLElement).closest('[data-canvas-drawer="true"], [data-canvas-scrollable="true"]')) {
      return
    }
    touchPointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY })
    if (touchPointersRef.current.size === 2) {
      const pts = Array.from(touchPointersRef.current.values())
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!rect || pts.length < 2) return
      const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY)
      const midX = (pts[0].clientX + pts[1].clientX) / 2 - rect.left
      const midY = (pts[0].clientY + pts[1].clientY) / 2 - rect.top
      const pendingPan = pendingPanRef.current
      dragRef.current = null
      pendingPanRef.current = null
      const liveTransform = flushPendingWheelTransform() ?? {
        pan: pendingPan ?? activeProject.pan,
        zoom: activeProject.zoom,
      }
      const midWorldX = (midX - liveTransform.pan.x) / liveTransform.zoom
      const midWorldY = (midY - liveTransform.pan.y) / liveTransform.zoom
      marqueeRectRef.current = null
      if (marqueeOverlayRef.current) marqueeOverlayRef.current.style.display = 'none'
      pinchStateRef.current = {
        startDist: Math.max(12, dist),
        startZoom: liveTransform.zoom,
        midWorldX,
        midWorldY,
        latestZoom: liveTransform.zoom,
        latestPan: liveTransform.pan,
      }
    }
  }

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setContextMenu(null)
    if (pinchStateRef.current) return
    if ((e.target as HTMLElement).closest('[data-canvas-interactive="true"]')) return

    const liveTransform = flushPendingWheelTransform() ?? {
      pan: activeProject.pan,
      zoom: activeProject.zoom,
    }

    if (pickingTargetId) {
      setPickingTargetId(null)
    }

    // 鼠标中键随时支持平移画布
    if (e.button === 1) {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      dragRef.current = {
        mode: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originPanX: liveTransform.pan.x,
        originPanY: liveTransform.pan.y,
      }
      return
    }
    if (e.button !== 0) return

    e.currentTarget.setPointerCapture(e.pointerId)
    const shouldMarquee = !spacePanActive && (toolMode === 'select' || e.shiftKey)
    if (shouldMarquee) {
      const rect = getViewportRect()
      if (!rect) return
      dragRef.current = {
        mode: 'marquee',
        startClientX: e.clientX,
        startClientY: e.clientY,
        rectLeft: rect.left,
        rectTop: rect.top,
      }
      const initRect = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        w: 0,
        h: 0,
      }
      marqueeRectRef.current = initRect
      if (marqueeOverlayRef.current) {
        marqueeOverlayRef.current.style.display = 'block'
        marqueeOverlayRef.current.style.left = `${initRect.x}px`
        marqueeOverlayRef.current.style.top = `${initRect.y}px`
        marqueeOverlayRef.current.style.width = '0px'
        marqueeOverlayRef.current.style.height = '0px'
      }
      return
    }

    if (!spacePanActive) {
      setSelectedIds(new Set())
    }
    dragRef.current = {
      mode: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originPanX: liveTransform.pan.x,
      originPanY: liveTransform.pan.y,
    }
  }

  const handleNodePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    node: CanvasNode
  ) => {
    setContextMenu(null)
    if (pinchStateRef.current) return
    if ((e.target as HTMLElement).closest('button, textarea, input, select, a, [data-canvas-port]')) {
      return
    }
    flushPendingWheelTransform()
    e.stopPropagation()

    let nextSelected: Set<string>
    if (e.shiftKey) {
      nextSelected = new Set(selectedIds)
      if (nextSelected.has(node.id)) nextSelected.delete(node.id)
      else nextSelected.add(node.id)
    } else if (selectedIds.has(node.id)) {
      nextSelected = new Set(selectedIds)
    } else {
      nextSelected = new Set([node.id])
    }
    setSelectedIds(nextSelected)

    // 如果拖的是编组，自动把组内成员节点一起带着移动
    const movingIds = new Set<string>(nextSelected)
    for (const id of nextSelected) {
      const found = activeProject.nodes.find((n) => n.id === id)
      if (found && found.kind === 'group') {
        for (const mid of getGroupMemberIds(found, activeProject.nodes, measuredHeights)) {
          movingIds.add(mid)
        }
      }
    }

    const origins = new Map<string, { x: number; y: number }>()
    for (const n of activeProject.nodes) {
      if (movingIds.has(n.id)) origins.set(n.id, { x: n.x, y: n.y })
    }

    dragRef.current = {
      mode: 'nodes',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origins,
      moved: false,
    }
  }

  const handleResizeGroupStart = (
    e: ReactPointerEvent<HTMLDivElement>,
    group: CanvasGroupNode
  ) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      mode: 'resize-group',
      groupId: group.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originW: group.width,
      originH: group.height,
      moved: false,
    }
  }

  const handleStartWireFromOut = (
    e: ReactPointerEvent<HTMLButtonElement>,
    node: CanvasNode
  ) => {
    playMechanicalSwitch(1.1)
    const out = getPortCoords(node, 'out', measuredHeights)
    const pointerWorld = screenToWorld(e.clientX, e.clientY)
    const draft = {
      fromId: node.id,
      x1: out.x,
      y1: out.y,
      x2: pointerWorld.x,
      y2: pointerWorld.y,
    }
    wiringDraftRef.current = draft
    setWiringDraft(draft)
    setHoveredWireTargetId(null)
  }

  const handleCompleteWireToIn = (
    _e: ReactPointerEvent<HTMLButtonElement>,
    targetNode: CanvasNode
  ) => {
    const draft = wiringDraftRef.current
    if (!draft) return
    wiringDraftRef.current = null
    setWiringDraft(null)
    setHoveredWireTargetId(null)
    completeWireConnection(draft.fromId, targetNode)
  }

  useEffect(() => {
    return () => {
      if (dragMoveRafRef.current !== null) {
        cancelAnimationFrame(dragMoveRafRef.current)
        dragMoveRafRef.current = null
      }
    }
  }, [])

  const syncConnectedEdgesDom = (
    movedOrigins: Map<string, { x: number; y: number }> | null,
    delta: { dx: number; dy: number } | null,
    resizedGroup: { groupId: string; width: number; height: number } | null
  ) => {
    const worldEl = worldRef.current
    if (!worldEl) return
    const lookup = new Map(activeProject.nodes.map((n) => [n.id, n]))
    for (const edge of activeProject.edges) {
      const fromMoved = Boolean(
        (movedOrigins && movedOrigins.has(edge.fromId)) ||
          (resizedGroup && resizedGroup.groupId === edge.fromId)
      )
      const toMoved = Boolean(
        (movedOrigins && movedOrigins.has(edge.toId)) ||
          (resizedGroup && resizedGroup.groupId === edge.toId)
      )
      if (!fromMoved && !toMoved) continue
      const rawFrom = lookup.get(edge.fromId)
      const rawTo = lookup.get(edge.toId)
      if (!rawFrom || !rawTo) continue
      const fromOrigin = movedOrigins?.get(rawFrom.id)
      const toOrigin = movedOrigins?.get(rawTo.id)
      const fromNode: CanvasNode =
        fromOrigin && delta
          ? { ...rawFrom, x: Math.round(fromOrigin.x + delta.dx), y: Math.round(fromOrigin.y + delta.dy) }
          : resizedGroup && rawFrom.kind === 'group' && rawFrom.id === resizedGroup.groupId
            ? { ...rawFrom, width: resizedGroup.width, height: resizedGroup.height }
            : rawFrom
      const toNode: CanvasNode =
        toOrigin && delta
          ? { ...rawTo, x: Math.round(toOrigin.x + delta.dx), y: Math.round(toOrigin.y + delta.dy) }
          : resizedGroup && rawTo.kind === 'group' && rawTo.id === resizedGroup.groupId
            ? { ...rawTo, width: resizedGroup.width, height: resizedGroup.height }
            : rawTo
      const p1 = getPortCoords(fromNode, 'out', measuredHeights)
      const p2 = getPortCoords(toNode, 'in', measuredHeights)
      const nextD = buildBezierPath(p1.x, p1.y, p2.x, p2.y)
      const nextMid = getBezierMidpoint(p1.x, p1.y, p2.x, p2.y)
      const paths = worldEl.querySelectorAll<SVGPathElement>(
        `path[data-canvas-edge-path="${edge.id}"]`
      )
      for (const pathEl of paths) {
        pathEl.setAttribute('d', nextD)
      }
      const cutBtn = worldEl.querySelector<HTMLButtonElement>(
        `button[data-canvas-edge-cut="${edge.id}"]`
      )
      if (cutBtn) {
        cutBtn.style.transform = `translate3d(${nextMid.x - 12}px, ${nextMid.y - 12}px, 0)`
      }
    }
  }

  const flushPointerMove = (clientX: number, clientY: number) => {
    if (wiringDraftRef.current) {
      const draft = wiringDraftRef.current
      const pt = screenToWorld(clientX, clientY)
      const hitTarget = findWireTargetAtClientPoint(draft.fromId, clientX, clientY)
      const nextTargetId = hitTarget?.id ?? null
      setHoveredWireTargetId((curr) => (curr === nextTargetId ? curr : nextTargetId))
      wiringDraftRef.current = { ...draft, x2: pt.x, y2: pt.y }
      if (wiringDraftPathRef.current) {
        wiringDraftPathRef.current.setAttribute(
          'd',
          buildBezierPath(draft.x1, draft.y1, pt.x, pt.y)
        )
      }
      return
    }

    const drag = dragRef.current
    if (!drag) return

    if (drag.mode === 'marquee') {
      const curX = clientX - drag.rectLeft
      const curY = clientY - drag.rectTop
      const startX = drag.startClientX - drag.rectLeft
      const startY = drag.startClientY - drag.rectTop
      const nextRect = {
        x: Math.min(startX, curX),
        y: Math.min(startY, curY),
        w: Math.abs(curX - startX),
        h: Math.abs(curY - startY),
      }
      marqueeRectRef.current = nextRect
      if (marqueeOverlayRef.current) {
        marqueeOverlayRef.current.style.display = 'block'
        marqueeOverlayRef.current.style.left = `${nextRect.x}px`
        marqueeOverlayRef.current.style.top = `${nextRect.y}px`
        marqueeOverlayRef.current.style.width = `${nextRect.w}px`
        marqueeOverlayRef.current.style.height = `${nextRect.h}px`
      }
      return
    }

    if (drag.mode === 'resize-group') {
      const dx = (clientX - drag.startClientX) / activeProject.zoom
      const dy = (clientY - drag.startClientY) / activeProject.zoom
      if (!drag.moved && (Math.abs(clientX - drag.startClientX) > 2 || Math.abs(clientY - drag.startClientY) > 2)) {
        drag.moved = true
      }
      if (!drag.moved) return
      const nextW = Math.max(280, Math.round(drag.originW + dx))
      const nextH = Math.max(220, Math.round(drag.originH + dy))
      pendingGroupResizeRef.current = { groupId: drag.groupId, width: nextW, height: nextH }
      const groupEl = nodeElMapRef.current.get(drag.groupId)
      if (groupEl) {
        groupEl.style.width = `${nextW}px`
        groupEl.style.height = `${nextH}px`
      }
      syncConnectedEdgesDom(null, null, pendingGroupResizeRef.current)
      return
    }

    if (drag.mode !== 'nodes') return

    const screenDist = Math.hypot(clientX - drag.startClientX, clientY - drag.startClientY)
    if (!drag.moved && screenDist <= 4) {
      return
    }

    const dx = (clientX - drag.startClientX) / activeProject.zoom
    const dy = (clientY - drag.startClientY) / activeProject.zoom
    if (!drag.moved) {
      drag.moved = true
    }

    pendingNodeDragDeltaRef.current = { dx, dy }
    for (const [nid, origin] of drag.origins.entries()) {
      const el = nodeElMapRef.current.get(nid)
      if (el) {
        el.style.transform = `translate3d(${Math.round(origin.x + dx)}px, ${Math.round(origin.y + dy)}px, 0)`
      }
    }
    syncConnectedEdgesDom(drag.origins, { dx, dy }, null)
  }

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY })
      if (pinchStateRef.current && touchPointersRef.current.size >= 2) {
        const pts = Array.from(touchPointersRef.current.values())
        const rect = getViewportRect()
        if (rect && pts.length >= 2) {
          const dist = Math.hypot(pts[1].clientX - pts[0].clientX, pts[1].clientY - pts[0].clientY)
          const midX = (pts[0].clientX + pts[1].clientX) / 2 - rect.left
          const midY = (pts[0].clientY + pts[1].clientY) / 2 - rect.top
          const ratio = dist / pinchStateRef.current.startDist
          const nextZoom = Math.min(
            2,
            Math.max(0.25, Number((pinchStateRef.current.startZoom * ratio).toFixed(3)))
          )
          const nextPan = {
            x: Math.round(midX - pinchStateRef.current.midWorldX * nextZoom),
            y: Math.round(midY - pinchStateRef.current.midWorldY * nextZoom),
          }
          pinchStateRef.current.latestZoom = nextZoom
          pinchStateRef.current.latestPan = nextPan
          if (worldRef.current) {
            worldRef.current.style.transform = `translate3d(${nextPan.x}px, ${nextPan.y}px, 0) scale(${nextZoom})`
          }
          if (
            viewportRef.current &&
            (activeProject.bgPattern === 'dots' || activeProject.bgPattern === 'grid')
          ) {
            const gridStep = Math.round(
              (activeProject.bgPattern === 'dots' ? 24 : 32) * nextZoom
            )
            viewportRef.current.style.backgroundSize = `${gridStep}px ${gridStep}px`
            viewportRef.current.style.backgroundPosition = `${nextPan.x}px ${nextPan.y}px`
          }
        }
        return
      }
    }

    const drag = dragRef.current

    // 画布平移直接操作 DOM transform，拖拽全程零 React 重渲染，松手时统一落盘
    if (!wiringDraftRef.current && drag?.mode === 'pan') {
      const nextX = Math.round(drag.originPanX + (e.clientX - drag.startClientX))
      const nextY = Math.round(drag.originPanY + (e.clientY - drag.startClientY))
      pendingPanRef.current = { x: nextX, y: nextY }
      if (worldRef.current) {
        worldRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) scale(${activeProject.zoom})`
      }
      if (
        viewportRef.current &&
        (activeProject.bgPattern === 'dots' || activeProject.bgPattern === 'grid')
      ) {
        viewportRef.current.style.backgroundPosition = `${nextX}px ${nextY}px`
      }
      return
    }

    if (!wiringDraftRef.current && !drag) return

    pendingPointerPosRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (dragMoveRafRef.current === null) {
      dragMoveRafRef.current = requestAnimationFrame(() => {
        dragMoveRafRef.current = null
        const pos = pendingPointerPosRef.current
        pendingPointerPosRef.current = null
        if (pos) flushPointerMove(pos.clientX, pos.clientY)
      })
    }
  }

  const finishPointerInteraction = (
    clientX?: number,
    clientY?: number,
    pointerId?: number,
    isCancel?: boolean
  ) => {
      if (typeof pointerId === 'number' && touchPointersRef.current.has(pointerId)) {
        touchPointersRef.current.delete(pointerId)
      }
      if (pinchStateRef.current && touchPointersRef.current.size < 2) {
        const committed = pinchStateRef.current
        pinchStateRef.current = null
        updateActiveProject(
          (p) => ({
            ...p,
            zoom: committed.latestZoom,
            pan: committed.latestPan,
          }),
          false,
          true
        )
      }

      if (dragMoveRafRef.current !== null) {
        cancelAnimationFrame(dragMoveRafRef.current)
        dragMoveRafRef.current = null
        const pos = pendingPointerPosRef.current
        pendingPointerPosRef.current = null
        if (pos && !isCancel) flushPointerMove(pos.clientX, pos.clientY)
      }

      if (pendingPanRef.current) {
        const committedPan = pendingPanRef.current
        pendingPanRef.current = null
        updateActiveProject(
          (p) => ({
            ...p,
            pan: committedPan,
          }),
          false,
          true
        )
      }

      if (wiringDraftRef.current) {
        const draft = wiringDraftRef.current
        wiringDraftRef.current = null
        setWiringDraft(null)
        setHoveredWireTargetId(null)
        if (!isCancel && typeof clientX === 'number' && typeof clientY === 'number') {
          const hit = findWireTargetAtClientPoint(draft.fromId, clientX, clientY)
          if (hit) {
            completeWireConnection(draft.fromId, hit)
          } else {
            // 拖出连线松手在空白处（位移 ≥ 48px）：自动在落点新建并连好一个生图节点
            const dropWorld = screenToWorld(clientX, clientY)
            if (Math.hypot(dropWorld.x - draft.x1, dropWorld.y - draft.y1) >= 48) {
              const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
              const pos = findNonOverlappingPosition(
                Math.round(dropWorld.x),
                Math.round(dropWorld.y - 120),
                320,
                390,
                activeProject.nodes,
                24,
                measuredHeights
              )
              const nextImageNode = createImageNode(pos.x, pos.y, {
                providerId: defaultBrush?.providerId,
                profileId: defaultBrush?.profile.profileId,
                resolution:
                  defaultBrush?.profile.defaultResolution ??
                  defaultBrush?.profile.resolutions[0]?.resolution,
              })
              const newEdge: CanvasEdge = {
                id: `edge-${draft.fromId}-${nextImageNode.id}-${Math.random().toString(36).slice(2, 6)}`,
                fromId: draft.fromId,
                toId: nextImageNode.id,
              }
              playInkStamp()
              updateActiveProject(
                (p) => ({
                  ...p,
                  nodes: [...p.nodes, nextImageNode],
                  edges: [...p.edges, newEdge],
                }),
                true
              )
              setSelectedIds(new Set([nextImageNode.id]))
              toast.success('已新建并连接生图节点')
            }
          }
        }
      }

      const drag = dragRef.current
      if (drag?.mode === 'nodes' && drag.moved) {
        suppressClickUntilRef.current = performance.now() + 160
        const delta = pendingNodeDragDeltaRef.current
        pendingNodeDragDeltaRef.current = null
        if (delta) {
          const origins = drag.origins
          updateActiveProject(
            (p) => ({
              ...p,
              nodes: p.nodes.map((n) => {
                const origin = origins.get(n.id)
                if (!origin) return n
                return {
                  ...n,
                  x: Math.round(origin.x + delta.dx),
                  y: Math.round(origin.y + delta.dy),
                }
              }),
            }),
            true
          )
        }
      } else {
        pendingNodeDragDeltaRef.current = null
      }
      if (drag?.mode === 'resize-group' && drag.moved) {
        const resized = pendingGroupResizeRef.current
        pendingGroupResizeRef.current = null
        if (resized) {
          updateActiveProject(
            (p) => ({
              ...p,
              nodes: p.nodes.map((n) =>
                n.id === resized.groupId && n.kind === 'group'
                  ? { ...n, width: resized.width, height: resized.height }
                  : n
              ),
            }),
            true
          )
        }
      } else {
        pendingGroupResizeRef.current = null
      }
      if (drag?.mode === 'marquee') {
        const finalMarquee = marqueeRectRef.current
        marqueeRectRef.current = null
        if (marqueeOverlayRef.current) marqueeOverlayRef.current.style.display = 'none'
        if (finalMarquee && (finalMarquee.w > 2 || finalMarquee.h > 2)) {
          const left = (finalMarquee.x - activeProject.pan.x) / activeProject.zoom
          const top = (finalMarquee.y - activeProject.pan.y) / activeProject.zoom
          const right = (finalMarquee.x + finalMarquee.w - activeProject.pan.x) / activeProject.zoom
          const bottom = (finalMarquee.y + finalMarquee.h - activeProject.pan.y) / activeProject.zoom
          const hits = new Set<string>()
          for (const n of activeProject.nodes) {
            const d = getNodeDimensions(n, measuredHeights)
            const overlaps =
              n.x + d.width >= left && n.x <= right && n.y + d.height >= top && n.y <= bottom
            if (overlaps) hits.add(n.id)
          }
          setSelectedIds(hits)
        }
      }
      dragRef.current = null
    }

  const handleViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    finishPointerInteraction(e.clientX, e.clientY, e.pointerId, e.type === 'pointercancel')
  }

  const handleWindowPointerMove = useEffectEvent((e: PointerEvent) => {
    if (!wiringDraftRef.current && (!dragRef.current || dragRef.current.mode === 'pan')) return
    pendingPointerPosRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (dragMoveRafRef.current === null) {
      dragMoveRafRef.current = requestAnimationFrame(() => {
        dragMoveRafRef.current = null
        const pos = pendingPointerPosRef.current
        pendingPointerPosRef.current = null
        if (pos) flushPointerMove(pos.clientX, pos.clientY)
      })
    }
  })

  const handleWindowPointerUp = useEffectEvent((e: PointerEvent) => {
    if (
      !wiringDraftRef.current &&
      !dragRef.current &&
      !pinchStateRef.current &&
      !touchPointersRef.current.has(e.pointerId)
    ) {
      return
    }
    finishPointerInteraction(e.clientX, e.clientY, e.pointerId, e.type === 'pointercancel')
  })

  useEffect(() => {
    const onMove = (e: PointerEvent) => handleWindowPointerMove(e)
    const onUp = (e: PointerEvent) => handleWindowPointerUp(e)
    const onDragEnd = () => {
      fileDragDepthRef.current = 0
      setIsDraggingFileOver(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('dragend', onDragEnd)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('dragend', onDragEnd)
    }
  }, [])

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('textarea, input, select')) return
    e.preventDefault()
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const world = screenToWorld(e.clientX, e.clientY)
    setContextMenu({
      screenX: Math.min(rect.width - 216, Math.max(12, e.clientX - rect.left)),
      screenY: Math.min(rect.height - 420, Math.max(12, e.clientY - rect.top)),
      worldX: Math.round(world.x),
      worldY: Math.round(world.y),
    })
  }

  const handleNodeContextMenu = (e: ReactMouseEvent<HTMLDivElement>, node: CanvasNode) => {
    if ((e.target as HTMLElement).closest('textarea, input, select')) return
    e.preventDefault()
    e.stopPropagation()
    if (!selectedIds.has(node.id)) {
      setSelectedIds(new Set([node.id]))
    }
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const world = screenToWorld(e.clientX, e.clientY)
    setContextMenu({
      screenX: Math.min(rect.width - 216, Math.max(12, e.clientX - rect.left)),
      screenY: Math.min(rect.height - 420, Math.max(12, e.clientY - rect.top)),
      worldX: Math.round(world.x),
      worldY: Math.round(world.y),
      targetNodeId: node.id,
    })
  }

  const spawnNodeAt = useCallback(
    (node: CanvasNode, connectFromId?: string) => {
      playTypewriterKey()
      if (
        document.activeElement instanceof HTMLElement &&
        document.activeElement.closest('[data-canvas-drawer="true"]')
      ) {
        document.activeElement.blur()
      }
      updateActiveProject((p) => {
        const edges = connectFromId
          ? [...p.edges, { id: makeId('edge'), fromId: connectFromId, toId: node.id }]
          : p.edges
        return {
          ...p,
          nodes: [...p.nodes, node],
          edges,
        }
      }, true)
      setSelectedIds(new Set([node.id]))
    },
    [updateActiveProject]
  )

  // 通过 URL 参数 ?source=...&label=... 自动带入参考图到当前画布（私密图未登录先拦认证）
  const authPromptedCanvasSourceRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user || !initialSourceUrl?.startsWith('/api/files/')) return
    if (authPromptedCanvasSourceRef.current === initialSourceUrl) return
    authPromptedCanvasSourceRef.current = initialSourceUrl
    toast.info('请先登录后将站内参考图加入画布')
    openAuthModal('login')
  }, [bootstrapLoaded, user, initialSourceUrl, openAuthModal])

  useEffect(() => {
    if (!hydrated || !bootstrapLoaded || !cloudInitialSettled) return
    if (!initialSourceUrl || initialSourceAppliedRef.current === initialSourceUrl) return
    const safeUrl = initialSourceUrl.trim()
    if (!safeUrl.startsWith('/') && !/^https?:\/\//i.test(safeUrl)) return
    if (safeUrl.startsWith('/api/files/') && !user) return
    initialSourceAppliedRef.current = initialSourceUrl

    const currProject = projectsRef.current.find((p) => p.id === activeProjectIdRef.current) ?? projectsRef.current[0]
    if (!currProject) return
    const c = {
      x: Math.round((viewportSize.width / 2 - currProject.pan.x) / currProject.zoom),
      y: Math.round((viewportSize.height / 2 - currProject.pan.y) / currProject.zoom),
    }
    const pos = findNonOverlappingPosition(
      c.x - 118,
      c.y - 144,
      236,
      288,
      currProject.nodes,
      28,
      measuredHeights
    )
    const r2Key = safeUrl.startsWith('/api/files/') ? safeUrl.slice('/api/files/'.length) : undefined
    const caption = initialSourceLabel?.trim() || '带入参考图'
    const assetNode = createAssetNodeFromExternal({
      title: '站内带入',
      sourceKind: r2Key ? 'history' : 'gallery',
      thumbUrl: safeUrl,
      fullUrl: safeUrl,
      ...(r2Key ? { r2Key } : {}),
      caption,
      x: pos.x,
      y: pos.y,
    })
    spawnNodeAt(assetNode)
    toast.success(`已将参考图加入画布：${caption}`)
  }, [
    hydrated,
    bootstrapLoaded,
    cloudInitialSettled,
    initialSourceUrl,
    initialSourceLabel,
    measuredHeights,
    viewportSize.width,
    viewportSize.height,
    user,
    spawnNodeAt,
  ])

  // 登录后自动恢复因未登录拦截而暂存的局部改图窗口
  useEffect(() => {
    if (!user?.id || !reopenInpaintNodeIdRef.current) return
    const targetId = reopenInpaintNodeIdRef.current
    reopenInpaintNodeIdRef.current = null
    const targetNode = activeProject.nodes.find((n) => n.id === targetId && n.kind === 'image')
    if (targetNode && targetNode.kind === 'image') {
      setInpaintNode(targetNode)
    }
  }, [user?.id, activeProject.nodes])

  const spawnNonOverlappingCenterNode = (kind: 'prompt' | 'optics' | 'atmos' | 'image' | 'group') => {
    const c = getViewportWorldCenter()
    if (kind === 'group') {
      const pos = findNonOverlappingPosition(
        c.x - 180,
        c.y - 150,
        360,
        300,
        activeProject.nodes,
        28,
        measuredHeights
      )
      spawnNodeAt(createGroupNode(pos.x, pos.y))
      return
    }
    if (kind === 'image') {
      const pos = findNonOverlappingPosition(
        c.x - 160,
        c.y - 200,
        320,
        412,
        activeProject.nodes,
        28,
        measuredHeights
      )
      const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
      spawnNodeAt(
        createImageNode(pos.x, pos.y, {
          providerId: defaultBrush?.providerId,
          profileId: defaultBrush?.profile.profileId,
          resolution:
            defaultBrush?.profile.defaultResolution ??
            defaultBrush?.profile.resolutions[0]?.resolution,
        })
      )
      return
    }
    const pos = findNonOverlappingPosition(
      c.x - 138,
      c.y - 104,
      276,
      208,
      activeProject.nodes,
      28,
      measuredHeights
    )
    spawnNodeAt(createTextNode(pos.x, pos.y, kind))
  }

  const handleInsertFromAssetDrawer = (
    payload: CanvasAssetInsertPayload,
    dropWorld?: { x: number; y: number }
  ) => {
    const base = dropWorld ?? getViewportWorldCenter()
    if (payload.asset) {
      const pos = dropWorld
        ? { x: Math.round(base.x - 118), y: Math.round(base.y - 110) }
        : findNonOverlappingPosition(
            base.x - 240,
            base.y - 144,
            236,
            288,
            activeProject.nodes,
            28,
            measuredHeights
          )
      const node = createAssetNodeFromExternal({
        ...payload.asset,
        x: pos.x,
        y: pos.y,
      })
      spawnNodeAt(node)
      toast.success(`已添加到画布：${payload.asset.caption}`)
      return
    }
    if (payload.promptText) {
      const pos = dropWorld
        ? { x: Math.round(base.x - 138), y: Math.round(base.y - 90) }
        : findNonOverlappingPosition(
            base.x - 220,
            base.y - 104,
            276,
            208,
            activeProject.nodes,
            28,
            measuredHeights
          )
      const node = createTextNode(pos.x, pos.y, payload.promptRole ?? 'prompt', payload.promptText)
      if (payload.promptTitle) node.title = payload.promptTitle
      spawnNodeAt(node)
      toast.success(`已添加到画布：${node.title}`)
    }
  }

  const handleSavePromptToVault = async (node: CanvasTextNode) => {
    if (!user) {
      openAuthModal('login')
      toast.info('登录后可将画布内容存入我的素材')
      return
    }
    const cleanText = node.text.trim()
    if (!cleanText) {
      toast.info('请先填写画面描述后再存入我的素材')
      return
    }
    try {
      await createUserAssetApi({
        dimension: 'scene',
        assetFormat: 'prompt_card',
        subType: `canvas-${node.role}`,
        title: (node.title.trim() || '画布描述').slice(0, 48),
        promptPayload: cleanText.slice(0, 1200),
      })
      playInkStamp()
      void qc.invalidateQueries({ queryKey: ['user-assets'] })
      void qc.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      void qc.invalidateQueries({ queryKey: ['canvas-drawer-vault'] })
      toast.success(`已存入我的素材：${node.title || '画布描述'}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入我的素材失败，请稍后重试')
    }
  }

  const handleSaveImageToVault = async (node: CanvasImageNode) => {
    if (!node.resultUrl) return
    if (!user) {
      openAuthModal('login')
      toast.info('登录后可将画布成图存入我的素材')
      return
    }
    try {
      const ownedKey =
        node.resultR2Key ||
        (node.resultUrl.startsWith('/api/files/')
          ? node.resultUrl.slice('/api/files/'.length)
          : undefined)
      let finalR2Key = ownedKey
      let finalUrl = node.resultUrl
      if (!finalR2Key) {
        const res = await fetch(node.resultUrl, { credentials: 'include' })
        const blob = await res.blob()
        const uploaded = await uploadReferenceFileApi({
          file: blob,
          filename: `canvas-${Date.now()}.png`,
          purpose: 'extra',
        })
        finalR2Key = uploaded.r2Key
        finalUrl = uploaded.url
      }
      await createUserAssetApi({
        dimension: 'scene',
        assetFormat: 'image',
        subType: 'canvas-render',
        title: (node.title.trim() || '画布作品').slice(0, 48),
        r2Key: finalR2Key,
        imageUrl: finalUrl,
        sourceJobId: node.resultJob?.id ?? null,
      })
      playInkStamp()
      void qc.invalidateQueries({ queryKey: ['user-assets'] })
      void qc.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      void qc.invalidateQueries({ queryKey: ['canvas-drawer-vault'] })
      toast.success('已存入我的素材')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入我的素材失败，请稍后重试')
    }
  }

  const handleSaveImageToCast = (node: CanvasImageNode) => {
    if (!node.resultUrl) return
    if (!user) {
      openAuthModal('login')
      toast.info('登录后可将画布成图存为演员卡')
      return
    }
    setSaveCastNode(node)
  }

  const handleFillSelectedPrompt = (text: string) => {
    if (selectedIds.size !== 1) return
    const targetId = Array.from(selectedIds)[0]
    const target = activeProject.nodes.find((n) => n.id === targetId)
    if (!target) return
    playMechanicalSwitch(1.06)
    if (target.kind === 'text') {
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: p.nodes.map((n) => (n.id === target.id ? { ...n, text } : n)),
        }),
        true
      )
      toast.success(`已填入「${target.title}」`)
      return
    }
    if (target.kind === 'image') {
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: p.nodes.map((n) => (n.id === target.id ? { ...n, localPrompt: text } : n)),
        }),
        true
      )
      toast.success(`已填入「${target.title}」局部描述`)
    }
  }

  const handleInsertGalleryWorkflow = (payload: CanvasGalleryWorkflowPayload) => {
    const c = getViewportWorldCenter()
    let occupied = activeProject.nodes.slice()
    const createdNodes: CanvasNode[] = []
    const createdEdges: CanvasEdge[] = []
    const sourceNodeIds: string[] = []

    const baseAnchorX = c.x - 320
    let leftCursorY = c.y - 160

    if (payload.promptText?.trim()) {
      const promptPos = findNonOverlappingPosition(
        baseAnchorX,
        leftCursorY,
        276,
        208,
        occupied,
        28,
        measuredHeights
      )
      const promptNode = createTextNode(promptPos.x, promptPos.y, 'prompt', payload.promptText.trim())
      promptNode.title = payload.promptTitle
      createdNodes.push(promptNode)
      sourceNodeIds.push(promptNode.id)
      occupied = [...occupied, promptNode]
      leftCursorY = promptPos.y + 236
    }

    for (const refAsset of payload.refAssets ?? []) {
      const refPos = findNonOverlappingPosition(
        baseAnchorX,
        leftCursorY,
        236,
        288,
        occupied,
        28,
        measuredHeights
      )
      const refNode = createAssetNodeFromExternal({
        ...refAsset,
        x: refPos.x,
        y: refPos.y,
      })
      createdNodes.push(refNode)
      sourceNodeIds.push(refNode.id)
      occupied = [...occupied, refNode]
      leftCursorY = refPos.y + 316
    }

    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const imgPos = findNonOverlappingPosition(
      baseAnchorX + 392,
      c.y - 160,
      320,
      412,
      occupied,
      28,
      measuredHeights
    )
    const imgNode = createImageNode(imgPos.x, imgPos.y, {
      title: `${payload.promptTitle.slice(0, 12)} · 生图`,
      providerId: defaultBrush?.providerId,
      profileId: defaultBrush?.profile.profileId,
      resolution:
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
    })
    createdNodes.push(imgNode)

    for (const sid of sourceNodeIds) {
      createdEdges.push({ id: makeId('edge'), fromId: sid, toId: imgNode.id })
    }

    playInkStamp()
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [...p.nodes, ...createdNodes],
        edges: [...p.edges, ...createdEdges],
      }),
      true
    )
    setSelectedIds(new Set([imgNode.id]))
    toast.success('已一键搭建并连线工作流节点')
  }

  const handleUploadLocalFiles = async (files: FileList | File[], dropWorld?: { x: number; y: number }) => {
    const allFiles = Array.from(files)
    const imageFiles = allFiles.filter((f) => f.type.startsWith('image/'))
    const nonImageCount = allFiles.length - imageFiles.length
    if (imageFiles.length === 0) {
      if (nonImageCount > 0) {
        toast.error('仅支持放入图片文件')
      }
      return
    }
    if (nonImageCount > 0) {
      toast.info(`已忽略 ${nonImageCount} 个非图片文件`)
    }
    if (imageFiles.length > 6) {
      toast.info('单次最多添加 6 张图片，已选取前 6 张')
    }
    const arr = imageFiles.slice(0, 6)

    const shouldAutoConnect = autoConnectNextUploadRef.current
    autoConnectNextUploadRef.current = false
    const { compressReferenceBlob } = await import('@/services/aiGenerator')
    const base = dropWorld ?? getViewportWorldCenter()
    let occupied = activeProject.nodes.slice()
    const createdNodes: CanvasAssetNode[] = []
    for (let i = 0; i < arr.length; i++) {
      const file = arr[i]
      const pos = findNonOverlappingPosition(
        base.x - (shouldAutoConnect ? 300 : 118) + i * 24,
        base.y - 130 + i * 24,
        236,
        288,
        occupied,
        28,
        measuredHeights
      )
      const cleanStem = file.name.replace(/\.[^.]+$/, '') || '本地图片'

      if (user) {
        try {
          const compressed = await compressReferenceBlob(file, file.name || 'canvas-ref.jpg')
          const uploaded = await uploadReferenceFileApi({
            file: compressed.file,
            filename: compressed.filename,
            purpose: 'extra',
            width: compressed.width,
            height: compressed.height,
          })
          const node = createAssetNodeFromExternal({
            title: '本地参考',
            sourceKind: 'upload',
            thumbUrl: uploaded.url,
            fullUrl: uploaded.url,
            r2Key: uploaded.r2Key,
            caption: cleanStem,
            x: pos.x,
            y: pos.y,
          })
          occupied = [...occupied, node]
          createdNodes.push(node)
          spawnNodeAt(node)
          if (!shouldAutoConnect) toast.success(`已上传到画布：${file.name}`)
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '图片上传失败')
        }
      } else {
        const localUrl = URL.createObjectURL(file)
        guestBlobUrlsRef.current.add(localUrl)
        const node = createAssetNodeFromExternal({
          title: '本地预览',
          sourceKind: 'upload',
          thumbUrl: localUrl,
          fullUrl: localUrl,
          caption: cleanStem,
          x: pos.x,
          y: pos.y,
        })
        occupied = [...occupied, node]
        createdNodes.push(node)
        spawnNodeAt(node)
        if (!shouldAutoConnect) toast.info('已放入画布，登录后重新上传即可参与云端生成')
      }
    }

    if (shouldAutoConnect && createdNodes.length > 0) {
      const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
      const anchor = createdNodes[0]
      const imgPos = findNonOverlappingPosition(
        anchor.x + 320,
        anchor.y - 30,
        320,
        390,
        occupied,
        28,
        measuredHeights
      )
      const nextImageNode = createImageNode(imgPos.x, imgPos.y, {
        providerId: defaultBrush?.providerId,
        profileId: defaultBrush?.profile.profileId,
        resolution:
          defaultBrush?.profile.defaultResolution ??
          defaultBrush?.profile.resolutions[0]?.resolution,
      })
      const nextEdges: CanvasEdge[] = createdNodes.map((n) => ({
        id: `edge-${n.id}-${nextImageNode.id}-${Math.random().toString(36).slice(2, 6)}`,
        fromId: n.id,
        toId: nextImageNode.id,
      }))
      playInkStamp()
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: [...p.nodes, nextImageNode],
          edges: [...p.edges, ...nextEdges],
        }),
        true
      )
      setSelectedIds(new Set([nextImageNode.id]))
      toast.success(
        user
          ? '已上传并连好生图节点，补充描述或直接点击生成即可'
          : '已连好预览工作流，登录后重新上传即可云端生成'
      )
    }
  }

  const handleDropFiles = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault()
    fileDragDepthRef.current = 0
    setIsDraggingFileOver(false)
    const pt = screenToWorld(e.clientX, e.clientY)
    const assetRaw = e.dataTransfer.getData(CANVAS_ASSET_DRAG_MIME)
    if (assetRaw) {
      try {
        const payload = JSON.parse(assetRaw) as CanvasAssetInsertPayload
        handleInsertFromAssetDrawer(payload, pt)
        return
      } catch {
        // Fallback to file drop
      }
    }
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleUploadLocalFiles(e.dataTransfer.files, pt)
    }
  }

  const handleUpdateNode = useCallback(
    (nodeId: string, patch: Partial<CanvasNode>) => {
      updateActiveProject((p) => ({
        ...p,
        nodes: p.nodes.map((n) => (n.id === nodeId ? ({ ...n, ...patch } as CanvasNode) : n)),
      }))
    },
    [updateActiveProject]
  )

  const handleDeleteNode = (nodeId: string) => {
    playMechanicalSwitch(0.86)
    const ctrl = abortControllersRef.current.get(nodeId)
    if (ctrl) {
      ctrl.abort()
      abortControllersRef.current.delete(nodeId)
    }
    if (pickingTargetId === nodeId) {
      setPickingTargetId(null)
    }
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: p.nodes.filter((n) => n.id !== nodeId),
        edges: p.edges.filter((edge) => edge.fromId !== nodeId && edge.toId !== nodeId),
      }),
      true
    )
    setSelectedIds((prev) => {
      if (!prev.has(nodeId)) return prev
      const next = new Set(prev)
      next.delete(nodeId)
      return next
    })
  }

  const duplicateNodesByIds = useCallback(
    (targetIds: Set<string>) => {
      if (targetIds.size === 0) return
      const expandedIds = new Set<string>(targetIds)
      for (const id of targetIds) {
        const found = activeProject.nodes.find((n) => n.id === id)
        if (found && found.kind === 'group') {
          for (const mid of getGroupMemberIds(found, activeProject.nodes, measuredHeights)) {
            expandedIds.add(mid)
          }
        }
      }

      const pickedNodes = activeProject.nodes.filter((n) => expandedIds.has(n.id))
      if (pickedNodes.length === 0) return
      const internalEdges = activeProject.edges.filter(
        (edge) => expandedIds.has(edge.fromId) && expandedIds.has(edge.toId)
      )

      const { nodes: rawClonedNodes, edges: clonedEdges } = cloneNodesSubset(
        pickedNodes,
        internalEdges,
        48,
        48
      )

      const idMap = new Map<string, string>()
      for (let i = 0; i < pickedNodes.length; i++) {
        idMap.set(pickedNodes[i].id, rawClonedNodes[i].id)
      }

      const clonedNodes = rawClonedNodes.map((cn) => {
        if (cn.kind !== 'image') return cn
        const baseTitle = cn.title.endsWith('· 副本') ? cn.title : `${cn.title} · 副本`
        return {
          ...cn,
          title: baseTitle,
          status: 'idle' as const,
          jobId: undefined,
          progressPercent: undefined,
          progressMessage: undefined,
          errorMessage: undefined,
          resultUrl: undefined,
          resultR2Key: undefined,
          resultJob: undefined,
          lastPromptUsed: undefined,
          lastProfileName: undefined,
          lastRefCount: undefined,
        }
      })

      // 保留来自未选中上游节点的输入连线，方便新分支直接复用上游条件做对照
      const inheritedExternalEdges: CanvasEdge[] = activeProject.edges
        .filter((edge) => !expandedIds.has(edge.fromId) && expandedIds.has(edge.toId))
        .map((edge) => {
          const mappedTo = idMap.get(edge.toId)
          if (!mappedTo) return null
          return {
            id: makeId('edge'),
            fromId: edge.fromId,
            toId: mappedTo,
          }
        })
        .filter((e): e is CanvasEdge => Boolean(e))

      playTypewriterKey()
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: [...p.nodes, ...clonedNodes],
          edges: [...p.edges, ...clonedEdges, ...inheritedExternalEdges],
        }),
        true
      )
      setSelectedIds(new Set(clonedNodes.map((n) => n.id)))
      toast.success(
        clonedNodes.length === 1 && clonedNodes[0].kind === 'image'
          ? '已复制生图分支并继承上游连线，可直接调整参数做对照'
          : `已复制 ${clonedNodes.length} 个节点`
      )
    },
    [activeProject.edges, activeProject.nodes, measuredHeights, updateActiveProject]
  )

  const handleDuplicateNode = (nodeId: string) => {
    duplicateNodesByIds(new Set([nodeId]))
  }

  const handleCycleTextPreset = (node: CanvasTextNode) => {
    playBrassDialTick()
    if (node.role === 'optics') {
      const idx = ((node.presetIndex ?? 0) + 1) % OPTICS_PRESETS.length
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: p.nodes.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  presetIndex: idx,
                  title: `光影 · ${OPTICS_PRESETS[idx].name}`,
                  text: OPTICS_PRESETS[idx].text,
                }
              : n
          ),
        }),
        true
      )
    } else if (node.role === 'atmos') {
      const idx = ((node.presetIndex ?? 0) + 1) % ATMOS_PRESETS.length
      updateActiveProject(
        (p) => ({
          ...p,
          nodes: p.nodes.map((n) =>
            n.id === node.id
              ? {
                  ...n,
                  presetIndex: idx,
                  title: `氛围 · ${ATMOS_PRESETS[idx].name}`,
                  text: ATMOS_PRESETS[idx].text,
                }
              : n
          ),
        }),
        true
      )
    }
  }

  const handleSpawnImageFromNode = (sourceNode: CanvasNode) => {
    const dims = getNodeDimensions(sourceNode, measuredHeights)
    const existingOutCount = activeProject.edges.filter((e) => e.fromId === sourceNode.id).length
    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const pos = findNonOverlappingPosition(
      sourceNode.x + dims.width + 116,
      sourceNode.y,
      320,
      412,
      activeProject.nodes,
      28,
      measuredHeights
    )
    const nextNode = createImageNode(pos.x, pos.y, {
      title:
        sourceNode.kind === 'image'
          ? `衍生分支 #${existingOutCount + 1}`
          : `生图分支 #${existingOutCount + 1}`,
      providerId: defaultBrush?.providerId,
      profileId: defaultBrush?.profile.profileId,
      resolution:
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
    })
    spawnNodeAt(nextNode, sourceNode.id)
  }

  const handleSpawnBranchesFromNode = (sourceNode: CanvasImageNode) => {
    const dims = getNodeDimensions(sourceNode, measuredHeights)
    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const defaultRes =
      defaultBrush?.profile.defaultResolution ??
      defaultBrush?.profile.resolutions[0]?.resolution
    const branches: Array<{ title: string; localPrompt: string; dy: number }> = [
      {
        title: '分支 · 近景特写',
        localPrompt: '保持人物特征与服装一致，推近为 85mm 浅景深半身特写，突出神态细节',
        dy: -240,
      },
      {
        title: '分支 · 氛围转场',
        localPrompt: '保持同一角色与构图，转换为黄昏逆光与电影感暖金暗调氛围',
        dy: 0,
      },
      {
        title: '分支 · 动态视角',
        localPrompt: '保持同一角色与穿搭，改为微低机位动态视角，增强画面纵深与张力',
        dy: 240,
      },
    ]

    playMechanicalSwitch(1.06)
    const createdNodes: CanvasImageNode[] = []
    const createdEdges: CanvasEdge[] = []
    let occupied = activeProject.nodes.slice()

    for (const branch of branches) {
      const pos = findNonOverlappingPosition(
        sourceNode.x + dims.width + 136,
        sourceNode.y + branch.dy,
        320,
        412,
        occupied,
        28,
        measuredHeights
      )
      const child = createImageNode(pos.x, pos.y, {
        title: branch.title,
        localPrompt: branch.localPrompt,
        aspectRatio: sourceNode.aspectRatio,
        stylePreset: sourceNode.stylePreset,
        providerId: sourceNode.providerId ?? defaultBrush?.providerId,
        profileId: sourceNode.profileId ?? defaultBrush?.profile.profileId,
        resolution: sourceNode.resolution ?? defaultRes,
      })
      createdNodes.push(child)
      createdEdges.push({
        id: makeId('edge'),
        fromId: sourceNode.id,
        toId: child.id,
      })
      occupied = [...occupied, child]
    }

    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [...p.nodes, ...createdNodes],
        edges: [...p.edges, ...createdEdges],
      }),
      true
    )
    setSelectedIds(new Set(createdNodes.map((n) => n.id)))
    toast.success('已展开 3 路待运行衍生分支，点任意分支即可按需生成')
  }

  const pickNon8kResolution = (
    profile: ProviderModelPublicInfo | undefined,
    preferred?: StudioResolution
  ): StudioResolution | undefined => {
    if (!profile) return undefined
    const pool = profile.resolutions.filter((r) => r.resolution !== '8K')
    if (preferred && pool.some((r) => r.resolution === preferred)) return preferred
    if (profile.defaultResolution && pool.some((r) => r.resolution === profile.defaultResolution)) {
      return profile.defaultResolution
    }
    return pool[0]?.resolution
  }

  const decomposeLayerTarget = (() => {
    const eligible = providers
      .filter((p) => p.enabled && p.configured)
      .flatMap((p) =>
        p.models.filter(
          (m) =>
            m.enabled &&
            m.configured &&
            m.supportsLayerDecompose === true &&
            m.supportsImageToImage !== false
        )
      )
    const chosen = eligible.find((m) => m.isDefault) ?? eligible[0] ?? null
    if (!chosen) return null
    const cost = getLayerDecomposeCreditCost(chosen.creditCost, user?.role)
    return {
      profileId: chosen.profileId,
      profileName: chosen.displayName,
      creditCost: cost,
    }
  })()

  const handleDecomposeLayersFromNode = (sourceNode: CanvasImageNode | CanvasAssetNode) => {
    const imageUrl =
      sourceNode.kind === 'image'
        ? sourceNode.resultUrl || ''
        : sourceNode.fullUrl || sourceNode.thumbUrl || ''
    if (!imageUrl) {
      toast.info('当前节点尚未生成图片，无法拆分图层')
      return
    }
    if (!user) {
      openAuthModal('login')
      toast.info('请先登录后使用画布拆分图层')
      return
    }
    if (!decomposeLayerTarget) {
      toast.error('当前暂无支持拆分图层的可用画笔')
      return
    }
    const r2Key =
      sourceNode.kind === 'image' ? sourceNode.resultR2Key : sourceNode.r2Key
    setPendingDecompose({ node: sourceNode, imageUrl, r2Key })
  }

  const handleConfirmDecomposeLayers = async () => {
    if (!pendingDecompose || !decomposeLayerTarget || decomposingLayers) return
    if (user && decomposeLayerTarget.creditCost > 0 && user.creditBalance < decomposeLayerTarget.creditCost) {
      toast.error(`积分不足：拆分图层需 ${decomposeLayerTarget.creditCost} 积分`)
      openAccountModal('redeem')
      return
    }
    const targetProjectId = activeProject.id
    const { node: sourceNode, imageUrl, r2Key } = pendingDecompose
    const dims = getNodeDimensions(sourceNode, measuredHeights)
    setPendingDecompose(null)
    setDecomposingLayers(true)
    const toastId = toast.loading('正在拆分背景与前景透明图层…')
    try {
      const res = await decomposeCanvasLayersApi({
        idempotencyKey: crypto.randomUUID(),
        imageUrl,
        ...(r2Key ? { r2Key } : {}),
        profileId: decomposeLayerTarget.profileId,
      })
      void refreshBootstrap()
      void refreshHistory()

      const targetProj = projectsRef.current.find((p) => p.id === targetProjectId)
      let occupied = targetProj ? targetProj.nodes.slice() : []
      const createdNodes: CanvasAssetNode[] = []
      const createdEdges: CanvasEdge[] = []
      const total = res.layers.length

      res.layers.forEach((layer, idx) => {
        const dy = (idx - (total - 1) / 2) * 320
        const pos = findNonOverlappingPosition(
          sourceNode.x + dims.width + 136,
          sourceNode.y + dy,
          248,
          292,
          occupied,
          28,
          measuredHeights
        )
        const child = createAssetNodeFromExternal({
          x: pos.x,
          y: pos.y,
          title: layer.label,
          sourceKind: 'history',
          thumbUrl: layer.imageUrl,
          fullUrl: layer.imageUrl,
          r2Key: layer.r2Key,
          contain: true,
          caption: `${sourceNode.title} · ${layer.label}`,
        })
        createdNodes.push(child)
        createdEdges.push({
          id: makeId('edge'),
          fromId: sourceNode.id,
          toId: child.id,
        })
        occupied = [...occupied, child]
      })

      if (activeProjectIdRef.current === targetProjectId && targetProj) {
        undoStackRef.current.push({ nodes: targetProj.nodes, edges: targetProj.edges })
        if (undoStackRef.current.length > 40) undoStackRef.current.shift()
        redoStackRef.current = []
        syncHistoryCounts()
      }
      dirtyProjectIdsRef.current.add(targetProjectId)
      setContentVersion((v) => v + 1)
      setProjects((list) =>
        list.map((proj) =>
          proj.id === targetProjectId
            ? {
                ...proj,
                nodes: [...proj.nodes, ...createdNodes],
                edges: [...proj.edges, ...createdEdges],
                updatedAt: Date.now(),
              }
            : proj
        )
      )
      if (activeProjectIdRef.current === targetProjectId) {
        setSelectedIds(new Set(createdNodes.map((n) => n.id)))
      }
      playInkStamp()
      toast.success(`已拆出 ${createdNodes.length} 个独立图层并连线至画布`, { id: toastId })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '拆分图层失败，积分已退还', { id: toastId })
    } finally {
      setDecomposingLayers(false)
    }
  }

  const handleOpenLayeredSvgFromNode = (sourceNode: CanvasImageNode | CanvasAssetNode) => {
    const imageUrl =
      sourceNode.kind === 'image'
        ? sourceNode.resultUrl || ''
        : sourceNode.fullUrl || sourceNode.thumbUrl || ''
    const r2Key = sourceNode.kind === 'image' ? sourceNode.resultR2Key : sourceNode.r2Key
    setSvgDialog({
      open: true,
      fromNodeId: sourceNode.id,
      sourceRef: imageUrl
        ? {
            title: sourceNode.title,
            imageUrl,
            r2Key,
            aspectRatio: sourceNode.kind === 'image' ? sourceNode.aspectRatio : '3:4',
          }
        : null,
    })
  }

  const selectedVisualNodes = useMemo(
    () =>
      activeProject.nodes.filter(
        (n) =>
          selectedIds.has(n.id) &&
          (n.kind === 'asset' || (n.kind === 'image' && Boolean(n.resultUrl)))
      ),
    [activeProject.nodes, selectedIds]
  )

  const selectedGroupableCount = useMemo(
    () => activeProject.nodes.filter((n) => selectedIds.has(n.id) && n.kind !== 'group').length,
    [activeProject.nodes, selectedIds]
  )

  const handleFuseSelectedImages = () => {
    if (selectedVisualNodes.length !== 2) return
    const [nodeA, nodeB] = selectedVisualNodes
    if (!nodeA || !nodeB) return
    const dimsA = getNodeDimensions(nodeA, measuredHeights)
    const dimsB = getNodeDimensions(nodeB, measuredHeights)
    const rightX = Math.max(nodeA.x + dimsA.width, nodeB.x + dimsB.width) + 136
    const midY = Math.round((nodeA.y + nodeB.y) / 2)
    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const pos = findNonOverlappingPosition(
      rightX,
      midY,
      320,
      412,
      activeProject.nodes,
      28,
      measuredHeights
    )
    const fusedNode = createImageNode(pos.x, pos.y, {
      title: '双图融合',
      localPrompt: '自然融合两张参考图的主体特征、构图与光影质感，保持人物辨识度与整体色调和谐统一',
      providerId: defaultBrush?.providerId,
      profileId: defaultBrush?.profile.profileId,
      resolution:
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
    })
    playInkStamp()
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [...p.nodes, fusedNode],
        edges: [
          ...p.edges,
          { id: makeId('edge'), fromId: nodeA.id, toId: fusedNode.id },
          { id: makeId('edge'), fromId: nodeB.id, toId: fusedNode.id },
        ],
      }),
      true
    )
    setSelectedIds(new Set([fusedNode.id]))
    toast.success('已创建双图融合节点，点击生成即可合成')
  }

  const handleUngroupNodes = (groupIds: string[]) => {
    if (groupIds.length === 0) return
    const groupIdSet = new Set(groupIds)
    playMechanicalSwitch(0.95)
    const p = projectsRef.current.find((proj) => proj.id === activeProject.id)
    if (!p) return
    const remainingNodes = p.nodes.filter((n) => !(n.kind === 'group' && groupIdSet.has(n.id)))
    const remainingEdges = p.edges.filter(
      (edge) => !groupIdSet.has(edge.fromId) && !groupIdSet.has(edge.toId)
    )
    const existingKeys = new Set(remainingEdges.map((e) => `${e.fromId}=>${e.toId}`))
    const transferredEdges: CanvasEdge[] = []
    for (const groupId of groupIds) {
      const group = p.nodes.find((n) => n.id === groupId && n.kind === 'group')
      const memberIds =
        group && group.kind === 'group'
          ? getGroupMemberIds(group, p.nodes, measuredHeights).filter((id) => !groupIdSet.has(id))
          : []
      const outgoing = p.edges.filter((edge) => edge.fromId === groupId && !groupIdSet.has(edge.toId))
      for (const edge of outgoing) {
        for (const mid of memberIds) {
          if (mid === edge.toId) continue
          const key = `${mid}=>${edge.toId}`
          if (existingKeys.has(key)) continue
          if (
            wouldCreateCycle(
              [...remainingEdges, ...transferredEdges],
              mid,
              edge.toId,
              remainingNodes,
              measuredHeights
            )
          ) {
            continue
          }
          existingKeys.add(key)
          transferredEdges.push({
            id: makeId('edge'),
            fromId: mid,
            toId: edge.toId,
          })
        }
      }
    }
    updateActiveProject(
      (prev) => ({
        ...prev,
        nodes: remainingNodes,
        edges: [...remainingEdges, ...transferredEdges],
      }),
      true
    )
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const gid of groupIds) next.delete(gid)
      return next
    })
    toast.info(
      transferredEdges.length > 0
        ? '已解散编组，原编组连线已继承至组内节点'
        : '已解散编组'
    )
  }

  const handleUngroupNode = (groupId: string) => handleUngroupNodes([groupId])

  const pollJobUntilSettled = useCallback(
    async (
      projectId: string,
      nodeId: string,
      jobId: string,
      nodeTitle: string,
      controller: AbortController,
      options?: {
        immediateFirstCheck?: boolean
        combinedPrompt?: string
        profileName?: string
        refCount?: number
      }
    ) => {
      const updateNode = (patch: Partial<CanvasImageNode>) =>
        updateProjectNodeById(projectId, nodeId, patch)

      try {
        let consecutiveErrors = 0
        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted) return
          if (round > 0 || !options?.immediateFirstCheck) {
            await new Promise((r) => window.setTimeout(r, 2500))
            if (controller.signal.aborted) return
          }
          let polled: { job: GenerationHistoryItem }
          try {
            polled = await fetchGenerationByIdApi(jobId)
            consecutiveErrors = 0
          } catch (err) {
            if (controller.signal.aborted) return
            if (err instanceof ApiError && err.status === 404) {
              updateNode({
                status: 'idle',
                jobId: undefined,
                progressPercent: undefined,
                progressMessage: undefined,
              })
              return
            }
            const isAuthError = err instanceof ApiError && (err.status === 401 || err.status === 403)
            consecutiveErrors += 1
            if (isAuthError || consecutiveErrors >= 3) {
              updateNode({
                status: 'failed',
                progressPercent: undefined,
                progressMessage: undefined,
                errorMessage: isAuthError
                  ? '登录状态已过期，请重新登录后查看进度'
                  : '进度查询中断，请稍后在「我的作品」查看结果',
              })
              return
            }
            continue
          }
          if (controller.signal.aborted) return

          if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
            const resultR2Key = polled.job.imageUrl.startsWith('/api/files/')
              ? polled.job.imageUrl.slice('/api/files/'.length)
              : undefined
            updateNode({
              status: 'succeeded',
              progressPercent: 100,
              progressMessage: undefined,
              errorMessage: undefined,
              pendingLocalEdit: undefined,
              jobId: polled.job.id,
              resultUrl: polled.job.imageUrl,
              resultR2Key,
              resultJob: compactResultJobForStorage(polled.job),
              ...(options?.combinedPrompt !== undefined
                ? { lastPromptUsed: options.combinedPrompt }
                : {}),
              ...(options?.profileName || polled.job.profileName
                ? { lastProfileName: options?.profileName || polled.job.profileName || undefined }
                : {}),
              ...(typeof options?.refCount === 'number'
                ? { lastRefCount: options.refCount }
                : {}),
            })
            toast.success(`「${nodeTitle}」生成完成`)
            void Promise.all([refreshBootstrap(), refreshHistory()])
            return
          }

          if (polled.job.status === 'cancelled') {
            updateNode({
              status: 'idle',
              jobId: undefined,
              progressPercent: undefined,
              progressMessage: undefined,
              errorMessage: undefined,
            })
            toast.info(`「${nodeTitle}」已取消，积分已退还`)
            void Promise.all([refreshBootstrap(), refreshHistory()])
            return
          }

          if (polled.job.status === 'failed') {
            updateNode({
              status: 'failed',
              progressPercent: undefined,
              progressMessage: undefined,
              errorMessage: polled.job.errorMessage || '生成失败，积分已自动退还',
            })
            void refreshBootstrap()
            return
          }

          const ahead = Math.max(0, polled.job.queueInfo?.aheadCount ?? 0)
          updateNode({
            status: polled.job.status === 'queued' ? 'queued' : 'generating',
            progressPercent: polled.job.status === 'processing' ? 68 : 30,
            progressMessage:
              polled.job.status === 'processing'
                ? polled.job.liveProgress?.message || '正在绘制成图…'
                : ahead > 0
                  ? `云端排队中（前方 ${ahead} 项）…`
                  : '云端排队中…',
          })
        }

        updateNode({
          status: 'failed',
          progressPercent: undefined,
          progressMessage: undefined,
          errorMessage: '排队等待超时，请在「我的作品」中查看进度或重新尝试',
        })
        toast.error(`「${nodeTitle}」排队等待超时`)
        void refreshBootstrap()
      } finally {
        if (abortControllersRef.current.get(nodeId) === controller) {
          abortControllersRef.current.delete(nodeId)
        }
      }
    },
    [refreshBootstrap, refreshHistory, updateProjectNodeById]
  )

  const activePollingSig = useMemo(() => {
    const parts: string[] = []
    for (const proj of projects) {
      for (const n of proj.nodes) {
        if (n.kind === 'image' && (n.status === 'queued' || n.status === 'generating')) {
          parts.push(`${proj.id}:${n.id}:${n.jobId || ''}:${n.status}`)
        }
      }
    }
    return parts.join('|')
  }, [projects])

  // 加载/刷新/登录后自动恢复仍在排队或生成中的节点轮询（仅在活跃任务签名变动时触发，避免拖拽每帧遍历全部项目）
  useEffect(() => {
    if (!hydrated || !bootstrapLoaded || !cloudInitialSettled || !activePollingSig) return
    const currentProjects = projectsRef.current

    if (!user?.id) {
      for (const proj of currentProjects) {
        for (const n of proj.nodes) {
          if (n.kind === 'image' && (n.status === 'queued' || n.status === 'generating')) {
            updateProjectNodeById(proj.id, n.id, {
              status: n.resultUrl ? 'succeeded' : 'idle',
              progressPercent: undefined,
              progressMessage: undefined,
            })
          }
        }
      }
      return
    }

    for (const proj of currentProjects) {
      for (const n of proj.nodes) {
        if (n.kind !== 'image') continue
        if (n.status !== 'queued' && n.status !== 'generating') continue
        if (abortControllersRef.current.has(n.id)) continue
        if (!n.jobId) {
          updateProjectNodeById(proj.id, n.id, {
            status: n.resultUrl ? 'succeeded' : 'idle',
            progressPercent: undefined,
            progressMessage: undefined,
          })
          continue
        }
        const controller = new AbortController()
        abortControllersRef.current.set(n.id, controller)
        void pollJobUntilSettled(proj.id, n.id, n.jobId, n.title, controller, {
          immediateFirstCheck: true,
        })
      }
    }
  }, [
    hydrated,
    bootstrapLoaded,
    cloudInitialSettled,
    user?.id,
    activePollingSig,
    pollJobUntilSettled,
    updateProjectNodeById,
  ])

  const handleCancelImageNode = async (nodeId: string) => {
    const target = activeProject.nodes.find(
      (n): n is CanvasImageNode => n.id === nodeId && n.kind === 'image'
    )
    if (!target) return
    if (target.status === 'generating') return

    const targetProjectId = activeProject.id

    if (target.status === 'queued' && target.jobId) {
      if (cancellingNodeIds.has(nodeId)) return
      setCancellingNodeIds((prev) => {
        const next = new Set(prev)
        next.add(nodeId)
        return next
      })

      const ctrl = abortControllersRef.current.get(nodeId)
      if (ctrl) {
        ctrl.abort()
        abortControllersRef.current.delete(nodeId)
      }

      try {
        const res = await cancelQueuedGenerationApi(target.jobId)
        updateProjectNodeById(targetProjectId, nodeId, {
          status: 'idle',
          jobId: undefined,
          progressPercent: undefined,
          progressMessage: undefined,
        })
        await Promise.all([refreshBootstrap(), refreshHistory()])
        toast.success(
          res.refunded > 0
            ? `已取消排队，已全额退还 ${res.refunded} 积分`
            : '已取消排队任务'
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '取消排队失败，请刷新状态')
        const resumeCtrl = new AbortController()
        abortControllersRef.current.set(nodeId, resumeCtrl)
        void pollJobUntilSettled(targetProjectId, nodeId, target.jobId, target.title, resumeCtrl, {
          immediateFirstCheck: true,
        })
      } finally {
        setCancellingNodeIds((prev) => {
          const next = new Set(prev)
          next.delete(nodeId)
          return next
        })
      }
      return
    }

    const ctrl = abortControllersRef.current.get(nodeId)
    if (ctrl) {
      ctrl.abort()
      abortControllersRef.current.delete(nodeId)
    }
    updateProjectNodeById(targetProjectId, nodeId, {
      status: 'idle',
      jobId: undefined,
      progressPercent: undefined,
      progressMessage: undefined,
    })
  }

  // ==================== 画布节点原地云端 SSE 生图 ====================
  const handleRunImageNode = async (
    node: CanvasImageNode,
    graphOverride?: {
      nodes: CanvasNode[]
      edges: CanvasEdge[]
      localEdit?: InpaintSubmission['localEdit']
    }
  ) => {
    if (!user) {
      openAuthModal('login')
      toast.info('登录后即可在画布节点内直接生成图片')
      return
    }

    const resolved = resolveUpstreamInputs(
      node,
      graphOverride?.nodes ?? activeProject.nodes,
      graphOverride?.edges ?? activeProject.edges,
      measuredHeights
    )
    const cleanPrompt = resolved.combinedPrompt.trim()
    const mentionedCast = extractMentionedActors(cleanPrompt, userCharacters)
    const castRefsPayload = toCastReferenceInputs(mentionedCast)
    const refCount = resolved.refCount
    const effectiveRefCount = refCount + castRefsPayload.length
    if (cleanPrompt.length < 2 && effectiveRefCount === 0) {
      toast.info(
        cleanPrompt.length === 0
          ? '请先给该节点连入参考图，或填写至少 2 个字的画面描述'
          : '画面描述至少需要 2 个字，或连入至少 1 张参考图'
      )
      return
    }

    const brush =
      availableBrushes.find(
        (b) => b.providerId === node.providerId && b.profile.profileId === node.profileId
      ) ?? pickDefaultCanvasBrush(availableBrushes)

    if (!brush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }

    const activeResolution = pickNon8kResolution(brush.profile, node.resolution)

    const requiredCredits = getUserEffectiveCreditCost(
      getEffectiveProfileCreditCost(brush.profile, activeResolution),
      user.role
    )
    if (requiredCredits > 0 && user.creditBalance < requiredCredits) {
      toast.error(`当前积分不足（需要 ${requiredCredits} 积分，余额 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }

    // 检查是否存在未上传至 R2 的本地 blob URL
    const hasBlobOnly = resolved.recipe.extraImages?.some(
      (img) => img.url.startsWith('blob:') && !img.r2Key
    )
    if (hasBlobOnly) {
      toast.error('画布中有登录前放入的本地预览图，请登录后重新上传再参与生成')
      return
    }

    const usePromptMode = cleanPrompt.length >= 2
    const brushSupportsT2I = brush.profile.supportsTextToImage !== false
    const brushSupportsI2I = brush.profile.supportsImageToImage !== false
    if (effectiveRefCount === 0 && !brushSupportsT2I) {
      toast.error('所选画笔仅支持参考转绘，请先连入参考图或更换画笔')
      return
    }
    let autoTextFallback = false
    if (effectiveRefCount > 0 && !brushSupportsI2I) {
      if (
        !usePromptMode &&
        platform.textFallbackEnabled !== false &&
        brush.profile.supportsTextFallback !== false
      ) {
        autoTextFallback = true
      } else {
        toast.error('所选画笔仅支持纯文生图，请取消 @ 演员引用、断开图片连线或更换画笔')
        return
      }
    }
    const activeLocalEdit =
      graphOverride?.localEdit ??
      (node.pendingLocalEdit
        ? {
            ...node.pendingLocalEdit,
            instruction: cleanPrompt || node.pendingLocalEdit.instruction,
          }
        : undefined)
    const effectiveCheckRefCount = activeLocalEdit
      ? Math.max(effectiveRefCount, activeLocalEdit.guideUrl ? 2 : 1)
      : effectiveRefCount
    const canvasStitchedThreshold = brush.profile.stitchedAboveRefCount
    const canvasNeedsStitched = Boolean(
      !activeLocalEdit &&
        castRefsPayload.length === 0 &&
        refCount >= 2 &&
        (platform.sendStitchedSheet ||
          brush.profile.needsStitchedSheet ||
          (typeof canvasStitchedThreshold === 'number' &&
            effectiveCheckRefCount > canvasStitchedThreshold))
    )
    if (
      !autoTextFallback &&
      !canvasNeedsStitched &&
      effectiveCheckRefCount > 0 &&
      typeof brush.profile.maxRefImages === 'number' &&
      brush.profile.maxRefImages > 0 &&
      effectiveCheckRefCount > brush.profile.maxRefImages
    ) {
      toast.error(
        brush.profile.maxRefImages === 1
          ? `「${brush.profile.displayName}」仅支持单图编辑（当前需要 ${effectiveCheckRefCount} 张参考图），请保留 1 张或换用多图画笔`
          : `「${brush.profile.displayName}」最多支持 ${brush.profile.maxRefImages} 张参考图（当前连入 ${effectiveCheckRefCount} 张），请减少参考图或换用多图画笔`
      )
      return
    }
    for (const m of mentionedCast) {
      recordRecentActorUse(m.character.id)
    }

    const targetProjectId = activeProject.id
    const updateRunNode = (patch: Partial<CanvasImageNode>) =>
      updateProjectNodeById(targetProjectId, node.id, patch)

    const controller = new AbortController()
    abortControllersRef.current.get(node.id)?.abort()
    abortControllersRef.current.set(node.id, controller)

    updateRunNode({
      status: 'generating',
      jobId: undefined,
      progressPercent: 12,
      progressMessage: autoTextFallback ? '正在解析参考图内容…' : '正在连接生图引擎…',
      errorMessage: undefined,
      providerId: brush.providerId,
      profileId: brush.profile.profileId,
      resolution: activeResolution,
    })

    let handedOffToPoller = false
    try {
      let stitchedR2Key: string | undefined
      if (!activeLocalEdit && !autoTextFallback && refCount >= 2 && canvasNeedsStitched) {
        const { dataUrlToBlob, stitchRecipeCanvas } = await import('@/services/aiGenerator')
        const stitchMax = brush.profile.maxInputSize
        const stitchedDataUrl = await stitchRecipeCanvas(resolved.recipe, {
          sanitizeForCloud: true,
          ...(stitchMax ? { maxWidth: stitchMax.width, maxHeight: stitchMax.height } : {}),
        })
        const stitchedRes = await uploadReferenceFileApi({
          file: dataUrlToBlob(stitchedDataUrl),
          filename: 'stitched.jpg',
          purpose: 'stitched',
        })
        stitchedR2Key = stitchedRes.r2Key
      }

      const result = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          sourceKind: 'canvas',
          generationMode: activeLocalEdit || usePromptMode ? 'prompt' : 'recipe',
          ...(activeLocalEdit ? { localEdit: activeLocalEdit } : {}),
          ...(usePromptMode && !activeLocalEdit ? { userPrompt: cleanPrompt } : {}),
          provider: brush.providerId,
          modelProfileId: brush.profile.profileId,
          resolution: activeResolution,
          stylePreset: activeLocalEdit ? 'none' : node.stylePreset || 'none',
          aspectRatio: activeLocalEdit ? 'auto' : node.aspectRatio || '3:4',
          sceneNote: activeLocalEdit || usePromptMode ? '' : cleanPrompt,
          recipe: resolved.recipe,
          ...(castRefsPayload.length > 0 && !activeLocalEdit ? { castRefs: castRefsPayload } : {}),
          ...(stitchedR2Key && !activeLocalEdit ? { stitchedR2Key } : {}),
          ...(autoTextFallback && !activeLocalEdit ? { textFallbackOnly: true } : {}),
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            updateRunNode({
              status: p.stage === 'queued' ? 'queued' : 'generating',
              progressPercent: typeof p.percent === 'number' ? p.percent : 35,
              progressMessage: p.message || '正在绘制成图…',
              ...(p.jobId ? { jobId: p.jobId } : {}),
            })
          },
        }
      )

      if (result.kind === 'done') {
        const resultR2Key = result.job.imageUrl.startsWith('/api/files/')
          ? result.job.imageUrl.slice('/api/files/'.length)
          : undefined
        updateRunNode({
          status: 'succeeded',
          progressPercent: 100,
          progressMessage: undefined,
          errorMessage: undefined,
          pendingLocalEdit: undefined,
          jobId: result.job.id,
          resultUrl: result.job.imageUrl,
          resultR2Key,
          resultJob: compactResultJobForStorage(result.job),
          lastPromptUsed: cleanPrompt,
          lastProfileName: brush.profile.displayName || '默认画笔',
          lastRefCount: effectiveRefCount,
        })
        if (node.pendingLocalEdit) {
          // 首次局部重绘完成后自动断开“局部标注”红漆引导连线，避免后续点“重新生成”把红线涂抹当普通参考烤进成图
          setProjects((list) =>
            list.map((proj) => {
              if (proj.id !== targetProjectId) return proj
              const maskSourceIds = new Set(
                proj.nodes
                  .filter((n) => n.kind === 'asset' && n.title === '局部标注')
                  .map((n) => n.id)
              )
              if (maskSourceIds.size === 0) return proj
              const nextEdges = proj.edges.filter(
                (edge) => !(edge.toId === node.id && maskSourceIds.has(edge.fromId))
              )
              if (nextEdges.length === proj.edges.length) return proj
              return { ...proj, edges: nextEdges }
            })
          )
        }
        toast.success(`「${node.title}」已在画布生成完成`)
        void Promise.all([refreshBootstrap(), refreshHistory()])
        return
      }

      // 排队中任务：交由共享轮询器直至完成或失败
      const queuedJobId = result.job.id
      const ahead = Math.max(0, result.queueInfo.aheadCount)
      updateRunNode({
        status: 'queued',
        jobId: queuedJobId,
        progressPercent: 25,
        progressMessage: ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…',
      })
      handedOffToPoller = true
      await pollJobUntilSettled(targetProjectId, node.id, queuedJobId, node.title, controller, {
        immediateFirstCheck: false,
        combinedPrompt: cleanPrompt,
        profileName: brush.profile.displayName || '默认画笔',
        refCount: effectiveRefCount,
      })
    } catch (err) {
      if (controller.signal.aborted) return
      const msg = err instanceof Error ? err.message : '生图失败，请重试'
      updateRunNode({
        status: 'failed',
        progressPercent: undefined,
        progressMessage: undefined,
        errorMessage: msg,
      })
      toast.error(msg)
      void refreshBootstrap()
    } finally {
      if (!handedOffToPoller && abortControllersRef.current.get(node.id) === controller) {
        abortControllersRef.current.delete(node.id)
      }
    }
  }

  const handleInpaintSubmit = (payload: InpaintSubmission) => {
    const {
      sourceNode,
      instruction,
      localEdit,
      maskAssetUrl,
      maskR2Key,
      autoRun,
      pinCount,
      hasMaskStrokes,
    } = payload
    const dims = getNodeDimensions(sourceNode, measuredHeights)
    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)

    const newNodes: CanvasNode[] = []
    const newEdges: CanvasEdge[] = []
    let anchorX = sourceNode.x + dims.width + 112

    // 仅在“加入节点再微调”（非立即重绘）时把引导图节点放到画布；立即重绘时走干净专用 localEdit 通道，不在画布多塞冗余标注节点
    let maskNodeId: string | null = null
    if (!autoRun && maskAssetUrl) {
      const maskPos = findNonOverlappingPosition(
        anchorX,
        sourceNode.y + 44,
        236,
        288,
        activeProject.nodes,
        28,
        measuredHeights
      )
      const maskCaption =
        pinCount > 0 && hasMaskStrokes
          ? `图钉标注 ${pinCount} 处与涂抹区域`
          : pinCount > 0
            ? `图钉标注 ${pinCount} 处`
            : '局部修改位置引导'
      const maskNode = createAssetNodeFromExternal({
        sourceKind: 'upload',
        title: '局部标注',
        caption: maskCaption,
        thumbUrl: maskAssetUrl,
        fullUrl: maskAssetUrl,
        ...(maskR2Key ? { r2Key: maskR2Key } : {}),
        contain: true,
        x: maskPos.x,
        y: maskPos.y,
      })
      maskNodeId = maskNode.id
      newNodes.push(maskNode)
      anchorX = maskPos.x + 236 + 112
    }

    const renderPos = findNonOverlappingPosition(
      anchorX,
      sourceNode.y,
      320,
      412,
      [...activeProject.nodes, ...newNodes],
      28,
      measuredHeights
    )
    const sourceBrush = availableBrushes.find(
      (x) =>
        x.providerId === sourceNode.providerId && x.profile.profileId === sourceNode.profileId
    )
    const isBrushInpaintCompat = (b: FlatCanvasBrushOption) =>
      getProfileModeCompatibility(b.profile, 'recipe', {
        textFallbackEnabled: false,
        refCount: 2,
      }).compatible
    const inpaintBrush =
      (sourceBrush && isBrushInpaintCompat(sourceBrush) ? sourceBrush : null) ??
      availableBrushes.find(isBrushInpaintCompat) ??
      defaultBrush
    const inpaintRenderNode = createImageNode(renderPos.x, renderPos.y, {
      title: `${sourceNode.title.slice(0, 14)} · 局部重绘`,
      localPrompt: instruction,
      providerId: inpaintBrush?.providerId ?? sourceNode.providerId,
      profileId: inpaintBrush?.profile.profileId ?? sourceNode.profileId,
      resolution: pickNon8kResolution(inpaintBrush?.profile, sourceNode.resolution),
      aspectRatio: sourceNode.aspectRatio,
      stylePreset: sourceNode.stylePreset,
      pendingLocalEdit: localEdit,
    })

    newNodes.push(inpaintRenderNode)
    newEdges.push({
      id: makeId('edge'),
      fromId: sourceNode.id,
      toId: inpaintRenderNode.id,
    })
    if (maskNodeId) {
      newEdges.push({
        id: makeId('edge'),
        fromId: maskNodeId,
        toId: inpaintRenderNode.id,
      })
    }

    const nextNodes = [...activeProject.nodes, ...newNodes]
    const nextEdges = [...activeProject.edges, ...newEdges]
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [...p.nodes, ...newNodes],
        edges: [...p.edges, ...newEdges],
      }),
      true
    )
    setSelectedIds(new Set([inpaintRenderNode.id]))
    toast.success(autoRun ? '已发起局部重绘' : '已创建局部重绘分支')

    if (autoRun) {
      void handleRunImageNode(inpaintRenderNode, {
        nodes: nextNodes,
        edges: nextEdges,
        localEdit,
      })
    }
  }

  // ==================== 多项目管理操作 ====================
  const switchToProject = (projectId: string, opts?: { skipFlush?: boolean }) => {
    const prevId = activeProjectIdRef.current
    if (!opts?.skipFlush && user?.id && prevId && prevId !== projectId && dirtyProjectIdsRef.current.has(prevId)) {
      void flushProjectToCloud(prevId)
    }
    setActiveProjectId(projectId)
    setSelectedIds(new Set())
    setPickingTargetId(null)
    setContextMenu(null)
    clearHistory()
  }

  const handleLoadStarterIntoCurrentCanvas = () => {
    playInkStamp()
    const starter = createStarterProject(activeProject.name)
    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const nodes = starter.nodes.map((n) =>
      n.kind === 'image' && defaultBrush
        ? {
            ...n,
            providerId: defaultBrush.providerId,
            profileId: defaultBrush.profile.profileId,
            resolution:
              defaultBrush.profile.defaultResolution ??
              defaultBrush.profile.resolutions[0]?.resolution ??
              n.resolution,
          }
        : n
    )
    const firstImage = nodes.find((n) => n.kind === 'image')
    updateActiveProject(
      (p) => ({
        ...p,
        nodes,
        edges: starter.edges,
        pan: {
          x: Math.max(48, Math.round((viewportSize.width - 820) / 2)),
          y: Math.max(36, Math.round((viewportSize.height - 520) / 2)),
        },
        zoom: 0.94,
      }),
      true
    )
    setSelectedIds(firstImage ? new Set([firstImage.id]) : new Set())
    toast.success('已载入引导示范流程，点击「生成图片」即可体验')
  }

  const openDrawerOnTab = (tab: CanvasDrawerTab) => {
    setDrawerRequestedTab((prev) => ({ tab, seq: (prev?.seq ?? 0) + 1 }))
    setDrawerOpen(true)
  }

  const handleCreateProject = (blank = false) => {
    playInkStamp()
    const nextName = getNextCanvasName(projects)
    const next = blank ? createBlankProject(nextName) : createStarterProject(nextName)
    dirtyProjectIdsRef.current.add(next.id)
    setContentVersion((v) => v + 1)
    setProjects((prev) => [next, ...prev])
    switchToProject(next.id)
    toast.success(blank ? `已新建空白画布：${next.name}` : `已新建画布：${next.name}`)
  }

  const handleRenameProject = () => {
    setRenameDraft(activeProject.name)
    setRenameDialogOpen(true)
  }

  const handleConfirmRenameProject = () => {
    const clean = renameDraft.trim()
    if (!clean) return
    updateActiveProject((p) => ({ ...p, name: clean.slice(0, 32) }))
    setRenameDialogOpen(false)
    toast.success('已重命名画布')
  }

  const handleDuplicateProject = () => {
    playMechanicalSwitch(1.04)
    const sanitized = sanitizeProjectForStorage(activeProject)
    const copy: CanvasProject = {
      ...sanitized,
      id: makeId('proj'),
      name: `${activeProject.name} 副本`,
      updatedAt: Date.now(),
      nodes: sanitized.nodes.map((n) =>
        n.kind === 'image' && (n.status === 'generating' || n.status === 'queued')
          ? {
              ...n,
              status: n.resultUrl ? 'succeeded' : 'idle',
              jobId: undefined,
              progressPercent: undefined,
              progressMessage: undefined,
            }
          : n
      ),
    }
    dirtyProjectIdsRef.current.add(copy.id)
    setContentVersion((v) => v + 1)
    setProjects((prev) => [copy, ...prev])
    switchToProject(copy.id)
    toast.success(`已复制画布：${copy.name}`)
  }

  const handleDeleteProject = () => {
    const targetId = activeProject.id
    const targetProject = projects.find((p) => p.id === targetId)
    if (targetProject) {
      for (const n of targetProject.nodes) {
        const ctrl = abortControllersRef.current.get(n.id)
        if (ctrl) {
          ctrl.abort()
          abortControllersRef.current.delete(n.id)
        }
      }
    }
    dirtyProjectIdsRef.current.delete(targetId)
    lastCloudFingerprintByIdRef.current.delete(targetId)

    if (user?.id) {
      void deleteCloudCanvasProjectApi(targetId).catch(() => {})
    }
    if (projects.length <= 1) {
      const fresh = createStarterProject('创作画布 1')
      setProjects([fresh])
      switchToProject(fresh.id, { skipFlush: true })
      toast.info('已重置当前画布为初始模板')
      return
    }
    const rest = projects.filter((p) => p.id !== targetId)
    setProjects(rest)
    switchToProject(rest[0].id, { skipFlush: true })
    toast.success('已删除画布项目')
  }

  const handleApplyWorkflowTemplate = async (templateId: CanvasWorkflowTemplateId) => {
    playInkStamp()
    let pose: PoseItem | null = null
    let costumes: CostumeItem[] | undefined
    let portrait: PortraitItem | null = null

    if (templateId === 'outfit-swap') {
      try {
        const [posesRes, costumesList, portraitsList] = await Promise.all([
          qc.ensureQueryData(posesQuery),
          qc.ensureQueryData(costumesQuery),
          qc.ensureQueryData(portraitsQuery),
        ])
        pose = posesRes.items.find((p) => !p.source) ?? posesRes.items[0] ?? null
        costumes = costumesList.slice(0, 2)
        portrait = portraitsList[0] ?? null
      } catch {
        // 图库离线时自动降级为纯文本换装模板
      }
    }

    const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
    const rawProject = buildWorkflowTemplateProject(templateId, {
      pose,
      costumes,
      portrait,
    })

    // 为模板中所有生图节点自动绑定默认画笔
    const hydratedNodes = rawProject.nodes.map((n) => {
      if (n.kind !== 'image' || !defaultBrush) return n
      return {
        ...n,
        providerId: defaultBrush.providerId,
        profileId: defaultBrush.profile.profileId,
        resolution:
          defaultBrush.profile.defaultResolution ?? defaultBrush.profile.resolutions[0]?.resolution,
      }
    })
    const fit = computeFitViewport(hydratedNodes)
    const nextProject: CanvasProject = {
      ...rawProject,
      ...fit,
      nodes: hydratedNodes,
    }

    dirtyProjectIdsRef.current.add(nextProject.id)
    setContentVersion((v) => v + 1)
    setProjects((prev) => [nextProject, ...prev])
    switchToProject(nextProject.id)
    toast.success(`已创建模板画布：${nextProject.name}`)
  }

  const handleExportJson = () => {
    const clean = sanitizeProjectForStorage(activeProject)
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${activeProject.name.replace(/[\\/:*?"<>|]+/g, '_')}.castdeck-canvas.json`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast.success('已导出画布工程 JSON')
  }

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text()
      const imported = parseAndValidateCanvasProjectJson(
        text,
        file.name.replace(/\.json$/i, '') || getNextCanvasName(projects)
      )
      dirtyProjectIdsRef.current.add(imported.id)
      setContentVersion((v) => v + 1)
      setProjects((prev) => [imported, ...prev])
      switchToProject(imported.id)
      toast.success(`已导入画布：${imported.name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败')
    }
  }

  const handleAutoArrange = () => {
    playBrassDialTick()
    const arranged = autoLayoutCanvas(
      activeProject.nodes,
      activeProject.edges,
      measuredHeights
    )
    const fit = computeFitViewport(arranged)
    updateActiveProject((p) => ({ ...p, nodes: arranged, ...fit }), true)
    toast.success('已自动整理画布排版')
  }

  // ==================== 全局快捷键 & 剪贴板复制粘贴（模态安全 + 零闭包陈旧） ====================
  const isCanvasShortcutBlocked = (target: HTMLElement | null) => {
    if (
      zoomUrl ||
      publishJob ||
      inpaintNode ||
      pendingDecompose ||
      svgDialog.open ||
      renameDialogOpen ||
      deleteConfirmOpen
    ) {
      return true
    }
    if (
      document.querySelector(
        '[role="dialog"], [role="alertdialog"], [data-slot="sheet-content"], [data-slot="dialog-content"], [data-slot="popover-content"]'
      )
    ) {
      return true
    }
    if (
      target?.closest('[data-canvas-drawer="true"]') ||
      (document.activeElement instanceof HTMLElement &&
        document.activeElement.closest('[data-canvas-drawer="true"]'))
    ) {
      return true
    }
    return false
  }

  const handleGlobalKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null
    if (isCanvasShortcutBlocked(target)) return

    const typing =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)

    if (e.key === 'Escape') {
      if (pickingTargetId) {
        e.preventDefault()
        setPickingTargetId(null)
        return
      }
      if (wiringDraftRef.current) {
        e.preventDefault()
        wiringDraftRef.current = null
        setWiringDraft(null)
        setHoveredWireTargetId(null)
        return
      }
      if (contextMenu) {
        e.preventDefault()
        setContextMenu(null)
        return
      }
      if (!typing && selectedIds.size > 0) {
        e.preventDefault()
        setSelectedIds(new Set())
      }
      return
    }

    if (typing) return

    const mod = e.metaKey || e.ctrlKey
    const lower = e.key.toLowerCase()

    if (e.code === 'Space' && !e.repeat) {
      e.preventDefault()
      setSpacePanActive(true)
      return
    }

    if (!mod && !e.altKey) {
      if (lower === 'v') {
        e.preventDefault()
        setToolMode('select')
        return
      }
      if (lower === 'h') {
        e.preventDefault()
        setToolMode('pan')
        return
      }
      if (e.key === '0' && !e.shiftKey) {
        e.preventDefault()
        handleFitView()
        return
      }
      if (e.key === '1' && !e.shiftKey) {
        e.preventDefault()
        handleResetZoom()
        return
      }
    }

    if (mod && lower === 'z') {
      e.preventDefault()
      if (e.shiftKey) handleRedo()
      else handleUndo()
      return
    }
    if (mod && lower === 'y') {
      e.preventDefault()
      handleRedo()
      return
    }
    if (mod && lower === 'a') {
      e.preventDefault()
      setSelectedIds(new Set(activeProject.nodes.map((n) => n.id)))
      return
    }
    if (mod && lower === 'd' && selectedIds.size > 0) {
      e.preventDefault()
      duplicateNodesByIds(selectedIds)
      return
    }
    if (mod && lower === 'g') {
      e.preventDefault()
      if (e.shiftKey) {
        const selectedGroups = activeProject.nodes.filter(
          (n) => selectedIds.has(n.id) && n.kind === 'group'
        )
        if (selectedGroups.length > 0) {
          handleUngroupNodes(selectedGroups.map((g) => g.id))
        }
      } else {
        handleGroupSelected()
      }
      return
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.size > 0) {
      e.preventDefault()
      handleDeleteSelected()
    }
  })

  const handleGlobalKeyUp = useEffectEvent((e: KeyboardEvent) => {
    if (e.code === 'Space') {
      setSpacePanActive(false)
    }
  })

  const handleGlobalCopy = useEffectEvent((e: ClipboardEvent) => {
    const target = e.target as HTMLElement | null
    if (isCanvasShortcutBlocked(target)) return
    const typing =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    if (typing || selectedIds.size === 0) return
    handleCopySelected(e)
  })

  const handleGlobalPaste = useEffectEvent((e: ClipboardEvent) => {
    const target = e.target as HTMLElement | null
    if (isCanvasShortcutBlocked(target)) return

    const typing =
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    if (typing) return

    const items = Array.from(e.clipboardData?.items ?? [])
    const imageFiles = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f))

    if (imageFiles.length > 0) {
      e.preventDefault()
      void handleUploadLocalFiles(imageFiles)
      return
    }

    const plain = e.clipboardData?.getData('text/plain')?.trim() || ''
    const clip = clipboardRef.current
    if (clip && clip.nodes.length > 0) {
      const hasFresherExternalText =
        Boolean(plain) &&
        plain !== clip.markerText &&
        (clip.markerSynced || Date.now() - clip.copiedAt > 2000)

      if (!hasFresherExternalText) {
        e.preventDefault()
        handlePasteClipboard()
        return
      }
      // 检测到外部复制了全新文字，优先按文本粘贴并清理旧节点剪贴板标记
      clipboardRef.current = null
      setHasClipboard(false)
    }

    if (plain) {
      e.preventDefault()
      const c = getViewportWorldCenter()
      const pos = findNonOverlappingPosition(
        c.x - 138,
        c.y - 104,
        276,
        208,
        activeProject.nodes,
        28,
        measuredHeights
      )
      spawnNodeAt(createTextNode(pos.x, pos.y, 'prompt', plain))
      toast.success('已将剪贴板文字粘贴为画面描述节点')
    }
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => handleGlobalKeyDown(e)
    const onKeyUp = (e: KeyboardEvent) => handleGlobalKeyUp(e)
    const onBlur = () => setSpacePanActive(false)
    const onCopy = (e: ClipboardEvent) => handleGlobalCopy(e)
    const onPaste = (e: ClipboardEvent) => handleGlobalPaste(e)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('copy', onCopy)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  const nodeMap = useMemo(
    () => new Map(activeProject.nodes.map((n) => [n.id, n])),
    [activeProject.nodes]
  )

  const edgeGeometries = useMemo(() => {
    const list: Array<{
      edge: CanvasEdge
      from: CanvasNode
      d: string
      mid: { x: number; y: number }
      muted: boolean
    }> = []
    for (const edge of activeProject.edges) {
      const from = nodeMap.get(edge.fromId)
      const to = nodeMap.get(edge.toId)
      if (!from || !to) continue
      const p1 = getPortCoords(from, 'out', measuredHeights)
      const p2 = getPortCoords(to, 'in', measuredHeights)
      list.push({
        edge,
        from,
        d: buildBezierPath(p1.x, p1.y, p2.x, p2.y),
        mid: getBezierMidpoint(p1.x, p1.y, p2.x, p2.y),
        muted: Boolean(from.muted),
      })
    }
    return list
  }, [activeProject.edges, nodeMap, measuredHeights])

  const pickingTargetNode = pickingTargetId ? nodeMap.get(pickingTargetId) : undefined
  const pickedUpstreamSet = useMemo(() => {
    if (!pickingTargetId) return new Set<string>()
    return new Set(
      activeProject.edges.filter((e) => e.toId === pickingTargetId).map((e) => e.fromId)
    )
  }, [activeProject.edges, pickingTargetId])

  const contextTargetNode = contextMenu?.targetNodeId
    ? nodeMap.get(contextMenu.targetNodeId)
    : undefined

  const [drawerMounted, setDrawerMounted] = useState(drawerOpen)
  if (drawerOpen && !drawerMounted) setDrawerMounted(true)
  const [zoomMounted, setZoomMounted] = useState(false)
  if (zoomUrl !== null && !zoomMounted) setZoomMounted(true)
  const [publishMounted, setPublishMounted] = useState(false)
  if (publishJob !== null && !publishMounted) setPublishMounted(true)
  const [inpaintMounted, setInpaintMounted] = useState(false)
  if (inpaintNode !== null && !inpaintMounted) setInpaintMounted(true)
  const [svgMounted, setSvgMounted] = useState(false)
  if (svgDialog.open && !svgMounted) setSvgMounted(true)
  const [saveCastNode, setSaveCastNode] = useState<CanvasImageNode | null>(null)
  const [saveCastMounted, setSaveCastMounted] = useState(false)
  if (saveCastNode !== null && !saveCastMounted) setSaveCastMounted(true)
  const [helpDialogOpen, setHelpDialogOpen] = useState(false)

  const handleCutEdge = useCallback(
    (edgeId: string) => {
      playMechanicalSwitch(0.85)
      updateActiveProject(
        (p) => ({ ...p, edges: p.edges.filter((x) => x.id !== edgeId) }),
        true
      )
    },
    [updateActiveProject]
  )

  const handleJumpToWorldCenter = useCallback(
    (wx: number, wy: number) => {
      updateActiveProject(
        (p) => ({
          ...p,
          pan: {
            x: Math.round(viewportSize.width / 2 - wx * p.zoom),
            y: Math.round(viewportSize.height / 2 - wy * p.zoom),
          },
        }),
        false,
        true
      )
    },
    [updateActiveProject, viewportSize.height, viewportSize.width]
  )

  const nodeCardHandlersRef = useRef({
    onPointerDownNode: handleNodePointerDown,
    onContextMenuNode: handleNodeContextMenu,
    onStartWireFromOut: handleStartWireFromOut,
    onCompleteWireToIn: handleCompleteWireToIn,
    onStartPickRefs: handleStartPickRefs,
    onTogglePickRef: handleTogglePickRef,
    onResizeGroupStart: handleResizeGroupStart,
    onUpdateNode: handleUpdateNode,
    onDeleteNode: handleDeleteNode,
    onDuplicateNode: handleDuplicateNode,
    onSavePromptToVault: handleSavePromptToVault,
    onSaveImageToVault: handleSaveImageToVault,
    onSaveImageToCast: handleSaveImageToCast,
    onCycleTextPreset: handleCycleTextPreset,
    onSpawnImageFromNode: handleSpawnImageFromNode,
    onSpawnBranchesFromNode: handleSpawnBranchesFromNode,
    onDecomposeLayersFromNode: handleDecomposeLayersFromNode,
    onOpenLayeredSvgFromNode: handleOpenLayeredSvgFromNode,
    onRunImageNode: handleRunImageNode,
    onCancelImageNode: handleCancelImageNode,
    onUngroupNode: handleUngroupNode,
  })
  useEffect(() => {
    nodeCardHandlersRef.current = {
      onPointerDownNode: handleNodePointerDown,
      onContextMenuNode: handleNodeContextMenu,
      onStartWireFromOut: handleStartWireFromOut,
      onCompleteWireToIn: handleCompleteWireToIn,
      onStartPickRefs: handleStartPickRefs,
      onTogglePickRef: handleTogglePickRef,
      onResizeGroupStart: handleResizeGroupStart,
      onUpdateNode: handleUpdateNode,
      onDeleteNode: handleDeleteNode,
      onDuplicateNode: handleDuplicateNode,
      onSavePromptToVault: handleSavePromptToVault,
      onSaveImageToVault: handleSaveImageToVault,
      onSaveImageToCast: handleSaveImageToCast,
      onCycleTextPreset: handleCycleTextPreset,
      onSpawnImageFromNode: handleSpawnImageFromNode,
      onSpawnBranchesFromNode: handleSpawnBranchesFromNode,
      onDecomposeLayersFromNode: handleDecomposeLayersFromNode,
      onOpenLayeredSvgFromNode: handleOpenLayeredSvgFromNode,
      onRunImageNode: handleRunImageNode,
      onCancelImageNode: handleCancelImageNode,
      onUngroupNode: handleUngroupNode,
    }
  })

  const stableShouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    []
  )
  const stablePointerDownNode = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, node: CanvasNode) =>
      nodeCardHandlersRef.current.onPointerDownNode(e, node),
    []
  )
  const stableContextMenuNode = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>, node: CanvasNode) =>
      nodeCardHandlersRef.current.onContextMenuNode(e, node),
    []
  )
  const stableStartWireFromOut = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, node: CanvasNode) =>
      nodeCardHandlersRef.current.onStartWireFromOut(e, node),
    []
  )
  const stableCompleteWireToIn = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, node: CanvasNode) =>
      nodeCardHandlersRef.current.onCompleteWireToIn(e, node),
    []
  )
  const stableStartPickRefs = useCallback(
    (nodeId: string) => nodeCardHandlersRef.current.onStartPickRefs(nodeId),
    []
  )
  const stableTogglePickRef = useCallback(
    (nodeId: string) => nodeCardHandlersRef.current.onTogglePickRef(nodeId),
    []
  )
  const stableResizeGroupStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>, node: CanvasGroupNode) =>
      nodeCardHandlersRef.current.onResizeGroupStart(e, node),
    []
  )
  const stableUpdateNode = useCallback(
    (nodeId: string, patch: Partial<CanvasNode>) =>
      nodeCardHandlersRef.current.onUpdateNode(nodeId, patch),
    []
  )
  const stableDeleteNode = useCallback(
    (nodeId: string) => nodeCardHandlersRef.current.onDeleteNode(nodeId),
    []
  )
  const stableDuplicateNode = useCallback(
    (nodeId: string) => nodeCardHandlersRef.current.onDuplicateNode(nodeId),
    []
  )
  const stableSavePromptToVault = useCallback((node: CanvasTextNode) => {
    void nodeCardHandlersRef.current.onSavePromptToVault(node)
  }, [])
  const stableSaveImageToVault = useCallback((node: CanvasImageNode) => {
    void nodeCardHandlersRef.current.onSaveImageToVault(node)
  }, [])
  const stableSaveImageToCast = useCallback((node: CanvasImageNode) => {
    nodeCardHandlersRef.current.onSaveImageToCast(node)
  }, [])
  const stableCycleTextPreset = useCallback(
    (node: CanvasTextNode) => nodeCardHandlersRef.current.onCycleTextPreset(node),
    []
  )
  const stableSpawnImageFromNode = useCallback(
    (node: CanvasNode) => nodeCardHandlersRef.current.onSpawnImageFromNode(node),
    []
  )
  const stableSpawnBranchesFromNode = useCallback(
    (node: CanvasImageNode) => nodeCardHandlersRef.current.onSpawnBranchesFromNode(node),
    []
  )
  const stableDecomposeLayersFromNode = useCallback(
    (node: CanvasImageNode | CanvasAssetNode) =>
      nodeCardHandlersRef.current.onDecomposeLayersFromNode(node),
    []
  )
  const stableOpenLayeredSvgFromNode = useCallback(
    (node: CanvasImageNode | CanvasAssetNode) =>
      nodeCardHandlersRef.current.onOpenLayeredSvgFromNode(node),
    []
  )
  const stableRunImageNode = useCallback((node: CanvasImageNode) => {
    void nodeCardHandlersRef.current.onRunImageNode(node)
  }, [])
  const stableCancelImageNode = useCallback((id: string) => {
    void nodeCardHandlersRef.current.onCancelImageNode(id)
  }, [])
  const stableUngroupNode = useCallback(
    (groupId: string) => nodeCardHandlersRef.current.onUngroupNode(groupId),
    []
  )
  const stableZoomImage = useCallback((url: string, title: string) => {
    setZoomUrl({ url, title })
  }, [])
  const stablePublishJob = useCallback((job: GenerationHistoryItem) => {
    setPublishJob(job)
  }, [])
  const stableOpenInpaint = useCallback((node: CanvasImageNode) => {
    setInpaintNode(node)
  }, [])
  const stableCloseDrawer = useCallback(() => setDrawerOpen(false), [])
  const drawerHandlersRef = useRef({
    onInsert: handleInsertFromAssetDrawer,
    onFillSelectedNode: handleFillSelectedPrompt,
    onInsertWorkflow: handleInsertGalleryWorkflow,
    onUploadLocalFiles: handleUploadLocalFiles,
  })
  useEffect(() => {
    drawerHandlersRef.current = {
      onInsert: handleInsertFromAssetDrawer,
      onFillSelectedNode: handleFillSelectedPrompt,
      onInsertWorkflow: handleInsertGalleryWorkflow,
      onUploadLocalFiles: handleUploadLocalFiles,
    }
  })
  const stableDrawerInsert = useCallback(
    (payload: CanvasAssetInsertPayload) => drawerHandlersRef.current.onInsert(payload),
    []
  )
  const stableDrawerFill = useCallback(
    (text: string) => drawerHandlersRef.current.onFillSelectedNode(text),
    []
  )
  const stableDrawerWorkflow = useCallback(
    (payload: CanvasGalleryWorkflowPayload) => drawerHandlersRef.current.onInsertWorkflow(payload),
    []
  )
  const stableDrawerUpload = useCallback((files: FileList | File[]) => {
    void drawerHandlersRef.current.onUploadLocalFiles(files)
  }, [])

  const activeFillTargetLabel = useMemo(() => {
    if (selectedIds.size !== 1) return null
    const id = Array.from(selectedIds)[0]
    const n = id ? nodeMap.get(id) : undefined
    if (!n || (n.kind !== 'text' && n.kind !== 'image')) return null
    return n.title
  }, [nodeMap, selectedIds])

  const canUndo = historyCounts.undo > 0
  const canRedo = historyCounts.redo > 0
  const isPanCursor = spacePanActive || toolMode === 'pan'

  const bgStyle =
    activeProject.bgPattern === 'dots'
      ? {
          backgroundImage:
            'radial-gradient(circle, rgba(168,136,74,0.34) 1.15px, transparent 1.15px)',
          backgroundSize: `${Math.round(24 * activeProject.zoom)}px ${Math.round(24 * activeProject.zoom)}px`,
          backgroundPosition: `${activeProject.pan.x}px ${activeProject.pan.y}px`,
        }
      : activeProject.bgPattern === 'grid'
        ? {
            backgroundImage:
              'linear-gradient(to right, rgba(168,136,74,0.13) 1px, transparent 1px), linear-gradient(to bottom, rgba(168,136,74,0.13) 1px, transparent 1px)',
            backgroundSize: `${Math.round(32 * activeProject.zoom)}px ${Math.round(32 * activeProject.zoom)}px`,
            backgroundPosition: `${activeProject.pan.x}px ${activeProject.pan.y}px`,
          }
        : undefined

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#F7F6F2] dark:bg-[#121110]">
      {/* 隐藏文件上传与 JSON 导入输入框 */}
      <input
        ref={fileUploadInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadLocalFiles(e.target.files)
            e.target.value = ''
          }
        }}
      />
      <input
        ref={jsonImportInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) {
            void handleImportJson(f)
            e.target.value = ''
          }
        }}
      />

      {/* ==================== 精简顶栏 ==================== */}
      <header className="atelier-glass max-sm:ed-fade-mask-x no-scrollbar relative z-30 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto overscroll-x-contain border-x-0 border-t-0 border-b border-border/80 px-3 py-2 text-foreground sm:overflow-visible sm:px-4">
        <h1 className="sr-only">无限画布</h1>
        <span
          aria-hidden="true"
          className="ks-foil-hairline pointer-events-none absolute inset-x-0 bottom-0 h-[1px]"
        />

        {/* 左区：项目切换 + 模板库 + 云端同步 */}
        <div className="flex shrink-0 items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="切换或管理画布项目"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[#E5A918]/45 bg-[#E5A918]/14 px-3 text-xs font-bold text-[#855B00] transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#E5A918]/24 active:scale-[0.97] dark:text-[#F5C443]"
              >
                <LayoutGridIcon className="size-3.5" />
                <span className="max-w-[140px] truncate">{activeProject.name}</span>
                <ChevronDownIcon className="size-3.5 opacity-75" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-60 rounded-2xl border border-border bg-popover p-1.5 shadow-2xl"
            >
              <div className="px-2.5 py-1 font-mono text-xs text-muted-foreground">
                画布项目（{projects.length}）
              </div>
              {projects.map((proj) => (
                <DropdownMenuItem
                  key={proj.id}
                  onClick={() => {
                    playMechanicalSwitch(1.02)
                    switchToProject(proj.id)
                  }}
                  className={cn(
                    'flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs',
                    proj.id === activeProject.id && 'bg-muted font-bold'
                  )}
                >
                  <span className="truncate">{proj.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {proj.nodes.length} 节点
                  </span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => handleCreateProject(true)}
                className="cursor-pointer rounded-xl text-xs"
              >
                <FolderPlusIcon className="mr-2 size-3.5 text-muted-foreground" />
                <span>新建空白画布</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => handleCreateProject(false)}
                className="cursor-pointer rounded-xl text-xs"
              >
                <SparklesIcon className="mr-2 size-3.5 text-[#E5A918]" />
                <span>新建引导画布</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleRenameProject} className="cursor-pointer rounded-xl text-xs">
                <PencilIcon className="mr-2 size-3.5 text-muted-foreground" />
                <span>重命名当前画布</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDuplicateProject} className="cursor-pointer rounded-xl text-xs">
                <CopyIcon className="mr-2 size-3.5" />
                <span>复制当前画布</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleExportJson} className="cursor-pointer rounded-xl text-xs">
                <DownloadIcon className="mr-2 size-3.5" />
                <span>导出 JSON</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => jsonImportInputRef.current?.click()}
                className="cursor-pointer rounded-xl text-xs"
              >
                <UploadIcon className="mr-2 size-3.5" />
                <span>导入 JSON</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => setDeleteConfirmOpen(true)}
                className="cursor-pointer rounded-xl text-xs text-destructive"
              >
                <Trash2Icon className="mr-2 size-3.5" />
                <span>{projects.length <= 1 ? '重置画布' : '删除当前画布'}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="打开工作流模板库"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-semibold text-foreground transition-[scale,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/55 hover:text-[#855B00] active:scale-[0.97] dark:hover:text-[#F5C443]"
              >
                <LayoutTemplateIcon className="size-3.5 text-[#E5A918]" />
                <span>模板库</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-72 rounded-2xl border border-border bg-popover p-1.5 shadow-2xl"
            >
              <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                新建工作流模板
              </div>
              {CANVAS_WORKFLOW_TEMPLATES.map((tpl) => (
                <DropdownMenuItem
                  key={tpl.id}
                  onClick={() => void handleApplyWorkflowTemplate(tpl.id)}
                  className="flex cursor-pointer flex-col items-start gap-0.5 rounded-xl px-2.5 py-2"
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground">{tpl.title}</span>
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                      {tpl.badge}
                    </span>
                  </div>
                  <span className="text-xs leading-snug text-muted-foreground">{tpl.subtitle}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            onClick={() => void handleManualCloudSync()}
            aria-label={user ? '同步当前画布到云端' : '仅本地保存，登录后可云端同步'}
            title={
              user
                ? '点击立即同步到云端'
                : '当前仅保存在本地，登录后可跨设备云同步'
            }
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-[transform,scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-95',
              effectiveCloudSyncState === 'synced'
                ? 'border-[#19857B]/45 bg-[#19857B]/12 text-[#116E65] hover:bg-[#19857B]/20 dark:bg-[#19857B]/18 dark:text-[#99F6E4]'
                : effectiveCloudSyncState === 'syncing'
                  ? 'border-[#E5A918]/45 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F5C443]'
                  : effectiveCloudSyncState === 'error'
                    ? 'border-destructive/45 bg-destructive/12 text-destructive'
                    : 'border-border/80 bg-secondary/50 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
            )}
          >
            {effectiveCloudSyncState === 'syncing' ? (
              <LoaderCircleIcon className="size-3.5 animate-spin" />
            ) : user ? (
              <CloudIcon className="size-3.5" />
            ) : (
              <CloudOffIcon className="size-3.5" />
            )}
            <span className="hidden sm:inline">
              {effectiveCloudSyncState === 'syncing'
                ? '同步中'
                : effectiveCloudSyncState === 'synced'
                  ? '已同步'
                  : effectiveCloudSyncState === 'error'
                    ? '同步重试'
                    : '仅本地'}
            </span>
          </button>
        </div>

        {/* 右区：多选上下文操作 + 撤销重做 + 整理排版 + 素材库 */}
        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {selectedGroupableCount >= 2 && (
            <button
              type="button"
              onClick={handleGroupSelected}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/50 bg-[#E5A918]/18 px-2.5 text-xs font-bold whitespace-nowrap text-[#855B00] hover:bg-[#E5A918]/28 dark:text-[#F5C443]"
            >
              <GroupIcon className="size-3.5" />
              <span>编组 ({selectedGroupableCount})</span>
            </button>
          )}

          {selectedVisualNodes.length === 2 && (
            <button
              type="button"
              onClick={handleFuseSelectedImages}
              title="将选中的 2 张图连线合成为新生图节点"
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/50 bg-[#19857B]/16 px-2.5 text-xs font-bold whitespace-nowrap text-[#116E65] hover:bg-[#19857B]/25 dark:text-[#5EEAD4]"
            >
              <CombineIcon className="size-3.5" />
              <span>双图融合</span>
            </button>
          )}

          <div className="inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-secondary/50 p-0.5">
            <button
              type="button"
              disabled={!canUndo}
              onClick={handleUndo}
              aria-label={`撤销 (${formatShortcut('Z')})`}
              title={`撤销 (${formatShortcut('Z')})`}
              className="flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-card disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2Icon className="size-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={handleRedo}
              aria-label={`重做 (${formatShortcut('Z', { shift: true })})`}
              title={`重做 (${formatShortcut('Z', { shift: true })})`}
              className="flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-card disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Redo2Icon className="size-3.5" />
            </button>
          </div>

          <button
            type="button"
            title="自动整理节点排版"
            aria-label="整理排版"
            onClick={handleAutoArrange}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-card/80 px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:border-[#E5A918]/50 hover:text-foreground"
          >
            <NetworkIcon className="size-3.5 text-[#855B00] dark:text-[#E5A918]" />
            <span className="hidden md:inline">整理排版</span>
          </button>

          <button
            type="button"
            aria-label={drawerOpen ? '关闭素材库' : '打开素材库'}
            onClick={() => {
              playMechanicalSwitch(drawerOpen ? 0.94 : 1.06)
              setDrawerOpen((o) => !o)
            }}
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold whitespace-nowrap transition-[transform,scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
              drawerOpen
                ? 'border-[#19857B]/65 bg-[#19857B]/18 text-[#116E65] dark:border-[#2DD4BF]/70 dark:bg-[#19857B]/30 dark:text-[#99F6E4]'
                : 'border-border/85 bg-card/80 text-foreground hover:border-[#19857B]/55'
            )}
          >
            <ImagesIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
            <span>素材库</span>
          </button>
        </div>
      </header>

      {/* ==================== 全屏无限画布视口 ==================== */}
      <div
        ref={viewportRef}
        data-impeccable-ignore="radial-spotlight-glow"
        onPointerDownCapture={handleViewportPointerDownCapture}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onContextMenu={handleContextMenu}
        onDragEnter={(e) => {
          e.preventDefault()
          const isInternalAsset = e.dataTransfer.types.includes(CANVAS_ASSET_DRAG_MIME)
          const hasFiles = e.dataTransfer.types.includes('Files')
          if (!isInternalAsset && hasFiles) {
            fileDragDepthRef.current += 1
            setIsDraggingFileOver(true)
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
        }}
        onDragLeave={() => {
          if (fileDragDepthRef.current > 0) {
            fileDragDepthRef.current -= 1
            if (fileDragDepthRef.current === 0) {
              setIsDraggingFileOver(false)
            }
          }
        }}
        onDrop={handleDropFiles}
        className={cn(
          'relative min-h-0 w-full flex-1 touch-none overscroll-none overflow-hidden select-none',
          isPanCursor ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        )}
        style={bgStyle}
      >
        {/* 窄屏 / 平板端左上角紧凑缩放控制胶囊（<1024px 始终可见且不遮挡底部创作坞） */}
        <div
          data-canvas-interactive="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="atelier-glass absolute top-3 left-3 z-20 inline-flex items-center gap-0.5 rounded-full border border-border/90 bg-card/92 p-1 shadow-md lg:hidden"
        >
          <button
            type="button"
            aria-label="缩小"
            title="缩小"
            onClick={() => adjustZoomCenter(-0.1)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/85 hover:bg-secondary"
          >
            <MinusIcon className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`当前缩放 ${Math.round(activeProject.zoom * 100)}%，点击重置为 100%`}
            title="重置为 100%"
            onClick={handleResetZoom}
            className="min-w-[42px] cursor-pointer px-1 text-center font-mono text-xs font-bold tabular-nums text-[#855B00] dark:text-[#F5C443]"
          >
            {Math.round(activeProject.zoom * 100)}%
          </button>
          <button
            type="button"
            aria-label="放大"
            title="放大"
            onClick={() => adjustZoomCenter(0.1)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/85 hover:bg-secondary"
          >
            <PlusIcon className="size-3.5" />
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-border/80" />
          <button
            type="button"
            aria-label="居中适配全部节点"
            title="居中适配"
            onClick={handleFitView}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <Maximize2Icon className="size-3.5" />
          </button>
        </div>

        {/* 参考点选模式顶部悬浮提示胶囊（层级低于抽屉 z-35，且在窄屏下位于缩放胶囊下方避免重叠） */}
        <AnimatePresence>
          {pickingTargetNode && (
            <motion.div
              key="picking-ref-banner"
              data-canvas-interactive="true"
              onPointerDown={(e) => e.stopPropagation()}
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
              className={cn(
                'atelier-glass absolute top-14 left-1/2 z-25 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full border border-[#D9381E]/45 bg-card/95 py-1.5 pr-1.5 pl-3.5 text-xs shadow-xl lg:top-3',
                drawerOpen && 'md:left-[calc((100%-352px)/2)]'
              )}
            >
              <Link2Icon className="size-3.5 shrink-0 text-[#D9381E]" />
              <span className="max-w-[200px] truncate font-medium text-foreground sm:max-w-none">
                点击节点接入「{pickingTargetNode.title}」
              </span>
              <button
                type="button"
                onClick={() => setPickingTargetId(null)}
                className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[#D9381E] px-2.5 text-xs font-bold text-white hover:opacity-90"
              >
                <CheckIcon className="size-3" />
                <span>完成</span>
              </button>
            </motion.div>
          )}
          {wiringDraft && !pickingTargetNode && (
            <motion.div
              key="wiring-draft-banner"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8 }}
              transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
              className={cn(
                'atelier-glass pointer-events-none absolute top-14 left-1/2 z-25 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-2 rounded-full border border-[#E5A918]/55 bg-card/95 px-3.5 py-1.5 text-xs shadow-xl lg:top-3',
                drawerOpen && 'md:left-[calc((100%-352px)/2)]'
              )}
            >
              <Link2Icon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
              <span className="truncate font-medium text-foreground">
                拖到目标节点松手连线，或拖到空白处松手直接新建生图节点 · Esc 取消
              </span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 空画布快速开始卡（0 节点时浮现，不遮挡右键/拖拽/底栏，加入任意节点即自动消失） */}
        <AnimatePresence>
          {activeProject.nodes.length === 0 && !isDraggingFileOver && (
            <motion.div
              key="canvas-empty-guide"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.98 }}
              transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
              className={cn(
                'pointer-events-none absolute inset-0 z-15 flex items-center justify-center p-3 pb-16 transition-[right] duration-200 sm:p-4 sm:pb-20',
                drawerOpen && 'md:right-[352px]'
              )}
            >
              <div
                data-canvas-interactive="true"
                onPointerDown={(e) => e.stopPropagation()}
                className="atelier-glass pointer-events-auto max-h-[calc(100%-7.5rem)] w-full max-w-[520px] overflow-y-auto rounded-3xl border border-border/90 bg-card/94 p-4 shadow-[0_20px_52px_rgba(20,18,14,0.12)] sm:p-5 dark:shadow-[0_20px_52px_rgba(0,0,0,0.48)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-foreground">从这里开始画布创作</div>
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-secondary/60 px-2.5 py-1 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">1 放图或写词</span>
                    <span aria-hidden="true">→</span>
                    <span className="font-semibold text-foreground">2 连线拼装</span>
                    <span aria-hidden="true">→</span>
                    <span className="font-semibold text-foreground">3 点击生图</span>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => spawnNonOverlappingCenterNode('image')}
                    className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-[#E5A918]/45 bg-[#E5A918]/10 p-3 text-left transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918] hover:bg-[#E5A918]/18"
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#E5A918]/20 text-[#855B00] dark:text-[#F5C443]">
                      <SparklesIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-foreground">文生图</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        放入一个生图节点，直接输入描述出图
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      autoConnectNextUploadRef.current = true
                      fileUploadInputRef.current?.click()
                    }}
                    className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-border/85 bg-secondary/45 p-3 text-left transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/60 hover:bg-secondary/80"
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-background/80 text-foreground">
                      <ImagePlusIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-foreground">本地上传</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        选图后自动连好生图节点，马上就能生成
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSvgDialog({ open: true, sourceRef: null })}
                    className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-border/85 bg-secondary/45 p-3 text-left transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/60 hover:bg-secondary/80 sm:col-span-2"
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#D9381E]/12 text-[#D9381E] dark:text-[#FF7A63]">
                      <TypeIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-foreground">活字排版 · 海报 / 人物卡</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        生成带可编辑文字层的海报或档案卡，点击文字即可免费改字、换色并导出 PNG / SVG
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openDrawerOnTab('gallery')}
                    className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-border/85 bg-secondary/45 p-3 text-left transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#19857B]/55 hover:bg-secondary/80"
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#19857B]/12 text-[#116E65] dark:text-[#5EEAD4]">
                      <ImagesIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-foreground">从画廊搭流程</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        挑选社区案例，一键生成完整连线
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleLoadStarterIntoCurrentCanvas}
                    className="group flex cursor-pointer items-start gap-3 rounded-2xl border border-border/85 bg-secondary/45 p-3 text-left transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/60 hover:bg-secondary/80"
                  >
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-background/80 text-[#855B00] dark:text-[#F5C443]">
                      <LayoutTemplateIcon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-foreground">载入引导示例</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                        放入一套现成连线示范，点生成即看效果
                      </span>
                    </span>
                  </button>
                </div>

                <div className="mt-3.5 border-t border-border/70 pt-3 text-center text-xs text-muted-foreground">
                  支持直接拖入本地图片 · {formatShortcut('V')} 粘贴截图或文字 · 拖节点右侧圆点可连线 · 右键空白处快速新建
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 外部拖拽图片覆盖提示 */}
        <AnimatePresence>
          {isDraggingFileOver && (
            <motion.div
              key="canvas-drop-overlay"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
              className="pointer-events-none absolute inset-4 z-40 flex items-center justify-center rounded-3xl border-2 border-dashed border-[#E5A918] bg-background/75 backdrop-blur-sm"
            >
              <motion.div
                initial={prefersReduced ? false : { scale: 0.96, y: 6 }}
                animate={{ scale: 1, y: 0 }}
                exit={prefersReduced ? undefined : { scale: 0.97, y: 4 }}
                transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                className="rounded-2xl border border-[#E5A918]/50 bg-card px-6 py-4 text-center text-foreground shadow-2xl"
              >
                <UploadIcon className="mx-auto mb-2 size-7 text-[#855B00] dark:text-[#F5C443]" />
                <div className="text-sm font-bold">松开鼠标，将本地图片放入画布</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  支持多图同时拖入，连线即可参与参考生成
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 框选矩形（纯 DOM ref 驱动，框选全程零 React 重渲染） */}
        <div
          ref={marqueeOverlayRef}
          aria-hidden="true"
          style={{ display: 'none' }}
          className="pointer-events-none absolute z-40 rounded-xl border border-[#E5A918] bg-[#E5A918]/12"
        />

        {/* 无限坐标世界容器 */}
        <div
          ref={worldRef}
          className="absolute inset-0 origin-top-left"
          style={{
            transform: `translate3d(${activeProject.pan.x}px, ${activeProject.pan.y}px, 0) scale(${activeProject.zoom})`,
          }}
        >
          {/* SVG 自由端口贝塞尔连线层与断开按钮（独立 memo 组件，连线悬停不重渲染任何节点卡） */}
          <CanvasEdgeLayer
            edgeGeometries={edgeGeometries}
            wiringDraft={wiringDraft}
            wiringDraftPathRef={wiringDraftPathRef}
            onCutEdge={handleCutEdge}
          />

          {/* 渲染所有画布节点 */}
          {activeProject.nodes.map((node) => {
            const canPickAsUpstream =
              Boolean(pickingTargetId) &&
              node.id !== pickingTargetId &&
              !wouldCreateCycle(
                activeProject.edges,
                node.id,
                pickingTargetId!,
                activeProject.nodes,
                measuredHeights,
                groupMemberMap
              )
            const isValidTarget = Boolean(wiringDraft && validWireTargetIds.has(node.id))
            return (
              <CanvasNodeCard
                key={node.id}
                node={node}
                allNodes={activeProject.nodes}
                allEdges={activeProject.edges}
                selected={selectedIds.has(node.id)}
                selectedCount={selectedIds.size}
                isConnecting={Boolean(wiringDraft)}
                isValidDropTarget={isValidTarget}
                isWireTargetHovered={hoveredWireTargetId === node.id}
                pickingTargetId={pickingTargetId}
                isPickedUpstream={pickedUpstreamSet.has(node.id)}
                canPickAsUpstream={canPickAsUpstream}
                brushes={availableBrushes}
                stylePresets={stylePresets}
                userCharacters={userCharacters}
                isAuthenticated={Boolean(user)}
                isAdmin={user?.role === 'admin'}
                sendStitchedSheet={Boolean(platform.sendStitchedSheet)}
                textFallbackEnabled={platform.textFallbackEnabled !== false}
                userCredits={user?.creditBalance ?? 0}
                providersLoaded={providersLoaded}
                isCancelling={cancellingNodeIds.has(node.id)}
                measuredHeights={measuredHeights}
                onRegisterNodeEl={registerNodeEl}
                shouldSuppressClick={stableShouldSuppressClick}
                onPointerDownNode={stablePointerDownNode}
                onContextMenuNode={stableContextMenuNode}
                onStartWireFromOut={stableStartWireFromOut}
                onCompleteWireToIn={stableCompleteWireToIn}
                onStartPickRefs={stableStartPickRefs}
                onTogglePickRef={stableTogglePickRef}
                onResizeGroupStart={stableResizeGroupStart}
                onUpdateNode={stableUpdateNode}
                onDeleteNode={stableDeleteNode}
                onDuplicateNode={stableDuplicateNode}
                onSavePromptToVault={stableSavePromptToVault}
                onSaveImageToVault={stableSaveImageToVault}
                onSaveImageToCast={stableSaveImageToCast}
                onCycleTextPreset={stableCycleTextPreset}
                onSpawnImageFromNode={stableSpawnImageFromNode}
                onSpawnBranchesFromNode={stableSpawnBranchesFromNode}
                onDecomposeLayersFromNode={
                  decomposeLayerTarget ? stableDecomposeLayersFromNode : undefined
                }
                onOpenLayeredSvgFromNode={stableOpenLayeredSvgFromNode}
                onRunImageNode={stableRunImageNode}
                onCancelImageNode={stableCancelImageNode}
                onUngroupNode={stableUngroupNode}
                onZoomImage={stableZoomImage}
                onPublishJob={stablePublishJob}
                onOpenInpaint={stableOpenInpaint}
              />
            )
          })}
        </div>

        {/* 右键上下文菜单（区分节点菜单与画布空白菜单） */}
        <AnimatePresence>
          {contextMenu && (
            <motion.div
              key={`${contextMenu.screenX}-${contextMenu.screenY}-${contextMenu.targetNodeId ?? 'blank'}`}
              data-canvas-interactive="true"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
              style={{ left: contextMenu.screenX, top: contextMenu.screenY }}
              className="atelier-glass absolute z-40 w-48 origin-top-left overflow-hidden rounded-2xl border border-border bg-popover/96 p-1.5 text-popover-foreground shadow-2xl"
            >
              {contextTargetNode ? (
                <>
                  <div className="truncate px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    {contextTargetNode.title}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      handleDuplicateNode(contextTargetNode.id)
                      setContextMenu(null)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <span>{contextTargetNode.kind === 'group' ? '复制编组' : '复制节点'}</span>
                    <CopyIcon className="size-3.5 text-muted-foreground" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleSpawnImageFromNode(contextTargetNode)
                      setContextMenu(null)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <span>派生生图</span>
                    <SparklesIcon className="size-3.5 text-[#E5A918]" />
                  </button>
                  {contextTargetNode.kind === 'image' && contextTargetNode.resultUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSpawnBranchesFromNode(contextTargetNode)
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>衍生 3 路分支</span>
                      <GitBranchIcon className="size-3.5 text-[#E5A918]" />
                    </button>
                  )}
                  {((contextTargetNode.kind === 'image' && contextTargetNode.resultUrl) ||
                    contextTargetNode.kind === 'asset') && (
                    <>
                      {decomposeLayerTarget && (
                        <button
                          type="button"
                          onClick={() => {
                            handleDecomposeLayersFromNode(contextTargetNode)
                            setContextMenu(null)
                          }}
                          className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                        >
                          <span>拆分图层</span>
                          <LayersIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          handleOpenLayeredSvgFromNode(contextTargetNode)
                          setContextMenu(null)
                        }}
                        className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        <span>活字排版</span>
                        <TypeIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                      </button>
                    </>
                  )}
                  {contextTargetNode.kind === 'text' && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleSavePromptToVault(contextTargetNode)
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>存为素材</span>
                      <BookmarkPlusIcon className="size-3.5 text-[#E5A918]" />
                    </button>
                  )}
                  {(contextTargetNode.kind === 'text' || contextTargetNode.kind === 'asset') && (
                    <button
                      type="button"
                      onClick={() => {
                        playMechanicalSwitch(contextTargetNode.muted ? 1.06 : 0.92)
                        handleUpdateNode(contextTargetNode.id, { muted: !contextTargetNode.muted })
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>{contextTargetNode.muted ? '恢复参与' : '暂停参与'}</span>
                      {contextTargetNode.muted ? (
                        <Volume2Icon className="size-3.5 text-muted-foreground" />
                      ) : (
                        <VolumeXIcon className="size-3.5 text-muted-foreground" />
                      )}
                    </button>
                  )}
                  {contextTargetNode.kind === 'group' && (
                    <button
                      type="button"
                      onClick={() => {
                        handleUngroupNode(contextTargetNode.id)
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>解散编组</span>
                      <UngroupIcon className="size-3.5 text-muted-foreground" />
                    </button>
                  )}
                  <div className="my-1 h-px bg-border/75" />
                  <button
                    type="button"
                    onClick={() => {
                      handleDeleteNode(contextTargetNode.id)
                      setContextMenu(null)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-destructive hover:bg-destructive/10"
                  >
                    <span>{contextTargetNode.kind === 'group' ? '删除编组' : '删除节点'}</span>
                    <Trash2Icon className="size-3.5" />
                  </button>
                </>
              ) : (
                <>
                  <div className="px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    在此处新建
                  </div>
                  {[
                    {
                      label: '画面描述',
                      action: () =>
                        spawnNodeAt(createTextNode(contextMenu.worldX, contextMenu.worldY, 'prompt')),
                    },
                    {
                      label: '光影',
                      action: () =>
                        spawnNodeAt(createTextNode(contextMenu.worldX, contextMenu.worldY, 'optics')),
                    },
                    {
                      label: '氛围',
                      action: () =>
                        spawnNodeAt(createTextNode(contextMenu.worldX, contextMenu.worldY, 'atmos')),
                    },
                    {
                      label: '生图节点',
                      action: () => {
                        const defaultBrush = pickDefaultCanvasBrush(availableBrushes)
                        spawnNodeAt(
                          createImageNode(contextMenu.worldX, contextMenu.worldY, {
                            providerId: defaultBrush?.providerId,
                            profileId: defaultBrush?.profile.profileId,
                            resolution:
                              defaultBrush?.profile.defaultResolution ??
                              defaultBrush?.profile.resolutions[0]?.resolution,
                          })
                        )
                      },
                    },
                    {
                      label: '编组',
                      action: () =>
                        spawnNodeAt(createGroupNode(contextMenu.worldX, contextMenu.worldY)),
                    },
                    {
                      label: '活字排版',
                      action: () => setSvgDialog({ open: true, sourceRef: null }),
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        item.action()
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.98]"
                    >
                      <span>{item.label}</span>
                      <PlusIcon className="size-3 text-[#855B00] dark:text-[#E5A918]" />
                    </button>
                  ))}
                  <div className="my-1 h-px bg-border/75" />
                  {hasClipboard && (
                    <button
                      type="button"
                      onClick={() => {
                        handlePasteClipboard({ x: contextMenu.worldX, y: contextMenu.worldY })
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>粘贴节点</span>
                      <ClipboardPasteIcon className="size-3.5 text-muted-foreground" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(true)
                      setContextMenu(null)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <span>打开素材库</span>
                    <ImagesIcon className="size-3.5 text-[#19857B]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleFitView()
                      setContextMenu(null)
                    }}
                    className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <span>居中适配</span>
                    <Maximize2Icon className="size-3.5 text-muted-foreground" />
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 底部统一悬浮工具区：Flex 自适应避免在 768px / 1024px / 1200px 与小地图或素材库抽屉碰撞 */}
        <div
          className={cn(
            'pointer-events-none absolute right-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 z-25 flex items-end justify-center gap-3 transition-[right] duration-200 lg:justify-between',
            drawerOpen && 'md:right-[352px]'
          )}
        >
          {/* 左下角：可展开小地图 + 视图缩放与快捷键胶囊（lg+ 展示） */}
          <div
            data-canvas-interactive="true"
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto hidden shrink-0 flex-col items-start gap-2 lg:flex"
          >
            <AnimatePresence>
              {minimapOpen && (
                <motion.div
                  key="canvas-minimap-panel"
                  initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                >
                  <CanvasMiniMap
                    nodes={activeProject.nodes}
                    edges={activeProject.edges}
                    pan={activeProject.pan}
                    zoom={activeProject.zoom}
                    viewportSize={viewportSize}
                    selectedIds={selectedIds}
                    measuredHeights={measuredHeights}
                    onJumpToWorldCenter={handleJumpToWorldCenter}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="atelier-glass inline-flex items-center gap-0.5 rounded-full border border-border/90 bg-card/92 p-1 shadow-[0_12px_30px_rgba(20,18,14,0.14)] dark:shadow-[0_12px_30px_rgba(0,0,0,0.48)]">
              <button
                type="button"
                onClick={() => {
                  playMechanicalSwitch(minimapOpen ? 0.94 : 1.06)
                  setMinimapOpen((v) => !v)
                }}
                aria-label="切换小地图"
                title={minimapOpen ? '收起小地图' : '展开小地图'}
                className={cn(
                  'flex size-7.5 cursor-pointer items-center justify-center rounded-full transition-colors',
                  minimapOpen
                    ? 'bg-[#E5A918]/20 text-[#855B00] dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                )}
              >
                <MapIcon className="size-3.5" />
              </button>

              <button
                type="button"
                onClick={handleFitView}
                aria-label="居中适配全部节点"
                title="居中适配 (0)"
                className="flex size-7.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <Maximize2Icon className="size-3.5" />
              </button>

              <button
                type="button"
                aria-label="切换画布底纹"
                title={`画布底纹：${BG_CYCLE.find((b) => b.id === activeProject.bgPattern)?.label ?? '点阵'}（点击切换）`}
                onClick={() => {
                  playBrassDialTick()
                  const currIdx = BG_CYCLE.findIndex((b) => b.id === activeProject.bgPattern)
                  const next = BG_CYCLE[(currIdx + 1) % BG_CYCLE.length]
                  updateActiveProject((p) => ({ ...p, bgPattern: next.id }))
                }}
                className="flex size-7.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <GridIcon className="size-3.5" />
              </button>

              <span className="mx-0.5 h-4 w-px bg-border/80" />

              <button
                type="button"
                aria-label="缩小"
                title="缩小"
                onClick={() => adjustZoomCenter(-0.1)}
                className="flex size-7.5 cursor-pointer items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-secondary"
              >
                <MinusIcon className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                aria-label={`当前缩放 ${Math.round(activeProject.zoom * 100)}%，点击重置为 100%`}
                className="min-w-[44px] cursor-pointer px-1 text-center font-mono text-xs font-bold tabular-nums text-[#855B00] hover:underline dark:text-[#F5C443]"
                title="重置为 100% (1)"
              >
                {Math.round(activeProject.zoom * 100)}%
              </button>
              <button
                type="button"
                aria-label="放大"
                title="放大"
                onClick={() => adjustZoomCenter(0.1)}
                className="flex size-7.5 cursor-pointer items-center justify-center rounded-full text-foreground/85 transition-colors hover:bg-secondary"
              >
                <PlusIcon className="size-3.5" />
              </button>

              <span className="mx-0.5 h-4 w-px bg-border/80" />

              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="快捷键与操作说明"
                    title="快捷键与操作说明"
                    className="flex size-7.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <HelpCircleIcon className="size-3.5" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  side="top"
                  align="start"
                  sideOffset={10}
                  className="w-80 rounded-2xl border border-border bg-card/95 p-3.5 shadow-xl backdrop-blur-md"
                >
                  <div className="mb-2 text-xs font-semibold text-foreground">3 步上手</div>
                  <ol className="mb-3 space-y-1 rounded-xl border border-border/70 bg-secondary/45 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
                    <li>1. 放参考图、拖入素材，或新建「画面描述」</li>
                    <li>2. 拖节点右侧圆点到「生图节点」（或点「连参考」）</li>
                    <li>3. 在生图节点选画笔并点击生成；拖线松手空白处可直接建节点</li>
                  </ol>
                  <div className="mb-2 text-xs font-semibold text-foreground">快捷键与操作</div>
                  <dl className="space-y-1.5 text-xs">
                    {[
                      { key: 'V / H', label: '切换选择框选 / 抓手平移' },
                      { key: 'Shift + 拖动', label: '框选多个节点' },
                      { key: '按住 Space / 中键', label: '临时平移画布' },
                      { key: '连参考 / 拖端口', label: '连接上游节点' },
                      { key: `${formatShortcut('Z')} / ${formatShortcut('Z', { shift: true })}`, label: '撤销 / 重做操作' },
                      { key: `${formatShortcut('C')} / ${formatShortcut('V')}`, label: '复制粘贴节点、截图或文字' },
                      { key: `${formatShortcut('D')} / ${formatShortcut('A')}`, label: '快速复制 / 全选节点' },
                      { key: `${formatShortcut('G')} / ${formatShortcut('G', { shift: true })}`, label: '编组 / 解散编组' },
                      { key: 'Delete / Backspace', label: '删除选中节点' },
                      { key: '0 / 1 / Esc', label: '居中适配 / 100% / 取消选择' },
                    ].map((item) => (
                      <div key={item.key} className="flex items-center justify-between gap-3">
                        <dt className="shrink-0 rounded-md border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-xs text-foreground">
                          {item.key}
                        </dt>
                        <dd className="text-right text-muted-foreground">{item.label}</dd>
                      </div>
                    ))}
                  </dl>
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* 底部居中悬浮创作坞 */}
          <div
            data-canvas-interactive="true"
            onPointerDown={(e) => e.stopPropagation()}
            className="atelier-glass no-scrollbar pointer-events-auto flex max-w-full min-w-0 items-center gap-1 overflow-x-auto rounded-full border border-border/90 bg-card/94 p-1 shadow-[0_14px_36px_rgba(20,18,14,0.16)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
          >
            {/* 模式切换：选择 / 平移 */}
            <div className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-secondary/65 p-0.5">
              <button
                type="button"
                onClick={() => {
                  playMechanicalSwitch(1.04)
                  setToolMode('select')
                }}
                aria-label="选择模式 (V)"
                title="选择与框选 (V)"
                className={cn(
                  'flex size-7.5 cursor-pointer items-center justify-center rounded-full transition-colors',
                  toolMode === 'select' && !spacePanActive
                    ? 'bg-foreground text-background shadow-xs dark:bg-[#E5A918] dark:text-[#151412]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <MousePointer2Icon className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  playMechanicalSwitch(0.96)
                  setToolMode('pan')
                }}
                aria-label="平移模式 (H)"
                title="抓手平移 (H / 按住 Space)"
                className={cn(
                  'flex size-7.5 cursor-pointer items-center justify-center rounded-full transition-colors',
                  toolMode === 'pan' || spacePanActive
                    ? 'bg-foreground text-background shadow-xs dark:bg-[#E5A918] dark:text-[#151412]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <HandIcon className="size-3.5" />
              </button>
            </div>

            <span className="mx-0.5 h-4 w-px shrink-0 bg-border/80" />

            {/* 节点快捷创建（按创作主次排序：生图 → 参考图 → 描述/拆词 → 编组） */}
            <button
              type="button"
              onClick={() => spawnNonOverlappingCenterNode('image')}
              title="新建生图节点：直接写词或连参考图出图"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/55 bg-[#E5A918]/16 px-3 text-xs font-bold whitespace-nowrap text-[#855B00] transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918] hover:bg-[#E5A918]/26 active:scale-[0.97] dark:text-[#F5C443]"
            >
              <SparklesIcon className="size-3.5" />
              <span>生图节点</span>
            </button>

            <button
              type="button"
              aria-label="本地上传参考图"
              onClick={() => {
                autoConnectNextUploadRef.current = false
                fileUploadInputRef.current?.click()
              }}
              title="本地上传参考图，连线后即可参与转绘"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary"
            >
              <ImagePlusIcon className="size-3.5 text-[#19857B]" />
              <span className="hidden sm:inline">本地上传</span>
            </button>

            <button
              type="button"
              onClick={() => spawnNonOverlappingCenterNode('prompt')}
              title="新建画面描述卡，连线到生图节点可复用画面描述"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary"
            >
              <PlusIcon className="size-3.5 text-[#D9381E]" />
              <span>画面描述</span>
            </button>

            <button
              type="button"
              onClick={() => spawnNonOverlappingCenterNode('optics')}
              title="新建光影词卡，连线到生图节点叠加布光与镜头"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <ApertureIcon className="size-3.5 text-[#855B00] dark:text-[#E5A918]" />
              <span>光影</span>
            </button>

            <button
              type="button"
              onClick={() => spawnNonOverlappingCenterNode('atmos')}
              title="新建氛围词卡，连线到生图节点叠加色调与质感"
              className="hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:inline-flex"
            >
              <SunIcon className="size-3.5 text-[#19857B]" />
              <span>氛围</span>
            </button>

            <button
              type="button"
              onClick={() => spawnNonOverlappingCenterNode('group')}
              title="新建编组框，打包整理多个相关节点"
              className="hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground xl:inline-flex"
            >
              <GroupIcon className="size-3.5 text-[#855B00] dark:text-[#E5A918]" />
              <span>编组</span>
            </button>

            <button
              type="button"
              onClick={() => setSvgDialog({ open: true, sourceRef: null })}
              title="打开活字排版：生成可编辑文字层的海报或人物卡"
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <TypeIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
              <span className="hidden sm:inline">活字排版</span>
            </button>

            {/* 窄屏 / 平板兜底更多菜单：承接折叠的氛围词卡、编组、切换底纹与 3 步上手 */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="更多画布工具"
                  title="更多画布工具"
                  className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground xl:hidden"
                >
                  <MoreHorizontalIcon className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                side="top"
                align="end"
                sideOffset={10}
                data-canvas-interactive="true"
                className="w-44 rounded-2xl border border-border bg-popover p-1.5 shadow-2xl"
              >
                <DropdownMenuItem
                  onClick={() => spawnNonOverlappingCenterNode('atmos')}
                  className="cursor-pointer rounded-xl text-xs md:hidden"
                >
                  <SunIcon className="mr-2 size-3.5 text-[#19857B]" />
                  <span>氛围词卡</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => spawnNonOverlappingCenterNode('group')}
                  className="cursor-pointer rounded-xl text-xs"
                >
                  <GroupIcon className="mr-2 size-3.5 text-[#855B00] dark:text-[#E5A918]" />
                  <span>新建编组</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator className="lg:hidden" />
                <DropdownMenuItem
                  onClick={() => {
                    playBrassDialTick()
                    const currIdx = BG_CYCLE.findIndex((b) => b.id === activeProject.bgPattern)
                    const next = BG_CYCLE[(currIdx + 1) % BG_CYCLE.length]
                    updateActiveProject((p) => ({ ...p, bgPattern: next.id }))
                  }}
                  className="cursor-pointer rounded-xl text-xs lg:hidden"
                >
                  <GridIcon className="mr-2 size-3.5 text-muted-foreground" />
                  <span>
                    切换底纹（{BG_CYCLE.find((b) => b.id === activeProject.bgPattern)?.label ?? '点阵'}）
                  </span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setHelpDialogOpen(true)}
                  className="cursor-pointer rounded-xl text-xs lg:hidden"
                >
                  <HelpCircleIcon className="mr-2 size-3.5 text-muted-foreground" />
                  <span>3 步上手</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* 选中节点时上下文删除按钮 */}
            {selectedIds.size > 0 && (
              <>
                <span className="mx-0.5 h-4 w-px shrink-0 bg-border/80" />
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  aria-label="删除选中节点"
                  title={`删除选中 (${selectedIds.size})`}
                  className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-destructive transition-colors hover:bg-destructive/12"
                >
                  <Trash2Icon className="size-3.5" />
                </button>
              </>
            )}
          </div>

          {/* 宽屏右侧对称占位，保证桌面创作坞视觉居中且不压左侧胶囊 */}
          <div aria-hidden="true" className="hidden shrink-0 xl:block xl:w-[140px]" />
        </div>

        {/* 右侧素材库抽屉（按需懒加载，首次打开后保活） */}
        {drawerMounted && (
          <Suspense fallback={null}>
            <CanvasAssetDrawer
              open={drawerOpen}
              requestedTab={drawerRequestedTab}
              onClose={stableCloseDrawer}
              history={history}
              activeFillTargetLabel={activeFillTargetLabel}
              onInsert={stableDrawerInsert}
              onFillSelectedNode={stableDrawerFill}
              onInsertWorkflow={stableDrawerWorkflow}
              onUploadLocalFiles={stableDrawerUpload}
            />
          </Suspense>
        )}
      </div>

      {/* 高清大图预览、投稿与局部改图弹窗（全部按需懒加载，避免撑大 /canvas 首屏分包） */}
      {zoomMounted && (
        <Suspense fallback={null}>
          <ImageViewer
            open={zoomUrl !== null}
            imageUrl={zoomUrl?.url || ''}
            title={zoomUrl?.title || '画布高清预览'}
            onOpenChange={(open) => {
              if (!open) setZoomUrl(null)
            }}
          />
        </Suspense>
      )}
      {publishMounted && (
        <Suspense fallback={null}>
          <PublishToGalleryDialog
            job={publishJob}
            open={publishJob !== null}
            onOpenChange={(open) => {
              if (!open) setPublishJob(null)
            }}
          />
        </Suspense>
      )}
      {inpaintMounted && (
        <Suspense fallback={null}>
          <CanvasInpaintDialog
            node={inpaintNode}
            open={inpaintNode !== null}
            isAuthenticated={Boolean(user)}
            creditCost={
              !inpaintNode
                ? 0
                : (() => {
                    const isBrushCompat = (x: FlatCanvasBrushOption) =>
                      getProfileModeCompatibility(x.profile, 'recipe', {
                        textFallbackEnabled: false,
                        refCount: 2,
                      }).compatible
                    const sourceBrush = availableBrushes.find(
                      (x) =>
                        x.providerId === inpaintNode.providerId &&
                        x.profile.profileId === inpaintNode.profileId
                    )
                    const b =
                      (sourceBrush && isBrushCompat(sourceBrush) ? sourceBrush : null) ??
                      availableBrushes.find(isBrushCompat) ??
                      null
                    if (!b) return 0
                    const res = pickNon8kResolution(b.profile, inpaintNode.resolution)
                    return getUserEffectiveCreditCost(
                      getEffectiveProfileCreditCost(b.profile, res),
                      user?.role
                    )
                  })()
            }
            onBeforeUpload={(autoRun) => {
              if (!inpaintNode) return false
              const isBrushCompat = (x: FlatCanvasBrushOption) =>
                getProfileModeCompatibility(x.profile, 'recipe', {
                  textFallbackEnabled: false,
                  refCount: 2,
                }).compatible
              const sourceBrush = availableBrushes.find(
                (x) =>
                  x.providerId === inpaintNode.providerId &&
                  x.profile.profileId === inpaintNode.profileId
              )
              const b =
                (sourceBrush && isBrushCompat(sourceBrush) ? sourceBrush : null) ??
                availableBrushes.find(isBrushCompat) ??
                null
              if (!b) {
                toast.error('当前暂无支持局部重绘的画笔，请联系管理员配置多图编辑画笔')
                return false
              }
              if (autoRun && user) {
                const res = pickNon8kResolution(b.profile, inpaintNode.resolution)
                const cost = getUserEffectiveCreditCost(
                  getEffectiveProfileCreditCost(b.profile, res),
                  user.role
                )
                if (cost > 0 && user.creditBalance < cost) {
                  toast.error(`当前积分不足（需要 ${cost} 积分，余额 ${user.creditBalance} 积分）`)
                  openAccountModal('redeem')
                  return false
                }
              }
              return true
            }}
            onRequireAuth={() => {
              reopenInpaintNodeIdRef.current = inpaintNode?.id ?? null
              setInpaintNode(null)
              openAuthModal('login')
              toast.info('请先登录后再上传局部标注并执行重绘')
            }}
            onOpenChange={(open) => {
              if (!open) setInpaintNode(null)
            }}
            onSubmit={handleInpaintSubmit}
          />
        </Suspense>
      )}

      {svgMounted && (
        <Suspense fallback={null}>
          <LayeredSvgEditorDialog
            open={svgDialog.open}
            onOpenChange={(open) => {
              if (!open) setSvgDialog((prev) => ({ ...prev, open: false }))
            }}
            sourceRef={svgDialog.sourceRef}
            onInsertPngToCanvas={(asset) => {
              const center = getViewportWorldCenter()
              const pos = findNonOverlappingPosition(
                center.x - 124,
                center.y - 146,
                248,
                292,
                activeProject.nodes,
                28,
                measuredHeights
              )
              const nextNode = createAssetNodeFromExternal({
                x: pos.x,
                y: pos.y,
                title: asset.title,
                sourceKind: 'upload',
                thumbUrl: asset.imageUrl,
                fullUrl: asset.imageUrl,
                r2Key: asset.r2Key,
                contain: true,
                caption: asset.title,
              })
              spawnNodeAt(nextNode, svgDialog.fromNodeId)
            }}
          />
        </Suspense>
      )}

      {saveCastMounted && (
        <Suspense fallback={null}>
          <SaveToCharacterDialog
            open={Boolean(saveCastNode?.resultUrl)}
            onOpenChange={(open) => {
              if (!open) setSaveCastNode(null)
            }}
            imageUrl={saveCastNode?.resultUrl ?? ''}
            defaultTitle={saveCastNode?.title || '画布作品'}
            defaultKind="work"
            r2Key={saveCastNode?.resultR2Key ?? null}
            sourceJobId={saveCastNode?.resultJob?.id ?? null}
          />
        </Suspense>
      )}

      <Dialog open={helpDialogOpen} onOpenChange={setHelpDialogOpen}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-md sm:max-w-md">
          <DialogHeader className="pr-8">
            <DialogTitle>3 步上手</DialogTitle>
          </DialogHeader>
          <ol className="space-y-1.5 rounded-xl border border-border/70 bg-secondary/45 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
            <li>1. 放参考图、拖入素材，或新建「画面描述」</li>
            <li>2. 拖节点右侧圆点到「生图节点」（或点「连参考」）</li>
            <li>3. 在生图节点选画笔并点击生成；拖线松手空白处可直接建节点</li>
          </ol>
          <dl className="space-y-1.5 text-xs">
            {[
              { key: 'V / H', label: '切换选择框选 / 抓手平移' },
              { key: '按住 Space', label: '临时平移画布' },
              { key: `${formatShortcut('Z')} / ${formatShortcut('Z', { shift: true })}`, label: '撤销 / 重做操作' },
              { key: `${formatShortcut('G')} / ${formatShortcut('G', { shift: true })}`, label: '编组 / 解散编组' },
              { key: '0 / 1 / Esc', label: '居中适配 / 100% / 取消选择' },
            ].map((item) => (
              <div key={item.key} className="flex items-center justify-between gap-3">
                <dt className="shrink-0 rounded-md border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-xs text-foreground">
                  {item.key}
                </dt>
                <dd className="text-right text-muted-foreground">{item.label}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(pendingDecompose)}
        onOpenChange={(open) => {
          if (!open) setPendingDecompose(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认拆分图层？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              将自动分离出补全后的纯净背景层与透明前景主体/元素层，并作为独立节点连线至当前画布右侧（失败自动全额退还积分）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={decomposingLayers}
              onClick={() => void handleConfirmDecomposeLayers()}
              className="skin-accent-btn border-0"
            >
              确认拆分图层
              {decomposeLayerTarget && decomposeLayerTarget.creditCost > 0
                ? ` · ${decomposeLayerTarget.creditCost} 积分`
                : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {projects.length <= 1 ? '确认重置当前画布？' : `确认删除「${activeProject.name}」？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {projects.length <= 1
                ? '将清空当前画布内的所有节点与连线并恢复初始模板，云端记录也会同步清除，此操作无法恢复。'
                : '将永久删除该画布项目及其云端记录，删除后无法恢复。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setDeleteConfirmOpen(false)
                handleDeleteProject()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {projects.length <= 1 ? '确认重置' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={renameDialogOpen} onOpenChange={setRenameDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader className="pr-8">
            <DialogTitle>重命名画布</DialogTitle>
          </DialogHeader>
          <Input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            maxLength={32}
            placeholder="输入新的画布名称"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleConfirmRenameProject()
            }}
            className="h-10 text-base sm:text-sm"
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRenameDialogOpen(false)}>
              取消
            </Button>
            <Button type="button" onClick={handleConfirmRenameProject}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
