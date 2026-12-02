import { useId, useRef, type ReactNode, type RefObject } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { XIcon } from 'lucide-react'
import {
  AnimatedRotateCcwIcon,
  AnimatedSearchIcon,
  AnimatedSlidersIcon,
  type AnimatedIconHandle,
} from '@/components/motion/AnimatedLucideIcons'
import {
  EditorialInkAnnotation,
  EditorialTextEffect,
  VariableProximityText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { GooeySvgFilter, MagneticControl } from '@/components/motion/TactileMotion'
import { MOTION_SPRING_CRISP, supportsGooeySvgFilter } from '@/lib/motionTokens'
import { playBrassDialTick } from '@/lib/tactileFoley'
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

const LIBRARY_META: Record<
  string,
  {
    vol: string
    en: string
    subPrefix: string
    subHighlight: string
    subSuffix: string
    annotation: 'vermilion-underline' | 'jade-underline' | 'kinpaku-mark'
    unit: string
    dotClass: string
  }
> = {
  姿势库: {
    vol: 'VOL. I',
    en: 'POSE & DEPTH SPECIMENS',
    subPrefix: '多角度 3D 白模与',
    subHighlight: '深度骨骼',
    subSuffix: '参考档案，即选即用于姿态控图。',
    annotation: 'vermilion-underline',
    unit: '张',
    dotClass: 'bg-[#D9381E]',
  },
  服装库: {
    vol: 'VOL. II',
    en: 'COSTUME & ARCHIVE PLATES',
    subPrefix: '汇集写实剪裁、二次元与',
    subHighlight: '历代衣冠形制',
    subSuffix: '，一键入袋拼配造型。',
    annotation: 'jade-underline',
    unit: '套',
    dotClass: 'bg-[#19857B]',
  },
  人像库: {
    vol: 'VOL. III',
    en: 'PORTRAIT & LIGHT STUDIES',
    subPrefix: '发长分区与',
    subHighlight: '面部光影气质',
    subSuffix: '标本图鉴，为角色定调神韵。',
    annotation: 'kinpaku-mark',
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
  const meta = LIBRARY_META[title] ?? LIBRARY_META['姿势库']!
  const totalCount = tabs.find((t) => t.id === 'all' || t.label === '全部')?.count
  const gooeyId = `gooey-tabs-${useId().replace(/:/g, '')}`
  const prefersReduced = useReducedMotion()
  const gooeyEnabled = !prefersReduced && supportsGooeySvgFilter()
  const searchIconRef = useRef<AnimatedIconHandle | null>(null)
  const filterIconRef = useRef<AnimatedIconHandle | null>(null)
  const resetIconRef = useRef<AnimatedIconHandle | null>(null)

  return (
    <header className="space-y-4">
      {gooeyEnabled && <GooeySvgFilter id={gooeyId} strength={5.5} />}

      {/* 轻量化美术馆展签页头：东方画册宋体大字 × 极细椭圆卷号章 × 手绘批注导语 */}
      <div className="flex flex-col gap-5 border-b border-border/80 pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="ed-oval-stamp text-foreground/85">
              <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', meta.dotClass)} />
              <span>{meta.vol}</span>
            </span>
            <VariableProximityText
              text={meta.en}
              fromWeight={450}
              toWeight={820}
              className="text-xs tracking-[0.08em] text-muted-foreground"
            />
            {totalCount !== undefined && (
              <span className="ed-oval-stamp text-[#855B00] dark:text-[#F5C443]">
                {hasActiveFilters && filteredCount !== undefined
                  ? `匹配 ${filteredCount.toLocaleString('zh-CN')} / ${totalCount.toLocaleString('zh-CN')} ${meta.unit}`
                  : `${totalCount.toLocaleString('zh-CN')} ${meta.unit}`}
              </span>
            )}
          </div>

          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[40px]">
            <EditorialTextEffect text={title} stagger={0.04} />
          </h1>

          <p className="ed-editorial-prose max-w-2xl text-sm text-muted-foreground">
            {meta.subPrefix}
            <EditorialInkAnnotation variant={meta.annotation} className="mx-0.5 text-foreground">
              {meta.subHighlight}
            </EditorialInkAnnotation>
            {meta.subSuffix}
          </p>
        </div>

        {/* 右侧：搜索胶囊 + 取景器切角筛选按钮 + 列密度 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            onPointerEnter={() => searchIconRef.current?.startAnimation()}
            onPointerLeave={() => searchIconRef.current?.stopAnimation()}
            className="relative flex h-10 w-full items-center rounded-full border border-border bg-card pr-2 pl-3.5 shadow-[inset_0_1px_2px_rgba(18,17,16,0.04)] transition-colors focus-within:border-foreground/45 sm:w-64 dark:shadow-none"
          >
            <AnimatedSearchIcon
              ref={searchIconRef}
              className="mr-2 size-3.5 shrink-0 text-muted-foreground"
              size={14}
            />
            <input
              ref={searchInputRef}
              type="search"
              aria-label={searchPlaceholder}
              enterKeyHint="search"
              value={searchValue}
              onFocus={() => searchIconRef.current?.startAnimation()}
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

          <ViewfinderButton
            tone={activeFilterCount > 0 ? 'vermilion' : 'paper'}
            size="md"
            foley="switch"
            onClick={onOpenFilter}
            onPointerEnter={() => filterIconRef.current?.startAnimation()}
            onPointerLeave={() => filterIconRef.current?.stopAnimation()}
          >
            <AnimatedSlidersIcon ref={filterIconRef} className="size-3.5" size={14} />
            <span>筛选</span>
            {activeFilterCount > 0 && (
              <span className="rounded-full bg-white/20 px-1.5 py-0.5 font-mono text-xs leading-none">
                {activeFilterCount}
              </span>
            )}
          </ViewfinderButton>

          {extraControls}

          {hasActiveFilters && (
            <MagneticControl foley="switch" maxOffset={3.5}>
              <button
                type="button"
                onClick={onResetFilters}
                onPointerEnter={() => resetIconRef.current?.startAnimation()}
                onPointerLeave={() => resetIconRef.current?.stopAnimation()}
                aria-label="重置筛选"
                title="重置筛选"
                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-[border-color,color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-secondary/60 hover:text-foreground"
              >
                <AnimatedRotateCcwIcon ref={resetIconRef} className="size-3.5" size={14} />
              </button>
            </MagneticControl>
          )}
        </div>
      </div>

      {/* 暖纸凹槽融合档案分类条（背景层可选 SVG 液态熔融，文字层独立锐利渲染，Safari/减动自动回退清晰胶囊） */}
      <div className="ed-fade-mask-x no-scrollbar flex items-center overflow-x-auto overscroll-x-contain pr-8">
        <div
          role="tablist"
          aria-label={tabsLabel}
          className="relative inline-flex items-center gap-1 rounded-full bg-[#efece5]/85 p-1 shadow-[inset_0_1px_2px_rgba(18,17,16,0.06)] ring-1 ring-black/[0.06] dark:bg-[#1a1916]/95 dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] dark:ring-white/[0.08]"
        >
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={tab.active}
              onClick={() => {
                playBrassDialTick()
                tab.onClick()
              }}
              className={cn(
                'relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs whitespace-nowrap transition-colors',
                tab.active
                  ? 'font-semibold text-background dark:text-[#F5C443]'
                  : 'font-medium text-muted-foreground hover:text-foreground'
              )}
            >
              {tab.active && (
                <motion.span
                  layoutId={`lib-tab-${title}`}
                  transition={MOTION_SPRING_CRISP}
                  style={gooeyEnabled ? { filter: `url(#${gooeyId})` } : undefined}
                  className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-[0_2px_8px_-2px_rgba(18,17,16,0.28)] dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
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
