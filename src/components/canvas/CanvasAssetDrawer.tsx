import { memo, useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ContactRoundIcon,
  CopyIcon,
  FileTextIcon,
  FolderHeartIcon,
  HistoryIcon,
  ImageIcon,
  ImageOffIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  PaletteIcon,
  PersonStandingIcon,
  PlusIcon,
  RotateCcwIcon,
  SearchIcon,
  ShirtIcon,
  SparklesIcon,
  UploadIcon,
  UserRoundIcon,
  Wand2Icon,
  WorkflowIcon,
  XIcon,
} from 'lucide-react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import {
  fetchCharactersApi,
  fetchMyGalleryBookmarksApi,
  fetchPublicGalleryItemsApi,
  fetchUserAssetsApi,
} from '@/lib/apiClient'
import { MOTION_EASE_DRAWER } from '@/lib/motionTokens'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import {
  hasPoseDepthMap,
  poseImagePath,
  poseThumbPath,
  referenceImageUrl,
  toPrivateThumbUrl,
  uploadedReferences,
} from '@/lib/recipeImages'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type {
  CostumeItem,
  GalleryCreationKind,
  GalleryItemDTO,
  GenerationHistoryItem,
  PortraitItem,
  PoseItem,
  UserAssetDimension,
  UserAssetDTO,
} from '@/types/gallery'
import type { CanvasAssetNode, CanvasTextRole } from './types'

export type CanvasDrawerTab =
  | 'pose'
  | 'costume'
  | 'portrait'
  | 'cast'
  | 'gallery'
  | 'history'
  | 'vault'
type DrawerTab = CanvasDrawerTab
type VaultFilter = 'all' | 'image' | 'prompt_card'

export const CANVAS_ASSET_DRAG_MIME = 'application/x-castdeck-canvas-asset'

export interface CanvasAssetInsertPayload {
  asset?: Omit<CanvasAssetNode, 'id' | 'kind' | 'x' | 'y'>
  promptText?: string
  promptTitle?: string
  promptRole?: CanvasTextRole
}

export interface CanvasGalleryWorkflowPayload {
  promptText?: string
  promptTitle: string
  refAssets?: Array<Omit<CanvasAssetNode, 'id' | 'kind' | 'x' | 'y'>>
}

function DrawerThumbImage({
  src,
  alt,
  className,
}: {
  src: string
  alt: string
  className?: string
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (!src || failedSrc === src) {
    return (
      <div className="flex size-full items-center justify-center bg-secondary/70 text-muted-foreground">
        <ImageOffIcon className="size-4 opacity-60" />
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailedSrc(src)}
      className={className}
    />
  )
}

function attachAssetDragPayload(
  e: ReactDragEvent<HTMLElement>,
  payload: CanvasAssetInsertPayload
) {
  e.dataTransfer.effectAllowed = 'copy'
  try {
    e.dataTransfer.setData(CANVAS_ASSET_DRAG_MIME, JSON.stringify(payload))
  } catch {
    // Ignore serialization errors on non-draggable browsers
  }
}

const DRAWER_TABS: Array<{ id: DrawerTab; label: string; icon: typeof PersonStandingIcon }> = [
  { id: 'cast', label: '演员', icon: ContactRoundIcon },
  { id: 'pose', label: '姿势', icon: PersonStandingIcon },
  { id: 'costume', label: '服装', icon: ShirtIcon },
  { id: 'portrait', label: '人像', icon: UserRoundIcon },
  { id: 'vault', label: '素材', icon: FolderHeartIcon },
  { id: 'gallery', label: '画廊', icon: ImagesIcon },
  { id: 'history', label: '作品', icon: ImageIcon },
]

const GALLERY_KIND_FILTERS: Array<{
  id: 'all' | GalleryCreationKind | 'bookmarks'
  label: string
}> = [
  { id: 'all', label: '全部' },
  { id: 'bookmarks', label: '收藏' },
  { id: 't2i', label: '文生图' },
  { id: 'i2i_redraw', label: '转绘' },
  { id: 'visual_ref', label: '纯图参考' },
  { id: 'recipe', label: '配方' },
]

const VAULT_DIM_LABELS: Record<UserAssetDimension, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
  scene: '场景',
  prop: '单品',
  style: '画风',
  camera: '镜头',
}

function vaultPromptRole(asset: UserAssetDTO): CanvasTextRole {
  if (asset.dimension === 'camera' || asset.subType === 'canvas-optics') return 'optics'
  if (asset.subType === 'canvas-atmos') return 'atmos'
  return 'prompt'
}

function vaultCardLabel(asset: UserAssetDTO): string {
  if (asset.assetFormat === 'prompt_card') {
    if (asset.dimension === 'style') return '画风卡'
    if (asset.dimension === 'camera' || asset.subType === 'canvas-optics') return '光影卡'
    if (asset.subType === 'canvas-atmos') return '氛围卡'
    return '词条'
  }
  if (asset.subType === 'character-sheet') return '设定图'
  return VAULT_DIM_LABELS[asset.dimension] || '素材'
}

export const CanvasAssetDrawer = memo(function CanvasAssetDrawer({
  open,
  requestedTab,
  onClose,
  history,
  activeFillTargetLabel,
  onInsert,
  onFillSelectedNode,
  onInsertWorkflow,
  onUploadLocalFiles,
}: {
  open: boolean
  requestedTab?: { tab: CanvasDrawerTab; seq: number } | null
  onClose: () => void
  history: GenerationHistoryItem[]
  activeFillTargetLabel?: string | null
  onInsert: (payload: CanvasAssetInsertPayload) => void
  onFillSelectedNode?: (text: string) => void
  onInsertWorkflow?: (payload: CanvasGalleryWorkflowPayload) => void
  onUploadLocalFiles: (files: FileList | File[]) => void
}) {
  const { user } = useStudioShallow((s) => ({ user: s.user }))
  const { openAuthModal, refreshHistory } = useStudioActions()
  const [tab, setTab] = useState<DrawerTab>('pose')
  const lastAppliedTabSeqRef = useRef<number>(0)
  useEffect(() => {
    if (!requestedTab || requestedTab.seq === lastAppliedTabSeqRef.current) return
    lastAppliedTabSeqRef.current = requestedTab.seq
    setTab(requestedTab.tab)
  }, [requestedTab])
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [poseDepthDefault, setPoseDepthDefault] = useState(false)
  const [galleryKind, setGalleryKind] = useState<'all' | GalleryCreationKind | 'bookmarks'>('all')
  const [galleryItems, setGalleryItems] = useState<GalleryItemDTO[]>([])
  const [galleryTotal, setGalleryTotal] = useState(0)
  const [galleryLoading, setGalleryLoading] = useState(false)
  const [galleryError, setGalleryError] = useState<string | null>(null)
  const [galleryRetryTick, setGalleryRetryTick] = useState(0)
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false)
  const [expandedGalleryId, setExpandedGalleryId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [vaultFilter, setVaultFilter] = useState<VaultFilter>('all')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(search.trim()), 240)
    return () => window.clearTimeout(t)
  }, [search])

  const posesRes = useQuery({ ...posesQuery, enabled: open && tab === 'pose' })
  const costumesRes = useQuery({ ...costumesQuery, enabled: open && tab === 'costume' })
  const portraitsRes = useQuery({ ...portraitsQuery, enabled: open && tab === 'portrait' })
  const vaultRes = useQuery({
    queryKey: ['canvas-drawer-vault', user?.id ?? 'guest'],
    queryFn: () => fetchUserAssetsApi(),
    enabled: open && tab === 'vault' && Boolean(user),
    staleTime: 25_000,
  })
  const castRes = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    queryFn: () => fetchCharactersApi(),
    enabled: open && tab === 'cast' && Boolean(user),
    staleTime: 20_000,
  })

  const galleryReqSeqRef = useRef(0)

  useEffect(() => {
    if (!open || tab !== 'gallery') return
    if (galleryKind === 'bookmarks' && !user) return
    const reqSeq = ++galleryReqSeqRef.current
    let alive = true
    const timer = window.setTimeout(() => {
      setGalleryLoading(true)
      setGalleryError(null)
      const req =
        galleryKind === 'bookmarks'
          ? fetchMyGalleryBookmarksApi(24, 0)
          : fetchPublicGalleryItemsApi({
              source: 'all',
              kind: galleryKind,
              category: '全部',
              sort: 'featured',
              aspectRatio: 'all',
              q: debouncedSearch || undefined,
              limit: 24,
              offset: 0,
            })
      void req
        .then((res) => {
          if (!alive || reqSeq !== galleryReqSeqRef.current) return
          setGalleryItems(res.items || [])
          setGalleryTotal(res.total || 0)
        })
        .catch((err) => {
          if (!alive || reqSeq !== galleryReqSeqRef.current) return
          setGalleryItems([])
          setGalleryTotal(0)
          setGalleryError(err instanceof Error ? err.message : '画廊加载失败，请重试')
        })
        .finally(() => {
          if (alive && reqSeq === galleryReqSeqRef.current) setGalleryLoading(false)
        })
    }, 0)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [open, tab, galleryKind, debouncedSearch, galleryRetryTick, user])

  const visibleGalleryItems = useMemo(() => {
    if (galleryKind !== 'bookmarks') return galleryItems
    const q = debouncedSearch.trim().toLowerCase()
    if (!q) return galleryItems
    return galleryItems.filter((item) =>
      `${item.title || ''} ${item.promptZh || ''} ${item.promptText || ''} ${item.authorName || ''} ${item.xAuthorHandle || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [galleryKind, galleryItems, debouncedSearch])

  const handleLoadMoreGallery = async () => {
    if (galleryLoadingMore || galleryItems.length >= galleryTotal) return
    const reqSeq = galleryReqSeqRef.current
    setGalleryLoadingMore(true)
    try {
      const res =
        galleryKind === 'bookmarks'
          ? await fetchMyGalleryBookmarksApi(24, galleryItems.length)
          : await fetchPublicGalleryItemsApi({
              source: 'all',
              kind: galleryKind,
              category: '全部',
              sort: 'featured',
              aspectRatio: 'all',
              q: debouncedSearch || undefined,
              limit: 24,
              offset: galleryItems.length,
            })
      if (reqSeq !== galleryReqSeqRef.current) return
      setGalleryItems((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        const added = (res.items || []).filter((x) => !seen.has(x.id))
        return [...prev, ...added]
      })
      setGalleryTotal(res.total || galleryTotal)
    } catch (err) {
      if (reqSeq === galleryReqSeqRef.current) {
        toast.error(err instanceof Error ? err.message : '加载更多失败，请重试')
      }
    } finally {
      if (reqSeq === galleryReqSeqRef.current) setGalleryLoadingMore(false)
    }
  }

  const handleCopyPromptText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      toast.success('已复制画面描述')
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1400)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  const q = debouncedSearch.trim().toLowerCase()

  const { filteredPoses, totalMatchingPoses } = useMemo<{
    filteredPoses: PoseItem[]
    totalMatchingPoses: number
  }>(() => {
    if (!open || tab !== 'pose') return { filteredPoses: [], totalMatchingPoses: 0 }
    const list = posesRes.data?.items ?? []
    const scoped = poseDepthDefault
      ? list.filter((p) => !p.source && hasPoseDepthMap(p))
      : list
    const matched = !q
      ? scoped
      : scoped.filter((p) =>
          `${p.姿势名称} ${p.分类} ${p.角度} ${p.体系} ${p.检索 || ''}`.toLowerCase().includes(q)
        )
    return { filteredPoses: matched.slice(0, 48), totalMatchingPoses: matched.length }
  }, [open, tab, posesRes.data?.items, poseDepthDefault, q])

  const { filteredCostumes, totalMatchingCostumes } = useMemo<{
    filteredCostumes: CostumeItem[]
    totalMatchingCostumes: number
  }>(() => {
    if (!open || tab !== 'costume') return { filteredCostumes: [], totalMatchingCostumes: 0 }
    const list = costumesRes.data ?? []
    const matched = !q
      ? list
      : list.filter((c) =>
          `${c.服装名称} ${c.分类} ${c.关键词 || ''} ${c.检索 || ''}`.toLowerCase().includes(q)
        )
    return { filteredCostumes: matched.slice(0, 48), totalMatchingCostumes: matched.length }
  }, [open, tab, costumesRes.data, q])

  const { filteredPortraits, totalMatchingPortraits } = useMemo<{
    filteredPortraits: PortraitItem[]
    totalMatchingPortraits: number
  }>(() => {
    if (!open || tab !== 'portrait') return { filteredPortraits: [], totalMatchingPortraits: 0 }
    const list = portraitsRes.data ?? []
    const matched = !q
      ? list
      : list.filter((p) =>
          `${p.标题} ${p.发型名称} ${p.分区} ${p.检索 || ''}`.toLowerCase().includes(q)
        )
    return { filteredPortraits: matched.slice(0, 48), totalMatchingPortraits: matched.length }
  }, [open, tab, portraitsRes.data, q])

  const { succeededHistory, totalMatchingHistory } = useMemo(() => {
    if (!open || tab !== 'history') return { succeededHistory: [], totalMatchingHistory: 0 }
    const list = history.filter((h) => h.status === 'succeeded' && h.imageUrl)
    const matched = !q
      ? list
      : list.filter((h) => `${h.recipeSummary} ${h.snapshot?.sceneNote || ''}`.toLowerCase().includes(q))
    return { succeededHistory: matched.slice(0, 40), totalMatchingHistory: matched.length }
  }, [open, tab, history, q])

  const { filteredVault, totalMatchingVault } = useMemo(() => {
    if (!open || tab !== 'vault') return { filteredVault: [], totalMatchingVault: 0 }
    const list = (vaultRes.data?.assets ?? []).filter((a) => {
      const valid =
        (a.assetFormat === 'image' && Boolean(a.imageUrl)) ||
        (a.assetFormat === 'prompt_card' && Boolean(a.promptPayload.trim()))
      if (!valid) return false
      if (vaultFilter === 'image') return a.assetFormat === 'image'
      if (vaultFilter === 'prompt_card') return a.assetFormat === 'prompt_card'
      return true
    })
    const matched = !q
      ? list
      : list.filter((a) =>
          `${a.title} ${vaultCardLabel(a)} ${a.promptPayload || ''} ${(a.tags || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
    return { filteredVault: matched.slice(0, 60), totalMatchingVault: matched.length }
  }, [open, tab, vaultRes.data?.assets, vaultFilter, q])

  const prefersReduced = useReducedMotion()

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          data-canvas-interactive="true"
          data-canvas-scrollable="true"
          data-canvas-drawer="true"
          onPointerDown={(e) => e.stopPropagation()}
          initial={prefersReduced ? { opacity: 0 } : { x: 340, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { x: 340, opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.14 : 0.22, ease: MOTION_EASE_DRAWER }}
          className="atelier-glass absolute top-[max(0.75rem,env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-35 flex w-[328px] max-w-[calc(100vw-24px)] flex-col overflow-hidden overscroll-contain rounded-[22px] border border-border bg-card/95 text-foreground shadow-2xl"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
          />

          {/* 抽屉头 */}
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-bold tracking-wider text-[#855B00] dark:text-[#E5A918]">
                素材库
              </div>
              <div className="text-xs text-muted-foreground">点击或拖拽到画布</div>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onUploadLocalFiles(e.target.files)
                    e.target.value = ''
                  }
                }}
              />
              <button
                type="button"
                aria-label="上传本地参考图"
                onClick={() => fileInputRef.current?.click()}
                title="上传本地参考图"
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/45 bg-[#E5A918]/15 px-2.5 text-xs font-semibold text-[#855B00] transition-[transform,scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[#E5A918]/25 active:scale-[0.96] dark:text-[#F5C443]"
              >
                <UploadIcon className="size-3.5" />
                <span>上传</span>
              </button>
              <button
                type="button"
                aria-label="关闭素材库"
                onClick={onClose}
                className="relative flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary/70 text-muted-foreground transition-[transform,scale,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground active:scale-[0.96]"
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </div>

          {/* 7 路资产源切换 */}
          <div className="grid grid-cols-7 gap-0.5 border-b border-border/80 bg-secondary/45 p-1.5">
            {DRAWER_TABS.map((item) => {
              const Icon = item.icon
              const active = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(1.02)
                    setTab(item.id)
                  }}
                  className={cn(
                    'flex min-w-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-xs font-semibold whitespace-nowrap transition-colors duration-150',
                    active
                      ? 'bg-foreground text-background dark:bg-[#E5A918] dark:text-[#151412]'
                      : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                  )}
                >
                  <Icon className="size-3.5" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>

          {/* 搜索框 + 姿势深度过滤 */}
          <div className="space-y-2 border-b border-border/80 px-3 py-2.5">
            <div className="relative flex items-center">
              <SearchIcon className="pointer-events-none absolute left-3 size-3.5 text-muted-foreground" />
              <input
                type="search"
                aria-label="搜索素材"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`检索${DRAWER_TABS.find((t) => t.id === tab)?.label}关键词…`}
                className="h-9 w-full rounded-full border border-border bg-background pr-3 pl-8.5 text-base text-foreground placeholder:text-muted-foreground focus:border-[#E5A918]/65 focus:outline-none sm:h-8.5 sm:text-xs"
              />
            </div>

            {tab === 'pose' && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">参考类型</span>
                <button
                  type="button"
                  onClick={() => {
                    playMechanicalSwitch(poseDepthDefault ? 0.94 : 1.08)
                    setPoseDepthDefault((v) => !v)
                  }}
                  className={cn(
                    'inline-flex h-6.5 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition-colors duration-150',
                    poseDepthDefault
                      ? 'border-[#E5A918]/60 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : 'border-border bg-secondary/60 text-muted-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'size-1.5 rounded-full',
                      poseDepthDefault ? 'bg-[#E5A918]' : 'bg-muted-foreground/60'
                    )}
                  />
                  <span>{poseDepthDefault ? '深度图' : '姿势原图'}</span>
                </button>
              </div>
            )}

            {tab === 'gallery' && (
              <div className="flex flex-wrap items-center gap-1">
                {GALLERY_KIND_FILTERS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      playMechanicalSwitch(1.02)
                      setGalleryKind(opt.id)
                    }}
                    className={cn(
                      'h-6.5 cursor-pointer rounded-full border px-2.5 text-xs font-semibold transition-colors',
                      galleryKind === opt.id
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918] dark:bg-[#E5A918] dark:text-[#151412]'
                        : 'border-border bg-secondary/55 text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {tab === 'vault' && user && (
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'all', label: '全部' },
                    { id: 'image', label: '图片' },
                    { id: 'prompt_card', label: '词卡' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      playMechanicalSwitch(1.02)
                      setVaultFilter(opt.id)
                    }}
                    className={cn(
                      'h-6.5 cursor-pointer rounded-full border px-2.5 text-xs font-semibold transition-colors',
                      vaultFilter === opt.id
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918] dark:bg-[#E5A918] dark:text-[#151412]'
                        : 'border-border bg-secondary/55 text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 素材网格列表 */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
            {tab === 'pose' && (
              posesRes.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载姿势库中…</span>
                </div>
              ) : posesRes.isError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>姿势库加载失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void posesRes.refetch()}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : filteredPoses.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <PersonStandingIcon className="size-6 opacity-60" />
                  <span>暂无匹配的姿势参考</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    {filteredPoses.map((pose) => {
                      const useDepth = poseDepthDefault && hasPoseDepthMap(pose)
                      const thumb = poseThumbPath(pose, useDepth)
                      const full = referenceImageUrl(poseImagePath(pose, useDepth))
                      const payload: CanvasAssetInsertPayload = {
                        asset: {
                          title: `姿势 · ${pose.角度 || pose.分类}`,
                          sourceKind: 'pose',
                          thumbUrl: thumb,
                          fullUrl: full,
                          caption: pose.姿势名称,
                          poseItem: pose,
                          useDepth,
                        },
                      }
                      return (
                        <button
                          key={pose.id}
                          type="button"
                          draggable
                          onDragStart={(e) => attachAssetDragPayload(e, payload)}
                          onClick={() => onInsert(payload)}
                          className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                            <DrawerThumbImage
                              src={thumb}
                              alt={pose.姿势名称}
                              className="size-full object-contain p-1 transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#D9381E] text-white opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                              <PlusIcon className="size-3.5" />
                            </span>
                          </div>
                          <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                            {pose.姿势名称}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {totalMatchingPoses > 48 && (
                    <div className="py-1 text-center text-xs text-muted-foreground">
                      已显示前 48 项（共 {totalMatchingPoses} 项），可输入关键词进一步筛选
                    </div>
                  )}
                </div>
              )
            )}

            {tab === 'costume' && (
              costumesRes.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载服装库中…</span>
                </div>
              ) : costumesRes.isError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>服装库加载失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void costumesRes.refetch()}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : filteredCostumes.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <ShirtIcon className="size-6 opacity-60" />
                  <span>暂无匹配的服装参考</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    {filteredCostumes.map((costume) => {
                      const thumb = referenceImageUrl(costume.缩略图)
                      const full = referenceImageUrl(costume.原图 || costume.预览图 || costume.缩略图)
                      const contain = isContainCostumeSource(costume.source)
                      const payload: CanvasAssetInsertPayload = {
                        asset: {
                          title: `服装 · ${costume.分类 || '穿搭'}`,
                          sourceKind: 'costume',
                          thumbUrl: thumb,
                          fullUrl: full,
                          contain,
                          caption: costume.服装名称,
                          costumeItem: costume,
                        },
                      }
                      return (
                        <button
                          key={costume.id}
                          type="button"
                          draggable
                          onDragStart={(e) => attachAssetDragPayload(e, payload)}
                          onClick={() => onInsert(payload)}
                          className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#2DD4BF]/65"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                            <DrawerThumbImage
                              src={thumb}
                              alt={costume.服装名称}
                              className={cn(
                                'size-full transition-transform duration-300 group-hover:scale-105',
                                contain ? 'bg-secondary/75 object-contain p-1 dark:bg-[#161513]' : 'object-cover object-top'
                              )}
                            />
                            <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#19857B] text-white opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                              <PlusIcon className="size-3.5" />
                            </span>
                          </div>
                          <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                            {costume.服装名称}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {totalMatchingCostumes > 48 && (
                    <div className="py-1 text-center text-xs text-muted-foreground">
                      已显示前 48 项（共 {totalMatchingCostumes} 项），可输入关键词进一步筛选
                    </div>
                  )}
                </div>
              )
            )}

            {tab === 'portrait' && (
              portraitsRes.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载人像库中…</span>
                </div>
              ) : portraitsRes.isError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>人像库加载失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void portraitsRes.refetch()}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : filteredPortraits.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <UserRoundIcon className="size-6 opacity-60" />
                  <span>暂无匹配的人像参考</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    {filteredPortraits.map((portrait) => {
                      const thumb = referenceImageUrl(portrait.缩略图)
                      const full = referenceImageUrl(portrait.原图 || portrait.缩略图)
                      const name = portrait.标题 || portrait.发型名称 || '人像参考'
                      const payload: CanvasAssetInsertPayload = {
                        asset: {
                          title: `人像 · ${portrait.分区 || '肖像'}`,
                          sourceKind: 'portrait',
                          thumbUrl: thumb,
                          fullUrl: full,
                          caption: name,
                          portraitItem: portrait,
                        },
                      }
                      return (
                        <button
                          key={portrait.id}
                          type="button"
                          draggable
                          onDragStart={(e) => attachAssetDragPayload(e, payload)}
                          onClick={() => onInsert(payload)}
                          className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                            <DrawerThumbImage
                              src={thumb}
                              alt={name}
                              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#E5A918] text-[#151412] opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                              <PlusIcon className="size-3.5" />
                            </span>
                          </div>
                          <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                            {name}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {totalMatchingPortraits > 48 && (
                    <div className="py-1 text-center text-xs text-muted-foreground">
                      已显示前 48 项（共 {totalMatchingPortraits} 项），可输入关键词进一步筛选
                    </div>
                  )}
                </div>
              )
            )}

            {tab === 'gallery' && (
              galleryKind === 'bookmarks' && !user ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs text-muted-foreground">
                  <BookmarkIcon className="size-6 opacity-60" />
                  <span>登录后可查看你在画廊收藏的作品</span>
                  <button
                    type="button"
                    onClick={() => openAuthModal('login')}
                    className="inline-flex h-8 cursor-pointer items-center rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
                  >
                    立即登录
                  </button>
                </div>
              ) : galleryLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>{galleryKind === 'bookmarks' ? '加载收藏中…' : '加载画廊灵感中…'}</span>
                </div>
              ) : galleryError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>{galleryError}</span>
                  <button
                    type="button"
                    onClick={() => setGalleryRetryTick((t) => t + 1)}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : visibleGalleryItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <ImagesIcon className="size-6 opacity-60" />
                  <span>
                    {galleryKind === 'bookmarks' && galleryItems.length === 0
                      ? '还没有收藏任何画廊作品'
                      : '暂无匹配的画廊灵感'}
                  </span>
                  {galleryKind === 'bookmarks' && galleryItems.length < galleryTotal && (
                    <button
                      type="button"
                      disabled={galleryLoadingMore}
                      onClick={() => void handleLoadMoreGallery()}
                      className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35 disabled:opacity-50"
                    >
                      {galleryLoadingMore ? '加载中…' : '加载更多收藏继续检索'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleGalleryItems.map((item) => {
                    const promptText = item.promptPublic
                      ? (item.promptText || item.promptZh || '').trim()
                      : ''
                    const hasImage = Boolean(item.thumbUrl || item.imageUrl)
                    const kindBadge =
                      item.creationKind === 'i2i_redraw'
                        ? '转绘'
                        : item.creationKind === 'visual_ref'
                          ? '纯图参考'
                          : item.creationKind === 'recipe'
                            ? '配方'
                            : '文生图'
                    const promptPayload: CanvasAssetInsertPayload | null = promptText
                      ? {
                          promptText,
                          promptTitle: `画廊 · ${item.title?.slice(0, 12) || '灵感'}`,
                        }
                      : null
                    const imgPayload: CanvasAssetInsertPayload | null = hasImage
                      ? {
                          asset: {
                            title: `画廊 · ${item.category || '灵感'}`,
                            sourceKind: 'gallery',
                            thumbUrl: item.thumbUrl || item.imageUrl,
                            fullUrl: item.imageUrl,
                            caption: item.title || '画廊参考图',
                          },
                        }
                      : null
                    const dragPayload = imgPayload ?? promptPayload
                    const isExpanded = expandedGalleryId === item.id
                    const workflowRefAssets: Array<Omit<CanvasAssetNode, 'id' | 'kind' | 'x' | 'y'>> =
                      item.referenceImages && item.referenceImages.length > 0
                        ? item.referenceImages
                            .filter((ref) => Boolean(ref.url))
                            .map((ref, idx) => ({
                              title: ref.label || `画廊参考 ${idx + 1}`,
                              sourceKind: 'gallery' as const,
                              thumbUrl: ref.thumbUrl || ref.url,
                              fullUrl: ref.url,
                              ...(ref.r2Key ? { r2Key: ref.r2Key } : {}),
                              caption: ref.label || item.title || '画廊参考图',
                            }))
                        : (item.creationKind === 'i2i_redraw' || item.creationKind === 'visual_ref') &&
                            (item.imageUrl || item.thumbUrl)
                          ? [
                              {
                                title: item.creationKind === 'visual_ref' ? '纯图参考' : '画廊参考',
                                sourceKind: 'gallery' as const,
                                thumbUrl: item.thumbUrl || item.imageUrl,
                                fullUrl: item.imageUrl || item.thumbUrl,
                                caption: item.title || '画廊参考图',
                              },
                            ]
                          : []
                    const canBuildWorkflow = Boolean(
                      onInsertWorkflow && (promptText || workflowRefAssets.length > 0)
                    )

                    return (
                      <div
                        key={item.id}
                        draggable={Boolean(dragPayload)}
                        onDragStart={(e) => {
                          if (dragPayload) attachAssetDragPayload(e, dragPayload)
                        }}
                        className="rounded-xl border border-border bg-secondary/45 p-2.5 transition-colors hover:border-foreground/25"
                      >
                        <div className="flex gap-2.5">
                          {hasImage && imgPayload && (
                            <div className="relative h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-secondary">
                              <DrawerThumbImage
                                src={item.thumbUrl || item.imageUrl}
                                alt={item.title || '画廊作品'}
                                className="size-full object-cover"
                              />
                            </div>
                          )}
                          <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                            <div className="flex items-start justify-between gap-1.5">
                              <div className="line-clamp-2 text-xs font-semibold text-foreground">
                                {item.title || '画廊作品'}
                              </div>
                              <span className="shrink-0 rounded-full border border-border bg-card px-1.5 py-0.5 text-xs text-muted-foreground">
                                {kindBadge}
                              </span>
                            </div>

                            {promptText && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedGalleryId((curr) => (curr === item.id ? null : item.id))
                                }
                                className="flex cursor-pointer items-start gap-1 text-left text-xs leading-relaxed text-muted-foreground hover:text-foreground"
                              >
                                <span className={cn('min-w-0 flex-1', !isExpanded && 'line-clamp-2')}>
                                  {promptText}
                                </span>
                                {isExpanded ? (
                                  <ChevronUpIcon className="mt-0.5 size-3.5 shrink-0" />
                                ) : (
                                  <ChevronDownIcon className="mt-0.5 size-3.5 shrink-0" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
                          {imgPayload && (
                            <button
                              type="button"
                              onClick={() => onInsert(imgPayload)}
                              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2 text-xs text-foreground hover:border-[#E5A918]/60"
                            >
                              <PlusIcon className="size-3" />
                              <span>参考图</span>
                            </button>
                          )}
                          {promptPayload && (
                            <button
                              type="button"
                              draggable
                              onDragStart={(e) => {
                                e.stopPropagation()
                                attachAssetDragPayload(e, promptPayload)
                              }}
                              onClick={() => onInsert(promptPayload)}
                              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/45 bg-[#E5A918]/15 px-2 text-xs font-semibold text-[#855B00] hover:bg-[#E5A918]/25 dark:text-[#F5C443]"
                            >
                              <SparklesIcon className="size-3" />
                              <span>画面描述</span>
                            </button>
                          )}
                          {promptText && activeFillTargetLabel && onFillSelectedNode && (
                            <button
                              type="button"
                              title={`填入「${activeFillTargetLabel}」`}
                              onClick={() => onFillSelectedNode(promptText)}
                              className="inline-flex h-6.5 max-w-[116px] cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/45 bg-[#19857B]/12 px-2 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                            >
                              <Wand2Icon className="size-3 shrink-0" />
                              <span className="truncate">填入选中</span>
                            </button>
                          )}
                          {canBuildWorkflow && (
                            <button
                              type="button"
                              title="一键创建并连线工作流节点"
                              onClick={() =>
                                onInsertWorkflow?.({
                                  ...(promptText ? { promptText } : {}),
                                  promptTitle: item.title?.slice(0, 14) || '画廊画面描述',
                                  ...(workflowRefAssets.length > 0
                                    ? { refAssets: workflowRefAssets }
                                    : {}),
                                })
                              }
                              className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2 text-xs font-medium text-foreground hover:border-[#D9381E]/55 hover:text-[#D9381E]"
                            >
                              <WorkflowIcon className="size-3" />
                              <span>搭建</span>
                            </button>
                          )}
                          {promptText && (
                            <button
                              type="button"
                              aria-label="复制画面描述"
                              title="复制画面描述"
                              onClick={() => void handleCopyPromptText(item.id, promptText)}
                              className="ml-auto flex size-6.5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                            >
                              {copiedId === item.id ? (
                                <CheckIcon className="size-3 text-[#19857B]" />
                              ) : (
                                <CopyIcon className="size-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}

                  {galleryItems.length < galleryTotal && (
                    <button
                      type="button"
                      disabled={galleryLoadingMore}
                      onClick={() => void handleLoadMoreGallery()}
                      className="flex h-8.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-card text-xs font-semibold text-foreground hover:border-[#E5A918]/60 disabled:opacity-50"
                    >
                      {galleryLoadingMore ? (
                        <>
                          <LoaderCircleIcon className="size-3.5 animate-spin text-[#E5A918]" />
                          <span>加载更多中…</span>
                        </>
                      ) : (
                        <span>
                          加载更多（{galleryItems.length}/{galleryTotal}）
                        </span>
                      )}
                    </button>
                  )}
                </div>
              )
            )}

            {tab === 'cast' && (
              !user ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs text-muted-foreground">
                  <ContactRoundIcon className="size-6 opacity-60" />
                  <span>登录后可将个人演员卡直接拖入画布连线创作</span>
                  <button
                    type="button"
                    onClick={() => openAuthModal('login')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                  >
                    <LogInIcon className="size-3.5" />
                    <span>立即登录</span>
                  </button>
                </div>
              ) : castRes.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载演员卡中…</span>
                </div>
              ) : castRes.isError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>加载演员卡失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void castRes.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : (() => {
                const q = debouncedSearch.toLowerCase()
                const list = (castRes.data?.characters ?? []).filter((c) => {
                  if (!q) return true
                  return (
                    c.name.toLowerCase().includes(q) ||
                    c.tagline.toLowerCase().includes(q) ||
                    c.tags.some((t) => t.toLowerCase().includes(q))
                  )
                })
                if (list.length === 0) {
                  const hasAnyCast = (castRes.data?.characters ?? []).length > 0
                  return (
                    <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                      <ContactRoundIcon className="size-6 opacity-50" />
                      <span>
                        {!hasAnyCast
                          ? '还没有演员卡，建档后可随时拖入画布'
                          : '没有匹配的演员卡'}
                      </span>
                      {!hasAnyCast && (
                        <Link
                          to="/cast"
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                        >
                          <span>前往我的演员卡</span>
                        </Link>
                      )}
                    </div>
                  )
                }
                return (
                  <div className="grid grid-cols-2 gap-2.5">
                    {list.map((char) => {
                      const buildCastPayload = (): CanvasAssetInsertPayload => {
                        const refs = uploadedReferences(
                          char.name,
                          char.coverUrl,
                          1024,
                          1365,
                          0,
                          char.coverR2Key ?? undefined
                        )
                        return {
                          asset: {
                            title: `演员 · ${char.name}`,
                            sourceKind: 'portrait',
                            thumbUrl: char.coverUrl,
                            fullUrl: char.coverUrl,
                            r2Key: char.coverR2Key ?? undefined,
                            caption: char.tagline || char.name,
                            portraitItem: refs.portrait,
                          },
                        }
                      }
                      return (
                        <button
                          key={char.id}
                          type="button"
                          draggable
                          onDragStart={(e) => attachAssetDragPayload(e, buildCastPayload())}
                          onClick={() => onInsert(buildCastPayload())}
                          className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                            <DrawerThumbImage
                              src={toPrivateThumbUrl(char.coverUrl)}
                              alt={char.name}
                              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute top-1.5 left-1.5 rounded-full border border-border/60 bg-background/92 px-2 py-0.5 font-mono text-xs text-foreground dark:border-white/15 dark:bg-[#161513]/92 dark:text-white">
                              {char.itemCount} 造型
                            </span>
                            <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#D9381E] text-white opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                              <PlusIcon className="size-3.5" />
                            </span>
                          </div>
                          <div className="truncate px-2 py-1.5 text-xs font-semibold text-foreground">
                            {char.name}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )
              })()
            )}

            {tab === 'vault' && (
              !user ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs text-muted-foreground">
                  <BookmarkIcon className="size-6 opacity-60" />
                  <span>登录后可复用拆图素材与画布收藏内容</span>
                  <button
                    type="button"
                    onClick={() => openAuthModal('login')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                  >
                    <LogInIcon className="size-3.5" />
                    <span>立即登录</span>
                  </button>
                </div>
              ) : vaultRes.isLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载我的素材中…</span>
                </div>
              ) : vaultRes.isError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <span>我的素材加载失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void vaultRes.refetch()}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重新加载</span>
                  </button>
                </div>
              ) : filteredVault.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <PaletteIcon className="size-6 opacity-55" />
                  <span>暂无匹配的我的素材，可在逆向拆图、角色设定或画布文本节点中存入</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* 词卡类素材 */}
                  {filteredVault.some((a) => a.assetFormat === 'prompt_card') && (
                    <div className="space-y-2">
                      {filteredVault
                        .filter((a) => a.assetFormat === 'prompt_card')
                        .map((asset) => {
                          const badge = vaultCardLabel(asset)
                          const payload: CanvasAssetInsertPayload = {
                            promptText: asset.promptPayload,
                            promptTitle: asset.title,
                            promptRole: vaultPromptRole(asset),
                          }
                          return (
                            <div
                              key={asset.id}
                              draggable
                              onDragStart={(e) => attachAssetDragPayload(e, payload)}
                              className="rounded-xl border border-border bg-secondary/45 p-2.5 transition-colors hover:border-[#E5A918]/65"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <FileTextIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#E5A918]" />
                                  <span className="truncate text-xs font-semibold text-foreground">
                                    {asset.title}
                                  </span>
                                </div>
                                <span className="shrink-0 rounded-full border border-border bg-card px-1.5 py-0.5 text-xs text-muted-foreground">
                                  {badge}
                                </span>
                              </div>

                              {asset.palette.length > 0 && (
                                <div className="mt-1.5 flex items-center gap-1">
                                  {asset.palette.slice(0, 5).map((hex) => (
                                    <span
                                      key={hex}
                                      title={hex}
                                      style={{ backgroundColor: hex }}
                                      className="size-3 rounded-full border border-black/15"
                                    />
                                  ))}
                                </div>
                              )}

                              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                {asset.promptPayload}
                              </p>

                              <div className="mt-2 flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onInsert(payload)}
                                  className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-[#E5A918]/45 bg-[#E5A918]/15 px-2 text-xs font-semibold text-[#855B00] hover:bg-[#E5A918]/25 dark:text-[#F5C443]"
                                >
                                  <PlusIcon className="size-3" />
                                  <span>落入画布</span>
                                </button>
                                {activeFillTargetLabel && onFillSelectedNode && (
                                  <button
                                    type="button"
                                    title={`填入「${activeFillTargetLabel}」`}
                                    onClick={() => onFillSelectedNode(asset.promptPayload)}
                                    className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/45 bg-[#19857B]/12 px-2 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                                  >
                                    <Wand2Icon className="size-3" />
                                    <span>填入选中</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label="复制内容"
                                  title="复制内容"
                                  onClick={() => void handleCopyPromptText(asset.id, asset.promptPayload)}
                                  className="ml-auto flex size-6.5 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                                >
                                  {copiedId === asset.id ? (
                                    <CheckIcon className="size-3 text-[#19857B]" />
                                  ) : (
                                    <CopyIcon className="size-3" />
                                  )}
                                </button>
                              </div>
                            </div>
                          )
                        })}
                    </div>
                  )}

                  {/* 图片类素材 */}
                  {filteredVault.some((a) => a.assetFormat === 'image') && (
                    <div className="grid grid-cols-2 gap-2">
                      {filteredVault
                        .filter((a) => a.assetFormat === 'image')
                        .map((asset) => {
                          const dimLabel = vaultCardLabel(asset)
                          const buildVaultPayload = (): CanvasAssetInsertPayload => {
                            const url = asset.imageUrl!
                            const refs = uploadedReferences(
                              asset.title,
                              url,
                              1024,
                              1365,
                              0,
                              asset.r2Key ?? undefined
                            )
                            if (asset.dimension === 'pose') {
                              return {
                                asset: {
                                  title: '我的姿势',
                                  sourceKind: 'pose',
                                  thumbUrl: url,
                                  fullUrl: url,
                                  r2Key: asset.r2Key ?? undefined,
                                  caption: asset.title,
                                  contain: true,
                                  poseItem: refs.pose,
                                },
                              }
                            }
                            if (asset.dimension === 'costume') {
                              return {
                                asset: {
                                  title: '我的服装',
                                  sourceKind: 'costume',
                                  thumbUrl: url,
                                  fullUrl: url,
                                  r2Key: asset.r2Key ?? undefined,
                                  caption: asset.title,
                                  contain: true,
                                  costumeItem: refs.costume,
                                },
                              }
                            }
                            if (asset.dimension === 'portrait') {
                              return {
                                asset: {
                                  title: asset.subType === 'character-sheet' ? '角色设定' : '我的人像',
                                  sourceKind: 'portrait',
                                  thumbUrl: url,
                                  fullUrl: url,
                                  r2Key: asset.r2Key ?? undefined,
                                  caption: asset.title,
                                  portraitItem: refs.portrait,
                                },
                              }
                            }
                            return {
                              asset: {
                                title: `我的${dimLabel}`,
                                sourceKind: 'upload',
                                thumbUrl: url,
                                fullUrl: url,
                                r2Key: asset.r2Key ?? undefined,
                                caption: asset.title,
                              },
                            }
                          }
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              draggable
                              onDragStart={(e) => attachAssetDragPayload(e, buildVaultPayload())}
                              onClick={() => onInsert(buildVaultPayload())}
                              className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65"
                            >
                              <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                                <DrawerThumbImage
                                  src={toPrivateThumbUrl(asset.imageUrl!)}
                                  alt={asset.title}
                                  className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                                />
                                <span className="absolute top-1.5 left-1.5 rounded-full border border-border/60 bg-background/92 px-2 py-0.5 text-xs text-foreground dark:border-white/15 dark:bg-[#161513]/92 dark:text-white">
                                  {dimLabel}
                                </span>
                                <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#D9381E] text-white opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                                  <PlusIcon className="size-3.5" />
                                </span>
                              </div>
                              <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                                {asset.title}
                              </div>
                            </button>
                          )
                        })}
                    </div>
                  )}

                  {totalMatchingVault > 60 && (
                    <div className="py-1 text-center text-xs text-muted-foreground">
                      已显示前 60 项（共 {totalMatchingVault} 项），可输入关键词进一步筛选
                    </div>
                  )}
                </div>
              )
            )}

            {tab === 'history' && (
              !user ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs text-muted-foreground">
                  <HistoryIcon className="size-6 opacity-60" />
                  <span>登录后可把云端作品拖入画布继续衍生</span>
                  <button
                    type="button"
                    onClick={() => openAuthModal('login')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                  >
                    <LogInIcon className="size-3.5" />
                    <span>立即登录</span>
                  </button>
                </div>
              ) : succeededHistory.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-16 text-center text-xs text-muted-foreground">
                  <HistoryIcon className="size-6 opacity-60" />
                  <span>暂无云端历史作品，生成图片后会显示在这里</span>
                  <button
                    type="button"
                    onClick={() => void refreshHistory()}
                    className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:border-foreground/35"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>刷新作品记录</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    {succeededHistory.map((job) => {
                      const r2Key = job.imageUrl.startsWith('/api/files/')
                        ? job.imageUrl.slice('/api/files/'.length)
                        : undefined
                      const payload: CanvasAssetInsertPayload = {
                        asset: {
                          title: '历史作品',
                          sourceKind: 'history',
                          thumbUrl: job.imageUrl,
                          fullUrl: job.imageUrl,
                          r2Key,
                          caption: job.recipeSummary || '云端作品',
                        },
                      }
                      return (
                        <button
                          key={job.id}
                          type="button"
                          draggable
                          onDragStart={(e) => attachAssetDragPayload(e, payload)}
                          onClick={() => onInsert(payload)}
                          className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                            <DrawerThumbImage
                              src={toPrivateThumbUrl(job.imageUrl)}
                              alt={job.recipeSummary || '历史成图'}
                              className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                            <span className="absolute right-1.5 bottom-1.5 flex size-6 scale-90 items-center justify-center rounded-full bg-[#D9381E] text-white opacity-0 shadow transition-[opacity,scale] duration-150 ease-[var(--ease-out)] group-hover:scale-100 group-hover:opacity-100">
                              <PlusIcon className="size-3.5" />
                            </span>
                          </div>
                          <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                            {job.recipeSummary || '云端作品'}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                  {totalMatchingHistory > 40 && (
                    <div className="py-1 text-center text-xs text-muted-foreground">
                      已显示最近 40 项（共 {totalMatchingHistory} 项），可输入关键词进一步筛选
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}, (prev, next) => {
  if (!prev.open && !next.open) return true
  return (
    prev.open === next.open &&
    prev.requestedTab === next.requestedTab &&
    prev.history === next.history &&
    prev.activeFillTargetLabel === next.activeFillTargetLabel
  )
})
