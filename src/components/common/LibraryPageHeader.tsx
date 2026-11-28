import type { ReactNode, RefObject } from 'react'
import { motion } from 'motion/react'
import { RotateCcwIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

export interface LibraryTabItem {
  id: string
  label: string
  count?: number
  active: boolean
  onClick: () => void
}

export interface LibraryPageHeaderProps {
  title: string
  tabsLabel: string
  tabs: LibraryTabItem[]
  searchValue: string
  searchPlaceholder: string
  searchInputRef?: RefObject<HTMLInputElement | null>
  onSearchChange: (val: string) => void
  onOpenFilter: () => void
  activeFilterCount: number
  hasActiveFilters: boolean
  filteredCount?: number
  onResetFilters: () => void
  extraControls?: ReactNode
}

const LIBRARY_META: Record<string, { sub: string; unit: string; dotClass: string }> = {
  动作姿势: {
    sub: '多角度 3D 白模与深度骨骼参考',
    unit: '张',
    dotClass: 'bg-[#D9381E]',
  },
  服装穿搭: {
    sub: '写实、二次元与历代服饰图鉴',
    unit: '套',
    dotClass: 'bg-[#19857B]',
  },
  人像颜值: {
    sub: '发长分区与面部气质参考',
    unit: '张',
    dotClass: 'bg-[#C78F00] dark:bg-[#E5A918]',
  },
}

export function LibraryPageHeader({
  title,
  tabsLabel,
  tabs,
  searchValue,
  searchPlaceholder,
  searchInputRef,
  onSearchChange,
  onOpenFilter,
  activeFilterCount,
  hasActiveFilters,
  filteredCount,
  onResetFilters,
  extraControls,
}: LibraryPageHeaderProps) {
  const meta = LIBRARY_META[title] ?? LIBRARY_META['动作姿势']
  const totalCount = tabs.find((t) => t.id === 'all' || t.label === '全部')?.count

  return (
    <header className="space-y-4">
      {/* 轻量化暖纸画册页头：建筑细线收底，去掉厚重黑金横幅，让高密度参考图更早进入视口 */}
      <div className="flex flex-col gap-4 border-b border-border/80 pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="ed-headline-tight flex items-center gap-2.5 text-2xl font-bold text-foreground sm:text-3xl">
              <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', meta.dotClass)} />
              <span>{title}</span>
            </h1>
            {totalCount !== undefined && (
              <span className="font-mono text-xs text-muted-foreground tabular-nums">
                {hasActiveFilters && filteredCount !== undefined
                  ? `匹配 ${filteredCount.toLocaleString('zh-CN')} / ${totalCount.toLocaleString('zh-CN')} ${meta.unit}`
                  : `${totalCount.toLocaleString('zh-CN')} ${meta.unit}`}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{meta.sub}</p>
        </div>

        {/* 右侧：搜索胶囊 + 筛选 + 列密度 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex h-10 w-full items-center rounded-full border border-border bg-card pr-2 pl-3.5 transition-colors focus-within:border-foreground/40 sm:w-64">
            <SearchIcon className="mr-2 size-3.5 shrink-0 text-muted-foreground" />
            <input
              ref={searchInputRef}
              type="search"
              aria-label={searchPlaceholder}
              enterKeyHint="search"
              value={searchValue}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {searchValue ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => onSearchChange('')}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground transition-[transform,background-color,color] duration-150 ease-[var(--ease-out)] hover:bg-foreground hover:text-background active:scale-95"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden h-5.5 min-w-5.5 shrink-0 items-center justify-center rounded-md border border-border bg-muted/70 px-1.5 font-mono text-xs leading-none text-muted-foreground sm:inline-flex"
              >
                /
              </kbd>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenFilter}
            className={cn(
              'inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
              activeFilterCount > 0
                ? 'skin-accent-btn border-transparent'
                : 'border-border bg-card text-foreground hover:border-foreground/30 hover:bg-secondary/60'
            )}
          >
            <SlidersHorizontalIcon className="size-3.5" />
            <span>筛选</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-white/20 px-1.5 py-0.5 font-mono text-xs leading-none">
                {activeFilterCount}
              </span>
            )}
          </button>

          {extraControls}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              aria-label="重置筛选"
              title="重置筛选"
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:text-foreground active:scale-95"
            >
              <RotateCcwIcon className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 横向分类条（右侧平滑渐隐 + 行内等宽计数） */}
      <div className="ed-fade-mask-x no-scrollbar flex items-center gap-1.5 overflow-x-auto overscroll-x-contain pr-8">
        <div role="tablist" aria-label={tabsLabel} className="flex items-center gap-1.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.active}
              onClick={tab.onClick}
              className={cn(
                'relative inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs whitespace-nowrap transition-colors',
                tab.active
                  ? 'font-semibold text-background'
                  : 'border border-border/80 bg-card/85 font-medium text-muted-foreground hover:border-foreground/30 hover:text-foreground'
              )}
            >
              {tab.active && (
                <motion.span
                  layoutId={`lib-tab-${title}`}
                  transition={MOTION_SPRING_CRISP}
                  className="pointer-events-none absolute inset-0 rounded-full bg-foreground"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
              {tab.count !== undefined && (
                <span
                  className={cn(
                    'relative z-10 font-mono text-xs tabular-nums',
                    tab.active ? 'opacity-75' : 'text-muted-foreground'
                  )}
                >
                  {tab.count.toLocaleString('zh-CN')}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </header>
  )
}
