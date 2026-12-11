import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BookmarkIcon,
  CheckIcon,
  CopyIcon,
  ImagesIcon,
  LayersIcon,
  LoaderCircleIcon,
  SearchIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import {
  canPrimaryRemixGalleryItem,
  hasPublicRecipeSlots,
} from '@/components/gallery/galleryUtils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { fetchMyGalleryBookmarksApi, fetchPublicGalleryItemsApi } from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioStore } from '@/store/studioStore'
import type {
  GalleryCreationKind,
  GalleryItemDTO,
} from '@/types/gallery'

const KIND_OPTIONS: Array<{ id: 'all' | GalleryCreationKind | 'bookmarks'; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'bookmarks', label: '收藏' },
  { id: 't2i', label: '文生图' },
  { id: 'i2i_redraw', label: '参考转绘' },
  { id: 'recipe', label: '参考组合' },
  { id: 'visual_ref', label: '纯图参考' },
]

function kindLabel(kind: GalleryCreationKind): string {
  if (kind === 'i2i_redraw') return '参考转绘'
  if (kind === 'visual_ref') return '纯图参考'
  if (kind === 'recipe') return '参考组合'
  return '文生图'
}

export interface StudioInspirationDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

function cleanInspirationDisplayText(raw: string): string {
  return raw
    .replace(/^\s*(?:[▼▲●◆■▶▪•]+|#{1,6}\s*|【[^】]{1,12}】\s*)+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export const StudioInspirationDrawer = memo(function StudioInspirationDrawer({
  open,
  onOpenChange,
}: StudioInspirationDrawerProps) {
  const userId = useStudioStore((s) => s.user?.id ?? null)
  const { applyGalleryRemix, openAuthModal } = useStudioActions()
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [kind, setKind] = useState<'all' | GalleryCreationKind | 'bookmarks'>('all')
  const [items, setItems] = useState<GalleryItemDTO[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [previewItem, setPreviewItem] = useState<GalleryItemDTO | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [prevDrawerUserId, setPrevDrawerUserId] = useState<string | null>(userId)
  if (userId !== prevDrawerUserId) {
    setPrevDrawerUserId(userId)
    setItems([])
    setTotal(0)
    setPreviewItem(null)
    setLoadError(false)
  }

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQuery(searchInput.trim()), 260)
    return () => window.clearTimeout(t)
  }, [searchInput])

  const bookmarkUserId = kind === 'bookmarks' ? userId : null
  const reqSeqRef = useRef(0)

  useEffect(() => {
    if (!open) return
    if (kind === 'bookmarks' && !bookmarkUserId) return
    const reqSeq = ++reqSeqRef.current
    let active = true
    const timer = window.setTimeout(() => {
      setLoading(true)
      setLoadError(false)
      const req =
        kind === 'bookmarks'
          ? fetchMyGalleryBookmarksApi(24, 0)
          : fetchPublicGalleryItemsApi({
              sort: 'popular',
              kind,
              q: debouncedQuery || undefined,
              limit: 24,
              offset: 0,
            })
      void req
        .then((res) => {
          if (!active || reqSeq !== reqSeqRef.current) return
          setItems(res.items || [])
          setTotal(res.total || 0)
        })
        .catch(() => {
          if (!active || reqSeq !== reqSeqRef.current) return
          setItems([])
          setTotal(0)
          setLoadError(true)
        })
        .finally(() => {
          if (active && reqSeq === reqSeqRef.current) setLoading(false)
        })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [open, kind, debouncedQuery, bookmarkUserId, reloadTick])

  const visibleItems = useMemo(() => {
    if (kind !== 'bookmarks') return items
    const q = debouncedQuery.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) =>
      `${item.title || ''} ${item.promptZh || ''} ${item.promptText || ''} ${item.authorName || ''} ${item.xAuthorHandle || ''}`
        .toLowerCase()
        .includes(q)
    )
  }, [kind, items, debouncedQuery])

  const handleLoadMore = async () => {
    if (loadingMore || items.length >= total) return
    const reqSeq = reqSeqRef.current
    setLoadingMore(true)
    try {
      const res =
        kind === 'bookmarks'
          ? await fetchMyGalleryBookmarksApi(24, items.length)
          : await fetchPublicGalleryItemsApi({
              sort: 'popular',
              kind,
              q: debouncedQuery || undefined,
              limit: 24,
              offset: items.length,
            })
      if (reqSeq !== reqSeqRef.current) return
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id))
        const added = (res.items || []).filter((x) => !seen.has(x.id))
        return [...prev, ...added]
      })
      setTotal(res.total || total)
    } finally {
      if (reqSeq === reqSeqRef.current) setLoadingMore(false)
    }
  }

  const handleApply = (
    item: GalleryItemDTO,
    options?: { includeReferenceImages?: boolean; useArtworkAsReference?: boolean }
  ) => {
    const live = useStudioStore.getState()
    const hadExisting = Boolean(
      live.userPrompt.trim() ||
        live.sceneNote.trim() ||
        live.recipe.portrait ||
        live.recipe.costume ||
        live.recipe.pose ||
        (live.recipe.extraImages?.length ?? 0) > 0
    )
    const snapshot = {
      studioMode: live.studioMode,
      userPrompt: live.userPrompt,
      sceneNote: live.sceneNote,
      aspectRatio: live.aspectRatio,
      stylePreset: live.stylePreset,
      activeCustomStyleCard: live.activeCustomStyleCard,
      activeCameraCard: live.activeCameraCard,
      remixGallerySource: live.remixGallerySource,
      selectedProvider: live.selectedProvider,
      selectedProfileByProvider: { ...live.selectedProfileByProvider },
      textToImageMode: live.textToImageMode,
      recipe: {
        portrait: live.recipe.portrait ?? null,
        costume: live.recipe.costume ?? null,
        pose: live.recipe.pose ?? null,
        extraImages: [...(live.recipe.extraImages || [])],
      },
    }
    playBrassDialTick()
    applyGalleryRemix(item, { ...options, silent: hadExisting })
    if (hadExisting) {
      toast.success('已填入画廊灵感，原有创作内容已覆盖', {
        duration: 5000,
        action: {
          label: '撤销',
          onClick: () => {
            const store = useStudioStore.getState()
            store.setStudioMode(snapshot.studioMode)
            store.setUserPrompt(snapshot.userPrompt)
            store.setSceneNote(snapshot.sceneNote)
            store.setAspectRatio(snapshot.aspectRatio)
            store.setStylePreset(snapshot.stylePreset)
            store.setActiveCustomStyleCard(snapshot.activeCustomStyleCard)
            store.setActiveCameraCard(snapshot.activeCameraCard)
            store.setRemixGallerySource(snapshot.remixGallerySource)
            store.setSelectedProvider(snapshot.selectedProvider)
            const prevProf = snapshot.selectedProfileByProvider[snapshot.selectedProvider]
            if (prevProf) {
              store.setSelectedProfileForProvider(snapshot.selectedProvider, prevProf)
            }
            store.setTextToImageMode(snapshot.textToImageMode)
            store.setRecipe(snapshot.recipe)
          },
        },
      })
    }
    onOpenChange(false)
  }

  const resolveItemPrompt = (item: GalleryItemDTO): string => {
    if (!item.promptPublic) return ''
    return (item.promptText || item.promptZh || '').trim()
  }

  const canRemixItem = (item: GalleryItemDTO): boolean =>
    canPrimaryRemixGalleryItem(item) &&
    (hasPublicRecipeSlots(item) || Boolean(resolveItemPrompt(item)))

  const handleCopyPrompt = async (item: GalleryItemDTO) => {
    const text = resolveItemPrompt(item)
    if (!text) {
      toast.info('该作品未附带公开画面描述')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(item.id)
      toast.success('已复制画面描述')
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr))
      }, 1600)
    } catch {
      toast.error('复制失败')
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) setPreviewItem(null)
        onOpenChange(next)
      }}
    >
      <SheetContent
        side="right"
        className="z-[60] flex flex-col gap-0 border-l border-border bg-background p-0 text-foreground data-[side=right]:w-[92vw] sm:data-[side=right]:max-w-[540px] lg:data-[side=right]:max-w-[640px]"
      >
        <SheetHeader className="shrink-0 border-b border-border/80 px-4 py-3.5 pr-12 text-left">
          <div className="flex items-center justify-between gap-2">
            <SheetTitle className="flex items-center gap-2 text-base font-extrabold tracking-tight">
              <ImagesIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
              <span>画廊</span>
              {!(kind === 'bookmarks' && !userId) && total > 0 && (
                <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                  {total}
                </span>
              )}
            </SheetTitle>
            <Link
              to="/gallery"
              onClick={() => onOpenChange(false)}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>完整画廊</span>
              <ArrowUpRightIcon className="size-3.5" />
            </Link>
          </div>
        </SheetHeader>

        {previewItem ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-4">
            <button
              type="button"
              onClick={() => setPreviewItem(null)}
              className="mb-3 inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span>返回列表</span>
            </button>

            {previewItem.imageUrl ? (
              <div className="overflow-hidden rounded-2xl border border-border bg-secondary/45">
                <img
                  src={previewItem.imageUrl}
                  alt={previewItem.title}
                  className="max-h-[340px] w-full object-contain"
                />
              </div>
            ) : null}

            {previewItem.referenceImages && previewItem.referenceImages.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 text-xs font-semibold text-muted-foreground">
                  参考原图 ({previewItem.referenceImages.length})
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {previewItem.referenceImages.map((ref, idx) => (
                    <img
                      key={`${ref.r2Key || ref.url}-${idx}`}
                      src={ref.thumbUrl || ref.url}
                      alt={`参考图 ${idx + 1}`}
                      className="size-16 shrink-0 rounded-xl border border-border object-cover"
                    />
                  ))}
                </div>
              </div>
            )}

            {hasPublicRecipeSlots(previewItem) && previewItem.recipePublic && (
              <div className="mt-3">
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                  <LayersIcon className="size-3.5" />
                  <span>参考组合</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['姿势', previewItem.recipePublic.pose],
                      ['服装', previewItem.recipePublic.costume],
                      ['人像', previewItem.recipePublic.portrait],
                    ] as const
                  ).map(([label, ref]) =>
                    ref ? (
                      <div
                        key={label}
                        className="overflow-hidden rounded-xl border border-border bg-secondary/45"
                      >
                        {ref.thumb && (
                          <img
                            src={referenceImageUrl(ref.thumb)}
                            alt={ref.name}
                            loading="lazy"
                            decoding="async"
                            className="aspect-square w-full object-cover"
                          />
                        )}
                        <div className="space-y-0.5 p-1.5">
                          <div className="text-xs text-muted-foreground">{label}</div>
                          <div className="truncate text-xs font-medium text-foreground">
                            {ref.name}
                          </div>
                        </div>
                      </div>
                    ) : null
                  )}
                </div>
              </div>
            )}

            <div className="mt-3.5 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">
                  {kindLabel(previewItem.creationKind)}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {previewItem.aspectRatio}
                </span>
                {previewItem.authorName && (
                  <span className="text-xs text-muted-foreground">
                    · {previewItem.authorName}
                  </span>
                )}
              </div>
              <h3 className="text-sm font-extrabold text-foreground">
                {cleanInspirationDisplayText(previewItem.title) || previewItem.title}
              </h3>
              {resolveItemPrompt(previewItem) && (
                <div className="rounded-xl border border-border/80 bg-secondary/45 p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-muted-foreground">画面描述</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt(previewItem)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-card hover:text-foreground"
                    >
                      {copiedId === previewItem.id ? (
                        <CheckIcon className="size-3 text-[#116E65] dark:text-[#4FD1C5]" />
                      ) : (
                        <CopyIcon className="size-3" />
                      )}
                      <span>{copiedId === previewItem.id ? '已复制' : '复制'}</span>
                    </button>
                  </div>
                  <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
                    {cleanInspirationDisplayText(resolveItemPrompt(previewItem)) ||
                      resolveItemPrompt(previewItem)}
                  </p>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border/80 pt-3">
              {(canRemixItem(previewItem) || Boolean(previewItem.imageUrl)) && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    handleApply(
                      previewItem,
                      canRemixItem(previewItem)
                        ? { includeReferenceImages: false }
                        : { useArtworkAsReference: true }
                    )
                  }
                  className="skin-accent-btn h-9 flex-1 rounded-full text-xs font-semibold"
                >
                  <SparklesIcon className="size-3.5" />
                  <span>{canRemixItem(previewItem) ? '做同款' : '以此图转绘'}</span>
                </Button>
              )}
              {previewItem.referenceImages &&
                previewItem.referenceImages.length > 0 &&
                Boolean(resolveItemPrompt(previewItem)) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleApply(previewItem, { includeReferenceImages: true })}
                  className="h-9 rounded-full px-4 text-xs font-semibold"
                >
                  <ImagesIcon className="size-3.5" />
                  <span>原图复现</span>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* 搜索与筛选栏 */}
            <div className="shrink-0 space-y-2 border-b border-border/80 bg-secondary/35 px-4 py-3">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="搜索标题、关键词或画面描述…"
                  className="h-10 rounded-xl bg-card pr-8 pl-8 text-base sm:h-9 sm:text-sm"
                />
                {searchInput && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchInput('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {KIND_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setKind(opt.id)}
                    className={cn(
                      'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors',
                      kind === opt.id
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 网格列表 */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
              {kind === 'bookmarks' && !userId ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <BookmarkIcon className="size-7 text-muted-foreground/60" />
                  <div className="text-sm font-bold text-foreground">登录后查看我的收藏</div>
                  <p className="text-xs text-muted-foreground">收藏画廊中的作品后，可随时在此一键套用</p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      onOpenChange(false)
                      openAuthModal('login')
                    }}
                    className="rounded-full text-xs"
                  >
                    立即登录
                  </Button>
                </div>
              ) : loading ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                  <span>{kind === 'bookmarks' ? '正在加载收藏…' : '正在加载画廊…'}</span>
                </div>
              ) : loadError ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <ImagesIcon className="size-7 text-muted-foreground/60" />
                  <div className="text-sm font-bold text-foreground">加载画廊失败</div>
                  <p className="text-xs text-muted-foreground">网络波动，请点击重试</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setReloadTick((n) => n + 1)}
                    className="rounded-full text-xs"
                  >
                    重新加载
                  </Button>
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
                  <ImagesIcon className="size-7 text-muted-foreground/60" />
                  <div className="text-sm font-bold text-foreground">
                    {kind === 'bookmarks' && items.length === 0
                      ? '还没有收藏任何作品'
                      : '暂无匹配的灵感作品'}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {kind === 'bookmarks' && items.length === 0
                      ? '在画廊看到喜欢的作品时点一下收藏即可出现在这里'
                      : '试试更换关键词或切换筛选条件'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {visibleItems.map((item) => (
                      <article
                        key={item.id}
                        className="group flex flex-col overflow-hidden rounded-2xl border border-border/85 bg-card transition-colors hover:border-foreground/30"
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewItem(item)}
                          className="relative aspect-[4/5] w-full cursor-pointer overflow-hidden bg-secondary/50 text-left"
                        >
                          {item.thumbUrl || item.imageUrl ? (
                            <img
                              src={item.thumbUrl || item.imageUrl}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover object-top transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none"
                            />
                          ) : (
                            <div className="flex size-full flex-col justify-end bg-gradient-to-b from-[#FAF7F0] to-[#F1ECE0] p-3 dark:from-[#26231F] dark:to-[#1C1A17]">
                              <p className="line-clamp-5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                                {cleanInspirationDisplayText(resolveItemPrompt(item)) ||
                                  cleanInspirationDisplayText(item.title) ||
                                  item.title}
                              </p>
                            </div>
                          )}
                          <span className="absolute top-2 left-2 rounded-full border border-border/60 bg-background/90 px-2 py-0.5 text-xs font-medium text-foreground">
                            {kindLabel(item.creationKind)}
                          </span>
                        </button>
                        <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                          <div>
                            <div className="line-clamp-1 text-xs font-bold text-foreground">
                              {cleanInspirationDisplayText(item.title) || item.title}
                            </div>
                            {resolveItemPrompt(item) && (
                              <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                                {cleanInspirationDisplayText(resolveItemPrompt(item))}
                              </p>
                            )}
                          </div>
                          {(canRemixItem(item) || Boolean(item.imageUrl)) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                handleApply(
                                  item,
                                  canRemixItem(item)
                                    ? { includeReferenceImages: false }
                                    : { useArtworkAsReference: true }
                                )
                              }
                              className="h-7 w-full rounded-full px-2.5 text-xs font-semibold"
                            >
                              {canRemixItem(item) ? '做同款' : '以此图转绘'}
                            </Button>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>

                  {items.length < total && (
                    <div className="mt-4 flex justify-center">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={loadingMore}
                        onClick={() => void handleLoadMore()}
                        className="rounded-full px-5 text-xs"
                      >
                        {loadingMore ? '加载中…' : `加载更多（已显示 ${items.length} / ${total}）`}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}, (prev, next) => !prev.open && !next.open)
