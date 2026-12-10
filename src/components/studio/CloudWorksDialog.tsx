import { memo, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRightIcon,
  BanIcon,
  CheckIcon,
  CheckSquareIcon,
  CircleAlertIcon,
  ClockIcon,
  DownloadIcon,
  FolderCheckIcon,
  FolderDownIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react'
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  getAutoSaveState,
  pickAutoSaveDirectory,
  reauthorizeAutoSaveDirectory,
  setAutoSaveEnabled,
  subscribeAutoSaveChange,
  type AutoSaveState,
} from '@/lib/autoSaveLocal'
import { formatAspectRatioLabel } from '@/lib/artists'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import { formatJobDuration, formatShortTime, isWorkshopExclusiveJob } from '@/lib/studioPromptChips'
import { cn } from '@/lib/utils'
import type { GenerationHistoryItem } from '@/types/gallery'

type StatusFilter = 'all' | 'succeeded' | 'processing' | 'queued' | 'failed'

export interface CloudWorksDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  history: GenerationHistoryItem[]
  historyTotal?: number
  foregroundJobId: string | null
  cancellingJobIds: Record<string, boolean>
  onRefresh: () => Promise<void>
  onLoadMore?: () => Promise<boolean>
  onOpenDetail: (item: GenerationHistoryItem) => void
  onFocusMonitor: (jobId: string) => void
  onCancelQueued: (jobId: string) => Promise<boolean>
  onApplyRecipe: (item: GenerationHistoryItem) => void
  onRegenerate: (item: GenerationHistoryItem) => void
  estimateRegenerateCost?: (item: GenerationHistoryItem) => number
  getRegenerateWarning?: (item: GenerationHistoryItem) => string | null
  onRequestDelete: (item: GenerationHistoryItem) => void
  onBatchDelete: (ids: string[]) => Promise<void>
}

function CloudWorksDialogInner({
  open,
  onOpenChange,
  history,
  historyTotal,
  foregroundJobId,
  cancellingJobIds,
  onRefresh,
  onLoadMore,
  onOpenDetail,
  onFocusMonitor,
  onCancelQueued,
  onApplyRecipe,
  onRegenerate,
  estimateRegenerateCost,
  getRegenerateWarning,
  onRequestDelete,
  onBatchDelete,
}: CloudWorksDialogProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [brushFilter, setBrushFilter] = useState<string>('all')
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [batchMode, setBatchMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [batchDeleting, setBatchDeleting] = useState(false)
  const [batchDeleteConfirmOpen, setBatchDeleteConfirmOpen] = useState(false)
  const [pendingRegenerateItem, setPendingRegenerateItem] = useState<GenerationHistoryItem | null>(
    null
  )
  const [autoSaveState, setAutoSaveState] = useState<AutoSaveState>({
    supported: false,
    enabled: false,
    directoryName: null,
    permission: 'none',
  })

  useEffect(() => {
    if (!open) {
      setBatchMode(false)
      setSelectedIds(new Set())
      return
    }
    let active = true
    const sync = () => {
      void getAutoSaveState().then((st) => {
        if (active) setAutoSaveState(st)
      })
    }
    sync()
    const unsub = subscribeAutoSaveChange(sync)
    return () => {
      active = false
      unsub()
    }
  }, [open])

  const handleQuickAutoSave = async () => {
    if (!autoSaveState.directoryName) {
      const next = await pickAutoSaveDirectory()
      if (next) setAutoSaveState(next)
      return
    }
    if (autoSaveState.enabled && autoSaveState.permission !== 'granted') {
      setAutoSaveState(await reauthorizeAutoSaveDirectory())
      return
    }
    setAutoSaveState(await setAutoSaveEnabled(!autoSaveState.enabled))
  }

  const brushOptions = useMemo(() => {
    const seen = new Set<string>()
    for (const item of history) {
      const name = item.profileName?.trim()
      if (name) seen.add(name)
    }
    return Array.from(seen)
  }, [history])

  const counts = useMemo(() => {
    const map = { all: history.length, succeeded: 0, processing: 0, queued: 0, failed: 0 }
    for (const item of history) {
      if (item.status === 'succeeded') map.succeeded += 1
      else if (item.status === 'processing') map.processing += 1
      else if (item.status === 'queued') map.queued += 1
      else map.failed += 1
    }
    return map
  }, [history])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return history.filter((item) => {
      if (statusFilter === 'succeeded' && item.status !== 'succeeded') return false
      if (statusFilter === 'processing' && item.status !== 'processing') return false
      if (statusFilter === 'queued' && item.status !== 'queued') return false
      if (
        statusFilter === 'failed' &&
        item.status !== 'failed' &&
        item.status !== 'cancelled'
      ) {
        return false
      }
      if (brushFilter !== 'all' && (item.profileName?.trim() || '') !== brushFilter) return false
      if (!q) return true
      const haystack = [
        item.recipeSummary,
        item.snapshot?.userPrompt || '',
        item.snapshot?.sceneNote || '',
        item.profileName || '',
        item.aspectRatio,
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }, [history, searchQuery, statusFilter, brushFilter])

  const deletableFilteredIds = useMemo(
    () =>
      filteredItems
        .filter((item) => item.status !== 'processing' && item.status !== 'queued')
        .map((item) => item.id),
    [filteredItems]
  )

  const hasActiveFilter =
    searchQuery.trim().length > 0 || statusFilter !== 'all' || brushFilter !== 'all'

  const resetFilters = () => {
    setSearchQuery('')
    setStatusFilter('all')
    setBrushFilter('all')
  }

  const handleRefresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleBatchMode = () => {
    const next = !batchMode
    setBatchMode(next)
    if (!next) setSelectedIds(new Set())
  }

  const handleSelectAllFiltered = () => {
    if (
      deletableFilteredIds.length > 0 &&
      deletableFilteredIds.every((id) => selectedIds.has(id))
    ) {
      setSelectedIds(new Set())
      return
    }
    setSelectedIds(new Set(deletableFilteredIds))
  }

  const handleBatchDeleteConfirm = async () => {
    const ids = Array.from(selectedIds)
    if (ids.length === 0 || batchDeleting) return
    setBatchDeleting(true)
    try {
      await onBatchDelete(ids)
      setSelectedIds(new Set())
      setBatchMode(false)
    } finally {
      setBatchDeleting(false)
    }
  }

  const resolveRegenCost = (item: GenerationHistoryItem | null): number => {
    if (!item) return 0
    return estimateRegenerateCost ? estimateRegenerateCost(item) : item.creditsCost
  }
  const pendingRegenCost = resolveRegenCost(pendingRegenerateItem)
  const pendingRegenWarning = pendingRegenerateItem
    ? getRegenerateWarning?.(pendingRegenerateItem) ?? null
    : null
  const effectiveTotal = Math.max(history.length, historyTotal ?? history.length)

  const statusTabs: Array<{ id: StatusFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: effectiveTotal },
    { id: 'succeeded', label: '已完成', count: counts.succeeded },
    { id: 'processing', label: '生成中', count: counts.processing },
    { id: 'queued', label: '排队中', count: counts.queued },
    { id: 'failed', label: '失败/取消', count: counts.failed },
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90dvh] w-[96vw] max-w-5xl flex-col gap-3 overflow-hidden rounded-[24px] p-4 sm:max-w-5xl sm:p-5">
        {/* 顶栏：左标题 + 右侧自动保存、刷新与批量管理 */}
        <DialogHeader className="flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 pr-8 text-left">
          <DialogTitle className="flex items-center gap-2 text-base font-extrabold tracking-tight sm:text-lg">
            <span>我的作品</span>
            {effectiveTotal > 0 && (
              <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
                {effectiveTotal}
              </span>
            )}
          </DialogTitle>

          <div className="flex flex-wrap items-center gap-1.5">
            {autoSaveState.supported && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleQuickAutoSave()}
                aria-label={
                  autoSaveState.enabled && autoSaveState.directoryName
                    ? autoSaveState.permission === 'granted'
                      ? `自动保存已开启：${autoSaveState.directoryName}`
                      : `重新授权自动保存文件夹：${autoSaveState.directoryName}`
                    : '自动保存设置'
                }
                title={
                  autoSaveState.enabled && autoSaveState.directoryName
                    ? autoSaveState.permission === 'granted'
                      ? `自动保存已开启：${autoSaveState.directoryName}`
                      : `需要重新授权文件夹：${autoSaveState.directoryName}`
                    : '选择本地文件夹，出图完成后自动保存到本地'
                }
                className={cn(
                  'h-8 rounded-full px-3 text-xs',
                  autoSaveState.enabled &&
                    autoSaveState.permission === 'granted' &&
                    'border-[#116E65]/45 bg-[#116E65]/10 text-[#116E65] hover:bg-[#116E65]/15 dark:border-[#4FD1C5]/40 dark:text-[#4FD1C5]'
                )}
              >
                {autoSaveState.enabled && autoSaveState.permission === 'granted' ? (
                  <FolderCheckIcon className="size-3.5" />
                ) : (
                  <FolderDownIcon className="size-3.5" />
                )}
                <span className="hidden sm:inline">
                  {autoSaveState.enabled && autoSaveState.directoryName
                    ? autoSaveState.permission === 'granted'
                      ? `自动保存 · ${autoSaveState.directoryName}`
                      : '重新授权保存'
                    : '自动保存'}
                </span>
              </Button>
            )}
            <Button asChild variant="outline" size="sm" className="h-8 rounded-full px-3 text-xs">
              <Link to="/works" onClick={() => onOpenChange(false)}>
                <span>完整作品页</span>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              className="h-8 rounded-full px-3 text-xs"
            >
              <RefreshCwIcon className={cn('size-3.5', refreshing && 'animate-spin')} />
              <span>刷新</span>
            </Button>
            {history.length > 0 && (
              <Button
                type="button"
                variant={batchMode ? 'default' : 'outline'}
                size="sm"
                onClick={toggleBatchMode}
                className="h-8 rounded-full px-3 text-xs"
              >
                <CheckSquareIcon className="size-3.5" />
                <span>{batchMode ? '退出批量' : '批量管理'}</span>
              </Button>
            )}
          </div>
        </DialogHeader>

        {/* 搜索与状态筛选栏 */}
        {history.length > 0 && (
          <div className="shrink-0 space-y-2 rounded-2xl border border-border/80 bg-secondary/55 p-2.5 dark:bg-muted/30">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索描述、参考或画笔…"
                  className="h-9 rounded-xl bg-card pr-8 pl-8 text-base sm:h-8 sm:text-sm"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {brushOptions.length > 0 && (
                  <Select value={brushFilter} onValueChange={setBrushFilter}>
                    <SelectTrigger
                      aria-label="按画笔筛选"
                      className="h-8 w-full rounded-xl bg-card text-xs sm:w-40"
                    >
                      <SelectValue placeholder="全部画笔" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">全部画笔</SelectItem>
                      {brushOptions.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}

                {hasActiveFilter && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={resetFilters}
                    className="h-8 shrink-0 rounded-xl px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    重置
                  </Button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="radiogroup"
                aria-label="按生成状态筛选"
                className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto"
              >
                {statusTabs.map((tab) => {
                  const active = statusFilter === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setStatusFilter(tab.id)}
                      className={cn(
                        'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                        active
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={cn(
                          'font-mono text-xs tabular-nums',
                          active ? 'text-background/80' : 'text-muted-foreground/80'
                        )}
                      >
                        {tab.count}
                      </span>
                    </button>
                  )
                })}
              </div>

              {batchMode && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={deletableFilteredIds.length === 0}
                    onClick={handleSelectAllFiltered}
                    className="h-7 rounded-full bg-card px-2.5 text-xs"
                  >
                    {deletableFilteredIds.length > 0 &&
                    deletableFilteredIds.every((id) => selectedIds.has(id))
                      ? '取消全选'
                      : `全选可删 (${deletableFilteredIds.length})`}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={selectedIds.size === 0 || batchDeleting}
                    onClick={() => setBatchDeleteConfirmOpen(true)}
                    className="h-7 rounded-full px-3 text-xs font-semibold"
                  >
                    {batchDeleting ? '删除中…' : `删除选中 (${selectedIds.size})`}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 主体列表区 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
          {history.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
              <SparklesIcon className="size-7 text-[#E5A918]" />
              <div className="text-sm font-bold text-foreground">暂无云端生成作品</div>
              <p className="text-xs text-muted-foreground">
                在创作台生成第一张作品后，将自动存档至此并支持跨设备回看。
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-14 text-center">
              <SearchIcon className="size-7 text-muted-foreground/60" />
              <div className="text-sm font-bold text-foreground">没有匹配的作品记录</div>
              <p className="text-xs text-muted-foreground">试试调整搜索关键词、状态或画笔筛选。</p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetFilters}
                  className="rounded-full text-xs"
                >
                  清除全部筛选
                </Button>
                {onLoadMore && history.length < effectiveTotal && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingMore}
                    onClick={async () => {
                      if (loadingMore) return
                      setLoadingMore(true)
                      try {
                        await onLoadMore()
                      } finally {
                        setLoadingMore(false)
                      }
                    }}
                    className="rounded-full text-xs"
                  >
                    {loadingMore && <LoaderCircleIcon className="size-3.5 animate-spin" />}
                    <span>{loadingMore ? '加载中…' : '加载更多云端作品'}</span>
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {filteredItems.map((h) => {
                const duration = formatJobDuration(h.startedAt ?? h.createdAt, h.finishedAt)
                const isPromptJob = h.snapshot?.generationMode === 'prompt'
                const isKitJob = isWorkshopExclusiveJob(h)
                const isRunningJob = h.status === 'processing' || h.status === 'queued'
                const descriptionText = isPromptJob
                  ? h.snapshot?.userPrompt?.trim() || ''
                  : h.snapshot?.sceneNote?.trim() || ''
                const deletable = !isRunningJob
                const selected = selectedIds.has(h.id)

                return (
                  <article
                    key={h.id}
                    className={cn(
                      'cv-card group flex overflow-hidden rounded-2xl border bg-card transition-colors',
                      selected
                        ? 'border-[var(--skin-accent)] ring-1 ring-[var(--skin-accent)]/60'
                        : 'border-border/85 hover:border-foreground/25'
                    )}
                  >
                    {/* 左侧封面舞台（固定宽高比例，点击进详情或批量勾选） */}
                    <div className="relative w-34 shrink-0 overflow-hidden bg-secondary/55 sm:w-42 dark:bg-muted/35">
                      {h.status === 'succeeded' && h.imageUrl ? (
                        <button
                          type="button"
                          aria-label={
                            batchMode
                              ? `选择作品：${h.recipeSummary}`
                              : `查看详情：${h.recipeSummary}`
                          }
                          onClick={() => {
                            if (batchMode && deletable) toggleSelect(h.id)
                            else onOpenDetail(h)
                          }}
                          className="block h-full min-h-[168px] w-full cursor-pointer overflow-hidden"
                        >
                          <img
                            src={toPrivateThumbUrl(h.imageUrl)}
                            alt={h.recipeSummary}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover object-top transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none"
                          />
                        </button>
                      ) : h.status === 'processing' ? (
                        <div className="flex h-full min-h-[168px] flex-col items-center justify-center gap-2 p-3 text-center">
                          <LoaderCircleIcon className="size-6 animate-spin text-[#E5A918]" />
                          <span className="text-xs font-semibold text-foreground">
                            {h.liveProgress?.message || '生成中…'}
                          </span>
                          {foregroundJobId !== h.id ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                onOpenChange(false)
                                onFocusMonitor(h.id)
                              }}
                              className="h-7 rounded-full border-[#E5A918]/55 px-2.5 text-xs font-semibold hover:bg-[#E5A918]/10"
                            >
                              在创作台查看
                            </Button>
                          ) : (
                            <span className="rounded-full bg-[#E5A918]/15 px-2 py-0.5 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                              前台展示中
                            </span>
                          )}
                        </div>
                      ) : h.status === 'queued' ? (
                        <div className="flex h-full min-h-[168px] flex-col items-center justify-center gap-1.5 p-3 text-center">
                          <ClockIcon className="size-6 text-[#855B00] dark:text-[#E5A918]" />
                          <span className="text-xs font-bold text-foreground">
                            第 {h.queueInfo?.position ?? '—'} 位
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {(h.queueInfo?.aheadCount ?? 0) > 0
                              ? `前有 ${h.queueInfo!.aheadCount} 项`
                              : '即将轮到'}
                          </span>
                          {foregroundJobId !== h.id && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                onOpenChange(false)
                                onFocusMonitor(h.id)
                              }}
                              className="mt-1 h-7 rounded-full px-2 text-xs"
                            >
                              在创作台查看
                            </Button>
                          )}
                        </div>
                      ) : h.status === 'cancelled' ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (batchMode && deletable) toggleSelect(h.id)
                            else onOpenDetail(h)
                          }}
                          className="flex h-full min-h-[168px] w-full flex-col items-center justify-center gap-1.5 p-3 text-center"
                        >
                          <BanIcon className="size-5 text-muted-foreground" />
                          <span className="text-xs font-semibold text-foreground">已取消排队</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (batchMode && deletable) toggleSelect(h.id)
                            else onOpenDetail(h)
                          }}
                          className="flex h-full min-h-[168px] w-full flex-col items-center justify-center gap-1.5 p-3 text-center"
                        >
                          <CircleAlertIcon className="size-5 text-destructive" />
                          <span className="text-xs font-semibold text-destructive">生成失败</span>
                        </button>
                      )}

                      {/* 左上角时间戳胶囊（去除滚动列表内高频 backdrop-blur） */}
                      <span className="pointer-events-none absolute top-2 left-2 rounded-full border border-border/60 bg-background/92 px-2 py-0.5 font-mono text-xs font-medium tabular-nums text-foreground">
                        {formatShortTime(h.createdAt)}
                      </span>

                      {/* 批量模式下右上角勾选徽章 */}
                      {batchMode && deletable && (
                        <button
                          type="button"
                          aria-label={selected ? '取消选中' : '选中此项'}
                          onClick={() => toggleSelect(h.id)}
                          className={cn(
                            'absolute top-2 right-2 flex size-6 items-center justify-center rounded-full border transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-90',
                            selected
                              ? 'border-[#D9381E] bg-[#D9381E] text-white'
                              : 'border-border bg-background/90 text-transparent hover:border-foreground'
                          )}
                        >
                          <CheckIcon className="size-3.5" />
                        </button>
                      )}
                    </div>

                    {/* 右侧结构化元信息与快捷操作 */}
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2 p-3">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (batchMode && deletable) {
                                toggleSelect(h.id)
                              } else {
                                onOpenDetail(h)
                              }
                            }}
                            className="min-w-0 flex-1 text-left text-xs font-extrabold leading-snug text-foreground hover:underline sm:text-sm"
                          >
                            <span className="line-clamp-1">{h.recipeSummary}</span>
                          </button>
                        </div>

                        {/* 标签行：画笔、画幅分辨率、耗时、积分 */}
                        <div className="flex flex-wrap items-center gap-1 text-xs">
                          <span className="rounded-md border border-border/80 bg-secondary/55 px-1.5 py-0.5 font-medium text-foreground dark:bg-muted/40">
                            {h.profileName || '默认画笔'}
                          </span>
                          <span className="rounded-md border border-border/80 bg-secondary/55 px-1.5 py-0.5 text-foreground dark:bg-muted/40">
                            {formatAspectRatioLabel(h.aspectRatio)}
                            {h.resolution ? (
                              <>
                                {' · '}
                                <span className="font-mono tabular-nums">{h.resolution}</span>
                              </>
                            ) : null}
                          </span>
                          {duration && (
                            <span className="rounded-md border border-border/80 bg-secondary/55 px-1.5 py-0.5 font-mono tabular-nums text-muted-foreground dark:bg-muted/40">
                              {duration}
                            </span>
                          )}
                          <span
                            className={cn(
                              'rounded-md px-1.5 py-0.5 font-semibold',
                              h.creditsRefunded > 0
                                ? 'bg-[#116E65]/12 text-[#116E65] dark:text-[#4FD1C5]'
                                : 'bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                            )}
                          >
                            {h.creditsRefunded > 0 ? (
                              <>
                                已退 <span className="font-mono tabular-nums">{h.creditsRefunded}</span> 积分
                              </>
                            ) : (
                              <>
                                <span className="font-mono tabular-nums">{h.creditsCost}</span> 积分
                              </>
                            )}
                          </span>
                        </div>

                        {/* 细节或错误摘要（无额外描述时留空，不堆砌占位废话） */}
                        {(h.status === 'failed' || h.status === 'cancelled' || descriptionText) && (
                          <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {h.status === 'failed' || h.status === 'cancelled'
                              ? h.errorMessage || '任务未生成成图'
                              : descriptionText}
                          </p>
                        )}
                      </div>

                      {/* 底部高频操作栏（最多 4 项清晰操作；其余对比/设为参考/衍生工具在点击封面进入详情后使用） */}
                      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border/70 pt-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {h.snapshot?.recipe && !isKitJob && !h.snapshot?.localEdit && (
                            <>
                              <button
                                type="button"
                                title={isPromptJob ? '套用该作品的创作参数' : '套用该作品的参考与参数'}
                                onClick={() => onApplyRecipe(h)}
                                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border/75 bg-background px-2 text-xs font-medium text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95"
                              >
                                <RotateCcwIcon className="size-3" />
                                <span>套用</span>
                              </button>
                              {!isRunningJob && (() => {
                                const regenCost = resolveRegenCost(h)
                                return (
                                  <button
                                    type="button"
                                    title={
                                      regenCost > 0
                                        ? `沿用原参数重新生成（预计 ${regenCost} 积分）`
                                        : '沿用原参数重新生成'
                                    }
                                    onClick={() => setPendingRegenerateItem(h)}
                                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border/75 bg-background px-2 text-xs font-semibold text-[var(--skin-accent)] transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-[var(--skin-accent)]/10 active:scale-95"
                                  >
                                    <SparklesIcon className="size-3" />
                                    <span>重新生成</span>
                                  </button>
                                )
                              })()}
                            </>
                          )}

                          {h.status === 'succeeded' && h.imageUrl && (
                            <a
                              href={h.imageUrl}
                              download={downloadFileName(`character-${h.id}`, h.imageUrl)}
                              title="下载原图"
                              aria-label="下载原图"
                              className="inline-flex size-7 items-center justify-center rounded-lg border border-border/75 bg-background text-foreground transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-95"
                            >
                              <DownloadIcon className="size-3.5" />
                            </a>
                          )}
                        </div>

                        {h.status === 'queued' ? (
                          <button
                            type="button"
                            disabled={Boolean(cancellingJobIds[h.id])}
                            onClick={() => void onCancelQueued(h.id)}
                            className="inline-flex h-7 items-center rounded-lg bg-destructive/12 px-2 text-xs font-semibold text-destructive transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-destructive/20 active:scale-95 disabled:opacity-40"
                          >
                            {cancellingJobIds[h.id] ? '取消中…' : '取消排队'}
                          </button>
                        ) : deletable ? (
                          <button
                            type="button"
                            title="删除此作品"
                            aria-label="删除此作品"
                            onClick={() => onRequestDelete(h)}
                            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-[scale,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-destructive/12 hover:text-destructive active:scale-95"
                          >
                            <Trash2Icon className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
            {onLoadMore && history.length < effectiveTotal && (
              <div className="mt-4 flex justify-center pb-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={async () => {
                    if (loadingMore) return
                    setLoadingMore(true)
                    try {
                      await onLoadMore()
                    } finally {
                      setLoadingMore(false)
                    }
                  }}
                  className="h-8 rounded-full px-5 text-xs font-semibold"
                >
                  {loadingMore && <LoaderCircleIcon className="size-3.5 animate-spin" />}
                  <span>
                    {loadingMore
                      ? '加载中…'
                      : `加载更多（已显示 ${history.length} / ${effectiveTotal}）`}
                  </span>
                </Button>
              </div>
            )}
          </>
          )}
        </div>
      </DialogContent>

      <AlertDialog open={batchDeleteConfirmOpen} onOpenChange={setBatchDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认永久删除选中的 {selectedIds.size} 件作品？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              将从我的作品永久移除这 {selectedIds.size} 条记录及对应成图，删除后不可恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={batchDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={batchDeleting}
              onClick={(e) => {
                e.preventDefault()
                void handleBatchDeleteConfirm().then(() => setBatchDeleteConfirmOpen(false))
              }}
            >
              {batchDeleting ? '删除中…' : `确认删除 (${selectedIds.size})`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingRegenerateItem !== null}
        onOpenChange={(next) => {
          if (!next) setPendingRegenerateItem(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认沿用原参数重新生成？</AlertDialogTitle>
            <AlertDialogDescription className="text-xs leading-relaxed">
              将直接复用「{pendingRegenerateItem?.recipeSummary || '该作品'}」的创作参数发起生图
              {pendingRegenCost > 0 ? `，预计消耗 ${pendingRegenCost} 积分` : ''}
              （失败自动全额退还积分）。
              {pendingRegenWarning && (
                <span className="mt-2 block rounded-lg border border-[#E5A918]/45 bg-[#E5A918]/12 px-2.5 py-1.5 font-medium text-foreground">
                  {pendingRegenWarning}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="skin-accent-btn border-0"
              onClick={() => {
                if (!pendingRegenerateItem) return
                const target = pendingRegenerateItem
                setPendingRegenerateItem(null)
                onOpenChange(false)
                onRegenerate(target)
              }}
            >
              确认重新生成
              {pendingRegenCost > 0 ? ` · ${pendingRegenCost} 积分` : ''}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  )
}

export const CloudWorksDialog = memo(
  CloudWorksDialogInner,
  (prev, next) => !prev.open && !next.open
)
