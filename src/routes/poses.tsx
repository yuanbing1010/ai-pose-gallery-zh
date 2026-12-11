import { ZoomViewport } from '@/components/common/ZoomViewport'
import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  ImageIcon,
  ImageOffIcon,
  RotateCwIcon,
  SparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ANGLES, posesQuery } from '@/api/gallery'
import { EmptyState } from '@/components/common/EmptyState'
import { GalleryDensityControl } from '@/components/common/GalleryDensityControl'
import { HorizontalFilterStrip } from '@/components/common/HorizontalFilterStrip'
import { InfiniteScrollSentinel } from '@/components/common/InfiniteScrollSentinel'
import { LibraryPageHeader } from '@/components/common/LibraryPageHeader'
import {
  LibraryScopeToggle,
  PrivateAssetLibraryPanel,
  type LibraryScope,
} from '@/components/common/PrivateAssetLibraryPanel'
import { RedrawPickBanner } from '@/components/common/RedrawPickBanner'
import { ScrollToTopButton } from '@/components/common/ScrollToTopButton'
import {
  ShowcaseArtworkFrame,
  ShowcaseDialog,
  ShowcaseStageTabs,
  type ShowcaseStageTabItem,
} from '@/components/common/ShowcaseDialog'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { GalleryHoloCard } from '@/components/cards/GalleryHoloCard'
import { PoseFilterModal, type PoseSourceFilter } from '@/components/poses/PoseFilterModal'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { getPoseAccent } from '@/lib/cardAccents'
import { type GalleryDesktopCols, galleryGridClassName, useGalleryDesktopCols } from '@/lib/galleryDensity'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { getPoseFrameBounds, POSE_THUMB_HEIGHT, POSE_THUMB_WIDTH } from '@/lib/poseBounds'
import {
  aggregateMaterialSources,
  normalizeMaterialSourceParam,
  resolvePoseGroupSource,
  resolvePoseSource,
} from '@/lib/costumeSources'
import { hasPoseDepthMap, poseImagePath, poseThumbPath, referenceImageUrl, downloadFileName } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { PoseGroup, PoseItem } from '@/types/gallery'

const POSE_CRIMSON_MUTED_ACCENT = {
  ...getPoseAccent('双人缠绵', '双人缠绵'),
  dot: 'bg-[#9B4D5B]',
}

const PoseGridCard = memo(function PoseGridCard({
  group,
  item,
  gIdx,
  activeLayerIsDepth,
  picked,
  secondaryPickedLabel,
  isRedrawPick,
  angle,
  onPick,
  onOpenViewer,
}: {
  group: PoseGroup
  item: PoseItem
  gIdx: number
  activeLayerIsDepth: boolean
  picked: boolean
  secondaryPickedLabel?: string
  isRedrawPick: boolean
  angle: string
  onPick: (item: PoseItem, isDepth: boolean) => void
  onOpenViewer: (groupIndex: number, item: PoseItem) => void
}) {
  const isCardPose = item.source === 'x-community'
  const rawAccent = getPoseAccent(group.category, group.system, gIdx)
  const accent = rawAccent.dot === 'bg-[#D9381E]' ? POSE_CRIMSON_MUTED_ACCENT : rawAccent
  const bounds = getPoseFrameBounds(item.id)
  const frontSrc = referenceImageUrl(poseThumbPath(item, activeLayerIsDepth))
  const showExplicitAngle = Boolean(angle || (item.id !== group.order[0]?.id && item.角度))

  const handlePickToggle = useCallback(() => {
    onPick(item, activeLayerIsDepth)
  }, [onPick, item, activeLayerIsDepth])

  const handleOpen = useCallback(() => {
    onOpenViewer(gIdx, item)
  }, [onOpenViewer, gIdx, item])

  return (
    <GalleryHoloCard
      title={group.name}
      index={gIdx % 60}
      picked={picked}
      accent={accent}
      footerMeta={
        showExplicitAngle
          ? item.角度 || angle
          : group.order.length > 1
            ? `${group.order.length}视角`
            : undefined
      }
      secondaryPickedLabel={secondaryPickedLabel}
      pickLabel={isRedrawPick ? '选为参考' : '加入参考组合'}
      pickedLabel={isRedrawPick ? '已选为参考' : '移除已选'}
      onPickToggle={handlePickToggle}
      onOpenViewer={handleOpen}
      media={
        isCardPose ? (
          <div className="relative aspect-square w-full overflow-hidden bg-[#F4F1EA] dark:bg-[#1E1D1A]">
            <PoseCardImage
              key={frontSrc}
              src={frontSrc}
              alt={group.name}
              loading={gIdx < 6 ? 'eager' : 'lazy'}
              fetchPriority={gIdx < 4 ? 'high' : undefined}
              className="pointer-events-none block size-full select-none object-contain"
            />
          </div>
        ) : (
          <div
            style={{ aspectRatio: `${POSE_THUMB_WIDTH} / ${bounds.cropH}` }}
            className={cn(
              'relative w-full overflow-hidden',
              activeLayerIsDepth ? 'bg-[#22211E]' : 'bg-[#FAF9F5] dark:bg-[#E7E4DC]'
            )}
          >
            <PoseCardImage
              key={frontSrc}
              src={frontSrc}
              alt={group.name}
              loading={gIdx < 6 ? 'eager' : 'lazy'}
              fetchPriority={gIdx < 4 ? 'high' : undefined}
              style={{
                position: 'absolute',
                left: 0,
                top: `${-(bounds.y1 / bounds.cropH) * 100}%`,
                width: '100%',
                height: `${(POSE_THUMB_HEIGHT / bounds.cropH) * 100}%`,
                maxWidth: 'none',
              }}
              className={cn(
                'pointer-events-none block select-none object-cover',
                !activeLayerIsDepth && 'dark:brightness-[0.88] dark:contrast-[1.04] dark:sepia-[0.06]'
              )}
            />
          </div>
        )
      }
    />
  )
})

export interface PosesSearchParams {
  line?: string
  source?: PoseSourceFilter
  category?: string
  angle?: string
  q?: string
  pickFor?: 'redraw'
}

export const Route = createFileRoute('/poses')({
  staticData: { title: '姿势库' },
  validateSearch: (raw: Record<string, unknown>): PosesSearchParams => {
    const out: PosesSearchParams = {}
    if (typeof raw.line === 'string' && raw.line.trim()) out.line = raw.line.trim()
    if (typeof raw.source === 'string') {
      const normalized = normalizeMaterialSourceParam(raw.source)
      if (normalized) out.source = normalized
    }
    if (typeof raw.category === 'string' && raw.category.trim() && raw.category !== 'all') {
      out.category = raw.category.trim()
    }
    if (typeof raw.angle === 'string' && raw.angle.trim()) out.angle = raw.angle.trim()
    if (typeof raw.q === 'string' && raw.q) out.q = raw.q
    if (raw.pickFor === 'redraw') out.pickFor = 'redraw'
    return out
  },
  loader: ({ context, preload }) =>
    preload ? undefined : context.queryClient.ensureQueryData(posesQuery),
  pendingComponent: () => (
    <div className="space-y-4">
      <div className="flex flex-col justify-between gap-3 border-b border-border/80 pb-4 lg:flex-row lg:items-center">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-28 rounded-xl" />
          <Skeleton className="h-6 w-16 rounded-full" />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Skeleton className="h-9 w-40 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
          <Skeleton className="h-9 w-64 rounded-full" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-9 w-80 rounded-full" />
        <Skeleton className="hidden h-9 w-48 rounded-full lg:block" />
      </div>
      <Skeleton className="h-9 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-5 md:grid-cols-4 lg:grid-cols-5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <Skeleton key={idx} className="aspect-[3/4] rounded-[14px]" />
        ))}
      </div>
    </div>
  ),
  component: PosesPage,
})

function computeMasonryColumns(w: number, desktopCols: GalleryDesktopCols) {
  if (w >= 1024) return desktopCols
  if (w >= 768) return 4
  if (w >= 640) return 3
  return 2
}

function PoseCardImage({
  src,
  alt,
  loading,
  fetchPriority,
  style,
  className,
}: {
  src: string
  alt: string
  loading?: 'eager' | 'lazy'
  fetchPriority?: 'high' | 'low' | 'auto'
  style?: CSSProperties
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const [prevSrc, setPrevSrc] = useState(src)
  if (src !== prevSrc) {
    setPrevSrc(src)
    setFailed(false)
  }
  if (failed) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted/60 px-3 text-center text-muted-foreground">
        <ImageOffIcon className="size-5 opacity-60" />
        <span className="text-xs">姿势图暂不可用</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setFailed(false)
            setRetryTick((t) => t + 1)
          }}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <RotateCwIcon className="size-3" />
          <span>重试</span>
        </button>
      </div>
    )
  }
  return (
    <img
      key={`${src}-${retryTick}`}
      src={src}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      decoding="async"
      onError={() => setFailed(true)}
      style={style}
      className={className}
    />
  )
}

function useMasonryColumns(desktopCols: GalleryDesktopCols) {
  const [cols, setCols] = useState(() =>
    typeof window === 'undefined' ? 2 : computeMasonryColumns(window.innerWidth, desktopCols)
  )
  useEffect(() => {
    const update = () => setCols(computeMasonryColumns(window.innerWidth, desktopCols))
    update()
    window.addEventListener('resize', update, { passive: true })
    return () => window.removeEventListener('resize', update)
  }, [desktopCols])
  return cols
}

function PosesPage() {
  const prefersReduced = useReducedMotion()
  const { data } = useSuspenseQuery(posesQuery)
  const { user, recipePose, poseDepthMode, extraImages } = useStudioShallow((s) => ({
    user: s.user,
    recipePose: s.recipe.pose,
    poseDepthMode: s.poseDepthMode,
    extraImages: s.recipe.extraImages,
  }))
  const { togglePose, setPoseDepthMode, applyLibraryRedrawSwap } = useStudioActions()
  const recipe = { pose: recipePose }
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const isRedrawPick = search.pickFor === 'redraw'
  const activeRedrawPoseId = extraImages?.find((img) => img.id.startsWith('lib_swap_pose_'))?.id

  const line = search.line ?? ''
  const sourceFilter: PoseSourceFilter = search.source ?? 'all'
  const category = search.category ?? 'all'
  const angle = search.angle ?? ''
  const query = search.q ?? ''

  const updateSearch = (patch: Partial<PosesSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: PosesSearchParams = { ...prev, ...patch }
        if (!next.line) delete next.line
        if (!next.source || next.source === 'all') delete next.source
        if (!next.category || next.category === 'all') delete next.category
        if (!next.angle) delete next.angle
        if (!next.q) delete next.q
        if (!next.pickFor) delete next.pickFor
        return next
      },
      replace: true,
    })
  }

  const setSourceFilter = (next: PoseSourceFilter) =>
    updateSearch({ source: next === 'all' ? undefined : next })
  const setCategory = (next: string) =>
    updateSearch({ category: next === 'all' ? undefined : next })
  const setAngle = (next: string) => updateSearch({ angle: next || undefined })
  const setQuery = (next: string) => updateSearch({ q: next || undefined })

  const [desktopCols, setDesktopCols] = useGalleryDesktopCols()
  const [libraryScope, setLibraryScope] = useState<LibraryScope>('public')
  const [privateQuery, setPrivateQuery] = useState('')
  const [searchInput, setSearchInput] = useState(query)
  const [prevUrlQuery, setPrevUrlQuery] = useState(query)
  const pendingQueryRef = useRef<string | null>(null)
  if (query !== prevUrlQuery) {
    setPrevUrlQuery(query)
    setSearchInput(query)
  }
  useEffect(() => {
    pendingQueryRef.current = null
  }, [query])
  const [shown, setShown] = useState(60)
  const [filterOpen, setFilterOpen] = useState(false)
  const [viewer, setViewer] = useState<{ groupIndex: number; item: PoseItem; dir?: 1 | -1 } | null>(null)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerStageMode, setViewerStageMode] = useState<'frame' | 'compare' | 'zoom'>('frame')
  const searchInputRef = useRef<HTMLInputElement>(null)

  const syncDebouncedSearch = useEffectEvent((trimmed: string) => {
    setQuery(trimmed)
    setShown(60)
    setViewerOpen(false)
  })

  useEffect(() => {
    if (libraryScope !== 'public') return
    const trimmed = searchInput.trim()
    if (pendingQueryRef.current !== null && trimmed === pendingQueryRef.current) {
      if (trimmed === query) pendingQueryRef.current = null
      return
    }
    if (trimmed === query) return
    const timer = window.setTimeout(() => syncDebouncedSearch(trimmed), trimmed ? 200 : 0)
    return () => window.clearTimeout(timer)
  }, [libraryScope, searchInput, query])

  const poseSupportsDepth = (it: PoseItem) => it.source !== 'x-community' && hasPoseDepthMap(it)

  const openViewer = (next: { groupIndex: number; item: PoseItem }) => {
    setViewer({ ...next, dir: 1 })
    setViewerOpen(true)
    if (!poseSupportsDepth(next.item)) {
      setViewerStageMode((m) => (m === 'compare' ? 'frame' : m))
    }
  }

  const activeLine = line
  const baseGroups = data.groups
  const visibleLines = data.lines

  const lineOptions = useMemo(
    () =>
      visibleLines.map((l) => ({
        label: l,
        count: baseGroups.filter((g) => g.system === l).length,
      })),
    [visibleLines, baseGroups]
  )

  const sourceOptions = useMemo(() => {
    const scoped = activeLine ? baseGroups.filter((g) => g.system === activeLine) : baseGroups
    return aggregateMaterialSources(
      scoped.map((g) => resolvePoseGroupSource(g)),
      scoped.length
    )
  }, [baseGroups, activeLine])

  const allPoseSources = useMemo(
    () =>
      aggregateMaterialSources(
        baseGroups.map((g) => resolvePoseGroupSource(g)),
        baseGroups.length
      ).filter((s) => s.id !== 'all'),
    [baseGroups]
  )

  const categoryOptions = useMemo(() => {
    const map = new Map<string, number>()
    for (const g of baseGroups) {
      if (activeLine && g.system !== activeLine) continue
      if (sourceFilter !== 'all' && resolvePoseGroupSource(g).id !== sourceFilter) continue
      if (g.category) map.set(g.category, (map.get(g.category) || 0) + 1)
    }
    const foundationPriority = [
      '站姿',
      '坐姿',
      '趴卧',
      '可爱系',
      '跪立',
      '侧坐',
      '蹲姿',
      '前倾',
      '后仰',
      '扭身',
      '芭蕾',
      '步行',
      '奔跑',
      '立位',
      '坐位',
    ]
    const rankOf = (label: string) => {
      if (/后入|挤胸|性感|诱惑|色气|开腿|骑乘/.test(label)) return 900
      const idx = foundationPriority.findIndex((kw) => label.includes(kw))
      return idx >= 0 ? idx : 100
    }
    return [...map.entries()]
      .sort((a, b) => rankOf(a[0]) - rankOf(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([label, count]) => ({ label, count }))
  }, [baseGroups, activeLine, sourceFilter])

  const activeCategory =
    category === 'all' || categoryOptions.some((c) => c.label === category) ? category : 'all'

  const angleCounts = useMemo(() => {
    const map: Record<string, number> = {}
    for (const a of ANGLES) map[a] = 0
    for (const g of baseGroups) {
      if (activeLine && g.system !== activeLine) continue
      if (sourceFilter !== 'all' && resolvePoseGroupSource(g).id !== sourceFilter) continue
      if (activeCategory !== 'all' && g.category !== activeCategory) continue
      for (const a of ANGLES) {
        if (g.angles[a]) map[a] = (map[a] || 0) + 1
      }
    }
    return map
  }, [baseGroups, activeLine, sourceFilter, activeCategory])

  const q = query.trim().toLowerCase()

  const filteredGroups = useMemo(() => {
    return baseGroups.filter((g) => {
      if (activeLine && g.system !== activeLine) return false
      if (sourceFilter !== 'all' && resolvePoseGroupSource(g).id !== sourceFilter) return false
      if (activeCategory !== 'all' && g.category !== activeCategory) return false
      return g.items.some((it) => {
        if (angle && it.角度 !== angle) return false
        if (q && !(it.检索 || `${it.姿势名称} ${it.id} ${it.分类} ${it.姿势编号} ${it.体系}`).toLowerCase().includes(q)) return false
        return true
      })
    })
  }, [baseGroups, activeLine, sourceFilter, activeCategory, angle, q])

  const activeFilterCount =
    (activeLine ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0) +
    (activeCategory !== 'all' ? 1 : 0) +
    (angle ? 1 : 0)

  const hasActiveFilters = Boolean(activeFilterCount > 0 || query.trim())

  const isItemPicked = (item: PoseItem, useDepth: boolean) =>
    isRedrawPick
      ? activeRedrawPoseId === `lib_swap_pose_${item.id}${useDepth ? '_depth' : ''}`
      : recipe.pose?.id === item.id && Boolean(recipe.pose?.useDepth) === useDepth

  const getSecondaryPickedLabel = (
    group: PoseGroup,
    currentItem: PoseItem,
    activeLayerIsDepth: boolean
  ): string | undefined => {
    if (isRedrawPick) {
      if (!activeRedrawPoseId) return undefined
      for (const other of group.items) {
        const isNormal = activeRedrawPoseId === `lib_swap_pose_${other.id}`
        const isDepth = activeRedrawPoseId === `lib_swap_pose_${other.id}_depth`
        if (!isNormal && !isDepth) continue
        if (other.id !== currentItem.id) return `已选·${other.角度 || '他视角'}`
        if (isDepth !== activeLayerIsDepth) return `已选·${isDepth ? '深度图' : '原图'}`
      }
      return undefined
    }
    const pickedPose = recipe.pose
    if (!pickedPose) return undefined
    const matched = group.items.find((x) => x.id === pickedPose.id)
    if (!matched) return undefined
    if (matched.id !== currentItem.id) return `已选·${matched.角度 || '他视角'}`
    if (Boolean(pickedPose.useDepth) !== activeLayerIsDepth) {
      return `已选·${pickedPose.useDepth ? '深度图' : '原图'}`
    }
    return undefined
  }

  const resetFilters = () => {
    pendingQueryRef.current = ''
    setSearchInput('')
    void navigate({ search: isRedrawPick ? { pickFor: 'redraw' } : {}, replace: true })
    setShown(60)
    setViewerOpen(false)
  }

  const handlePickPose = (item: PoseItem, useDepth: boolean) => {
    if (isRedrawPick) {
      applyLibraryRedrawSwap({
        kind: 'pose',
        itemId: `${item.id}${useDepth ? '_depth' : ''}`,
        label: item.姿势名称 || item.分类 || '姿势参考',
        url: referenceImageUrl(poseImagePath(item, useDepth)),
      })
      setViewerOpen(false)
      void navigate({ to: '/studio' })
      return
    }
    togglePose({ ...item, useDepth })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (!typing && viewer && viewerOpen) {
        const viewerHasDepth = viewer.item.source !== 'x-community' && hasPoseDepthMap(viewer.item)
        const activeStageMode = viewerStageMode === 'compare' && !viewerHasDepth ? 'frame' : viewerStageMode
        if (activeStageMode === 'zoom' || activeStageMode === 'compare') return
        const resolvedIdx =
          filteredGroups[viewer.groupIndex]?.items.some((x) => x.id === viewer.item.id)
            ? viewer.groupIndex
            : filteredGroups.findIndex((g) => g.items.some((x) => x.id === viewer.item.id))
        const grp = resolvedIdx >= 0 ? filteredGroups[resolvedIdx] : undefined
        if (grp) {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            if (filteredGroups.length <= 1) return
            e.preventDefault()
            const dir: 1 | -1 = e.key === 'ArrowRight' ? 1 : -1
            const nextIdx = (resolvedIdx + dir + filteredGroups.length) % filteredGroups.length
            const nextGrp = filteredGroups[nextIdx]
            const nextItem = nextGrp.angles[viewer.item.角度] || nextGrp.order[0]
            if (nextItem.source === 'x-community' || !hasPoseDepthMap(nextItem)) {
              setViewerStageMode((m) => (m === 'compare' ? 'frame' : m))
            }
            setViewer({ groupIndex: nextIdx, item: nextItem, dir })
            return
          }
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && grp.order.length > 1) {
            e.preventDefault()
            const dir: 1 | -1 = e.key === 'ArrowDown' ? 1 : -1
            const idx = grp.order.findIndex((x) => x.id === viewer.item.id)
            const nextItem = grp.order[(idx + dir + grp.order.length) % grp.order.length]
            if (nextItem) {
              if (nextItem.source === 'x-community' || !hasPoseDepthMap(nextItem)) {
                setViewerStageMode((m) => (m === 'compare' ? 'frame' : m))
              }
              setViewer({ groupIndex: resolvedIdx, item: nextItem, dir })
            }
            return
          }
        }
      }

      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"]'))

      if (
        e.key === '/' &&
        !typing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !viewerOpen &&
        !hasOpenDialog
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }

      if (
        (e.key === 'f' || e.key === 'F') &&
        !typing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !viewerOpen &&
        !hasOpenDialog &&
        libraryScope === 'public'
      ) {
        e.preventDefault()
        setFilterOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewer, viewerOpen, viewerStageMode, filteredGroups, libraryScope])

  const visibleAngles = useMemo(
    () => ANGLES.filter((a) => (angleCounts[a] || 0) > 0 || angle === a),
    [angleCounts, angle]
  )

  const getActiveGroupItem = (group: PoseGroup): PoseItem => {
    if (angle && group.angles[angle]) return group.angles[angle]
    if (q) {
      const matchedAngle = ANGLES.find((a) => q.includes(a.toLowerCase()) && group.angles[a])
      if (matchedAngle) return group.angles[matchedAngle]!
      const matchedItem = group.order.find((it) =>
        (it.检索 || `${it.姿势名称} ${it.id} ${it.分类} ${it.姿势编号} ${it.体系}`).toLowerCase().includes(q)
      )
      if (matchedItem) return matchedItem
    }
    return group.order[0]
  }

  const totalCount = filteredGroups.length
  const masonryCols = useMasonryColumns(desktopCols)
  const distributedCols = useMemo(() => {
    const columns: Array<Array<{ group: PoseGroup; gIdx: number }>> = Array.from(
      { length: masonryCols },
      () => []
    )
    const heights = new Array<number>(masonryCols).fill(0)
    const visible = filteredGroups.slice(0, shown)
    const queryAngle = !angle && q ? ANGLES.find((a) => q.includes(a.toLowerCase())) : undefined
    for (let gIdx = 0; gIdx < visible.length; gIdx++) {
      const group = visible[gIdx]
      const item =
        (angle && group.angles[angle]) ||
        (queryAngle && group.angles[queryAngle]) ||
        group.order[0]
      const bounds = getPoseFrameBounds(item.id)
      const ratio =
        item.source === 'x-community' || !hasPoseDepthMap(item)
          ? 1 + 0.34
          : bounds.cropH / POSE_THUMB_WIDTH + 0.34
      let minCol = 0
      for (let c = 1; c < masonryCols; c++) {
        if (heights[c] < heights[minCol]) minCol = c
      }
      columns[minCol].push({ group, gIdx })
      heights[minCol] += ratio
    }
    return columns
  }, [filteredGroups, shown, masonryCols, angle, q])

  const poseCardHandlersRef = useRef({
    pick: handlePickPose,
    open: openViewer,
  })
  useEffect(() => {
    poseCardHandlersRef.current = {
      pick: handlePickPose,
      open: openViewer,
    }
  })
  const handlePoseCardPick = useCallback((item: PoseItem, isDepth: boolean) => {
    poseCardHandlersRef.current.pick(item, isDepth)
  }, [])
  const handlePoseCardOpenViewer = useCallback((groupIndex: number, item: PoseItem) => {
    poseCardHandlersRef.current.open({ groupIndex, item })
  }, [])

  const lineShortLabel = (label: string) =>
    label
      .replace('全身单人・标准系', '全身标准')
      .replace('全身单人・性感系', '全身性感')
      .replace('上半身单人', '上半身')

  return (
    <div className="space-y-5">
      {isRedrawPick && <RedrawPickBanner kind="pose" />}
      <LibraryPageHeader
        title="姿势库"
        tabsLabel="姿势体系板块"
        tabs={[
          {
            id: 'all',
            label: '全部',
            count: baseGroups.length,
            active: activeLine === '',
            onClick: () => {
              updateSearch({ line: undefined, source: undefined, category: undefined })
              setShown(60)
              setViewerOpen(false)
            },
          },
          ...lineOptions.map((opt) => ({
            id: opt.label,
            label: lineShortLabel(opt.label),
            count: opt.count,
            active: activeLine === opt.label,
            onClick: () => {
              updateSearch({ line: opt.label, source: undefined, category: undefined })
              setShown(60)
              setViewerOpen(false)
            },
          })),
        ]}
        searchValue={libraryScope === 'private' ? privateQuery : searchInput}
        searchPlaceholder={libraryScope === 'private' ? '搜索我的姿势素材…' : '搜索姿势名称、分类…'}
        searchInputRef={searchInputRef}
        onSearchChange={(val) => {
          if (libraryScope === 'private') {
            setPrivateQuery(val)
            return
          }
          setSearchInput(val)
          if (!val.trim()) {
            pendingQueryRef.current = ''
            setQuery('')
            setShown(60)
            setViewerOpen(false)
          }
        }}
        onOpenFilter={() => setFilterOpen(true)}
        activeFilterCount={activeFilterCount}
        hasActiveFilters={hasActiveFilters}
        filteredCount={filteredGroups.length}
        onResetFilters={resetFilters}
        hideFilterControls={libraryScope === 'private'}
        hideSearch={libraryScope === 'private' && !user}
        extraControls={
          <>
            <LibraryScopeToggle value={libraryScope} onChange={setLibraryScope} />
            <GalleryDensityControl value={desktopCols} onChange={setDesktopCols} />
          </>
        }
        tabsRightSlot={
          libraryScope === 'public' ? (
            <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
              {visibleAngles.length > 1 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="按拍摄视角筛选"
                      className={cn(
                        'inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors',
                        angle !== ''
                          ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'border-border/85 bg-card/85 text-foreground hover:border-foreground/30 hover:bg-secondary/60'
                      )}
                    >
                      <span>{angle ? `视角：${angle}` : '全部视角'}</span>
                      <ChevronDownIcon className="size-3.5 opacity-70" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" collisionPadding={12} className="w-40 rounded-xl p-1">
                    <DropdownMenuItem
                      onClick={() => {
                        if (angle !== '') {
                          playBrassDialTick()
                          setAngle('')
                          setShown(60)
                        }
                      }}
                      className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                    >
                      <span>全部视角</span>
                      {angle === '' && <CheckIcon className="size-3.5 text-[#D9381E] dark:text-[#F5C443]" />}
                    </DropdownMenuItem>
                    {visibleAngles.map((a) => {
                      const isActive = angle === a
                      return (
                        <DropdownMenuItem
                          key={a}
                          onClick={() => {
                            playBrassDialTick()
                            setAngle(isActive ? '' : a)
                            setShown(60)
                          }}
                          className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                        >
                          <span className="flex items-center gap-1.5">
                            <span>{a}</span>
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {(angleCounts[a] || 0).toLocaleString('zh-CN')}
                            </span>
                          </span>
                          {isActive && <CheckIcon className="size-3.5 text-[#D9381E] dark:text-[#F5C443]" />}
                        </DropdownMenuItem>
                      )
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <div
                role="group"
                aria-label="参考底图"
                className="inline-flex h-9 shrink-0 items-center rounded-full border border-border/80 bg-card/90 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={!poseDepthMode}
                  onClick={() => setPoseDepthMode(false)}
                  className={cn(
                    'relative h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                    !poseDepthMode ? 'text-background dark:text-[#F5C443]' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {!poseDepthMode && (
                    <motion.span
                      layoutId="pose-depth-mode-pill"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="absolute inset-0 rounded-full bg-foreground dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
                    />
                  )}
                  <span className="relative z-10">原图</span>
                </button>
                <button
                  type="button"
                  aria-pressed={poseDepthMode}
                  onClick={() => setPoseDepthMode(true)}
                  className={cn(
                    'relative h-full cursor-pointer rounded-full px-2.5 text-xs font-medium transition-colors',
                    poseDepthMode ? 'text-background dark:text-[#F5C443]' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {poseDepthMode && (
                    <motion.span
                      layoutId="pose-depth-mode-pill"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="absolute inset-0 rounded-full bg-foreground dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
                    />
                  )}
                  <span className="relative z-10">深度图</span>
                </button>
              </div>
            </div>
          ) : null
        }
      />

      {libraryScope === 'private' ? (
        <PrivateAssetLibraryPanel
          dimension="pose"
          isRedrawPick={isRedrawPick}
          searchQuery={privateQuery}
          desktopCols={desktopCols}
          onClearSearch={() => setPrivateQuery('')}
        />
      ) : (
      <>
      <HorizontalFilterStrip>
        {sourceFilter !== 'all' && (
          <button
            type="button"
            onClick={() => {
              setSourceFilter('all')
              setShown(60)
            }}
            className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]"
          >
            <span>来源：{allPoseSources.find((s) => s.id === sourceFilter)?.label || sourceFilter}</span>
            <XIcon className="size-3" />
          </button>
        )}

        <button
          type="button"
          aria-pressed={activeCategory === 'all'}
          onClick={() => {
            setCategory('all')
            setShown(60)
          }}
          className={cn(
            'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
            activeCategory === 'all'
              ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
              : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
          )}
        >
          全部分类
        </button>

        {categoryOptions.map((c) => {
          const isActive = activeCategory === c.label
          return (
            <button
              key={c.label}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                setCategory(isActive ? 'all' : c.label)
                setShown(60)
              }}
              className={cn(
                'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                isActive
                  ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
              )}
            >
              {c.label}
              <span className={cn('ml-1.5 font-mono text-xs tabular-nums', isActive ? 'opacity-80' : 'text-muted-foreground')}>
                {c.count}
              </span>
            </button>
          )
        })}
      </HorizontalFilterStrip>

      {/* 真实姿势高度驱动的错落自由手牌瀑布流 */}
      {totalCount === 0 ? (
        <EmptyState
          title="没有找到匹配的姿势"
          description="试试更换搜索词或重置筛选条件"
          action={
            hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95"
              >
                <span>重置全部筛选</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div
          className={cn(
            galleryGridClassName(desktopCols),
            'items-start gap-4 sm:gap-5'
          )}
        >
          {distributedCols.map((colItems, colIdx) => (
            <div key={colIdx} className="flex flex-col gap-4 sm:gap-5">
              {colItems.map(({ group, gIdx }) => {
                const item = getActiveGroupItem(group)
                const isCardPose = item.source === 'x-community'
                const hasDepth = !isCardPose && hasPoseDepthMap(item)
                const activeLayerIsDepth = hasDepth && poseDepthMode
                const picked = isItemPicked(item, activeLayerIsDepth)
                const secondaryPickedLabel = picked
                  ? undefined
                  : getSecondaryPickedLabel(group, item, activeLayerIsDepth)
                return (
                  <PoseGridCard
                    key={group.key}
                    group={group}
                    item={item}
                    gIdx={gIdx}
                    activeLayerIsDepth={activeLayerIsDepth}
                    picked={picked}
                    secondaryPickedLabel={secondaryPickedLabel}
                    isRedrawPick={isRedrawPick}
                    angle={angle}
                    onPick={handlePoseCardPick}
                    onOpenViewer={handlePoseCardOpenViewer}
                  />
                )
              })}
            </div>
          ))}
        </div>
      )}

      <InfiniteScrollSentinel
        shown={shown}
        total={totalCount}
        unitLabel="组姿势"
        onLoadMore={() => setShown((s) => s + 60)}
      />

      {/* 5 视角卡牌堆叠赏析与高清预览弹窗 */}
      {viewer && (() => {
        const it = viewer.item
        const resolvedGroupIdx =
          filteredGroups[viewer.groupIndex]?.items.some((x) => x.id === it.id)
            ? viewer.groupIndex
            : filteredGroups.findIndex((g) => g.items.some((x) => x.id === it.id))
        const grp = resolvedGroupIdx >= 0 ? filteredGroups[resolvedGroupIdx] : undefined
        const isCommunityPose = it.source === 'x-community'
        const hasDepth = !isCommunityPose && hasPoseDepthMap(it)
        const viewerDepth = hasDepth && poseDepthMode
        const picked = isItemPicked(it, viewerDepth)
        const activeImgPath = poseImagePath(it, viewerDepth)
        const activeImgUrl = referenceImageUrl(activeImgPath)
        const sourceLabel = resolvePoseSource(it).label
        const accent = getPoseAccent(it.分类, it.体系)
        const stackItems = grp && grp.order.length > 0 ? grp.order : [it]
        const hasMultiAngles = stackItems.length > 1
        const activeAngleIdx = Math.max(0, stackItems.findIndex((x) => x.id === it.id))
        const effectiveStageMode =
          viewerStageMode === 'compare' && !hasDepth
            ? 'frame'
            : viewerStageMode
        const stageTabItems: ShowcaseStageTabItem<'frame' | 'compare' | 'zoom'>[] = [
          { id: 'frame', label: '画框预览', icon: ImageIcon },
          ...(hasDepth ? [{ id: 'compare' as const, label: '深度对比', icon: Columns2Icon }] : []),
          { id: 'zoom', label: '细节缩放', icon: ZoomInIcon },
        ]
        const canSwitchGroup = resolvedGroupIdx >= 0 && filteredGroups.length > 1
        const switchGroup = (delta: 1 | -1) => {
          if (!canSwitchGroup) return
          const nextIdx = (resolvedGroupIdx + delta + filteredGroups.length) % filteredGroups.length
          const nextGrp = filteredGroups[nextIdx]
          const nextItem = nextGrp.angles[it.角度] || nextGrp.order[0]
          if (!poseSupportsDepth(nextItem)) {
            setViewerStageMode((m) => (m === 'compare' ? 'frame' : m))
          }
          setViewer({ groupIndex: nextIdx, item: nextItem, dir: delta })
        }
        const keyboardHints = [
          ...(canSwitchGroup ? ['←/→ 换姿势'] : []),
          ...(hasMultiAngles ? ['↑/↓ 切视角'] : []),
        ].join(' · ')

        return (
          <ShowcaseDialog
            open={viewerOpen}
            onOpenChange={(o) => {
              setViewerOpen(o)
              if (!o) setViewerStageMode('frame')
            }}
            accent={accent}
            categoryLabel={it.分类}
            secondaryTag={it.角度}
            title={it.姿势名称}
            picked={picked}
            stampLabel={isRedrawPick ? '已选为参考' : '已加入参考组合'}
            pickLabel={
              isRedrawPick
                ? hasDepth
                  ? `选为参考（${viewerDepth ? '深度图' : '原图'}）`
                  : '选为参考'
                : picked
                  ? '移除已选'
                  : hasDepth
                    ? `加入参考组合（${viewerDepth ? '深度图' : '原图'}）`
                    : '加入参考组合'
            }
            onTogglePick={() => handlePickPose(it, viewerDepth)}
            downloadHref={activeImgUrl}
            downloadName={downloadFileName(it.id, activeImgUrl, isCommunityPose ? 'jpg' : viewerDepth ? 'webp' : 'png')}
            downloadLabel={viewerDepth ? '下载高清深度图' : '下载高清原图'}
            externalHref={isCommunityPose ? it.原帖地址 || it.来源地址 || activeImgUrl : activeImgUrl}
            externalLabel={isCommunityPose ? '查看原帖' : '新窗口打开'}
            stageTopLeft={
              <ShowcaseStageTabs
                layoutId="pose-stage-tab"
                value={effectiveStageMode}
                onChange={setViewerStageMode}
                items={stageTabItems}
              />
            }
            stageContent={
              effectiveStageMode === 'compare' && hasDepth ? (
                <div className="w-full max-w-[440px] pt-2">
                  <OpticalSplitCurtain
                    leftSrc={referenceImageUrl(poseImagePath(it, true))}
                    rightSrc={referenceImageUrl(poseImagePath(it, false))}
                    leftLabel="深度图"
                    rightLabel="原图"
                    title={`${it.姿势名称} · ${it.角度 || '标准'}`}
                    hintText="左右拖动滑块或按方向键，实时对照原图与深度图"
                    countLabel="深度图 ⇄ 原图"
                    hideHeader
                    className="border-0 bg-transparent p-0 shadow-none dark:shadow-none"
                    viewportClassName="h-[340px] sm:h-[410px]"
                  />
                </div>
              ) : effectiveStageMode === 'zoom' ? (
                <div className="w-full pt-2">
                  <ZoomViewport
                    imageUrl={activeImgUrl}
                    alt={it.姿势名称}
                    className="min-h-0 h-[56dvh]"
                  />
                </div>
              ) : (
                <div className="relative -mx-4 flex w-[calc(100%+2rem)] items-center justify-center sm:-mx-6 sm:w-[calc(100%+3rem)]">
                  {canSwitchGroup && (
                    <>
                      <button
                        type="button"
                        aria-label="上一组姿势"
                        onClick={() => switchGroup(-1)}
                        className="absolute top-1/2 left-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronLeftIcon className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="下一组姿势"
                        onClick={() => switchGroup(1)}
                        className="absolute top-1/2 right-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronRightIcon className="size-4" />
                      </button>
                    </>
                  )}
                  <ShowcaseArtworkFrame
                    imageUrl={activeImgUrl}
                    alt={`${it.姿势名称} · ${it.角度}`}
                    direction={viewer.dir || 1}
                    paperMat={!viewerDepth && !isCommunityPose}
                    onZoom={() => setViewerStageMode('zoom')}
                  />
                </div>
              )
            }
            stageFooter={
              effectiveStageMode === 'frame' ? (
                <>
                  {(hasMultiAngles || canSwitchGroup) && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {hasMultiAngles && (
                        <span className="rounded-full border border-border bg-background/85 px-3 py-1 text-xs text-muted-foreground backdrop-blur-md">
                          {it.角度}{' '}
                          <span className="font-mono tabular-nums">
                            {activeAngleIdx + 1}/{stackItems.length}
                          </span>
                        </span>
                      )}
                      {canSwitchGroup && (
                        <span className="rounded-full border border-border bg-background/85 px-3 py-1 font-mono text-xs font-medium tabular-nums text-foreground backdrop-blur-md">
                          {(resolvedGroupIdx + 1).toLocaleString('zh-CN')} / {filteredGroups.length.toLocaleString('zh-CN')}
                        </span>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    <span>点击画框放大</span>
                    {keyboardHints && (
                      <span className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline">
                        {' · '}
                        {keyboardHints}
                      </span>
                    )}
                  </p>
                </>
              ) : null
            }
            sidebarBody={
              <div className="space-y-5">
                {!isRedrawPick && picked && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#19857B]/35 bg-[#19857B]/10 px-3 py-2 text-xs">
                    <span className="font-medium text-[#116E65] dark:text-[#4FD1C5]">
                      已加入当前参考组合
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setViewerOpen(false)
                        void navigate({ to: '/studio', search: { mode: 'recipe' } })
                      }}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 py-1 text-xs font-semibold text-background transition-opacity hover:opacity-90"
                    >
                      <span>去创作台</span>
                      <ArrowUpRightIcon className="size-3.5" />
                    </button>
                  </div>
                )}

                {hasDepth && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-medium tracking-wide text-muted-foreground">参考底图</div>
                    <div
                      role="group"
                      aria-label="参考底图"
                      className="grid grid-cols-2 gap-1.5 rounded-2xl border border-border bg-muted/45 p-1"
                    >
                      <button
                        type="button"
                        aria-pressed={!viewerDepth}
                        onClick={() => setPoseDepthMode(false)}
                        className={cn(
                          'cursor-pointer rounded-xl py-2 text-xs font-medium transition-colors duration-150',
                          !viewerDepth ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        原图
                      </button>
                      <button
                        type="button"
                        aria-pressed={viewerDepth}
                        onClick={() => setPoseDepthMode(true)}
                        className={cn(
                          'cursor-pointer rounded-xl py-2 text-xs font-medium transition-colors duration-150',
                          viewerDepth ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        深度图
                      </button>
                    </div>
                  </div>
                )}

                {hasMultiAngles && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium tracking-wide text-muted-foreground">快速切换视角</span>
                      <span className="hidden font-mono text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:inline">
                        ↑ / ↓
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {stackItems.map((angItem, idx) => {
                        const isCurrent = angItem.id === it.id
                        return (
                          <button
                            key={angItem.id}
                            type="button"
                            aria-pressed={isCurrent}
                            onClick={() => {
                              const dir: 1 | -1 = idx < activeAngleIdx ? -1 : 1
                              if (!poseSupportsDepth(angItem)) {
                                setViewerStageMode((m) => (m === 'compare' ? 'frame' : m))
                              }
                              setViewer({ groupIndex: resolvedGroupIdx, item: angItem, dir })
                            }}
                            className={cn(
                              'min-w-[52px] flex-1 cursor-pointer rounded-xl py-2 text-xs font-medium transition-colors duration-150',
                              isCurrent
                                ? 'bg-primary text-primary-foreground shadow-sm'
                                : 'border border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'
                            )}
                          >
                            {angItem.角度}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium tracking-wide text-muted-foreground">姿势档案</span>
                      {canSwitchGroup && effectiveStageMode !== 'frame' && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="上一组姿势"
                            onClick={() => switchGroup(-1)}
                            className="flex size-6 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <ChevronLeftIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="下一组姿势"
                            onClick={() => switchGroup(1)}
                            className="flex size-6 cursor-pointer items-center justify-center rounded-lg border border-border bg-muted/50 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <ChevronRightIcon className="size-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    {canSwitchGroup && (
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {resolvedGroupIdx + 1} / {filteredGroups.length}
                      </span>
                    )}
                  </div>
                  <dl className="grid grid-cols-[68px_1fr] gap-y-1.5 rounded-xl border border-border/80 bg-muted/40 px-3.5 py-3 text-xs">
                    <dt className="text-muted-foreground">编号</dt>
                    <dd className="font-mono text-foreground">{it.姿势编号 || it.id}</dd>
                    <dt className="text-muted-foreground">姿势体系</dt>
                    <dd className="text-foreground">{it.体系}</dd>
                    <dt className="text-muted-foreground">来源</dt>
                    <dd
                      title={sourceLabel}
                      className="truncate text-foreground"
                    >
                      {sourceLabel}
                    </dd>
                  </dl>
                </div>

                {!isRedrawPick && (
                  <div className="space-y-2.5">
                    <div className="text-xs font-medium tracking-wide text-muted-foreground">
                      直接用于创作
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        applyLibraryRedrawSwap({
                          kind: 'pose',
                          itemId: `${it.id}${viewerDepth ? '_depth' : ''}`,
                          label: it.姿势名称 || it.分类 || '姿势参考',
                          url: activeImgUrl,
                        })
                        setViewerOpen(false)
                        void navigate({ to: '/studio', search: { mode: 'edit' } })
                      }}
                      className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary/60"
                    >
                      <SparklesIcon className="size-3.5 text-muted-foreground" />
                      <span>创作台转绘</span>
                    </button>
                  </div>
                )}
              </div>
            }
          />
        )
      })()}

      {/* 底部来源说明（随当前库中实际来源动态生成，兼容任意 X / Linux.do / 公开站点创作者） */}
      <footer className="space-y-1 border-t border-border/70 pt-4 text-xs text-muted-foreground">
        {allPoseSources.map((entry) => (
          <p key={entry.id}>
            {entry.url ? (
              <a
                href={entry.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground underline hover:opacity-80"
              >
                {entry.label}
              </a>
            ) : (
              <span className="font-medium text-foreground">{entry.label}</span>
            )}
            ：{entry.notice || '外部公开姿势参考素材。'}
          </p>
        ))}
      </footer>

      <PoseFilterModal
        open={filterOpen}
        onOpenChange={setFilterOpen}
        line={activeLine}
        onSelectLine={(next) => {
          updateSearch({ line: next || undefined, source: undefined, category: undefined })
          setShown(60)
          setViewerOpen(false)
        }}
        sourceFilter={sourceFilter}
        onSelectSource={(next) => {
          updateSearch({ source: next === 'all' ? undefined : next, category: undefined })
          setShown(60)
          setViewerOpen(false)
        }}
        sourceOptions={sourceOptions}
        category={activeCategory}
        onSelectCategory={(next) => {
          setCategory(next)
          setShown(60)
        }}
        angle={angle}
        onSelectAngle={(next) => {
          setAngle(next)
          setShown(60)
        }}
        totalCount={baseGroups.length}
        lineOptions={lineOptions}
        categoryOptions={categoryOptions}
        angleCounts={angleCounts}
        resultCount={totalCount}
        hasSearchQuery={Boolean(q.trim())}
        onReset={resetFilters}
      />
      </>
      )}
      <ScrollToTopButton />
    </div>
  )
}
