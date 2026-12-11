import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { Link } from '@tanstack/react-router'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  ArrowLeftIcon,
  BookmarkIcon,
  CheckIcon,
  ContactRoundIcon,
  FolderHeartIcon,
  ImageIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  PersonStandingIcon,
  RotateCcwIcon,
  SearchIcon,
  ShirtIcon,
  ShuffleIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { ImageViewer } from '@/components/common/ImageViewer'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  fetchCharacterDetailApi,
  fetchCharactersApi,
  fetchMyGalleryBookmarksApi,
  fetchPublicGalleryItemsApi,
  fetchUserAssetsApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { poseImagePath, poseThumbPath, referenceImageUrl, toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow, useStudioStore } from '@/store/studioStore'
import type {
  GenerationHistoryItem,
  UserAssetDTO,
  UserAssetDimension,
} from '../../../shared/studio'

export type SourcePickerTab =
  | 'gallery'
  | 'cast'
  | 'works'
  | 'vault'
  | 'portraits'
  | 'poses'
  | 'costumes'

const GALLERY_PAGE_SIZE = 24
const LOCAL_PAGE_SIZE = 48

const VAULT_DIM_ORDER: readonly UserAssetDimension[] = [
  'portrait',
  'costume',
  'pose',
  'scene',
]

const VAULT_DIM_LABEL: Partial<Record<UserAssetDimension, string>> = {
  portrait: '人像',
  pose: '姿势',
  costume: '服装',
  scene: '场景',
}

const EMPTY_HISTORY: GenerationHistoryItem[] = []

export interface ReferenceSourcePickerDialogProps {
  open: boolean
  activeTab: SourcePickerTab
  isLoggedIn: boolean
  recentWorks?: GenerationHistoryItem[]
  title?: string
  worksLoginHint?: string
  showPortraitsTab?: boolean
  showPosesTab?: boolean
  showCostumesTab?: boolean
  preferVaultDimension?: UserAssetDimension
  /** 可选：当前槽位正在使用的参考图 URL，用于在列表中高亮「当前」 */
  currentImageUrl?: string | null
  /** 传入后在弹窗顶栏提供「本地上传」按钮，并支持直接拖拽与粘贴图片导入 */
  onSelectLocalFile?: (file: File) => void
  localUploadAccept?: string
  localUploadLabel?: string
  /** 可选：选中「素材」时按完整资产对象处理（如创作台按姿势/服装/人像自动归槽） */
  onSelectVaultAsset?: (asset: UserAssetDTO) => void
  onTabChange: (tab: SourcePickerTab) => void
  onOpenChange: (open: boolean) => void
  onSelectImage: (params: {
    imageUrl: string
    title: string
    sourceKind: 'gallery' | 'works' | 'vault'
    sourceBadge?: string
  }) => void
  onRequestLogin: () => void
}

interface PickerCardItem {
  key: string
  thumbUrl: string
  fullUrl: string
  title: string
  badge?: string
  /** 画廊/作品集采用纯图网格（悬停浮显标题）；素材/姿势/人像保留一行名称 */
  visualOnly?: boolean
  imageFit?: 'cover' | 'contain'
  isCurrent: boolean
  onSelect: () => void
}

function normalizeUrlForCompare(url?: string | null): string {
  return (url ?? '').trim()
}

function formatPickerWorkTitle(work: GenerationHistoryItem): string {
  const userPrompt = (work.snapshot?.userPrompt || '').trim()
  if (work.snapshot?.generationMode === 'prompt' && userPrompt) {
    return userPrompt
  }
  const summary = (work.recipeSummary || '').trim()
  if (!summary) return '我的作品'
  const firstSegment = summary.split(/\s*\+\s*/)[0]?.trim() || summary
  return firstSegment.replace(/^角色衍生\s*[·・]\s*/, '')
}

export const ReferenceSourcePickerDialog = memo(function ReferenceSourcePickerDialog({
  open,
  activeTab,
  isLoggedIn,
  recentWorks,
  title = '选择参考图',
  worksLoginHint = '登录后可从我的作品选取参考图',
  showPortraitsTab = false,
  showPosesTab = false,
  showCostumesTab = false,
  preferVaultDimension = 'portrait',
  currentImageUrl,
  onSelectLocalFile,
  localUploadAccept = 'image/png,image/jpeg,image/webp,image/avif',
  localUploadLabel = '本地上传',
  onSelectVaultAsset,
  onTabChange,
  onOpenChange,
  onSelectImage,
  onRequestLogin,
}: ReferenceSourcePickerDialogProps) {
  const effectiveTab: SourcePickerTab =
    (activeTab === 'poses' && !showPosesTab) ||
    (activeTab === 'costumes' && !showCostumesTab) ||
    (activeTab === 'portraits' && !showPortraitsTab)
      ? 'gallery'
      : activeTab
  const { userId, historyTotal } = useStudioShallow((s) => ({
    userId: s.user?.id ?? null,
    historyTotal: s.historyTotal,
  }))
  const { loadMoreHistory } = useStudioActions()
  const storeHistory = useStudioStore((s) => (open && !recentWorks ? s.history : EMPTY_HISTORY))
  const historyHasMore = !recentWorks && storeHistory.length < historyTotal
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const [searchText, setSearchText] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [sort, setSort] = useState<'featured' | 'popular' | 'latest' | 'bookmarks'>('featured')
  const [shuffleSeed, setShuffleSeed] = useState(
    () => Math.floor(Date.now() / (2 * 60 * 60 * 1000))
  )
  const [vaultDimFilter, setVaultDimFilter] = useState<'all' | UserAssetDimension>('all')
  const [expandedCharId, setExpandedCharId] = useState<string | null>(null)
  const [localLimit, setLocalLimit] = useState(LOCAL_PAGE_SIZE)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [previewItem, setPreviewItem] = useState<{ url: string; title: string } | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)
  const prevUserKeyRef = useRef<string>(`${userId ?? ''}|${isLoggedIn ? '1' : '0'}`)

  // 外部关窗时复位所有瞬态状态，避免残留大图预览层或旧筛选条件
  useEffect(() => {
    if (open) return
    setIsDraggingFile(false)
    setSearchText('')
    setDebouncedQuery('')
    setVaultDimFilter('all')
    setExpandedCharId(null)
    setLocalLimit(LOCAL_PAGE_SIZE)
    setPreviewItem(null)
  }, [open])

  // 账号切换或登出时同步清理个人态与收藏排序
  useEffect(() => {
    const nextKey = `${userId ?? ''}|${isLoggedIn ? '1' : '0'}`
    if (prevUserKeyRef.current === nextKey) return
    prevUserKeyRef.current = nextKey
    setIsDraggingFile(false)
    setSearchText('')
    setDebouncedQuery('')
    setVaultDimFilter('all')
    setExpandedCharId(null)
    setLocalLimit(LOCAL_PAGE_SIZE)
    setPreviewItem(null)
    setSort((prev) => (prev === 'bookmarks' ? 'featured' : prev))
  }, [userId, isLoggedIn])

  const normalizedCurrentUrl = normalizeUrlForCompare(currentImageUrl)
  const isCurrentUrl = useCallback(
    (url?: string | null) =>
      Boolean(normalizedCurrentUrl && url && normalizeUrlForCompare(url) === normalizedCurrentUrl),
    [normalizedCurrentUrl]
  )

  const visibleTabs = useMemo<SourcePickerTab[]>(() => {
    const list: SourcePickerTab[] = []
    if (showCostumesTab) list.push('costumes')
    if (showPosesTab) list.push('poses')
    if (showPortraitsTab) list.push('portraits')
    list.push('gallery', 'cast', 'vault', 'works')
    return list
  }, [showCostumesTab, showPosesTab, showPortraitsTab])

  const handleTabSelect = (nextTab: SourcePickerTab) => {
    if (nextTab === effectiveTab) return
    playBrassDialTick()
    setSearchText('')
    setDebouncedQuery('')
    setExpandedCharId(null)
    setLocalLimit(LOCAL_PAGE_SIZE)
    onTabChange(nextTab)
  }

  const handleClose = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setIsDraggingFile(false)
        setSearchText('')
        setDebouncedQuery('')
        setVaultDimFilter('all')
        setExpandedCharId(null)
        setLocalLimit(LOCAL_PAGE_SIZE)
        setPreviewItem(null)
      }
      onOpenChange(nextOpen)
    },
    [onOpenChange]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(searchText.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [searchText])

  // 切 Tab / 排序 / 换一批 / 搜索 / 维度筛选时自动回顶，避免停留在上一个列表的滚动位置
  useEffect(() => {
    if (!open) return
    scrollContainerRef.current?.scrollTo({ top: 0 })
  }, [open, effectiveTab, sort, shuffleSeed, debouncedQuery, vaultDimFilter])

  // 弹窗打开且支持本地上传时，拦截 Ctrl+V / Cmd+V 剪贴板图片直接导入
  useEffect(() => {
    if (!open || !onSelectLocalFile) return
    const onPaste = (e: ClipboardEvent) => {
      if (previewItem) return
      const items = Array.from(e.clipboardData?.items ?? [])
      const imageItem = items.find((it) => it.type.startsWith('image/'))
      const file =
        imageItem?.getAsFile() ??
        Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/')) ??
        null
      if (!file) return
      e.preventDefault()
      e.stopPropagation()
      onSelectLocalFile(file)
      handleClose(false)
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [open, onSelectLocalFile, previewItem, handleClose])

  const handleLocalInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !onSelectLocalFile) return
    if (!file.type.startsWith('image/')) {
      toast.info('请选择图片文件')
      return
    }
    onSelectLocalFile(file)
    handleClose(false)
  }

  const handleDialogDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!onSelectLocalFile) return
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    if (!isDraggingFile) setIsDraggingFile(true)
  }

  const handleDialogDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!onSelectLocalFile) return
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setIsDraggingFile(false)
  }

  const handleDialogDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!onSelectLocalFile) return
    if (!e.dataTransfer?.files?.length) return
    e.preventDefault()
    e.stopPropagation()
    setIsDraggingFile(false)
    const imageFile = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'))
    if (!imageFile) {
      toast.info('请拖入图片文件')
      return
    }
    onSelectLocalFile(imageFile)
    handleClose(false)
  }

  const galleryQuery = useInfiniteQuery({
    queryKey: [
      'ref-source-gallery',
      sort,
      debouncedQuery,
      sort === 'featured' ? shuffleSeed : 0,
    ],
    enabled: open && effectiveTab === 'gallery' && sort !== 'bookmarks',
    initialPageParam: 0,
    staleTime: 60_000,
    queryFn: ({ pageParam }) =>
      fetchPublicGalleryItemsApi({
        sort: sort === 'bookmarks' ? 'featured' : sort,
        q: debouncedQuery || undefined,
        seed: sort === 'featured' ? shuffleSeed : undefined,
        limit: GALLERY_PAGE_SIZE,
        offset: pageParam,
      }),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      if (lastPage.items.length === 0) return undefined
      if (lastPage.hasMore === false) return undefined
      if (typeof lastPage.total === 'number' && loaded >= lastPage.total) return undefined
      if (lastPage.items.length < GALLERY_PAGE_SIZE && !lastPage.hasMore) return undefined
      return loaded
    },
  })

  const galleryBookmarksQuery = useInfiniteQuery({
    queryKey: ['ref-source-gallery-bookmarks', userId],
    enabled: open && effectiveTab === 'gallery' && sort === 'bookmarks' && isLoggedIn && Boolean(userId),
    initialPageParam: 0,
    staleTime: 30_000,
    queryFn: ({ pageParam }) => fetchMyGalleryBookmarksApi(GALLERY_PAGE_SIZE, pageParam),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0)
      if (lastPage.items.length === 0) return undefined
      if (typeof lastPage.total === 'number' && loaded >= lastPage.total) return undefined
      if (lastPage.items.length < GALLERY_PAGE_SIZE) return undefined
      return loaded
    },
  })

  // 已登录打开弹窗即预取素材计数与演员卡，避免首次切 Tab 时数字突然跳出
  const vaultAssetsQuery = useQuery({
    queryKey: ['ref-source-vault-assets', userId],
    enabled: open && isLoggedIn && Boolean(userId),
    staleTime: 30_000,
    queryFn: () => fetchUserAssetsApi(),
  })

  const charactersQuery = useQuery({
    queryKey: ['user-characters', userId],
    enabled: open && isLoggedIn && Boolean(userId),
    staleTime: 20_000,
    queryFn: () => fetchCharactersApi(),
  })

  const expandedCharDetailQuery = useQuery({
    queryKey: ['user-character-detail', userId, expandedCharId],
    enabled: open && isLoggedIn && Boolean(userId) && effectiveTab === 'cast' && Boolean(expandedCharId),
    staleTime: 15_000,
    queryFn: () => fetchCharacterDetailApi(expandedCharId!),
  })

  const portraitLibraryQuery = useQuery({
    ...portraitsQuery,
    enabled: open && showPortraitsTab && effectiveTab === 'portraits',
  })

  const poseLibraryQuery = useQuery({
    ...posesQuery,
    enabled: open && showPosesTab && effectiveTab === 'poses',
  })

  const costumeLibraryQuery = useQuery({
    ...costumesQuery,
    enabled: open && showCostumesTab && effectiveTab === 'costumes',
  })

  const galleryItems = useMemo(() => {
    const pages = galleryQuery.data?.pages ?? []
    const seen = new Set<string>()
    const merged: typeof pages[number]['items'] = []
    for (const page of pages) {
      for (const item of page.items) {
        if (!item.imageUrl && !item.thumbUrl) continue
        if (seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(item)
      }
    }
    return merged
  }, [galleryQuery.data?.pages])

  const allBookmarkItems = useMemo(() => {
    const pages = galleryBookmarksQuery.data?.pages ?? []
    const seen = new Set<string>()
    const merged: typeof pages[number]['items'] = []
    for (const page of pages) {
      for (const item of page.items) {
        if (!item.imageUrl && !item.thumbUrl) continue
        if (seen.has(item.id)) continue
        seen.add(item.id)
        merged.push(item)
      }
    }
    return merged
  }, [galleryBookmarksQuery.data?.pages])

  const filteredBookmarkItems = useMemo(() => {
    if (!open || effectiveTab !== 'gallery' || sort !== 'bookmarks') return []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return allBookmarkItems
    return allBookmarkItems.filter((item) =>
      `${item.title || ''} ${item.promptZh || ''} ${item.promptText || ''} ${item.authorName || ''} ${item.xAuthorHandle || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [open, effectiveTab, sort, allBookmarkItems, debouncedQuery])

  const sortedPoses = useMemo(() => {
    const items = poseLibraryQuery.data?.items ?? []
    if (items.length === 0) return items
    return items.slice().sort((a, b) => {
      const isMultiA = /双人|多人|合影/.test(`${a.体系} ${a.分类} ${a.姿势名称}`) ? 0 : 1
      const isMultiB = /双人|多人|合影/.test(`${b.体系} ${b.分类} ${b.姿势名称}`) ? 0 : 1
      return isMultiA - isMultiB
    })
  }, [poseLibraryQuery.data?.items])

  const filteredPoses = useMemo(() => {
    if (!open || effectiveTab !== 'poses') return []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return sortedPoses
    return sortedPoses.filter((p) =>
      `${p.姿势名称 || ''} ${p.分类 || ''} ${p.体系 || ''} ${p.角度 || ''} ${p.检索 || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [open, effectiveTab, sortedPoses, debouncedQuery])

  const sortedPortraits = useMemo(() => {
    const items = portraitLibraryQuery.data ?? []
    if (items.length === 0) return items
    return items
      .slice()
      .sort((a, b) => Number(Boolean(b.精选 || b.热门)) - Number(Boolean(a.精选 || a.热门)))
  }, [portraitLibraryQuery.data])

  const filteredPortraits = useMemo(() => {
    if (!open || effectiveTab !== 'portraits') return []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return sortedPortraits
    return sortedPortraits.filter((p) =>
      `${p.发型名称 || ''} ${p.标题 || ''} ${p.分区 || ''} ${p.发长 || ''} ${p.检索 || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [open, effectiveTab, sortedPortraits, debouncedQuery])

  const allVaultImageAssets = useMemo(
    () =>
      (vaultAssetsQuery.data?.assets ?? [])
        .filter(
          (a) =>
            a.assetFormat === 'image' &&
            Boolean(a.imageUrl) &&
            VAULT_DIM_ORDER.includes(a.dimension)
        )
        .slice()
        .sort((a, b) => {
          const rank = (dim: UserAssetDimension) => (dim === preferVaultDimension ? 0 : 1)
          const diff = rank(a.dimension) - rank(b.dimension)
          return diff !== 0 ? diff : b.updatedAt - a.updatedAt
        }),
    [vaultAssetsQuery.data?.assets, preferVaultDimension]
  )

  const availableVaultDims = useMemo(() => {
    const counts = new Map<UserAssetDimension, number>()
    for (const asset of allVaultImageAssets) {
      counts.set(asset.dimension, (counts.get(asset.dimension) ?? 0) + 1)
    }
    return VAULT_DIM_ORDER.filter((d) => (counts.get(d) ?? 0) > 0).map((d) => ({
      id: d,
      label: VAULT_DIM_LABEL[d] || '素材',
      count: counts.get(d) ?? 0,
    }))
  }, [allVaultImageAssets])

  const effectiveVaultDimFilter =
    vaultDimFilter !== 'all' && availableVaultDims.some((d) => d.id === vaultDimFilter)
      ? vaultDimFilter
      : 'all'

  const filteredVaultAssets = useMemo(() => {
    if (!open || effectiveTab !== 'vault') return []
    const q = debouncedQuery.trim().toLowerCase()
    return allVaultImageAssets.filter((c) => {
      if (effectiveVaultDimFilter !== 'all' && c.dimension !== effectiveVaultDimFilter) {
        return false
      }
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q)) ||
        (VAULT_DIM_LABEL[c.dimension] || '').includes(q)
      )
    })
  }, [open, effectiveTab, allVaultImageAssets, effectiveVaultDimFilter, debouncedQuery])

  const validRecentWorks = useMemo(
    () =>
      recentWorks
        ? recentWorks.filter((w) => Boolean(w.imageUrl))
        : storeHistory.filter((w) => w.status === 'succeeded' && Boolean(w.imageUrl)),
    [recentWorks, storeHistory]
  )

  const filteredCostumes = useMemo(() => {
    if (!open || !showCostumesTab || effectiveTab !== 'costumes') return []
    const items = costumeLibraryQuery.data ?? []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) =>
      `${item.服装名称 || ''} ${item.分类 || ''} ${item.检索 || ''} ${(item.标签 || []).join(' ')}`
        .toLowerCase()
        .includes(q)
    )
  }, [open, showCostumesTab, effectiveTab, costumeLibraryQuery.data, debouncedQuery])

  const filteredWorks = useMemo(() => {
    if (!open || effectiveTab !== 'works') return []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return validRecentWorks
    return validRecentWorks.filter((w) =>
      `${w.recipeSummary || ''} ${w.snapshot?.userPrompt || ''}`.toLowerCase().includes(q)
    )
  }, [open, effectiveTab, validRecentWorks, debouncedQuery])

  const isGalleryBookmarks = effectiveTab === 'gallery' && sort === 'bookmarks'
  const hasMoreCurrentTab =
    effectiveTab === 'gallery'
      ? isGalleryBookmarks
        ? Boolean(isLoggedIn && galleryBookmarksQuery.hasNextPage)
        : Boolean(galleryQuery.hasNextPage)
      : effectiveTab === 'poses' && showPosesTab
        ? localLimit < filteredPoses.length
        : effectiveTab === 'portraits' && showPortraitsTab
          ? localLimit < filteredPortraits.length
          : effectiveTab === 'costumes' && showCostumesTab
            ? localLimit < filteredCostumes.length
            : false

  const isFetchingMore =
    effectiveTab === 'gallery' &&
    (isGalleryBookmarks ? galleryBookmarksQuery.isFetchingNextPage : galleryQuery.isFetchingNextPage)
  const galleryHasNextPage = galleryQuery.hasNextPage
  const galleryIsFetchingNextPage = galleryQuery.isFetchingNextPage
  const galleryFetchNextPage = galleryQuery.fetchNextPage
  const bookmarksHasNextPage = galleryBookmarksQuery.hasNextPage
  const bookmarksIsFetchingNextPage = galleryBookmarksQuery.isFetchingNextPage
  const bookmarksFetchNextPage = galleryBookmarksQuery.fetchNextPage

  const handleLoadMore = useCallback(() => {
    if (effectiveTab === 'gallery') {
      if (isGalleryBookmarks) {
        if (isLoggedIn && bookmarksHasNextPage && !bookmarksIsFetchingNextPage) {
          void bookmarksFetchNextPage()
        }
      } else if (galleryHasNextPage && !galleryIsFetchingNextPage) {
        void galleryFetchNextPage()
      }
    } else if (effectiveTab === 'poses' || effectiveTab === 'portraits' || effectiveTab === 'costumes') {
      setLocalLimit((n) => n + LOCAL_PAGE_SIZE)
    }
  }, [
    effectiveTab,
    isGalleryBookmarks,
    isLoggedIn,
    bookmarksHasNextPage,
    bookmarksIsFetchingNextPage,
    bookmarksFetchNextPage,
    galleryHasNextPage,
    galleryIsFetchingNextPage,
    galleryFetchNextPage,
  ])

  // 弹窗滚到底部时自动续加载下一页
  useEffect(() => {
    if (!open || !hasMoreCurrentTab) return
    const sentinel = loadMoreSentinelRef.current
    const root = scrollContainerRef.current
    if (!sentinel || !root || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          handleLoadMore()
        }
      },
      { root, rootMargin: '240px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [
    open,
    hasMoreCurrentTab,
    handleLoadMore,
    galleryItems.length,
    allBookmarkItems.length,
    localLimit,
  ])

  const allCharacters = useMemo(
    () => charactersQuery.data?.characters ?? [],
    [charactersQuery.data?.characters]
  )

  const filteredCharacters = useMemo(() => {
    if (!open || effectiveTab !== 'cast') return []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return allCharacters
    return allCharacters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.tagline.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
    )
  }, [open, effectiveTab, allCharacters, debouncedQuery])

  const expandedCharacter = expandedCharId
    ? expandedCharDetailQuery.data?.character ??
      allCharacters.find((c) => c.id === expandedCharId) ??
      null
    : null
  const expandedCharItems = useMemo(() => {
    const raw =
      expandedCharDetailQuery.data?.items ?? expandedCharacter?.previewItems ?? []
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return raw
    return raw.filter((item) => (item.title || '').toLowerCase().includes(q))
  }, [expandedCharDetailQuery.data?.items, expandedCharacter?.previewItems, debouncedQuery])

  const showToolbar =
    isLoggedIn || (effectiveTab !== 'vault' && effectiveTab !== 'works' && effectiveTab !== 'cast')
  const showVaultDimChips = effectiveTab === 'vault' && isLoggedIn && availableVaultDims.length >= 2

  const renderCard = (card: PickerCardItem) => (
    <div
      key={card.key}
      className={cn(
        'group relative flex flex-col overflow-hidden rounded-xl border bg-card transition-[transform,border-color] duration-150 hover:-translate-y-0.5 focus-within:ring-2 focus-within:ring-ring',
        card.isCurrent
          ? 'border-[#E5A918] ring-1 ring-[#E5A918]/45'
          : 'border-border/80 hover:border-[#E5A918]'
      )}
    >
      <button
        type="button"
        title={card.title}
        onClick={card.onSelect}
        className="flex w-full flex-1 cursor-pointer flex-col text-left focus:outline-none"
      >
        <div
          className={cn(
            'relative aspect-[3/4] w-full overflow-hidden',
            card.imageFit === 'contain' ? 'bg-[#F8F6F1] p-1.5 dark:bg-[#1E1D1A]' : 'bg-muted'
          )}
        >
          <img
            src={card.thumbUrl}
            alt={card.title}
            loading="lazy"
            decoding="async"
            className={cn(
              'size-full transition-transform duration-240 group-hover:scale-[1.04]',
              card.imageFit === 'contain' ? 'object-contain' : 'object-cover object-top'
            )}
          />

          {card.isCurrent ? (
            <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-[#E5A918] px-2 py-0.5 text-xs font-semibold text-[#171512] shadow-xs">
              当前
            </span>
          ) : card.badge ? (
            <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white">
              {card.badge}
            </span>
          ) : null}

          {card.visualOnly && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/78 via-black/35 to-transparent px-2.5 pt-6 pb-2 opacity-100 transition-opacity duration-150 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">
              <div className="truncate pr-7 text-xs font-medium text-white">{card.title}</div>
            </div>
          )}

          <span className="pointer-events-none absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-[#C42F16] text-white opacity-0 shadow-xs transition-opacity duration-150 group-hover:opacity-100">
            <CheckIcon className="size-3.5 stroke-[2.5]" />
          </span>
        </div>

        {!card.visualOnly && (
          <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
            {card.title}
          </div>
        )}
      </button>

      <button
        type="button"
        aria-label={`查看大图：${card.title}`}
        title="查看大图"
        onClick={(e) => {
          e.stopPropagation()
          setPreviewItem({ url: card.fullUrl, title: card.title })
        }}
        className="absolute top-1.5 right-1.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/72 text-white opacity-100 transition-opacity duration-150 hover:bg-black/88 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
      >
        <ZoomInIcon className="size-3.5" />
      </button>
    </div>
  )

  return (
    <>
      <Dialog open={open} onOpenChange={handleClose}>
        <DialogContent
          aria-describedby={undefined}
          onDragOver={handleDialogDragOver}
          onDragLeave={handleDialogDragLeave}
          onDrop={handleDialogDrop}
          className={cn(
            'flex h-[min(660px,86dvh)] max-h-[86dvh] w-[calc(100%-1.5rem)] max-w-3xl flex-col gap-0 overflow-hidden rounded-[22px] border-border/90 p-0 sm:max-w-3xl',
            isDraggingFile && 'ring-2 ring-[#E5A918]'
          )}
        >
          {onSelectLocalFile && (
            <input
              ref={fileInputRef}
              type="file"
              accept={localUploadAccept}
              onChange={handleLocalInputChange}
              className="hidden"
            />
          )}

          {isDraggingFile && onSelectLocalFile && (
            <div className="pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 rounded-[22px] bg-background/90 backdrop-blur-sm">
              <div className="flex size-12 items-center justify-center rounded-full border border-[#E5A918]/60 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]">
                <UploadIcon className="size-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">松手导入本地参考图</p>
            </div>
          )}

          {/* 紧凑两行顶栏：首行标题 + 本地上传 + 关闭留白；次行来源 Tab 栏（防 6 Tab 挤爆折行） */}
          <DialogHeader className="space-y-2.5 border-b border-border/80 px-5 py-3 text-left">
            <div className="flex items-center justify-between gap-2.5 pr-9">
              <DialogTitle className="shrink-0 text-base font-bold tracking-tight text-foreground">
                {title}
              </DialogTitle>

              {onSelectLocalFile && (
                <button
                  type="button"
                  title={`上传本地图片（也支持拖入或 ${formatShortcut('V')} 粘贴）`}
                  onClick={() => {
                    playBrassDialTick()
                    fileInputRef.current?.click()
                  }}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/75 hover:bg-secondary/60"
                >
                  <UploadIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  <span>{localUploadLabel}</span>
                </button>
              )}
            </div>

            <div className="no-scrollbar overflow-x-auto">
              <div
                role="tablist"
                aria-label="图片来源"
                onKeyDown={(e) => {
                  if (
                    e.key !== 'ArrowLeft' &&
                    e.key !== 'ArrowRight' &&
                    e.key !== 'Home' &&
                    e.key !== 'End'
                  ) {
                    return
                  }
                  e.preventDefault()
                  const idx = visibleTabs.indexOf(effectiveTab)
                  if (idx < 0) return
                  const nextIdx =
                    e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? visibleTabs.length - 1
                        : (idx + (e.key === 'ArrowRight' ? 1 : -1) + visibleTabs.length) %
                          visibleTabs.length
                  const nextTab = visibleTabs[nextIdx]
                  if (!nextTab) return
                  handleTabSelect(nextTab)
                  const buttons = e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  buttons[nextIdx]?.focus()
                }}
                className="inline-flex h-8.5 items-center rounded-full border border-border/85 bg-secondary/50 p-0.5"
              >
                  {showCostumesTab && (
                    <button
                      type="button"
                      role="tab"
                      tabIndex={effectiveTab === 'costumes' ? 0 : -1}
                      aria-selected={effectiveTab === 'costumes'}
                      onClick={() => handleTabSelect('costumes')}
                      className={cn(
                        'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        effectiveTab === 'costumes'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <ShirtIcon className="size-3.5" />
                      <span>服装库</span>
                    </button>
                  )}
                  {showPosesTab && (
                    <button
                      type="button"
                      role="tab"
                      tabIndex={effectiveTab === 'poses' ? 0 : -1}
                      aria-selected={effectiveTab === 'poses'}
                      onClick={() => handleTabSelect('poses')}
                      className={cn(
                        'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        effectiveTab === 'poses'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <PersonStandingIcon className="size-3.5" />
                      <span>姿势库</span>
                    </button>
                  )}
                  {showPortraitsTab && (
                    <button
                      type="button"
                      role="tab"
                      tabIndex={effectiveTab === 'portraits' ? 0 : -1}
                      aria-selected={effectiveTab === 'portraits'}
                      onClick={() => handleTabSelect('portraits')}
                      className={cn(
                        'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        effectiveTab === 'portraits'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <UserRoundIcon className="size-3.5" />
                      <span>人像库</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="tab"
                    tabIndex={effectiveTab === 'gallery' ? 0 : -1}
                    aria-selected={effectiveTab === 'gallery'}
                    onClick={() => handleTabSelect('gallery')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      effectiveTab === 'gallery'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ImagesIcon className="size-3.5" />
                    <span>画廊</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    tabIndex={effectiveTab === 'cast' ? 0 : -1}
                    aria-selected={effectiveTab === 'cast'}
                    onClick={() => handleTabSelect('cast')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      effectiveTab === 'cast'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ContactRoundIcon className="size-3.5" />
                    <span>演员卡</span>
                    {isLoggedIn && allCharacters.length > 0 && (
                      <span className="font-mono text-xs tabular-nums opacity-75">
                        {allCharacters.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    tabIndex={effectiveTab === 'vault' ? 0 : -1}
                    aria-selected={effectiveTab === 'vault'}
                    onClick={() => handleTabSelect('vault')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      effectiveTab === 'vault'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <FolderHeartIcon className="size-3.5" />
                    <span>素材</span>
                    {isLoggedIn && allVaultImageAssets.length > 0 && (
                      <span className="font-mono text-xs tabular-nums opacity-75">
                        {allVaultImageAssets.length}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    tabIndex={effectiveTab === 'works' ? 0 : -1}
                    aria-selected={effectiveTab === 'works'}
                    onClick={() => handleTabSelect('works')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      effectiveTab === 'works'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <ImageIcon className="size-3.5" />
                    <span>作品</span>
                    {isLoggedIn && validRecentWorks.length > 0 && (
                      <span className="font-mono text-xs tabular-nums opacity-75">
                        {historyHasMore ? `${validRecentWorks.length}+` : validRecentWorks.length}
                      </span>
                    )}
                  </button>
              </div>
            </div>
          </DialogHeader>

          {/* 搜索、排序与素材维度快筛工具条 */}
          {showToolbar && (
            <div className="space-y-2 border-b border-border/70 bg-secondary/25 px-5 py-2.5">
              <div
                className={cn(
                  'flex flex-wrap items-center gap-2',
                  isGalleryBookmarks && !isLoggedIn ? 'justify-end' : 'justify-between'
                )}
              >
                {!(isGalleryBookmarks && !isLoggedIn) && (
                  <div className="flex min-w-[180px] flex-1 items-center gap-2 rounded-full border border-border/85 bg-card px-3 py-1.5 focus-within:border-[#E5A918]/65">
                    <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <input
                      type="text"
                      value={searchText}
                      onChange={(e) => {
                        setSearchText(e.target.value)
                        setLocalLimit(LOCAL_PAGE_SIZE)
                      }}
                      placeholder={
                        effectiveTab === 'costumes'
                          ? '搜索服装库（如旗袍、西装、汉服、JK）…'
                          : effectiveTab === 'poses'
                            ? '搜索姿势库（如双人、站姿、坐姿）…'
                          : effectiveTab === 'portraits'
                            ? '搜索人像库发型或风格…'
                            : effectiveTab === 'gallery'
                              ? isGalleryBookmarks
                                ? '搜索收藏的作品…'
                                : '搜索画廊作品…'
                              : effectiveTab === 'cast'
                                ? expandedCharacter
                                  ? `搜索「${expandedCharacter.name}」的参考图…`
                                  : '搜索演员名称…'
                                : effectiveTab === 'vault'
                                  ? '搜索我的素材…'
                                  : '搜索我的作品…'
                      }
                      className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
                    />
                    {searchText && (
                      <button
                        type="button"
                        aria-label="清空搜索"
                        onClick={() => {
                          setSearchText('')
                          setDebouncedQuery('')
                          setLocalLimit(LOCAL_PAGE_SIZE)
                        }}
                        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    )}
                  </div>
                )}

                {effectiveTab === 'gallery' && (
                  <div className="inline-flex h-8 shrink-0 items-center rounded-full border border-border/85 bg-card p-0.5 text-xs">
                    <button
                      type="button"
                      title={sort === 'featured' ? '再次点击换一批' : '随机推荐'}
                      onClick={() => {
                        playBrassDialTick()
                        if (sort === 'featured') {
                          setShuffleSeed(Math.floor(Math.random() * 2_000_000_000) + 1)
                        } else {
                          setSort('featured')
                        }
                      }}
                      className={cn(
                        'inline-flex h-full cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                        sort === 'featured'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <ShuffleIcon className="size-3" />
                      <span>随机</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setSort('popular')
                      }}
                      className={cn(
                        'h-full cursor-pointer rounded-full px-2.5 font-medium transition-colors',
                        sort === 'popular'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      热门
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setSort('latest')
                      }}
                      className={cn(
                        'h-full cursor-pointer rounded-full px-2.5 font-medium transition-colors',
                        sort === 'latest'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      最新
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setSort('bookmarks')
                      }}
                      className={cn(
                        'inline-flex h-full cursor-pointer items-center gap-1 rounded-full px-2.5 font-medium transition-colors',
                        sort === 'bookmarks'
                          ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <BookmarkIcon className="size-3" />
                      <span>收藏</span>
                    </button>
                  </div>
                )}
              </div>

              {showVaultDimChips && (
                <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setVaultDimFilter('all')
                    }}
                    className={cn(
                      'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                      effectiveVaultDimFilter === 'all'
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <span>全部</span>
                    <span className="font-mono text-xs tabular-nums opacity-75">
                      {allVaultImageAssets.length}
                    </span>
                  </button>
                  {availableVaultDims.map((dim) => {
                    const active = effectiveVaultDimFilter === dim.id
                    return (
                      <button
                        key={dim.id}
                        type="button"
                        onClick={() => {
                          playBrassDialTick()
                          setVaultDimFilter(dim.id)
                        }}
                        className={cn(
                          'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                          active
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                        )}
                      >
                        <span>{dim.label}</span>
                        <span className="font-mono text-xs tabular-nums opacity-75">
                          {dim.count}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* 图片网格 */}
          <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {effectiveTab === 'poses' && showPosesTab ? (
              poseLibraryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载姿势库中…</span>
                </div>
              ) : poseLibraryQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载姿势库失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void poseLibraryQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : filteredPoses.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有匹配的姿势参考</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                    {filteredPoses.slice(0, localLimit).map((item) => {
                      const thumb = referenceImageUrl(poseThumbPath(item, false))
                      const full = referenceImageUrl(poseImagePath(item, false))
                      const label = (item.姿势名称 || item.分类 || '姿势参考').trim()
                      return renderCard({
                        key: item.id,
                        thumbUrl: thumb,
                        fullUrl: full,
                        title: label,
                        badge: item.分类 || undefined,
                        imageFit: 'contain',
                        isCurrent: isCurrentUrl(full),
                        onSelect: () => {
                          onSelectImage({
                            imageUrl: full,
                            title: label,
                            sourceKind: 'gallery',
                            sourceBadge: '姿势库',
                          })
                          handleClose(false)
                        },
                      })
                    })}
                  </div>
                  {hasMoreCurrentTab && (
                    <div ref={loadMoreSentinelRef} className="flex justify-center pt-4">
                      <button
                        type="button"
                        onClick={handleLoadMore}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        <span>
                          加载更多（{Math.min(localLimit, filteredPoses.length)} /{' '}
                          {filteredPoses.length}）
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : effectiveTab === 'costumes' && showCostumesTab ? (
              costumeLibraryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载服装库中…</span>
                </div>
              ) : costumeLibraryQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载服装库失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void costumeLibraryQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : filteredCostumes.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有匹配的服装参考</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                    {filteredCostumes.slice(0, localLimit).map((item) => {
                      const thumb = referenceImageUrl(item.缩略图 || item.预览图 || item.原图)
                      const full = referenceImageUrl(item.预览图 || item.原图 || item.缩略图)
                      const label = (item.服装名称 || item.分类 || '服装参考').trim()
                      return renderCard({
                        key: item.id,
                        thumbUrl: thumb,
                        fullUrl: full,
                        title: label,
                        badge: item.分类 || undefined,
                        imageFit: isContainCostumeSource(item.source) ? 'contain' : 'cover',
                        isCurrent: isCurrentUrl(full),
                        onSelect: () => {
                          onSelectImage({
                            imageUrl: full,
                            title: label,
                            sourceKind: 'gallery',
                            sourceBadge: '服装库',
                          })
                          handleClose(false)
                        },
                      })
                    })}
                  </div>
                  {hasMoreCurrentTab && (
                    <div ref={loadMoreSentinelRef} className="flex justify-center pt-4">
                      <button
                        type="button"
                        onClick={handleLoadMore}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        <span>
                          加载更多（{Math.min(localLimit, filteredCostumes.length)} /{' '}
                          {filteredCostumes.length}）
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : effectiveTab === 'portraits' && showPortraitsTab ? (
              portraitLibraryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载人像库中…</span>
                </div>
              ) : portraitLibraryQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载人像库失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void portraitLibraryQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : filteredPortraits.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有匹配的人像参考</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                    {filteredPortraits.slice(0, localLimit).map((item) => {
                      const thumb = referenceImageUrl(item.缩略图 || item.原图)
                      const full = referenceImageUrl(item.原图 || item.缩略图)
                      const label = (item.发型名称 || item.标题 || '人像参考').trim()
                      return renderCard({
                        key: item.id,
                        thumbUrl: thumb,
                        fullUrl: full,
                        title: label,
                        badge: item.分区 || undefined,
                        isCurrent: isCurrentUrl(full),
                        onSelect: () => {
                          onSelectImage({
                            imageUrl: full,
                            title: label,
                            sourceKind: 'gallery',
                            sourceBadge: '人像库',
                          })
                          handleClose(false)
                        },
                      })
                    })}
                  </div>
                  {hasMoreCurrentTab && (
                    <div ref={loadMoreSentinelRef} className="flex justify-center pt-4">
                      <button
                        type="button"
                        onClick={handleLoadMore}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        <span>
                          加载更多（{Math.min(localLimit, filteredPortraits.length)} /{' '}
                          {filteredPortraits.length}）
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : effectiveTab === 'gallery' ? (
              isGalleryBookmarks ? (
                !isLoggedIn ? (
                  <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center">
                    <p className="text-xs text-muted-foreground">
                      登录后可从我的收藏选取参考图
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        handleClose(false)
                        onRequestLogin()
                      }}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
                    >
                      <LogInIcon className="size-3.5" />
                      <span>立即登录</span>
                    </button>
                  </div>
                ) : galleryBookmarksQuery.isLoading ? (
                  <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                    <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                    <span>加载收藏中…</span>
                  </div>
                ) : galleryBookmarksQuery.isError ? (
                  <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                    <span>加载收藏失败，请重试</span>
                    <button
                      type="button"
                      onClick={() => void galleryBookmarksQuery.refetch()}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                    >
                      <RotateCcwIcon className="size-3.5" />
                      <span>重试</span>
                    </button>
                  </div>
                ) : filteredBookmarkItems.length === 0 ? (
                  <div className="flex h-full min-h-60 flex-col items-center justify-center gap-2.5 text-center text-xs text-muted-foreground">
                    <span>
                      {allBookmarkItems.length === 0
                        ? '还没有收藏任何画廊作品，在画廊点收藏即可在此快速选用'
                        : '没有找到匹配的收藏作品'}
                    </span>
                    {hasMoreCurrentTab && (
                      <button
                        type="button"
                        disabled={isFetchingMore}
                        onClick={handleLoadMore}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-3.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
                      >
                        {isFetchingMore && (
                          <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                        )}
                        <span>{isFetchingMore ? '加载中…' : '加载更多收藏继续检索'}</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                      {filteredBookmarkItems.map((item) => {
                        const cleanTitle = (item.title || '画廊作品').replace(/^▼\s*/, '')
                        const fullUrl = item.imageUrl || item.thumbUrl
                        return renderCard({
                          key: item.id,
                          thumbUrl: item.thumbUrl || item.imageUrl,
                          fullUrl,
                          title: cleanTitle,
                          visualOnly: true,
                          isCurrent: isCurrentUrl(fullUrl),
                          onSelect: () => {
                            onSelectImage({
                              imageUrl: fullUrl,
                              title: cleanTitle,
                              sourceKind: 'gallery',
                            })
                            handleClose(false)
                          },
                        })
                      })}
                    </div>
                    {hasMoreCurrentTab && (
                      <div ref={loadMoreSentinelRef} className="flex justify-center pt-4">
                        <button
                          type="button"
                          disabled={isFetchingMore}
                          onClick={handleLoadMore}
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
                        >
                          {isFetchingMore && (
                            <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                          )}
                          <span>{isFetchingMore ? '加载中…' : '加载更多'}</span>
                        </button>
                      </div>
                    )}
                  </>
                )
              ) : galleryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载画廊中…</span>
                </div>
              ) : galleryQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载画廊失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void galleryQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : galleryItems.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有找到匹配的画廊作品</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                    {galleryItems.map((item) => {
                      const cleanTitle = (item.title || '画廊作品').replace(/^▼\s*/, '')
                      const fullUrl = item.imageUrl || item.thumbUrl
                      return renderCard({
                        key: item.id,
                        thumbUrl: item.thumbUrl || item.imageUrl,
                        fullUrl,
                        title: cleanTitle,
                        visualOnly: true,
                        isCurrent: isCurrentUrl(fullUrl),
                        onSelect: () => {
                          onSelectImage({
                            imageUrl: fullUrl,
                            title: cleanTitle,
                            sourceKind: 'gallery',
                          })
                          handleClose(false)
                        },
                      })
                    })}
                  </div>
                  {hasMoreCurrentTab && (
                    <div ref={loadMoreSentinelRef} className="flex justify-center pt-4">
                      <button
                        type="button"
                        disabled={isFetchingMore}
                        onClick={handleLoadMore}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
                      >
                        {isFetchingMore && (
                          <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                        )}
                        <span>{isFetchingMore ? '加载中…' : '加载更多'}</span>
                      </button>
                    </div>
                  )}
                </>
              )
            ) : !isLoggedIn ? (
              <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center">
                <p className="text-xs text-muted-foreground">
                  {effectiveTab === 'cast'
                    ? '登录后可从我的演员卡选取参考图'
                    : effectiveTab === 'vault'
                      ? '登录后可从我的素材选取参考图'
                      : worksLoginHint}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    handleClose(false)
                    onRequestLogin()
                  }}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
                >
                  <LogInIcon className="size-3.5" />
                  <span>立即登录</span>
                </button>
              </div>
            ) : effectiveTab === 'cast' ? (
              charactersQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载我的演员卡中…</span>
                </div>
              ) : charactersQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载演员卡失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void charactersQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : expandedCharacter ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-secondary/35 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedCharId(null)
                        setSearchText('')
                        setDebouncedQuery('')
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-foreground hover:text-[#D9381E] dark:hover:text-[#FF7A63]"
                    >
                      <ArrowLeftIcon className="size-3.5" />
                      <span>返回演员卡</span>
                    </button>
                    <span className="truncate text-xs font-bold text-foreground">
                      {expandedCharacter.name}（{expandedCharItems.length} 张）
                    </span>
                  </div>
                  {expandedCharItems.length === 0 && expandedCharDetailQuery.isLoading ? (
                    <div className="flex min-h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
                      <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                      <span>加载演员参考图中…</span>
                    </div>
                  ) : expandedCharDetailQuery.isError && expandedCharItems.length === 0 ? (
                    <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                      <span>加载演员参考图失败，请重试</span>
                      <button
                        type="button"
                        onClick={() => void expandedCharDetailQuery.refetch()}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                      >
                        <RotateCcwIcon className="size-3.5" />
                        <span>重试</span>
                      </button>
                    </div>
                  ) : expandedCharItems.length === 0 ? (
                    <div className="flex min-h-48 items-center justify-center text-xs text-muted-foreground">
                      <span>没有匹配的演员参考图</span>
                    </div>
                  ) : (
                    <>
                      {expandedCharDetailQuery.isError && (
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
                          <span>完整演员参考图加载失败，当前仅显示缓存预览</span>
                          <button
                            type="button"
                            onClick={() => void expandedCharDetailQuery.refetch()}
                            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-destructive/35 bg-card px-2.5 text-xs font-semibold text-foreground hover:bg-secondary"
                          >
                            <RotateCcwIcon className="size-3" />
                            <span>重试</span>
                          </button>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                        {expandedCharItems.map((item) => {
                          const isAnchor = item.id === expandedCharacter.anchorItemId
                          const isCover = item.imageUrl === expandedCharacter.coverUrl
                          return renderCard({
                            key: item.id,
                            thumbUrl: toPrivateThumbUrl(item.imageUrl),
                            fullUrl: item.imageUrl,
                            title: item.title || expandedCharacter.name,
                            badge: isAnchor ? '默认参考' : isCover ? '封面' : undefined,
                            imageFit: item.kind === 'sheet' ? 'contain' : 'cover',
                            isCurrent: isCurrentUrl(item.imageUrl),
                            onSelect: () => {
                              onSelectImage({
                                imageUrl: item.imageUrl,
                                title: expandedCharacter.name,
                                sourceKind: 'vault',
                                sourceBadge: item.kind === 'sheet' ? '设定图' : '演员卡',
                              })
                              handleClose(false)
                            },
                          })
                        })}
                      </div>
                    </>
                  )}
                </div>
              ) : filteredCharacters.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>
                    {allCharacters.length === 0
                      ? '还没有创建演员卡，生成满意角色后可一键存入'
                      : '没有匹配的演员卡'}
                  </span>
                  {allCharacters.length === 0 && (
                    <Link
                      to="/cast"
                      onClick={() => handleClose(false)}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                    >
                      <ContactRoundIcon className="size-3.5 text-[#D9381E]" />
                      <span>前往我的演员卡</span>
                    </Link>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                  {filteredCharacters.map((char) => {
                    const effectiveUrl = char.anchorUrl || char.coverUrl
                    return (
                    <div
                      key={char.id}
                      className={cn(
                        'group relative flex flex-col overflow-hidden rounded-xl border bg-card transition-[transform,border-color] duration-150 hover:-translate-y-0.5 focus-within:ring-2 focus-within:ring-ring',
                        isCurrentUrl(effectiveUrl) || isCurrentUrl(char.coverUrl)
                          ? 'border-[#E5A918] ring-1 ring-[#E5A918]/45'
                          : 'border-border/80 hover:border-[#E5A918]'
                      )}
                    >
                      <button
                        type="button"
                        title={char.tagline ? `${char.name} · ${char.tagline}` : char.name}
                        onClick={() => {
                          onSelectImage({
                            imageUrl: effectiveUrl,
                            title: char.name,
                            sourceKind: 'vault',
                            sourceBadge: char.hasSheetAnchor ? '设定图' : '演员卡',
                          })
                          handleClose(false)
                        }}
                        className="flex w-full flex-1 cursor-pointer flex-col text-left focus:outline-none"
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
                          <img
                            src={toPrivateThumbUrl(char.coverUrl)}
                            alt={char.name}
                            loading="lazy"
                            decoding="async"
                            className="size-full object-cover object-top transition-transform duration-240 group-hover:scale-[1.04]"
                          />
                          {isCurrentUrl(effectiveUrl) || isCurrentUrl(char.coverUrl) ? (
                            <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-[#E5A918] px-2 py-0.5 text-xs font-semibold text-[#171512]">
                              当前
                            </span>
                          ) : char.hasSheetAnchor ? (
                            <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-[#19857B]/92 px-2 py-0.5 text-xs font-semibold text-white">
                              设定图
                            </span>
                          ) : null}
                          <span className="pointer-events-none absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-[#C42F16] text-white opacity-0 shadow-xs transition-opacity duration-150 group-hover:opacity-100">
                            <CheckIcon className="size-3.5 stroke-[2.5]" />
                          </span>
                        </div>
                        <div className="px-2 py-1.5">
                          <div className="truncate text-xs font-semibold text-foreground">
                            {char.name}
                          </div>
                        </div>
                      </button>

                      {char.itemCount > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            playBrassDialTick()
                            setSearchText('')
                            setDebouncedQuery('')
                            setExpandedCharId(char.id)
                          }}
                          className="absolute bottom-9 left-1.5 z-10 cursor-pointer rounded-full bg-black/78 px-2 py-0.5 font-mono text-xs text-white hover:bg-black/92"
                        >
                          全部 {char.itemCount} 张
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`查看大图：${char.name}`}
                        title="查看大图"
                        onClick={(e) => {
                          e.stopPropagation()
                          setPreviewItem({ url: effectiveUrl, title: char.name })
                        }}
                        className="absolute top-1.5 right-1.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/72 text-white opacity-100 transition-opacity duration-150 hover:bg-black/88 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                      >
                        <ZoomInIcon className="size-3.5" />
                      </button>
                    </div>
                  )
                  })}
                </div>
              )
            ) : effectiveTab === 'vault' ? (
              vaultAssetsQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                  <span>加载我的素材中…</span>
                </div>
              ) : vaultAssetsQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载我的素材失败，请重试</span>
                  <button
                    type="button"
                    onClick={() => void vaultAssetsQuery.refetch()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试</span>
                  </button>
                </div>
              ) : filteredVaultAssets.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>
                    {allVaultImageAssets.length === 0
                      ? '还没有已保存的素材，可在逆向拆图、角色设定或多人合影中存入'
                      : '没有匹配的素材'}
                  </span>
                  {allVaultImageAssets.length === 0 && (
                    <Link
                      to="/vault"
                      onClick={() => handleClose(false)}
                      className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                    >
                      <FolderHeartIcon className="size-3.5 text-[#D9381E]" />
                      <span>前往我的素材</span>
                    </Link>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                    {filteredVaultAssets.slice(0, localLimit).map((asset) => {
                      const dimLabel = VAULT_DIM_LABEL[asset.dimension] || '素材'
                      const fullUrl = asset.imageUrl!
                      return renderCard({
                        key: asset.id,
                        thumbUrl: toPrivateThumbUrl(fullUrl),
                        fullUrl,
                        title: asset.title,
                        badge: asset.subType === 'character-sheet' ? '设定图' : dimLabel,
                        isCurrent: isCurrentUrl(fullUrl),
                        onSelect: () => {
                          if (onSelectVaultAsset) {
                            onSelectVaultAsset(asset)
                          } else {
                            onSelectImage({
                              imageUrl: fullUrl,
                              title: asset.title,
                              sourceKind: 'vault',
                            })
                          }
                          handleClose(false)
                        },
                      })
                    })}
                  </div>
                  {filteredVaultAssets.length > localLimit && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        onClick={() => setLocalLimit((n) => n + LOCAL_PAGE_SIZE)}
                        className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        加载更多（剩余 {filteredVaultAssets.length - localLimit} 项）
                      </button>
                    </div>
                  )}
                </div>
              )
            ) : filteredWorks.length === 0 ? (
              <div className="flex h-full min-h-60 flex-col items-center justify-center gap-2.5 text-center text-xs text-muted-foreground">
                <span>
                  {validRecentWorks.length === 0 ? '我的作品里还没有作品' : '没有匹配的作品'}
                </span>
                {!recentWorks && historyHasMore && (
                  <button
                    type="button"
                    disabled={historyLoadingMore}
                    onClick={() => {
                      if (historyLoadingMore) return
                      setHistoryLoadingMore(true)
                      void loadMoreHistory()
                        .then(() => setLocalLimit((n) => n + LOCAL_PAGE_SIZE))
                        .finally(() => setHistoryLoadingMore(false))
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-3.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
                  >
                    {historyLoadingMore && (
                      <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                    )}
                    <span>{historyLoadingMore ? '加载中…' : '加载更早作品继续检索'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 min-[420px]:grid-cols-3 sm:grid-cols-4">
                  {filteredWorks.slice(0, localLimit).map((work) => {
                    const label = formatPickerWorkTitle(work)
                    return renderCard({
                      key: work.id,
                      thumbUrl: toPrivateThumbUrl(work.imageUrl),
                      fullUrl: work.imageUrl,
                      title: label,
                      visualOnly: true,
                      isCurrent: isCurrentUrl(work.imageUrl),
                      onSelect: () => {
                        onSelectImage({
                          imageUrl: work.imageUrl,
                          title: label,
                          sourceKind: 'works',
                        })
                        handleClose(false)
                      },
                    })
                  })}
                </div>
                {(filteredWorks.length > localLimit || (!recentWorks && historyHasMore)) && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      disabled={historyLoadingMore}
                      onClick={() => {
                        if (filteredWorks.length > localLimit) {
                          setLocalLimit((n) => n + LOCAL_PAGE_SIZE)
                        } else if (!recentWorks && historyHasMore && !historyLoadingMore) {
                          setHistoryLoadingMore(true)
                          void loadMoreHistory()
                            .then(() => setLocalLimit((n) => n + LOCAL_PAGE_SIZE))
                            .finally(() => setHistoryLoadingMore(false))
                        }
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
                    >
                      {historyLoadingMore && (
                        <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#E5A918]" />
                      )}
                      <span>
                        {historyLoadingMore
                          ? '加载更多作品中…'
                          : filteredWorks.length > localLimit
                            ? `加载更多（剩余 ${filteredWorks.length - localLimit} 件）`
                            : '加载更早的作品'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ImageViewer
        open={open && previewItem !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewItem(null)
        }}
        imageUrl={previewItem?.url ?? ''}
        title={previewItem?.title ?? '参考图预览'}
      />
    </>
  )
}, (prev, next) => !prev.open && !next.open)
