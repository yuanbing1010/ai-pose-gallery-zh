import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  CheckIcon,
  DicesIcon,
  LayersIcon,
  LoaderCircleIcon,
  LockIcon,
  LockOpenIcon,
  RotateCcwIcon,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fetchUserAssetsApi } from '@/lib/apiClient'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { getVisualStylePresets, type VisualStyleItem } from '@/lib/stylePresets'
import { playBrassDialTick, playInkStamp, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { NONE_STYLE_PRESET, resolveStyleInfo, type UserAssetDTO } from '../../../shared/studio'

function StyleSwatchStrip({
  items,
  value,
  paletteByKey,
  onSelect,
  onHoverChange,
}: {
  items: VisualStyleItem[]
  value: string
  paletteByKey?: Record<string, string[]>
  onSelect: (key: string) => void
  onHoverChange?: (key: string | null) => void
}) {
  const railRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = railRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [items.length])

  return (
    <div
      ref={railRef}
      role="radiogroup"
      aria-label="选择画风预设"
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') onHoverChange?.(null)
      }}
      className="ed-fade-mask-x no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto overscroll-x-contain py-1 pr-6 pl-0.5"
    >
      {items.map((item, idx) => {
        const selected = item.key === value
        const palette = paletteByKey?.[item.key]
        const fallbackPalette =
          palette && palette.length > 0 ? palette : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF']

        return (
          <button
            key={item.key}
            type="button"
            role="radio"
            aria-checked={selected}
            title={item.tagline ? `${item.label} · ${item.tagline}` : item.label}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') onHoverChange?.(item.key)
            }}
            onFocus={(e) => {
              if (e.currentTarget.matches(':focus-visible')) onHoverChange?.(item.key)
            }}
            onBlur={() => onHoverChange?.(null)}
            onClick={(e) => {
              playBrassDialTick()
              onSelect(item.key)
              e.currentTarget.scrollIntoView({
                behavior: 'smooth',
                inline: 'nearest',
                block: 'nearest',
              })
            }}
            className={cn(
              'group relative flex h-[104px] w-[86px] shrink-0 cursor-pointer flex-col overflow-hidden rounded-xl border bg-[#E8E3D9] text-left transition-[transform,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-ring sm:h-[110px] sm:w-[92px] dark:bg-[#23211D]',
              selected
                ? 'border-[#D9381E] ring-1 ring-[#D9381E]/45'
                : 'border-border/80 hover:-translate-y-0.5 hover:border-foreground/40'
            )}
          >
            {item.preview ? (
              <img
                src={item.preview}
                alt={item.label}
                loading={idx < 12 ? 'eager' : 'lazy'}
                decoding="async"
                className="size-full object-cover transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-[1.04]"
              />
            ) : (
              <div className="flex size-full flex-col">
                {fallbackPalette.map((hex, i) => (
                  <span key={`${hex}_${i}`} style={{ backgroundColor: hex }} className="flex-1" />
                ))}
              </div>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-5 pb-1 text-center">
              <span className="block truncate text-xs font-semibold text-white">
                {item.shortLabel || item.label}
              </span>
            </div>
            {selected && (
              <span className="pointer-events-none absolute top-1.5 right-1.5 flex size-4.5 items-center justify-center rounded-full bg-[#D9381E] text-white shadow-xs">
                <CheckIcon className="size-3" />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export const StylePresetSelector = memo(function StylePresetSelector({
  value,
  allowFaceStyleShift,
  allowPoseStyleShift,
  onChange,
  onAllowFaceStyleShiftChange,
  onAllowPoseStyleShiftChange,
  onOpenBrowser,
  showReferenceLocks = true,
}: {
  value: string
  allowFaceStyleShift: boolean
  allowPoseStyleShift: boolean
  onChange: (presetKey: string) => void
  onAllowFaceStyleShiftChange: (val: boolean) => void
  onAllowPoseStyleShiftChange: (val: boolean) => void
  onOpenBrowser: (initialCategoryId?: string) => void
  showReferenceLocks?: boolean
}) {
  const prefersReduced = useReducedMotion()
  const { platform, currentUserId, activeCustomStyleCard } = useStudioShallow((s) => ({
    platform: s.platform,
    currentUserId: s.user?.id ?? null,
    activeCustomStyleCard: s.activeCustomStyleCard,
  }))
  const { setActiveCustomStyleCard, openAuthModal } = useStudioActions()
  const [diceSpin, setDiceSpin] = useState(0)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [styleTab, setStyleTab] = useState<'public' | 'mine'>(() =>
    activeCustomStyleCard ? 'mine' : 'public'
  )
  const [myStyleAssets, setMyStyleAssets] = useState<UserAssetDTO[]>([])
  const [loadingMyStyles, setLoadingMyStyles] = useState(false)
  const [loadedStylesUserId, setLoadedStylesUserId] = useState<string | null>(null)

  const loadMyStyles = useCallback(async () => {
    if (!currentUserId) return
    setLoadingMyStyles(true)
    try {
      const res = await fetchUserAssetsApi('style')
      setMyStyleAssets(res.assets)
    } catch {
      // ignore transient error
    } finally {
      setLoadedStylesUserId(currentUserId)
      setLoadingMyStyles(false)
    }
  }, [currentUserId])

  if (loadedStylesUserId !== null && loadedStylesUserId !== currentUserId) {
    setLoadedStylesUserId(null)
    setMyStyleAssets([])
  }

  useEffect(() => {
    if (
      styleTab === 'mine' &&
      currentUserId &&
      loadedStylesUserId !== currentUserId &&
      !loadingMyStyles
    ) {
      void loadMyStyles()
    }
  }, [styleTab, currentUserId, loadedStylesUserId, loadingMyStyles, loadMyStyles])

  const visualStyles = useMemo(() => getVisualStylePresets(platform), [platform])
  const myVisualStyles = useMemo<VisualStyleItem[]>(
    () =>
      myStyleAssets.map((a) => ({
        key: `custom:${a.id}`,
        categoryId: 'mine',
        categoryLabel: '我的画风',
        subcategoryId: 'extracted',
        subcategoryLabel: '收藏',
        label: a.title,
        shortLabel: a.title,
        tagline: a.tags.slice(0, 2).join(' · '),
        poseMode: 'strict',
        preview: a.imageUrl || undefined,
      })),
    [myStyleAssets]
  )

  const isCustomActive = Boolean(activeCustomStyleCard)
  const isNone = !isCustomActive && (value === 'none' || !visualStyles.some((s) => s.key === value))
  const effectiveKey = isCustomActive
    ? `custom:${activeCustomStyleCard!.id}`
    : isNone
      ? 'none'
      : value
  const activeVisual = isCustomActive
    ? myVisualStyles.find((s) => s.key === effectiveKey) ?? null
    : visualStyles.find((s) => s.key === effectiveKey) ?? null
  const faceLocked = !allowFaceStyleShift
  const poseLocked = !allowPoseStyleShift
  const resolved = resolveStyleInfo(isCustomActive ? 'none' : effectiveKey, platform)
  const hoveredVisual = hoveredKey
    ? (styleTab === 'mine' ? myVisualStyles : visualStyles).find((s) => s.key === hoveredKey) ?? null
    : null

  const title = isCustomActive
    ? activeCustomStyleCard!.title
    : activeVisual?.label || NONE_STYLE_PRESET.label
  const categoryBadge = isCustomActive
    ? '我的画风'
    : !isNone && resolved.categoryLabel && resolved.subcategoryLabel
      ? `${resolved.categoryLabel} · ${resolved.subcategoryLabel}`
      : ''

  const displayVisual = hoveredVisual ?? activeVisual
  const displayKey = hoveredVisual ? `hover-${hoveredVisual.key}` : effectiveKey
  const displayTitle = hoveredVisual ? hoveredVisual.label : title
  const displayCategory = hoveredVisual
    ? `${hoveredVisual.categoryLabel} · ${hoveredVisual.subcategoryLabel}`
    : categoryBadge
  const displayTagline = (
    displayVisual?.tagline ||
    (isCustomActive ? activeCustomStyleCard!.tags.slice(0, 2).join(' · ') : resolved.tagline) ||
    ''
  ).trim()
  const displayDetail =
    displayCategory && displayTagline
      ? `${displayCategory} · ${displayTagline}`
      : displayCategory || displayTagline

  const handleSelectMyStyleKey = (key: string) => {
    const rawId = key.startsWith('custom:') ? key.slice('custom:'.length) : key
    const asset = myStyleAssets.find((a) => a.id === rawId)
    if (!asset) return
    playInkStamp()
    setActiveCustomStyleCard({
      id: asset.id,
      title: asset.title,
      tags: asset.tags,
      palette: asset.palette,
      previewUrl: asset.imageUrl ?? null,
      promptPayload: asset.promptPayload,
    })
  }

  const pickRandomStyle = () => {
    if (styleTab === 'mine') {
      if (loadingMyStyles) {
        toast.info('正在加载我的画风，请稍候')
        return
      }
      if (myVisualStyles.length === 0) {
        toast.info('我的画风中暂无收藏，请先收藏或切换到精选画风')
        return
      }
      const candidates = myVisualStyles.map((s) => s.key).filter((k) => k !== effectiveKey)
      const pool = candidates.length > 0 ? candidates : myVisualStyles.map((s) => s.key)
      playBrassDialTick()
      setDiceSpin((s) => s + 1)
      handleSelectMyStyleKey(pool[Math.floor(Math.random() * pool.length)])
      return
    }
    const candidates = visualStyles.map((s) => s.key).filter((k) => k !== effectiveKey)
    const pool = candidates.length > 0 ? candidates : visualStyles.map((s) => s.key)
    if (!pool.length) return
    playBrassDialTick()
    setDiceSpin((s) => s + 1)
    onChange(pool[Math.floor(Math.random() * pool.length)])
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 @[620px]/controls:flex-nowrap">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            画风
          </span>

          <div
            role="tablist"
            aria-label="画风来源"
            className="inline-flex h-7 items-center rounded-full border border-border/80 bg-secondary/45 p-0.5"
          >
            {(
              [
                { id: 'public', label: '精选画风' },
                { id: 'mine', label: '我的' },
              ] as const
            ).map((tab) => {
              const active = styleTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (tab.id === 'mine' && !currentUserId) {
                      openAuthModal('login')
                      return
                    }
                    playBrassDialTick()
                    setStyleTab(tab.id)
                    setHoveredKey(null)
                  }}
                  className={cn(
                    'relative h-full cursor-pointer rounded-full px-2.5 text-xs font-semibold transition-colors',
                    active
                      ? 'text-background dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="studio-style-tab-pill"
                      transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                      className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-xs dark:bg-[#E5A918]/20 dark:ring-1 dark:ring-[#E5A918]/45"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              )
            })}
          </div>

              <button
                type="button"
                onClick={() => onOpenBrowser('all')}
                title="全部画风"
                aria-label="打开全部画风"
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-foreground/80 transition-[transform,scale,translate,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/40 hover:text-foreground active:scale-[0.97] dark:border-white/18 dark:bg-white/[0.08] dark:text-foreground/90 dark:hover:border-white/35 dark:hover:text-white"
              >
                <LayersIcon className="size-3 text-[var(--skin-accent)]" />
                <span>画风图鉴</span>
              </button>

              <button
                type="button"
                onClick={pickRandomStyle}
                disabled={styleTab === 'public' && visualStyles.length === 0}
                title="随机切换一种画风"
                aria-label="随机切换一种画风"
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-foreground/80 transition-[transform,scale,translate,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/70 hover:text-foreground active:scale-[0.97] disabled:opacity-40 dark:border-white/18 dark:bg-white/[0.08] dark:text-foreground/90 dark:hover:border-[#E5A918]/70 dark:hover:text-white"
              >
                <motion.span
                  animate={{ rotate: diceSpin * 360 }}
                  transition={{ duration: 0.26, ease: MOTION_EASE_OUT }}
                  className="inline-flex items-center"
                >
                  <DicesIcon className="size-3 text-[#E5A918]" />
                </motion.span>
                <span>盲选</span>
              </button>

              {!isNone && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      playMechanicalSwitch(0.88)
                      onChange('none')
                      setActiveCustomStyleCard(null)
                    }}
                    title="恢复无预设画风"
                    aria-label="清除画风"
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-muted-foreground transition-[transform,scale,translate,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/40 hover:text-foreground active:scale-[0.97] dark:bg-muted/40"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>清除画风</span>
                  </button>

                  {showReferenceLocks && (
                    <>
                      <span aria-hidden="true" className="mx-0.5 hidden h-3.5 w-px shrink-0 bg-border/80 sm:inline-block" />

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-pressed={faceLocked}
                            onClick={() => {
                              playMechanicalSwitch(faceLocked ? 0.92 : 1.08)
                              onAllowFaceStyleShiftChange(!allowFaceStyleShift)
                            }}
                            aria-label={
                              faceLocked
                                ? '已锁定外貌，点击解锁以允许随画风调整'
                                : '已解锁外貌，点击锁定参考图外貌'
                            }
                            className={cn(
                              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs transition-[transform,scale,translate,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                              faceLocked
                                ? 'border-[#C42F16] bg-[#C42F16] font-bold text-white shadow-xs hover:bg-[#B22812]'
                                : 'border-border/80 bg-secondary/55 font-medium text-muted-foreground hover:border-foreground/45 hover:text-foreground dark:bg-muted/40'
                            )}
                          >
                            {faceLocked ? (
                              <LockIcon className="size-3 shrink-0 text-white" />
                            ) : (
                              <LockOpenIcon className="size-3 shrink-0 opacity-70" />
                            )}
                            <span>锁定外貌</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-[260px] text-xs leading-relaxed">
                          {faceLocked
                            ? '已锁定外貌：严格还原参考图中的长相与服装'
                            : '已解锁外貌：允许人物外貌与服装细节随当前画风调整'}
                        </TooltipContent>
                      </Tooltip>

                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            aria-pressed={poseLocked}
                            onClick={() => {
                              playMechanicalSwitch(poseLocked ? 0.92 : 1.08)
                              onAllowPoseStyleShiftChange(!allowPoseStyleShift)
                            }}
                            aria-label={
                              poseLocked
                                ? '已锁定姿势，点击解锁以允许随画风微调'
                                : '已解锁姿势，点击锁定参考图姿势'
                            }
                            className={cn(
                              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs transition-[transform,scale,translate,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                              poseLocked
                                ? 'border-[#116E65] bg-[#116E65] font-bold text-white shadow-xs hover:bg-[#0E5C54]'
                                : 'border-border/80 bg-secondary/55 font-medium text-muted-foreground hover:border-foreground/45 hover:text-foreground dark:bg-muted/40'
                            )}
                          >
                            {poseLocked ? (
                              <LockIcon className="size-3 shrink-0 text-white" />
                            ) : (
                              <LockOpenIcon className="size-3 shrink-0 opacity-70" />
                            )}
                            <span>锁定姿势</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-[260px] text-xs leading-relaxed">
                          {poseLocked
                            ? '已锁定姿势：严格按参考图动作与机位生成'
                            : '已解锁姿势：保留核心动态，允许动作与机位配合当前画风微调'}
                        </TooltipContent>
                      </Tooltip>
                    </>
                  )}
                </>
              )}
        </div>

        <motion.div
          key={displayKey}
          initial={{ opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.14 }}
          data-style-caption="true"
          title={displayDetail ? `${displayTitle} · ${displayDetail}` : displayTitle}
          className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-secondary/55 px-2.5 py-0.5 text-xs dark:bg-muted/50"
        >
          <span className="max-w-[10rem] shrink-0 truncate font-semibold text-foreground">
            {displayTitle}
          </span>
          {displayDetail && (
            <>
              <span className="shrink-0 text-muted-foreground/50">·</span>
              <span className="truncate text-muted-foreground">{displayDetail}</span>
            </>
          )}
        </motion.div>
      </div>

      {/* 精选画风 / 我的收藏风格（统一清晰横向色卡条，零 3D 透视变形） */}
      {styleTab === 'mine' ? (
        <div className="pt-1">
          {loadingMyStyles ? (
            <div className="flex h-[108px] items-center justify-center rounded-2xl border border-border/75 bg-secondary/30 text-xs text-muted-foreground">
              <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
              <span>正在加载我收藏的画风…</span>
            </div>
          ) : myVisualStyles.length === 0 ? (
            <div className="flex h-[108px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border/80 bg-secondary/25 px-4 text-center">
              <span className="text-xs text-muted-foreground">
                还没有已收藏的个人画风，可先在「精选画风」中选择风格预设
              </span>
              <button
                type="button"
                onClick={() => {
                  playBrassDialTick()
                  setStyleTab('public')
                }}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
              >
                <span>查看精选画风</span>
              </button>
            </div>
          ) : (
            <StyleSwatchStrip
              items={myVisualStyles}
              value={effectiveKey}
              paletteByKey={Object.fromEntries(
                myStyleAssets.map((a) => [`custom:${a.id}`, a.palette])
              )}
              onSelect={handleSelectMyStyleKey}
              onHoverChange={setHoveredKey}
            />
          )}
        </div>
      ) : (
        <StyleSwatchStrip
          items={visualStyles}
          value={effectiveKey}
          onSelect={onChange}
          onHoverChange={setHoveredKey}
        />
      )}
    </div>
  )
})
