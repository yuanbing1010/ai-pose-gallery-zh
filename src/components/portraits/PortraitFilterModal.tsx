import { useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  LayersIcon,
  ScissorsIcon,
  SearchIcon,
  SparklesIcon,
  TagIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

export type PortraitFilterTab = 'all' | 'section' | 'hair' | 'trait' | 'style'

export interface PortraitFilterModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  activeTab: PortraitFilterTab
  onActiveTabChange: (tab: PortraitFilterTab) => void
  section: '' | '正脸参考' | '造型氛围'
  onSelectSection: (s: '' | '正脸参考' | '造型氛围') => void
  hair: string
  onSelectHair: (h: string) => void
  trait: string
  onSelectTrait: (t: string) => void
  styleName: string
  onSelectStyleName: (s: string) => void
  totalCount: number
  sectionCounts: Record<'正脸参考' | '造型氛围', number>
  hairOptions: Array<{ label: string; count: number }>
  traitOptions: Array<{ id: string; count: number }>
  styleOptions: Array<{ label: string; count: number }>
  resultCount: number
  hasSearchQuery?: boolean
  onReset: () => void
}

const RAIL_ITEMS: Array<{ id: PortraitFilterTab; label: string; icon: typeof LayersIcon }> = [
  { id: 'all', label: '全部维度', icon: SparklesIcon },
  { id: 'section', label: '画面分区', icon: UserRoundIcon },
  { id: 'hair', label: '头发长度', icon: ScissorsIcon },
  { id: 'trait', label: '发型特征', icon: TagIcon },
  { id: 'style', label: '细分发型', icon: LayersIcon },
]

const PORTRAIT_SECTIONS = ['正脸参考', '造型氛围'] as const

export function PortraitFilterModal({
  open,
  onOpenChange,
  activeTab,
  onActiveTabChange,
  section,
  onSelectSection,
  hair,
  onSelectHair,
  trait,
  onSelectTrait,
  styleName,
  onSelectStyleName,
  totalCount,
  sectionCounts,
  hairOptions,
  traitOptions,
  styleOptions,
  resultCount,
  hasSearchQuery = false,
  onReset,
}: PortraitFilterModalProps) {
  const prefersReduced = useReducedMotion()
  const [filterSearch, setFilterSearch] = useState('')

  const q = filterSearch.trim().toLowerCase()

  const filteredSections = useMemo(
    () =>
      !q || '画面分区全部人像'.includes(q)
        ? PORTRAIT_SECTIONS
        : PORTRAIT_SECTIONS.filter((sec) => sec.toLowerCase().includes(q)),
    [q]
  )

  const filteredHairs = useMemo(
    () => (q ? hairOptions.filter((h) => h.label.toLowerCase().includes(q)) : hairOptions),
    [hairOptions, q]
  )

  const filteredTraits = useMemo(
    () => (q ? traitOptions.filter((t) => t.id.toLowerCase().includes(q)) : traitOptions),
    [traitOptions, q]
  )

  const filteredStyles = useMemo(
    () => (q ? styleOptions.filter((s) => s.label.toLowerCase().includes(q)) : styleOptions),
    [styleOptions, q]
  )

  const showSection =
    (activeTab === 'all' || activeTab === 'section') && filteredSections.length > 0
  const showHair = (activeTab === 'all' || activeTab === 'hair') && filteredHairs.length > 0
  const showTrait = (activeTab === 'all' || activeTab === 'trait') && filteredTraits.length > 0
  const showStyle = (activeTab === 'all' || activeTab === 'style') && filteredStyles.length > 0

  const dimensionActive: Record<PortraitFilterTab, boolean> = {
    all: false,
    section: Boolean(section),
    hair: Boolean(hair),
    trait: Boolean(trait),
    style: styleName !== 'all',
  }
  const hasActiveFilters = Boolean(section || hair || trait || styleName !== 'all' || hasSearchQuery)

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) setFilterSearch(''); onOpenChange(next) }}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-[calc(100%-1.5rem)] max-w-[680px] gap-0 overflow-hidden rounded-[22px] border border-border bg-popover p-0 text-popover-foreground shadow-[0_24px_70px_rgba(0,0,0,0.22)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.7)] sm:max-w-[680px]"
      >
        <DialogTitle className="sr-only">筛选人像库</DialogTitle>

        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="text"
            aria-label="搜索人像筛选项"
            value={filterSearch}
            onChange={(e) => setFilterSearch(e.target.value)}
            placeholder={`搜索分区、发长或 ${styleOptions.length.toLocaleString('zh-CN')} 款发型与发色…`}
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

        <div className="grid max-h-[68dvh] min-h-[320px] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] sm:max-h-[60dvh] sm:grid-cols-[176px_minmax(0,1fr)] sm:grid-rows-1">
          <aside className="no-scrollbar flex min-w-0 shrink-0 gap-1 overflow-x-auto border-b border-border p-2.5 sm:flex-col sm:border-r sm:border-b-0">
            {RAIL_ITEMS.map((item) => {
              const active = activeTab === item.id
              const hasSelection = dimensionActive[item.id]
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onActiveTabChange(item.id)}
                  className={cn(
                    'relative flex shrink-0 cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-sm transition-colors',
                    active
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="portrait-filter-rail"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="absolute inset-0 rounded-[10px] bg-muted"
                    />
                  )}
                  <item.icon className="relative z-10 size-3.5 shrink-0 opacity-80" />
                  <span className="relative z-10 flex-1">{item.label}</span>
                  {hasSelection && (
                    <span
                      aria-hidden="true"
                      className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]"
                    />
                  )}
                </button>
              )
            })}
          </aside>

          <div className="overscroll-contain overflow-y-auto p-3.5 space-y-5">
            {showSection && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  画面分区
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="画面分区">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={section === ''}
                      onClick={() => onSelectSection('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            section === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {section === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={section === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部人像
                        </span>
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {totalCount.toLocaleString('zh-CN')}
                      </span>
                    </button>
                  )}
                  {filteredSections.map((sec) => {
                    const checked = section === sec
                    return (
                      <button
                        key={sec}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectSection(checked ? '' : sec)}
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
                            {sec}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {sectionCounts[sec].toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showHair && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  头发长度
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="头发长度">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={hair === ''}
                      onClick={() => onSelectHair('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            hair === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {hair === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={hair === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部发长
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredHairs.map((h) => {
                    const checked = hair === h.label
                    const disabled = !checked && h.count === 0
                    return (
                      <button
                        key={h.label}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        disabled={disabled}
                        onClick={() => onSelectHair(checked ? '' : h.label)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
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
                            {h.label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {h.count.toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {showTrait && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  发型特征
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="发型特征">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={trait === ''}
                      onClick={() => onSelectTrait('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            trait === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {trait === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={trait === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部特征
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredTraits.map((t) => {
                    const checked = trait === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectTrait(checked ? '' : t.id)}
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
                            {t.id}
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
                  细分发型（{filteredStyles.length.toLocaleString('zh-CN')} 款）
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="细分发型">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={styleName === 'all'}
                      onClick={() => onSelectStyleName('all')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            styleName === 'all'
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {styleName === 'all' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={styleName === 'all' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部发型
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredStyles.map((s) => {
                    const checked = styleName === s.label
                    return (
                      <button
                        key={s.label}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectStyleName(checked ? 'all' : s.label)}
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

            {!showSection && !showHair && !showTrait && !showStyle && (
              <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
                没有匹配“{filterSearch}”的筛选项
              </div>
            )}
          </div>
        </div>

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
            显示 {resultCount.toLocaleString('zh-CN')} 张
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
