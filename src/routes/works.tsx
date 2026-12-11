import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import {
  BanIcon,
  CheckIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  ClockIcon,
  DownloadIcon,
  ImageIcon,
  LoaderCircleIcon,
  LogInIcon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
import { ScrollToTopButton } from '@/components/common/ScrollToTopButton'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
import { computeGalleryCols, distributeMasonryCols } from '@/components/gallery/galleryUtils'
import { EditorialTextEffect } from '@/components/motion/SignatureBlocks'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import { formatShortTime, isWorkshopExclusiveJob } from '@/lib/studioPromptChips'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { getEffectiveStyleCatalog, PUBLIC_CAMERA_PRESETS, type StudioAspectRatio } from '../../shared/studio'
import type { GenerationHistoryItem } from '@/types/gallery'

const ImageViewer = lazy(() =>
  import('@/components/common/ImageViewer').then((m) => ({ default: m.ImageViewer }))
)
const ReferenceComparisonDialog = lazy(() =>
  import('@/components/common/ReferenceComparisonDialog').then((m) => ({
    default: m.ReferenceComparisonDialog,
  }))
)
const PublishToGalleryDialog = lazy(() =>
  import('@/components/gallery/PublishToGalleryDialog').then((m) => ({
    default: m.PublishToGalleryDialog,
  }))
)
const WorkDetailDialog = lazy(() =>
  import('@/components/studio/WorkDetailDialog').then((m) => ({ default: m.WorkDetailDialog }))
)

type StatusFilter = 'all' | 'succeeded' | 'active' | 'failed'
type SourceFilter = 'all' | 'studio' | 'extract' | 'kit' | 'canvas'

const STATUS_TABS: ReadonlyArray<{ id: StatusFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'succeeded', label: '已完成' },
  { id: 'active', label: '生成中' },
  { id: 'failed', label: '失败' },
]

const SOURCE_TABS: ReadonlyArray<{ id: SourceFilter; label: string }> = [
  { id: 'all', label: '全部来源' },
  { id: 'studio', label: '创作台' },
  { id: 'extract', label: '逆向拆图' },
  { id: 'kit', label: '工坊' },
  { id: 'canvas', label: '无限画布' },
]

function getWorkAspectStyle(aspectRatio?: string | null): { aspectRatio: string } | undefined {
  if (!aspectRatio || aspectRatio === 'auto') return undefined
  const parts = aspectRatio.split(':').map(Number)
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return { aspectRatio: `${parts[0]} / ${parts[1]}` }
  }
  return undefined
}

export const Route = createFileRoute('/works')({
  staticData: { title: '我的作品' },
  component: MyWorksPage,
})

function MyWorksPage() {
  const navigate = useNavigate()
  const { user, platform, providers, recipe, history, historyTotal } = useStudioShallow((s) => ({
    user: s.user,
    platform: s.platform,
    providers: s.providers,
    recipe: s.recipe,
    history: s.history,
    historyTotal: s.historyTotal,
  }))
  const {
    openAuthModal,
    refreshHistory,
    loadMoreHistory,
    cancelQueuedJob,
    removeHistoryItem,
    removeHistoryItems,
    dismissPreview,
    applyRecipe,
    addExtraImage,
    setSelectedProvider,
    setSelectedProfileForProvider,
    setSelectedResolutionForProfile,
    setUserPrompt,
    setSceneNote,
    setAspectRatio,
    setStylePreset,
    setActiveCustomStyleCard,
    setActiveCameraCard,
    setTextToImageMode,
    setAllowFaceStyleShift,
    setAllowPoseStyleShift,
    setRemixGallerySource,
    setStudioMode,
  } = useStudioActions()

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [searchText, setSearchText] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [masonryColCount, setMasonryColCount] = useState(() =>
    computeGalleryCols(typeof window !== 'undefined' ? window.innerWidth : 1280, 5)
  )
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  const loadingMoreRef = useRef(false)

  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false)
  const [batchDeleting, setBatchDeleting] = useState(false)

  const [detailItemId, setDetailItemId] = useState<string | null>(null)
  const [lastDetailItem, setLastDetailItem] = useState<GenerationHistoryItem | null>(null)
  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const [compareItem, setCompareItem] = useState<GenerationHistoryItem | null>(null)
  const [publishItem, setPublishItem] = useState<GenerationHistoryItem | null>(null)
  const [pendingDelete, setPendingDelete] = useState<GenerationHistoryItem | null>(null)
  const [deletingSingle, setDeletingSingle] = useState(false)

  const userId = user?.id ?? null
  const [prevWorksUserId, setPrevWorksUserId] = useState<string | null>(userId)
  if (userId !== prevWorksUserId) {
    setPrevWorksUserId(userId)
    setBatchMode(false)
    setSelectedIds(new Set())
    setBatchDeleteOpen(false)
    setDetailItemId(null)
    setLastDetailItem(null)
    setZoomUrl(null)
    setCompareItem(null)
    setPublishItem(null)
    setPendingDelete(null)
  }
  useEffect(() => {
    if (userId && history.length === 0) {
      void refreshHistory()
    }
  }, [userId, history.length, refreshHistory])

  const styleCatalog = useMemo(() => getEffectiveStyleCatalog(platform), [platform])
  const styleLabelMap = useMemo(
    () => new Map(styleCatalog.map((s) => [s.id, s.label])),
    [styleCatalog]
  )
  const deferredSearchText = useDeferredValue(searchText)

  const filteredItems = useMemo(() => {
    const q = deferredSearchText.trim().toLowerCase()
    return history.filter((item) => {
      if (statusFilter === 'succeeded' && item.status !== 'succeeded') return false
      if (
        statusFilter === 'active' &&
        item.status !== 'processing' &&
        item.status !== 'queued'
      ) {
        return false
      }
      if (
        statusFilter === 'failed' &&
        item.status !== 'failed' &&
        item.status !== 'cancelled'
      ) {
        return false
      }
      if (sourceFilter !== 'all') {
        const src = item.snapshot?.sourceKind ?? 'studio'
        const isExtractLike =
          src === 'extract' ||
          src === 'cutout' ||
          Boolean(item.snapshot?.decomposedLayers?.length)
        if (sourceFilter === 'extract') {
          if (!isExtractLike) return false
        } else if (sourceFilter === 'kit') {
          if (
            src !== 'kit' &&
            src !== 'upscale' &&
            src !== 'translate' &&
            src !== 'expand' &&
            src !== 'panorama'
          ) {
            return false
          }
        } else if (sourceFilter === 'canvas') {
          if (src !== 'canvas' || Boolean(item.snapshot?.decomposedLayers?.length)) return false
        } else if (src !== sourceFilter) {
          return false
        }
      }
      if (!q) return true
      const styleLabel = item.stylePreset ? styleLabelMap.get(item.stylePreset) : undefined
      const hay = [
        item.recipeSummary,
        item.profileName,
        styleLabel,
        item.snapshot?.sceneNote,
        item.snapshot?.userPrompt,
        ...(item.snapshot?.castRefs || []).map((c) => c.name),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [deferredSearchText, history, sourceFilter, statusFilter, styleLabelMap])

  const deletableFilteredIds = useMemo(
    () =>
      filteredItems
        .filter((i) => i.status !== 'processing' && i.status !== 'queued')
        .map((i) => i.id),
    [filteredItems]
  )

  const effectiveSelectedIds = useMemo(() => {
    if (!batchMode || selectedIds.size === 0) return new Set<string>()
    const visibleSet = new Set(deletableFilteredIds)
    const next = new Set<string>()
    for (const id of selectedIds) {
      if (visibleSet.has(id)) next.add(id)
    }
    return next
  }, [batchMode, deletableFilteredIds, selectedIds])

  const activeDetailItem = useMemo(
    () => (detailItemId ? history.find((i) => i.id === detailItemId) ?? null : null),
    [detailItemId, history]
  )
  const renderDetailItem = activeDetailItem ?? lastDetailItem

  const detailIndex = useMemo(
    () => (detailItemId ? filteredItems.findIndex((i) => i.id === detailItemId) : -1),
    [detailItemId, filteredItems]
  )

  const openDetail = (item: GenerationHistoryItem) => {
    setLastDetailItem(item)
    setDetailItemId(item.id)
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleRefresh = async () => {
    if (refreshing) return
    playBrassDialTick()
    setRefreshing(true)
    try {
      await refreshHistory()
    } finally {
      setRefreshing(false)
    }
  }

  const handleLoadMore = useCallback(async () => {
    if (loadingMoreRef.current) return
    loadingMoreRef.current = true
    setLoadingMore(true)
    try {
      await loadMoreHistory()
    } finally {
      loadingMoreRef.current = false
      setLoadingMore(false)
    }
  }, [loadMoreHistory])

  useEffect(() => {
    const onResize = () => {
      const next = computeGalleryCols(window.innerWidth, 5)
      setMasonryColCount((prev) => (prev === next ? prev : next))
    }
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const handleApplyRecipeToStudio = (item: GenerationHistoryItem) => {
    if (isWorkshopExclusiveJob(item)) {
      toast.info('该工坊专属作品暂不支持套用配置，可设为参考图带入创作台')
      return
    }
    if (item.snapshot?.localEdit) {
      toast.info('局部重绘作品未保存涂抹蒙版与图钉坐标，可设为参考图带入创作台')
      return
    }
    const snap = item.snapshot
    if (!snap?.recipe) {
      toast.info('该作品未保存配置快照')
      return
    }
    dismissPreview()
    setRemixGallerySource(null)
    const validStyleIds = new Set(styleCatalog.map((s) => s.id))
    const validRatioIds = new Set<StudioAspectRatio>(['3:4', '1:1', '4:3', '9:16', '16:9'])
    if (snap.generationMode === 'prompt') {
      setStudioMode('prompt')
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: snap.recipe.extraImages || [],
      })
      setUserPrompt(snap.userPrompt ?? '')
      setSceneNote('')
    } else {
      setStudioMode('recipe')
      applyRecipe(snap.recipe)
      const note = snap.sceneNote ?? ''
      setSceneNote(note)
      setUserPrompt(note)
      setAllowFaceStyleShift(Boolean(snap.allowFaceStyleShift))
      setAllowPoseStyleShift(Boolean(snap.allowPoseStyleShift))
    }
    if (snap.aspectRatio && snap.aspectRatio !== 'auto' && validRatioIds.has(snap.aspectRatio)) {
      setAspectRatio(snap.aspectRatio)
    }
    const nextStyle =
      snap.stylePreset && (snap.stylePreset === 'none' || validStyleIds.has(snap.stylePreset))
        ? snap.stylePreset
        : 'none'
    setStylePreset(nextStyle)
    setActiveCustomStyleCard(
      snap.customStyleDirective
        ? {
            id: 'restored-custom-style',
            title: '作品自定义画风',
            tags: [],
            palette: [],
            previewUrl: null,
            promptPayload: snap.customStyleDirective,
          }
        : null
    )
    if (snap.cameraDirective) {
      const matchedCam = PUBLIC_CAMERA_PRESETS.find((c) => c.promptPayload === snap.cameraDirective)
      setActiveCameraCard(
        matchedCam
          ? {
              id: matchedCam.id,
              title: matchedCam.title,
              tags: [matchedCam.shotLabel, matchedCam.angleLabel, matchedCam.lensLabel],
              focalBadge: matchedCam.focalBadge,
              promptPayload: matchedCam.promptPayload,
              source: 'public',
            }
          : {
              id: 'restored-camera',
              title: '作品原镜头',
              tags: [],
              promptPayload: snap.cameraDirective,
              source: 'public',
            }
      )
    } else {
      setActiveCameraCard(null)
    }
    setTextToImageMode(Boolean(snap.textFallbackOnly))
    if (snap.provider) {
      const matchedProv = providers.find(
        (p) => p.providerId === snap.provider && p.enabled && p.configured
      )
      if (matchedProv) {
        setSelectedProvider(matchedProv.providerId)
        const matchedProfile = snap.profileId
          ? matchedProv.models.find(
              (m) => m.profileId === snap.profileId && m.enabled && m.configured
            )
          : undefined
        if (matchedProfile) {
          setSelectedProfileForProvider(matchedProv.providerId, matchedProfile.profileId)
          if (
            snap.resolution &&
            matchedProfile.resolutions?.some((r) => r.resolution === snap.resolution)
          ) {
            setSelectedResolutionForProfile(matchedProfile.profileId, snap.resolution)
          }
        }
      }
    }
    setDetailItemId(null)
    toast.success('已载入配置到创作台')
    void navigate({
      to: '/studio',
      search: { mode: snap.generationMode === 'prompt' ? 'prompt' : 'recipe' },
    })
  }

  const handleUseAsExtraRef = (item: GenerationHistoryItem) => {
    if (!item.imageUrl) return
    const r2Key = item.imageUrl.startsWith('/api/files/')
      ? item.imageUrl.slice('/api/files/'.length)
      : undefined
    dismissPreview()
    if (recipe.portrait || recipe.costume || recipe.pose) {
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: recipe.extraImages || [],
      })
    }
    setStudioMode('prompt')
    addExtraImage({
      name: '我的作品',
      url: item.imageUrl,
      r2Key,
      silent: true,
    })
    setDetailItemId(null)
    toast.success('已设为参考图并带入创作台')
    void navigate({ to: '/studio', search: { mode: 'edit' } })
  }

  const handleConfirmSingleDelete = async () => {
    if (!pendingDelete || deletingSingle) return
    setDeletingSingle(true)
    try {
      await removeHistoryItem(pendingDelete.id)
      if (detailItemId === pendingDelete.id) setDetailItemId(null)
      setPendingDelete(null)
    } finally {
      setDeletingSingle(false)
    }
  }

  const handleConfirmBatchDelete = async () => {
    if (effectiveSelectedIds.size === 0 || batchDeleting) return
    setBatchDeleting(true)
    try {
      const ids = Array.from(effectiveSelectedIds)
      await removeHistoryItems(ids)
      setSelectedIds(new Set())
      setBatchDeleteOpen(false)
      setBatchMode(false)
    } finally {
      setBatchDeleting(false)
    }
  }

  const totalCount = Math.max(historyTotal, history.length)
  const hasMore = history.length < historyTotal

  const distributedCols = useMemo(
    () => distributeMasonryCols(filteredItems, masonryColCount),
    [filteredItems, masonryColCount]
  )

  useEffect(() => {
    // 筛选后空态由页面内「加载更多作品」手动触发，避免哨兵始终在视口内引发无限循环加载
    if (!userId || !hasMore || filteredItems.length === 0) return
    const el = loadMoreRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void handleLoadMore()
        }
      },
      { rootMargin: '640px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [userId, hasMore, history.length, filteredItems.length, handleLoadMore])

  useEffect(() => {
    if (
      userId &&
      hasMore &&
      detailIndex >= 0 &&
      detailIndex >= filteredItems.length - 3
    ) {
      void handleLoadMore()
    }
  }, [userId, hasMore, detailIndex, filteredItems.length, handleLoadMore])

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            <EditorialTextEffect text="我的作品" stagger={0.04} />
          </h1>
          {user && history.length > 0 && (
            <span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-semibold text-muted-foreground tabular-nums">
              {totalCount} 件
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {user && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
                className="h-9 rounded-full px-3 text-xs font-medium"
              >
                <RefreshCwIcon className={cn('size-3.5 text-muted-foreground', refreshing && 'animate-spin')} />
                <span>刷新</span>
              </Button>
              {history.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant={batchMode ? 'default' : 'outline'}
                  onClick={() => {
                    playBrassDialTick()
                    setBatchMode((v) => !v)
                    setSelectedIds(new Set())
                  }}
                  className="h-9 rounded-full px-3 text-xs font-medium"
                >
                  <CheckSquareIcon className="size-3.5" />
                  <span>{batchMode ? '退出批量' : '批量管理'}</span>
                </Button>
              )}
            </>
          )}
          {(!user || history.length > 0) && (
            <Link
              to="/studio"
              className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border/85 bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
            >
              <SparklesIcon className="size-3.5 text-muted-foreground" />
              <span>去创作台</span>
            </Link>
          )}
        </div>
      </header>

      {!user ? (
        <section className="atelier-glass flex flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-16 text-center">
          <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary/60 text-[#D9381E]">
            <ImageIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">登录查看你的作品</h2>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              登录后集中查看和管理你在创作台、工坊与无限画布生成的全部作品。
            </p>
          </div>
          <Button
            type="button"
            onClick={() => openAuthModal('login')}
            className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold"
          >
            <LogInIcon className="size-4" />
            <span>立即登录</span>
          </Button>
        </section>
      ) : (
        <>
          {/* 筛选与搜索条：左凹槽状态切换，右来源筛选 + 搜索 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="no-scrollbar max-w-full overflow-x-auto">
              <SegmentedTabs
                items={STATUS_TABS}
                value={statusFilter}
                onChange={setStatusFilter}
                layoutId="works-status-tabs"
                ariaLabel="按状态筛选"
              />
            </div>

            <div className="flex w-full items-center gap-2 sm:w-auto">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="按来源筛选"
                    className={cn(
                      'inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors',
                      sourceFilter !== 'all'
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'border-border/85 bg-card/85 text-foreground hover:border-foreground/30 hover:bg-secondary/60'
                    )}
                  >
                    <span>
                      {SOURCE_TABS.find((t) => t.id === sourceFilter)?.label ?? '全部来源'}
                    </span>
                    <ChevronDownIcon className="size-3.5 opacity-70" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-36 rounded-xl p-1">
                  {SOURCE_TABS.map((tab) => {
                    const active = sourceFilter === tab.id
                    return (
                      <DropdownMenuItem
                        key={tab.id}
                        onClick={() => {
                          if (!active) {
                            playBrassDialTick()
                            setSourceFilter(tab.id)
                          }
                        }}
                        className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                      >
                        <span>{tab.label}</span>
                        {active && <CheckIcon className="size-3.5 text-[#D9381E] dark:text-[#F5C443]" />}
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>

              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  aria-label="搜索作品"
                  enterKeyHint="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="搜索作品描述、画笔或画风…"
                  className="h-9 w-full rounded-full border border-border/85 bg-card/85 pr-8 pl-8.5 text-base text-foreground placeholder:text-muted-foreground transition-colors focus:border-[#E5A918]/70 focus:outline-none sm:text-xs"
                />
                {searchText && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchText('')}
                    className="absolute top-1/2 right-2.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:bg-secondary hover:text-foreground"
                  >
                    <XIcon className="size-3" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 批量操作条 */}
          {batchMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/85 bg-card/90 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2.5">
                <span className="font-medium text-foreground">
                  已选 <span className="font-mono tabular-nums">{effectiveSelectedIds.size}</span> 项
                </span>
                <button
                  type="button"
                  disabled={deletableFilteredIds.length === 0}
                  onClick={() => {
                    const allSelected =
                      deletableFilteredIds.length > 0 &&
                      deletableFilteredIds.every((id) => effectiveSelectedIds.has(id))
                    if (allSelected) {
                      setSelectedIds(new Set())
                    } else {
                      setSelectedIds(new Set(deletableFilteredIds))
                    }
                  }}
                  className="cursor-pointer font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {deletableFilteredIds.length > 0 &&
                  deletableFilteredIds.every((id) => effectiveSelectedIds.has(id))
                    ? '取消全选'
                    : '全选可删项'}
                </button>
              </div>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={effectiveSelectedIds.size === 0 || batchDeleting}
                onClick={() => setBatchDeleteOpen(true)}
                className="h-8 rounded-full px-3.5 text-xs font-semibold"
              >
                <Trash2Icon className="size-3.5" />
                <span>删除所选 ({effectiveSelectedIds.size})</span>
              </Button>
            </div>
          )}

          {/* 作品瀑布流 */}
          {filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/55 py-16 text-center">
              <p className="text-sm font-medium text-muted-foreground">
                {history.length === 0
                  ? '还没有作品，去创作台或工坊画第一张吧'
                  : loadingMore
                    ? '正在从更多作品中查找匹配项…'
                    : hasMore
                      ? '已加载的作品中暂无匹配项，可继续加载更多历史'
                      : '当前筛选条件下没有匹配的作品'}
              </p>
              {history.length === 0 ? (
                <Link
                  to="/studio"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
                >
                  <SparklesIcon className="size-3.5" />
                  <span>去创作台</span>
                </Link>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {hasMore && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={loadingMore}
                      onClick={() => void handleLoadMore()}
                      className="h-9 rounded-full px-4 text-xs"
                    >
                      {loadingMore ? '加载中…' : '加载更多作品'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setStatusFilter('all')
                      setSourceFilter('all')
                      setSearchText('')
                    }}
                    className="h-9 rounded-full px-4 text-xs"
                  >
                    重置筛选
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div
              className="grid items-start gap-4"
              style={{ gridTemplateColumns: `repeat(${masonryColCount}, minmax(0, 1fr))` }}
            >
              {distributedCols.map((col, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-col gap-4">
                  {col.map(({ item, idx }) => {
                    const selected = effectiveSelectedIds.has(item.id)
                    const isBusy = item.status === 'processing' || item.status === 'queued'
                    const isFailed = item.status === 'failed' || item.status === 'cancelled'
                    const title = item.recipeSummary || '未命名作品'
                    const aspectStyle = item.imageUrl ? getWorkAspectStyle(item.aspectRatio) : undefined
                    return (
                      <article
                        key={item.id}
                        className={cn(
                          'cv-card group relative flex flex-col overflow-hidden rounded-[20px] border bg-card transition-[border-color,box-shadow]',
                          selected
                            ? 'border-[#E5A918] ring-2 ring-[#E5A918]/30'
                            : 'border-border/85 hover:border-foreground/25'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (batchMode && !isBusy) {
                              toggleSelect(item.id)
                            } else {
                              openDetail(item)
                            }
                          }}
                          style={aspectStyle}
                          className={cn(
                            'relative flex w-full cursor-pointer items-center justify-center overflow-hidden bg-secondary/55 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            !item.imageUrl && 'aspect-[3/4]'
                          )}
                        >
                          {item.imageUrl ? (
                            <img
                              src={toPrivateThumbUrl(item.imageUrl)}
                              alt={title}
                              loading={idx < masonryColCount * 2 ? 'eager' : 'lazy'}
                              fetchPriority={idx < 4 ? 'high' : undefined}
                              decoding="async"
                              className={cn(
                                'block w-full transition-transform duration-200 group-hover:scale-[1.03]',
                                aspectStyle ? 'h-full object-cover object-top' : 'h-auto'
                              )}
                            />
                          ) : isBusy ? (
                            <div className="flex flex-col items-center gap-2 px-3 text-center text-xs text-muted-foreground">
                              {item.status === 'queued' ? (
                                <ClockIcon className="size-5 text-[#855B00] dark:text-[#F5C443]" />
                              ) : (
                                <LoaderCircleIcon className="size-5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                              )}
                              <span>{item.status === 'queued' ? '云端排队中…' : '正在生成…'}</span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1.5 px-3 text-center text-xs text-destructive">
                              {item.status === 'cancelled' ? (
                                <BanIcon className="size-5 text-muted-foreground" />
                              ) : (
                                <CircleAlertIcon className="size-5" />
                              )}
                              <span className="text-muted-foreground">
                                {item.status === 'cancelled' ? '已取消' : '生成失败'}
                              </span>
                            </div>
                          )}

                          {batchMode && !isBusy && (
                            <span
                              aria-hidden="true"
                              className={cn(
                                'absolute top-2.5 left-2.5 flex size-5.5 items-center justify-center rounded-full border shadow-xs transition-colors',
                                selected
                                  ? 'border-[#E5A918] bg-[#E5A918] text-[#151412]'
                                  : 'border-white/75 bg-black/45 text-transparent'
                              )}
                            >
                              <CheckIcon className="size-3.5" />
                            </span>
                          )}

                          {!batchMode && (isBusy || isFailed) && (
                            <span
                              className={cn(
                                'absolute top-2 left-2 rounded-full px-2 py-0.5 text-xs font-medium backdrop-blur-xs',
                                isBusy
                                  ? 'bg-[#E5A918]/90 text-[#151412]'
                                  : 'bg-black/70 text-white'
                              )}
                            >
                              {item.status === 'queued'
                                ? '排队中'
                                : item.status === 'processing'
                                  ? '生成中'
                                  : item.status === 'cancelled'
                                    ? '已取消'
                                    : '失败'}
                            </span>
                          )}
                        </button>

                        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold text-foreground" title={title}>
                              {title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                              {item.profileName && <span className="truncate">{item.profileName}</span>}
                              {item.profileName && <span aria-hidden="true">·</span>}
                              <span className="shrink-0 font-mono tabular-nums">
                                {formatShortTime(item.createdAt)}
                              </span>
                            </div>
                          </div>

                          {!batchMode && (
                            <div className="flex shrink-0 items-center gap-1">
                              {item.imageUrl && (
                                <a
                                  href={item.imageUrl}
                                  download={downloadFileName(title, item.imageUrl)}
                                  aria-label="下载原图"
                                  title="下载原图"
                                  className="relative inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:bg-secondary hover:text-foreground"
                                >
                                  <DownloadIcon className="size-3.5" />
                                </a>
                              )}
                              {!isBusy && (
                                <button
                                  type="button"
                                  aria-label="删除作品"
                                  title="删除"
                                  onClick={() => setPendingDelete(item)}
                                  className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:bg-destructive/12 hover:text-destructive"
                                >
                                  <Trash2Icon className="size-3.5" />
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
              ))}
            </div>
          )}

          {/* 滚动触底自动加载哨兵 */}
          <div ref={loadMoreRef} className="flex min-h-10 items-center justify-center pt-1">
            {loadingMore ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-3.5 animate-spin" />
                <span>正在加载更多作品…</span>
              </div>
            ) : !hasMore && filteredItems.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                已浏览全部{' '}
                <span className="font-mono tabular-nums">{filteredItems.length}</span> 件作品
              </span>
            ) : null}
          </div>
        </>
      )}

      {/* 作品详情、放大、对比与投稿弹窗 */}
      <Suspense fallback={null}>
        {renderDetailItem && (
          <WorkDetailDialog
            item={renderDetailItem}
            open={Boolean(user && activeDetailItem)}
            onOpenChange={(open) => {
              if (!open) setDetailItemId(null)
            }}
            styleCatalog={styleCatalog}
            canPrev={detailIndex > 0}
            canNext={detailIndex >= 0 && detailIndex < filteredItems.length - 1}
            onPrev={() => {
              if (detailIndex > 0) openDetail(filteredItems[detailIndex - 1]!)
            }}
            onNext={() => {
              if (detailIndex >= 0 && detailIndex < filteredItems.length - 1) {
                openDetail(filteredItems[detailIndex + 1]!)
              }
            }}
            onZoom={(url) => setZoomUrl(url)}
            onCompare={(item) => setCompareItem(item)}
            onApplyRecipe={handleApplyRecipeToStudio}
            onUseAsExtraRef={handleUseAsExtraRef}
            onInpaint={(item) => {
              if (!item.imageUrl) return
              setDetailItemId(null)
              void navigate({ to: '/inpaint', search: { source: item.imageUrl } })
            }}
            onShareToGallery={(item) => setPublishItem(item)}
            onCancelQueued={(jobId) => void cancelQueuedJob(jobId)}
            onDelete={(item) => setPendingDelete(item)}
          />
        )}

        {zoomUrl && (
          <ImageViewer
            open={Boolean(zoomUrl)}
            onOpenChange={(open) => {
              if (!open) setZoomUrl(null)
            }}
            imageUrl={zoomUrl}
            title={renderDetailItem?.recipeSummary || '作品预览'}
          />
        )}

        {compareItem && (
          <ReferenceComparisonDialog
            result={compareItem}
            open={Boolean(compareItem)}
            onOpenChange={(open) => {
              if (!open) setCompareItem(null)
            }}
          />
        )}

        {publishItem && (
          <PublishToGalleryDialog
            job={publishItem}
            open={Boolean(publishItem)}
            onOpenChange={(open) => {
              if (!open) setPublishItem(null)
            }}
          />
        )}
      </Suspense>

      <AlertDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(o) => {
          if (!o && !deletingSingle) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这条作品？</AlertDialogTitle>
            <AlertDialogDescription>
              将从我的作品中永久移除「{pendingDelete?.recipeSummary || '未命名作品'}」及对应成图，删除后不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingSingle}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingSingle}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmSingleDelete()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deletingSingle ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={batchDeleteOpen}
        onOpenChange={(o) => {
          if (!batchDeleting) setBatchDeleteOpen(o)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>批量删除 {effectiveSelectedIds.size} 条作品？</AlertDialogTitle>
            <AlertDialogDescription>
              将从我的作品中永久移除这 {effectiveSelectedIds.size} 条记录及对应成图，删除后不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={batchDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={batchDeleting}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmBatchDelete()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {batchDeleting ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ScrollToTopButton />
    </div>
  )
}
