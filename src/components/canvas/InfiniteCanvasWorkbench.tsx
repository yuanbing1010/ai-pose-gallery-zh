import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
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
  LayoutGridIcon,
  LayoutTemplateIcon,
  Link2Icon,
  LoaderCircleIcon,
  MapIcon,
  Maximize2Icon,
  MinusIcon,
  MousePointer2Icon,
  NetworkIcon,
  PlusIcon,
  Redo2Icon,
  SparklesIcon,
  SunIcon,
  Trash2Icon,
  Undo2Icon,
  UngroupIcon,
  UploadIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from 'lucide-react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { ImageViewer } from '@/components/common/ImageViewer'
import { PublishToGalleryDialog } from '@/components/gallery/PublishToGalleryDialog'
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
  createUserAssetApi,
  deleteCloudCanvasProjectApi,
  fetchCloudCanvasProjectsApi,
  fetchGenerationByIdApi,
  saveCloudCanvasProjectApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { idbGet, idbSet } from '@/lib/idbStorage'
import { toast } from '@/lib/notifications'
import {
  playBrassDialTick,
  playInkStamp,
  playMechanicalSwitch,
  playTypewriterKey,
} from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import { getEffectiveProfileCreditCost, getEffectiveStyleCatalog } from '../../../shared/studio'
import type { CostumeItem, GenerationHistoryItem, PortraitItem, PoseItem } from '@/types/gallery'
import {
  CANVAS_ASSET_DRAG_MIME,
  CanvasAssetDrawer,
  type CanvasAssetInsertPayload,
  type CanvasGalleryWorkflowPayload,
} from './CanvasAssetDrawer'
import { CanvasInpaintDialog, type InpaintSubmission } from './CanvasInpaintDialog'
import { CanvasMiniMap } from './CanvasMiniMap'
import { CanvasNodeCard, type FlatCanvasBrushOption } from './CanvasNodeCard'
import {
  ATMOS_PRESETS,
  autoLayoutCanvas,
  buildBezierPath,
  buildWorkflowTemplateProject,
  CANVAS_PROJECTS_IDB_KEY,
  CANVAS_WORKFLOW_TEMPLATES,
  cloneNodesSubset,
  createAssetNodeFromExternal,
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
  resolveUpstreamInputs,
  sanitizeProjectForStorage,
  wouldCreateCycle,
  type CanvasWorkflowTemplateId,
} from './canvasEngine'
import type {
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

export function InfiniteCanvasWorkbench() {
  const prefersReduced = useReducedMotion()
  const qc = useQueryClient()
  const {
    user,
    providers,
    platform,
    history,
    openAuthModal,
    openAccountModal,
    refreshBootstrap,
    refreshHistory,
  } = useStudio()

  const starter = useMemo(() => createStarterProject('创作画布 1'), [])
  const [projects, setProjects] = useState<CanvasProject[]>([starter])
  const [activeProjectId, setActiveProjectId] = useState<string>(starter.id)
  const [hydrated, setHydrated] = useState(false)
  const [cloudSyncState, setCloudSyncState] = useState<'local' | 'syncing' | 'synced' | 'error'>(
    'local'
  )
  const effectiveCloudSyncState: 'local' | 'syncing' | 'synced' | 'error' = user?.id
    ? cloudSyncState
    : 'local'
  const cloudLoadedUserRef = useRef<string | null>(null)
  const lastCloudPushedRef = useRef<string>('')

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
  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 760 })
  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)
  const [inpaintNode, setInpaintNode] = useState<CanvasImageNode | null>(null)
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
  const [marqueeRect, setMarqueeRect] = useState<{
    x: number
    y: number
    w: number
    h: number
  } | null>(null)
  const [wiringDraft, setWiringDraft] = useState<{
    fromId: string
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)
  const [isDraggingFileOver, setIsDraggingFileOver] = useState(false)

  // 撤销 / 重做历史栈与画布内剪贴板
  const undoStackRef = useRef<CanvasHistorySnapshot[]>([])
  const redoStackRef = useRef<CanvasHistorySnapshot[]>([])
  const clipboardRef = useRef<{ nodes: CanvasNode[]; edges: CanvasEdge[] } | null>(null)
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
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null)
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null)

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

  // 从 IndexedDB 恢复多项目画布状态（丢弃跨刷新失效的 blob: 临时图节点）
  useEffect(() => {
    let alive = true
    void idbGet<CanvasWorkspaceStore>(CANVAS_PROJECTS_IDB_KEY).then((saved) => {
      if (!alive) return
      if (saved && saved.version === 2 && Array.isArray(saved.projects) && saved.projects.length > 0) {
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
  }, [])

  // 防抖写入 IndexedDB
  useEffect(() => {
    if (!hydrated) return
    const timer = window.setTimeout(() => {
      const payload: CanvasWorkspaceStore = {
        version: 2,
        activeProjectId,
        projects: projects.map(sanitizeProjectForStorage),
      }
      void idbSet(CANVAS_PROJECTS_IDB_KEY, payload)
    }, 320)
    return () => window.clearTimeout(timer)
  }, [projects, activeProjectId, hydrated])

  // 登录后自动从 D1 拉取并合并云端画布项目（同 ID 取更新时间戳较新者）
  useEffect(() => {
    if (!hydrated) return
    if (!user?.id) {
      cloudLoadedUserRef.current = null
      return
    }
    if (cloudLoadedUserRef.current === user.id) return
    cloudLoadedUserRef.current = user.id

    let alive = true
    void Promise.resolve()
      .then(() => {
        if (alive) setCloudSyncState('syncing')
        return fetchCloudCanvasProjectsApi()
      })
      .then((res) => {
        if (!alive) return
        const cloudProjects = (res.projects || []) as unknown as CanvasProject[]
        if (cloudProjects.length > 0) {
          setProjects((localProjects) => {
            const merged = new Map<string, CanvasProject>()
            for (const lp of localProjects) merged.set(lp.id, lp)
            for (const cp of cloudProjects) {
              const existing = merged.get(cp.id)
              if (!existing || cp.updatedAt >= existing.updatedAt) {
                merged.set(cp.id, cp)
              }
            }
            return Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt)
          })
          // 若当前仍是未修改的默认引导空项目，则优先切到最新云端画布，并同步指纹避免首屏多余推送
          const firstCloudClean = sanitizeProjectForStorage(cloudProjects[0])
          lastCloudPushedRef.current = JSON.stringify({
            id: firstCloudClean.id,
            name: firstCloudClean.name,
            bgPattern: firstCloudClean.bgPattern,
            nodes: firstCloudClean.nodes,
            edges: firstCloudClean.edges,
          })
          setActiveProjectId((currId) => {
            if (currId === starter.id) {
              return cloudProjects[0].id
            }
            return currId
          })
        }
        setCloudSyncState('synced')
      })
      .catch(() => {
        if (!alive) return
        setCloudSyncState('error')
      })

    return () => {
      alive = false
    }
  }, [hydrated, user?.id, starter.id])

  // 登录后自动防抖推送当前活跃画布至 Cloudflare D1
  useEffect(() => {
    if (!hydrated || !user?.id || !activeProject) return
    const clean = sanitizeProjectForStorage(activeProject)
    const fingerprint = JSON.stringify({
      id: clean.id,
      name: clean.name,
      bgPattern: clean.bgPattern,
      nodes: clean.nodes,
      edges: clean.edges,
    })
    if (fingerprint === lastCloudPushedRef.current) return

    const timer = window.setTimeout(() => {
      setCloudSyncState('syncing')
      void saveCloudCanvasProjectApi(clean)
        .then(() => {
          lastCloudPushedRef.current = fingerprint
          setCloudSyncState('synced')
        })
        .catch(() => {
          setCloudSyncState('error')
        })
    }, 950)
    return () => window.clearTimeout(timer)
  }, [hydrated, user?.id, activeProject])

  const handleManualCloudSync = async () => {
    if (!user) {
      openAuthModal('login')
      toast.info('登录后即可开启画布项目跨设备云端同步')
      return
    }
    setCloudSyncState('syncing')
    try {
      const clean = sanitizeProjectForStorage(activeProject)
      await saveCloudCanvasProjectApi(clean)
      lastCloudPushedRef.current = JSON.stringify({
        id: clean.id,
        name: clean.name,
        bgPattern: clean.bgPattern,
        nodes: clean.nodes,
        edges: clean.edges,
      })
      setCloudSyncState('synced')
      toast.success('已将当前画布同步至云端')
    } catch (err) {
      setCloudSyncState('error')
      toast.error(err instanceof Error ? err.message : '云端同步失败，请稍后重试')
    }
  }

  // 监听视口尺寸以驱动小地图
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const update = () => {
      setViewportSize({
        width: el.clientWidth || 1280,
        height: el.clientHeight || 760,
      })
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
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
      if (!provider.enabled) continue
      for (const profile of provider.models) {
        if (!profile.enabled || !profile.configured) continue
        list.push({ providerId: provider.providerId, profile })
      }
    }
    if (list.length === 0) {
      for (const provider of providers) {
        for (const profile of provider.models) {
          if (profile.enabled) list.push({ providerId: provider.providerId, profile })
        }
      }
    }
    return list
  }, [providers])

  const stylePresets = useMemo(() => getEffectiveStyleCatalog(platform), [platform])

  const updateActiveProject = useCallback(
    (updater: (prev: CanvasProject) => CanvasProject, recordHistory = false) => {
      setProjects((list) =>
        list.map((proj) => {
          if (proj.id !== activeProject.id) return proj
          if (recordHistory) {
            undoStackRef.current.push({
              nodes: proj.nodes,
              edges: proj.edges,
            })
            if (undoStackRef.current.length > 40) undoStackRef.current.shift()
            redoStackRef.current = []
            syncHistoryCounts()
          }
          return { ...updater(proj), updatedAt: Date.now() }
        })
      )
    },
    [activeProject.id, syncHistoryCounts]
  )

  const updateProjectNodeById = useCallback(
    (projectId: string, nodeId: string, patch: Partial<CanvasNode>) => {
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
    playMechanicalSwitch(0.92)
    setProjects((list) =>
      list.map((proj) => {
        if (proj.id !== activeProject.id) return proj
        redoStackRef.current.push({ nodes: proj.nodes, edges: proj.edges })
        return { ...proj, nodes: snap.nodes, edges: snap.edges, updatedAt: Date.now() }
      })
    )
    syncHistoryCounts()
  }, [activeProject.id, syncHistoryCounts])

  const handleRedo = useCallback(() => {
    const snap = redoStackRef.current.pop()
    if (!snap) return
    playMechanicalSwitch(1.06)
    setProjects((list) =>
      list.map((proj) => {
        if (proj.id !== activeProject.id) return proj
        undoStackRef.current.push({ nodes: proj.nodes, edges: proj.edges })
        return { ...proj, nodes: snap.nodes, edges: snap.edges, updatedAt: Date.now() }
      })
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
      const dims = getNodeDimensions(n)
      minX = Math.min(minX, n.x)
      minY = Math.min(minY, n.y)
      maxX = Math.max(maxX, n.x + dims.width)
      maxY = Math.max(maxY, n.y + dims.height)
    }
    const padX = 28
    const padTop = 52
    const padBottom = 28
    const group = createGroupNode(
      minX - padX,
      minY - padTop,
      maxX - minX + padX * 2,
      maxY - minY + padTop + padBottom,
      `素材编组（${picked.length} 项）`
    )
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: [group, ...p.nodes],
      }),
      true
    )
    setSelectedIds(new Set([group.id]))
    toast.success('已创建编组：拖出编组右端即可打包连线')
  }, [activeProject.nodes, selectedIds, updateActiveProject])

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

  const handleCopySelected = useCallback(() => {
    if (selectedIds.size === 0) return
    const pickedNodes = activeProject.nodes.filter((n) => selectedIds.has(n.id))
    if (pickedNodes.length === 0) return
    const pickedEdges = activeProject.edges.filter(
      (e) => selectedIds.has(e.fromId) && selectedIds.has(e.toId)
    )
    clipboardRef.current = { nodes: pickedNodes, edges: pickedEdges }
    setHasClipboard(true)
    toast.success(`已复制 ${pickedNodes.length} 个节点`)
  }, [activeProject.edges, activeProject.nodes, selectedIds])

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
      clipboardRef.current = { nodes: clonedNodes, edges: clonedEdges }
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
      if (wouldCreateCycle(activeProject.edges, sourceNodeId, pickingTargetId)) {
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
    [activeProject.edges, pickingTargetId, updateActiveProject]
  )

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!rect) return { x: 200, y: 200 }
      return {
        x: (clientX - rect.left - activeProject.pan.x) / activeProject.zoom,
        y: (clientY - rect.top - activeProject.pan.y) / activeProject.zoom,
      }
    },
    [activeProject.pan, activeProject.zoom]
  )

  // 鼠标滚轮 / 触控板双指捏合以指针为中心平滑缩放
  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('textarea, select, [data-canvas-scrollable="true"]')) {
      return
    }
    e.preventDefault()
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const clampedDelta = Math.max(-120, Math.min(120, e.deltaY))
    const intensity = e.ctrlKey ? 0.006 : 0.0014
    const factor = Math.exp(-clampedDelta * intensity)
    const nextZoom = Math.min(2, Math.max(0.25, Number((activeProject.zoom * factor).toFixed(3))))
    if (nextZoom === activeProject.zoom) return
    const pointerX = e.clientX - rect.left
    const pointerY = e.clientY - rect.top
    const worldX = (pointerX - activeProject.pan.x) / activeProject.zoom
    const worldY = (pointerY - activeProject.pan.y) / activeProject.zoom
    const nextPanX = pointerX - worldX * nextZoom
    const nextPanY = pointerY - worldY * nextZoom
    updateActiveProject((p) => ({
      ...p,
      zoom: nextZoom,
      pan: { x: Math.round(nextPanX), y: Math.round(nextPanY) },
    }))
  }

  const setZoomCentered = useCallback(
    (targetZoom: number) => {
      const nextZoom = Math.min(2, Math.max(0.25, Number(targetZoom.toFixed(2))))
      const cx = viewportSize.width / 2
      const cy = viewportSize.height / 2
      const wx = (cx - activeProject.pan.x) / activeProject.zoom
      const wy = (cy - activeProject.pan.y) / activeProject.zoom
      updateActiveProject((p) => ({
        ...p,
        zoom: nextZoom,
        pan: { x: Math.round(cx - wx * nextZoom), y: Math.round(cy - wy * nextZoom) },
      }))
    },
    [activeProject.pan, activeProject.zoom, updateActiveProject, viewportSize]
  )

  const adjustZoomCenter = (delta: number) => {
    playBrassDialTick()
    setZoomCentered(activeProject.zoom + delta)
  }

  const handleResetZoom = () => {
    playBrassDialTick()
    setZoomCentered(1)
  }

  const computeFitViewport = (nodes: CanvasNode[]) => {
    if (nodes.length === 0) {
      return { pan: { x: 0, y: 0 }, zoom: 1 }
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of nodes) {
      const d = getNodeDimensions(n)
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
  }

  const handleFitView = () => {
    playBrassDialTick()
    const fit = computeFitViewport(activeProject.nodes)
    updateActiveProject((p) => ({ ...p, ...fit }))
  }

  const handleViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setContextMenu(null)
    if ((e.target as HTMLElement).closest('[data-canvas-interactive="true"]')) return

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
        originPanX: activeProject.pan.x,
        originPanY: activeProject.pan.y,
      }
      return
    }
    if (e.button !== 0) return

    e.currentTarget.setPointerCapture(e.pointerId)
    const shouldMarquee = !spacePanActive && (toolMode === 'select' || e.shiftKey)
    if (shouldMarquee) {
      const rect = viewportRef.current?.getBoundingClientRect()
      if (!rect) return
      dragRef.current = {
        mode: 'marquee',
        startClientX: e.clientX,
        startClientY: e.clientY,
        rectLeft: rect.left,
        rectTop: rect.top,
      }
      setMarqueeRect({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        w: 0,
        h: 0,
      })
      return
    }

    setSelectedIds(new Set())
    dragRef.current = {
      mode: 'pan',
      startClientX: e.clientX,
      startClientY: e.clientY,
      originPanX: activeProject.pan.x,
      originPanY: activeProject.pan.y,
    }
  }

  const handleNodePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    node: CanvasNode
  ) => {
    setContextMenu(null)
    if ((e.target as HTMLElement).closest('button, textarea, input, select, a, [data-canvas-port]')) {
      return
    }
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)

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

    // 如果拖的是 Group，自动把组内成员节点一起带着移动
    const movingIds = new Set<string>(nextSelected)
    for (const id of nextSelected) {
      const found = activeProject.nodes.find((n) => n.id === id)
      if (found && found.kind === 'group') {
        for (const mid of getGroupMemberIds(found, activeProject.nodes)) {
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
    }
  }

  const handleStartWireFromOut = (
    e: ReactPointerEvent<HTMLButtonElement>,
    node: CanvasNode
  ) => {
    playMechanicalSwitch(1.1)
    const out = getPortCoords(node, 'out')
    const pointerWorld = screenToWorld(e.clientX, e.clientY)
    setWiringDraft({
      fromId: node.id,
      x1: out.x,
      y1: out.y,
      x2: pointerWorld.x,
      y2: pointerWorld.y,
    })
  }

  const handleCompleteWireToIn = (
    _e: ReactPointerEvent<HTMLButtonElement>,
    targetNode: CanvasNode
  ) => {
    if (!wiringDraft) return
    const { fromId } = wiringDraft
    setWiringDraft(null)
    if (fromId === targetNode.id) return
    if (targetNode.kind !== 'image') {
      toast.info('请将连线接入「出图节点」的左侧输入端口')
      return
    }
    const alreadyExists = activeProject.edges.some(
      (edge) => edge.fromId === fromId && edge.toId === targetNode.id
    )
    if (alreadyExists) {
      toast.info('这两个节点已经连线')
      return
    }
    if (wouldCreateCycle(activeProject.edges, fromId, targetNode.id)) {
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
  }

  useEffect(() => {
    return () => {
      if (dragMoveRafRef.current !== null) {
        cancelAnimationFrame(dragMoveRafRef.current)
        dragMoveRafRef.current = null
      }
    }
  }, [])

  const flushPointerMove = (clientX: number, clientY: number) => {
    if (wiringDraft) {
      const pt = screenToWorld(clientX, clientY)
      setWiringDraft((prev) => (prev ? { ...prev, x2: pt.x, y2: pt.y } : null))
      return
    }

    const drag = dragRef.current
    if (!drag) return

    if (drag.mode === 'marquee') {
      const curX = clientX - drag.rectLeft
      const curY = clientY - drag.rectTop
      const startX = drag.startClientX - drag.rectLeft
      const startY = drag.startClientY - drag.rectTop
      setMarqueeRect({
        x: Math.min(startX, curX),
        y: Math.min(startY, curY),
        w: Math.abs(curX - startX),
        h: Math.abs(curY - startY),
      })
      return
    }

    if (drag.mode === 'resize-group') {
      const dx = (clientX - drag.startClientX) / activeProject.zoom
      const dy = (clientY - drag.startClientY) / activeProject.zoom
      updateActiveProject((p) => ({
        ...p,
        nodes: p.nodes.map((n) =>
          n.id === drag.groupId && n.kind === 'group'
            ? {
                ...n,
                width: Math.max(280, Math.round(drag.originW + dx)),
                height: Math.max(220, Math.round(drag.originH + dy)),
              }
            : n
        ),
      }))
      return
    }

    if (drag.mode !== 'nodes') return

    const dx = (clientX - drag.startClientX) / activeProject.zoom
    const dy = (clientY - drag.startClientY) / activeProject.zoom
    if (!drag.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
      drag.moved = true
      undoStackRef.current.push({
        nodes: activeProject.nodes,
        edges: activeProject.edges,
      })
      if (undoStackRef.current.length > 40) undoStackRef.current.shift()
      redoStackRef.current = []
      syncHistoryCounts()
    }

    updateActiveProject((p) => ({
      ...p,
      nodes: p.nodes.map((n) => {
        const origin = drag.origins.get(n.id)
        if (!origin) return n
        return {
          ...n,
          x: Math.round(origin.x + dx),
          y: Math.round(origin.y + dy),
        }
      }),
    }))
  }

  const handleViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current

    // 画布平移直接操作 DOM transform，拖拽全程零 React 重渲染，松手时统一落盘
    if (!wiringDraft && drag?.mode === 'pan') {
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

    if (!wiringDraft && !drag) return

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

  const handleViewportPointerUp = () => {
    if (dragMoveRafRef.current !== null) {
      cancelAnimationFrame(dragMoveRafRef.current)
      dragMoveRafRef.current = null
      const pos = pendingPointerPosRef.current
      pendingPointerPosRef.current = null
      if (pos) flushPointerMove(pos.clientX, pos.clientY)
    }

    if (pendingPanRef.current) {
      const committedPan = pendingPanRef.current
      pendingPanRef.current = null
      updateActiveProject((p) => ({
        ...p,
        pan: committedPan,
      }))
    }

    if (wiringDraft) {
      setWiringDraft(null)
    }
    const drag = dragRef.current
    if (drag?.mode === 'marquee' && marqueeRect) {
      const left = (marqueeRect.x - activeProject.pan.x) / activeProject.zoom
      const top = (marqueeRect.y - activeProject.pan.y) / activeProject.zoom
      const right = (marqueeRect.x + marqueeRect.w - activeProject.pan.x) / activeProject.zoom
      const bottom = (marqueeRect.y + marqueeRect.h - activeProject.pan.y) / activeProject.zoom
      const hits = new Set<string>()
      for (const n of activeProject.nodes) {
        const d = getNodeDimensions(n)
        const overlaps =
          n.x + d.width >= left && n.x <= right && n.y + d.height >= top && n.y <= bottom
        if (overlaps) hits.add(n.id)
      }
      setSelectedIds(hits)
      setMarqueeRect(null)
    }
    dragRef.current = null
  }

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('textarea, input, select')) return
    e.preventDefault()
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const world = screenToWorld(e.clientX, e.clientY)
    setContextMenu({
      screenX: Math.min(rect.width - 216, Math.max(12, e.clientX - rect.left)),
      screenY: Math.min(rect.height - 290, Math.max(12, e.clientY - rect.top)),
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
      screenY: Math.min(rect.height - 260, Math.max(12, e.clientY - rect.top)),
      worldX: Math.round(world.x),
      worldY: Math.round(world.y),
      targetNodeId: node.id,
    })
  }

  const spawnNodeAt = (node: CanvasNode, connectFromId?: string) => {
    playTypewriterKey()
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
  }

  const spawnNonOverlappingCenterNode = (kind: 'prompt' | 'optics' | 'atmos' | 'image' | 'group') => {
    const c = getViewportWorldCenter()
    if (kind === 'group') {
      const pos = findNonOverlappingPosition(c.x - 180, c.y - 150, 360, 300, activeProject.nodes)
      spawnNodeAt(createGroupNode(pos.x, pos.y))
      return
    }
    if (kind === 'image') {
      const pos = findNonOverlappingPosition(c.x - 160, c.y - 180, 320, 374, activeProject.nodes)
      const defaultBrush = availableBrushes[0]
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
    const pos = findNonOverlappingPosition(c.x - 138, c.y - 98, 276, 196, activeProject.nodes)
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
            base.y - 140,
            236,
            276,
            activeProject.nodes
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
            base.y - 100,
            276,
            196,
            activeProject.nodes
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
      toast.info('登录后可将画布词条存入我的素材库')
      return
    }
    const cleanText = node.text.trim()
    if (!cleanText) {
      toast.info('请先填写提示词内容后再存入素材库')
      return
    }
    try {
      await createUserAssetApi({
        dimension: 'scene',
        assetFormat: 'prompt_card',
        subType: `canvas-${node.role}`,
        title: (node.title.trim() || '画布词条').slice(0, 48),
        promptPayload: cleanText.slice(0, 1200),
      })
      playInkStamp()
      void qc.invalidateQueries({ queryKey: ['canvas-drawer-vault'] })
      toast.success(`已存入我的素材：${node.title || '画布词条'}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入素材库失败，请稍后重试')
    }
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
      toast.success(`已填入「${target.title}」微调词`)
    }
  }

  const handleInsertGalleryWorkflow = (payload: CanvasGalleryWorkflowPayload) => {
    const c = getViewportWorldCenter()
    let occupied = activeProject.nodes.slice()
    const createdNodes: CanvasNode[] = []
    const createdEdges: CanvasEdge[] = []

    const promptPos = findNonOverlappingPosition(c.x - 320, c.y - 120, 276, 196, occupied)
    const promptNode = createTextNode(promptPos.x, promptPos.y, 'prompt', payload.promptText)
    promptNode.title = payload.promptTitle
    createdNodes.push(promptNode)
    occupied = [...occupied, promptNode]

    let refNodeId: string | null = null
    if (payload.refAsset) {
      const refPos = findNonOverlappingPosition(
        promptPos.x,
        promptPos.y + 224,
        236,
        276,
        occupied
      )
      const refNode = createAssetNodeFromExternal({
        ...payload.refAsset,
        x: refPos.x,
        y: refPos.y,
      })
      refNodeId = refNode.id
      createdNodes.push(refNode)
      occupied = [...occupied, refNode]
    }

    const defaultBrush = availableBrushes[0]
    const imgPos = findNonOverlappingPosition(promptPos.x + 392, promptPos.y, 320, 374, occupied)
    const imgNode = createImageNode(imgPos.x, imgPos.y, {
      title: `${payload.promptTitle.slice(0, 12)} · 生图`,
      providerId: defaultBrush?.providerId,
      profileId: defaultBrush?.profile.profileId,
      resolution:
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
    })
    createdNodes.push(imgNode)

    createdEdges.push({ id: makeId('edge'), fromId: promptNode.id, toId: imgNode.id })
    if (refNodeId) {
      createdEdges.push({ id: makeId('edge'), fromId: refNodeId, toId: imgNode.id })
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
    const arr = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, 6)
    if (arr.length === 0) return

    const base = dropWorld ?? getViewportWorldCenter()
    let occupied = activeProject.nodes.slice()
    for (let i = 0; i < arr.length; i++) {
      const file = arr[i]
      const pos = findNonOverlappingPosition(
        base.x - 118 + i * 24,
        base.y - 130 + i * 24,
        236,
        276,
        occupied
      )
      if (user) {
        try {
          const uploaded = await uploadReferenceFileApi({
            file,
            filename: file.name || 'canvas-ref.png',
            purpose: 'extra',
          })
          const node = createAssetNodeFromExternal({
            title: '本地参考',
            sourceKind: 'upload',
            thumbUrl: uploaded.url,
            fullUrl: uploaded.url,
            r2Key: uploaded.r2Key,
            caption: file.name.replace(/\.[^.]+$/, '') || '上传图片',
            x: pos.x,
            y: pos.y,
          })
          occupied = [...occupied, node]
          spawnNodeAt(node)
          toast.success(`已上传到画布：${file.name}`)
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '图片上传失败')
        }
      } else {
        const localUrl = URL.createObjectURL(file)
        const node = createAssetNodeFromExternal({
          title: '本地预览',
          sourceKind: 'upload',
          thumbUrl: localUrl,
          fullUrl: localUrl,
          caption: file.name.replace(/\.[^.]+$/, '') || '本地图片',
          x: pos.x,
          y: pos.y,
        })
        occupied = [...occupied, node]
        spawnNodeAt(node)
        toast.info('已放入画布，登录后上传可参与云端生图参考')
      }
    }
  }

  const handleDropFiles = (e: ReactDragEvent<HTMLDivElement>) => {
    e.preventDefault()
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

  const handleDuplicateNode = (nodeId: string) => {
    const src = activeProject.nodes.find((n) => n.id === nodeId)
    if (!src) return
    playTypewriterKey()
    const clone: CanvasNode = {
      ...src,
      id: makeId(src.kind === 'image' ? 'img' : src.kind === 'text' ? 'txt' : 'node'),
      x: src.x + 48,
      y: src.y + 48,
      ...(src.kind === 'image'
        ? {
            title: `${src.title} · 副本`,
            status: 'idle' as const,
            progressPercent: undefined,
            progressMessage: undefined,
            errorMessage: undefined,
            resultUrl: undefined,
            resultR2Key: undefined,
            resultJob: undefined,
          }
        : {}),
    } as CanvasNode
    // 若复制的是出图节点，同时继承它的全部上游连线，方便立刻改参数做 A/B 分支对比！
    updateActiveProject((p) => {
      const inheritedEdges =
        src.kind === 'image'
          ? p.edges
              .filter((edge) => edge.toId === src.id)
              .map((edge) => ({ id: makeId('edge'), fromId: edge.fromId, toId: clone.id }))
          : []
      return {
        ...p,
        nodes: [...p.nodes, clone],
        edges: [...p.edges, ...inheritedEdges],
      }
    }, true)
    setSelectedIds(new Set([clone.id]))
    toast.success(
      src.kind === 'image'
        ? '已复制分支节点并继承上游连线，可直接调整参数做 A/B 对比'
        : '已复制节点'
    )
  }

  const handleCycleTextPreset = (node: CanvasTextNode) => {
    playBrassDialTick()
    if (node.role === 'optics') {
      const idx = ((node.presetIndex ?? 0) + 1) % OPTICS_PRESETS.length
      handleUpdateNode(node.id, {
        presetIndex: idx,
        title: `光影 · ${OPTICS_PRESETS[idx].name}`,
        text: OPTICS_PRESETS[idx].text,
      })
    } else if (node.role === 'atmos') {
      const idx = ((node.presetIndex ?? 0) + 1) % ATMOS_PRESETS.length
      handleUpdateNode(node.id, {
        presetIndex: idx,
        title: `氛围 · ${ATMOS_PRESETS[idx].name}`,
        text: ATMOS_PRESETS[idx].text,
      })
    }
  }

  const handleSpawnImageFromNode = (sourceNode: CanvasNode) => {
    const dims = getNodeDimensions(sourceNode)
    const existingOutCount = activeProject.edges.filter((e) => e.fromId === sourceNode.id).length
    const defaultBrush = availableBrushes[0]
    const pos = findNonOverlappingPosition(
      sourceNode.x + dims.width + 116,
      sourceNode.y,
      320,
      374,
      activeProject.nodes
    )
    const nextNode = createImageNode(pos.x, pos.y, {
      title:
        sourceNode.kind === 'image'
          ? `衍生分支 #${existingOutCount + 1}`
          : `出图分支 #${existingOutCount + 1}`,
      providerId: defaultBrush?.providerId,
      profileId: defaultBrush?.profile.profileId,
      resolution:
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
    })
    spawnNodeAt(nextNode, sourceNode.id)
  }

  const handleSpawnBranchesFromNode = (sourceNode: CanvasImageNode) => {
    const dims = getNodeDimensions(sourceNode)
    const defaultBrush = availableBrushes[0]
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
        374,
        occupied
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

  const selectedVisualNodes = useMemo(
    () =>
      activeProject.nodes.filter(
        (n) =>
          selectedIds.has(n.id) &&
          (n.kind === 'asset' || (n.kind === 'image' && Boolean(n.resultUrl)))
      ),
    [activeProject.nodes, selectedIds]
  )

  const handleFuseSelectedImages = () => {
    if (selectedVisualNodes.length !== 2) return
    const [nodeA, nodeB] = selectedVisualNodes
    if (!nodeA || !nodeB) return
    const dimsA = getNodeDimensions(nodeA)
    const dimsB = getNodeDimensions(nodeB)
    const rightX = Math.max(nodeA.x + dimsA.width, nodeB.x + dimsB.width) + 136
    const midY = Math.round((nodeA.y + nodeB.y) / 2)
    const defaultBrush = availableBrushes[0]
    const pos = findNonOverlappingPosition(rightX, midY, 320, 374, activeProject.nodes)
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
    toast.success('已创建双图融合节点，点击出图即可合成')
  }

  const handleUngroupNode = (groupId: string) => {
    playMechanicalSwitch(0.95)
    updateActiveProject(
      (p) => ({
        ...p,
        nodes: p.nodes.filter((n) => n.id !== groupId),
        edges: p.edges.filter((edge) => edge.fromId !== groupId && edge.toId !== groupId),
      }),
      true
    )
    toast.info('已解散编组（组内节点已保留）')
  }

  const handleCancelImageNode = (nodeId: string) => {
    const ctrl = abortControllersRef.current.get(nodeId)
    if (ctrl) {
      ctrl.abort()
      abortControllersRef.current.delete(nodeId)
    }
    handleUpdateNode(nodeId, {
      status: 'idle',
      progressPercent: undefined,
      progressMessage: undefined,
    })
  }

  // ==================== 画布节点原地云端 SSE 生图 ====================
  const handleRunImageNode = async (
    node: CanvasImageNode,
    graphOverride?: { nodes: CanvasNode[]; edges: CanvasEdge[] }
  ) => {
    if (!user) {
      openAuthModal('login')
      toast.info('请先登录账号，即可直接在画布节点内调用云端引擎生图')
      return
    }

    const resolved = resolveUpstreamInputs(
      node,
      graphOverride?.nodes ?? activeProject.nodes,
      graphOverride?.edges ?? activeProject.edges
    )
    if (!resolved.combinedPrompt && resolved.refCount === 0) {
      toast.info('请先给该节点连入提示词/参考图，或在节点内填写画面描述')
      return
    }

    const brush =
      availableBrushes.find(
        (b) => b.providerId === node.providerId && b.profile.profileId === node.profileId
      ) ?? availableBrushes[0]

    if (!brush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }

    const activeResolution =
      brush.profile.resolutions.find((r) => r.resolution === node.resolution)?.resolution ??
      brush.profile.defaultResolution ??
      brush.profile.resolutions[0]?.resolution

    const requiredCredits = getEffectiveProfileCreditCost(brush.profile, activeResolution)
    if (requiredCredits > 0 && user.creditBalance < requiredCredits) {
      toast.error(`当前积分不足（需要 ${requiredCredits} 积分，余额 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }

    // 检查是否存在未上传至 R2 的本地 blob URL
    const hasBlobOnly = resolved.recipe.extraImages?.some((img) => img.url.startsWith('blob:') && !img.r2Key)
    if (hasBlobOnly) {
      toast.error('画布中有登录前拖入的本地预览图，请重新上传后再参与云端生图')
      return
    }

    const isPromptMode = Boolean(resolved.combinedPrompt)
    const brushSupportsT2I = brush.profile.supportsTextToImage !== false
    const brushSupportsI2I = brush.profile.supportsImageToImage !== false
    if (resolved.refCount === 0 && !brushSupportsT2I) {
      toast.error('所选画笔仅支持图生图，请先连入参考图或更换支持文生图的画笔')
      return
    }
    let autoTextFallback = false
    if (resolved.refCount > 0 && !brushSupportsI2I) {
      if (!isPromptMode && platform.textFallbackEnabled !== false && brush.profile.supportsTextFallback !== false) {
        autoTextFallback = true
      } else {
        toast.error('所选画笔仅支持纯文生图，请断开图片连线或更换支持图生图的画笔')
        return
      }
    }

    const targetProjectId = activeProject.id
    const updateRunNode = (patch: Partial<CanvasImageNode>) =>
      updateProjectNodeById(targetProjectId, node.id, patch)

    const controller = new AbortController()
    abortControllersRef.current.get(node.id)?.abort()
    abortControllersRef.current.set(node.id, controller)

    updateRunNode({
      status: 'generating',
      progressPercent: 12,
      progressMessage: autoTextFallback ? '正在将参考图转为文字描述…' : '正在连接生图引擎…',
      errorMessage: undefined,
      providerId: brush.providerId,
      profileId: brush.profile.profileId,
      resolution: activeResolution,
    })

    try {
      let stitchedR2Key: string | undefined
      if (
        !autoTextFallback &&
        resolved.refCount >= 2 &&
        (platform.sendStitchedSheet || brush.profile.needsStitchedSheet)
      ) {
        const { dataUrlToBlob, stitchRecipeCanvas } = await import('@/services/aiGenerator')
        const stitchedDataUrl = await stitchRecipeCanvas(resolved.recipe, {
          sanitizeForCloud: true,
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
          generationMode: isPromptMode ? 'prompt' : 'recipe',
          ...(isPromptMode ? { userPrompt: resolved.combinedPrompt } : {}),
          provider: brush.providerId,
          modelProfileId: brush.profile.profileId,
          resolution: activeResolution,
          stylePreset: node.stylePreset || 'none',
          aspectRatio: node.aspectRatio || '3:4',
          sceneNote: isPromptMode ? '' : resolved.combinedPrompt,
          recipe: resolved.recipe,
          ...(stitchedR2Key ? { stitchedR2Key } : {}),
          ...(autoTextFallback ? { textFallbackOnly: true } : {}),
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
          jobId: result.job.id,
          resultUrl: result.job.imageUrl,
          resultR2Key,
          resultJob: result.job,
          lastPromptUsed: resolved.combinedPrompt,
          lastProfileName: brush.profile.displayName || brush.profile.profileId,
          lastRefCount: resolved.refCount,
        })
        toast.success(`「${node.title}」已在画布生成完成`)
        void Promise.all([refreshBootstrap(), refreshHistory()])
        return
      }

      // 排队中任务：轮询直至完成或失败
      const queuedJobId = result.job.id
      updateRunNode({
        status: 'queued',
        jobId: queuedJobId,
        progressPercent: 25,
        progressMessage: `排队中（前方 ${Math.max(0, result.queueInfo.aheadCount)} 个任务）…`,
      })

      for (let round = 0; round < 90; round++) {
        if (controller.signal.aborted) return
        await new Promise((r) => window.setTimeout(r, 2500))
        if (controller.signal.aborted) return
        const polled = await fetchGenerationByIdApi(queuedJobId)
        if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
          const resultR2Key = polled.job.imageUrl.startsWith('/api/files/')
            ? polled.job.imageUrl.slice('/api/files/'.length)
            : undefined
          updateRunNode({
            status: 'succeeded',
            progressPercent: 100,
            progressMessage: undefined,
            resultUrl: polled.job.imageUrl,
            resultR2Key,
            resultJob: polled.job,
            lastPromptUsed: resolved.combinedPrompt,
            lastProfileName: brush.profile.displayName || brush.profile.profileId,
            lastRefCount: resolved.refCount,
          })
          toast.success(`「${node.title}」排队生成完成`)
          void Promise.all([refreshBootstrap(), refreshHistory()])
          return
        }
        if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
          updateRunNode({
            status: 'failed',
            progressPercent: undefined,
            progressMessage: undefined,
            errorMessage: polled.job.errorMessage || '生成失败，积分已自动退还',
          })
          void refreshBootstrap()
          return
        }
        updateRunNode({
          status: polled.job.status === 'queued' ? 'queued' : 'generating',
          progressPercent: polled.job.status === 'processing' ? 68 : 30,
          progressMessage:
            polled.job.status === 'processing' ? '正在绘制成图…' : '正在排队等待处理…',
        })
      }

      updateRunNode({
        status: 'failed',
        progressPercent: undefined,
        progressMessage: undefined,
        errorMessage: '排队等待超时，请在作品记录中查看进度或重新尝试',
      })
      toast.error(`「${node.title}」排队等待超时`)
      void refreshBootstrap()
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
      abortControllersRef.current.delete(node.id)
    }
  }

  const handleInpaintSubmit = (payload: InpaintSubmission) => {
    const {
      sourceNode,
      instruction,
      maskAssetUrl,
      maskR2Key,
      autoRun,
      pinCount,
      hasMaskStrokes,
    } = payload
    const dims = getNodeDimensions(sourceNode)
    const defaultBrush = availableBrushes[0]

    const newNodes: CanvasNode[] = []
    const newEdges: CanvasEdge[] = []
    let anchorX = sourceNode.x + dims.width + 112

    let maskNodeId: string | null = null
    if (maskAssetUrl) {
      const maskPos = findNonOverlappingPosition(
        anchorX,
        sourceNode.y + 44,
        236,
        276,
        activeProject.nodes
      )
      const maskCaption =
        pinCount > 0 && hasMaskStrokes
          ? `图钉标注 (${pinCount}) 与涂抹区域`
          : pinCount > 0
            ? `图钉精准标注 (${pinCount} 处)`
            : '红色涂抹区域为局部修改范围'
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
      374,
      [...activeProject.nodes, ...newNodes]
    )
    const inpaintRenderNode = createImageNode(renderPos.x, renderPos.y, {
      title: `${sourceNode.title.slice(0, 14)} · 局部重绘`,
      localPrompt: instruction,
      providerId: sourceNode.providerId ?? defaultBrush?.providerId,
      profileId: sourceNode.profileId ?? defaultBrush?.profile.profileId,
      resolution:
        sourceNode.resolution ??
        defaultBrush?.profile.defaultResolution ??
        defaultBrush?.profile.resolutions[0]?.resolution,
      aspectRatio: sourceNode.aspectRatio,
      stylePreset: sourceNode.stylePreset,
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
    toast.success(autoRun ? '已创建局部蒙版重绘分支并开始生成' : '已创建局部蒙版重绘分支')

    if (autoRun) {
      void handleRunImageNode(inpaintRenderNode, { nodes: nextNodes, edges: nextEdges })
    }
  }

  // ==================== 多项目管理操作 ====================
  const switchToProject = (projectId: string) => {
    setActiveProjectId(projectId)
    setSelectedIds(new Set())
    setPickingTargetId(null)
    setContextMenu(null)
    clearHistory()
  }

  const handleCreateProject = () => {
    playInkStamp()
    const next = createStarterProject(`创作画布 ${projects.length + 1}`)
    setProjects((prev) => [next, ...prev])
    switchToProject(next.id)
    toast.success(`已新建画布：${next.name}`)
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
    const copy: CanvasProject = {
      ...sanitizeProjectForStorage(activeProject),
      id: makeId('proj'),
      name: `${activeProject.name} 副本`,
      updatedAt: Date.now(),
    }
    setProjects((prev) => [copy, ...prev])
    switchToProject(copy.id)
    toast.success(`已复制画布：${copy.name}`)
  }

  const handleDeleteProject = () => {
    const targetId = activeProject.id
    if (user?.id) {
      void deleteCloudCanvasProjectApi(targetId).catch(() => {})
    }
    if (projects.length <= 1) {
      const fresh = createStarterProject('创作画布 1')
      setProjects([fresh])
      switchToProject(fresh.id)
      toast.info('已重置当前画布为初始模板')
      return
    }
    const rest = projects.filter((p) => p.id !== targetId)
    setProjects(rest)
    switchToProject(rest[0].id)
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

    const defaultBrush = availableBrushes[0]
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
    URL.revokeObjectURL(url)
    toast.success('已导出画布工程 JSON')
  }

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as Partial<CanvasProject>
      if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
        throw new Error('无效的画布 JSON 文件')
      }
      const imported = sanitizeProjectForStorage({
        id: makeId('proj'),
        name: (parsed.name || file.name.replace(/\.json$/i, '')).slice(0, 32),
        updatedAt: Date.now(),
        bgPattern: parsed.bgPattern === 'grid' || parsed.bgPattern === 'blank' ? parsed.bgPattern : 'dots',
        pan: parsed.pan ?? { x: 24, y: 24 },
        zoom: typeof parsed.zoom === 'number' ? Math.min(2, Math.max(0.25, parsed.zoom)) : 0.92,
        nodes: parsed.nodes,
        edges: parsed.edges,
      })
      setProjects((prev) => [imported, ...prev])
      switchToProject(imported.id)
      toast.success(`已导入画布：${imported.name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败')
    }
  }

  const handleAutoArrange = () => {
    playBrassDialTick()
    const arranged = autoLayoutCanvas(activeProject.nodes, activeProject.edges)
    const fit = computeFitViewport(arranged)
    updateActiveProject((p) => ({ ...p, nodes: arranged, ...fit }), true)
    toast.success('已自动整理画布排版')
  }

  // ==================== 全局快捷键 & 剪贴板粘贴（模态安全 + 零闭包陈旧） ====================
  const handleGlobalKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const hasModalOpen = Boolean(
      zoomUrl || publishJob || inpaintNode || renameDialogOpen || deleteConfirmOpen
    )
    if (hasModalOpen) return

    const target = e.target as HTMLElement | null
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
      if (wiringDraft) {
        e.preventDefault()
        setWiringDraft(null)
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
      if (e.key === '0' || (e.shiftKey && e.key === '!')) {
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
    if (mod && lower === 'c' && selectedIds.size > 0) {
      e.preventDefault()
      handleCopySelected()
      return
    }
    if (mod && lower === 'd' && selectedIds.size > 0) {
      e.preventDefault()
      if (selectedIds.size === 1) {
        const onlyId = Array.from(selectedIds)[0]
        if (onlyId) handleDuplicateNode(onlyId)
      } else {
        const pickedNodes = activeProject.nodes.filter((n) => selectedIds.has(n.id))
        const pickedEdges = activeProject.edges.filter(
          (edge) => selectedIds.has(edge.fromId) && selectedIds.has(edge.toId)
        )
        const { nodes: clonedNodes, edges: clonedEdges } = cloneNodesSubset(
          pickedNodes,
          pickedEdges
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
      }
      return
    }
    if (mod && lower === 'g') {
      e.preventDefault()
      if (e.shiftKey) {
        const selectedGroups = activeProject.nodes.filter(
          (n) => selectedIds.has(n.id) && n.kind === 'group'
        )
        if (selectedGroups.length > 0) {
          for (const g of selectedGroups) handleUngroupNode(g.id)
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

  const handleGlobalPaste = useEffectEvent((e: ClipboardEvent) => {
    const hasModalOpen = Boolean(
      zoomUrl || publishJob || inpaintNode || renameDialogOpen || deleteConfirmOpen
    )
    if (hasModalOpen) return

    const target = e.target as HTMLElement | null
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

    if (clipboardRef.current && clipboardRef.current.nodes.length > 0) {
      e.preventDefault()
      handlePasteClipboard()
      return
    }

    const plain = e.clipboardData?.getData('text/plain')?.trim()
    if (plain) {
      e.preventDefault()
      const c = getViewportWorldCenter()
      const pos = findNonOverlappingPosition(c.x - 138, c.y - 98, 276, 196, activeProject.nodes)
      spawnNodeAt(createTextNode(pos.x, pos.y, 'prompt', plain))
      toast.success('已将剪贴板文字粘贴为提示词节点')
    }
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => handleGlobalKeyDown(e)
    const onKeyUp = (e: KeyboardEvent) => handleGlobalKeyUp(e)
    const onBlur = () => setSpacePanActive(false)
    const onPaste = (e: ClipboardEvent) => handleGlobalPaste(e)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('paste', onPaste)
    }
  }, [])

  const nodeMap = useMemo(
    () => new Map(activeProject.nodes.map((n) => [n.id, n])),
    [activeProject.nodes]
  )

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
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#F3F0EA] dark:bg-[#16161A]">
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

      {/* ==================== 精简顶栏（单行永不折行：项目 + 模板 + 同步 | 撤销 + 上下文 + 排版 + 素材库） ==================== */}
      <header className="atelier-glass max-sm:ed-fade-mask-x no-scrollbar relative z-30 flex shrink-0 flex-nowrap items-center justify-between gap-2 overflow-x-auto overscroll-x-contain border-x-0 border-t-0 border-b border-border/80 px-3 py-2 text-foreground sm:overflow-visible sm:px-4">
        <h1 className="sr-only">CASTDECK 无限画布</h1>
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
              <DropdownMenuItem onClick={handleCreateProject} className="cursor-pointer rounded-xl text-xs">
                <FolderPlusIcon className="mr-2 size-3.5 text-[#D9381E]" />
                <span>新建画布</span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleRenameProject} className="cursor-pointer rounded-xl text-xs">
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
                    ? 'border-rose-500/45 bg-rose-500/12 text-rose-700 dark:text-rose-300'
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
          {selectedIds.size >= 2 && (
            <button
              type="button"
              onClick={handleGroupSelected}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/50 bg-[#E5A918]/18 px-2.5 text-xs font-bold whitespace-nowrap text-[#855B00] hover:bg-[#E5A918]/28 dark:text-[#F5C443]"
            >
              <GroupIcon className="size-3.5" />
              <span>编组 ({selectedIds.size})</span>
            </button>
          )}

          {selectedVisualNodes.length === 2 && (
            <button
              type="button"
              onClick={handleFuseSelectedImages}
              title="将选中的 2 张图连线合成为新生图节点"
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/50 bg-[#19857B]/16 px-2.5 text-xs font-bold whitespace-nowrap text-[#116E65] hover:bg-[#19857B]/25 dark:text-[#5EEAD4]"
            >
              <NetworkIcon className="size-3.5" />
              <span>两图融合</span>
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
            title="居中适配全部节点"
            aria-label="居中适配全部节点"
            onClick={handleFitView}
            className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card/80 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground lg:hidden"
          >
            <Maximize2Icon className="size-3.5" />
          </button>

          <button
            type="button"
            title="自动整理节点排版"
            onClick={handleAutoArrange}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-card/80 px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:border-[#E5A918]/50 hover:text-foreground"
          >
            <NetworkIcon className="size-3.5 text-[#B88300] dark:text-[#E5A918]" />
            <span className="hidden md:inline">整理排版</span>
          </button>

          <button
            type="button"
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
        onWheel={handleWheel}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={handleViewportPointerUp}
        onContextMenu={handleContextMenu}
        onDragOver={(e) => {
          e.preventDefault()
          const isInternalAsset = e.dataTransfer.types.includes(CANVAS_ASSET_DRAG_MIME)
          if (!isInternalAsset && !isDraggingFileOver) setIsDraggingFileOver(true)
        }}
        onDragLeave={() => setIsDraggingFileOver(false)}
        onDrop={handleDropFiles}
        className={cn(
          'relative min-h-0 w-full flex-1 touch-none overscroll-none overflow-hidden select-none',
          isPanCursor ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
        )}
        style={bgStyle}
      >
        {/* 参考点选模式顶部悬浮提示胶囊（借鉴 canvas.best） */}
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
              className="atelier-glass absolute top-3 left-1/2 z-35 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[#D9381E]/45 bg-card/95 py-1.5 pr-1.5 pl-3.5 text-xs shadow-xl"
            >
              <Link2Icon className="size-3.5 shrink-0 text-[#D9381E]" />
              <span className="max-w-[260px] truncate font-medium text-foreground sm:max-w-none">
                点选任意节点接入「{pickingTargetNode.title}」 · 再次点击可断开
              </span>
              <button
                type="button"
                onClick={() => setPickingTargetId(null)}
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full bg-[#D9381E] px-2.5 text-xs font-bold text-white hover:opacity-90"
              >
                <CheckIcon className="size-3" />
                <span>完成</span>
              </button>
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
                <UploadIcon className="mx-auto mb-2 size-7 text-[#B88300] dark:text-[#F5C443]" />
                <div className="text-sm font-bold">松开鼠标，将本地图片放入画布</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  支持多图同时拖入，连线即可参与参考生图
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 框选矩形 */}
        {marqueeRect && (
          <div
            aria-hidden="true"
            style={{
              left: marqueeRect.x,
              top: marqueeRect.y,
              width: marqueeRect.w,
              height: marqueeRect.h,
            }}
            className="pointer-events-none absolute z-40 rounded-xl border border-[#E5A918] bg-[#E5A918]/12"
          />
        )}

        {/* 无限坐标世界容器 */}
        <div
          ref={worldRef}
          className="absolute inset-0 origin-top-left"
          style={{
            transform: `translate3d(${activeProject.pan.x}px, ${activeProject.pan.y}px, 0) scale(${activeProject.zoom})`,
          }}
        >
          {/* SVG 自由端口贝塞尔连线层 */}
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

            {activeProject.edges.map((edge) => {
              const from = nodeMap.get(edge.fromId)
              const to = nodeMap.get(edge.toId)
              if (!from || !to) return null
              const p1 = getPortCoords(from, 'out')
              const p2 = getPortCoords(to, 'in')
              const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y)
              const muted = Boolean(from.muted)
              const hovered = hoveredEdgeId === edge.id

              return (
                <g key={edge.id}>
                  <path
                    d={d}
                    fill="none"
                    stroke="rgba(16,14,10,0.18)"
                    strokeWidth={hovered ? 7 : 5}
                    strokeLinecap="round"
                  />
                  <path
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
                </g>
              )
            })}

            {/* 正在拖拽拉出中的动态预览连线 */}
            {wiringDraft && (
              <path
                d={buildBezierPath(
                  wiringDraft.x1,
                  wiringDraft.y1,
                  wiringDraft.x2,
                  wiringDraft.y2
                )}
                fill="none"
                stroke="#F5C443"
                strokeWidth={3}
                strokeDasharray="7 5"
                strokeLinecap="round"
              />
            )}
          </svg>

          {/* 每条连线中点的可点击断开按钮（双主题自适应，悬停浮现不干扰纸面） */}
          {activeProject.edges.map((edge) => {
            const from = nodeMap.get(edge.fromId)
            const to = nodeMap.get(edge.toId)
            if (!from || !to) return null
            const p1 = getPortCoords(from, 'out')
            const p2 = getPortCoords(to, 'in')
            const mid = getBezierMidpoint(p1.x, p1.y, p2.x, p2.y)
            return (
              <button
                key={`cut-${edge.id}`}
                type="button"
                data-canvas-interactive="true"
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
                onClick={(e) => {
                  e.stopPropagation()
                  playMechanicalSwitch(0.85)
                  updateActiveProject(
                    (p) => ({ ...p, edges: p.edges.filter((x) => x.id !== edge.id) }),
                    true
                  )
                }}
                title="断开连线"
                aria-label="断开连线"
                style={{
                  transform: `translate3d(${mid.x - 11}px, ${mid.y - 11}px, 0)`,
                }}
                className="absolute top-0 left-0 z-15 flex size-5.5 cursor-pointer items-center justify-center rounded-full border border-border/90 bg-card/95 text-muted-foreground opacity-25 shadow-sm transition-[scale,opacity,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:scale-115 hover:border-[#D9381E] hover:bg-[#D9381E] hover:text-white hover:opacity-100 active:scale-95"
              >
                <XIcon className="size-3" />
              </button>
            )
          })}

          {/* 渲染所有画布节点 */}
          {activeProject.nodes.map((node) => {
            const canPickAsUpstream =
              Boolean(pickingTargetId) &&
              node.id !== pickingTargetId &&
              !wouldCreateCycle(activeProject.edges, node.id, pickingTargetId!)
            return (
              <CanvasNodeCard
                key={node.id}
                node={node}
                allNodes={activeProject.nodes}
                allEdges={activeProject.edges}
                selected={selectedIds.has(node.id)}
                isConnecting={Boolean(wiringDraft)}
                isValidDropTarget={
                  Boolean(wiringDraft) &&
                  node.kind === 'image' &&
                  wiringDraft?.fromId !== node.id
                }
                pickingTargetId={pickingTargetId}
                isPickedUpstream={pickedUpstreamSet.has(node.id)}
                canPickAsUpstream={canPickAsUpstream}
                brushes={availableBrushes}
                stylePresets={stylePresets}
                onPointerDownNode={handleNodePointerDown}
                onContextMenuNode={handleNodeContextMenu}
                onStartWireFromOut={handleStartWireFromOut}
                onCompleteWireToIn={handleCompleteWireToIn}
                onStartPickRefs={handleStartPickRefs}
                onTogglePickRef={handleTogglePickRef}
                onResizeGroupStart={handleResizeGroupStart}
                onUpdateNode={handleUpdateNode}
                onDeleteNode={handleDeleteNode}
                onDuplicateNode={handleDuplicateNode}
                onSavePromptToVault={(n) => void handleSavePromptToVault(n)}
                onCycleTextPreset={handleCycleTextPreset}
                onSpawnImageFromNode={handleSpawnImageFromNode}
                onSpawnBranchesFromNode={handleSpawnBranchesFromNode}
                onRunImageNode={(n) => void handleRunImageNode(n)}
                onCancelImageNode={handleCancelImageNode}
                onUngroupNode={handleUngroupNode}
                onZoomImage={(url, title) => setZoomUrl({ url, title })}
                onPublishJob={(job) => setPublishJob(job)}
                onOpenInpaint={(n) => setInpaintNode(n)}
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
                  {contextTargetNode.kind !== 'group' && (
                    <button
                      type="button"
                      onClick={() => {
                        handleDuplicateNode(contextTargetNode.id)
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>复制节点</span>
                      <CopyIcon className="size-3.5 text-muted-foreground" />
                    </button>
                  )}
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
                  {contextTargetNode.kind === 'text' && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleSavePromptToVault(contextTargetNode)
                        setContextMenu(null)
                      }}
                      className="flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs font-medium text-foreground hover:bg-secondary"
                    >
                      <span>存入我的素材</span>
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
                      <span>{contextTargetNode.muted ? '恢复接入' : '临时静音'}</span>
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
                    <span>删除节点</span>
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
                      label: '提示词',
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
                        const defaultBrush = availableBrushes[0]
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
                      label: '素材编组',
                      action: () =>
                        spawnNodeAt(createGroupNode(contextMenu.worldX, contextMenu.worldY)),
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
                      <PlusIcon className="size-3 text-[#B88300] dark:text-[#E5A918]" />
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

        {/* 左下角：可展开小地图 + 视图缩放与快捷键胶囊（lg+ 展示，避免与底部居中创作坞在中窄屏碰撞） */}
        <div
          data-canvas-interactive="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-3 z-25 hidden flex-col items-start gap-2 lg:flex"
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
                  onJumpToWorldCenter={(wx, wy) => {
                    updateActiveProject((p) => ({
                      ...p,
                      pan: {
                        x: Math.round(viewportSize.width / 2 - wx * p.zoom),
                        y: Math.round(viewportSize.height / 2 - wy * p.zoom),
                      },
                    }))
                  }}
                />
              </motion.div>
            )}
          </AnimatePresence>

          <div className="atelier-glass inline-flex items-center gap-0.5 rounded-full border border-border/90 bg-card/92 p-1 shadow-[0_12px_30px_rgba(20,18,14,0.14)] backdrop-blur-md dark:shadow-[0_12px_30px_rgba(0,0,0,0.48)]">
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
                className="w-76 rounded-2xl border border-border bg-card/95 p-3.5 shadow-xl backdrop-blur-md"
              >
                <div className="mb-2.5 text-xs font-semibold text-foreground">快捷键与操作</div>
                <dl className="space-y-1.5 text-xs">
                  {[
                    { key: 'V / H', label: '切换选择框选 / 抓手平移' },
                    { key: '按住 Space / 中键', label: '临时平移画布' },
                    { key: '点「连参考」或拖端口', label: '连接上游节点' },
                    { key: `${formatShortcut('C')} / ${formatShortcut('V')}`, label: '复制粘贴节点、截图或文字' },
                    { key: `${formatShortcut('D')} / ${formatShortcut('A')}`, label: '快速复制 / 全选节点' },
                    { key: `${formatShortcut('G')} / ${formatShortcut('G', { shift: true })}`, label: '编组 / 拆组' },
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

        {/* 底部居中悬浮创作坞（借鉴 canvas.best：模式切换 | 节点创建 | 底纹与删除） */}
        <div
          data-canvas-interactive="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="atelier-glass no-scrollbar absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-25 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-full border border-border/90 bg-card/94 p-1 shadow-[0_14px_36px_rgba(20,18,14,0.16)] backdrop-blur-md dark:shadow-[0_16px_40px_rgba(0,0,0,0.55)]"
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

          {/* 节点快捷创建 */}
          <button
            type="button"
            onClick={() => spawnNonOverlappingCenterNode('prompt')}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary"
          >
            <PlusIcon className="size-3.5 text-[#D9381E]" />
            <span>提示词</span>
          </button>

          <button
            type="button"
            onClick={() => spawnNonOverlappingCenterNode('optics')}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary"
          >
            <ApertureIcon className="size-3.5 text-[#B88300] dark:text-[#E5A918]" />
            <span>光影</span>
          </button>

          <button
            type="button"
            onClick={() => spawnNonOverlappingCenterNode('atmos')}
            className="hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary md:inline-flex"
          >
            <SunIcon className="size-3.5 text-[#19857B]" />
            <span>氛围</span>
          </button>

          <button
            type="button"
            onClick={() => spawnNonOverlappingCenterNode('image')}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/55 bg-[#E5A918]/16 px-3 text-xs font-bold whitespace-nowrap text-[#855B00] transition-[scale,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918] hover:bg-[#E5A918]/26 active:scale-[0.97] dark:text-[#F5C443]"
          >
            <SparklesIcon className="size-3.5" />
            <span>生图节点</span>
          </button>

          <button
            type="button"
            onClick={() => spawnNonOverlappingCenterNode('group')}
            title="新建编组框"
            className="hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-secondary xl:inline-flex"
          >
            <GroupIcon className="size-3.5 text-[#B88300] dark:text-[#E5A918]" />
            <span>编组</span>
          </button>

          <button
            type="button"
            onClick={() => fileUploadInputRef.current?.click()}
            title="上传本地参考图"
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <ImagePlusIcon className="size-3.5" />
            <span className="hidden sm:inline">本地图</span>
          </button>

          <span className="mx-0.5 hidden h-4 w-px shrink-0 bg-border/80 sm:block" />

          {/* 画布底纹切换 */}
          <button
            type="button"
            title="切换画布底纹"
            onClick={() => {
              playBrassDialTick()
              const currIdx = BG_CYCLE.findIndex((b) => b.id === activeProject.bgPattern)
              const next = BG_CYCLE[(currIdx + 1) % BG_CYCLE.length]
              updateActiveProject((p) => ({ ...p, bgPattern: next.id }))
            }}
            className="hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:inline-flex"
          >
            <GridIcon className="size-3.5 text-[#B88300] dark:text-[#E5A918]" />
            <span>{BG_CYCLE.find((b) => b.id === activeProject.bgPattern)?.label}</span>
          </button>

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

        {/* 右侧素材库抽屉 */}
        <CanvasAssetDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          history={history}
          activeFillTargetLabel={activeFillTargetLabel}
          onInsert={(payload) => handleInsertFromAssetDrawer(payload)}
          onFillSelectedNode={handleFillSelectedPrompt}
          onInsertWorkflow={handleInsertGalleryWorkflow}
          onUploadLocalFiles={(files) => void handleUploadLocalFiles(files)}
        />
      </div>

      {/* 高清大图预览与投稿公共画廊弹窗 */}
      <ImageViewer
        open={zoomUrl !== null}
        imageUrl={zoomUrl?.url || ''}
        title={zoomUrl?.title || '画布高清预览'}
        onOpenChange={(open) => {
          if (!open) setZoomUrl(null)
        }}
      />
      <PublishToGalleryDialog
        job={publishJob}
        open={publishJob !== null}
        onOpenChange={(open) => {
          if (!open) setPublishJob(null)
        }}
      />
      <CanvasInpaintDialog
        node={inpaintNode}
        open={inpaintNode !== null}
        isAuthenticated={Boolean(user)}
        creditCost={(() => {
          const b =
            (inpaintNode
              ? availableBrushes.find(
                  (x) =>
                    x.providerId === inpaintNode.providerId &&
                    x.profile.profileId === inpaintNode.profileId
                )
              : undefined) ?? availableBrushes[0]
          if (!b) return 0
          const res =
            b.profile.resolutions.find((r) => r.resolution === inpaintNode?.resolution)
              ?.resolution ??
            b.profile.defaultResolution ??
            b.profile.resolutions[0]?.resolution
          return getEffectiveProfileCreditCost(b.profile, res)
        })()}
        onRequireAuth={() => {
          setInpaintNode(null)
          openAuthModal('login')
          toast.info('请先登录账号，再上传局部标注并执行重绘')
        }}
        onOpenChange={(open) => {
          if (!open) setInpaintNode(null)
        }}
        onSubmit={handleInpaintSubmit}
      />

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
          <DialogHeader>
            <DialogTitle>重命名画布</DialogTitle>
          </DialogHeader>
          <Input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            maxLength={32}
            placeholder="输入新的画布名称"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleConfirmRenameProject()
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
