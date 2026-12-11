import { useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  GlobeIcon,
  LayersIcon,
  LayoutGridIcon,
  PaletteIcon,
  SearchIcon,
  SparklesIcon,
  TagIcon,
  XIcon,
} from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
  COSTUME_STYLE_TABS,
  type CostumeColorId,
  type CostumeColorPreset,
  type CostumeStyleTab,
} from '@/lib/costumeFrame'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

export type CostumeSourceFilter = string

export type CostumeFilterTab = 'all' | 'color' | 'source' | 'tag' | 'style' | 'category'
type SectionKey = CostumeFilterTab

export interface CostumeFilterModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  activeTab?: CostumeFilterTab
  onActiveTabChange?: (tab: CostumeFilterTab) => void
  styleTab: CostumeStyleTab
  onSelectStyle: (tab: CostumeStyleTab) => void
  sourceFilter: CostumeSourceFilter
  onSelectSource: (src: CostumeSourceFilter) => void
  category: string
  onSelectCategory: (cat: string) => void
  tag: string
  onSelectTag: (tag: string) => void
  colorFilter?: CostumeColorId
  onSelectColor: (color?: CostumeColorId) => void
  styleCounts: Record<CostumeStyleTab, number>
  sourceOptions: Array<{ id: CostumeSourceFilter; label: string; count: number }>
  categoryOptions: Array<{ label: string; count: number }>
  tagOptions: Array<{ label: string; count: number }>
  colorOptions: Array<CostumeColorPreset & { count: number }>
  resultCount: number
  hasSearchQuery?: boolean
  onReset: () => void
}

const RAIL_ITEMS: Array<{ id: SectionKey; label: string; icon: typeof LayersIcon }> = [
  { id: 'all', label: '全部维度', icon: SparklesIcon },
  { id: 'color', label: '色系', icon: PaletteIcon },
  { id: 'source', label: '素材来源', icon: GlobeIcon },
  { id: 'tag', label: '单品标签', icon: TagIcon },
  { id: 'style', label: '风格板块', icon: LayersIcon },
  { id: 'category', label: '服装分类', icon: LayoutGridIcon },
]

export function CostumeFilterModal({
  open,
  onOpenChange,
  activeTab,
  onActiveTabChange,
  styleTab,
  onSelectStyle,
  sourceFilter,
  onSelectSource,
  category,
  onSelectCategory,
  tag,
  onSelectTag,
  colorFilter,
  onSelectColor,
  styleCounts,
  sourceOptions,
  categoryOptions,
  tagOptions,
  colorOptions,
  resultCount,
  hasSearchQuery = false,
  onReset,
}: CostumeFilterModalProps) {
  const prefersReduced = useReducedMotion()
  const [uncontrolledSection, setUncontrolledSection] = useState<SectionKey>('all')
  const section = activeTab ?? uncontrolledSection
  const setSection = (next: SectionKey) => {
    setUncontrolledSection(next)
    onActiveTabChange?.(next)
  }
  const [filterSearch, setFilterSearch] = useState('')

  const q = filterSearch.trim().toLowerCase()

  const filteredColors = useMemo(
    () => (q ? colorOptions.filter((c) => c.label.toLowerCase().includes(q)) : colorOptions),
    [colorOptions, q]
  )

  const filteredCategories = useMemo(
    () => (q ? categoryOptions.filter((c) => c.label.toLowerCase().includes(q)) : categoryOptions),
    [categoryOptions, q]
  )

  const filteredTags = useMemo(() => {
    const list = q ? tagOptions.filter((t) => t.label.toLowerCase().includes(q)) : tagOptions
    const sliced = list.slice(0, q ? 80 : 48)
    if (!q && tag !== 'all' && !sliced.some((t) => t.label === tag)) {
      const selected = tagOptions.find((t) => t.label === tag)
      if (selected) return [selected, ...sliced.slice(0, 47)]
    }
    return sliced
  }, [tagOptions, q, tag])

  const filteredSources = useMemo(
    () => (q ? sourceOptions.filter((s) => s.label.toLowerCase().includes(q)) : sourceOptions),
    [sourceOptions, q]
  )

  const hasMultiSources =
    sourceOptions.filter((s) => s.id !== 'all').length > 1 || sourceFilter !== 'all'
  const hasMultiCategories = categoryOptions.length > 1 || Boolean(category)

  const visibleRailItems = useMemo(
    () =>
      RAIL_ITEMS.filter((item) => {
        if (item.id === 'source' && !hasMultiSources) return false
        if (item.id === 'category' && !hasMultiCategories) return false
        return true
      }),
    [hasMultiSources, hasMultiCategories]
  )

  const activeSection: SectionKey = visibleRailItems.some((item) => item.id === section)
    ? section
    : 'all'

  const activeBySection: Record<SectionKey, boolean> = {
    all: false,
    color: Boolean(colorFilter),
    source: sourceFilter !== 'all',
    tag: tag !== 'all',
    style: styleTab !== 'all',
    category: category !== '',
  }

  const hasActiveFilters = Boolean(
    colorFilter ||
      sourceFilter !== 'all' ||
      tag !== 'all' ||
      styleTab !== 'all' ||
      category !== '' ||
      hasSearchQuery
  )

  const showColor = (activeSection === 'all' || activeSection === 'color') && filteredColors.length > 0
  const showSource =
    hasMultiSources && (activeSection === 'all' || activeSection === 'source') && filteredSources.length > 0
  const showTag = (activeSection === 'all' || activeSection === 'tag') && filteredTags.length > 0
  const showStyle =
    (activeSection === 'all' || activeSection === 'style') &&
    (!q ||
      COSTUME_STYLE_TABS.some((t) =>
        (t.id === 'all' ? '全部服装' : t.label).toLowerCase().includes(q)
      ))
  const showCategory =
    hasMultiCategories &&
    (activeSection === 'all' || activeSection === 'category') &&
    filteredCategories.length > 0

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) setFilterSearch(''); onOpenChange(next) }}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-[calc(100%-1.5rem)] max-w-[680px] gap-0 overflow-hidden rounded-[22px] border border-border bg-popover p-0 text-popover-foreground shadow-[0_24px_70px_rgba(0,0,0,0.22)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.7)] sm:max-w-[680px]"
      >
        <DialogTitle className="sr-only">筛选服装库</DialogTitle>

        {/* 顶部搜索输入栏 */}
        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="text"
            aria-label="搜索服装筛选项"
            value={filterSearch}
            onChange={(e) => setFilterSearch(e.target.value)}
            placeholder="搜索色系、来源、单品标签或分类…"
            className="h-7 w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:h-6 sm:text-sm"
          />
          {filterSearch && (
            <button
              type="button"
              aria-label="清空筛选项搜索"
              onClick={() => setFilterSearch('')}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          <button
            type="button"
            aria-label="关闭筛选弹窗"
            onClick={() => onOpenChange(false)}
            className="shrink-0 cursor-pointer rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground transition-[transform,scale,translate,color] duration-150 ease-[var(--ease-out)] hover:text-foreground active:scale-[0.96]"
          >
            esc
          </button>
        </div>

        {/* 双栏主体：左侧维度导航 + 右侧统计单选列表 */}
        <div className="grid max-h-[68dvh] min-h-[320px] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] sm:max-h-[60dvh] sm:grid-cols-[176px_minmax(0,1fr)] sm:grid-rows-1">
          <aside className="no-scrollbar flex min-w-0 shrink-0 gap-1 overflow-x-auto border-b border-border p-2.5 sm:flex-col sm:border-r sm:border-b-0">
            {visibleRailItems.map((item) => {
              const active = activeSection === item.id
              const hasSelection = activeBySection[item.id]
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={cn(
                    'relative flex shrink-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-sm transition-colors',
                    active
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="costume-filter-rail"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="absolute inset-0 rounded-[10px] bg-muted"
                    />
                  )}
                  <item.icon className="relative z-10 size-3.5 shrink-0 opacity-80" />
                  <span className="relative z-10">{item.label}</span>
                  {hasSelection && (
                    <span
                      aria-hidden="true"
                      className="relative z-10 ml-auto size-1.5 shrink-0 rounded-full bg-[#D9381E]"
                    />
                  )}
                </button>
              )
            })}
          </aside>

          <div className="overscroll-contain overflow-y-auto p-3.5 space-y-5">
            {showColor && (
              <section className="space-y-2">
                <div className="flex items-center justify-between px-2">
                  <span className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                    色系
                  </span>
                  {colorFilter && (
                    <button
                      type="button"
                      onClick={() => onSelectColor(undefined)}
                      className="cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                    >
                      清除色系
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="色系">
                  {filteredColors.map((c) => {
                    const checked = colorFilter === c.id
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectColor(checked ? undefined : c.id)}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border px-2.5 py-2 text-xs transition-colors',
                          checked
                            ? 'border-primary bg-primary/8 font-medium text-foreground dark:border-[#E5A918]/60 dark:bg-[#E5A918]/15 dark:text-[#F5C443]'
                            : 'border-border/80 bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            style={{
                              backgroundColor: c.swatch,
                              boxShadow: c.border ? `inset 0 0 0 1px ${c.border}` : undefined,
                            }}
                            className={cn(
                              'size-3.5 shrink-0 rounded-full',
                              !c.border && 'ring-1 ring-inset ring-black/15 dark:ring-white/25'
                            )}
                          />
                          <span className="truncate">{c.label}</span>
                        </span>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                          {c.count.toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showSource && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  素材来源
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="素材来源">
                  {filteredSources.map((s) => {
                    const checked = sourceFilter === s.id
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectSource(checked && s.id !== 'all' ? 'all' : s.id)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              'flex size-4 items-center justify-center rounded-full border transition-colors',
                              checked
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-foreground/25 bg-transparent'
                            )}
                          >
                            {checked && <span className="size-1.5 rounded-full bg-current" />}
                          </span>
                          <span className={checked ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                            {s.label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {s.count.toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showTag && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  单品标签
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="单品标签">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={tag === 'all'}
                      onClick={() => onSelectTag('all')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            tag === 'all'
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {tag === 'all' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={tag === 'all' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部标签
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredTags.map((t) => {
                    const checked = tag === t.label
                    return (
                      <button
                        key={t.label}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectTag(checked ? 'all' : t.label)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              'flex size-4 items-center justify-center rounded-full border transition-colors',
                              checked
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-foreground/25 bg-transparent'
                            )}
                          >
                            {checked && <span className="size-1.5 rounded-full bg-current" />}
                          </span>
                          <span className={checked ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                            #{t.label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {t.count.toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showStyle && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  风格板块
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="风格板块">
                  {COSTUME_STYLE_TABS.filter((t) => {
                    const label = t.id === 'all' ? '全部服装' : t.label
                    return !q || label.toLowerCase().includes(q)
                  }).map((t) => {
                    const checked = styleTab === t.id
                    const label = t.id === 'all' ? '全部服装' : t.label
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectStyle(t.id)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              'flex size-4 items-center justify-center rounded-full border transition-colors',
                              checked
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-foreground/25 bg-transparent'
                            )}
                          >
                            {checked && <span className="size-1.5 rounded-full bg-current" />}
                          </span>
                          <span className={checked ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                            {label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {styleCounts[t.id].toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showCategory && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  服装分类
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="服装分类">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={category === ''}
                      onClick={() => onSelectCategory('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            category === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {category === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={category === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部分类
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredCategories.map((c) => {
                    const checked = category === c.label
                    return (
                      <button
                        key={c.label}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectCategory(checked ? '' : c.label)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                      >
                        <span className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              'flex size-4 items-center justify-center rounded-full border transition-colors',
                              checked
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-foreground/25 bg-transparent'
                            )}
                          >
                            {checked && <span className="size-1.5 rounded-full bg-current" />}
                          </span>
                          <span className={checked ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                            {c.label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {c.count.toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {!showColor && !showSource && !showTag && !showStyle && !showCategory && (
              <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
                没有匹配“{filterSearch}”的筛选项
              </div>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex items-center justify-end gap-2.5 border-t border-border bg-muted/40 px-4 py-3">
          <button
            type="button"
            disabled={!hasActiveFilters}
            onClick={() => {
              setFilterSearch('')
              onReset()
            }}
            className="h-9 cursor-pointer rounded-full border border-border bg-card px-4 text-xs font-medium text-foreground transition-[transform,scale,translate,background-color,opacity] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45"
          >
            重置
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="h-9 cursor-pointer rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground transition-[transform,scale,translate,opacity] duration-150 hover:opacity-90 active:scale-[0.97]"
          >
            显示 {resultCount.toLocaleString('zh-CN')} 套
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
