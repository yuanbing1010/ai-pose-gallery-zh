import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { XIcon } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { costumesQuery } from '@/api/gallery'
import { FashionCard } from '@/components/cards/FashionCard'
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
import { CostumeDetailModal } from '@/components/costumes/CostumeDetailModal'
import {
  CostumeFilterModal,
  type CostumeFilterTab,
  type CostumeSourceFilter,
} from '@/components/costumes/CostumeFilterModal'
import { Skeleton } from '@/components/ui/skeleton'
import {
  COSTUME_COLOR_PRESETS,
  COSTUME_STYLE_TABS,
  type CostumeColorId,
  type CostumeStyleTab,
  countCostumeColors,
  findSimilarCostumes,
  interleaveCostumes,
  isCostumeColorId,
  matchCostumeColor,
  matchCostumeStyle,
  normalizeCostumeCategory,
} from '@/lib/costumeFrame'
import {
  aggregateMaterialSources,
  costumeSourceId,
  normalizeMaterialSourceParam,
  resolveCostumeSource,
  selectCostumeView,
} from '@/lib/costumeSources'
import { galleryGridClassName, useGalleryDesktopCols } from '@/lib/galleryDensity'
import type { CostumeItem } from '@/types/gallery'
import { referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'

export interface CostumesSearchParams {
  style?: CostumeStyleTab
  source?: CostumeSourceFilter
  category?: string
  tag?: string
  color?: CostumeColorId
  q?: string
  pickFor?: 'redraw'
}

export const Route = createFileRoute('/costumes')({
  staticData: { title: '服装库' },
  validateSearch: (raw: Record<string, unknown>): CostumesSearchParams => {
    const out: CostumesSearchParams = {}
    if (raw.style === 'realistic' || raw.style === 'anime' || raw.style === 'historical') {
      out.style = raw.style
    }
    if (typeof raw.source === 'string') {
      const normalized = normalizeMaterialSourceParam(raw.source)
      if (normalized) out.source = normalized
    }
    if (typeof raw.category === 'string' && raw.category.trim()) {
      out.category = normalizeCostumeCategory(raw.category)
    }
    if (typeof raw.tag === 'string' && raw.tag.trim() && raw.tag !== 'all') out.tag = raw.tag.trim()
    if (isCostumeColorId(raw.color)) out.color = raw.color
    if (typeof raw.q === 'string' && raw.q) out.q = raw.q
    if (raw.pickFor === 'redraw') out.pickFor = 'redraw'
    return out
  },
  loader: ({ context, preload }) =>
    preload ? undefined : context.queryClient.ensureQueryData(costumesQuery),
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
        <Skeleton className="h-9 w-96 rounded-full" />
        <Skeleton className="hidden h-9 w-64 rounded-full lg:block" />
      </div>
      <Skeleton className="h-9 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <Skeleton key={idx} className="aspect-[2/3] rounded-[14px]" />
        ))}
      </div>
    </div>
  ),
  component: CostumesPage,
})

function CostumesPage() {
  const { data: costumes } = useSuspenseQuery(costumesQuery)
  const { user, recipeCostume, extraImages } = useStudioShallow((s) => ({
    user: s.user,
    recipeCostume: s.recipe.costume,
    extraImages: s.recipe.extraImages,
  }))
  const { toggleCostume, applyLibraryRedrawSwap } = useStudioActions()
  const recipe = { costume: recipeCostume }
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const isRedrawPick = search.pickFor === 'redraw'
  const activeRedrawCostumeId = extraImages?.find((img) => img.id.startsWith('lib_swap_costume_'))?.id

  const styleTab: CostumeStyleTab = search.style ?? 'all'
  const sourceFilter: CostumeSourceFilter = search.source ?? 'all'
  const category = search.category ?? ''
  const tag = search.tag ?? 'all'
  const colorFilter: CostumeColorId | undefined = search.color
  const query = search.q ?? ''

  const updateSearch = (patch: Partial<CostumesSearchParams>) => {
    void navigate({
      search: (prev) => {
        const next: CostumesSearchParams = { ...prev, ...patch }
        if (!next.style || next.style === 'all') delete next.style
        if (!next.source || next.source === 'all') delete next.source
        if (!next.category) delete next.category
        if (!next.tag || next.tag === 'all') delete next.tag
        if (!next.color) delete next.color
        if (!next.q) delete next.q
        if (!next.pickFor) delete next.pickFor
        return next
      },
      replace: true,
    })
  }

  const setSourceFilter = (next: CostumeSourceFilter) =>
    updateSearch({ source: next === 'all' ? undefined : next })
  const setTag = (next: string) => updateSearch({ tag: next === 'all' ? undefined : next })
  const setColorFilter = (next?: CostumeColorId) => updateSearch({ color: next })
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
  const [view, setView] = useState({ itemId: '', id: 'front' })
  const [shown, setShown] = useState(60)
  const [filterOpen, setFilterOpen] = useState(false)
  const [filterTab, setFilterTab] = useState<CostumeFilterTab>('all')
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

  const redrawCostumeSwapSuffix = (
    item: (typeof costumes)[number],
    viewId = item.selectedView || 'front'
  ) =>
    item.views && item.views.length > 1 && viewId !== 'front'
      ? `${item.id}__view_${viewId}`
      : String(item.id)

  const resolvePickedViewForItem = (item: (typeof costumes)[number]): string => {
    if (isRedrawPick) {
      const prefix = `lib_swap_costume_${item.id}__view_`
      if (activeRedrawCostumeId?.startsWith(prefix)) {
        const matched = activeRedrawCostumeId.slice(prefix.length)
        if (item.views?.some((v) => v.id === matched)) return matched
      }
      return 'front'
    }
    if (recipe.costume?.id === item.id && recipe.costume.selectedView) {
      if (!item.views?.length || item.views.some((v) => v.id === recipe.costume?.selectedView)) {
        return recipe.costume.selectedView
      }
    }
    return 'front'
  }

  const openFilterAt = (tab: CostumeFilterTab = 'all') => {
    setFilterTab(tab)
    setFilterOpen(true)
  }

  const styleCounts = useMemo<Record<CostumeStyleTab, number>>(
    () => ({
      all: costumes.length,
      realistic: costumes.filter((x) => matchCostumeStyle(x, 'realistic')).length,
      anime: costumes.filter((x) => matchCostumeStyle(x, 'anime')).length,
      historical: costumes.filter((x) => matchCostumeStyle(x, 'historical')).length,
    }),
    [costumes]
  )

  const baseCostumes = useMemo(
    () =>
      costumes.filter((x) => {
        if (!matchCostumeStyle(x, styleTab)) return false
        if (sourceFilter !== 'all' && costumeSourceId(x) !== sourceFilter) return false
        return true
      }),
    [costumes, styleTab, sourceFilter]
  )

  const categoryOptions = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of baseCostumes) {
      const cat = normalizeCostumeCategory(item.分类)
      if (!cat) continue
      map.set(cat, (map.get(cat) || 0) + 1)
    }
    return [...map.entries()].map(([label, count]) => ({ label, count }))
  }, [baseCostumes])

  const activeCategory =
    category && categoryOptions.some((c) => c.label === category) ? category : ''

  const tagOptions = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of baseCostumes) {
      if (activeCategory && normalizeCostumeCategory(item.分类) !== activeCategory) continue
      for (const t of item.标签 || []) {
        map.set(t, (map.get(t) || 0) + 1)
      }
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, count]) => ({ label, count }))
  }, [baseCostumes, activeCategory])

  const sourceOptions = useMemo(() => {
    const scoped = costumes.filter((x) => matchCostumeStyle(x, styleTab))
    return aggregateMaterialSources(
      scoped.map((x) => resolveCostumeSource(x)),
      scoped.length
    )
  }, [costumes, styleTab])

  const allCostumeSources = useMemo(
    () =>
      aggregateMaterialSources(
        costumes.map((x) => resolveCostumeSource(x)),
        costumes.length
      ).filter((s) => s.id !== 'all'),
    [costumes]
  )

  const activeTag = useMemo(
    () =>
      tag === 'all' ||
      baseCostumes.some(
        (x) =>
          (!activeCategory || normalizeCostumeCategory(x.分类) === activeCategory) &&
          (x.标签 || []).includes(tag)
      )
        ? tag
        : 'all',
    [tag, baseCostumes, activeCategory]
  )

  const queryTokens = useMemo(
    () => query.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [query]
  )

  const preColorCostumes = useMemo(() => {
    return baseCostumes.filter((item) => {
      const normalizedCat = normalizeCostumeCategory(item.分类)
      if (activeCategory && normalizedCat !== activeCategory) return false
      if (activeTag !== 'all' && !(item.标签 || []).includes(activeTag)) return false
      if (queryTokens.length > 0) {
        const haystack = `${item.检索} ${normalizedCat}`.toLowerCase()
        if (!queryTokens.every((tok) => haystack.includes(tok))) return false
      }
      return true
    })
  }, [baseCostumes, activeCategory, activeTag, queryTokens])

  const rawColorCounts = useMemo(
    () => countCostumeColors(preColorCostumes),
    [preColorCostumes]
  )

  const colorOptions = useMemo(
    () => rawColorCounts.filter((c) => c.count > 0 || c.id === colorFilter),
    [rawColorCounts, colorFilter]
  )

  const filtered = useMemo(() => {
    const matched = colorFilter
      ? preColorCostumes.filter((item) => matchCostumeColor(item, colorFilter))
      : preColorCostumes
    return interleaveCostumes(matched)
  }, [preColorCostumes, colorFilter])

  const filterSig = `${styleTab}|${sourceFilter}|${activeCategory}|${activeTag}|${colorFilter}|${query}`
  const [prevFilterSig, setPrevFilterSig] = useState(filterSig)
  if (filterSig !== prevFilterSig) {
    setPrevFilterSig(filterSig)
    if (viewerOpen) {
      setViewerOpen(false)
    }
  }

  const viewedItem = viewerIndex !== null ? filtered[viewerIndex] : null
  const activeViewedItemId = viewedItem
    ? view.itemId === viewedItem.id
      ? view.id
      : resolvePickedViewForItem(viewedItem)
    : 'front'
  const currentItem = useMemo(
    () => (viewedItem ? selectCostumeView(viewedItem, activeViewedItemId) : null),
    [viewedItem, activeViewedItemId]
  )

  const openViewer = (idx: number) => {
    const target = filtered[idx]
    if (target) {
      setView({ itemId: target.id, id: resolvePickedViewForItem(target) })
    }
    setViewerNav({ index: idx, dir: 1 })
    setViewerOpen(true)
  }

  const cardHandlersRef = useRef({
    pick: (item: CostumeItem) => handlePickCostume(item, true),
    open: openViewer,
  })
  useEffect(() => {
    cardHandlersRef.current = {
      pick: (item: CostumeItem) => handlePickCostume(item, true),
      open: openViewer,
    }
  })
  const handleCardTogglePick = useCallback((item: CostumeItem) => {
    cardHandlersRef.current.pick(item)
  }, [])
  const handleCardOpenViewer = useCallback((idx: number) => {
    cardHandlersRef.current.open(idx)
  }, [])

  const activeFilterCount =
    (styleTab !== 'all' ? 1 : 0) +
    (sourceFilter !== 'all' ? 1 : 0) +
    (activeCategory ? 1 : 0) +
    (activeTag !== 'all' ? 1 : 0) +
    (colorFilter ? 1 : 0)

  const hasActiveFilters = Boolean(activeFilterCount > 0 || query.trim())

  const similarCostumes = useMemo(
    () => (currentItem ? findSimilarCostumes(currentItem, filtered, 4) : []),
    [currentItem, filtered]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (!typing && viewerOpen && viewerIndex !== null && filtered.length) {
        if (viewerStageMode === 'zoom') return
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          if (filtered.length <= 1) return
          e.preventDefault()
          const dir: 1 | -1 = e.key === 'ArrowRight' ? 1 : -1
          setViewerNav({ index: (viewerIndex + dir + filtered.length) % filtered.length, dir })
          return
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && currentItem?.views?.length && currentItem.views.length > 1) {
          e.preventDefault()
          const delta = e.key === 'ArrowDown' ? 1 : -1
          const curId = currentItem.selectedView || currentItem.views[0].id
          const curIdx = Math.max(0, currentItem.views.findIndex((v) => v.id === curId))
          const nextView = currentItem.views[(curIdx + delta + currentItem.views.length) % currentItem.views.length]
          if (nextView) setView({ itemId: currentItem.id, id: nextView.id })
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
        !viewerOpen &&
        !hasOpenDialog
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
        return
      }

      if (
        (e.key === 'f' || e.key === 'F') &&
        libraryScope === 'public' &&
        !typing &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !viewerOpen &&
        !hasOpenDialog
      ) {
        e.preventDefault()
        setFilterTab('all')
        setFilterOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewerOpen, viewerIndex, viewerStageMode, filtered.length, currentItem, libraryScope])

  const resetFilters = () => {
    pendingQueryRef.current = ''
    setSearchInput('')
    setViewerOpen(false)
    void navigate({ search: isRedrawPick ? { pickFor: 'redraw' } : {}, replace: true })
    setShown(60)
  }

  const handlePickCostume = (item: (typeof costumes)[number], fromListing = false) => {
    if (isRedrawPick) {
      const baseLabel = item.服装名称 || item.分类 || '服装参考'
      const viewEntry =
        item.views && item.views.length > 1 && item.selectedView && item.selectedView !== 'front'
          ? item.views.find((v) => v.id === item.selectedView)
          : undefined
      applyLibraryRedrawSwap({
        kind: 'costume',
        itemId: redrawCostumeSwapSuffix(item),
        label: viewEntry ? `${baseLabel}·${viewEntry.label}` : baseLabel,
        url: referenceImageUrl(item.原图 || item.缩略图),
      })
      setViewerOpen(false)
      void navigate({ to: '/studio' })
      return
    }
    if (
      fromListing &&
      recipe.costume?.id === item.id &&
      (!item.views?.length || (recipe.costume.selectedView || 'front') === 'front')
    ) {
      toggleCostume(recipe.costume)
      return
    }
    toggleCostume(item)
  }

  const useInlineTagStrip = categoryOptions.length <= 1 && tagOptions.length > 0
  const activeColorPreset = colorFilter
    ? COSTUME_COLOR_PRESETS.find((c) => c.id === colorFilter)
    : undefined
  const showActiveTagChip =
    activeTag !== 'all' &&
    (!useInlineTagStrip || !tagOptions.slice(0, 16).some((t) => t.label === activeTag))

  return (
    <div className="space-y-5">
      {isRedrawPick && <RedrawPickBanner kind="costume" />}
      <LibraryPageHeader
        title="服装库"
        tabsLabel="风格板块"
        tabs={COSTUME_STYLE_TABS.map((tab) => ({
          id: tab.id,
          label: tab.label,
          count: styleCounts[tab.id],
          active: styleTab === tab.id,
          onClick: () => {
            updateSearch({
              style: tab.id === 'all' ? undefined : tab.id,
              source: undefined,
              category: undefined,
              tag: undefined,
            })
            setShown(60)
            setViewerOpen(false)
          },
        }))}
        searchValue={libraryScope === 'private' ? privateQuery : searchInput}
        searchPlaceholder={libraryScope === 'private' ? '搜索我的服装素材…' : '搜索款式、材质或颜色…'}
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
          colorOptions.length > 0 ? (
            <div
              role="group"
              aria-label="按色系筛选"
              className="no-scrollbar hidden max-w-full shrink-0 items-center gap-1.5 overflow-x-auto rounded-full border border-border bg-card/90 px-2.5 py-1.5 lg:inline-flex"
            >
              <span className="shrink-0 pr-0.5 text-xs text-muted-foreground">色系</span>
              {colorOptions.map((c) => {
                const active = colorFilter === c.id
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={`${c.label}（${c.count} 套）`}
                    aria-pressed={active}
                    title={`${c.label}（${c.count} 套）`}
                    onClick={() => {
                      setColorFilter(active ? undefined : c.id)
                      setShown(60)
                    }}
                    className={cn(
                      'relative inline-flex size-5.5 shrink-0 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 ease-[var(--ease-out)] hover:scale-110 active:scale-95',
                      active && 'ring-2 ring-foreground ring-offset-1 ring-offset-card dark:ring-[#E5A918]'
                    )}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        backgroundColor: c.swatch,
                        boxShadow: c.border ? `inset 0 0 0 1px ${c.border}` : undefined,
                      }}
                      className={cn(
                        'size-4 rounded-full',
                        !c.border && 'ring-1 ring-inset ring-black/15 dark:ring-white/25'
                      )}
                    />
                  </button>
                )
              })}
              {colorFilter && (
                <button
                  type="button"
                  aria-label="清除色系筛选"
                  title="清除色系筛选"
                  onClick={() => {
                    setColorFilter(undefined)
                    setShown(60)
                  }}
                  className="ml-0.5 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:bg-foreground hover:text-background"
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>
          ) : null
        }
      />

      {libraryScope === 'private' ? (
        <PrivateAssetLibraryPanel
          dimension="costume"
          isRedrawPick={isRedrawPick}
          searchQuery={privateQuery}
          desktopCols={desktopCols}
          onClearSearch={() => setPrivateQuery('')}
        />
      ) : (
      <>
      {/* 单行横向轻盈分类 / 标签胶囊（单一分类板块如中国历代直接展示朝代与性别标签） */}
      <HorizontalFilterStrip>
          {activeColorPreset && (
            <button
              type="button"
              onClick={() => {
                setColorFilter(undefined)
                setShown(60)
              }}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 lg:hidden dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]"
            >
              <span
                aria-hidden="true"
                style={{
                  backgroundColor: activeColorPreset.swatch,
                  boxShadow: activeColorPreset.border ? `inset 0 0 0 1px ${activeColorPreset.border}` : undefined,
                }}
                className="size-2.5 shrink-0 rounded-full"
              />
              <span>色系：{activeColorPreset.label}</span>
              <XIcon className="size-3" />
            </button>
          )}

          {sourceFilter !== 'all' && (
            <button
              type="button"
              onClick={() => {
                setSourceFilter('all')
                setShown(60)
              }}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]"
            >
              <span>来源：{allCostumeSources.find((s) => s.id === sourceFilter)?.label || sourceFilter}</span>
              <XIcon className="size-3" />
            </button>
          )}

          {showActiveTagChip && (
            <button
              type="button"
              onClick={() => {
                setTag('all')
                setShown(60)
              }}
              className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-foreground bg-foreground px-3.5 text-xs font-medium text-background transition-opacity hover:opacity-90 dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]"
            >
              <span>#{activeTag}</span>
              <XIcon className="size-3" />
            </button>
          )}

          {(sourceFilter !== 'all' || showActiveTagChip || Boolean(activeColorPreset)) && (
            <span
              aria-hidden="true"
              className={cn(
                'mx-0.5 h-4 w-px shrink-0 bg-border',
                sourceFilter === 'all' && !showActiveTagChip && activeColorPreset && 'lg:hidden'
              )}
            />
          )}

          {useInlineTagStrip ? (
            <>
              <button
                type="button"
                aria-pressed={activeTag === 'all'}
                onClick={() => {
                  updateSearch({ category: undefined, tag: undefined })
                  setShown(60)
                }}
                className={cn(
                  'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                  activeTag === 'all'
                    ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                    : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                )}
              >
                全部标签
              </button>

              {tagOptions.slice(0, 16).map((t) => {
                const isActive = activeTag === t.label
                return (
                  <button
                    key={t.label}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      updateSearch({ tag: isActive ? undefined : t.label })
                      setShown(60)
                    }}
                    className={cn(
                      'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                      isActive
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                        : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    {t.label}
                    <span className={cn('ml-1.5 font-mono text-xs tabular-nums', isActive ? 'opacity-80' : 'text-muted-foreground')}>
                      {t.count}
                    </span>
                  </button>
                )
              })}

              {tagOptions.length > 16 && (
                <button
                  type="button"
                  onClick={() => openFilterAt('tag')}
                  className="inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border border-dashed border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/40 hover:bg-muted"
                >
                  更多标签 ({tagOptions.length})
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                aria-pressed={activeCategory === ''}
                onClick={() => {
                  updateSearch({ category: undefined, tag: undefined })
                  setShown(60)
                }}
                className={cn(
                  'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs font-medium transition-colors',
                  activeCategory === ''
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
                      updateSearch({ category: isActive ? undefined : c.label, tag: undefined })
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
            </>
          )}
        </HorizontalFilterStrip>

      {/* 对齐架构网格：无黑底、无裁切 */}
      {filtered.length === 0 ? (
        <EmptyState
          title="没有找到匹配的服装"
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
        <div className={galleryGridClassName(desktopCols)}>
          {filtered.slice(0, shown).map((item, idx) => {
            const hasMultiViews = Boolean(item.views && item.views.length > 1)
            let isCardPicked = false
            let secondaryPickedLabel: string | undefined
            if (isRedrawPick) {
              isCardPicked = activeRedrawCostumeId === `lib_swap_costume_${item.id}`
              if (!isCardPicked && hasMultiViews) {
                const prefix = `lib_swap_costume_${item.id}__view_`
                if (activeRedrawCostumeId?.startsWith(prefix)) {
                  const viewId = activeRedrawCostumeId.slice(prefix.length)
                  const viewLabel = item.views?.find((v) => v.id === viewId)?.label || viewId
                  secondaryPickedLabel = `已选·${viewLabel}`
                }
              }
            } else if (recipe.costume?.id === item.id) {
              const pickedView = recipe.costume.selectedView || 'front'
              if (!hasMultiViews || pickedView === 'front') {
                isCardPicked = true
              } else {
                const viewLabel = item.views?.find((v) => v.id === pickedView)?.label || pickedView
                secondaryPickedLabel = `已选·${viewLabel}`
              }
            }
            return (
              <FashionCard
                key={item.id}
                item={item}
                index={idx % 60}
                listIndex={idx}
                aspect={styleTab === 'historical' ? '3/4' : '2/3'}
                pickMode={isRedrawPick ? 'redraw' : 'recipe'}
                picked={isCardPicked}
                secondaryPickedLabel={secondaryPickedLabel}
                eager={idx < 6}
                onTogglePick={handleCardTogglePick}
                onOpenViewer={handleCardOpenViewer}
              />
            )
          })}
        </div>
      )}

      <InfiniteScrollSentinel
        shown={shown}
        total={filtered.length}
        unitLabel="套服装"
        onLoadMore={() => setShown((s) => s + 60)}
      />

      {/* 底部轻盈画册版底来源说明（按当前板块与来源筛选动态收拢，避免无关来源堆砌） */}
      <footer className="space-y-1 border-t border-border/75 pt-4 text-xs text-muted-foreground">
        {(sourceFilter !== 'all'
          ? allCostumeSources.filter((s) => s.id === sourceFilter)
          : sourceOptions.length > 1
            ? sourceOptions.filter((s) => s.id !== 'all')
            : allCostumeSources
        ).map((entry) => (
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
            ：{entry.notice || '外部公开服装参考素材。'}
          </p>
        ))}
      </footer>

      <CostumeFilterModal
        open={filterOpen}
        onOpenChange={setFilterOpen}
        activeTab={filterTab}
        onActiveTabChange={setFilterTab}
        styleTab={styleTab}
        onSelectStyle={(next) => {
          updateSearch({
            style: next === 'all' ? undefined : next,
            source: undefined,
            category: undefined,
            tag: undefined,
          })
          setShown(60)
        }}
        sourceFilter={sourceFilter}
        onSelectSource={(next) => {
          updateSearch({
            source: next === 'all' ? undefined : next,
            category: undefined,
            tag: undefined,
          })
          setShown(60)
        }}
        category={activeCategory}
        onSelectCategory={(next) => {
          updateSearch({
            category: next || undefined,
            tag: undefined,
          })
          setShown(60)
        }}
        tag={activeTag}
        onSelectTag={(next) => {
          setTag(next)
          setShown(60)
        }}
        colorFilter={colorFilter}
        onSelectColor={(next) => {
          setColorFilter(next)
          setShown(60)
        }}
        styleCounts={styleCounts}
        sourceOptions={sourceOptions}
        categoryOptions={categoryOptions}
        tagOptions={tagOptions}
        colorOptions={colorOptions}
        resultCount={filtered.length}
        hasSearchQuery={Boolean(query.trim())}
        onReset={resetFilters}
      />

      {currentItem && viewerIndex !== null && (
        <CostumeDetailModal
          open={viewerOpen}
          onOpenChange={(o) => {
            setViewerOpen(o)
            if (!o) setViewerStageMode('frame')
          }}
          stageMode={viewerStageMode}
          onStageModeChange={setViewerStageMode}
          item={currentItem}
          activeTag={activeTag !== 'all' ? activeTag : undefined}
          isRedrawPick={isRedrawPick}
          picked={
            isRedrawPick
              ? activeRedrawCostumeId === `lib_swap_costume_${redrawCostumeSwapSuffix(currentItem)}`
              : recipe.costume?.id === currentItem.id &&
                (!currentItem.views?.length ||
                  (recipe.costume.selectedView || 'front') === (currentItem.selectedView || 'front'))
          }
          onTogglePick={() => handlePickCostume(currentItem)}
          onSelectTag={(t) => {
            setTag(t)
            setShown(60)
          }}
          selectedViewId={currentItem.selectedView || 'front'}
          onSelectView={(nextId) => setView({ itemId: currentItem.id, id: nextId })}
          similarItems={similarCostumes}
          onSelectSimilar={(nextIdx) =>
            setViewerNav({ index: nextIdx, dir: nextIdx >= viewerIndex ? 1 : -1 })
          }
          onGoStudio={() => {
            setViewerOpen(false)
            void navigate({ to: '/studio', search: { mode: 'recipe' } })
          }}
          onRedrawInStudio={() => {
            const baseLabel = currentItem.服装名称 || currentItem.分类 || '服装参考'
            const viewEntry = currentItem.selectedView
              ? currentItem.views?.find((v) => v.id === currentItem.selectedView)
              : undefined
            applyLibraryRedrawSwap({
              kind: 'costume',
              itemId: redrawCostumeSwapSuffix(currentItem),
              label: viewEntry ? `${baseLabel}·${viewEntry.label}` : baseLabel,
              url: referenceImageUrl(currentItem.原图 || currentItem.缩略图),
            })
            setViewerOpen(false)
            void navigate({ to: '/studio', search: { mode: 'edit' } })
          }}
          currentIndex={viewerIndex}
          totalCount={filtered.length}
          direction={viewerNav.dir}
          onPrev={() => setViewerNav({ index: (viewerIndex - 1 + filtered.length) % filtered.length, dir: -1 })}
          onNext={() => setViewerNav({ index: (viewerIndex + 1) % filtered.length, dir: 1 })}
        />
      )}
      </>
      )}
      <ScrollToTopButton />
    </div>
  )
}
