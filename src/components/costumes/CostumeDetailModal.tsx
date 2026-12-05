import { useState } from 'react'
import {
  ArrowUpRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ImageIcon,
  ZoomInIcon,
} from 'lucide-react'
import {
  ShowcaseArtworkFrame,
  ShowcaseDialog,
  ShowcaseStageTabs,
  type ShowcaseStageTabItem,
} from '@/components/common/ShowcaseDialog'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import { getCostumeAccent } from '@/lib/cardAccents'
import { CHARADB_NOTICE_URL } from '@/lib/charadb'
import {
  normalizeCostumeCategory,
  resolveCostumeStyleLabel,
} from '@/lib/costumeFrame'
import { isContainCostumeSource, resolveCostumeSource, SHISEI_SOURCE_URLS } from '@/lib/costumeSources'
import { downloadFileName, referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import type { CostumeItem } from '@/types/gallery'

export interface CostumeDetailModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  item: CostumeItem
  activeTag?: string
  isRedrawPick?: boolean
  picked: boolean
  pickLabel?: string
  onTogglePick: () => void
  onSelectTag: (tag: string) => void
  selectedViewId: string
  onSelectView: (viewId: string) => void
  similarItems?: Array<{ item: CostumeItem; index: number }>
  onSelectSimilar?: (index: number) => void
  onGoStudio?: () => void
  currentIndex: number
  totalCount: number
  direction?: 1 | -1
  onPrev: () => void
  onNext: () => void
  stageMode?: 'frame' | 'zoom'
  onStageModeChange?: (next: 'frame' | 'zoom') => void
}

export function CostumeDetailModal({
  open,
  onOpenChange,
  item,
  activeTag,
  isRedrawPick = false,
  picked,
  pickLabel,
  onTogglePick,
  onSelectTag,
  selectedViewId,
  onSelectView,
  similarItems = [],
  onSelectSimilar,
  onGoStudio,
  currentIndex,
  totalCount,
  direction = 1,
  onPrev,
  onNext,
  stageMode: controlledStageMode,
  onStageModeChange,
}: CostumeDetailModalProps) {
  const [uncontrolledStageMode, setUncontrolledStageMode] = useState<'frame' | 'zoom'>('frame')
  const stageMode = controlledStageMode ?? uncontrolledStageMode
  const setStageMode = (next: 'frame' | 'zoom') => {
    setUncontrolledStageMode(next)
    onStageModeChange?.(next)
  }
  const [viewDir, setViewDir] = useState<{ itemId: string; viewId: string; dir: 1 | -1 }>({
    itemId: '',
    viewId: selectedViewId,
    dir: 1,
  })

  const views = item.views || []
  const hasMultiViews = views.length > 1
  const stageTabItems: ShowcaseStageTabItem<'frame' | 'zoom'>[] = [
    { id: 'frame', label: '画框预览', icon: ImageIcon },
    { id: 'zoom', label: '细节缩放', icon: ZoomInIcon },
  ]
  const activeViewIdx = hasMultiViews
    ? Math.max(0, views.findIndex((v) => v.id === (selectedViewId || 'front')))
    : 0
  const activeViewLabel = hasMultiViews ? views[activeViewIdx]?.label : undefined
  const isHotlinkSource = ['charadb', 'gia-anime'].includes(item.source || '')
  const isCommunitySource = item.source === 'x-community'
  const displayCategory = normalizeCostumeCategory(item.分类)
  const visibleTags = (item.标签 || []).filter(
    (t) => t === activeTag || (t !== displayCategory && t !== item.分类)
  )
  const accent = getCostumeAccent(displayCategory, item.一级分类)
  const sourceLabel = resolveCostumeSource(item).label
  const styleKind = resolveCostumeStyleLabel(item)
  const fullImageUrl = referenceImageUrl(item.原图)

  const resolvedPickLabel =
    pickLabel ??
    (isRedrawPick
      ? activeViewLabel
        ? `选为参考（${activeViewLabel}）`
        : '选为参考'
      : picked
        ? activeViewLabel
          ? `已选${activeViewLabel} · 移除`
          : '已选入（点击移除）'
        : activeViewLabel
          ? `加入配方（${activeViewLabel}）`
          : '加入配方')

  const externalHref =
    item.source === 'shisei'
      ? fullImageUrl
      : isCommunitySource
        ? item.原帖地址 || item.来源地址 || fullImageUrl
        : item.来源地址 || fullImageUrl

  const externalLabel = isHotlinkSource
    ? '原作者站点'
    : isCommunitySource && (item.原帖地址 || item.来源地址)
      ? '查看原帖'
      : '新窗口打开'

  const effectiveDir =
    viewDir.itemId === item.id && viewDir.viewId === selectedViewId ? viewDir.dir : direction

  const handleViewSwitch = (nextViewId: string) => {
    const prevIdx = views.findIndex((v) => v.id === (selectedViewId || 'front'))
    const nextIdx = views.findIndex((v) => v.id === nextViewId)
    const dir: 1 | -1 = prevIdx !== -1 && nextIdx !== -1 && nextIdx < prevIdx ? -1 : 1
    setViewDir({ itemId: item.id, viewId: nextViewId, dir })
    onSelectView(nextViewId)
  }

  const handleOpenChange = (next: boolean) => {
    onOpenChange(next)
    if (!next) setStageMode('frame')
  }

  const stageHints = [
    '点击画框放大',
    ...(totalCount > 1 ? ['←/→ 切套'] : []),
    ...(hasMultiViews ? ['↑/↓ 切视角'] : []),
  ].join(' · ')

  return (
    <ShowcaseDialog
      open={open}
      onOpenChange={handleOpenChange}
      accent={accent}
      categoryLabel={displayCategory}
      secondaryTag={styleKind !== displayCategory ? styleKind : undefined}
      title={item.服装名称}
      picked={picked}
      stampLabel={isRedrawPick ? '已选为参考' : '已加入配方'}
      pickLabel={resolvedPickLabel}
      onTogglePick={onTogglePick}
      downloadHref={fullImageUrl}
      downloadName={downloadFileName(item.id, item.原图, 'webp')}
      downloadExternal={isHotlinkSource}
      downloadLabel={isHotlinkSource ? '前往来源原图' : '下载高清原图'}
      externalHref={externalHref}
      externalLabel={externalLabel}
      stageTopLeft={
        <ShowcaseStageTabs
          layoutId="costume-stage-tab"
          value={stageMode}
          onChange={setStageMode}
          items={stageTabItems}
        />
      }
      stageContent={
        stageMode === 'zoom' ? (
          <div className="w-full pt-2">
            <ZoomViewport
              imageUrl={referenceImageUrl(item.预览图 || item.原图)}
              alt={item.服装名称}
              className="min-h-0 h-[56dvh]"
            />
          </div>
        ) : (
          <div className="relative -mx-6 flex w-[calc(100%+3rem)] items-center justify-center">
            {totalCount > 1 && (
              <>
                <button
                  type="button"
                  aria-label="上一套服装"
                  onClick={onPrev}
                  className="absolute top-1/2 left-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                >
                  <ChevronLeftIcon className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="下一套服装"
                  onClick={onNext}
                  className="absolute top-1/2 right-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                >
                  <ChevronRightIcon className="size-4" />
                </button>
              </>
            )}
            <ShowcaseArtworkFrame
              imageUrl={referenceImageUrl(item.预览图 || item.原图)}
              alt={item.服装名称}
              direction={effectiveDir}
              onZoom={() => setStageMode('zoom')}
            />
          </div>
        )
      }
      stageFooter={
        stageMode !== 'zoom' ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {hasMultiViews && (
                <div className="flex items-center gap-1.5 rounded-full border border-border bg-background/85 px-3 py-1 backdrop-blur-md">
                  <div className="flex items-center gap-1">
                    {views.map((entry, idx) => {
                      const active = idx === activeViewIdx
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          aria-label={`切换到${entry.label}`}
                          onClick={() => handleViewSwitch(entry.id)}
                          className="group/dot inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center rounded-full p-1"
                        >
                          <span
                            className={cn(
                              'h-2 rounded-full transition-colors duration-200 ease-[var(--ease-out)]',
                              active
                                ? 'w-5 bg-foreground'
                                : 'w-2 bg-muted-foreground/35 group-hover/dot:bg-muted-foreground/65'
                            )}
                          />
                        </button>
                      )
                    })}
                  </div>
                  <span className="pl-0.5 text-xs text-muted-foreground">
                    {activeViewLabel}{' '}
                    <span className="font-mono tabular-nums">
                      {activeViewIdx + 1}/{views.length}
                    </span>
                  </span>
                </div>
              )}
              {totalCount > 1 && (
                <span className="rounded-full border border-border bg-background/85 px-3 py-1 font-mono text-xs font-medium tabular-nums text-foreground backdrop-blur-md">
                  {(currentIndex + 1).toLocaleString('zh-CN')} / {totalCount.toLocaleString('zh-CN')}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{stageHints}</p>
          </>
        ) : null
      }
      sidebarBody={
        <div className="space-y-3.5">
          {!isRedrawPick && picked && onGoStudio && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#19857B]/35 bg-[#19857B]/10 px-3 py-2 text-xs">
              <span className="font-medium text-[#116E65] dark:text-[#4FD1C5]">
                已加入当前配方
              </span>
              <button
                type="button"
                onClick={onGoStudio}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 py-1 text-xs font-semibold text-background transition-opacity hover:opacity-90"
              >
                <span>去创作台</span>
                <ArrowUpRightIcon className="size-3.5" />
              </button>
            </div>
          )}

          {hasMultiViews && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium tracking-wide text-muted-foreground">服装视角</span>
                <span className="text-muted-foreground">
                  <span className="font-mono tabular-nums">{views.length}</span> 视角
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5" aria-label="服装视角">
                {views.map((entry) => {
                  const active = (selectedViewId || 'front') === entry.id
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleViewSwitch(entry.id)}
                      className={cn(
                        'cursor-pointer rounded-xl py-1.5 text-xs font-medium transition-colors duration-150',
                        active
                          ? 'bg-primary text-primary-foreground shadow-sm'
                          : 'border border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'
                      )}
                    >
                      {entry.label}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {visibleTags.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium tracking-wide text-muted-foreground">单品标签</span>
                <span className="text-xs text-muted-foreground">点击筛选同款</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {visibleTags.map((t) => {
                  const isCurrentTag = activeTag === t
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={isCurrentTag}
                      onClick={() => {
                        onSelectTag(isCurrentTag ? 'all' : t)
                        onOpenChange(false)
                      }}
                      className={cn(
                        'cursor-pointer rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
                        isCurrentTag
                          ? 'border-primary bg-primary text-primary-foreground dark:border-[#E5A918]/50 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                          : 'border-border bg-muted/65 text-foreground hover:bg-primary hover:text-primary-foreground'
                      )}
                    >
                      #{t}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <dl className="grid grid-cols-[52px_1fr] gap-y-1.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs">
            <dt className="text-muted-foreground">编号</dt>
            <dd className="font-mono text-foreground">{item.id}</dd>
            <dt className="text-muted-foreground">来源</dt>
            <dd className="truncate text-foreground">{sourceLabel}</dd>
          </dl>

          {similarItems.length > 0 && onSelectSimilar && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium tracking-wide text-muted-foreground">相近款式</span>
                <span className="text-xs text-muted-foreground">点击切换</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {similarItems.map(({ item: sim, index: simIdx }) => {
                  const simContain = isContainCostumeSource(sim.source)
                  return (
                    <button
                      key={sim.id}
                      type="button"
                      title={sim.服装名称}
                      aria-label={`切换到相近款式：${sim.服装名称}`}
                      onClick={() => onSelectSimilar(simIdx)}
                      className={cn(
                        'group relative aspect-[3/4] w-full cursor-pointer overflow-hidden rounded-lg border border-border transition-[transform,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/45 active:scale-[0.96]',
                        sim.source === 'shisei' ? 'bg-[#E6E6E8]' : 'bg-muted/40'
                      )}
                    >
                      <img
                        src={referenceImageUrl(sim.缩略图)}
                        alt={sim.服装名称}
                        loading="eager"
                        decoding="async"
                        className={cn(
                          'size-full transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-105',
                          simContain ? 'object-contain' : 'object-cover object-top'
                        )}
                      />
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {item.source === 'shisei' && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>Shisei / wquguru · 历代服饰参考，并非专业历史复原。</p>
              <div className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Shisei 来源与许可">
                <a className="underline hover:text-foreground" href={SHISEI_SOURCE_URLS.repository} target="_blank" rel="noopener noreferrer">
                  原仓库
                </a>
                <a className="underline hover:text-foreground" href={SHISEI_SOURCE_URLS.catalog} target="_blank" rel="noopener noreferrer">
                  条目目录
                </a>
                <a className="underline hover:text-foreground" href={SHISEI_SOURCE_URLS.license} target="_blank" rel="noopener noreferrer">
                  来源许可
                </a>
              </div>
            </div>
          )}
          {item.source === 'charadb' && (
            <a className="block text-xs text-muted-foreground underline hover:text-foreground" href={CHARADB_NOTICE_URL} target="_blank" rel="noopener noreferrer">
              图片仅作参考，禁止真人、未成年人及再分发；查看原作者条件
            </a>
          )}
        </div>
      }
    />
  )
}
