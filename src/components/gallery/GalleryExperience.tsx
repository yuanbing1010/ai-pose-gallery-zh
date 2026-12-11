import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  type InfiniteData,
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  ImagesIcon,
  LoaderCircleIcon,
  SearchIcon,
  ShuffleIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { GalleryDensityControl } from '@/components/common/GalleryDensityControl'
import { HorizontalFilterStrip } from '@/components/common/HorizontalFilterStrip'
import { ImageViewer } from '@/components/common/ImageViewer'
import { ScrollToTopButton } from '@/components/common/ScrollToTopButton'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
import { GalleryDetailDialog } from '@/components/gallery/GalleryDetailDialog'
import { GalleryMasonryCard } from '@/components/gallery/GalleryMasonryCard'
import { GalleryMineSection } from '@/components/gallery/GalleryMineSection'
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
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import {
  deleteMyGalleryItemApi,
  fetchGalleryItemDetailApi,
  fetchMyGalleryBookmarksApi,
  fetchMyGalleryItemsApi,
  fetchPublicGalleryItemsApi,
  toggleGalleryBookmarkApi,
  toggleGalleryLikeApi,
  withdrawMyGalleryItemApi,
} from '@/lib/apiClient'
import { useGalleryDesktopCols } from '@/lib/galleryDensity'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { GALLERY_CATEGORIES } from '../../../shared/studio'
import type { GallerySearchParams } from '@/routes/gallery'
import type {
  GalleryCreationKind,
  GalleryItemDTO,
  GalleryListResponse,
  GallerySortOrder,
} from '@/types/gallery'
import {
  ASPECT_OPTIONS,
  cleanGalleryTitle,
  computeGalleryCols,
  distributeMasonryCols,
  flattenGalleryPages,
  GALLERY_PAGE_SIZE,
  KIND_OPTIONS,
  MINE_PAGE_SIZE,
  resolveGalleryRemixStudioMode,
  SORT_OPTIONS,
  type GalleryMainTab,
  type GalleryRemixOptions,
} from './galleryUtils'

const SKELETON_RATIOS = [
  '3 / 4',
  '1 / 1',
  '9 / 16',
  '4 / 3',
  '4 / 5',
  '3 / 4',
  '1 / 1',
  '3 / 4',
  '9 / 16',
  '4 / 5',
  '3 / 4',
  '4 / 3',
] as const

const SHUFFLE_BUCKET_MS = 2 * 60 * 60 * 1000

/** 按 2 小时分桶生成初始种子，避免每次进页随机击穿浏览器与 CDN 边缘缓存；点「换一批」仍真随机 */
function getInitialShuffleSeed(): number {
  return (Math.floor(Date.now() / SHUFFLE_BUCKET_MS) % 2_000_000_000) + 1
}

export function GalleryExperience() {
  const navigate = useNavigate({ from: '/gallery' })
  const search = useSearch({ from: '/gallery' })
  const queryClient = useQueryClient()
  const { user } = useStudioShallow((s) => ({
    user: s.user,
  }))
  const { openAuthModal, applyGalleryRemix, setStudioMode } = useStudioActions()

  const mainTab: GalleryMainTab =
    search.tab === 'bookmarks' || search.tab === 'submissions' ? search.tab : 'public'

  const updateGallerySearch = (patch: {
    tab?: GalleryMainTab
    kind?: 'all' | GalleryCreationKind
    category?: string
    sort?: GallerySortOrder
    aspect?: string
    q?: string
    item?: string
  }) => {
    void navigate({
      to: '/gallery',
      search: (prev): GallerySearchParams => {
        const next: GallerySearchParams = { ...prev }
        if ('tab' in patch) {
          if (patch.tab === 'bookmarks' || patch.tab === 'submissions') next.tab = patch.tab
          else delete next.tab
        }
        if ('kind' in patch) {
          if (
            patch.kind === 't2i' ||
            patch.kind === 'i2i_redraw' ||
            patch.kind === 'recipe' ||
            patch.kind === 'visual_ref'
          ) {
            next.kind = patch.kind
          } else {
            delete next.kind
          }
        }
        if ('category' in patch) {
          if (patch.category && patch.category !== '全部') next.category = patch.category
          else delete next.category
        }
        if ('sort' in patch) {
          if (patch.sort && patch.sort !== 'featured') next.sort = patch.sort
          else delete next.sort
        }
        if ('aspect' in patch) {
          if (
            patch.aspect &&
            patch.aspect !== 'all' &&
            ['3:4', '9:16', '1:1', '4:3', '16:9'].includes(patch.aspect)
          ) {
            next.aspect = patch.aspect as GallerySearchParams['aspect']
          } else {
            delete next.aspect
          }
        }
        if ('q' in patch) {
          const clean = (patch.q || '').trim()
          if (clean) next.q = clean
          else delete next.q
        }
        if ('item' in patch) {
          if (patch.item) next.item = patch.item
          else delete next.item
        }
        return next
      },
      replace: true,
    })
  }

  const scrollGalleryToTop = () => {
    if (typeof window !== 'undefined' && window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotionNow() ? 'auto' : 'smooth' })
    }
  }

  const setMainTab = (next: GalleryMainTab) => updateGallerySearch({ tab: next })
  const setKindFilter = (next: 'all' | GalleryCreationKind) => {
    updateGallerySearch({ kind: next })
    scrollGalleryToTop()
  }
  const setCategoryFilter = (next: string) => {
    updateGallerySearch({ category: next })
    scrollGalleryToTop()
  }
  const setSortOrder = (next: GallerySortOrder) => {
    updateGallerySearch({ sort: next })
    scrollGalleryToTop()
  }
  const setAspectFilter = (next: string) => {
    updateGallerySearch({ aspect: next })
    scrollGalleryToTop()
  }
  const setSearchQuery = (next: string) => {
    pendingQueryRef.current = next.trim()
    updateGallerySearch({ q: next })
    scrollGalleryToTop()
  }

  // 灵感画廊筛选状态（与 URL 查询参数双向同步）
  const kindFilter: 'all' | GalleryCreationKind = search.kind ?? 'all'
  const categoryFilter: string = search.category ?? '全部'
  const sortOrder: GallerySortOrder = search.sort ?? 'featured'
  const aspectFilter: string = search.aspect ?? 'all'
  const searchQuery: string = search.q ?? ''
  const [searchInput, setSearchInput] = useState(searchQuery)
  const [prevUrlQuery, setPrevUrlQuery] = useState(searchQuery)
  const pendingQueryRef = useRef<string | null>(null)
  if (searchQuery !== prevUrlQuery) {
    setPrevUrlQuery(searchQuery)
    setSearchInput(searchQuery)
  }
  useEffect(() => {
    pendingQueryRef.current = null
  }, [searchQuery])

  const [density, setDensity] = useGalleryDesktopCols()
  const [shuffleSeed, setShuffleSeed] = useState(getInitialShuffleSeed)
  const [publicMasonryColCount, setPublicMasonryColCount] = useState(() =>
    computeGalleryCols(typeof window === 'undefined' ? 1280 : window.innerWidth, density)
  )
  const loadMoreRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // 弹窗与交互状态
  const [activeItemSnapshot, setActiveItemSnapshot] = useState<GalleryItemDTO | null>(null)
  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const [busyMineId, setBusyMineId] = useState<string | null>(null)
  const [pendingMineAction, setPendingMineAction] = useState<{
    type: 'withdraw' | 'delete'
    item: GalleryItemDTO
  } | null>(null)
  const [prevGalleryUserId, setPrevGalleryUserId] = useState<string | null>(user?.id ?? null)
  if ((user?.id ?? null) !== prevGalleryUserId) {
    setPrevGalleryUserId(user?.id ?? null)
    setActiveItemSnapshot(null)
    setZoomUrl(null)
    setPendingMineAction(null)
  }
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false)
  const [interactionPendingIds, setInteractionPendingIds] = useState<Record<string, boolean>>({})

  const rerollShuffle = () => {
    playBrassDialTick()
    setShuffleSeed(Math.floor(Math.random() * 2_000_000_000) + 1)
    scrollGalleryToTop()
  }

  const syncDebouncedSearch = useEffectEvent((trimmed: string) => {
    pendingQueryRef.current = trimmed
    updateGallerySearch({ q: trimmed })
  })

  useEffect(() => {
    const trimmed = searchInput.trim()
    if (pendingQueryRef.current !== null && trimmed === pendingQueryRef.current) {
      if (trimmed === searchQuery) pendingQueryRef.current = null
      return
    }
    if (trimmed === searchQuery) return
    const timer = window.setTimeout(() => syncDebouncedSearch(trimmed), trimmed ? 280 : 0)
    return () => window.clearTimeout(timer)
  }, [searchInput, searchQuery])

  const handleShortcutPublic = useEffectEvent((action: 'search' | 'filter') => {
    updateGallerySearch({ tab: 'public' })
    if (action === 'search') {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    } else {
      setFilterPopoverOpen((prev) => !prev)
    }
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      if (isEditable || e.metaKey || e.ctrlKey || e.altKey) return
      if (document.querySelector('[data-slot="dialog-content"], [data-slot="alert-dialog-content"]')) return
      if (e.key === '/') {
        e.preventDefault()
        handleShortcutPublic('search')
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault()
        handleShortcutPublic('filter')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const publicQuery = useInfiniteQuery({
    queryKey: [
      'gallery-public',
      user?.id ?? 'anon',
      kindFilter,
      categoryFilter,
      sortOrder,
      aspectFilter,
      searchQuery,
      sortOrder === 'featured' ? shuffleSeed : 0,
    ],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchPublicGalleryItemsApi({
        kind: kindFilter,
        category: categoryFilter,
        sort: sortOrder,
        aspectRatio: aspectFilter,
        q: searchQuery,
        seed: sortOrder === 'featured' ? shuffleSeed : undefined,
        limit: GALLERY_PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0)
      if (lastPage.items.length === 0) return undefined
      if (typeof lastPage.hasMore === 'boolean') {
        return lastPage.hasMore ? loaded : undefined
      }
      if (loaded >= lastPage.total) return undefined
      return loaded
    },
    placeholderData: keepPreviousData,
    staleTime: 25_000,
  })

  const mineQuery = useInfiniteQuery({
    queryKey: ['gallery-mine', user?.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchMyGalleryItemsApi(MINE_PAGE_SIZE, pageParam),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0)
      if (lastPage.items.length === 0 || loaded >= lastPage.total) return undefined
      return loaded
    },
    enabled: Boolean(user) && mainTab === 'submissions',
    staleTime: 20_000,
  })

  const bookmarksQuery = useInfiniteQuery({
    queryKey: ['gallery-bookmarks', user?.id],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => fetchMyGalleryBookmarksApi(MINE_PAGE_SIZE, pageParam),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0)
      if (lastPage.items.length === 0 || loaded >= lastPage.total) return undefined
      return loaded
    },
    enabled: Boolean(user) && mainTab === 'bookmarks',
    staleTime: 20_000,
  })

  const publicItems = useMemo(
    () => flattenGalleryPages(publicQuery.data?.pages),
    [publicQuery.data?.pages]
  )
  const mySubmissions = useMemo(
    () => flattenGalleryPages(mineQuery.data?.pages),
    [mineQuery.data?.pages]
  )
  const myBookmarks = useMemo(
    () => flattenGalleryPages(bookmarksQuery.data?.pages),
    [bookmarksQuery.data?.pages]
  )
  const publicTotal = publicQuery.data?.pages[0]?.total ?? 0
  const mySubmissionsTotal = mineQuery.data?.pages[0]?.total
  const myBookmarksTotal = bookmarksQuery.data?.pages[0]?.total
  const hasMorePublic = Boolean(publicQuery.hasNextPage)
  const isFetchingMorePublic = publicQuery.isFetchingNextPage

  const urlItemId = search.item ?? null
  const localMatchedItem = useMemo(() => {
    if (!urlItemId) return null
    return (
      publicItems.find((it) => it.id === urlItemId) ??
      mySubmissions.find((it) => it.id === urlItemId) ??
      myBookmarks.find((it) => it.id === urlItemId) ??
      null
    )
  }, [urlItemId, publicItems, mySubmissions, myBookmarks])

  const deepLinkItemQuery = useQuery({
    queryKey: ['gallery-item-detail', urlItemId, user?.id ?? 'anon'],
    queryFn: () => fetchGalleryItemDetailApi(urlItemId!),
    enabled: Boolean(urlItemId && activeItemSnapshot?.id !== urlItemId && !localMatchedItem),
    retry: false,
    staleTime: 30_000,
  })

  const activeItem: GalleryItemDTO | null = urlItemId
    ? activeItemSnapshot?.id === urlItemId
      ? activeItemSnapshot
      : localMatchedItem ?? deepLinkItemQuery.data?.item ?? null
    : null

  const handleDeepLinkMissing = useEffectEvent((msg: string) => {
    toast.error(msg)
    updateGallerySearch({ item: undefined })
  })

  useEffect(() => {
    if (!urlItemId || !deepLinkItemQuery.isError) return
    const msg =
      deepLinkItemQuery.error instanceof Error
        ? deepLinkItemQuery.error.message
        : '该作品不存在或已下架'
    handleDeepLinkMissing(msg)
  }, [urlItemId, deepLinkItemQuery.isError, deepLinkItemQuery.error])

  const triggerLoadNextPage = useEffectEvent(() => {
    if (mainTab === 'public') {
      if (publicQuery.hasNextPage && !publicQuery.isFetchingNextPage) {
        void publicQuery.fetchNextPage()
      }
    } else if (mainTab === 'bookmarks') {
      if (bookmarksQuery.hasNextPage && !bookmarksQuery.isFetchingNextPage) {
        void bookmarksQuery.fetchNextPage()
      }
    } else if (mineQuery.hasNextPage && !mineQuery.isFetchingNextPage) {
      void mineQuery.fetchNextPage()
    }
  })

  useEffect(() => {
    const syncCols = () => {
      const next = computeGalleryCols(window.innerWidth, density)
      setPublicMasonryColCount((prev) => (prev === next ? prev : next))
    }
    syncCols()
    window.addEventListener('resize', syncCols, { passive: true })
    return () => window.removeEventListener('resize', syncCols)
  }, [density])

  useEffect(() => {
    if (mainTab !== 'public' || !hasMorePublic) return
    const el = loadMoreRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          triggerLoadNextPage()
        }
      },
      { rootMargin: '640px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [mainTab, hasMorePublic, publicItems.length])

  // 详情弹窗连续浏览序列（靠近末尾自动预拉下一页）
  const browseList =
    mainTab === 'public'
      ? publicItems
      : mainTab === 'bookmarks'
        ? myBookmarks
        : mySubmissions
  const activeBrowseIndex = activeItem
    ? browseList.findIndex((it) => it.id === activeItem.id)
    : -1
  const prevBrowseItem = activeBrowseIndex > 0 ? browseList[activeBrowseIndex - 1] : null
  const nextBrowseItem =
    activeBrowseIndex >= 0 && activeBrowseIndex < browseList.length - 1
      ? browseList[activeBrowseIndex + 1]
      : null
  const browsePositionLabel =
    activeBrowseIndex >= 0 ? `${activeBrowseIndex + 1} / ${browseList.length}` : undefined

  const hasMoreActiveTab =
    mainTab === 'public'
      ? hasMorePublic
      : mainTab === 'bookmarks'
        ? Boolean(bookmarksQuery.hasNextPage)
        : Boolean(mineQuery.hasNextPage)

  useEffect(() => {
    if (
      activeBrowseIndex >= 0 &&
      activeBrowseIndex >= browseList.length - 3 &&
      hasMoreActiveTab
    ) {
      triggerLoadNextPage()
    }
  }, [mainTab, activeBrowseIndex, browseList.length, hasMoreActiveTab])

  const distributedPublicCols = useMemo(
    () => distributeMasonryCols(publicItems, publicMasonryColCount),
    [publicItems, publicMasonryColCount]
  )
  const distributedBookmarkCols = useMemo(
    () => distributeMasonryCols(myBookmarks, publicMasonryColCount),
    [myBookmarks, publicMasonryColCount]
  )

  const popoverFilterCount =
    (kindFilter !== 'all' ? 1 : 0) +
    (sortOrder !== 'featured' ? 1 : 0) +
    (aspectFilter !== 'all' ? 1 : 0)
  const hasAnyFilter = categoryFilter !== '全部' || popoverFilterCount > 0 || Boolean(searchQuery)

  const activeKindLabel = KIND_OPTIONS.find((opt) => opt.value === kindFilter)?.label
  const activeSortLabel = SORT_OPTIONS.find((opt) => opt.value === sortOrder)?.label

  const patchItemAcrossCaches = (itemId: string, patch: Partial<GalleryItemDTO>) => {
    setActiveItemSnapshot((curr) => (curr && curr.id === itemId ? { ...curr, ...patch } : curr))
    for (const key of [['gallery-public'], ['gallery-bookmarks'], ['gallery-mine']] as const) {
      queryClient.setQueriesData<InfiniteData<GalleryListResponse>>(
        { queryKey: key },
        (old) =>
          old
            ? {
                ...old,
                pages: old.pages.map((page) => ({
                  ...page,
                  items: page.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
                })),
              }
            : old
      )
    }
    queryClient.setQueriesData<{ item: GalleryItemDTO }>(
      { queryKey: ['gallery-item-detail', itemId] },
      (old) => (old ? { item: { ...old.item, ...patch } } : old)
    )
  }

  const handleToggleLike = async (item: GalleryItemDTO) => {
    if (!user) {
      toast.info('登录后即可点赞心仪作品')
      openAuthModal('login')
      return
    }
    if (interactionPendingIds[`like:${item.id}`]) return
    const prevLiked = Boolean(item.likedByMe)
    const prevCount = item.likeCount
    const nextLiked = !prevLiked
    const nextCount = Math.max(0, prevCount + (nextLiked ? 1 : -1))

    setInteractionPendingIds((p) => ({ ...p, [`like:${item.id}`]: true }))
    playInkStamp()
    patchItemAcrossCaches(item.id, { likedByMe: nextLiked, likeCount: nextCount })

    try {
      const res = await toggleGalleryLikeApi(item.id)
      patchItemAcrossCaches(item.id, { likedByMe: res.liked, likeCount: res.likeCount })
    } catch (err) {
      patchItemAcrossCaches(item.id, { likedByMe: prevLiked, likeCount: prevCount })
      toast.error(err instanceof Error ? err.message : '点赞失败')
    } finally {
      setInteractionPendingIds((p) => {
        const copy = { ...p }
        delete copy[`like:${item.id}`]
        return copy
      })
    }
  }

  const handleToggleBookmark = async (item: GalleryItemDTO) => {
    if (!user) {
      toast.info('登录后即可收藏作品')
      openAuthModal('login')
      return
    }
    if (interactionPendingIds[`bm:${item.id}`]) return
    const prevSaved = Boolean(item.bookmarkedByMe)
    const prevCount = item.bookmarkCount
    const nextSaved = !prevSaved
    const nextCount = Math.max(0, prevCount + (nextSaved ? 1 : -1))

    setInteractionPendingIds((p) => ({ ...p, [`bm:${item.id}`]: true }))
    playInkStamp()
    patchItemAcrossCaches(item.id, { bookmarkedByMe: nextSaved, bookmarkCount: nextCount })

    try {
      const res = await toggleGalleryBookmarkApi(item.id)
      patchItemAcrossCaches(item.id, {
        bookmarkedByMe: res.bookmarked,
        bookmarkCount: res.bookmarkCount,
      })
      void queryClient.invalidateQueries({ queryKey: ['gallery-bookmarks'] })
      if (res.bookmarked) toast.success('已加入收藏')
    } catch (err) {
      patchItemAcrossCaches(item.id, { bookmarkedByMe: prevSaved, bookmarkCount: prevCount })
      toast.error(err instanceof Error ? err.message : '收藏失败')
    } finally {
      setInteractionPendingIds((p) => {
        const copy = { ...p }
        delete copy[`bm:${item.id}`]
        return copy
      })
    }
  }

  const handleOpenDetail = (item: GalleryItemDTO) => {
    setActiveItemSnapshot(item)
    updateGallerySearch({ item: item.id })
  }

  const handleCloseDetail = () => {
    setActiveItemSnapshot(null)
    if (search.item) updateGallerySearch({ item: undefined })
  }

  const handleRemix = (item: GalleryItemDTO, options?: GalleryRemixOptions) => {
    applyGalleryRemix(item, options)
    setActiveItemSnapshot(null)
    const nextMode = resolveGalleryRemixStudioMode(item, options)
    void navigate({ to: '/studio', search: { mode: nextMode } })
  }

  const handleSaveToCast = (item: GalleryItemDTO) => {
    setActiveItemSnapshot(null)
    void navigate({
      to: '/cast',
      search: {
        forge: 'image',
        proto: item.imageUrl,
        protoTitle: cleanGalleryTitle(item.title),
      },
    })
  }

  const cardHandlersRef = useRef({
    openDetail: handleOpenDetail,
    toggleLike: handleToggleLike,
    toggleBookmark: handleToggleBookmark,
    remix: handleRemix,
  })
  useEffect(() => {
    cardHandlersRef.current = {
      openDetail: handleOpenDetail,
      toggleLike: handleToggleLike,
      toggleBookmark: handleToggleBookmark,
      remix: handleRemix,
    }
  })
  const stableOpenDetail = useCallback((item: GalleryItemDTO) => {
    cardHandlersRef.current.openDetail(item)
  }, [])
  const stableToggleLike = useCallback((item: GalleryItemDTO) => {
    void cardHandlersRef.current.toggleLike(item)
  }, [])
  const stableToggleBookmark = useCallback((item: GalleryItemDTO) => {
    void cardHandlersRef.current.toggleBookmark(item)
  }, [])
  const stableRemix = useCallback((item: GalleryItemDTO, options?: GalleryRemixOptions) => {
    cardHandlersRef.current.remix(item, options)
  }, [])

  const handleWithdraw = async (item: GalleryItemDTO): Promise<boolean> => {
    setBusyMineId(item.id)
    try {
      await withdrawMyGalleryItemApi(item.id)
      toast.success(item.status === 'pending' ? '已撤回投稿审核' : '已撤回公开展示')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['gallery-mine'] }),
        queryClient.invalidateQueries({ queryKey: ['gallery-public'] }),
      ])
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '撤回失败')
      return false
    } finally {
      setBusyMineId(null)
    }
  }

  const handleDeleteSubmission = async (item: GalleryItemDTO): Promise<boolean> => {
    setBusyMineId(item.id)
    try {
      await deleteMyGalleryItemApi(item.id)
      toast.success('已删除投稿记录')
      if (activeItem?.id === item.id) handleCloseDetail()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['gallery-mine'] }),
        queryClient.invalidateQueries({ queryKey: ['gallery-public'] }),
      ])
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
      return false
    } finally {
      setBusyMineId(null)
    }
  }

  const resetAllFilters = () => {
    pendingQueryRef.current = ''
    setSearchInput('')
    updateGallerySearch({
      kind: 'all',
      category: '全部',
      sort: 'featured',
      aspect: 'all',
      q: '',
    })
    scrollGalleryToTop()
  }

  const renderFilterPopover = () => (
    <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
            popoverFilterCount > 0
              ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
              : 'border-border/80 bg-card/90 text-foreground hover:border-foreground/35'
          )}
        >
          <SlidersHorizontalIcon className="size-3.5" />
          <span>筛选</span>
          {popoverFilterCount > 0 && <span className="font-mono text-xs">{popoverFilterCount}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-72 space-y-4 rounded-2xl border border-border bg-popover p-4 shadow-2xl"
      >
        <div className="space-y-2">
          <div className="text-xs font-semibold text-muted-foreground">作品类型</div>
          <div className="flex flex-wrap gap-1.5">
            {KIND_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  if (kindFilter !== opt.value) {
                    playBrassDialTick()
                    setKindFilter(opt.value)
                  }
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-full px-3 text-xs font-medium transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                  kindFilter === opt.value
                    ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                    : 'bg-muted text-foreground hover:bg-accent'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-muted-foreground">排序方式</div>
          <div className="flex flex-wrap gap-1.5">
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  if (opt.value === 'featured' && sortOrder === 'featured') {
                    rerollShuffle()
                  } else {
                    playBrassDialTick()
                    setSortOrder(opt.value)
                  }
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-full px-3 text-xs font-medium transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                  sortOrder === opt.value
                    ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                    : 'bg-muted text-foreground hover:bg-accent'
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-semibold text-muted-foreground">画幅比例</div>
          <div className="flex flex-wrap gap-1.5">
            {ASPECT_OPTIONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  playBrassDialTick()
                  setAspectFilter(r)
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-full px-2.5 text-xs font-medium transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                  r !== 'all' && 'font-mono',
                  aspectFilter === r
                    ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                    : 'bg-muted text-foreground hover:bg-accent'
                )}
              >
                {r === 'all' ? '全部比例' : r}
              </button>
            ))}
          </div>
        </div>

        {popoverFilterCount > 0 && (
          <button
            type="button"
            onClick={() => {
              updateGallerySearch({ kind: 'all', sort: 'featured', aspect: 'all' })
              scrollGalleryToTop()
            }}
            className="w-full cursor-pointer border-t border-border pt-2.5 text-center text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            重置筛选
          </button>
        )}
      </PopoverContent>
    </Popover>
  )

  return (
    <div className="flex w-full flex-col">
      {/* ==================== 精炼单行页头（左标右切换，首屏直达瀑布流） ==================== */}
      <header className="relative w-full border-b border-border/75 py-3.5 sm:py-4">
        <div className="mx-auto flex w-full max-w-[1476px] flex-wrap items-center justify-between gap-3 px-3 sm:px-5 lg:px-7">
          <div className="flex items-center gap-3">
            <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
              <EditorialTextEffect text="画廊" stagger={0.04} />
            </h1>
            {(() => {
              const activeTotal =
                mainTab === 'public'
                  ? publicTotal
                  : mainTab === 'bookmarks'
                    ? (myBookmarksTotal ?? 0)
                    : (mySubmissionsTotal ?? 0)
              if (activeTotal <= 0) return null
              return (
                <span className="ed-oval-stamp text-[#855B00] dark:text-[#F5C443]">
                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                  <span>{activeTotal.toLocaleString('zh-CN')} 件</span>
                </span>
              )
            })()}
          </div>

          <SegmentedTabs
            items={[
              { id: 'public' as const, label: '广场' },
              { id: 'bookmarks' as const, label: '收藏' },
              { id: 'submissions' as const, label: '投稿' },
            ]}
            value={mainTab}
            onChange={setMainTab}
            layoutId="gallery-main-tab-pill"
            ariaLabel="画廊分区"
            foley="switch"
          />
        </div>
      </header>

      {/* ==================== 主体内容 ==================== */}
      {mainTab === 'public' ? (
        <>
          {/* 通栏吸顶工具栏：分类 + 搜索 + 换一批 + 筛选 + 列数（无缝贴合顶栏底部，滚动不夹缝露图） */}
          <div className="w-full border-b border-border/60 bg-background/94 backdrop-blur-md lg:sticky lg:top-[68px] lg:z-20">
            <div className="mx-auto flex w-full max-w-[1476px] flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5 lg:px-7 lg:pt-3.5 lg:pb-3">
              <HorizontalFilterStrip className="min-w-0 sm:flex-1">
                {(['全部', ...GALLERY_CATEGORIES] as const).map((cat) => {
                  const active = categoryFilter === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        if (!active) {
                          playBrassDialTick()
                          setCategoryFilter(cat)
                        }
                      }}
                      className={cn(
                        'inline-flex h-8.5 shrink-0 cursor-pointer items-center rounded-full border px-3.5 text-xs whitespace-nowrap transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                        active
                          ? 'border-foreground bg-foreground font-semibold text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                          : 'border-border/80 bg-card/90 font-medium text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                      )}
                    >
                      {cat === '全部' ? '全部分类' : cat}
                    </button>
                  )
                })}
              </HorizontalFilterStrip>

              <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    setSearchQuery(searchInput.trim())
                  }}
                  className="relative flex min-w-0 flex-1 items-center sm:flex-initial"
                >
                  <SearchIcon className="pointer-events-none absolute left-3 z-10 size-3.5 text-muted-foreground" />
                  <Input
                    ref={searchInputRef}
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        if (searchInput || searchQuery) {
                          setSearchInput('')
                          setSearchQuery('')
                        } else {
                          e.currentTarget.blur()
                        }
                      }
                    }}
                    placeholder="搜索作品或作者…"
                    className="h-9 w-full rounded-full border-border/80 bg-card/90 pr-7 pl-9 text-base shadow-none sm:w-52 sm:text-xs lg:w-60"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => {
                        setSearchInput('')
                        setSearchQuery('')
                      }}
                      className="absolute right-2.5 z-10 cursor-pointer text-muted-foreground hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  )}
                </form>

                {sortOrder === 'featured' && !searchQuery && (
                  <button
                    type="button"
                    title="换一批推荐"
                    aria-label="换一批"
                    onClick={rerollShuffle}
                    className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/90 px-3 text-xs font-medium text-foreground transition-[scale,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/35 active:scale-[0.96]"
                  >
                    <ShuffleIcon
                      className={cn(
                        'size-3.5 text-muted-foreground transition-transform duration-300',
                        publicQuery.isFetching && publicQuery.isPlaceholderData && 'animate-spin'
                      )}
                    />
                    <span className="hidden sm:inline">换一批</span>
                  </button>
                )}

                {renderFilterPopover()}

                <GalleryDensityControl
                  value={density}
                  onChange={(cols) => {
                    playBrassDialTick()
                    setDensity(cols)
                  }}
                />
              </div>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[1476px] space-y-4 px-3 pt-4 pb-28 sm:px-5 lg:px-7">

          {/* 当前生效的高级筛选胶囊（分类/搜索/类型/排序/画幅一目了然，可一键清除） */}
          {hasAnyFilter && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {categoryFilter !== '全部' && (
                <button
                  type="button"
                  onClick={() => setCategoryFilter('全部')}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-foreground transition-colors hover:bg-secondary"
                >
                  <span>分类：{categoryFilter}</span>
                  <XIcon className="size-3 text-muted-foreground" />
                </button>
              )}
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    pendingQueryRef.current = ''
                    setSearchInput('')
                    setSearchQuery('')
                  }}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-foreground transition-colors hover:bg-secondary"
                >
                  <span>搜索：{searchQuery}</span>
                  <XIcon className="size-3 text-muted-foreground" />
                </button>
              )}
              {kindFilter !== 'all' && activeKindLabel && (
                <button
                  type="button"
                  onClick={() => setKindFilter('all')}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-foreground transition-colors hover:bg-secondary"
                >
                  <span>类型：{activeKindLabel}</span>
                  <XIcon className="size-3 text-muted-foreground" />
                </button>
              )}
              {sortOrder !== 'featured' && activeSortLabel && (
                <button
                  type="button"
                  onClick={() => setSortOrder('featured')}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-foreground transition-colors hover:bg-secondary"
                >
                  <span>排序：{activeSortLabel}</span>
                  <XIcon className="size-3 text-muted-foreground" />
                </button>
              )}
              {aspectFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setAspectFilter('all')}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/70 px-2.5 text-foreground transition-colors hover:bg-secondary"
                >
                  <span>
                    比例：<span className="font-mono">{aspectFilter}</span>
                  </span>
                  <XIcon className="size-3 text-muted-foreground" />
                </button>
              )}
              <button
                type="button"
                onClick={resetAllFilters}
                className="ml-1 cursor-pointer text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                清空全部
              </button>
            </div>
          )}

          {/* 瀑布流主体 / 骨架屏 / 空态 / 错误态 */}
          {publicQuery.isError && publicItems.length === 0 ? (
            <EmptyState
              icon={ImagesIcon}
              title="画廊加载失败"
              description={
                publicQuery.error instanceof Error
                  ? publicQuery.error.message
                  : '网络连接异常，请稍后重试'
              }
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs"
                  onClick={() => void publicQuery.refetch()}
                >
                  重试
                </Button>
              }
            />
          ) : publicQuery.isLoading && publicItems.length === 0 ? (
            <div
              aria-label="加载画廊"
              className={cn('grid items-start', density === 5 ? 'gap-4' : 'gap-5')}
              style={{ gridTemplateColumns: `repeat(${publicMasonryColCount}, minmax(0, 1fr))` }}
            >
              {Array.from({ length: publicMasonryColCount }).map((_, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-col gap-5">
                  {[0, 1, 2].map((rowIdx) => {
                    const ratio =
                      SKELETON_RATIOS[(colIdx * 3 + rowIdx) % SKELETON_RATIOS.length]
                    return (
                      <div key={rowIdx} className="space-y-2">
                        <Skeleton
                          className="w-full rounded-[16px]"
                          style={{ aspectRatio: ratio }}
                        />
                        <div className="flex items-center justify-between gap-3 px-1">
                          <Skeleton className="h-3.5 w-3/5 rounded-full" />
                          <Skeleton className="h-3.5 w-12 rounded-full" />
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          ) : publicItems.length === 0 ? (
            <EmptyState
              icon={ImagesIcon}
              title={hasAnyFilter ? '没有符合当前筛选的作品' : '画廊暂未收录公开作品'}
              description={
                hasAnyFilter
                  ? '可以一键重置筛选条件，或去创作台生成新作品。'
                  : '当前画廊暂无公开作品，去创作台生成并分享第一件作品吧。'
              }
              action={
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {hasAnyFilter && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="rounded-full text-xs"
                      onClick={resetAllFilters}
                    >
                      重置筛选
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    className="skin-accent-btn rounded-full border-0 text-xs font-semibold"
                    onClick={() => {
                      setStudioMode('prompt')
                      void navigate({ to: '/studio' })
                    }}
                  >
                    <SparklesIcon className="size-3.5" />
                    <span>去创作台</span>
                  </Button>
                </div>
              }
            />
          ) : (
            <>
              <div
                className={cn(
                  'grid items-start transition-opacity duration-150',
                  density === 5 ? 'gap-4' : 'gap-5',
                  publicQuery.isPlaceholderData && 'opacity-65'
                )}
                style={{ gridTemplateColumns: `repeat(${publicMasonryColCount}, minmax(0, 1fr))` }}
              >
                {distributedPublicCols.map((col, colIdx) => (
                  <div key={colIdx} className="flex min-w-0 flex-col">
                    {col.map(({ item, idx }) => (
                      <GalleryMasonryCard
                        key={item.id}
                        item={item}
                        index={idx}
                        eager={idx < publicMasonryColCount * 2}
                        onOpenDetail={stableOpenDetail}
                        onToggleLike={stableToggleLike}
                        onToggleBookmark={stableToggleBookmark}
                        onRemix={stableRemix}
                      />
                    ))}
                  </div>
                ))}
              </div>

              <div ref={loadMoreRef} className="flex min-h-10 items-center justify-center pt-2">
                {isFetchingMorePublic ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                    <span>加载更多作品…</span>
                  </div>
                ) : publicQuery.isFetchNextPageError ? (
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>加载更多作品失败</span>
                    <button
                      type="button"
                      onClick={() => void publicQuery.fetchNextPage()}
                      className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border bg-card px-3 font-semibold text-foreground hover:bg-secondary"
                    >
                      重试加载
                    </button>
                  </div>
                ) : !hasMorePublic && publicItems.length > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    已浏览全部 <span className="font-mono tabular-nums">{publicTotal.toLocaleString('zh-CN')}</span> 件作品
                  </span>
                ) : null}
              </div>
            </>
          )}
          </div>
        </>
      ) : (
        <GalleryMineSection
          user={user}
          activeTab={mainTab}
          myBookmarks={myBookmarks}
          myBookmarksTotal={myBookmarksTotal}
          distributedBookmarkCols={distributedBookmarkCols}
          masonryColCount={publicMasonryColCount}
          density={density}
          bookmarksLoading={bookmarksQuery.isLoading}
          bookmarksError={bookmarksQuery.isError ? bookmarksQuery.error : null}
          bookmarksHasNextPage={Boolean(bookmarksQuery.hasNextPage)}
          bookmarksFetchingNextPage={bookmarksQuery.isFetchingNextPage}
          mySubmissions={mySubmissions}
          mySubmissionsTotal={mySubmissionsTotal}
          submissionsLoading={mineQuery.isLoading}
          submissionsError={mineQuery.isError ? mineQuery.error : null}
          submissionsHasNextPage={Boolean(mineQuery.hasNextPage)}
          submissionsFetchingNextPage={mineQuery.isFetchingNextPage}
          busyMineId={busyMineId}
          onChangeDensity={(cols) => {
            playBrassDialTick()
            setDensity(cols)
          }}
          onSwitchToPublic={() => setMainTab('public')}
          onOpenAuth={() => openAuthModal('login')}
          onOpenDetail={stableOpenDetail}
          onToggleLike={stableToggleLike}
          onToggleBookmark={stableToggleBookmark}
          onRemix={stableRemix}
          onRetryBookmarks={() => void bookmarksQuery.refetch()}
          onLoadMoreBookmarks={() => void bookmarksQuery.fetchNextPage()}
          onRetrySubmissions={() => void mineQuery.refetch()}
          onLoadMoreSubmissions={() => void mineQuery.fetchNextPage()}
          onRequestAction={setPendingMineAction}
        />
      )}

      <GalleryDetailDialog
        item={activeItem}
        loadingDeepLink={Boolean(urlItemId && !activeItem && deepLinkItemQuery.isLoading)}
        user={user}
        zoomOpen={zoomUrl !== null}
        canToggleLike={!activeItem || !interactionPendingIds[`like:${activeItem.id}`]}
        canToggleBookmark={!activeItem || !interactionPendingIds[`bm:${activeItem.id}`]}
        prevItem={prevBrowseItem}
        nextItem={nextBrowseItem}
        positionLabel={browsePositionLabel}
        onClose={handleCloseDetail}
        onNavigateItem={handleOpenDetail}
        onOpenAuth={() => openAuthModal('login')}
        onZoom={setZoomUrl}
        onToggleLike={handleToggleLike}
        onToggleBookmark={handleToggleBookmark}
        onRemix={handleRemix}
        onSaveToCast={handleSaveToCast}
        onPatchItem={patchItemAcrossCaches}
        onFilterByAuthor={(authorQuery) => {
          setActiveItemSnapshot(null)
          pendingQueryRef.current = authorQuery.trim()
          setSearchInput(authorQuery)
          updateGallerySearch({
            tab: 'public',
            kind: 'all',
            category: '全部',
            aspect: 'all',
            q: authorQuery,
            item: undefined,
          })
          scrollGalleryToTop()
        }}
        onFilterByCategory={(cat) => {
          setActiveItemSnapshot(null)
          pendingQueryRef.current = ''
          setSearchInput('')
          updateGallerySearch({
            tab: 'public',
            kind: 'all',
            category: cat,
            aspect: 'all',
            q: '',
            item: undefined,
          })
          scrollGalleryToTop()
        }}
        onFilterByAspect={(aspect) => {
          setActiveItemSnapshot(null)
          pendingQueryRef.current = ''
          setSearchInput('')
          updateGallerySearch({
            tab: 'public',
            kind: 'all',
            category: '全部',
            aspect,
            q: '',
            item: undefined,
          })
          scrollGalleryToTop()
        }}
      />

      <AlertDialog
        open={pendingMineAction !== null}
        onOpenChange={(next) => {
          if (!next && !busyMineId) setPendingMineAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingMineAction?.type === 'withdraw'
                ? pendingMineAction.item.status === 'pending'
                  ? '确认撤回投稿审核？'
                  : '确认撤回公开展示？'
                : '确认删除此投稿记录？'}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              {pendingMineAction?.type === 'withdraw'
                ? pendingMineAction.item.status === 'pending'
                  ? `撤回后「${cleanGalleryTitle(pendingMineAction.item.title)}」将取消审核（你的云端原始作品仍会保留）。`
                  : `撤回后「${cleanGalleryTitle(pendingMineAction.item.title)}」将从画廊下架（你的云端原始作品仍会保留）。`
                : `将永久删除投稿「${cleanGalleryTitle(pendingMineAction?.item.title)}」及其点赞、评论记录，删除后不可恢复。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyMineId !== null}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant={pendingMineAction?.type === 'delete' ? 'destructive' : 'default'}
              disabled={busyMineId !== null}
              onClick={(e) => {
                e.preventDefault()
                if (!pendingMineAction || busyMineId !== null) return
                const current = pendingMineAction
                void (async () => {
                  const ok =
                    current.type === 'withdraw'
                      ? await handleWithdraw(current.item)
                      : await handleDeleteSubmission(current.item)
                  if (ok) setPendingMineAction(null)
                })()
              }}
            >
              {busyMineId !== null
                ? pendingMineAction?.type === 'withdraw'
                  ? '撤回中…'
                  : '删除中…'
                : pendingMineAction?.type === 'withdraw'
                  ? '确认撤回'
                  : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ImageViewer
        open={zoomUrl !== null}
        imageUrl={zoomUrl || ''}
        title="画廊高清预览"
        onOpenChange={(open) => {
          if (!open) setZoomUrl(null)
        }}
      />

      <ScrollToTopButton />
    </div>
  )
}
