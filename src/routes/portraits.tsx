import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { portraitsQuery } from '@/api/gallery'
import { PortraitCard } from '@/components/cards/PortraitCard'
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
import { ShowcaseArtworkFrame, ShowcaseDialog, ShowcaseStageTabs } from '@/components/common/ShowcaseDialog'
import { ScrollToTopButton } from '@/components/common/ScrollToTopButton'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import { PortraitFilterModal, type PortraitFilterTab } from '@/components/portraits/PortraitFilterModal'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { getPortraitAccent } from '@/lib/cardAccents'
import { galleryGridClassName, useGalleryDesktopCols } from '@/lib/galleryDensity'
import { downloadFileName, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { PortraitItem } from '@/types/gallery'

const PORTRAIT_TRAITS = [
  { id: '波波头', pattern: /波波头/ },
  { id: '染色挑染', pattern: /浅亮|奶茶|薰衣草|挑染|金发|米色|樱桃红|酒红|手刷染|发尾染|透明感|榛果色|深棕|巧克力棕/ },
  { id: '卷发', pattern: /卷|烫/ },
  { id: '直发', pattern: /直发|一刀切/ },
  { id: '空气刘海', pattern: /空气刘海|空气齐刘海/ },
  { id: '无刘海', pattern: /无刘海/ },
  { id: '齐刘海', pattern: /齐刘海/ },
  { id: '黑发', pattern: /黑发|黑亮/ },
] as const

const PORTRAIT_TRAIT_MAP = new Map<string, RegExp>(
  PORTRAIT_TRAITS.map((t) => [t.id, t.pattern])
)

function matchesPortraitTrait(style: string, traitId: string): boolean {
  if (!traitId) return true
  const pattern = PORTRAIT_TRAIT_MAP.get(traitId)
  return pattern ? pattern.test(style) : true
}

export interface PortraitsSearchParams {
  section?: '正脸参考' | '造型氛围'
  hair?: string
  trait?: string
  style?: string
  q?: string
  pickFor?: 'redraw'
}

export const Route = createFileRoute('/portraits')({
  staticData: { title: '人像库' },
  validateSearch: (raw: Record<string, unknown>): PortraitsSearchParams => {
    const out: PortraitsSearchParams = {}
    if (raw.section === '正脸参考' || raw.section === '造型氛围') out.section = raw.section
    if (typeof raw.hair === 'string' && raw.hair.trim()) out.hair = raw.hair.trim()
    if (typeof raw.trait === 'string' && PORTRAIT_TRAIT_MAP.has(raw.trait)) out.trait = raw.trait
    if (
      typeof raw.style === 'string' &&
      raw.style.trim() &&
      raw.style !== 'all' &&
      raw.style.trim() !== '标准基础款'
    ) {
      out.style = raw.style.trim()
    }
    if (typeof raw.q === 'string' && raw.q) out.q = raw.q
    if (raw.pickFor === 'redraw') out.pickFor = 'redraw'
    return out
  },
  loader: ({ context, preload }) =>
    preload ? undefined : context.queryClient.ensureQueryData(portraitsQuery),
  pendingComponent: () => (
    <div className="space-y-4">
      <div className="flex flex-col justify-between gap-3 border-b border-border/80 pb-4 lg:flex-row lg:items-center">
        <div className="flex items-center gap-3">
          <Skeleton className="h-9 w-28 rounded-xl" />
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-9 w-40 rounded-full" />
          <Skeleton className="h-9 w-24 rounded-full" />
          <Skeleton className="h-9 w-64 rounded-full" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-9 w-80 rounded-full" />
        <Skeleton className="hidden h-9 w-28 rounded-full lg:block" />
      </div>
      <Skeleton className="h-9 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <Skeleton key={idx} className="aspect-[4/5] rounded-[14px]" />
        ))}
      </div>
    </div>
  ),
  component: PortraitsPage,
})

const HAIRS = ['短发', '中发', '中长发', '长发'] as const

/** 按发长、分区与发型确定性轮询混排，避免原始数据按同款聚簇导致首屏连片刷屏 */
function interleavePortraits<
  T extends { id: string; 分区: string; 发长: string; 发型名称: string; 热门: boolean },
>(items: T[]): T[] {
  if (items.length <= 2) return items

  const faceByHair = new Map<string, Map<string, T[]>>(HAIRS.map((h) => [h, new Map()]))
  const moodByHair = new Map<string, Map<string, T[]>>(HAIRS.map((h) => [h, new Map()]))
  const faceOther = new Map<string, T[]>()
  const moodOther = new Map<string, T[]>()

  for (const item of items) {
    const isMood = item.分区 === '造型氛围'
    const hairMap = (isMood ? moodByHair : faceByHair).get(item.发长) ?? (isMood ? moodOther : faceOther)
    const key = item.发型名称 || item.id
    let list = hairMap.get(key)
    if (!list) {
      list = []
      hairMap.set(key, list)
    }
    if (item.热门) list.unshift(item)
    else list.push(item)
  }

  const bucketRank = (list: T[]) => {
    const isGeneric = list[0]!.发型名称 === '标准基础款' ? 2 : 0
    const hasHot = list[0]!.热门 ? 1 : 0
    return isGeneric - hasHot
  }

  const interleaveAcrossHairs = (byHair: Map<string, Map<string, T[]>>, fallback: Map<string, T[]>) => {
    const queues = [...byHair.values(), fallback]
      .filter((m) => m.size > 0)
      .map((m) => [...m.values()].sort((a, b) => bucketRank(a) - bucketRank(b) || b.length - a.length))
    const merged: T[][] = []
    const maxLen = Math.max(0, ...queues.map((q) => q.length))
    for (let i = 0; i < maxLen; i++) {
      for (const q of queues) {
        if (q[i]) merged.push(q[i]!)
      }
    }
    return merged
  }

  const faceBuckets = interleaveAcrossHairs(faceByHair, faceOther)
  const moodBuckets = interleaveAcrossHairs(moodByHair, moodOther)

  // 正脸参考与造型氛围按 2:1 交错，保证首行既有具名发型又有氛围参考且不连片
  const buckets: T[][] = []
  let fi = 0
  let mi = 0
  while (fi < faceBuckets.length || mi < moodBuckets.length) {
    if (fi < faceBuckets.length) buckets.push(faceBuckets[fi++]!)
    if (fi < faceBuckets.length) buckets.push(faceBuckets[fi++]!)
    if (mi < moodBuckets.length) buckets.push(moodBuckets[mi++]!)
  }

  const out: T[] = []
  const cursors = new Int32Array(buckets.length)
  let remaining = items.length
  while (remaining > 0) {
    let progressed = false
    for (let i = 0; i < buckets.length; i++) {
      const idx = cursors[i]!
      if (idx < buckets[i]!.length) {
        out.push(buckets[i]![idx]!)
        cursors[i] = idx + 1
        remaining--
        progressed = true
      }
    }
    if (!progressed) break
  }
  return out
}

function PortraitsPage() {
  const { data: rawPortraits } = useSuspenseQuery(portraitsQuery)
  const portraits = useMemo(() => interleavePortraits(rawPortraits), [rawPortraits])
  const { user, recipePortrait, extraImages } = useStudioShallow((s) => ({
    user: s.user,
    recipePortrait: s.recipe.portrait,
    extraImages: s.recipe.extraImages,
  }))
  const { togglePortrait, applyLibraryRedrawSwap } = useStudioActions()
  const recipe = { portrait: recipePortrait }
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const isRedrawPick = search.pickFor === 'redraw'
  const activeRedrawPortraitId = extraImages?.find((img) => img.id.startsWith('lib_swap_portrait_'))?.id

  const section: '' | '正脸参考' | '造型氛围' = search.section ?? ''
  const hair = search.hair ?? ''
  const trait = search.trait ?? ''
  const styleName = search.style ?? 'all'
  const query = search.q ?? ''

  const updateSearch = (patch: Partial<PortraitsSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: PortraitsSearchParams = { ...prev, ...patch }
        if (!next.section) delete next.section
        if (!next.hair) delete next.hair
        if (!next.trait) delete next.trait
        if (!next.style || next.style === 'all') delete next.style
        if (!next.q) delete next.q
        if (!next.pickFor) delete next.pickFor
        return next
      },
      replace: true,
    })
  }

  const selectSection = (next: '' | '正脸参考' | '造型氛围') => {
    const nextHasTrait =
      !trait ||
      portraits.some((p) => (!next || p.分区 === next) && matchesPortraitTrait(p.发型名称, trait))
    updateSearch({
      section: next || undefined,
      style: undefined,
      ...(trait && !nextHasTrait ? { trait: undefined } : {}),
    })
    setShown(60)
    setViewerOpen(false)
  }

  const selectHair = (next: string) => {
    const nextHasTrait =
      !trait ||
      portraits.some(
        (p) =>
          (!section || p.分区 === section) &&
          (!next || p.发长 === next) &&
          matchesPortraitTrait(p.发型名称, trait)
      )
    updateSearch({
      hair: next || undefined,
      style: undefined,
      ...(trait && !nextHasTrait ? { trait: undefined } : {}),
    })
    setShown(60)
    setViewerOpen(false)
  }

  const selectTrait = (next: string) => {
    const keepStyle = styleName === 'all' || matchesPortraitTrait(styleName, next)
    updateSearch({
      trait: next || undefined,
      ...(!keepStyle ? { style: undefined } : {}),
    })
    setShown(60)
    setViewerOpen(false)
  }

  const selectStyleName = (next: string) => {
    const keepTrait = !trait || next === 'all' || matchesPortraitTrait(next, trait)
    updateSearch({
      style: next === 'all' ? undefined : next,
      ...(!keepTrait ? { trait: undefined } : {}),
    })
    setShown(60)
    setViewerOpen(false)
  }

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
  const [filterTab, setFilterTab] = useState<PortraitFilterTab>('all')
  const [viewerNav, setViewerNav] = useState<{ index: number | null; dir: 1 | -1 }>({
    index: null,
    dir: 1,
  })
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerStageMode, setViewerStageMode] = useState<'frame' | 'zoom'>('frame')

  const viewerIndex = viewerNav.index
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

  const openViewer = (idx: number) => {
    setViewerNav({ index: idx, dir: 1 })
    setViewerOpen(true)
  }

  const openFilterAt = (tab: PortraitFilterTab = 'all') => {
    setFilterTab(tab)
    setFilterOpen(true)
  }

  const sectionCounts = useMemo(() => {
    let faceCount = 0
    let moodCount = 0
    for (const x of portraits) {
      if (x.分区 === '正脸参考') faceCount += 1
      else if (x.分区 === '造型氛围') moodCount += 1
    }
    return { 正脸参考: faceCount, 造型氛围: moodCount }
  }, [portraits])

  const hairOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of portraits) {
      if ((!section || p.分区 === section) && matchesPortraitTrait(p.发型名称, trait)) {
        counts.set(p.发长, (counts.get(p.发长) || 0) + 1)
      }
    }
    return HAIRS.map((h) => ({
      label: h,
      count: counts.get(h) || 0,
    }))
  }, [portraits, section, trait])

  const rawTraitCounts = useMemo(() => {
    const counts = new Array<number>(PORTRAIT_TRAITS.length).fill(0)
    for (const p of portraits) {
      if ((section && p.分区 !== section) || (hair && p.发长 !== hair)) continue
      for (let i = 0; i < PORTRAIT_TRAITS.length; i++) {
        if (PORTRAIT_TRAITS[i]!.pattern.test(p.发型名称)) {
          counts[i] = (counts[i] || 0) + 1
        }
      }
    }
    return PORTRAIT_TRAITS.map((t, i) => ({
      id: t.id,
      count: counts[i] || 0,
    }))
  }, [portraits, section, hair])

  const traitOptions = useMemo(
    () => rawTraitCounts.filter((t) => t.count > 0 || t.id === trait),
    [rawTraitCounts, trait]
  )

  const styleOptions = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of portraits) {
      if (section && p.分区 !== section) continue
      if (hair && p.发长 !== hair) continue
      if (!matchesPortraitTrait(p.发型名称, trait)) continue
      if (p.发型名称 && p.发型名称 !== '标准基础款') {
        map.set(p.发型名称, (map.get(p.发型名称) || 0) + 1)
      }
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
      .map(([label, count]) => ({ label, count }))
  }, [portraits, section, hair, trait])

  const q = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    return portraits.filter((item) => {
      if (section && item.分区 !== section) return false
      if (hair && item.发长 !== hair) return false
      if (!matchesPortraitTrait(item.发型名称, trait)) return false
      if (styleName !== 'all' && item.发型名称 !== styleName) return false
      if (q && !item.检索.toLowerCase().includes(q)) return false
      return true
    })
  }, [portraits, section, hair, trait, styleName, q])

  const activeFilterCount =
    (section ? 1 : 0) +
    (hair ? 1 : 0) +
    (trait ? 1 : 0) +
    (styleName !== 'all' ? 1 : 0)

  const hasActiveFilters = Boolean(activeFilterCount > 0 || query.trim())

  const resetFilters = () => {
    pendingQueryRef.current = ''
    setSearchInput('')
    void navigate({ search: isRedrawPick ? { pickFor: 'redraw' } : {}, replace: true })
    setShown(60)
    setViewerOpen(false)
  }

  const handlePickPortrait = (item: (typeof portraits)[number]) => {
    if (isRedrawPick) {
      applyLibraryRedrawSwap({
        kind: 'portrait',
        itemId: String(item.id),
        label: item.发型名称 || item.标题 || '人像参考',
        url: referenceImageUrl(item.原图 || item.缩略图),
      })
      setViewerOpen(false)
      void navigate({ to: '/studio' })
      return
    }
    togglePortrait(item)
  }

  const cardHandlersRef = useRef({
    pick: handlePickPortrait,
    open: openViewer,
  })
  useEffect(() => {
    cardHandlersRef.current = { pick: handlePickPortrait, open: openViewer }
  })
  const handleCardTogglePick = useCallback((item: PortraitItem) => {
    cardHandlersRef.current.pick(item)
  }, [])
  const handleCardOpenViewer = useCallback((idx: number) => {
    cardHandlersRef.current.open(idx)
  }, [])

  const filterSig = `${section}|${hair}|${styleName}|${trait}|${query}`
  const [prevFilterSig, setPrevFilterSig] = useState(filterSig)
  if (filterSig !== prevFilterSig) {
    setPrevFilterSig(filterSig)
    if (viewerOpen) {
      setViewerOpen(false)
    }
  }

  const currentItem = viewerIndex !== null ? filtered[viewerIndex] : null
  const effectiveViewerOpen = viewerOpen && Boolean(currentItem)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (!typing && effectiveViewerOpen && viewerIndex !== null && filtered.length > 1) {
        if (viewerStageMode === 'zoom') return
        if (e.key === 'ArrowRight') {
          e.preventDefault()
          setViewerNav({ index: (viewerIndex + 1) % filtered.length, dir: 1 })
          return
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          setViewerNav({ index: (viewerIndex - 1 + filtered.length) % filtered.length, dir: -1 })
          return
        }
      }

      const hasOpenDialog = Boolean(document.querySelector('[role="dialog"]'))

      if (
        e.key === '/' &&
        !typing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !effectiveViewerOpen &&
        !filterOpen &&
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
        !effectiveViewerOpen &&
        !hasOpenDialog &&
        libraryScope === 'public'
      ) {
        e.preventDefault()
        setFilterTab('all')
        setFilterOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [effectiveViewerOpen, filterOpen, libraryScope, viewerIndex, viewerStageMode, filtered.length])

  return (
    <div className="space-y-5">
      {isRedrawPick && <RedrawPickBanner kind="portrait" />}
      <LibraryPageHeader
        title="人像库"
        tabsLabel="人像画面分区"
        tabs={(
          [
            { id: '', label: '全部', count: portraits.length },
            { id: '正脸参考', label: '正脸参考', count: sectionCounts.正脸参考 },
            { id: '造型氛围', label: '造型氛围', count: sectionCounts.造型氛围 },
          ] as const
        ).map((tab) => ({
          id: tab.id || 'all',
          label: tab.label,
          count: tab.count,
          active: section === tab.id,
          onClick: () => selectSection(tab.id),
        }))}
        searchValue={libraryScope === 'private' ? privateQuery : searchInput}
        searchPlaceholder={
          libraryScope === 'private' ? '搜索我的人像素材…' : '搜索发型、发色或造型…'
        }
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
        onOpenFilter={() => openFilterAt('all')}
        activeFilterCount={activeFilterCount}
        hasActiveFilters={hasActiveFilters}
        filteredCount={filtered.length}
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
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="按头发长度筛选"
                  className={cn(
                    'inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 self-start rounded-full border px-3.5 text-xs font-medium transition-colors lg:self-auto',
                    hair !== ''
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border/85 bg-card/85 text-foreground hover:border-foreground/30 hover:bg-secondary/60'
                  )}
                >
                  <span>{hair ? `发长：${hair}` : '全部发长'}</span>
                  <ChevronDownIcon className="size-3.5 opacity-70" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" collisionPadding={12} className="w-40 rounded-xl p-1">
                <DropdownMenuItem
                  onClick={() => {
                    if (hair !== '') {
                      playBrassDialTick()
                      selectHair('')
                    }
                  }}
                  className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                >
                  <span>全部发长</span>
                  {hair === '' && <CheckIcon className="size-3.5 text-[#D9381E] dark:text-[#F5C443]" />}
                </DropdownMenuItem>
                {hairOptions.map((h) => {
                  const isActive = hair === h.label
                  const disabled = !isActive && h.count === 0
                  return (
                    <DropdownMenuItem
                      key={h.label}
                      disabled={disabled}
                      onClick={() => {
                        playBrassDialTick()
                        selectHair(isActive ? '' : h.label)
                      }}
                      className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                    >
                      <span className="flex items-center gap-1.5">
                        <span>{h.label}</span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {h.count.toLocaleString('zh-CN')}
                        </span>
                      </span>
                      {isActive && <CheckIcon className="size-3.5 text-[#D9381E] dark:text-[#F5C443]" />}
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      {libraryScope === 'private' ? (
        <PrivateAssetLibraryPanel
          dimension="portrait"
          isRedrawPick={isRedrawPick}
          searchQuery={privateQuery}
          desktopCols={desktopCols}
          onClearSearch={() => setPrivateQuery('')}
        />
      ) : (
      <>
      {(styleName !== 'all' || traitOptions.length > 0 || styleOptions.length > 1) && (
        <HorizontalFilterStrip>
          {styleName !== 'all' && (
            <button
              type="button"
              onClick={() => selectStyleName('all')}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]"
            >
              <span>发型：{styleName}</span>
              <XIcon className="size-3" />
            </button>
          )}

          {traitOptions.length > 0 && (
            <button
              type="button"
              aria-pressed={trait === ''}
              onClick={() => selectTrait('')}
              className={cn(
                'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                trait === ''
                  ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                  : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
              )}
            >
              全部特征
            </button>
          )}

          {traitOptions.map((t) => {
            const isActive = trait === t.id
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => selectTrait(isActive ? '' : t.id)}
                className={cn(
                  'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                  isActive
                    ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                    : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                )}
              >
                {t.id}
                <span className={cn('ml-1.5 font-mono text-xs tabular-nums', isActive ? 'opacity-75' : 'text-muted-foreground/80')}>
                  {t.count}
                </span>
              </button>
            )
          })}

          {styleOptions.length > 1 && (
            <button
              type="button"
              onClick={() => openFilterAt('style')}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border border-dashed border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/40 hover:bg-muted"
            >
              全部发型 ({styleOptions.length})
            </button>
          )}
        </HorizontalFilterStrip>
      )}

      {/* 与服装库完全对齐的 4:5 架构画廊网格 */}
      {filtered.length === 0 ? (
        <EmptyState
          title="没有找到匹配的人像"
          description="试试更换发型关键词或重置筛选"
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
        <div className={galleryGridClassName(desktopCols)}>
          {filtered.slice(0, shown).map((item, idx) => (
            <PortraitCard
              key={item.id}
              item={item}
              index={idx % 60}
              listIndex={idx}
              isRedrawPick={isRedrawPick}
              picked={
                isRedrawPick
                  ? activeRedrawPortraitId === `lib_swap_portrait_${item.id}`
                  : recipe.portrait?.id === item.id
              }
              eager={idx < 6}
              onTogglePick={handleCardTogglePick}
              onOpenViewer={handleCardOpenViewer}
            />
          ))}
        </div>
      )}

      <InfiniteScrollSentinel
        shown={shown}
        total={filtered.length}
        unitLabel="张人像"
        onLoadMore={() => setShown((s) => s + 60)}
      />

      <footer className="space-y-1 border-t border-border/75 pt-4 text-xs text-muted-foreground">
        <p>
          <a
            href="https://ai-portrait-gallery.pages.dev/"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground underline hover:opacity-80"
          >
            ギア（@giaaibusi）
          </a>
          ：正脸与造型氛围人像参考素材（CC0 1.0 协议），源自原作者公开图集并作中文本地化整理。
        </p>
      </footer>

      {/* 双栏命令筛选面板 */}
      <PortraitFilterModal
        open={filterOpen}
        onOpenChange={setFilterOpen}
        activeTab={filterTab}
        onActiveTabChange={setFilterTab}
        section={section}
        onSelectSection={selectSection}
        hair={hair}
        onSelectHair={selectHair}
        trait={trait}
        onSelectTrait={selectTrait}
        styleName={styleName}
        onSelectStyleName={selectStyleName}
        totalCount={portraits.length}
        sectionCounts={sectionCounts}
        hairOptions={hairOptions}
        traitOptions={traitOptions}
        styleOptions={styleOptions}
        resultCount={filtered.length}
        hasSearchQuery={Boolean(q.trim())}
        onReset={resetFilters}
      />

      {/* 与服装库、姿势库完全统一的 ShowcaseDialog 详情弹框 */}
      {currentItem && viewerIndex !== null && (() => {
        const picked = isRedrawPick
          ? activeRedrawPortraitId === `lib_swap_portrait_${currentItem.id}`
          : recipe.portrait?.id === currentItem.id
        const accent = getPortraitAccent(currentItem.分区, currentItem.发长, false)
        const fullImageUrl = referenceImageUrl(currentItem.原图)
        const isNamedStyle = Boolean(currentItem.发型名称 && currentItem.发型名称 !== '标准基础款')
        const displayTitle = isNamedStyle
          ? currentItem.发型名称
          : [currentItem.发长, currentItem.分区].filter(Boolean).join(' · ') || currentItem.标题

        return (
          <ShowcaseDialog
            open={effectiveViewerOpen}
            onOpenChange={(o) => {
              setViewerOpen(o)
              if (!o) setViewerStageMode('frame')
            }}
            accent={accent}
            categoryLabel={currentItem.分区}
            secondaryTag={currentItem.发长}
            title={displayTitle}
            picked={picked}
            stampLabel={isRedrawPick ? '已选为参考' : '已加入参考组合'}
            pickLabel={
              isRedrawPick
                ? '选为参考'
                : picked
                  ? '移除已选'
                  : '加入参考组合'
            }
            onTogglePick={() => handlePickPortrait(currentItem)}
            downloadHref={fullImageUrl}
            downloadName={downloadFileName(currentItem.id, currentItem.原图, 'webp')}
            downloadLabel="下载高清原图"
            externalHref={fullImageUrl}
            externalLabel="新窗口打开"
            stageTopLeft={
              <ShowcaseStageTabs
                layoutId="portrait-stage-tab"
                value={viewerStageMode}
                onChange={setViewerStageMode}
                items={[
                  { id: 'frame', label: '画框预览', icon: ImageIcon },
                  { id: 'zoom', label: '细节缩放', icon: ZoomInIcon },
                ]}
              />
            }
            stageContent={
              viewerStageMode === 'frame' ? (
                <div className="relative -mx-4 flex w-[calc(100%+2rem)] items-center justify-center sm:-mx-6 sm:w-[calc(100%+3rem)]">
                  {filtered.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="上一张人像"
                        onClick={() => setViewerNav({ index: (viewerIndex - 1 + filtered.length) % filtered.length, dir: -1 })}
                        className="absolute top-1/2 left-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronLeftIcon className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="下一张人像"
                        onClick={() => setViewerNav({ index: (viewerIndex + 1) % filtered.length, dir: 1 })}
                        className="absolute top-1/2 right-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronRightIcon className="size-4" />
                      </button>
                    </>
                  )}
                  <ShowcaseArtworkFrame
                    imageUrl={fullImageUrl}
                    alt={displayTitle}
                    direction={viewerNav.dir}
                    onZoom={() => setViewerStageMode('zoom')}
                  />
                </div>
              ) : (
                <div className="w-full pt-2">
                  <ZoomViewport
                    imageUrl={fullImageUrl}
                    alt={displayTitle}
                    contentWidth={currentItem.宽}
                    contentHeight={currentItem.高}
                    className="min-h-0 h-[56dvh]"
                  />
                </div>
              )
            }
            stageFooter={
              viewerStageMode !== 'zoom' ? (
                <>
                  {filtered.length > 1 && (
                    <span className="rounded-full border border-border bg-background/85 px-3 py-1 font-mono text-xs font-medium tabular-nums text-foreground backdrop-blur-md">
                      {(viewerIndex + 1).toLocaleString('zh-CN')} / {filtered.length.toLocaleString('zh-CN')}
                    </span>
                  )}
                  <p className="text-xs text-muted-foreground">
                    <span>点击画框放大</span>
                    {filtered.length > 1 && (
                      <span className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline">
                        {' · ←/→ 切换'}
                      </span>
                    )}
                  </p>
                </>
              ) : null
            }
            sidebarBody={
              <div className="space-y-5">
                {picked && !isRedrawPick && (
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

                {isNamedStyle ? (() => {
                  const isSameStyleActive = styleName === currentItem.发型名称
                  return (
                    <button
                      type="button"
                      aria-pressed={isSameStyleActive}
                      onClick={() => selectStyleName(isSameStyleActive ? 'all' : currentItem.发型名称)}
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                        isSameStyleActive
                          ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                          : 'border-border bg-secondary/45 text-foreground hover:border-foreground/30 hover:bg-secondary'
                      )}
                    >
                      <SlidersHorizontalIcon className={cn('size-3', isSameStyleActive ? 'opacity-85' : 'text-muted-foreground')} />
                      <span>{isSameStyleActive ? `已筛选：${currentItem.发型名称}` : '筛选同款发型'}</span>
                    </button>
                  )
                })() : (
                  hair !== currentItem.发长 &&
                  currentItem.发长 && (
                    <button
                      type="button"
                      onClick={() => selectHair(currentItem.发长)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-secondary/45 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                    >
                      <SlidersHorizontalIcon className="size-3 text-muted-foreground" />
                      <span>看更多{currentItem.发长}</span>
                    </button>
                  )
                )}

                <div className="space-y-2.5">
                  <div className="text-xs font-medium tracking-wide text-muted-foreground">
                    人像档案
                  </div>
                  <dl className="grid grid-cols-[64px_1fr] gap-y-1.5 rounded-xl border border-border/80 bg-muted/40 px-3.5 py-3 text-xs">
                    <dt className="text-muted-foreground">编号</dt>
                    <dd className="font-mono text-foreground">{currentItem.id}</dd>
                    <dt className="text-muted-foreground">分区</dt>
                    <dd className="text-foreground">{currentItem.分区 || '通用'}</dd>
                    {currentItem.发长 && (
                      <>
                        <dt className="text-muted-foreground">发长</dt>
                        <dd className="text-foreground">{currentItem.发长}</dd>
                      </>
                    )}
                    {currentItem.宽 && currentItem.高 && (
                      <>
                        <dt className="text-muted-foreground">尺寸</dt>
                        <dd className="font-mono text-foreground tabular-nums">
                          {currentItem.宽} × {currentItem.高}
                        </dd>
                      </>
                    )}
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
                          kind: 'portrait',
                          itemId: String(currentItem.id),
                          label: displayTitle,
                          url: fullImageUrl,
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
      </>
      )}
      <ScrollToTopButton />
    </div>
  )
}
