import { memo, useCallback, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { motion } from 'motion/react'
import {
  CheckIcon,
  ChevronDownIcon,
  DicesIcon,
  LayersIcon,
  LoaderCircleIcon,
  LockIcon,
  LockOpenIcon,
  RotateCcwIcon,
  ScissorsIcon,
} from 'lucide-react'
import { StyleOrbitCarousel } from '@/components/studio/Style3DShowcase'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fetchUserAssetsApi } from '@/lib/apiClient'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { getVisualStylePresets, type VisualStyleItem } from '@/lib/stylePresets'
import { playBrassDialTick, playInkStamp, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { NONE_STYLE_PRESET, resolveStyleInfo, type UserAssetDTO } from '../../../shared/studio'

export const StylePresetSelector = memo(function StylePresetSelector({
  value,
  allowFaceStyleShift,
  allowPoseStyleShift,
  onChange,
  onAllowFaceStyleShiftChange,
  onAllowPoseStyleShiftChange,
  onOpenBrowser,
  collapsible = false,
  enabled = true,
  onEnabledChange,
  showReferenceLocks = true,
}: {
  value: string
  allowFaceStyleShift: boolean
  allowPoseStyleShift: boolean
  onChange: (presetKey: string) => void
  onAllowFaceStyleShiftChange: (val: boolean) => void
  onAllowPoseStyleShiftChange: (val: boolean) => void
  onOpenBrowser: (initialCategoryId?: string) => void
  collapsible?: boolean
  enabled?: boolean
  onEnabledChange?: (val: boolean) => void
  showReferenceLocks?: boolean
}) {
  const { platform, user, activeCustomStyleCard } = useStudioShallow((s) => ({
    platform: s.platform,
    user: s.user,
    activeCustomStyleCard: s.activeCustomStyleCard,
  }))
  const { setActiveCustomStyleCard, openAuthModal } = useStudioActions()
  const [diceSpin, setDiceSpin] = useState(0)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [styleTab, setStyleTab] = useState<'public' | 'mine'>('public')
  const [myStyleAssets, setMyStyleAssets] = useState<UserAssetDTO[]>([])
  const [loadingMyStyles, setLoadingMyStyles] = useState(false)

  const loadMyStyles = useCallback(async () => {
    if (!user) return
    setLoadingMyStyles(true)
    try {
      const res = await fetchUserAssetsApi('style')
      setMyStyleAssets(res.assets)
    } catch {
      // ignore transient error
    } finally {
      setLoadingMyStyles(false)
    }
  }, [user])

  const isExpanded = !collapsible || enabled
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
      : collapsible
        ? '点选下方画风生效'
        : '默认直出'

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
  const displayDetail = displayTagline
    ? `${displayCategory} · ${displayTagline}`
    : displayCategory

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

  const handleToggleEnabled = (next: boolean) => {
    playMechanicalSwitch(next ? 1.06 : 0.94)
    if (!next) setHoveredKey(null)
    onEnabledChange?.(next)
  }

  const pickRandomStyle = () => {
    const candidates = visualStyles.map((s) => s.key).filter((k) => k !== effectiveKey)
    const pool = candidates.length > 0 ? candidates : visualStyles.map((s) => s.key)
    if (!pool.length) return
    playBrassDialTick()
    setDiceSpin((s) => s + 1)
    onChange(pool[Math.floor(Math.random() * pool.length)])
  }

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 @[620px]/controls:flex-nowrap">
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <span className="text-xs font-extrabold tracking-tight text-foreground sm:text-sm">
            画风
          </span>

          {collapsible && (
            <Switch
              size="sm"
              checked={isExpanded}
              onCheckedChange={handleToggleEnabled}
              aria-label={isExpanded ? '关闭画风预设并折叠' : '启用画风预设并展开'}
            />
          )}

          {isExpanded && (
            <>
              <div className="inline-flex h-7 items-center rounded-full border border-border/80 bg-secondary/45 p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    setStyleTab('public')
                    setHoveredKey(null)
                  }}
                  className={cn(
                    'h-full cursor-pointer rounded-full px-2.5 text-xs font-semibold transition-colors',
                    styleTab === 'public'
                      ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  精选
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!user) {
                      openAuthModal('login')
                      return
                    }
                    playBrassDialTick()
                    setStyleTab('mine')
                    setHoveredKey(null)
                    void loadMyStyles()
                  }}
                  className={cn(
                    'h-full cursor-pointer rounded-full px-2.5 text-xs font-semibold transition-colors',
                    styleTab === 'mine'
                      ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  我的
                </button>
              </div>

              <button
                type="button"
                onClick={() => onOpenBrowser('all')}
                title="更换画风（打开全部画风图鉴）"
                aria-label="更换画风（打开全部画风图鉴）"
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/40 hover:text-foreground active:scale-[0.97] dark:bg-muted/40"
              >
                <LayersIcon className="size-3 text-[var(--skin-accent)]" />
                <span>全部</span>
              </button>

              <button
                type="button"
                onClick={pickRandomStyle}
                disabled={visualStyles.length === 0}
                title="盲选：随机切换一种画风"
                aria-label="随机切换一种画风"
                className="inline-flex h-9 items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-[#E5A918]/70 hover:text-foreground active:scale-[0.97] disabled:opacity-40 sm:h-6.5 sm:px-2 dark:bg-muted/40"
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
                    title="清除已选画风，恢复无预设画风"
                    aria-label="清除已选画风，恢复无预设画风"
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/55 px-2.5 text-xs font-medium text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/40 hover:text-foreground active:scale-[0.97] dark:bg-muted/40"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>清除</span>
                  </button>

                  {showReferenceLocks && (
                    <>
                      <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border/80" />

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
                              'inline-flex h-9 items-center gap-1 rounded-full border px-2.5 text-xs transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:h-6.5',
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
                            ? '已锁定「外貌」：严格按人像与服装参考图还原（点击解锁，允许长相和服装随当前画风调整）'
                            : '已解锁「外貌」：允许人物长相、肤色和服装细节随当前画风调整（点击重新锁定原图）'}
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
                              'inline-flex h-9 items-center gap-1 rounded-full border px-2.5 text-xs transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97] sm:h-6.5',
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
                            ? '已锁定「姿势」：严格按姿势图动作与机位生成（点击解锁，允许动作与机位配合当前画风微调）'
                            : '已解锁「姿势」：保留核心动态，允许微调动作与机位配合自拍、监控等画风（点击重新锁定姿势）'}
                        </TooltipContent>
                      </Tooltip>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {!isExpanded ? (
          <button
            type="button"
            aria-expanded={false}
            onClick={() => handleToggleEnabled(true)}
            title="点击启用并展开画风预设"
            className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/45 px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-foreground/35 hover:text-foreground dark:bg-muted/40"
          >
            <span className="truncate">未启用 · 按提示词直出</span>
            <ChevronDownIcon className="size-3.5 shrink-0 opacity-75" />
          </button>
        ) : (
          <motion.div
            key={displayKey}
            initial={{ opacity: 0, y: 2 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.14 }}
            data-style-caption="true"
            title={`${displayTitle} · ${displayDetail}`}
            className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-secondary/55 px-2.5 py-0.5 text-xs dark:bg-muted/50"
          >
            <span className="max-w-[10rem] shrink-0 truncate font-semibold text-foreground">
              {displayTitle}
            </span>
            <span className="shrink-0 text-muted-foreground/50">·</span>
            <span className="truncate text-muted-foreground">{displayDetail}</span>
          </motion.div>
        )}
      </div>

      {/* 精选 3D 风格轮盘 / 我的收藏风格（统一融合在同一处） */}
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
                还没有收藏个人画风，去「灵感拆图」勾选「画风」即可生成同款标准样图
              </span>
              <Link
                to="/extract"
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
              >
                <ScissorsIcon className="size-3.5" />
                <span>去灵感拆图提取画风</span>
              </Link>
            </div>
          ) : myVisualStyles.length >= 3 ? (
            <StyleOrbitCarousel
              items={myVisualStyles}
              value={effectiveKey}
              onSelect={handleSelectMyStyleKey}
              onHoverChange={setHoveredKey}
            />
          ) : (
            <div className="flex items-center gap-2.5 overflow-x-auto py-1">
              {myStyleAssets.map((asset) => {
                const selected = activeCustomStyleCard?.id === asset.id
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => handleSelectMyStyleKey(asset.id)}
                    className={cn(
                      'group relative flex h-[102px] w-[96px] shrink-0 cursor-pointer flex-col overflow-hidden rounded-xl border transition-colors',
                      selected
                        ? 'border-[#D9381E] ring-1 ring-[#D9381E]/40'
                        : 'border-border/85 hover:border-foreground/40'
                    )}
                  >
                    {asset.imageUrl ? (
                      <img
                        src={asset.imageUrl}
                        alt={asset.title}
                        className="size-full object-cover"
                      />
                    ) : (
                      <div className="flex size-full flex-col">
                        {(asset.palette.length > 0
                          ? asset.palette
                          : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF']
                        ).map((hex, i) => (
                          <span key={`${hex}_${i}`} style={{ backgroundColor: hex }} className="flex-1" />
                        ))}
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pt-4 pb-1 text-center">
                      <span className="block truncate text-xs font-semibold text-white">
                        {asset.title}
                      </span>
                    </div>
                    {selected && (
                      <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-[#D9381E] text-white">
                        <CheckIcon className="size-3" />
                      </span>
                    )}
                  </button>
                )
              })}
              <Link
                to="/extract"
                className="flex h-[102px] w-[92px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border/85 bg-secondary/30 px-2 text-center text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/35 hover:text-foreground"
              >
                <ScissorsIcon className="size-4 text-[#D9381E]" />
                <span>提取更多</span>
              </Link>
            </div>
          )}
        </div>
      ) : collapsible ? (
        <div
          data-open={isExpanded ? 'true' : 'false'}
          aria-hidden={!isExpanded}
          inert={!isExpanded}
          className="ks-accordion-grid"
        >
          <div className="ks-accordion-inner">
            <div className="pt-0.5">
              <StyleOrbitCarousel
                items={visualStyles}
                value={effectiveKey}
                onSelect={onChange}
                onHoverChange={setHoveredKey}
              />
            </div>
          </div>
        </div>
      ) : (
        <StyleOrbitCarousel
          items={visualStyles}
          value={effectiveKey}
          onSelect={onChange}
          onHoverChange={setHoveredKey}
        />
      )}
    </div>
  )
})
