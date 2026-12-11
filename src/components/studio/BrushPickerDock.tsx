import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { ChevronDownIcon, LoaderCircleIcon } from 'lucide-react'
import { STUDIO_ARTISTS } from '@/lib/artists'

const ArtistStageSelector = lazy(() =>
  import('@/components/studio/ArtistSprite3D').then((m) => ({ default: m.ArtistStageSelector }))
)
import { getBrushPalette } from '@/lib/brushPalettes'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import {
  getProfileModeCompatibility,
  type ImageProviderId,
  type ProviderPublicInfo,
  type StudioResolution,
} from '../../../shared/studio'

export interface BrushPickerDockProps {
  providers: ProviderPublicInfo[]
  providersLoaded: boolean
  activeProviderId: ImageProviderId
  activeProfileId: string | null
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  activeBrushName: string
  activeResolution?: StudioResolution | null
  resolutionOptions?: readonly { resolution: StudioResolution }[]
  onSelectResolution?: (resolution: StudioResolution) => void
  onSelectProvider: (providerId: ImageProviderId) => void
  onSelectProfile: (providerId: ImageProviderId, profileId: string) => void
  /** 模式兼容校验：默认 'recipe'（需参考图），纯文生图场景传 'prompt' */
  studioMode?: 'recipe' | 'prompt'
  /** 当前工作流所需参考图张数，用于过滤单图/双图上限画笔 */
  refCount?: number
  /** 工作流支持多图自动拼合时放行单图/双图上限校验 */
  autoStitchSupported?: boolean
  /** 为 true 时直接隐藏当前功能不支持的模型与旧版画笔，而非置灰显示不可用 */
  hideUnsupported?: boolean
  disabled?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title?: string
  /** 画笔触发按钮旁的轻量辅助控件（如高分辨率建议胶囊） */
  extraControls?: ReactNode
  /** 右侧唯一朱砂红主操作按钮 */
  action: ReactNode
  className?: string
}

const BRUSH_PANEL_IDEAL_WIDTH = 740
const BRUSH_PANEL_COMFORT_HEIGHT = 410
const TOP_NAV_CLEARANCE = 76
const VIEWPORT_MARGIN = 12
const PANEL_GAP = 10

interface PanelGeometry {
  left: number
  width: number
  placement: 'top' | 'bottom'
  bottom?: number
  top?: number
  maxHeight: number
}

export function BrushPickerDock({
  providers,
  providersLoaded,
  activeProviderId,
  activeProfileId,
  selectedProfileByProvider,
  activeBrushName,
  activeResolution,
  resolutionOptions,
  onSelectResolution,
  onSelectProvider,
  onSelectProfile,
  studioMode = 'recipe',
  refCount,
  autoStitchSupported = false,
  hideUnsupported = false,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  title = '选择画笔',
  extraControls,
  action,
  className,
}: BrushPickerDockProps) {
  const prefersReduced = useReducedMotion()
  const dockRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const [panelGeom, setPanelGeom] = useState<PanelGeometry | null>(null)

  const isControlled = controlledOpen !== undefined
  const rawOpen = isControlled ? controlledOpen : uncontrolledOpen
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(rawOpen) : next
    if (!isControlled) setUncontrolledOpen(resolved)
    onOpenChange?.(resolved)
  }

  const effectiveOpen = disabled ? false : rawOpen

  const effectiveProviders = hideUnsupported
    ? providers
        .map((p) => {
          if (!p.enabled || !p.configured) return null
          const compatModels = p.models.filter(
            (m) =>
              m.enabled &&
              m.configured &&
              getProfileModeCompatibility(m, studioMode, {
                textFallbackEnabled: false,
                refCount,
                autoStitchSupported,
              }).compatible
          )
          if (compatModels.length === 0) return null
          return { ...p, models: compatModels }
        })
        .filter((p): p is ProviderPublicInfo => p !== null)
    : providers

  const visibleArtists = hideUnsupported
    ? STUDIO_ARTISTS.filter((artist) =>
        effectiveProviders.some((p) => p.providerId === artist.id)
      )
    : STUDIO_ARTISTS
  const effectiveArtists = visibleArtists.length > 0 ? visibleArtists : STUDIO_ARTISTS
  const panelProviders = effectiveProviders.length > 0 ? effectiveProviders : providers

  // 按「模型精灵排布宽度」与「画笔最多那个模型的整排画笔展开宽度」取较大值，
  // 尽量打开即见全部画笔、不出现左右切换箭头，同时以 BRUSH_PANEL_IDEAL_WIDTH (740px) 封顶
  const estimateBrushRackWidth = (models: readonly { displayName?: string }[]) => {
    if (models.length === 0) return 0
    let total = 56 + Math.max(0, models.length - 1) * 4
    for (const m of models) {
      const label = m.displayName?.trim() || '默认画笔'
      let textPx = 0
      for (const ch of label) {
        textPx += ch.charCodeAt(0) > 0x7f ? 12.5 : 7.4
      }
      total += Math.ceil(textPx) + 44
    }
    return total
  }
  const maxBrushRackWidth = effectiveArtists.reduce((best, artist) => {
    const prov = panelProviders.find((p) => p.providerId === artist.id)
    const enabledModels = (prov?.models ?? []).filter((m) => m.enabled && m.configured)
    return Math.max(best, estimateBrushRackWidth(enabledModels))
  }, 0)
  const artistCardsWidth =
    effectiveArtists.length * 124 + Math.max(0, effectiveArtists.length - 1) * 6 + 44
  const panelIdealWidth =
    hideUnsupported && effectiveArtists.length < 6
      ? Math.min(BRUSH_PANEL_IDEAL_WIDTH, Math.max(260, artistCardsWidth, maxBrushRackWidth))
      : BRUSH_PANEL_IDEAL_WIDTH

  const updatePanelGeometry = useCallback(() => {
    const anchor = triggerRef.current ?? dockRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(panelIdealWidth, Math.max(248, vw - VIEWPORT_MARGIN * 2))
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.left, vw - width - VIEWPORT_MARGIN)
    )
    const spaceAboveSafe = rect.top - TOP_NAV_CLEARANCE - PANEL_GAP
    const spaceAboveFull = rect.top - VIEWPORT_MARGIN - PANEL_GAP
    const spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP
    const openBelow = spaceAboveSafe < BRUSH_PANEL_COMFORT_HEIGHT && spaceBelow > spaceAboveSafe

    if (openBelow) {
      setPanelGeom({
        left,
        width,
        placement: 'bottom',
        top: rect.bottom + PANEL_GAP,
        maxHeight: Math.min(480, Math.max(240, spaceBelow)),
      })
    } else {
      setPanelGeom({
        left,
        width,
        placement: 'top',
        bottom: vh - rect.top + PANEL_GAP,
        maxHeight: Math.min(480, Math.max(240, spaceAboveFull)),
      })
    }
  }, [panelIdealWidth])

  useLayoutEffect(() => {
    if (!effectiveOpen) return
    updatePanelGeometry()
    let rafId = 0
    const onScrollOrResize = () => {
      if (rafId !== 0) return
      rafId = window.requestAnimationFrame(() => {
        rafId = 0
        updatePanelGeometry()
      })
    }
    window.addEventListener('resize', onScrollOrResize)
    window.addEventListener('scroll', onScrollOrResize, { capture: true, passive: true })
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, { capture: true })
    }
  }, [effectiveOpen, updatePanelGeometry])

  const activeProviderInfo = providers.find((p) => p.providerId === activeProviderId)
  const activeEnabledModels = (activeProviderInfo?.models ?? []).filter((m) => m.enabled)
  const activeModelIdx = activeProfileId
    ? Math.max(
        0,
        activeEnabledModels.findIndex((m) => m.profileId === activeProfileId)
      )
    : 0
  const activeBrushPalette =
    activeEnabledModels.length > 0 ? getBrushPalette(activeModelIdx) : null
  const activeBrushColor = activeBrushPalette?.hex || '#E5A918'

  useEffect(() => {
    if (!effectiveOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          document.querySelector(
            '[data-slot="dialog-content"], [role="menu"], [role="listbox"], [data-slot="select-content"]'
          )
        ) {
          return
        }
        e.stopPropagation()
        if (!isControlled) setUncontrolledOpen(false)
        onOpenChange?.(false)
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('[data-radix-popper-content-wrapper]') ||
        target.closest('[data-brush-picker-panel]')
      ) {
        return
      }
      if (
        (dockRef.current && dockRef.current.contains(target)) ||
        (panelRef.current && panelRef.current.contains(target))
      ) {
        return
      }
      if (!isControlled) setUncontrolledOpen(false)
      onOpenChange?.(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [effectiveOpen, isControlled, onOpenChange])

  const handleSelectProviderSafe = (providerId: ImageProviderId) => {
    const prov = providers.find((p) => p.providerId === providerId)
    const hasCompatible = Boolean(
      prov?.enabled &&
        prov.configured &&
        prov.models.some(
          (m) =>
            m.enabled &&
            m.configured &&
            getProfileModeCompatibility(m, studioMode, {
              textFallbackEnabled: false,
              refCount,
              autoStitchSupported,
            }).compatible
        )
    )
    if (!hasCompatible) {
      toast.info(
        studioMode === 'prompt'
          ? '该分组暂无支持文生图的画笔，已保持当前可用画笔'
          : '该分组暂无支持参考图的画笔，已保持当前可用画笔'
      )
      return
    }
    onSelectProvider(providerId)
  }

  const handleSelectProfileSafe = (providerId: ImageProviderId, profileId: string) => {
    const prov = providers.find((p) => p.providerId === providerId)
    const prof = prov?.models.find((m) => m.profileId === profileId)
    const profCompat = prof
      ? getProfileModeCompatibility(prof, studioMode, {
          textFallbackEnabled: false,
          refCount,
          autoStitchSupported,
        })
      : null
    if (
      !prov?.enabled ||
      !prov.configured ||
      !prof?.enabled ||
      !prof.configured ||
      !profCompat?.compatible
    ) {
      toast.info(
        profCompat?.incompatibleReason ||
          (studioMode === 'prompt'
            ? '该画笔仅支持参考图生图，请选择支持文生图的画笔'
            : '该画笔仅支持纯文字描述，请选择支持参考图的画笔')
      )
      return
    }
    // 保持抽屉展开：让画笔飞入精灵手心的 420ms 动效完整播放，也方便顺手切换下方清晰度
    onSelectProfile(providerId, profileId)
  }

  const showResolutionPicker = Boolean(
    onSelectResolution && resolutionOptions && resolutionOptions.length > 1
  )

  const panelStyle: CSSProperties | undefined = panelGeom
    ? {
        left: panelGeom.left,
        width: panelGeom.width,
        maxHeight: panelGeom.maxHeight,
        ...(panelGeom.placement === 'top'
          ? { bottom: panelGeom.bottom }
          : { top: panelGeom.top }),
      }
    : undefined

  const panelPortal =
    typeof document !== 'undefined'
      ? createPortal(
          <AnimatePresence>
            {effectiveOpen && panelGeom && (
              <motion.div
                ref={panelRef}
                role="dialog"
                data-brush-picker-panel="true"
                aria-label={title}
                onPointerDown={(e) => e.stopPropagation()}
                initial={
                  prefersReduced
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: panelGeom.placement === 'top' ? 10 : -10,
                        scale: 0.985,
                      }
                }
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={
                  prefersReduced
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: panelGeom.placement === 'top' ? 8 : -8,
                        scale: 0.985,
                      }
                }
                transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                style={panelStyle}
                className={cn(
                  '@container/controls pointer-events-auto fixed z-[60] overflow-y-auto overscroll-contain rounded-[22px] border border-border/90 bg-card/98 p-3.5 shadow-[0_18px_56px_rgba(20,18,14,0.22)] backdrop-blur-xl sm:p-4 dark:border-white/14 dark:bg-[#191815]/98 dark:shadow-[0_18px_64px_rgba(0,0,0,0.68)]',
                  panelGeom.placement === 'top' ? 'origin-bottom' : 'origin-top'
                )}
              >
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/80 pb-2">
                  <span className="text-xs font-bold tracking-tight text-foreground">{title}</span>
                  <button
                    type="button"
                    aria-label="收起画笔选择"
                    onClick={() => setOpen(false)}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <ChevronDownIcon
                      className={cn(
                        'size-4 transition-transform',
                        panelGeom?.placement === 'bottom' && 'rotate-180'
                      )}
                    />
                  </button>
                </div>

                <Suspense
                  fallback={
                    <div className="flex h-44 items-center justify-center gap-2 text-xs text-muted-foreground">
                      <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                      <span>加载画笔面板…</span>
                    </div>
                  }
                >
                  <ArtistStageSelector
                    artists={effectiveArtists}
                    providers={panelProviders}
                    providersLoaded={providersLoaded}
                    selectedProvider={activeProviderId}
                    selectedProfileId={activeProfileId}
                    selectedProfileByProvider={selectedProfileByProvider}
                    studioMode={studioMode}
                    refCount={refCount}
                    autoStitchSupported={autoStitchSupported}
                    textFallbackEnabled={false}
                    activeBrushColorHex={activeBrushPalette?.hex}
                    activeBrushGlowHex={activeBrushPalette?.glowHex}
                    onSelectProvider={handleSelectProviderSafe}
                    onSelectProfile={handleSelectProfileSafe}
                  />
                </Suspense>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )
      : null

  return (
    <div ref={dockRef} className={cn('@container/dock relative', className)}>
      {panelPortal}

      <div className="flex flex-col gap-2.5 @[500px]/dock:flex-row @[500px]/dock:items-center @[500px]/dock:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            ref={triggerRef}
            type="button"
            disabled={disabled}
            aria-expanded={effectiveOpen}
            aria-haspopup="dialog"
            title={activeBrushName}
            onClick={() => {
              playBrassDialTick()
              setOpen((o) => !o)
            }}
            className={cn(
              'inline-flex h-10 min-w-[132px] flex-1 cursor-pointer items-center justify-between gap-2 rounded-full border px-3.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 @[500px]/dock:min-w-0 @[500px]/dock:flex-initial @[500px]/dock:justify-start',
              effectiveOpen
                ? 'border-[#E5A918]/75 bg-card text-foreground shadow-xs'
                : 'border-border/85 bg-secondary/55 text-foreground hover:border-foreground/30 hover:bg-card'
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: activeBrushColor }}
              />
              <span className="truncate @[500px]/dock:max-w-[180px]">{activeBrushName}</span>
            </span>
            <ChevronDownIcon
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                effectiveOpen && 'rotate-180'
              )}
            />
          </button>

          {showResolutionPicker && resolutionOptions && onSelectResolution && (
            <div
              role="group"
              aria-label="清晰度"
              className="inline-flex h-10 shrink-0 items-center gap-0.5 rounded-full border border-border/85 bg-secondary/55 p-1"
            >
              {resolutionOptions.map((opt) => {
                const isCurrent = activeResolution === opt.resolution
                return (
                  <button
                    key={opt.resolution}
                    type="button"
                    disabled={disabled}
                    aria-pressed={isCurrent}
                    onClick={() => {
                      playBrassDialTick()
                      onSelectResolution(opt.resolution)
                    }}
                    className={cn(
                      'inline-flex h-full cursor-pointer items-center rounded-full px-2.5 font-mono text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                      isCurrent
                        ? 'bg-foreground text-background shadow-2xs dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {opt.resolution}
                  </button>
                )
              })}
            </div>
          )}

          {extraControls}
        </div>

        <div
          onClick={() => {
            if (effectiveOpen) setOpen(false)
          }}
          className="flex w-full @[500px]/dock:w-auto @[500px]/dock:shrink-0"
        >
          {action}
        </div>
      </div>
    </div>
  )
}
