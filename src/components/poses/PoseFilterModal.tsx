import { useMemo, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  EyeIcon,
  GlobeIcon,
  PersonStandingIcon,
  SearchIcon,
  SparklesIcon,
  TagIcon,
  XIcon,
} from 'lucide-react'
import { ANGLES } from '@/api/gallery'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn } from '@/lib/utils'

export type PoseSourceFilter = string

type SectionKey = 'all' | 'line' | 'source' | 'category' | 'angle'

export interface PoseFilterModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  line: string
  onSelectLine: (line: string) => void
  sourceFilter: PoseSourceFilter
  onSelectSource: (src: PoseSourceFilter) => void
  sourceOptions: Array<{ id: PoseSourceFilter; label: string; count: number }>
  category: string
  onSelectCategory: (cat: string) => void
  angle: string
  onSelectAngle: (angle: string) => void
  totalCount: number
  lineOptions: Array<{ label: string; count: number }>
  categoryOptions: Array<{ label: string; count: number }>
  angleCounts: Record<string, number>
  resultCount: number
  hasSearchQuery?: boolean
  onReset: () => void
}

const RAIL_ITEMS: Array<{ id: SectionKey; label: string; icon: typeof EyeIcon }> = [
  { id: 'all', label: '全部维度', icon: SparklesIcon },
  { id: 'line', label: '姿势体系', icon: PersonStandingIcon },
  { id: 'source', label: '素材来源', icon: GlobeIcon },
  { id: 'category', label: '动作分类', icon: TagIcon },
  { id: 'angle', label: '拍摄视角', icon: EyeIcon },
]

export function PoseFilterModal({
  open,
  onOpenChange,
  line,
  onSelectLine,
  sourceFilter,
  onSelectSource,
  sourceOptions,
  category,
  onSelectCategory,
  angle,
  onSelectAngle,
  totalCount,
  lineOptions,
  categoryOptions,
  angleCounts,
  resultCount,
  hasSearchQuery = false,
  onReset,
}: PoseFilterModalProps) {
  const prefersReduced = useReducedMotion()
  const [section, setSection] = useState<SectionKey>('all')
  const [filterSearch, setFilterSearch] = useState('')

  const q = filterSearch.trim().toLowerCase()

  const filteredLines = useMemo(
    () => (q ? lineOptions.filter((l) => l.label.toLowerCase().includes(q)) : lineOptions),
    [lineOptions, q]
  )

  const filteredSources = useMemo(
    () => (q ? sourceOptions.filter((s) => s.label.toLowerCase().includes(q)) : sourceOptions),
    [sourceOptions, q]
  )

  const filteredCategories = useMemo(
    () => (q ? categoryOptions.filter((c) => c.label.toLowerCase().includes(q)) : categoryOptions),
    [categoryOptions, q]
  )

  const filteredAngles = useMemo(
    () =>
      ANGLES.filter((a) => ((angleCounts[a] || 0) > 0 || angle === a) && (!q || a.toLowerCase().includes(q))),
    [angleCounts, angle, q]
  )

  const showLine = (section === 'all' || section === 'line') && (filteredLines.length > 0 || !q)
  const showSource = (section === 'all' || section === 'source') && filteredSources.length > 0
  const showCategory = (section === 'all' || section === 'category') && filteredCategories.length > 0
  const showAngle = (section === 'all' || section === 'angle') && filteredAngles.length > 0

  const hasActiveFilters = Boolean(
    line || sourceFilter !== 'all' || category !== 'all' || angle || hasSearchQuery
  )
  const activeBySection: Partial<Record<SectionKey, boolean>> = {
    line: Boolean(line),
    source: sourceFilter !== 'all',
    category: category !== 'all',
    angle: Boolean(angle),
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setFilterSearch('')
          setSection('all')
        }
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="w-[calc(100%-1.5rem)] max-w-[680px] gap-0 overflow-hidden rounded-[22px] border border-border bg-popover p-0 text-popover-foreground shadow-[0_24px_70px_rgba(0,0,0,0.22)] dark:shadow-[0_24px_70px_rgba(0,0,0,0.7)] sm:max-w-[680px]"
      >
        <DialogTitle className="sr-only">筛选姿势库</DialogTitle>

        <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="text"
            aria-label="搜索姿势筛选项"
            value={filterSearch}
            onChange={(e) => setFilterSearch(e.target.value)}
            placeholder="搜索姿势体系、素材来源、动作分类或视角…"
            className="h-7 w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:h-6 sm:text-sm"
          />
          {filterSearch && (
            <button
              type="button"
              aria-label="清空筛选项搜索"
              onClick={() => setFilterSearch('')}
              className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:text-foreground"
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
              const active = section === item.id
              const hasSelection = Boolean(activeBySection[item.id])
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
                      layoutId="pose-filter-rail"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="absolute inset-0 rounded-[10px] bg-muted"
                    />
                  )}
                  <item.icon className="relative z-10 size-3.5 shrink-0 opacity-80" />
                  <span className="relative z-10 flex-1">{item.label}</span>
                  {hasSelection && (
                    <span
                      aria-label="已选筛选项"
                      className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]"
                    />
                  )}
                </button>
              )
            })}
          </aside>

          <div className="overscroll-contain overflow-y-auto p-3.5 space-y-5">
            {showLine && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  姿势体系
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="姿势体系">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={line === ''}
                      onClick={() => onSelectLine('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            line === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {line === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={line === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部姿势
                        </span>
                      </span>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {totalCount.toLocaleString('zh-CN')}
                      </span>
                    </button>
                  )}
                  {filteredLines.map((l) => {
                    const checked = line === l.label
                    return (
                      <button
                        key={l.label}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectLine(checked ? '' : l.label)}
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
                            {l.label}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {l.count.toLocaleString('zh-CN')}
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

            {showCategory && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  动作分类
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="动作分类">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={category === 'all'}
                      onClick={() => onSelectCategory('all')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            category === 'all'
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {category === 'all' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={category === 'all' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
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
                        onClick={() => onSelectCategory(checked ? 'all' : c.label)}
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

            {showAngle && (
              <section className="space-y-1.5">
                <div className="px-2 text-xs font-medium tracking-wider text-muted-foreground uppercase">
                  拍摄视角
                </div>
                <div className="space-y-0.5" role="radiogroup" aria-label="拍摄视角">
                  {!q && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={angle === ''}
                      onClick={() => onSelectAngle('')}
                      className="flex w-full cursor-pointer items-center justify-between rounded-[10px] px-2.5 py-2 text-sm transition-colors hover:bg-muted/70"
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'flex size-4 items-center justify-center rounded-full border transition-colors',
                            angle === ''
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-foreground/25 bg-transparent'
                          )}
                        >
                          {angle === '' && <span className="size-1.5 rounded-full bg-current" />}
                        </span>
                        <span className={angle === '' ? 'font-medium text-foreground' : 'text-muted-foreground'}>
                          全部视角
                        </span>
                      </span>
                    </button>
                  )}
                  {filteredAngles.map((a) => {
                    const checked = angle === a
                    return (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        onClick={() => onSelectAngle(checked ? '' : a)}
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
                            {a}
                          </span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          {(angleCounts[a] || 0).toLocaleString('zh-CN')}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {!showLine && !showSource && !showCategory && !showAngle && (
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
            显示 {resultCount.toLocaleString('zh-CN')} 组
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
