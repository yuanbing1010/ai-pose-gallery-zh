import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  BookmarkIcon,
  CheckIcon,
  FolderHeartIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  PersonStandingIcon,
  RotateCcwIcon,
  SearchIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { portraitsQuery, posesQuery } from '@/api/gallery'
import { ImageViewer } from '@/components/common/ImageViewer'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { fetchPublicGalleryItemsApi, fetchUserAssetsApi } from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { poseImagePath, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import type {
  GenerationHistoryItem,
  UserAssetDTO,
  UserAssetDimension,
} from '../../../shared/studio'

export type SourcePickerTab = 'gallery' | 'works' | 'vault' | 'portraits' | 'poses'

const GALLERY_PAGE_SIZE = 24
const LOCAL_PAGE_SIZE = 48

const VAULT_DIM_ORDER: readonly UserAssetDimension[] = [
  'portrait',
  'costume',
  'pose',
  'scene',
  'prop',
]

const VAULT_DIM_LABEL: Partial<Record<UserAssetDimension, string>> = {
  portrait: '人像',
  pose: '姿势',
  costume: '服装',
  scene: '场景',
  prop: '单品',
}

export interface ReferenceSourcePickerDialogProps {
  open: boolean
  activeTab: SourcePickerTab
  isLoggedIn: boolean
  recentWorks: GenerationHistoryItem[]
  title?: string
  worksLoginHint?: string
  showPortraitsTab?: boolean
  showPosesTab?: boolean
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
  isCurrent: boolean
  onSelect: () => void
}

function normalizeUrlForCompare(url?: string | null): string {
  return (url ?? '').trim()
}

export function ReferenceSourcePickerDialog({
  open,
  activeTab,
  isLoggedIn,
  recentWorks,
  title = '选择参考图',
  worksLoginHint = '登录后可从作品集选取参考图',
  showPortraitsTab = false,
  showPosesTab = false,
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
  const tab = activeTab
  const [searchText, setSearchText] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [sort, setSort] = useState<'popular' | 'latest'>('popular')
  const [vaultDimFilter, setVaultDimFilter] = useState<'all' | UserAssetDimension>('all')
  const [localLimit, setLocalLimit] = useState(LOCAL_PAGE_SIZE)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [previewItem, setPreviewItem] = useState<{ url: string; title: string } | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null)

  const normalizedCurrentUrl = normalizeUrlForCompare(currentImageUrl)
  const isCurrentUrl = useCallback(
    (url?: string | null) =>
      Boolean(normalizedCurrentUrl && url && normalizeUrlForCompare(url) === normalizedCurrentUrl),
    [normalizedCurrentUrl]
  )

  const handleTabSelect = (nextTab: SourcePickerTab) => {
    if (nextTab === tab) return
    playBrassDialTick()
    setSearchText('')
    setDebouncedQuery('')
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

  // 切 Tab / 排序 / 搜索 / 维度筛选时自动回顶，避免停留在上一个列表的滚动位置
  useEffect(() => {
    if (!open) return
    scrollContainerRef.current?.scrollTo({ top: 0 })
  }, [open, tab, sort, debouncedQuery, vaultDimFilter])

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
    queryKey: ['ref-source-gallery', sort, debouncedQuery],
    enabled: open && tab === 'gallery',
    initialPageParam: 0,
    staleTime: 60_000,
    queryFn: ({ pageParam }) =>
      fetchPublicGalleryItemsApi({
        sort,
        q: debouncedQuery || undefined,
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

  // 已登录打开弹窗即预取素材计数，避免首次切 Tab 时数字突然跳出
  const vaultAssetsQuery = useQuery({
    queryKey: ['ref-source-vault-assets', isLoggedIn],
    enabled: open && isLoggedIn,
    staleTime: 30_000,
    queryFn: () => fetchUserAssetsApi(),
  })

  const portraitLibraryQuery = useQuery({
    ...portraitsQuery,
    enabled: open && showPortraitsTab && tab === 'portraits',
  })

  const poseLibraryQuery = useQuery({
    ...posesQuery,
    enabled: open && showPosesTab && tab === 'poses',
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

  const filteredPoses = useMemo(() => {
    const items = poseLibraryQuery.data?.items ?? []
    const q = searchText.trim().toLowerCase()
    const matched = q
      ? items.filter((p) =>
          `${p.姿势名称 || ''} ${p.分类 || ''} ${p.体系 || ''} ${p.角度 || ''} ${p.检索 || ''}`
            .toLowerCase()
            .includes(q)
        )
      : items
    return matched.slice().sort((a, b) => {
      const isMultiA = /双人|多人|合影/.test(`${a.体系} ${a.分类} ${a.姿势名称}`) ? 0 : 1
      const isMultiB = /双人|多人|合影/.test(`${b.体系} ${b.分类} ${b.姿势名称}`) ? 0 : 1
      return isMultiA - isMultiB
    })
  }, [poseLibraryQuery.data?.items, searchText])

  const filteredPortraits = useMemo(() => {
    const items = portraitLibraryQuery.data ?? []
    const q = searchText.trim().toLowerCase()
    const matched = q
      ? items.filter((p) =>
          `${p.发型名称 || ''} ${p.标题 || ''} ${p.分区 || ''} ${p.发长 || ''} ${p.检索 || ''}`
            .toLowerCase()
            .includes(q)
        )
      : items
    return matched
      .slice()
      .sort((a, b) => Number(Boolean(b.精选 || b.热门)) - Number(Boolean(a.精选 || a.热门)))
  }, [portraitLibraryQuery.data, searchText])

  const allVaultImageAssets = useMemo(
    () =>
      (vaultAssetsQuery.data?.assets ?? [])
        .filter((a) => a.assetFormat === 'image' && Boolean(a.imageUrl))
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
    const q = searchText.trim().toLowerCase()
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
  }, [allVaultImageAssets, effectiveVaultDimFilter, searchText])

  const filteredWorks = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    if (!q) return recentWorks
    return recentWorks.filter((w) =>
      `${w.recipeSummary || ''}`.toLowerCase().includes(q)
    )
  }, [recentWorks, searchText])

  const hasMoreCurrentTab =
    tab === 'gallery'
      ? Boolean(galleryQuery.hasNextPage)
      : tab === 'poses' && showPosesTab
        ? localLimit < filteredPoses.length
        : tab === 'portraits' && showPortraitsTab
          ? localLimit < filteredPortraits.length
          : false

  const isFetchingMore = tab === 'gallery' && galleryQuery.isFetchingNextPage

  const handleLoadMore = useCallback(() => {
    if (tab === 'gallery') {
      if (galleryQuery.hasNextPage && !galleryQuery.isFetchingNextPage) {
        void galleryQuery.fetchNextPage()
      }
    } else if (tab === 'poses' || tab === 'portraits') {
      setLocalLimit((n) => n + LOCAL_PAGE_SIZE)
    }
  }, [tab, galleryQuery])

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
  }, [open, hasMoreCurrentTab, handleLoadMore, galleryItems.length, localLimit])

  const showToolbar = isLoggedIn || (tab !== 'vault' && tab !== 'works')
  const showVaultDimChips = tab === 'vault' && isLoggedIn && availableVaultDims.length >= 2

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
        <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
          <img
            src={card.thumbUrl}
            alt={card.title}
            loading="lazy"
            className="size-full object-cover object-top transition-transform duration-240 group-hover:scale-[1.04]"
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
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/78 via-black/35 to-transparent px-2.5 pt-6 pb-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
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
        className="absolute top-1.5 right-1.5 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/62 text-white opacity-0 backdrop-blur-xs transition-opacity duration-150 hover:bg-black/82 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none group-hover:opacity-100"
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

          {/* 紧凑单行顶栏：标题 + 来源 Tab + 本地上传 */}
          <DialogHeader className="border-b border-border/80 px-5 py-3 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2.5 pr-8">
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <DialogTitle className="shrink-0 text-base font-bold tracking-tight text-foreground">
                  {title}
                </DialogTitle>

                <div
                  role="tablist"
                  aria-label="图片来源"
                  className="no-scrollbar inline-flex h-8.5 max-w-full items-center overflow-x-auto rounded-full border border-border/85 bg-secondary/50 p-0.5"
                >
                  {showPosesTab && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'poses'}
                      onClick={() => handleTabSelect('poses')}
                      className={cn(
                        'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                        tab === 'poses'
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
                      aria-selected={tab === 'portraits'}
                      onClick={() => handleTabSelect('portraits')}
                      className={cn(
                        'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                        tab === 'portraits'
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
                    aria-selected={tab === 'gallery'}
                    onClick={() => handleTabSelect('gallery')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                      tab === 'gallery'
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
                    aria-selected={tab === 'vault'}
                    onClick={() => handleTabSelect('vault')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                      tab === 'vault'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <BookmarkIcon className="size-3.5" />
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
                    aria-selected={tab === 'works'}
                    onClick={() => handleTabSelect('works')}
                    className={cn(
                      'inline-flex h-full shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                      tab === 'works'
                        ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    <FolderHeartIcon className="size-3.5" />
                    <span>作品集</span>
                    {isLoggedIn && recentWorks.length > 0 && (
                      <span className="font-mono text-xs tabular-nums opacity-75">
                        {recentWorks.length}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {onSelectLocalFile && (
                <button
                  type="button"
                  title={`上传本地图片（也支持拖入或 ${formatShortcut('V')} 粘贴）`}
                  onClick={() => {
                    playBrassDialTick()
                    fileInputRef.current?.click()
                  }}
                  className="inline-flex h-8.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/75 hover:bg-secondary/60"
                >
                  <UploadIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  <span>{localUploadLabel}</span>
                </button>
              )}
            </div>
          </DialogHeader>

          {/* 搜索、排序与素材维度快筛工具条 */}
          {showToolbar && (
            <div className="space-y-2 border-b border-border/70 bg-secondary/25 px-5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-border/85 bg-card px-3 py-1.5 focus-within:border-[#E5A918]/65">
                  <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => {
                      setSearchText(e.target.value)
                      setLocalLimit(LOCAL_PAGE_SIZE)
                    }}
                    placeholder={
                      tab === 'poses'
                        ? '搜索姿势库（如双人、站姿、坐姿）…'
                        : tab === 'portraits'
                          ? '搜索人像库发型或风格…'
                          : tab === 'gallery'
                            ? '搜索画廊作品…'
                            : tab === 'vault'
                              ? '搜索素材…'
                              : '搜索作品集…'
                    }
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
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

                {tab === 'gallery' && (
                  <div className="inline-flex h-8 shrink-0 items-center rounded-full border border-border/85 bg-card p-0.5 text-xs">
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
            {tab === 'poses' && showPosesTab ? (
              poseLibraryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载姿势库中…</span>
                </div>
              ) : filteredPoses.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有匹配的姿势参考</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                    {filteredPoses.slice(0, localLimit).map((item) => {
                      const thumb = poseThumbPath(item, false)
                      const full = poseImagePath(item, false)
                      const label = (item.姿势名称 || item.分类 || '姿势参考').trim()
                      return renderCard({
                        key: item.id,
                        thumbUrl: thumb,
                        fullUrl: full,
                        title: label,
                        badge: item.分类 || undefined,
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
            ) : tab === 'portraits' && showPortraitsTab ? (
              portraitLibraryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载人像库中…</span>
                </div>
              ) : filteredPortraits.length === 0 ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>没有匹配的人像参考</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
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
            ) : tab === 'gallery' ? (
              galleryQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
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
                  <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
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
                          <LoaderCircleIcon className="size-3.5 animate-spin text-[#E5A918]" />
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
                  {tab === 'vault' ? '登录后可从素材选取参考图' : worksLoginHint}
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
            ) : tab === 'vault' ? (
              vaultAssetsQuery.isLoading ? (
                <div className="flex h-full min-h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                  <span>加载素材中…</span>
                </div>
              ) : vaultAssetsQuery.isError ? (
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-center text-xs text-muted-foreground">
                  <span>加载素材失败，请重试</span>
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
                <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <span>
                    {allVaultImageAssets.length === 0
                      ? '还没有已保存的素材，可在灵感拆图或角色设定中存入'
                      : '没有匹配的素材'}
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                  {filteredVaultAssets.map((asset) => {
                    const dimLabel = VAULT_DIM_LABEL[asset.dimension] || '素材'
                    const fullUrl = asset.imageUrl!
                    return renderCard({
                      key: asset.id,
                      thumbUrl: fullUrl,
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
              )
            ) : filteredWorks.length === 0 ? (
              <div className="flex h-full min-h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                <span>
                  {recentWorks.length === 0 ? '作品集里还没有作品' : '没有匹配的作品'}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {filteredWorks.map((work) => {
                  const label = work.recipeSummary || '作品集'
                  return renderCard({
                    key: work.id,
                    thumbUrl: work.imageUrl,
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
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ImageViewer
        open={previewItem !== null}
        onOpenChange={(next) => {
          if (!next) setPreviewItem(null)
        }}
        imageUrl={previewItem?.url ?? ''}
        title={previewItem?.title ?? '参考图预览'}
      />
    </>
  )
}
