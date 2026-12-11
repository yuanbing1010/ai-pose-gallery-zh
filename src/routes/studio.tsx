import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import type { DragEndEvent } from '@dnd-kit/core'
import { LayersIcon } from 'lucide-react'
import {
  Suspense,
  lazy,
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { toast } from '@/lib/notifications'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import {
  type HomeworkThrowTask,
  type SpriteTravelTask,
  SpriteTravelPortal,
} from '@/components/studio/SpriteTravelPortal'
import { ClassicStudioLayout } from '@/components/studio/layouts/ClassicStudioLayout'

const ReferenceComparisonDialog = lazy(() =>
  import('@/components/common/ReferenceComparisonDialog').then((m) => ({
    default: m.ReferenceComparisonDialog,
  }))
)
const ImageViewer = lazy(() =>
  import('@/components/common/ImageViewer').then((m) => ({ default: m.ImageViewer }))
)
const CloudWorksDialog = lazy(() =>
  import('@/components/studio/CloudWorksDialog').then((m) => ({ default: m.CloudWorksDialog }))
)
const StyleBrowserPanel = lazy(() =>
  import('@/components/studio/StyleBrowserPanel').then((m) => ({ default: m.StyleBrowserPanel }))
)
const PublishToGalleryDialog = lazy(() =>
  import('@/components/gallery/PublishToGalleryDialog').then((m) => ({
    default: m.PublishToGalleryDialog,
  }))
)
const WorkDetailDialog = lazy(() =>
  import('@/components/studio/WorkDetailDialog').then((m) => ({ default: m.WorkDetailDialog }))
)
import type { StudioLayoutProps } from '@/components/studio/layouts/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useIsMobile } from '@/hooks/use-mobile'
import { fetchCharactersApi, uploadReferenceFileApi } from '@/lib/apiClient'
import {
  extractMentionedActors,
  recordRecentActorUse,
  removeActorMention,
  toCastReferenceInputs,
} from '@/lib/castMentions'
import {
  getEstimatedOutputDimensions,
  getProviderModelFamilyName,
  getStudioArtist,
  STUDIO_ASPECT_RATIOS,
  type StudioAspectRatio,
} from '@/lib/artists'
import { getBrushPalette } from '@/lib/brushPalettes'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import type { RandomScope, ReferenceSlot } from '@/lib/randomRecipe'
import { poseThumbPath, referenceImageUrl, uploadedReferences } from '@/lib/recipeImages'
import {
  getStudioMuted,
  playHomeworkThrow,
  playMonitorReveal,
  playSpriteSelect,
  playSpriteTravel,
  setStudioMuted,
  unlockStudioAudio,
} from '@/lib/studioAudio'
import { isWorkshopExclusiveJob, resolveEffectiveStudioMode } from '@/lib/studioPromptChips'
import { getStyleVisualMeta } from '@/lib/stylePresets'
import {
  compressReferenceBlob,
  dataUrlToBlob,
  fileToDataUrl,
} from '@/services/aiGenerator'
import {
  NONE_STYLE_PRESET,
  PUBLIC_CAMERA_PRESETS,
  getEffectiveProfileCreditCost,
  getEffectiveStyleCatalog,
  getProfileModeCompatibility,
  mergeGenerationQueueConfig,
  type GenerationLiveStage,
  type ImageProviderId,
} from '../../shared/studio'
import {
  resolveActiveProfileResolution,
  resolveActiveProviderProfile,
  useStudioActions,
  useStudioShallow,
  useStudioStore,
} from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'

export const Route = createFileRoute('/studio')({
  staticData: { title: '创作台' },
  validateSearch: (
    search: Record<string, unknown>
  ): {
    mode?: 'prompt' | 'recipe' | 'edit'
    source?: string
    label?: string
    works?: '1'
    cast?: string
    look?: string
    prompt?: string
  } => ({
    mode:
      search.mode === 'prompt' || search.mode === 'recipe' || search.mode === 'edit'
        ? search.mode
        : undefined,
    source:
      typeof search.source === 'string' && search.source.trim()
        ? search.source.trim()
        : undefined,
    label:
      typeof search.label === 'string' && search.label.trim()
        ? search.label.trim()
        : undefined,
    works: search.works === '1' || search.works === 1 || search.works === true ? '1' : undefined,
    cast:
      typeof search.cast === 'string' && search.cast.trim() ? search.cast.trim() : undefined,
    look:
      typeof search.look === 'string' && search.look.trim() ? search.look.trim() : undefined,
    prompt:
      typeof search.prompt === 'string' && search.prompt.trim()
        ? search.prompt.trim().slice(0, 240)
        : undefined,
  }),
  component: StudioPage,
})

function StudioPage() {
  const {
    user,
    bootstrapLoaded,
    providersLoaded,
    platform,
    providers,
    hydrated,
    recipe,
    selectedProvider,
    selectedProfileByProvider,
    selectedResolutionByProfile,
    stylePreset,
    promptStyleEnabled,
    allowFaceStyleShift,
    allowPoseStyleShift,
    aspectRatio,
    promptAspectRatioEnabled,
    promptResolutionEnabled,
    history,
    historyTotal,
    previewUrl,
    isSubmitting,
    submittingProvider,
    submittingProfileId,
    submittingProgress,
    foregroundJobId,
    cancellingJobIds,
    generationError,
    failedGenerationMeta,
    textToImageMode,
    userPrompt,
    remixGallerySource,
    poseFrontOnly,
    sceneNote,
  } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
    providersLoaded: s.providersLoaded,
    platform: s.platform,
    providers: s.providers,
    hydrated: s.idbHydrated,
    recipe: s.recipe,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
    selectedResolutionByProfile: s.selectedResolutionByProfile,
    stylePreset: s.stylePreset,
    promptStyleEnabled: s.promptStyleEnabled,
    allowFaceStyleShift: s.allowFaceStyleShift,
    allowPoseStyleShift: s.allowPoseStyleShift,
    aspectRatio: s.aspectRatio,
    promptAspectRatioEnabled: s.promptAspectRatioEnabled,
    promptResolutionEnabled: s.promptResolutionEnabled,
    history: s.history,
    historyTotal: s.historyTotal,
    previewUrl: s.previewUrl,
    isSubmitting: s.isSubmitting,
    submittingProvider: s.submittingProvider,
    submittingProfileId: s.submittingProfileId,
    submittingProgress: s.submittingProgress,
    foregroundJobId: s.foregroundJobId,
    cancellingJobIds: s.cancellingJobIds,
    generationError: s.generationError,
    failedGenerationMeta: s.failedGenerationMeta,
    textToImageMode: s.textToImageMode,
    userPrompt: s.userPrompt,
    remixGallerySource: s.remixGallerySource,
    poseFrontOnly: s.poseFrontOnly,
    sceneNote: s.sceneNote,
  }))
  const {
    setSelectedProvider,
    setSelectedProfileForProvider,
    setSelectedResolutionForProfile,
    setStylePreset,
    setActiveCustomStyleCard,
    setActiveCameraCard,
    setPromptStyleEnabled,
    setAllowFaceStyleShift,
    setAllowPoseStyleShift,
    setAspectRatio,
    setPromptAspectRatioEnabled,
    setPromptResolutionEnabled,
    loadMoreHistory,
    setPreviewUrl,
    dismissPreview: dismissStorePreview,
    sendForegroundToBackground,
    focusJobInMonitor,
    cancelQueuedJob,
    setGenerationError,
    setTextToImageMode,
    setStudioMode,
    setUserPrompt,
    setRemixGallerySource,
    refreshHistory,
    startGeneration,
    cancelGeneration,
    openAuthModal,
    openAccountModal,
    setPortrait,
    setCostume,
    setPose,
    applyRecipe,
    clearRecipe,
    setPoseFrontOnly,
    setSceneNote,
    toggleRecipePoseDepth,
    addExtraImage,
    removeExtraImage,
    updateExtraImageName,
    reorderExtraImages,
    randomizeRecipe,
    randomizeSlot,
    removeHistoryItem,
    removeHistoryItems,
  } = useStudioActions()

  const navigate = useNavigate()
  const {
    mode: routeMode,
    source: routeSource,
    label: routeLabel,
    works: routeWorks,
    cast: routeCastId,
    look: routeLookId,
    prompt: routePrompt,
  } = Route.useSearch()
  const appliedRouteSourceRef = useRef<string | null>(null)
  const appliedRouteCastRef = useRef<string | null>(null)
  const openedRouteWorksRef = useRef(false)
  const isMobile = useIsMobile()
  const [shutterTick, setShutterTick] = useState(0)
  const [transparentBackground, setTransparentBackground] = useState(false)
  const [batchCount, setBatchCount] = useState<1 | 2 | 4>(1)
  const [castLookOverrides, setCastLookOverrides] = useState<Record<string, string | null>>({})

  const charactersQuery = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    enabled: Boolean(user),
    staleTime: 30_000,
    queryFn: () => fetchCharactersApi(),
  })
  const userCharacters = useMemo(
    () => charactersQuery.data?.characters ?? [],
    [charactersQuery.data?.characters]
  )

  const [localInpaintOpen, setLocalInpaintOpen] = useState(false)
  const [lastFailedWasLocalEdit, setLastFailedWasLocalEdit] = useState(false)

  // 支持从演员卡页面直达 /studio?cast=<id>&look=<itemId>&prompt=<text>：切换到自由创作、自动写入 @演员名 并聚焦
  useEffect(() => {
    if (!hydrated || !routeCastId || !user) return
    if (!charactersQuery.isFetched) return
    const routeKey = `${routeCastId}::${routeLookId || ''}::${routePrompt || ''}`
    if (appliedRouteCastRef.current === routeKey) return
    const targetChar = userCharacters.find((c) => c.id === routeCastId)
    if (!targetChar) {
      appliedRouteCastRef.current = routeKey
      toast.info('未找到对应的演员卡，可能已被删除')
      void navigate({ to: '/studio', search: {}, replace: true })
      return
    }
    appliedRouteCastRef.current = routeKey
    // 清理残留三轨槽位避免劫持 @演员 自由创作，仅保留已有附图
    const curRecipe = useStudioStore.getState().recipe
    if (curRecipe.portrait || curRecipe.costume || curRecipe.pose) {
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: curRecipe.extraImages || [],
      })
    }
    setStudioMode('prompt')
    setLocalInpaintOpen(false)
    setLastFailedWasLocalEdit(false)
    dismissStorePreview()
    setUserPrompt((prev) => {
      const token = `@${targetChar.name}`
      if (routePrompt) {
        return `${token} ${routePrompt}`
      }
      if (extractMentionedActors(prev, [targetChar]).length > 0) return prev
      const trimmed = prev.trim()
      return trimmed ? `${token} ${trimmed}` : `${token} `
    })
    recordRecentActorUse(targetChar.id)
    setCastLookOverrides((prev) => ({
      ...prev,
      [targetChar.id]: routeLookId || null,
    }))
    void navigate({
      to: '/studio',
      search: {
        ...(routeSource ? { source: routeSource } : {}),
        ...(routeLabel ? { label: routeLabel } : {}),
        ...(routeWorks ? { works: routeWorks } : {}),
      },
      replace: true,
    })
    const timer = window.setTimeout(() => {
      const el = document.getElementById('studio-t2i-prompt') as HTMLTextAreaElement | null
      if (el) {
        el.focus()
        const len = el.value.length
        el.setSelectionRange(len, len)
      }
    }, 60)
    return () => window.clearTimeout(timer)
  }, [
    hydrated,
    user,
    charactersQuery.isFetched,
    routeCastId,
    routeLookId,
    routePrompt,
    routeSource,
    routeLabel,
    routeWorks,
    userCharacters,
    applyRecipe,
    setStudioMode,
    dismissStorePreview,
    setUserPrompt,
    navigate,
  ])

  useEffect(() => {
    if (!routeMode) return
    if (routeMode === 'prompt' || routeMode === 'recipe') {
      setLocalInpaintOpen(false)
      setLastFailedWasLocalEdit(false)
      dismissStorePreview()
      setStudioMode(routeMode)
    } else if (routeMode === 'edit') {
      setLocalInpaintOpen(false)
      setLastFailedWasLocalEdit(false)
      dismissStorePreview()
      setStudioMode('prompt')
    }
    if (!routeSource && !routeCastId && !routeWorks) {
      void navigate({ to: '/studio', search: {}, replace: true })
    }
  }, [routeMode, routeSource, routeCastId, routeWorks, setStudioMode, dismissStorePreview, navigate])

  // 未登录访问需要认证的 URL 接力（?cast= / ?source=/api/files/... / ?works=1）时先弹出登录
  const authPromptedForRouteRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user) return
    const needsAuthKey =
      routeCastId
        ? `cast:${routeCastId}`
        : routeSource && routeSource.startsWith('/api/files/')
          ? `source:${routeSource}`
          : routeWorks === '1'
            ? 'works:1'
            : null
    if (!needsAuthKey || authPromptedForRouteRef.current === needsAuthKey) return
    authPromptedForRouteRef.current = needsAuthKey
    toast.info('请先登录后继续加载带入内容')
    openAuthModal('login')
  }, [bootstrapLoaded, user, routeCastId, routeSource, routeWorks, openAuthModal])

  useEffect(() => {
    if (!hydrated || !routeSource) return
    if (routeSource.startsWith('/api/files/') && !user) return
    if (appliedRouteSourceRef.current === routeSource) return
    appliedRouteSourceRef.current = routeSource
    setLocalInpaintOpen(false)
    setLastFailedWasLocalEdit(false)
    dismissStorePreview()
    // 外部传图进入创作台时清空残留三轨槽位避免被旧槽位劫持
    const curRecipe = useStudioStore.getState().recipe
    if (curRecipe.portrait || curRecipe.costume || curRecipe.pose) {
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: curRecipe.extraImages || [],
      })
    }
    const alreadyExists = (curRecipe.extraImages || []).some((img) => img.url === routeSource)
    if (!alreadyExists) {
      const r2Key = routeSource.startsWith('/api/files/')
        ? routeSource.slice('/api/files/'.length)
        : undefined
      addExtraImage({
        name: routeLabel?.slice(0, 24) || '参考图',
        url: routeSource,
        ...(r2Key ? { r2Key } : {}),
      })
    }
    void navigate({
      to: '/studio',
      search: {
        ...(routeCastId ? { cast: routeCastId } : {}),
        ...(routeLookId ? { look: routeLookId } : {}),
        ...(routePrompt ? { prompt: routePrompt } : {}),
        ...(routeWorks ? { works: routeWorks } : {}),
      },
      replace: true,
    })
  }, [
    hydrated,
    routeSource,
    routeLabel,
    user,
    applyRecipe,
    addExtraImage,
    dismissStorePreview,
    navigate,
  ])
  const handleExtraDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      reorderExtraImages(String(active.id), String(over.id))
    }
  }

  const [comparisonResult, setComparisonResult] = useState<GenerationHistoryItem | null>(null)
  const [detailWorkItem, setDetailWorkItem] = useState<GenerationHistoryItem | null>(null)
  const [shareGalleryJob, setShareGalleryJob] = useState<GenerationHistoryItem | null>(null)
  const [pendingDeleteHistoryItem, setPendingDeleteHistoryItem] = useState<GenerationHistoryItem | null>(null)
  const [deletingHistoryId, setDeletingHistoryId] = useState<string | null>(null)
  const [promptChipsOpen, setPromptChipsOpen] = useState(false)
  const previewResult = useMemo(
    () => history.find((item) => item.imageUrl === previewUrl),
    [history, previewUrl]
  )
  const qc = useQueryClient()
  const { data: posesData } = useQuery({
    ...posesQuery,
    enabled: Boolean(recipe.pose && recipe.pose.source !== 'upload'),
  })
  const activePoseGroup = useMemo(
    () =>
      recipe.pose && recipe.pose.source !== 'upload' && posesData
        ? posesData.groups.find(
            (g) => g.key === `${recipe.pose?.体系}|${recipe.pose?.姿势编号 || recipe.pose?.id}`
          ) ??
          posesData.groups.find((g) => g.items.some((it) => it.id === recipe.pose?.id)) ??
          null
        : null,
    [recipe.pose, posesData]
  )
  const poseAngles = activePoseGroup?.order || []
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const slotInputRef = useRef<HTMLInputElement | null>(null)
  const uploadSlotRef = useRef<'portrait' | 'costume' | 'pose'>('portrait')
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null)
  const [randomizingAll, setRandomizingAll] = useState(false)
  const [randomizingAction, setRandomizingAction] = useState<{
    slot: ReferenceSlot
    scope: RandomScope
  } | null>(null)
  const costumeViews = recipe.costume?.views?.filter((view) => view.原图 && view.缩略图) || []

  const dragDepthRef = useRef(0)
  const noopSetHoveredRatio = useCallback((_r: StudioAspectRatio | null) => {}, [])
  const [styleModalOpen, setStyleModalOpen] = useState(false)
  const [styleModalInitialCat, setStyleModalInitialCat] = useState('all')
  const [styleModalSeed, setStyleModalSeed] = useState(0)
  const [galleryModalOpen, setGalleryModalOpen] = useState(false)
  useEffect(() => {
    if (routeWorks === '1' && user && !openedRouteWorksRef.current) {
      openedRouteWorksRef.current = true
      setGalleryModalOpen(true)
      void navigate({ to: '/studio', search: {}, replace: true })
    }
  }, [routeWorks, user, navigate])
  const [allDiceSpin, setAllDiceSpin] = useState(0)
  const [slotActionSpin, setSlotActionSpin] = useState<Record<string, number>>({})
  const [studioMuted, setStudioMutedState] = useState(() => getStudioMuted())
  const [artistReturnTick, setArtistReturnTick] = useState(0)
  const [stageResumeTick, setStageResumeTick] = useState(0)
  const [entranceDone, setEntranceDone] = useState(false)
  const [spriteTravelTasks, setSpriteTravelTasks] = useState<SpriteTravelTask[]>([])
  const [homeworkThrowTask, setHomeworkThrowTask] = useState<HomeworkThrowTask | null>(null)
  const [deliveryState, setDeliveryState] = useState<{
    phase: 'cheering' | 'throwing'
    imageUrl: string
    providerId: ImageProviderId
    brushHex: string
    brushGlow: string
  } | null>(null)
  const [resultImgLoadedUrl, setResultImgLoadedUrl] = useState<string | null>(null)
  const [skipResultIntro, setSkipResultIntro] = useState(false)
  const travelSeqRef = useRef(0)
  const entranceStartedRef = useRef(false)
  const pendingTakeoffRectRef = useRef<{
    providerId: ImageProviderId
    rect: { left: number; top: number; width: number; height: number }
  } | null>(null)
  const spriteTravelTasksRef = useRef<SpriteTravelTask[]>(spriteTravelTasks)
  useEffect(() => {
    spriteTravelTasksRef.current = spriteTravelTasks
  }, [spriteTravelTasks])
  const runningJobSnapshotRef = useRef<{
    providerId: ImageProviderId
    brushHex: string
    brushGlow: string
  } | null>(null)

  const toggleStudioMute = () => {
    const next = !studioMuted
    setStudioMuted(next)
    setStudioMutedState(next)
    if (!next) {
      unlockStudioAudio()
    }
  }

  const mentionedCast = useMemo(
    () => extractMentionedActors(userPrompt, userCharacters, castLookOverrides),
    [userPrompt, userCharacters, castLookOverrides]
  )
  const setCastLookOverride = useCallback((characterId: string, itemId: string | null) => {
    setCastLookOverrides((prev) => ({ ...prev, [characterId]: itemId }))
  }, [])
  const clearCastLookOverrides = useCallback(() => {
    setCastLookOverrides({})
  }, [])
  const removeCastMention = useCallback(
    (actorName: string, characterId: string) => {
      setUserPrompt((prev) => removeActorMention(prev, actorName))
      setCastLookOverrides((prev) => {
        if (!(characterId in prev)) return prev
        const next = { ...prev }
        delete next[characterId]
        return next
      })
    },
    [setUserPrompt]
  )

  const extraImages = recipe.extraImages || []
  const coreCount = [recipe.portrait, recipe.costume, recipe.pose].filter(Boolean).length
  const hasCoreSlots = coreCount > 0
  const hasExtraRefs = extraImages.length > 0
  const hasCastRefs = mentionedCast.length > 0
  const totalRefCount = coreCount + extraImages.length + mentionedCast.length
  const hasAnyRef = totalRefCount > 0
  const cleanPrompt = userPrompt.trim()
  // 统一工作台按内容自动推导底层生成协议（与 studioStore 提交口径一致）
  const effectiveStudioMode: 'prompt' | 'recipe' = resolveEffectiveStudioMode({
    hasCoreSlots,
    hasExtraRefs,
    hasCastRefs,
    cleanPrompt,
  })

  const activeProviderInfo =
    providers.find((p) => p.providerId === selectedProvider) ?? {
      providerId: selectedProvider,
      enabled: true,
      configured: false,
      creditCost: 0,
      sortOrder: 0,
      artist: getStudioArtist(selectedProvider),
      models: [],
    }
  const activeArtist = activeProviderInfo.artist
  const visibleModels = useMemo(
    () => activeProviderInfo.models.filter((m) => m.enabled),
    [activeProviderInfo.models]
  )
  const activeProfile = resolveActiveProviderProfile(
    activeProviderInfo,
    selectedProfileByProvider[selectedProvider]
  )
  const supportsTransparentBackground = Boolean(activeProfile?.supportsTransparentBackground)
  const activeProfileResolutions = (activeProfile?.resolutions || []).filter(
    (r) => r.resolution !== '8K'
  )
  const activeResolution = resolveActiveProfileResolution(
    activeProfile,
    activeProfile ? selectedResolutionByProfile[activeProfile.profileId] : undefined
  )
  const activeProviderReady =
    activeProviderInfo.enabled &&
    activeProviderInfo.configured &&
    (activeProviderInfo.models.length === 0 ||
      Boolean(activeProfile && activeProfile.enabled && activeProfile.configured))
  const activeCost = activeProfile
    ? getEffectiveProfileCreditCost(activeProfile, activeResolution)
    : activeProviderInfo.creditCost
  const activeBrushIndex = activeProfile
    ? Math.max(
        0,
        visibleModels.findIndex((m) => m.profileId === activeProfile.profileId)
      )
    : 0
  const activeBrushPalette = activeProfile ? getBrushPalette(activeBrushIndex) : null
  const textFallbackFeatureEnabled = platform.textFallbackEnabled !== false
  const activeProfileSupportsTextFallback =
    activeProviderInfo.models.length === 0
      ? activeProviderInfo.configured
      : Boolean(activeProfile?.supportsTextFallback)
  const isPromptWithRefs = effectiveStudioMode === 'prompt' && (hasExtraRefs || hasCastRefs)
  const inpaintActive = Boolean(localInpaintOpen && previewUrl)
  const effectiveCompatMode = inpaintActive || hasAnyRef ? 'recipe' : 'prompt'
  const effectiveCompatRefCount = inpaintActive ? 2 : totalRefCount
  const effectiveCompatTextFallback =
    inpaintActive || isPromptWithRefs ? false : textFallbackFeatureEnabled
  const activeProfileCompat = getProfileModeCompatibility(activeProfile, effectiveCompatMode, {
    textFallbackEnabled: effectiveCompatTextFallback,
    refCount: effectiveCompatRefCount,
  })
  const activeProfileModeCompatible = activeProfileCompat.compatible
  const activeProfileRequiresTextFallback =
    effectiveStudioMode === 'recipe' && !inpaintActive && activeProfileCompat.requiresTextFallback
  const effectiveTextToImageMode = Boolean(
    effectiveStudioMode === 'recipe' &&
      !inpaintActive &&
      textFallbackFeatureEnabled &&
      activeProfileSupportsTextFallback &&
      (textToImageMode || activeProfileRequiresTextFallback)
  )

  useEffect(() => {
    if (!hydrated || !providersLoaded || !activeProfile) return
    if (activeProfileCompat.compatible || visibleModels.length <= 1) return
    const firstCompatible = visibleModels.find(
      (m) =>
        m.configured &&
        getProfileModeCompatibility(m, effectiveCompatMode, {
          textFallbackEnabled: effectiveCompatTextFallback,
          refCount: effectiveCompatRefCount,
        }).compatible
    )
    if (firstCompatible && firstCompatible.profileId !== activeProfile.profileId) {
      const nextRes = resolveActiveProfileResolution(
        firstCompatible,
        selectedResolutionByProfile[firstCompatible.profileId]
      )
      const nextCost = getEffectiveProfileCreditCost(firstCompatible, nextRes)
      const costSuffix = nextCost !== activeCost ? `（${nextCost} 积分）` : ''
      setSelectedProfileForProvider(selectedProvider, firstCompatible.profileId)
      toast.info(
        `当前创作方式暂不适配「${activeProfile.displayName}」，已自动切换为「${firstCompatible.displayName}」${costSuffix}`
      )
    }
  }, [
    activeCost,
    activeProfile,
    activeProfileCompat.compatible,
    effectiveCompatMode,
    effectiveCompatRefCount,
    effectiveCompatTextFallback,
    hydrated,
    providersLoaded,
    selectedProvider,
    selectedResolutionByProfile,
    setSelectedProfileForProvider,
    visibleModels,
  ])
  const displayRatio =
    STUDIO_ASPECT_RATIOS.find((r) => r.id === aspectRatio) ??
    STUDIO_ASPECT_RATIOS[0]
  const displayRatioDims = getEstimatedOutputDimensions(
    selectedProvider,
    displayRatio.id,
    activeResolution
  )

  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null)
  // 懒加载弹窗首次打开后保持挂载并缓存上一帧载荷，确保 Radix 130ms 退场动效不被 0ms 卸载打断
  const [galleryModalMounted, setGalleryModalMounted] = useState(false)
  if (galleryModalOpen && !galleryModalMounted) setGalleryModalMounted(true)
  const [lastDetailWorkItem, setLastDetailWorkItem] = useState<GenerationHistoryItem | null>(null)
  if (detailWorkItem && detailWorkItem !== lastDetailWorkItem) setLastDetailWorkItem(detailWorkItem)
  const [lastShareGalleryJob, setLastShareGalleryJob] = useState<GenerationHistoryItem | null>(null)
  if (shareGalleryJob && shareGalleryJob !== lastShareGalleryJob) setLastShareGalleryJob(shareGalleryJob)
  const [lastComparisonResult, setLastComparisonResult] = useState<GenerationHistoryItem | null>(null)
  if (comparisonResult && comparisonResult !== lastComparisonResult) setLastComparisonResult(comparisonResult)
  const [lastZoomImageUrl, setLastZoomImageUrl] = useState<string | null>(null)
  if (zoomImageUrl && zoomImageUrl !== lastZoomImageUrl) setLastZoomImageUrl(zoomImageUrl)
  const [isDragging, setIsDragging] = useState(false)

  const queueCfg = useMemo(
    () => mergeGenerationQueueConfig(platform.queueConfig),
    [platform.queueConfig]
  )
  const { processingJobs, queuedJobs } = useMemo(() => {
    const processing: GenerationHistoryItem[] = []
    const queued: GenerationHistoryItem[] = []
    for (const item of history) {
      if (item.status === 'processing') processing.push(item)
      else if (item.status === 'queued') queued.push(item)
    }
    return { processingJobs: processing, queuedJobs: queued }
  }, [history])
  const activeJobsCount = processingJobs.length + queuedJobs.length
  const userQueueFull =
    processingJobs.length >= queueCfg.maxUserConcurrency &&
    queuedJobs.length >= queueCfg.maxUserQueuedJobs

  const foregroundJob = useMemo(
    () =>
      foregroundJobId
        ? history.find(
            (item) =>
              item.id === foregroundJobId &&
              (item.status === 'processing' || item.status === 'queued')
          ) ?? null
        : null,
    [foregroundJobId, history]
  )

  const showSubmittingState = isSubmitting && !foregroundJob
  const showForegroundQueued = foregroundJob?.status === 'queued'
  const showForegroundProcessing = foregroundJob?.status === 'processing'
  const showGeneratingState = showSubmittingState || showForegroundProcessing || showForegroundQueued
  const activeCloudJobId = foregroundJob?.id ?? null
  const isForegroundCancelling = Boolean(foregroundJob && cancellingJobIds[foregroundJob.id])
  const effectiveProgress = showSubmittingState
    ? submittingProgress
    : foregroundJob?.liveProgress ?? null
  const runningArtist = foregroundJob
    ? getStudioArtist(foregroundJob.provider)
    : submittingProvider
      ? getStudioArtist(submittingProvider)
      : activeArtist
  const runningProviderInfo = providers.find((p) => p.providerId === runningArtist.id)
  const runningEnabledModels = (runningProviderInfo?.models || []).filter((m) => m.enabled)
  const runningProfileId = foregroundJob?.profileId ?? submittingProfileId
  const runningProfile = runningProfileId
    ? (runningProviderInfo?.models || []).find((m) => m.profileId === runningProfileId) ?? null
    : !foregroundJob && runningArtist.id === selectedProvider
      ? activeProfile
      : null
  const runningBrushName =
    foregroundJob?.profileName?.trim() ||
    runningProfile?.displayName?.trim() ||
    getProviderModelFamilyName(runningArtist.id)
  const runningBrushIdx = runningProfileId
    ? Math.max(
        0,
        runningEnabledModels.findIndex((m) => m.profileId === runningProfileId)
      )
    : activeBrushIndex
  const runningBrushPalette = getBrushPalette(runningBrushIdx)
  const runningBrushColorHex = runningBrushPalette.hex
  const runningBrushGlowHex = runningBrushPalette.glowHex
  const effectiveStartedAt = showForegroundQueued
    ? foregroundJob?.createdAt ?? null
    : foregroundJob?.startedAt ??
      effectiveProgress?.startedAt ??
      foregroundJob?.createdAt ??
      null
  const liveStage: GenerationLiveStage = effectiveProgress?.stage ?? 'generating'
  const liveStageOrder =
    liveStage === 'uploading' ||
    liveStage === 'queued' ||
    liveStage === 'deducted' ||
    liveStage === 'resolving_refs' ||
    liveStage === 'transcribing_refs'
      ? 0
      : liveStage === 'generating' || liveStage === 'text_generating' || liveStage === 'retrying'
        ? 1
        : 2
  const isDrawingStage =
    liveStage === 'generating' || liveStage === 'text_generating' || liveStage === 'retrying'
  const effectiveProgressPercent = effectiveProgress?.percent ?? null
  const partialPreviewUrl = effectiveProgress?.partialImageUrl || null

  useEffect(() => {
    if (user && !isSubmitting) {
      void refreshHistory()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 1. 开始绘画时，小精灵以各自性格动效从左栏底座移动到画图舞台中心
  useEffect(() => {
    if (!showGeneratingState) {
      entranceStartedRef.current = false
      return
    }
    runningJobSnapshotRef.current = {
      providerId: runningArtist.id,
      brushHex: runningBrushColorHex,
      brushGlow: runningBrushGlowHex,
    }
    if (entranceDone || entranceStartedRef.current) return

    let dispatched = false
    const raf = requestAnimationFrame(() => {
      if (entranceStartedRef.current) return
      entranceStartedRef.current = true
      dispatched = true

      const reduceMotion = prefersReducedMotionNow()
      if (reduceMotion) {
        setEntranceDone(true)
        return
      }

      const savedTakeoff =
        pendingTakeoffRectRef.current &&
        pendingTakeoffRectRef.current.providerId === runningArtist.id
          ? pendingTakeoffRectRef.current.rect
          : null
      pendingTakeoffRectRef.current = null
      const fromEl = savedTakeoff
        ? null
        : document.querySelector<HTMLElement>(
            `[data-artist-sprite-target="${runningArtist.id}"]`
          )
      const toEl = document.querySelector<HTMLElement>('[data-monitor-sprite-slot]')
      const fromRect = savedTakeoff ?? fromEl?.getBoundingClientRect() ?? null
      if (fromRect && toEl) {
        const toRect = toEl.getBoundingClientRect()
        const inView =
          fromRect.width > 0 &&
          toRect.width > 0 &&
          fromRect.top + fromRect.height > 0 &&
          fromRect.top < window.innerHeight &&
          toRect.bottom > 0 &&
          toRect.top < window.innerHeight
        if (inView) {
          playSpriteTravel(runningArtist.id, 'to_canvas')
          travelSeqRef.current += 1
          const nextTask: SpriteTravelTask = {
            id: travelSeqRef.current,
            providerId: runningArtist.id,
            direction: 'to_canvas',
            brushColorHex: runningBrushColorHex,
            brushGlowHex: runningBrushGlowHex,
            fromRect: {
              left: fromRect.left,
              top: fromRect.top,
              width: fromRect.width,
              height: fromRect.height,
            },
            toRect: {
              left: toRect.left,
              top: toRect.top,
              width: toRect.width,
              height: toRect.height,
            },
          }
          setSpriteTravelTasks((prev) => [
            ...prev.filter((t) => t.providerId !== nextTask.providerId),
            nextTask,
          ])
          return
        }
      }
      setEntranceDone(true)
    })

    return () => {
      cancelAnimationFrame(raf)
      if (!dispatched) {
        entranceStartedRef.current = false
      }
    }
  }, [
    showGeneratingState,
    entranceDone,
    runningArtist.id,
    runningBrushColorHex,
    runningBrushGlowHex,
  ])

  const [prevGeneratingForDelivery, setPrevGeneratingForDelivery] = useState(showGeneratingState)
  const [prevPreviewForDelivery, setPrevPreviewForDelivery] = useState(previewUrl)
  const [pendingDeliveryUrl, setPendingDeliveryUrl] = useState<string | null>(null)
  if (prevGeneratingForDelivery !== showGeneratingState || prevPreviewForDelivery !== previewUrl) {
    if (
      prevGeneratingForDelivery &&
      !showGeneratingState &&
      !generationError &&
      previewUrl &&
      previewUrl !== prevPreviewForDelivery &&
      !prefersReducedMotionNow()
    ) {
      setPendingDeliveryUrl(previewUrl)
    } else if ((showGeneratingState || !previewUrl) && pendingDeliveryUrl !== null) {
      setPendingDeliveryUrl(null)
    }
    if (!previewUrl) {
      if (deliveryState !== null) setDeliveryState(null)
      if (homeworkThrowTask !== null) setHomeworkThrowTask(null)
    }
    setPrevGeneratingForDelivery(showGeneratingState)
    setPrevPreviewForDelivery(previewUrl)
  }

  const wasGeneratingRef = useRef(showGeneratingState)
  const lastRevealedUrlRef = useRef<string | null>(previewUrl)

  // 2. 绘画完成瞬间：若生成成功则进入「欢呼交作业」阶段；若失败则留在画布原地露出沮丧表情；否则回位
  useEffect(() => {
    const was = wasGeneratingRef.current
    wasGeneratingRef.current = showGeneratingState

    if (was && !showGeneratingState) {
      const snap = runningJobSnapshotRef.current
      const enteringFailedStage = Boolean(generationError)
      const shouldDeliver =
        !enteringFailedStage &&
        Boolean(previewUrl) &&
        previewUrl !== lastRevealedUrlRef.current &&
        Boolean(snap)

      if (previewUrl) {
        lastRevealedUrlRef.current = previewUrl
      }
      if (!enteringFailedStage) {
        setLastFailedWasLocalEdit(false)
      }

      const raf = requestAnimationFrame(() => {
        setSpriteTravelTasks((prev) => prev.filter((t) => t.direction !== 'to_canvas'))
        setStageResumeTick(0)

        if (enteringFailedStage) {
          setPendingDeliveryUrl(null)
          setEntranceDone(true)
          return
        }

        setEntranceDone(false)
        const reduceMotion = prefersReducedMotionNow()

        if (shouldDeliver && previewUrl && snap && !reduceMotion) {
          setSkipResultIntro(false)
          setDeliveryState({
            phase: 'cheering',
            imageUrl: previewUrl,
            providerId: snap.providerId,
            brushHex: snap.brushHex,
            brushGlow: snap.brushGlow,
          })
          setPendingDeliveryUrl(null)
        } else {
          setPendingDeliveryUrl(null)
          if (shouldDeliver) {
            playMonitorReveal()
          }
        }
      })
      return () => cancelAnimationFrame(raf)
    }

    if (!showGeneratingState && previewUrl) {
      lastRevealedUrlRef.current = previewUrl
    }
  }, [showGeneratingState, previewUrl, generationError])

  // 3. 欢呼雀跃后把画纸甩向屏幕（从桌面小纸丝滑变大为最终成图尺寸），同时画师回到左栏原位
  useEffect(() => {
    if (deliveryState?.phase !== 'cheering') return

    const launchThrow = () => {
      const paperEl = document.querySelector<HTMLElement>('[data-monitor-paper-slot]')
      const resultImgEl = document.querySelector<HTMLElement>('[data-monitor-result-img]')
      const spriteSlotEl = document.querySelector<HTMLElement>('[data-monitor-sprite-slot]')
      const homeEl = document.querySelector<HTMLElement>(
        `[data-artist-sprite-target="${deliveryState.providerId}"]`
      )

      if (paperEl && resultImgEl) {
        const paperRect = paperEl.getBoundingClientRect()
        const targetRect = resultImgEl.getBoundingClientRect()
        if (paperRect.width > 0 && targetRect.width > 20 && targetRect.height > 20) {
          playHomeworkThrow()
          setSkipResultIntro(true)
          setDeliveryState((prev) => (prev ? { ...prev, phase: 'throwing' } : null))
          travelSeqRef.current += 1
          setHomeworkThrowTask({
            id: travelSeqRef.current,
            imageUrl: deliveryState.imageUrl,
            fromRect: {
              left: paperRect.left,
              top: paperRect.top,
              width: paperRect.width,
              height: paperRect.height,
            },
            toRect: {
              left: targetRect.left,
              top: targetRect.top,
              width: targetRect.width,
              height: targetRect.height,
            },
          })

          if (spriteSlotEl && homeEl) {
            const sFrom = spriteSlotEl.getBoundingClientRect()
            const sTo = homeEl.getBoundingClientRect()
            if (sFrom.width > 0 && sTo.width > 0) {
              playSpriteTravel(deliveryState.providerId, 'to_home')
              travelSeqRef.current += 1
              const nextTask: SpriteTravelTask = {
                id: travelSeqRef.current,
                providerId: deliveryState.providerId,
                direction: 'to_home',
                brushColorHex: deliveryState.brushHex,
                brushGlowHex: deliveryState.brushGlow,
                fromRect: {
                  left: sFrom.left,
                  top: sFrom.top,
                  width: sFrom.width,
                  height: sFrom.height,
                },
                toRect: {
                  left: sTo.left,
                  top: sTo.top,
                  width: sTo.width,
                  height: sTo.height,
                },
              }
              setSpriteTravelTasks((prev) => [
                ...prev.filter((t) => t.providerId !== nextTask.providerId),
                nextTask,
              ])
            }
          }
          return
        }
      }

      setDeliveryState(null)
      playMonitorReveal()
    }

    const imgReady = resultImgLoadedUrl === deliveryState.imageUrl
    const timer = window.setTimeout(launchThrow, imgReady ? 780 : 1300)
    return () => window.clearTimeout(timer)
  }, [deliveryState, resultImgLoadedUrl])

  const isEnteringMonitor = showGeneratingState && !entranceDone
  const showDeliveryScene =
    Boolean(deliveryState) || (pendingDeliveryUrl !== null && pendingDeliveryUrl === previewUrl)
  const showFailedStage = !showGeneratingState && !showDeliveryScene && Boolean(generationError)

  const failedStageArtist = useMemo(() => {
    if (!showFailedStage) return null
    const providerId = failedGenerationMeta?.providerId ?? selectedProvider
    const pInfo = providers.find((p) => p.providerId === providerId)
    const enabledModels = (pInfo?.models || []).filter((m) => m.enabled)
    const targetProfileId =
      providerId === selectedProvider
        ? (activeProfile?.profileId ?? failedGenerationMeta?.profileId ?? null)
        : (failedGenerationMeta?.profileId ?? null)
    const idx = targetProfileId
      ? Math.max(0, enabledModels.findIndex((m) => m.profileId === targetProfileId))
      : 0
    const palette = getBrushPalette(idx)
    return {
      providerId,
      brushHex: palette.hex,
      brushGlow: palette.glowHex,
    }
  }, [
    showFailedStage,
    failedGenerationMeta,
    selectedProvider,
    providers,
    activeProfile?.profileId,
  ])

  const failedStageSnapRef = useRef<{
    providerId: ImageProviderId
    brushHex: string
    brushGlow: string
    slotRect: { left: number; top: number; width: number; height: number } | null
  } | null>(null)
  const wasFailedStageRef = useRef(showFailedStage)

  const launchArtistReturnHome = useCallback(
    (info: {
      providerId: ImageProviderId
      brushHex: string
      brushGlow: string
      frustrated?: boolean
      fromRect?: { left: number; top: number; width: number; height: number } | null
    }) => {
      const reduceMotion = prefersReducedMotionNow()
      if (reduceMotion) {
        setArtistReturnTick((n) => n + 1)
        return
      }
      const spriteSlotEl = document.querySelector<HTMLElement>('[data-monitor-sprite-slot]')
      const homeEl = document.querySelector<HTMLElement>(
        `[data-artist-sprite-target="${info.providerId}"]`
      )
      const measuredFrom = spriteSlotEl?.getBoundingClientRect()
      const sFrom =
        measuredFrom && measuredFrom.width > 0 ? measuredFrom : info.fromRect ?? null
      const sTo = homeEl?.getBoundingClientRect() ?? null
      if (
        sFrom &&
        sTo &&
        sFrom.width > 0 &&
        sTo.width > 0 &&
        sFrom.top + sFrom.height > 0 &&
        sFrom.top < window.innerHeight &&
        sTo.bottom > 0 &&
        sTo.top < window.innerHeight
      ) {
        playSpriteTravel(info.providerId, 'to_home')
        travelSeqRef.current += 1
        const nextTask: SpriteTravelTask = {
          id: travelSeqRef.current,
          providerId: info.providerId,
          direction: 'to_home',
          brushColorHex: info.brushHex,
          brushGlowHex: info.brushGlow,
          frustrated: info.frustrated,
          fromRect: {
            left: sFrom.left,
            top: sFrom.top,
            width: sFrom.width,
            height: sFrom.height,
          },
          toRect: {
            left: sTo.left,
            top: sTo.top,
            width: sTo.width,
            height: sTo.height,
          },
        }
        setSpriteTravelTasks((prev) => [
          ...prev.filter((t) => t.providerId !== nextTask.providerId),
          nextTask,
        ])
        return
      }
      setArtistReturnTick((n) => n + 1)
    },
    []
  )

  useEffect(() => {
    if (!showFailedStage || !failedStageArtist) return
    const capture = () => {
      const slotEl = document.querySelector<HTMLElement>('[data-monitor-sprite-slot]')
      const r = slotEl?.getBoundingClientRect()
      failedStageSnapRef.current = {
        ...failedStageArtist,
        slotRect:
          r && r.width > 0
            ? { left: r.left, top: r.top, width: r.width, height: r.height }
            : failedStageSnapRef.current?.slotRect ?? null,
      }
    }
    const raf = requestAnimationFrame(capture)
    window.addEventListener('resize', capture, { passive: true })
    window.addEventListener('scroll', capture, { capture: true, passive: true })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', capture)
      window.removeEventListener('scroll', capture, true)
    }
  }, [showFailedStage, failedStageArtist])

  // 当用户离开失败原地沮丧舞台（如返回预览或切换另一位画师重画）时，让旧画师带着沮丧表情飞回左栏底座
  useEffect(() => {
    const was = wasFailedStageRef.current
    wasFailedStageRef.current = showFailedStage
    if (was && !showFailedStage) {
      const snap = failedStageSnapRef.current
      failedStageSnapRef.current = null
      if (!snap) return
      if (showGeneratingState && runningArtist.id === snap.providerId) return
      const raf = requestAnimationFrame(() => {
        if (!showGeneratingState) {
          setEntranceDone(false)
        }
        launchArtistReturnHome({
          providerId: snap.providerId,
          brushHex: snap.brushHex,
          brushGlow: snap.brushGlow,
          frustrated: true,
          fromRect: snap.slotRect,
        })
      })
      return () => cancelAnimationFrame(raf)
    }
  }, [showFailedStage, showGeneratingState, runningArtist.id, launchArtistReturnHome])

  const frustratedAwayProviderId: ImageProviderId | null =
    showFailedStage && failedStageArtist ? failedStageArtist.providerId : null

  const awayProviderIds = useMemo<ImageProviderId[]>(() => {
    const ids = new Set<ImageProviderId>()
    if (
      showGeneratingState &&
      (entranceDone || spriteTravelTasks.some((t) => t.providerId === runningArtist.id))
    ) {
      ids.add(runningArtist.id)
    }
    if (deliveryState) ids.add(deliveryState.providerId)
    if (frustratedAwayProviderId) ids.add(frustratedAwayProviderId)
    for (const task of spriteTravelTasks) {
      if (task.direction === 'to_home') ids.add(task.providerId)
    }
    return Array.from(ids)
  }, [
    showGeneratingState,
    entranceDone,
    runningArtist.id,
    deliveryState,
    frustratedAwayProviderId,
    spriteTravelTasks,
  ])

  const applyDataUrlToSlot = async (
    slot: 'portrait' | 'costume' | 'pose' | 'extra',
    dataUrl: string,
    rawName: string,
    sourceBytes?: number
  ) => {
    const cleanName = rawName.replace(/\.[^.]+$/, '').slice(0, 24) || '参考图'
    if (slot === 'extra') {
      if (user) {
        setUploadingSlot('extra')
        try {
          const uploaded = await uploadReferenceFileApi({
            file: dataUrlToBlob(dataUrl),
            filename: `${cleanName}.png`,
            purpose: 'extra',
          })
          addExtraImage({ name: cleanName, url: uploaded.url, r2Key: uploaded.r2Key })
        } finally {
          setUploadingSlot(null)
        }
      } else {
        addExtraImage({ name: cleanName, url: dataUrl })
      }
      return
    }
    setUploadingSlot(slot)
    try {
      const image = new Image()
      image.src = dataUrl
      await image.decode()
      const blob = dataUrlToBlob(dataUrl)
      let finalUrl = dataUrl
      let r2Key: string | undefined
      let finalBytes = sourceBytes ?? blob.size
      if (user) {
        const uploaded = await uploadReferenceFileApi({
          file: blob,
          filename: `${cleanName}.png`,
          purpose: slot,
          width: image.width,
          height: image.height,
        })
        finalUrl = uploaded.url
        r2Key = uploaded.r2Key
        finalBytes = uploaded.bytes
      }
      const items = uploadedReferences(cleanName, finalUrl, image.width, image.height, finalBytes, r2Key)
      if (slot === 'portrait') setPortrait(items.portrait)
      if (slot === 'costume') setCostume(items.costume)
      if (slot === 'pose') setPose(items.pose)
      toast.success(user ? '参考图已上传至云端' : '已暂存参考图（登录后将自动同步云端）')
    } finally {
      setUploadingSlot(null)
    }
  }

  const handleSlotUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const slot = uploadSlotRef.current
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('请选择图片文件')
      return
    }
    try {
      if (user) {
        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || '参考图'
        setUploadingSlot(slot)
        try {
          const compressed = await compressReferenceBlob(file, file.name)
          const uploaded = await uploadReferenceFileApi({
            file: compressed.file,
            filename: compressed.filename,
            purpose: slot,
            width: compressed.width,
            height: compressed.height,
          })
          const items = uploadedReferences(
            cleanName,
            uploaded.url,
            compressed.width || 1024,
            compressed.height || 1024,
            uploaded.bytes,
            uploaded.r2Key
          )
          if (slot === 'portrait') setPortrait(items.portrait)
          if (slot === 'costume') setCostume(items.costume)
          if (slot === 'pose') setPose(items.pose)
          toast.success('参考图已上传至云端')
        } finally {
          setUploadingSlot(null)
        }
        return
      }
      const dataUrl = await fileToDataUrl(file)
      await applyDataUrlToSlot(slot, dataUrl, file.name, file.size)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '图片读取失败')
    }
  }

  const processFiles = async (files: File[]) => {
    const imgFiles = files.filter((f) => f.type.startsWith('image/'))
    if (!imgFiles.length) return
    setUploadingSlot('extra')
    let addedCount = 0
    try {
      const results = await Promise.allSettled(
        imgFiles.map(async (file) => {
          const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 16) || '附加图'
          if (user) {
            const compressed = await compressReferenceBlob(file, file.name)
            const uploaded = await uploadReferenceFileApi({
              file: compressed.file,
              filename: compressed.filename,
              purpose: 'extra',
              width: compressed.width,
              height: compressed.height,
            })
            return { name: baseName, url: uploaded.url, r2Key: uploaded.r2Key }
          }
          const dataUrl = await fileToDataUrl(file)
          return { name: baseName, url: dataUrl, r2Key: undefined }
        })
      )
      let firstError: unknown = null
      for (const r of results) {
        if (r.status === 'fulfilled') {
          addExtraImage({
            name: r.value.name,
            url: r.value.url,
            ...(r.value.r2Key ? { r2Key: r.value.r2Key } : {}),
            silent: true,
          })
          addedCount += 1
        } else if (!firstError) {
          firstError = r.reason
        }
      }
      if (firstError) throw firstError
      if (addedCount > 0) {
        toast.success(
          addedCount === 1
            ? user
              ? '参考图已上传并加入创作台'
              : '已添加 1 张参考图（登录后将自动同步云端）'
            : user
              ? `已上传并加入 ${addedCount} 张参考图`
              : `已添加 ${addedCount} 张参考图（登录后将自动同步云端）`
        )
      }
    } catch (err) {
      if (addedCount > 0) {
        toast.info(`已加入 ${addedCount} 张参考图，部分图片上传失败`)
      } else {
        toast.error(err instanceof Error ? err.message : '图片上传失败')
      }
    } finally {
      setUploadingSlot(null)
    }
  }

  const handleWindowPaste = useEffectEvent((e: ClipboardEvent) => {
    if (localInpaintOpen) return
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const items = Array.from(e.clipboardData?.items || [])
    let files = items
      .filter((it) => it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter(Boolean) as File[]
    if (files.length === 0) {
      files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'))
    }
    if (files.length > 0) {
      e.preventDefault()
      void processFiles(files)
    }
  })

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => handleWindowPaste(e)
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  const handleRandom = async () => {
    if (randomizingAll) return
    setRandomizingAll(true)
    setAllDiceSpin((s) => s + 1)
    try {
      const [posesRes, costumes, portraits] = await Promise.all([
        qc.ensureQueryData(posesQuery),
        qc.ensureQueryData(costumesQuery),
        qc.ensureQueryData(portraitsQuery),
      ])
      randomizeRecipe({
        poses: posesRes.items,
        costumes,
        portraits,
      })
    } catch {
      toast.error('素材库加载失败，请稍后重试')
    } finally {
      setRandomizingAll(false)
    }
  }

  const handleRandomSlot = async (slot: ReferenceSlot, scope: RandomScope) => {
    const expectedId = recipe[slot]?.id ?? null
    const key = `${slot}:${scope}`
    setSlotActionSpin((prev) => ({ ...prev, [key]: (prev[key] || 0) + 1 }))
    setRandomizingAction({ slot, scope })
    try {
      const pools =
        slot === 'portrait'
          ? { portraits: await qc.ensureQueryData(portraitsQuery) }
          : slot === 'costume'
            ? { costumes: await qc.ensureQueryData(costumesQuery) }
            : { poses: (await qc.ensureQueryData(posesQuery)).items }
      randomizeSlot(slot, scope, pools, expectedId)
    } catch {
      toast.error('素材库加载失败，请稍后重试')
    } finally {
      setRandomizingAction(null)
    }
  }

  const handleTogglePoseFrontOnly = async () => {
    const next = !poseFrontOnly
    setPoseFrontOnly(next)
    if (next && recipe.pose && recipe.pose.source !== 'upload' && recipe.pose.角度 !== '正面') {
      try {
        const data = posesData ?? (await qc.ensureQueryData(posesQuery))
        const group =
          data.groups.find(
            (g) => g.key === `${recipe.pose?.体系}|${recipe.pose?.姿势编号 || recipe.pose?.id}`
          ) ?? data.groups.find((g) => g.items.some((it) => it.id === recipe.pose?.id))
        const frontItem = group?.angles['正面']
        if (frontItem) {
          setPose({ ...frontItem, useDepth: Boolean(recipe.pose.useDepth) })
          toast.success('已锁定「正面」随机，并切换当前姿势为正面')
          return
        }
      } catch {
        // ignore if pose dataset failed to load
      }
    }
    toast.success(
      next
        ? '已锁定「正面」：换同类/换其他与全随机仅抽正面视角'
        : '已切为全视角：换同类/换其他与全随机可抽取任意视角'
    )
  }

  const handleUploadFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    await processFiles(files)
    e.target.value = ''
  }

  const handleDropFiles = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragDepthRef.current = 0
    setIsDragging(false)
    const files = Array.from(e.dataTransfer.files || [])
    await processFiles(files)
  }

  const resolveHistoryBrushInfo = useCallback(
    (item: GenerationHistoryItem) => {
      const snap = item.snapshot
      const snapMode: 'prompt' | 'recipe' =
        snap?.generationMode === 'prompt' ? 'prompt' : 'recipe'
      const snapRefCount =
        [snap?.recipe?.portrait, snap?.recipe?.costume, snap?.recipe?.pose].filter(Boolean).length +
        (snap?.recipe?.extraImages?.length ?? 0) +
        (snap?.castRefs?.length ?? 0)
      const snapHasAnyRef = snapRefCount > 0
      const snapCompatMode = snapHasAnyRef ? 'recipe' : snapMode
      const allowFallbackForCompat = snapMode === 'recipe' ? textFallbackFeatureEnabled : false

      const fallbackName =
        activeProfile?.displayName || getProviderModelFamilyName(selectedProvider)

      if (snap?.provider) {
        const targetProv = providers.find((p) => p.providerId === snap.provider)
        const provReady = Boolean(targetProv && targetProv.enabled && targetProv.configured)
        if (targetProv && provReady) {
          if (snap.profileId) {
            const targetProf = targetProv.models.find(
              (m) =>
                m.profileId === snap.profileId &&
                m.enabled &&
                m.configured &&
                getProfileModeCompatibility(m, snapCompatMode, {
                  textFallbackEnabled: allowFallbackForCompat,
                  refCount: snapRefCount,
                }).compatible
            )
            if (targetProf) {
              const targetRes =
                snap.resolution && targetProf.resolutions.some((r) => r.resolution === snap.resolution)
                  ? snap.resolution
                  : resolveActiveProfileResolution(
                      targetProf,
                      selectedResolutionByProfile[targetProf.profileId]
                    )
              return {
                originalMatched: true,
                unavailableReason: null,
                providerId: targetProv.providerId,
                profile: targetProf,
                resolution: targetRes,
                creditCost: getEffectiveProfileCreditCost(targetProf, targetRes),
                brushDisplayName:
                  targetProf.displayName || getProviderModelFamilyName(targetProv.providerId),
              }
            }
          } else if (targetProv.models.length === 0) {
            return {
              originalMatched: true,
              unavailableReason: null,
              providerId: targetProv.providerId,
              profile: null,
              resolution: null,
              creditCost: targetProv.creditCost,
              brushDisplayName: getProviderModelFamilyName(targetProv.providerId),
            }
          } else {
            const resolvedProf = resolveActiveProviderProfile(
              targetProv,
              selectedProfileByProvider[snap.provider]
            )
            if (
              resolvedProf &&
              resolvedProf.enabled &&
              resolvedProf.configured &&
              getProfileModeCompatibility(resolvedProf, snapCompatMode, {
                textFallbackEnabled: allowFallbackForCompat,
                refCount: snapRefCount,
              }).compatible
            ) {
              const targetRes = resolveActiveProfileResolution(
                resolvedProf,
                selectedResolutionByProfile[resolvedProf.profileId]
              )
              return {
                originalMatched: true,
                unavailableReason: null,
                providerId: targetProv.providerId,
                profile: resolvedProf,
                resolution: targetRes,
                creditCost: getEffectiveProfileCreditCost(resolvedProf, targetRes),
                brushDisplayName: resolvedProf.displayName,
              }
            }
          }
        }

        const origName = item.profileName || getProviderModelFamilyName(snap.provider)
        return {
          originalMatched: false,
          unavailableReason: `原画笔「${origName}」已停用或未配置`,
          providerId: selectedProvider,
          profile: activeProfile,
          resolution: activeResolution,
          creditCost: activeCost,
          brushDisplayName: fallbackName,
        }
      }

      return {
        originalMatched: true,
        unavailableReason: null,
        providerId: selectedProvider,
        profile: activeProfile,
        resolution: activeResolution,
        creditCost: activeCost,
        brushDisplayName: fallbackName,
      }
    },
    [
      activeCost,
      activeProfile,
      activeResolution,
      providers,
      selectedProfileByProvider,
      selectedProvider,
      selectedResolutionByProfile,
      textFallbackFeatureEnabled,
    ]
  )

  const handleApplyHistoryRecipe = (item: GenerationHistoryItem, opts?: { silent?: boolean }) => {
    if (isWorkshopExclusiveJob(item)) {
      toast.info('该工坊专属作品暂不支持在创作台整图套用或重绘，可设为参考图继续创作')
      return false
    }
    if (item.snapshot?.localEdit) {
      toast.info('局部重绘作品未保存涂抹蒙版与图钉坐标，可点「局部重绘」或「设为参考」继续编辑')
      return false
    }
    if (!item.snapshot?.recipe) {
      toast.info('该作品未保存创作参数')
      return false
    }
    const snap = item.snapshot
    const validStyleIds = new Set(getEffectiveStyleCatalog(platform).map((s) => s.id))
    const validRatioIds = new Set<StudioAspectRatio>(['3:4', '1:1', '4:3', '9:16', '16:9'])
    setRemixGallerySource(null)
    if (snap.generationMode === 'prompt') {
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: snap.recipe.extraImages || [],
      })
      setUserPrompt(snap.userPrompt ?? '')
      setSceneNote('')
    } else {
      applyRecipe(snap.recipe)
      const restoredNote = snap.sceneNote ?? ''
      setSceneNote(restoredNote)
      setUserPrompt(restoredNote)
      setAllowFaceStyleShift(Boolean(snap.allowFaceStyleShift))
      setAllowPoseStyleShift(Boolean(snap.allowPoseStyleShift))
    }
    if (snap.aspectRatio && snap.aspectRatio !== 'auto' && validRatioIds.has(snap.aspectRatio)) {
      setAspectRatio(snap.aspectRatio)
    }
    const nextStyle =
      snap.stylePreset && (snap.stylePreset === 'none' || validStyleIds.has(snap.stylePreset))
        ? snap.stylePreset
        : 'none'
    setStylePreset(nextStyle)
    setActiveCustomStyleCard(
      snap.customStyleDirective
        ? {
            id: 'restored-custom-style',
            title: '作品自定义画风',
            tags: [],
            palette: [],
            previewUrl: null,
            promptPayload: snap.customStyleDirective,
          }
        : null
    )
    if (snap.cameraDirective) {
      const matchedCam = PUBLIC_CAMERA_PRESETS.find((c) => c.promptPayload === snap.cameraDirective)
      setActiveCameraCard(
        matchedCam
          ? {
              id: matchedCam.id,
              title: matchedCam.title,
              tags: [matchedCam.shotLabel, matchedCam.angleLabel, matchedCam.lensLabel],
              focalBadge: matchedCam.focalBadge,
              promptPayload: matchedCam.promptPayload,
              source: 'public',
            }
          : {
              id: 'restored-camera',
              title: '作品原镜头',
              tags: [],
              promptPayload: snap.cameraDirective,
              source: 'public',
            }
      )
    } else {
      setActiveCameraCard(null)
    }
    const restoredLookOverrides: Record<string, string | null> = {}
    if (Array.isArray(snap.castRefs)) {
      for (const ref of snap.castRefs) {
        if (ref.characterId && ref.itemId) {
          restoredLookOverrides[ref.characterId] = ref.itemId
        }
      }
    }
    setCastLookOverrides(restoredLookOverrides)
    setTextToImageMode(Boolean(snap.textFallbackOnly))
    const brushInfo = resolveHistoryBrushInfo(item)
    if (brushInfo.originalMatched && snap.provider) {
      setSelectedProvider(brushInfo.providerId)
      if (brushInfo.profile) {
        setSelectedProfileForProvider(brushInfo.providerId, brushInfo.profile.profileId)
        if (brushInfo.resolution) {
          setSelectedResolutionForProfile(brushInfo.profile.profileId, brushInfo.resolution)
        }
      }
    }
    setLocalInpaintOpen(false)
    setLastFailedWasLocalEdit(false)
    setGalleryModalOpen(false)
    if (!opts?.silent) {
      if (!brushInfo.originalMatched && brushInfo.unavailableReason) {
        toast.warning(
          `${brushInfo.unavailableReason}，已沿用当前画笔「${brushInfo.brushDisplayName}」`
        )
      } else {
        toast.success(
          snap.generationMode === 'prompt' ? '已套用该作品的创作参数' : '已套用该作品的参考组合'
        )
      }
    }
    return true
  }

  const handleUseImageAsExtraRef = (item: GenerationHistoryItem) => {
    if (!item.imageUrl) return
    const r2Key = item.imageUrl.startsWith('/api/files/')
      ? item.imageUrl.slice('/api/files/'.length)
      : undefined
    addExtraImage({
      name: '我的作品',
      url: item.imageUrl,
      r2Key,
    })
  }

  const estimateRegenerateCost = useCallback(
    (item: GenerationHistoryItem): number => resolveHistoryBrushInfo(item).creditCost,
    [resolveHistoryBrushInfo]
  )

  const getRegenerateWarning = useCallback(
    (item: GenerationHistoryItem): string | null => {
      const info = resolveHistoryBrushInfo(item)
      if (info.originalMatched || !info.unavailableReason) return null
      return `${info.unavailableReason}，将改用「${info.brushDisplayName}」（消耗 ${info.creditCost} 积分）`
    },
    [resolveHistoryBrushInfo]
  )

  const handleRegenerateFromHistory = (item: GenerationHistoryItem) => {
    if (isWorkshopExclusiveJob(item)) {
      toast.info('该工坊专属作品暂不支持在创作台整图套用或重绘，可设为参考图继续创作')
      return
    }
    if (item.snapshot?.localEdit) {
      toast.info('局部重绘作品不支持整图重新生成，请点「局部重绘」继续微调')
      return
    }
    if (!user) {
      openAuthModal('login')
      return
    }
    if (userQueueFull) {
      handleGenerate()
      return
    }
    const info = resolveHistoryBrushInfo(item)
    const snap = item.snapshot
    const snapRefCount =
      [snap?.recipe?.portrait, snap?.recipe?.costume, snap?.recipe?.pose].filter(Boolean).length +
      (snap?.recipe?.extraImages?.length ?? 0) +
      (snap?.castRefs?.length ?? 0)
    const snapCompatMode: 'prompt' | 'recipe' =
      snapRefCount > 0 ? 'recipe' : snap?.generationMode === 'prompt' ? 'prompt' : 'recipe'
    const targetProv = providers.find((p) => p.providerId === info.providerId)
    const targetCompat = getProfileModeCompatibility(info.profile, snapCompatMode, {
      textFallbackEnabled: snap?.generationMode === 'recipe' ? textFallbackFeatureEnabled : false,
      refCount: snapRefCount,
    })
    const targetReady = Boolean(
      targetProv?.enabled &&
        targetProv.configured &&
        (targetProv.models.length === 0 || (info.profile && info.profile.enabled && info.profile.configured)) &&
        targetCompat.compatible
    )
    if (!targetReady) {
      toast.error(targetCompat.incompatibleReason || '当前没有适配的生图画笔，请先切换可用画笔')
      return
    }
    if (user.creditBalance < info.creditCost) {
      toast.error(`积分不足（需要 ${info.creditCost} 积分，当前 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }
    const applied = handleApplyHistoryRecipe(item, { silent: true })
    if (!applied) return
    if (!info.originalMatched && info.unavailableReason) {
      toast.info(
        `${info.unavailableReason}，已改用「${info.brushDisplayName}」重新生成（${info.creditCost} 积分）`
      )
    }
    setLocalInpaintOpen(false)
    setLastFailedWasLocalEdit(false)
    setDeliveryState(null)
    setHomeworkThrowTask(null)
    if (showFailedStage) {
      setEntranceDone(false)
      entranceStartedRef.current = false
    }
    setShutterTick((n) => n + 1)
    const promptText =
      item.snapshot?.generationMode === 'prompt'
        ? item.snapshot?.userPrompt ?? ''
        : item.snapshot?.sceneNote ?? ''
    const restoredCastRefs =
      item.snapshot?.castRefs && item.snapshot.castRefs.length > 0
        ? item.snapshot.castRefs.map((ref) => ({
            characterId: ref.characterId,
            ...(ref.itemId ? { itemId: ref.itemId } : {}),
          }))
        : undefined
    void startGeneration(promptText, {
      textToImage: Boolean(item.snapshot?.textFallbackOnly),
      ...(restoredCastRefs ? { castRefs: restoredCastRefs } : {}),
    })
  }

  const handleGenerate = (opts?: { textToImage?: boolean; promptOverride?: string }) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (userQueueFull) {
      toast.error(
        `并发队列已满（${processingJobs.length} 个生成中 · ${queuedJobs.length} 个排队中），请等待或取消部分排队任务`,
        {
          duration: 5000,
          action: {
            label: '我的作品',
            onClick: () => setGalleryModalOpen(true),
          },
        }
      )
      setGalleryModalOpen(true)
      return
    }
    const effectiveBatch: 1 | 2 | 4 = inpaintActive ? 1 : batchCount
    const effectiveBatchCost = activeCost * effectiveBatch
    const remainingQueueSlots = Math.max(
      0,
      queueCfg.maxUserConcurrency + queueCfg.maxUserQueuedJobs - activeJobsCount
    )
    if (effectiveBatch > 1 && remainingQueueSlots < effectiveBatch) {
      toast.error(
        `当前个人剩余并发与排队槽位仅 ${remainingQueueSlots} 个，不足以一次发起 ${effectiveBatch} 张，请稍候或改选 1 张`
      )
      return
    }
    if (user.creditBalance < effectiveBatchCost) {
      toast.error(`积分不足（需要 ${effectiveBatchCost} 积分，当前 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }
    if (!activeProfileModeCompatible) {
      toast.error(
        activeProfileCompat.incompatibleReason || '当前画笔暂不支持该创作方式，请换支画笔试试'
      )
      return
    }
    // 优先读取实时 promptOverride（避免 Ctrl/Cmd+Enter 在 160ms 防抖同步前读到旧闭包）
    const liveRawPrompt = opts?.promptOverride ?? useStudioStore.getState().userPrompt ?? userPrompt
    const liveCleanPrompt = liveRawPrompt.trim()
    const liveMentionedCast =
      opts?.promptOverride !== undefined
        ? extractMentionedActors(liveRawPrompt, userCharacters, castLookOverrides)
        : mentionedCast
    const liveHasAnyRef = coreCount + extraImages.length + liveMentionedCast.length > 0
    if (!liveHasAnyRef && liveCleanPrompt.length < 2) {
      toast.error('请输入画面描述，或在下方选择 / 上传至少 1 张参考图')
      return
    }
    const castRefsPayload = toCastReferenceInputs(liveMentionedCast)
    for (const m of liveMentionedCast) {
      recordRecentActorUse(m.character.id)
    }
    const genOpts = {
      ...(opts?.textToImage !== undefined ? { textToImage: opts.textToImage } : {}),
      ...(effectiveBatch > 1 ? { batchCount: effectiveBatch } : {}),
      ...(supportsTransparentBackground && transparentBackground
        ? { transparentBackground: true }
        : {}),
      ...(castRefsPayload.length > 0 ? { castRefs: castRefsPayload } : {}),
    }
    setLocalInpaintOpen(false)
    setLastFailedWasLocalEdit(false)
    setDeliveryState(null)
    setHomeworkThrowTask(null)
    if (showFailedStage && failedStageArtist?.providerId === selectedProvider) {
      unlockStudioAudio()
      setShutterTick((n) => n + 1)
      setEntranceDone(true)
      entranceStartedRef.current = true
      setStageResumeTick((n) => n + 1)
      playSpriteSelect(selectedProvider)
      void startGeneration(liveCleanPrompt, genOpts)
      return
    }
    if (showFailedStage) {
      setEntranceDone(false)
      entranceStartedRef.current = false
    }
    // 在生图触发抽屉关闭前同步锁定精灵当前起飞坐标（若画笔抽屉正开着，直接从所选精灵卡片原地起飞）
    const takeoffEl = document.querySelector<HTMLElement>(
      `[data-artist-sprite-target="${selectedProvider}"]`
    )
    const takeoffRect = takeoffEl?.getBoundingClientRect()
    pendingTakeoffRectRef.current =
      takeoffRect && takeoffRect.width > 0 && takeoffRect.height > 0
        ? {
            providerId: selectedProvider,
            rect: {
              left: takeoffRect.left,
              top: takeoffRect.top,
              width: takeoffRect.width,
              height: takeoffRect.height,
            },
          }
        : null
    unlockStudioAudio()
    setShutterTick((n) => n + 1)
    void startGeneration(liveCleanPrompt, genOpts)
  }

  const styleCatalog = useMemo(() => getEffectiveStyleCatalog(platform), [platform])
  const isKnownStyle = (key: string | null | undefined) =>
    key === 'none' || Boolean(key && styleCatalog.some((s) => s.id === key))
  const activeStyleKey = isKnownStyle(stylePreset) ? stylePreset : 'none'
  const activeStyleItem = styleCatalog.find((s) => s.id === activeStyleKey) ?? null
  const styleVisual = getStyleVisualMeta(activeStyleKey, activeStyleItem)
  const viewfinderStyleLabel = activeStyleItem?.label || NONE_STYLE_PRESET.label
  const recentHistory = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && h.imageUrl).slice(0, 10),
    [history]
  )

  const openStylePicker = useCallback((categoryId = 'all') => {
    setStyleModalInitialCat(categoryId)
    setStyleModalSeed((n) => n + 1)
    setStyleModalOpen(true)
  }, [])

  const effectiveBatchForCost: 1 | 2 | 4 = inpaintActive ? 1 : batchCount
  const insufficientCredits = Boolean(
    user && activeProviderReady && user.creditBalance < activeCost * effectiveBatchForCost
  )

  const handleMoveToBackground = () => {
    setLastFailedWasLocalEdit(false)
    launchArtistReturnHome({
      providerId: runningArtist.id,
      brushHex: runningBrushColorHex,
      brushGlow: runningBrushGlowHex,
    })
    setEntranceDone(false)
    entranceStartedRef.current = false
    sendForegroundToBackground()
    toast.info(
      showForegroundQueued
        ? '已转入后台排队，可继续发起新创作，轮到后自动生成并在完成后通知'
        : '已转入后台生成，可继续发起新创作，完成后自动通知保存'
    )
  }

  const handleCancelForegroundQueued = async () => {
    if (!foregroundJob || foregroundJob.status !== 'queued') return
    const targetId = foregroundJob.id
    const slotRectRaw = document
      .querySelector<HTMLElement>('[data-monitor-sprite-slot]')
      ?.getBoundingClientRect()
    const fromRect =
      slotRectRaw && slotRectRaw.width > 0
        ? {
            left: slotRectRaw.left,
            top: slotRectRaw.top,
            width: slotRectRaw.width,
            height: slotRectRaw.height,
          }
        : null
    const info = {
      providerId: runningArtist.id,
      brushHex: runningBrushColorHex,
      brushGlow: runningBrushGlowHex,
      fromRect,
    }
    const cancelled = await cancelQueuedJob(targetId)
    if (cancelled) {
      setLastFailedWasLocalEdit(false)
      launchArtistReturnHome(info)
      setEntranceDone(false)
      entranceStartedRef.current = false
    }
  }

  const handleCancelBeforeJob = () => {
    if (entranceDone) {
      launchArtistReturnHome({
        providerId: runningArtist.id,
        brushHex: runningBrushColorHex,
        brushGlow: runningBrushGlowHex,
      })
    }
    setLastFailedWasLocalEdit(false)
    setEntranceDone(false)
    entranceStartedRef.current = false
    cancelGeneration()
  }

  const activeBadgeLabel =
    processingJobs.length > 0 && queuedJobs.length > 0
      ? `生成 ${processingJobs.length} · 排队 ${queuedJobs.length}`
      : processingJobs.length > 0
        ? `生成中 ${processingJobs.length}`
        : queuedJobs.length > 0
          ? `排队中 ${queuedJobs.length}`
          : ''

  const recipeFanCards = useMemo<StudioLayoutProps['recipeFanCards']>(
    () => [
      {
        key: 'pose',
        label: '姿势',
        subtitle: recipe.pose?.姿势名称,
        imageUrl: recipe.pose ? referenceImageUrl(poseThumbPath(recipe.pose)) : undefined,
        isContain: true,
        isDepth: Boolean(recipe.pose?.useDepth),
      },
      {
        key: 'costume',
        label: '服装',
        subtitle: recipe.costume?.服装名称,
        imageUrl: recipe.costume ? referenceImageUrl(recipe.costume.缩略图) : undefined,
        isContain: recipe.costume ? isContainCostumeSource(recipe.costume.source) : false,
      },
      {
        key: 'portrait',
        label: '人像',
        subtitle: recipe.portrait?.发型名称,
        imageUrl: recipe.portrait ? referenceImageUrl(recipe.portrait.缩略图) : undefined,
      },
    ],
    [recipe.pose, recipe.costume, recipe.portrait]
  )

  const handleSpriteArrive = useCallback((taskId: number) => {
    const arrived = spriteTravelTasksRef.current.find((t) => t.id === taskId)
    if (!arrived) return
    if (arrived.direction === 'to_canvas') {
      setEntranceDone(true)
    } else {
      setArtistReturnTick((n) => n + 1)
    }
    setSpriteTravelTasks((prev) => prev.filter((t) => t.id !== taskId))
  }, [])

  const handleHomeworkLand = useCallback((taskId: number) => {
    setHomeworkThrowTask((prev) => (prev && prev.id === taskId ? null : prev))
    setDeliveryState(null)
    playMonitorReveal()
  }, [])

  const layoutProps: StudioLayoutProps = {
    user,
    bootstrapLoaded,
    providersLoaded,
    platform,
    providers,
    hydrated,
    isMobile,
    studioMode: effectiveStudioMode,
    setStudioMode,
    userPrompt,
    setUserPrompt,
    remixGallerySource,
    setRemixGallerySource,
    sceneNote,
    setSceneNote,
    promptChipsOpen,
    setPromptChipsOpen,
    recipe,
    recipeFanCards,
    coreCount,
    hasAnyRef,
    extraImages,
    userCharacters,
    mentionedCast,
    setCastLookOverride,
    clearCastLookOverrides,
    removeCastMention,
    poseAngles,
    poseFrontOnly,
    costumeViews,
    isDragging,
    uploadingSlot,
    randomizingAll,
    randomizingAction,
    allDiceSpin,
    slotActionSpin,
    setPose,
    setCostume,
    setPortrait,
    toggleRecipePoseDepth,
    clearRecipe,
    handleTogglePoseFrontOnly,
    handleRandom,
    handleRandomSlot,
    triggerSlotUpload: (slot) => {
      uploadSlotRef.current = slot
      slotInputRef.current?.click()
    },
    triggerExtraFileUpload: () => fileInputRef.current?.click(),
    uploadExtraFiles: processFiles,
    updateExtraImageName,
    removeExtraImage,
    handleExtraDragEnd,
    fileInputRef,
    slotInputRef,
    selectedProvider,
    setSelectedProvider,
    selectedProfileByProvider,
    setSelectedProfileForProvider,
    activeProfile,
    activeProfileResolutions,
    activeResolution,
    setSelectedResolutionForProfile,
    activeProviderReady,
    activeCost,
    insufficientCredits,
    activeBrushPalette,
    artistReturnTick,
    awayProviderIds,
    frustratedAwayProviderId,
    stylePreset,
    setStylePreset,
    promptStyleEnabled,
    setPromptStyleEnabled,
    allowFaceStyleShift,
    setAllowFaceStyleShift,
    allowPoseStyleShift,
    setAllowPoseStyleShift,
    styleVisual,
    viewfinderStyleLabel,
    openStylePicker,
    aspectRatio,
    setAspectRatio,
    batchCount,
    setBatchCount,
    transparentBackground: supportsTransparentBackground && transparentBackground,
    setTransparentBackground,
    supportsTransparentBackground,
    partialPreviewUrl,
    promptAspectRatioEnabled,
    setPromptAspectRatioEnabled,
    promptResolutionEnabled,
    setPromptResolutionEnabled,
    hoveredRatio: null,
    setHoveredRatio: noopSetHoveredRatio,
    displayRatio,
    displayRatioDims,
    textFallbackFeatureEnabled,
    totalRefCount,
    activeProfileSupportsTextFallback,
    activeProfileRequiresTextFallback,
    activeProfileModeCompatible,
    activeProfileModeTag: activeProfileCompat.modeTag,
    activeProfileIncompatibleReason: activeProfileCompat.incompatibleReason,
    effectiveTextToImageMode,
    setTextToImageMode,
    history,
    historyTotal,
    recentHistory,
    previewUrl,
    previewResult,
    activeJobsCount,
    activeBadgeLabel: activeBadgeLabel || null,
    processingJobsCount: processingJobs.length,
    queuedJobsCount: queuedJobs.length,
    userQueueFull,
    foregroundJob,
    activeCloudJobId,
    showGeneratingState,
    showForegroundQueued,
    showDeliveryScene,
    showFailedStage,
    isEnteringMonitor,
    isForegroundCancelling,
    isDrawingStage,
    liveStage,
    liveStageOrder,
    effectiveStartedAt,
    effectiveProgressPercent,
    generationError,
    deliveryState,
    failedStageArtist,
    runningArtistId: runningArtist.id,
    runningBrushName,
    runningBrushColorHex,
    runningBrushGlowHex,
    stageResumeTick,
    shutterTick,
    skipResultIntro,
    handleGenerate,
    handleMoveToBackground,
    handleCancelBeforeJob,
    handleCancelForegroundQueued,
    clearFailedAndPreview: () => {
      setGenerationError('')
      setLastFailedWasLocalEdit(false)
    },
    dismissPreview: () => {
      setLocalInpaintOpen(false)
      setLastFailedWasLocalEdit(false)
      setDeliveryState(null)
      setHomeworkThrowTask(null)
      setPendingDeliveryUrl(null)
      setGenerationError('')
      dismissStorePreview()
    },
    setPreviewUrl,
    selectHistoryPreview: (h) => {
      setLocalInpaintOpen(false)
      setLastFailedWasLocalEdit(false)
      setDeliveryState(null)
      setHomeworkThrowTask(null)
      setSkipResultIntro(false)
      setGenerationError('')
      setPreviewUrl(h.imageUrl)
    },
    setResultImgLoadedUrl,
    setZoomImageUrl,
    setDetailWorkItem,
    setComparisonResult,
    setShareGalleryJob,
    handleUseImageAsExtraRef,
    openGalleryModal: () => setGalleryModalOpen(true),
    inpaintMode: Boolean(
      localInpaintOpen && previewUrl && !showGeneratingState && !showDeliveryScene && !showFailedStage
    ),
    lastFailedWasLocalEdit,
    retryFailedLocalEdit: () => {
      setGenerationError('')
      setLastFailedWasLocalEdit(false)
      if (previewUrl) {
        setLocalInpaintOpen(true)
      }
    },
    openLocalInpaintModal: () => {
      if (!user) {
        toast.info('请先登录后使用局部重绘')
        openAuthModal('login')
        return
      }
      if (!previewUrl) return
      setLocalInpaintOpen(true)
    },
    closeLocalInpaint: () => setLocalInpaintOpen(false),
    checkLocalEditReady: () => {
      if (userQueueFull) {
        toast.info('当前排队任务已满，请等待已有任务完成后再提交')
        return false
      }
      const editCompat = getProfileModeCompatibility(activeProfile, 'recipe', {
        textFallbackEnabled: false,
        refCount: 2,
      })
      if (!activeProviderReady) {
        toast.error('当前画笔暂不可用，请先切换可用画笔')
        return false
      }
      if (!editCompat.compatible) {
        toast.error(
          editCompat.incompatibleReason || '当前画笔不支持局部重绘，请切换支持 2 张及以上参考图的画笔'
        )
        return false
      }
      if (user && activeCost > 0 && user.creditBalance < activeCost) {
        toast.error(
          `当前积分不足（需要 ${activeCost} 积分，余额 ${user.creditBalance} 积分）`
        )
        openAccountModal('redeem')
        return false
      }
      return true
    },
    handleLocalEditSubmit: (payload) => {
      if (!user) {
        openAuthModal('login')
        return
      }
      if (activeCost > 0 && user.creditBalance < activeCost) {
        toast.error(
          `当前积分不足（需要 ${activeCost} 积分，余额 ${user.creditBalance} 积分）`
        )
        openAccountModal('redeem')
        return
      }
      setLocalInpaintOpen(false)
      setLastFailedWasLocalEdit(true)
      setShutterTick((n) => n + 1)
      void startGeneration('', { localEdit: payload })
    },
    openAuthModal,
    studioMuted,
    toggleStudioMute,
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
        dragDepthRef.current += 1
        setIsDragging(true)
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setIsDragging(false)
      }}
      onDrop={handleDropFiles}
    >
      <input ref={slotInputRef} type="file" accept="image/*" className="hidden" onChange={handleSlotUpload} />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleUploadFiles}
      />

      <ClassicStudioLayout
        s={layoutProps}
        initialSlotsOpen={routeMode === 'recipe' || routeMode === 'edit'}
      />

      {/* 云端作品集（按需懒加载，避免拉大工作台首屏包体积；首次打开后保活以完整播放退场动效） */}
      {galleryModalMounted && (
        <Suspense fallback={null}>
          <CloudWorksDialog
            open={galleryModalOpen}
            onOpenChange={setGalleryModalOpen}
            history={history}
            historyTotal={historyTotal}
            foregroundJobId={foregroundJobId}
            cancellingJobIds={cancellingJobIds}
            onRefresh={refreshHistory}
            onLoadMore={loadMoreHistory}
            onOpenDetail={(item) => setDetailWorkItem(item)}
            onFocusMonitor={(jobId) => {
              setLocalInpaintOpen(false)
              setLastFailedWasLocalEdit(false)
              focusJobInMonitor(jobId)
            }}
            onCancelQueued={cancelQueuedJob}
            onApplyRecipe={(item) => handleApplyHistoryRecipe(item)}
            onRegenerate={(item) => handleRegenerateFromHistory(item)}
            estimateRegenerateCost={estimateRegenerateCost}
            getRegenerateWarning={getRegenerateWarning}
            onRequestDelete={(item) => setPendingDeleteHistoryItem(item)}
            onBatchDelete={removeHistoryItems}
          />
        </Suspense>
      )}

      {/* 分栏任务详情灯箱 */}
      {(() => {
        const isOpen = detailWorkItem !== null
        const renderDetailItem = detailWorkItem ?? lastDetailWorkItem
        if (!renderDetailItem) return null
        const detailIdx = isOpen ? history.findIndex((item) => item.id === renderDetailItem.id) : -1
        const activeDetail = detailIdx >= 0 ? history[detailIdx] : renderDetailItem
        return (
          <Suspense fallback={null}>
            <WorkDetailDialog
              item={activeDetail}
              open={isOpen}
              onOpenChange={(open) => {
                if (!open) setDetailWorkItem(null)
              }}
              styleCatalog={styleCatalog}
              canPrev={detailIdx > 0}
              canNext={detailIdx >= 0 && detailIdx < history.length - 1}
              onPrev={() => {
                if (detailIdx > 0) setDetailWorkItem(history[detailIdx - 1])
              }}
              onNext={() => {
                if (detailIdx >= 0 && detailIdx < history.length - 1) {
                  setDetailWorkItem(history[detailIdx + 1])
                }
              }}
              onZoom={(url) => setZoomImageUrl(url)}
              onCompare={(item) => setComparisonResult(item)}
              onApplyRecipe={(item) => handleApplyHistoryRecipe(item)}
              onRegenerate={(item) => handleRegenerateFromHistory(item)}
              regenerateCreditCost={isOpen ? estimateRegenerateCost(activeDetail) : undefined}
              regenerateWarning={isOpen ? getRegenerateWarning(activeDetail) : null}
              onUseAsExtraRef={(item) => handleUseImageAsExtraRef(item)}
              onInpaint={(item) => {
                if (!user) {
                  toast.info('请先登录后使用局部重绘')
                  openAuthModal('login')
                  return
                }
                if (showGeneratingState) {
                  toast.info('当前正在生图，请等待完成或切换后再精修')
                  return
                }
                if (!item.imageUrl) return
                setDetailWorkItem(null)
                setGalleryModalOpen(false)
                setSkipResultIntro(true)
                setGenerationError('')
                setLastFailedWasLocalEdit(false)
                setPreviewUrl(item.imageUrl)
                setLocalInpaintOpen(true)
              }}
              onShareToGallery={(item) => setShareGalleryJob(item)}
              onFocusMonitor={(jobId) => {
                setLocalInpaintOpen(false)
                setLastFailedWasLocalEdit(false)
                focusJobInMonitor(jobId)
              }}
              onCancelQueued={(id) => void cancelQueuedJob(id)}
              onDelete={(item) => setPendingDeleteHistoryItem(item)}
            />
          </Suspense>
        )
      })()}

      {(shareGalleryJob ?? lastShareGalleryJob) !== null && (
        <Suspense fallback={null}>
          <PublishToGalleryDialog
            job={shareGalleryJob ?? lastShareGalleryJob}
            open={shareGalleryJob !== null}
            onOpenChange={(open) => {
              if (!open) setShareGalleryJob(null)
            }}
          />
        </Suspense>
      )}

      {(comparisonResult ?? lastComparisonResult) !== null && (
        <Suspense fallback={null}>
          <ReferenceComparisonDialog
            result={comparisonResult ?? lastComparisonResult}
            open={comparisonResult !== null}
            onOpenChange={(open) => !open && setComparisonResult(null)}
          />
        </Suspense>
      )}

      <Dialog
        open={pendingDeleteHistoryItem !== null}
        onOpenChange={(open) => {
          if (!open && !deletingHistoryId) setPendingDeleteHistoryItem(null)
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] max-w-sm sm:max-w-sm">
          <DialogHeader className="pr-8">
            <DialogTitle className="text-base">确认删除作品？</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              将从我的作品永久移除「{pendingDeleteHistoryItem?.recipeSummary || '未命名作品'}」，删除后不可恢复。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={deletingHistoryId !== null}
              onClick={() => setPendingDeleteHistoryItem(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deletingHistoryId !== null}
              onClick={async () => {
                if (!pendingDeleteHistoryItem) return
                const targetId = pendingDeleteHistoryItem.id
                setDeletingHistoryId(targetId)
                try {
                  await removeHistoryItem(targetId)
                  setDetailWorkItem((prev) => (prev?.id === targetId ? null : prev))
                  setPendingDeleteHistoryItem(null)
                } finally {
                  setDeletingHistoryId(null)
                }
              }}
            >
              {deletingHistoryId ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {Boolean(zoomImageUrl || lastZoomImageUrl) && (
        <Suspense fallback={null}>
          <ImageViewer
            imageUrl={zoomImageUrl || lastZoomImageUrl || ''}
            open={Boolean(zoomImageUrl)}
            onOpenChange={(open) => !open && setZoomImageUrl(null)}
          />
        </Suspense>
      )}

      {/* 画风图鉴弹窗（移动端选风 + 桌面端放大浏览） */}
      <Dialog open={styleModalOpen} onOpenChange={setStyleModalOpen}>
        <DialogContent className="flex h-[86dvh] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-3 overflow-hidden p-4 sm:max-w-4xl">
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <LayersIcon className="size-4 text-[var(--skin-accent)]" />
              <span>画风图鉴</span>
            </DialogTitle>
          </DialogHeader>
          {styleModalOpen && (
            <Suspense fallback={<div className="min-h-0 flex-1" />}>
              <StyleBrowserPanel
                key={`${styleModalSeed}-${styleModalInitialCat}`}
                initialCategoryId={styleModalInitialCat}
                value={stylePreset}
                onChange={setStylePreset}
                onSelectComplete={() => setStyleModalOpen(false)}
                gridColsClassName="grid-cols-2 sm:grid-cols-3"
                className="min-h-0 flex-1"
              />
            </Suspense>
          )}
        </DialogContent>
      </Dialog>

      <SpriteTravelPortal
        spriteTasks={spriteTravelTasks}
        homeworkTask={homeworkThrowTask}
        onSpriteArrive={handleSpriteArrive}
        onHomeworkLand={handleHomeworkLand}
      />
    </div>
  )
}
