import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  FileTextIcon,
  HistoryIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  PaletteIcon,
  PersonStandingIcon,
  PlusIcon,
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
import { fetchPublicGalleryItemsApi, fetchUserAssetsApi } from '@/lib/apiClient'
import { MOTION_EASE_DRAWER } from '@/lib/motionTokens'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import {
  hasPoseDepthMap,
  poseImagePath,
  poseThumbPath,
  referenceImageUrl,
  uploadedReferences,
} from '@/lib/recipeImages'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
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

type DrawerTab = 'pose' | 'costume' | 'portrait' | 'gallery' | 'history' | 'vault'
type VaultFilter = 'all' | 'image' | 'prompt_card'

export const CANVAS_ASSET_DRAG_MIME = 'application/x-castdeck-canvas-asset'

export interface CanvasAssetInsertPayload {
  asset?: Omit<CanvasAssetNode, 'id' | 'kind' | 'x' | 'y'>
  promptText?: string
  promptTitle?: string
  promptRole?: CanvasTextRole
}

export interface CanvasGalleryWorkflowPayload {
  promptText: string
  promptTitle: string
  refAsset?: Omit<CanvasAssetNode, 'id' | 'kind' | 'x' | 'y'>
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
  { id: 'pose', label: '姿势', icon: PersonStandingIcon },
  { id: 'costume', label: '服装', icon: ShirtIcon },
  { id: 'portrait', label: '人像', icon: UserRoundIcon },
  { id: 'vault', label: '素材', icon: BookmarkIcon },
  { id: 'gallery', label: '画廊', icon: ImagesIcon },
  { id: 'history', label: '作品', icon: HistoryIcon },
]

const GALLERY_KIND_FILTERS: Array<{ id: 'all' | GalleryCreationKind; label: string }> = [
  { id: 'all', label: '全部' },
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

export function CanvasAssetDrawer({
  open,
  onClose,
  history,
  activeFillTargetLabel,
  onInsert,
  onFillSelectedNode,
  onInsertWorkflow,
  onUploadLocalFiles,
}: {
  open: boolean
  onClose: () => void
  history: GenerationHistoryItem[]
  activeFillTargetLabel?: string | null
  onInsert: (payload: CanvasAssetInsertPayload) => void
  onFillSelectedNode?: (text: string) => void
  onInsertWorkflow?: (payload: CanvasGalleryWorkflowPayload) => void
  onUploadLocalFiles: (files: FileList | File[]) => void
}) {
  const { user, openAuthModal } = useStudio()
  const [tab, setTab] = useState<DrawerTab>('pose')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [poseDepthDefault, setPoseDepthDefault] = useState(false)
  const [galleryKind, setGalleryKind] = useState<'all' | GalleryCreationKind>('all')
  const [galleryItems, setGalleryItems] = useState<GalleryItemDTO[]>([])
  const [galleryTotal, setGalleryTotal] = useState(0)
  const [galleryLoading, setGalleryLoading] = useState(false)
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

  useEffect(() => {
    if (!open || tab !== 'gallery') return
    let alive = true
    const timer = window.setTimeout(() => {
      setGalleryLoading(true)
      void fetchPublicGalleryItemsApi({
        source: 'all',
        kind: galleryKind,
        category: '全部',
        sort: 'featured',
        aspectRatio: 'all',
        q: debouncedSearch || undefined,
        limit: 24,
        offset: 0,
      })
        .then((res) => {
          if (!alive) return
          setGalleryItems(res.items || [])
          setGalleryTotal(res.total || 0)
        })
        .catch(() => {
          if (!alive) return
          setGalleryItems([])
          setGalleryTotal(0)
        })
        .finally(() => {
          if (alive) setGalleryLoading(false)
        })
    }, 0)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [open, tab, galleryKind, debouncedSearch])

  const handleLoadMoreGallery = async () => {
    if (galleryLoadingMore || galleryItems.length >= galleryTotal) return
    setGalleryLoadingMore(true)
    try {
      const res = await fetchPublicGalleryItemsApi({
        source: 'all',
        kind: galleryKind,
        category: '全部',
        sort: 'featured',
        aspectRatio: 'all',
        q: debouncedSearch || undefined,
        limit: 24,
        offset: galleryItems.length,
      })
      setGalleryItems((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        const added = (res.items || []).filter((x) => !seen.has(x.id))
        return [...prev, ...added]
      })
      setGalleryTotal(res.total || galleryTotal)
    } finally {
      setGalleryLoadingMore(false)
    }
  }

  const handleCopyPromptText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      toast.success('已复制提示词')
      window.setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1400)
    } catch {
      toast.error('复制失败，请手动选中复制')
    }
  }

  const q = search.trim().toLowerCase()

  const filteredPoses = useMemo<PoseItem[]>(() => {
    const list = posesRes.data?.items ?? []
    const scoped = poseDepthDefault
      ? list.filter((p) => !p.source && hasPoseDepthMap(p))
      : list
    if (!q) return scoped.slice(0, 48)
    return scoped
      .filter((p) =>
        `${p.姿势名称} ${p.分类} ${p.角度} ${p.体系} ${p.检索 || ''}`.toLowerCase().includes(q)
      )
      .slice(0, 48)
  }, [posesRes.data?.items, poseDepthDefault, q])

  const filteredCostumes = useMemo<CostumeItem[]>(() => {
    const list = costumesRes.data ?? []
    if (!q) return list.slice(0, 48)
    return list
      .filter((c) => `${c.服装名称} ${c.分类} ${c.关键词 || ''} ${c.检索 || ''}`.toLowerCase().includes(q))
      .slice(0, 48)
  }, [costumesRes.data, q])

  const filteredPortraits = useMemo<PortraitItem[]>(() => {
    const list = portraitsRes.data ?? []
    if (!q) return list.slice(0, 48)
    return list
      .filter((p) =>
        `${p.标题} ${p.发型名称} ${p.分区} ${p.检索 || ''}`.toLowerCase().includes(q)
      )
      .slice(0, 48)
  }, [portraitsRes.data, q])

  const succeededHistory = useMemo(() => {
    const list = history.filter((h) => h.status === 'succeeded' && h.imageUrl)
    if (!q) return list.slice(0, 40)
    return list
      .filter((h) => `${h.recipeSummary} ${h.snapshot?.sceneNote || ''}`.toLowerCase().includes(q))
      .slice(0, 40)
  }, [history, q])

  const filteredVault = useMemo(() => {
    const list = (vaultRes.data?.assets ?? []).filter((a) => {
      const valid =
        (a.assetFormat === 'image' && Boolean(a.imageUrl)) ||
        (a.assetFormat === 'prompt_card' && Boolean(a.promptPayload.trim()))
      if (!valid) return false
      if (vaultFilter === 'image') return a.assetFormat === 'image'
      if (vaultFilter === 'prompt_card') return a.assetFormat === 'prompt_card'
      return true
    })
    if (!q) return list.slice(0, 60)
    return list
      .filter((a) =>
        `${a.title} ${vaultCardLabel(a)} ${a.promptPayload || ''} ${(a.tags || []).join(' ')}`
          .toLowerCase()
          .includes(q)
      )
      .slice(0, 60)
  }, [vaultRes.data?.assets, vaultFilter, q])

  const prefersReduced = useReducedMotion()

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          data-canvas-interactive="true"
          data-canvas-scrollable="true"
          onPointerDown={(e) => e.stopPropagation()}
          initial={prefersReduced ? { opacity: 0 } : { x: 340, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { x: 340, opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.14 : 0.22, ease: MOTION_EASE_DRAWER }}
          className="atelier-glass absolute top-[max(0.75rem,env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 flex w-[328px] max-w-[calc(100vw-24px)] flex-col overflow-hidden overscroll-contain rounded-[22px] border border-border bg-card/95 text-foreground shadow-2xl"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
          />

          {/* 抽屉头 */}
          <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-3.5">
            <div className="space-y-0.5">
              <div className="text-xs font-bold tracking-wider text-[#B88300] dark:text-[#E5A918]">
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

          {/* 6 路资产源切换 */}
          <div className="grid grid-cols-6 gap-1 border-b border-border/80 bg-secondary/45 p-1.5">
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
                    'flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-xs font-semibold transition-colors duration-150',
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
                      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[scale,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65 active:scale-[0.98]"
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                        <img
                          src={thumb}
                          alt={pose.姿势名称}
                          loading="lazy"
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
            )}

            {tab === 'costume' && (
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
                      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[scale,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#2DD4BF]/65 active:scale-[0.98]"
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                        <img
                          src={thumb}
                          alt={costume.服装名称}
                          loading="lazy"
                          className={cn(
                            'size-full transition-transform duration-300 group-hover:scale-105',
                            contain ? 'bg-white object-contain p-1' : 'object-cover object-top'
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
            )}

            {tab === 'portrait' && (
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
                      className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[scale,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65 active:scale-[0.98]"
                    >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                        <img
                          src={thumb}
                          alt={name}
                          loading="lazy"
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
            )}

            {tab === 'gallery' && (
              galleryLoading ? (
                <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载灵感词库中…</span>
                </div>
              ) : galleryItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <ImagesIcon className="size-6 opacity-60" />
                  <span>暂无匹配的画廊灵感</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {galleryItems.map((item) => {
                    const promptText = (item.promptText || item.promptZh || '').trim()
                    const hasImage = Boolean(item.thumbUrl || item.imageUrl)
                    const kindBadge =
                      item.creationKind === 'i2i_redraw'
                        ? '转绘'
                        : item.creationKind === 'recipe'
                          ? '配方'
                          : '文生图'
                    const promptPayload: CanvasAssetInsertPayload | null = promptText
                      ? {
                          promptText,
                          promptTitle: `画廊词 · ${item.title?.slice(0, 12) || '灵感'}`,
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
                    const primaryRef = item.referenceImages?.[0]
                    const workflowRefUrl =
                      primaryRef?.url || (item.creationKind === 'i2i_redraw' ? item.imageUrl : '')
                    const workflowRefThumb =
                      primaryRef?.thumbUrl || primaryRef?.url || item.thumbUrl || item.imageUrl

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
                          {hasImage && (
                            <img
                              src={item.thumbUrl || item.imageUrl}
                              alt={item.title}
                              loading="lazy"
                              className="h-20 w-16 shrink-0 cursor-grab rounded-lg object-cover active:cursor-grabbing"
                            />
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
                              <span>提示词</span>
                            </button>
                          )}
                          {promptText && activeFillTargetLabel && onFillSelectedNode && (
                            <button
                              type="button"
                              title={`直接填入「${activeFillTargetLabel}」`}
                              onClick={() => onFillSelectedNode(promptText)}
                              className="inline-flex h-6.5 max-w-[116px] cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/45 bg-[#19857B]/12 px-2 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                            >
                              <Wand2Icon className="size-3 shrink-0" />
                              <span className="truncate">填入选中</span>
                            </button>
                          )}
                          {promptText && onInsertWorkflow && (
                            <button
                              type="button"
                              title="一键创建并连线提示词与生图节点"
                              onClick={() =>
                                onInsertWorkflow({
                                  promptText,
                                  promptTitle: item.title?.slice(0, 14) || '画廊提示词',
                                  ...(workflowRefUrl
                                    ? {
                                        refAsset: {
                                          title: primaryRef?.label || '画廊参考',
                                          sourceKind: 'gallery',
                                          thumbUrl: workflowRefThumb,
                                          fullUrl: workflowRefUrl,
                                          ...(primaryRef?.r2Key ? { r2Key: primaryRef.r2Key } : {}),
                                          caption: item.title || '画廊参考图',
                                        },
                                      }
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
                              aria-label="复制提示词"
                              title="复制提示词"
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

            {tab === 'vault' && (
              !user ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs text-muted-foreground">
                  <BookmarkIcon className="size-6 opacity-60" />
                  <span>登录后可复用拆图素材、画风卡与画布收藏词条</span>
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
              ) : filteredVault.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <PaletteIcon className="size-6 opacity-55" />
                  <span>暂无匹配的私人素材，可在灵感拆图、角色设定或画布词节点中存入</span>
                </div>
              ) : (
                <div className="space-y-3">
                  {/* 词卡类素材（画风卡 / 光影卡 / 氛围卡 / 收藏词条） */}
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
                                  <FileTextIcon className="size-3.5 shrink-0 text-[#B88300] dark:text-[#E5A918]" />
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
                                    title={`直接填入「${activeFillTargetLabel}」`}
                                    onClick={() => onFillSelectedNode(asset.promptPayload)}
                                    className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full border border-[#19857B]/45 bg-[#19857B]/12 px-2 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                                  >
                                    <Wand2Icon className="size-3" />
                                    <span>填入选中</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  aria-label="复制词条"
                                  title="复制词条"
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
                              className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[scale,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65 active:scale-[0.98]"
                            >
                              <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                                <img
                                  src={asset.imageUrl!}
                                  alt={asset.title}
                                  loading="lazy"
                                  className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
                                />
                                <span className="absolute top-1.5 left-1.5 rounded-full bg-black/72 px-2 py-0.5 text-xs text-white">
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
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-muted-foreground">
                  <HistoryIcon className="size-6 opacity-60" />
                  <span>暂无云端历史作品，生成图片后会显示在这里</span>
                </div>
              ) : (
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
                        className="group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border border-border bg-secondary/45 text-left transition-[scale,border-color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/65 active:scale-[0.98]"
                      >
                      <div className="relative aspect-[3/4] w-full overflow-hidden bg-secondary">
                        <img
                          src={job.imageUrl}
                          alt={job.recipeSummary || '历史成图'}
                          loading="lazy"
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
              )
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
