import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CheckIcon,
  FolderHeartIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  SearchIcon,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { fetchPublicGalleryItemsApi } from '@/lib/apiClient'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { GenerationHistoryItem } from '../../../shared/studio'

export type SourcePickerTab = 'gallery' | 'works'

interface ExtractSourcePickerDialogProps {
  open: boolean
  activeTab: SourcePickerTab
  isLoggedIn: boolean
  recentWorks: GenerationHistoryItem[]
  onTabChange: (tab: SourcePickerTab) => void
  onOpenChange: (open: boolean) => void
  onSelectImage: (params: {
    imageUrl: string
    title: string
    sourceKind: 'gallery' | 'works'
  }) => void
  onRequestLogin: () => void
}

export function ExtractSourcePickerDialog({
  open,
  activeTab,
  isLoggedIn,
  recentWorks,
  onTabChange,
  onOpenChange,
  onSelectImage,
  onRequestLogin,
}: ExtractSourcePickerDialogProps) {
  const tab = activeTab
  const setTab = onTabChange
  const [searchText, setSearchText] = useState('')
  const [sort, setSort] = useState<'popular' | 'latest'>('popular')

  const galleryQuery = useQuery({
    queryKey: ['extract-source-gallery', sort, searchText.trim()],
    enabled: open && tab === 'gallery',
    staleTime: 60_000,
    queryFn: () =>
      fetchPublicGalleryItemsApi({
        sort,
        q: searchText.trim() || undefined,
        limit: 24,
      }),
  })

  const filteredWorks = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    if (!q) return recentWorks
    return recentWorks.filter((w) =>
      `${w.recipeSummary || ''}`.toLowerCase().includes(q)
    )
  }, [recentWorks, searchText])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[84dvh] max-w-3xl flex-col gap-0 overflow-hidden rounded-[22px] border-border/90 p-0">
        <DialogHeader className="border-b border-border/80 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-6">
            <DialogTitle className="text-base font-bold tracking-tight text-foreground">
              选择原型图
            </DialogTitle>

            <div
              role="tablist"
              aria-label="原型图来源"
              className="inline-flex h-8.5 items-center rounded-full border border-border/85 bg-secondary/50 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'gallery'}
                onClick={() => {
                  playBrassDialTick()
                  setTab('gallery')
                }}
                className={cn(
                  'inline-flex h-full cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                  tab === 'gallery'
                    ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <ImagesIcon className="size-3.5" />
                <span>灵感画廊</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'works'}
                onClick={() => {
                  playBrassDialTick()
                  setTab('works')
                }}
                className={cn(
                  'inline-flex h-full cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                  tab === 'works'
                    ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <FolderHeartIcon className="size-3.5" />
                <span>我的作品集</span>
                {recentWorks.length > 0 && (
                  <span className="font-mono text-xs opacity-75">{recentWorks.length}</span>
                )}
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* 搜索与排序工具条 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-secondary/25 px-5 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-border/85 bg-card px-3 py-1.5 focus-within:border-[#E5A918]/65">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={tab === 'gallery' ? '搜索画廊作品标题或风格…' : '筛选我的作品集…'}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          {tab === 'gallery' && (
            <div className="inline-flex h-8 items-center rounded-full border border-border/85 bg-card p-0.5 text-xs">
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

        {/* 图片网格 */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {tab === 'gallery' ? (
            galleryQuery.isLoading ? (
              <div className="flex h-60 items-center justify-center gap-2 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
                <span>加载灵感画廊中…</span>
              </div>
            ) : (galleryQuery.data?.items ?? []).length === 0 ? (
              <div className="flex h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                <span>没有找到匹配的画廊作品</span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {(galleryQuery.data?.items ?? [])
                  .filter((it) => Boolean(it.imageUrl || it.thumbUrl))
                  .map((item) => {
                    const cleanTitle = (item.title || '画廊作品').replace(/^▼\s*/, '')
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectImage({
                            imageUrl: item.imageUrl || item.thumbUrl,
                            title: cleanTitle,
                            sourceKind: 'gallery',
                          })
                          onOpenChange(false)
                        }}
                        className="group relative flex flex-col overflow-hidden rounded-xl border border-border/80 bg-card text-left transition-[transform,border-color] duration-150 hover:-translate-y-0.5 hover:border-[#E5A918]"
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
                          <img
                            src={item.thumbUrl || item.imageUrl}
                            alt={cleanTitle}
                            loading="lazy"
                            className="size-full object-cover object-top transition-transform duration-240 group-hover:scale-[1.04]"
                          />
                          <span className="absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-[#C42F16] text-white opacity-0 shadow-xs transition-opacity group-hover:opacity-100">
                            <CheckIcon className="size-3.5 stroke-[2.5]" />
                          </span>
                        </div>
                        <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                          {cleanTitle}
                        </div>
                      </button>
                    )
                  })}
              </div>
            )
          ) : !isLoggedIn ? (
            <div className="flex h-60 flex-col items-center justify-center gap-3 text-center">
              <p className="text-xs text-muted-foreground">
                登录后即可直接从云端作品集选取往期生成图进行二次拆解
              </p>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  onRequestLogin()
                }}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
              >
                <LogInIcon className="size-3.5" />
                <span>立即登录</span>
              </button>
            </div>
          ) : filteredWorks.length === 0 ? (
            <div className="flex h-60 flex-col items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
              <span>{recentWorks.length === 0 ? '作品集里还没有已生成的作品' : '没有匹配的云端作品'}</span>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
              {filteredWorks.map((work) => (
                <button
                  key={work.id}
                  type="button"
                  onClick={() => {
                    onSelectImage({
                      imageUrl: work.imageUrl,
                      title: work.recipeSummary || '云端作品',
                      sourceKind: 'works',
                    })
                    onOpenChange(false)
                  }}
                  className="group relative flex flex-col overflow-hidden rounded-xl border border-border/80 bg-card text-left transition-[transform,border-color] duration-150 hover:-translate-y-0.5 hover:border-[#E5A918]"
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
                    <img
                      src={work.imageUrl}
                      alt={work.recipeSummary || '云端作品'}
                      loading="lazy"
                      className="size-full object-cover object-top transition-transform duration-240 group-hover:scale-[1.04]"
                    />
                    <span className="absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-[#C42F16] text-white opacity-0 shadow-xs transition-opacity group-hover:opacity-100">
                      <CheckIcon className="size-3.5 stroke-[2.5]" />
                    </span>
                  </div>
                  <div className="truncate px-2 py-1.5 text-xs font-medium text-foreground">
                    {work.recipeSummary || '云端作品'}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
