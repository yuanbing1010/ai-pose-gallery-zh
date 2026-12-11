import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { invalidateExternalGalleryCaches, setGallerySfwMode } from '@/api/gallery'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { toast } from '@/lib/notifications'
import { LIBRARY_SWAP_TEMPLATES, resolveEffectiveStudioMode, type LibrarySwapKind } from '@/lib/studioPromptChips'

function autoSaveJobImageLazy(job: GenerationHistoryItem): void {
  void import('@/lib/autoSaveLocal').then((m) => m.tryAutoSaveJobImage(job))
}

function arrayMove<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice()
  const [item] = next.splice(from, 1)
  if (item === undefined) return next
  next.splice(to, 0, item)
  return next
}
import { idbRead, idbWrite } from '@/lib/idbStorage'
import { recipeBackup } from '@/lib/recipeImages'
import { randomSlot, type RandomScope, type ReferencePools, type ReferenceSlot } from '@/lib/randomRecipe'
import {
  ApiError,
  cancelQueuedGenerationApi,
  deleteGenerationApi,
  fetchBootstrap,
  fetchGenerationByIdApi,
  fetchGenerationsApi,
  loginApi,
  logoutApi,
  redeemCodeApi,
  registerApi,
  setClientProvidersSnapshot,
  startGenerationStreamApi,
  unbindWechatApi,
  uploadReferenceFileApi,
  type StreamGenerationProgress,
} from '@/lib/apiClient'
import {
  DEFAULT_WECHAT_LOGIN_INFO,
  PROVIDER_ORDER,
  PUBLIC_CAMERA_PRESETS,
  formatLocalEditSummary,
  getEffectiveProfileCreditCost,
  getEffectiveStyleCatalog,
  getProfileModeCompatibility,
  getStudioArtist,
  hasPoseDepthMap,
  mergeGenerationQueueConfig,
  normalizeStudioResolution,
  resolveGalleryModelBadge,
} from '../../shared/studio'

// 客户端首屏占位配置（真实配置由 /api/bootstrap 下发），避免将后台默认模板与词表打包进入口 chunk
const INITIAL_CLIENT_PLATFORM_CONFIG: PlatformConfig = {
  registerBonusCredits: 500,
  dailyCheckinCredits: 100,
  dailyCheckinStreakBonus: 20,
  dailyCheckinStreakMaxDays: 7,
  galleryPublishRewardCredits: 20,
  galleryPublishDailyLimit: 3,
  galleryRemixMilestoneStep: 3,
  galleryRemixRewardCredits: 10,
  galleryRemixDailyLimit: 5,
  feedbackRewardCredits: 20,
  feedbackDailyLimit: 1,
  wechatBindRewardCredits: 0,
  firstCastRewardCredits: 50,
  maintenanceMode: false,
  maintenanceMessage: '',
  sfwMode: true,
  allowRegistration: true,
  requireInviteCode: false,
  inviteCodeHint: '',
  defaultStylePreset: 'none',
  defaultPromptPrefix: '',
  defaultPromptSuffix: '',
  defaultNegativePrompt: '',
  textFallbackEnabled: true,
  styleCategories: [],
  styleSubcategories: [],
  stylePresets: [],
  imagePassMode: 'url',
  sendStitchedSheet: false,
}
import type {
  CostumeItem,
  ExtraReferenceImage,
  GalleryItemDTO,
  GenerationAspectRatio,
  GenerationHistoryItem,
  GenerationStatsSummary,
  GenerationStatus,
  LocalEditPayload,
  ImageProviderId,
  PlatformConfig,
  PortraitItem,
  PoseItem,
  ProviderModelPublicInfo,
  ProviderPublicInfo,
  PublicUser,
  RecipeState,
  StudioAspectRatio,
  StudioGenerationMode,
  StudioResolution,
  WechatLoginPublicInfo,
} from '@/types/gallery'

const PREFS_KEY = 'pose_atlas_client_prefs_v4'
const RECIPE_KEY = 'pose_atlas_recipe_v4'
const PREVIEW_DISMISSED_KEY = 'castdeck_studio_preview_dismissed_v1'

function readPreviewDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(PREVIEW_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

function writePreviewDismissed(dismissed: boolean) {
  try {
    if (typeof window === 'undefined') return
    if (dismissed) window.localStorage.setItem(PREVIEW_DISMISSED_KEY, '1')
    else window.localStorage.removeItem(PREVIEW_DISMISSED_KEY)
  } catch {
    // ignore storage errors
  }
}

export type AuthModalTab = 'login' | 'register'
export type AccountModalTab = 'overview' | 'redeem' | 'ledger' | 'security'

interface PoseAdaptOverride {
  styleId: string
  enabled: boolean
}

export interface RemixGallerySource {
  itemId: string
  title: string
  authorName: string
  mode?: 't2i' | 'redraw_own' | 'redraw_with_ref' | 'recipe'
}

interface ClientPrefs {
  studioMode: StudioGenerationMode
  userPrompt: string
  selectedProvider: ImageProviderId
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  selectedResolutionByProfile: Record<string, StudioResolution>
  stylePreset: string
  activeCustomStyleCard: ActiveCustomStyleCard | null
  activeCameraCard: ActiveCameraCard | null
  allowFaceStyleShift: boolean
  poseAdaptOverride: PoseAdaptOverride | null
  aspectRatio: StudioAspectRatio
  poseFrontOnly: boolean
  sceneNote: string
  textToImageMode: boolean
}

const DEFAULT_PREFS: ClientPrefs = {
  studioMode: 'prompt',
  userPrompt: '',
  selectedProvider: 'gpt',
  selectedProfileByProvider: {},
  selectedResolutionByProfile: {},
  stylePreset: 'none',
  activeCustomStyleCard: null,
  activeCameraCard: null,
  allowFaceStyleShift: false,
  poseAdaptOverride: null,
  aspectRatio: '3:4',
  poseFrontOnly: true,
  sceneNote: '',
  textToImageMode: false,
}

function sanitizePoseAdaptOverride(raw: unknown): PoseAdaptOverride | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.styleId !== 'string' || !rec.styleId.trim() || typeof rec.enabled !== 'boolean') {
    return null
  }
  return { styleId: rec.styleId.trim(), enabled: rec.enabled }
}

function resolveStyleDefaultPoseAdapt(platform: PlatformConfig, stylePreset: string): boolean {
  if (!stylePreset || stylePreset === 'none') return false
  const matched = getEffectiveStyleCatalog(platform).find((item) => item.id === stylePreset)
  return matched?.poseMode === 'adaptive'
}

function resolveEffectivePoseAdapt(
  platform: PlatformConfig,
  stylePreset: string,
  override: PoseAdaptOverride | null
): boolean {
  if (!stylePreset || stylePreset === 'none') return false
  if (override && override.styleId === stylePreset) {
    return override.enabled
  }
  return resolveStyleDefaultPoseAdapt(platform, stylePreset)
}

function sanitizeProfileMap(raw: unknown): Partial<Record<ImageProviderId, string>> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Partial<Record<ImageProviderId, string>> = {}
  for (const pid of PROVIDER_ORDER) {
    const val = (raw as Record<string, unknown>)[pid]
    if (typeof val === 'string' && val.trim()) {
      out[pid] = val.trim()
    }
  }
  return out
}

function sanitizeResolutionMap(raw: unknown): Record<string, StudioResolution> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, StudioResolution> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const normalized = normalizeStudioResolution(v)
    if (normalized) {
      out[k] = normalized
    }
  }
  return out
}

function sanitizeActiveCameraCard(raw: unknown): ActiveCameraCard | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim() || typeof rec.promptPayload !== 'string' || !rec.promptPayload.trim()) {
    return null
  }
  const builtIn = PUBLIC_CAMERA_PRESETS.find((c) => c.id === rec.id)
  if (builtIn) {
    return {
      id: builtIn.id,
      title: builtIn.title,
      tags: [builtIn.shotLabel, builtIn.angleLabel, builtIn.lensLabel],
      focalBadge: builtIn.focalBadge,
      promptPayload: builtIn.promptPayload,
      source: 'public',
    }
  }
  return {
    id: rec.id.trim(),
    title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : '自定义镜头',
    tags: Array.isArray(rec.tags) ? rec.tags.filter((x): x is string => typeof x === 'string') : [],
    ...(typeof rec.focalBadge === 'string' && rec.focalBadge.trim() ? { focalBadge: rec.focalBadge.trim() } : {}),
    promptPayload: rec.promptPayload.trim(),
    source: rec.source === 'private' ? 'private' : 'public',
  }
}

function sanitizeActiveCustomStyleCard(raw: unknown): ActiveCustomStyleCard | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim() || typeof rec.promptPayload !== 'string' || !rec.promptPayload.trim()) {
    return null
  }
  return {
    id: rec.id.trim(),
    title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : '自定义画风',
    tags: Array.isArray(rec.tags) ? rec.tags.filter((x): x is string => typeof x === 'string') : [],
    palette: Array.isArray(rec.palette) ? rec.palette.filter((x): x is string => typeof x === 'string') : [],
    previewUrl: typeof rec.previewUrl === 'string' ? rec.previewUrl : null,
    promptPayload: rec.promptPayload.trim(),
  }
}

const initialPrefs = (): ClientPrefs => {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<ClientPrefs>
    const activeCustomStyleCard = sanitizeActiveCustomStyleCard(parsed.activeCustomStyleCard)
    return {
      studioMode: parsed.studioMode === 'recipe' ? 'recipe' : 'prompt',
      userPrompt: typeof parsed.userPrompt === 'string' ? parsed.userPrompt : DEFAULT_PREFS.userPrompt,
      selectedProvider:
        parsed.selectedProvider && PROVIDER_ORDER.includes(parsed.selectedProvider)
          ? parsed.selectedProvider
          : DEFAULT_PREFS.selectedProvider,
      selectedProfileByProvider: sanitizeProfileMap(parsed.selectedProfileByProvider),
      selectedResolutionByProfile: sanitizeResolutionMap(parsed.selectedResolutionByProfile),
      stylePreset: activeCustomStyleCard
        ? 'none'
        : typeof parsed.stylePreset === 'string' && parsed.stylePreset.trim()
          ? parsed.stylePreset
          : DEFAULT_PREFS.stylePreset,
      activeCustomStyleCard,
      activeCameraCard: sanitizeActiveCameraCard(parsed.activeCameraCard),
      allowFaceStyleShift:
        typeof parsed.allowFaceStyleShift === 'boolean'
          ? parsed.allowFaceStyleShift
          : DEFAULT_PREFS.allowFaceStyleShift,
      poseAdaptOverride: sanitizePoseAdaptOverride(parsed.poseAdaptOverride),
      aspectRatio:
        parsed.aspectRatio && ['3:4', '1:1', '4:3', '9:16', '16:9'].includes(parsed.aspectRatio)
          ? parsed.aspectRatio
          : DEFAULT_PREFS.aspectRatio,
      poseFrontOnly:
        typeof parsed.poseFrontOnly === 'boolean'
          ? parsed.poseFrontOnly
          : DEFAULT_PREFS.poseFrontOnly,
      sceneNote:
        typeof parsed.sceneNote === 'string'
          ? parsed.sceneNote
          : DEFAULT_PREFS.sceneNote,
      textToImageMode: false,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

// 丢弃已下线外部图源（sleepyzone.online），防止本地草稿继续带着 404 外链生图
const isRetiredExternalAsset = (item: { source?: string; 缩略图?: string; 原图?: string; url?: string } | null | undefined) => {
  if (!item) return false
  if (item.source === 'mio' || item.source === 'outfit-db') return true
  return /sleepyzone\.online\/(?:mio-design-archive|outfit-db-cn)\//i.test(
    `${item.缩略图 || ''} ${item.原图 || ''} ${item.url || ''}`
  )
}

const sanitizeHydratedRecipe = (raw: Partial<RecipeState> | null | undefined): RecipeState => ({
  portrait: raw?.portrait ?? null,
  costume: isRetiredExternalAsset(raw?.costume) ? null : (raw?.costume ?? null),
  pose: isRetiredExternalAsset(raw?.pose) ? null : (raw?.pose ?? null),
  extraImages: Array.isArray(raw?.extraImages)
    ? raw.extraImages.filter((item) => !isRetiredExternalAsset(item))
    : [],
})

const initialRecipe = (): RecipeState => {
  try {
    const raw = localStorage.getItem(RECIPE_KEY)
    if (!raw) return { portrait: null, costume: null, pose: null, extraImages: [] }
    return sanitizeHydratedRecipe(JSON.parse(raw))
  } catch {
    return { portrait: null, costume: null, pose: null, extraImages: [] }
  }
}

const DEFAULT_PUBLIC_PROVIDERS: ProviderPublicInfo[] = PROVIDER_ORDER.map((id, idx) => ({
  providerId: id,
  enabled: true,
  configured: false,
  creditCost: 0,
  sortOrder: idx,
  artist: getStudioArtist(id),
  models: [],
}))

// oxlint-disable-next-line react/only-export-components
export function resolveActiveProviderProfile(
  providerInfo: ProviderPublicInfo | undefined,
  savedProfileId?: string
): ProviderModelPublicInfo | null {
  const models = providerInfo?.models || []
  if (models.length === 0) return null
  if (savedProfileId) {
    const matched = models.find((m) => m.profileId === savedProfileId && m.enabled)
    if (matched) return matched
  }
  return (
    models.find((m) => m.isDefault && m.enabled && m.configured) ??
    models.find((m) => m.enabled && m.configured) ??
    models.find((m) => m.isDefault && m.enabled) ??
    models.find((m) => m.enabled) ??
    models[0] ??
    null
  )
}

// oxlint-disable-next-line react/only-export-components
export function resolveActiveProfileResolution(
  profile: ProviderModelPublicInfo | null | undefined,
  savedResolution?: StudioResolution,
  options?: { allow8k?: boolean }
): StudioResolution | null {
  if (!profile || profile.resolutions.length === 0) return null
  const allow8k = options?.allow8k === true
  const pool = allow8k
    ? profile.resolutions
    : profile.resolutions.filter((r) => r.resolution !== '8K')
  const effectivePool = pool.length > 0 ? pool : profile.resolutions
  if (savedResolution && effectivePool.some((r) => r.resolution === savedResolution)) {
    return savedResolution
  }
  if (
    profile.defaultResolution &&
    effectivePool.some((r) => r.resolution === profile.defaultResolution)
  ) {
    return profile.defaultResolution
  }
  return effectivePool[0]?.resolution ?? null
}

type Updater<T> = T | ((prev: T) => T)

export interface FailedGenerationMeta {
  providerId: ImageProviderId
  profileId: string | null
}

export interface ActiveCameraCard {
  id: string
  title: string
  tags: string[]
  focalBadge?: string
  promptPayload: string
  source: 'public' | 'private'
}

export interface ActiveCustomStyleCard {
  id: string
  title: string
  tags: string[]
  palette: string[]
  previewUrl?: string | null
  promptPayload: string
}

interface StudioZustandStore {
  user: PublicUser | null
  bootstrapLoaded: boolean
  providersLoaded: boolean
  platform: PlatformConfig
  providers: ProviderPublicInfo[]
  wechatLogin: WechatLoginPublicInfo
  recipe: RecipeState
  selectedProvider: ImageProviderId
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  selectedResolutionByProfile: Record<string, StudioResolution>
  stylePreset: string
  activeCustomStyleCard: ActiveCustomStyleCard | null
  activeCameraCard: ActiveCameraCard | null
  promptStyleEnabled: boolean
  promptStylePreset: string
  allowFaceStyleShift: boolean
  poseAdaptOverride: PoseAdaptOverride | null
  allowPoseStyleShift: boolean
  aspectRatio: StudioAspectRatio
  promptAspectRatioEnabled: boolean
  promptAspectRatio: StudioAspectRatio
  promptResolutionEnabled: boolean
  history: GenerationHistoryItem[]
  historyTotal: number
  historyStats: GenerationStatsSummary | null
  poseDepthMode: boolean
  poseFrontOnly: boolean
  sceneNote: string
  textToImageMode: boolean
  studioMode: StudioGenerationMode
  userPrompt: string
  remixGallerySource: RemixGallerySource | null
  previewUrl: string
  isSubmitting: boolean
  submittingProvider: ImageProviderId | null
  submittingProfileId: string | null
  submittingProgress: StreamGenerationProgress | null
  foregroundJobId: string | null
  cancellingJobIds: Record<string, boolean>
  generationError: string
  failedGenerationMeta: FailedGenerationMeta | null
  idbHydrated: boolean
  authModalOpen: boolean
  authModalTab: AuthModalTab
  accountModalOpen: boolean
  accountModalTab: AccountModalTab
  setUser: (updater: Updater<PublicUser | null>) => void
  setBootstrapLoaded: (val: boolean) => void
  setProvidersLoaded: (val: boolean) => void
  setPlatform: (val: PlatformConfig) => void
  setProviders: (val: ProviderPublicInfo[]) => void
  setWechatLogin: (val: WechatLoginPublicInfo) => void
  setRecipe: (updater: Updater<RecipeState>) => void
  setSelectedProvider: (val: ImageProviderId) => void
  setSelectedProfileForProvider: (providerId: ImageProviderId, profileId: string) => void
  setSelectedProfileByProviderState: (val: Partial<Record<ImageProviderId, string>>) => void
  setSelectedResolutionForProfile: (profileId: string, resolution: StudioResolution) => void
  setSelectedResolutionByProfileState: (val: Record<string, StudioResolution>) => void
  setStylePreset: (val: string) => void
  setActiveCustomStyleCard: (card: ActiveCustomStyleCard | null) => void
  setActiveCameraCard: (card: ActiveCameraCard | null) => void
  setPromptStyleEnabled: (enabled: boolean) => void
  setPromptStylePreset: (val: string) => void
  setAllowFaceStyleShift: (updater: Updater<boolean>) => void
  setAllowPoseStyleShift: (updater: Updater<boolean>) => void
  setAspectRatio: (val: StudioAspectRatio) => void
  setPromptAspectRatioEnabled: (enabled: boolean) => void
  setPromptAspectRatio: (val: StudioAspectRatio) => void
  setPromptResolutionEnabled: (enabled: boolean) => void
  setHistory: (updater: Updater<GenerationHistoryItem[]>) => void
  setHistoryTotal: (total: number) => void
  setHistoryStats: (stats: GenerationStatsSummary | null) => void
  setPoseDepthModeState: (updater: Updater<boolean>) => void
  setPoseFrontOnly: (updater: Updater<boolean>) => void
  setSceneNote: (updater: Updater<string>) => void
  setTextToImageMode: (updater: Updater<boolean>) => void
  setStudioMode: (mode: StudioGenerationMode) => void
  setUserPrompt: (updater: Updater<string>) => void
  setRemixGallerySource: (source: RemixGallerySource | null) => void
  setPreviewUrl: (updater: Updater<string>) => void
  dismissPreview: () => void
  setIsSubmitting: (val: boolean) => void
  setSubmittingMeta: (provider: ImageProviderId | null, profileId: string | null) => void
  setSubmittingProgress: (val: StreamGenerationProgress | null) => void
  setForegroundJobId: (jobId: string | null) => void
  setCancellingJobId: (jobId: string, cancelling: boolean) => void
  setGenerationError: (val: string, meta?: FailedGenerationMeta | null) => void
  setIdbHydrated: (val: boolean) => void
  setAuthModalOpen: (open: boolean) => void
  setAuthModalTab: (tab: AuthModalTab) => void
  setAccountModalOpen: (open: boolean) => void
  setAccountModalTab: (tab: AccountModalTab) => void
}

function isSameUser(a: PublicUser | null, b: PublicUser | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.id === b.id &&
    a.username === b.username &&
    a.email === b.email &&
    a.displayName === b.displayName &&
    a.avatarUrl === b.avatarUrl &&
    a.hasPassword === b.hasPassword &&
    a.wechatBound === b.wechatBound &&
    a.wechatNickname === b.wechatNickname &&
    a.role === b.role &&
    a.creditBalance === b.creditBalance &&
    a.status === b.status &&
    a.createdAt === b.createdAt &&
    a.lastLoginAt === b.lastLoginAt
  )
}

function isSameHistoryList(a: GenerationHistoryItem[], b: GenerationHistoryItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!
    const y = b[i]!
    if (
      x.id !== y.id ||
      x.status !== y.status ||
      x.imageUrl !== y.imageUrl ||
      x.errorMessage !== y.errorMessage ||
      x.creditsRefunded !== y.creditsRefunded ||
      x.liveProgress?.stage !== y.liveProgress?.stage ||
      x.liveProgress?.percent !== y.liveProgress?.percent ||
      x.queueInfo?.position !== y.queueInfo?.position ||
      x.queueInfo?.aheadCount !== y.queueInfo?.aheadCount
    ) {
      return false
    }
  }
  return true
}

// oxlint-disable-next-line react/only-export-components
export const useStudioStore = create<StudioZustandStore>((set) => {
  const rec = initialRecipe()
  const prefs = initialPrefs()
  return {
    user: null,
    bootstrapLoaded: false,
    providersLoaded: false,
    platform: INITIAL_CLIENT_PLATFORM_CONFIG,
    providers: DEFAULT_PUBLIC_PROVIDERS,
    wechatLogin: DEFAULT_WECHAT_LOGIN_INFO,
    recipe: rec,
    selectedProvider: prefs.selectedProvider,
    selectedProfileByProvider: prefs.selectedProfileByProvider,
    selectedResolutionByProfile: prefs.selectedResolutionByProfile,
    stylePreset: prefs.stylePreset,
    activeCustomStyleCard: prefs.activeCustomStyleCard,
    activeCameraCard: prefs.activeCameraCard,
    promptStyleEnabled: false,
    promptStylePreset: 'none',
    allowFaceStyleShift: prefs.allowFaceStyleShift,
    poseAdaptOverride: prefs.poseAdaptOverride,
    allowPoseStyleShift: resolveEffectivePoseAdapt(
      INITIAL_CLIENT_PLATFORM_CONFIG,
      prefs.stylePreset,
      prefs.poseAdaptOverride
    ),
    aspectRatio: prefs.aspectRatio,
    promptAspectRatioEnabled: false,
    promptAspectRatio: '3:4',
    promptResolutionEnabled: false,
    history: [],
    historyTotal: 0,
    historyStats: null,
    poseDepthMode: Boolean(rec.pose?.useDepth),
    poseFrontOnly: prefs.poseFrontOnly,
    sceneNote: prefs.sceneNote,
    textToImageMode: prefs.textToImageMode,
    studioMode: prefs.studioMode,
    userPrompt: prefs.userPrompt,
    remixGallerySource: null,
    previewUrl: '',
    isSubmitting: false,
    submittingProvider: null,
    submittingProfileId: null,
    submittingProgress: null,
    foregroundJobId: null,
    cancellingJobIds: {},
    generationError: '',
    failedGenerationMeta: null,
    idbHydrated: false,
    authModalOpen: false,
    authModalTab: 'login',
    accountModalOpen: false,
    accountModalTab: 'overview',
    setUser: (updater) =>
      set((s) => {
        const nextUser = typeof updater === 'function' ? updater(s.user) : updater
        return isSameUser(s.user, nextUser) ? s : { user: nextUser }
      }),
    setBootstrapLoaded: (bootstrapLoaded) => set({ bootstrapLoaded }),
    setProvidersLoaded: (providersLoaded) => set({ providersLoaded }),
    setPlatform: (platform) =>
      set((s) => {
        if (s.platform === platform || JSON.stringify(s.platform) === JSON.stringify(platform)) {
          return s
        }
        return {
          platform,
          allowPoseStyleShift: resolveEffectivePoseAdapt(platform, s.stylePreset, s.poseAdaptOverride),
        }
      }),
    setProviders: (providers) => {
      setClientProvidersSnapshot(providers)
      set((s) =>
        s.providers === providers || JSON.stringify(s.providers) === JSON.stringify(providers)
          ? s
          : { providers }
      )
    },
    setWechatLogin: (wechatLogin) =>
      set((s) =>
        s.wechatLogin === wechatLogin ||
        (s.wechatLogin.enabled === wechatLogin.enabled &&
          s.wechatLogin.configured === wechatLogin.configured)
          ? s
          : { wechatLogin }
      ),
    setRecipe: (updater) =>
      set((s) => ({ recipe: typeof updater === 'function' ? updater(s.recipe) : updater })),
    setSelectedProvider: (selectedProvider) => set({ selectedProvider }),
    setSelectedProfileForProvider: (providerId, profileId) =>
      set((s) =>
        s.selectedProfileByProvider[providerId] === profileId
          ? s
          : {
              selectedProfileByProvider: { ...s.selectedProfileByProvider, [providerId]: profileId },
            }
      ),
    setSelectedProfileByProviderState: (selectedProfileByProvider) =>
      set((s) => {
        const prev = s.selectedProfileByProvider
        const prevKeys = Object.keys(prev)
        const nextKeys = Object.keys(selectedProfileByProvider)
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every(
            (k) =>
              prev[k as ImageProviderId] === selectedProfileByProvider[k as ImageProviderId]
          )
        ) {
          return s
        }
        return { selectedProfileByProvider }
      }),
    setSelectedResolutionForProfile: (profileId, resolution) =>
      set((s) =>
        s.selectedResolutionByProfile[profileId] === resolution
          ? s
          : {
              selectedResolutionByProfile: { ...s.selectedResolutionByProfile, [profileId]: resolution },
            }
      ),
    setSelectedResolutionByProfileState: (selectedResolutionByProfile) =>
      set((s) => {
        const prev = s.selectedResolutionByProfile
        const prevKeys = Object.keys(prev)
        const nextKeys = Object.keys(selectedResolutionByProfile)
        if (
          prevKeys.length === nextKeys.length &&
          nextKeys.every((k) => prev[k] === selectedResolutionByProfile[k])
        ) {
          return s
        }
        return { selectedResolutionByProfile }
      }),
    setStylePreset: (stylePreset) =>
      set((s) => {
        if (s.stylePreset === stylePreset && !s.activeCustomStyleCard) {
          return {}
        }
        return {
          stylePreset,
          activeCustomStyleCard: null,
          poseAdaptOverride: null,
          allowPoseStyleShift: resolveEffectivePoseAdapt(s.platform, stylePreset, null),
        }
      }),
    setActiveCustomStyleCard: (activeCustomStyleCard) =>
      set((s) => ({
        activeCustomStyleCard,
        ...(activeCustomStyleCard
          ? {
              stylePreset: 'none',
              poseAdaptOverride: null,
              allowPoseStyleShift: false,
            }
          : {
              allowPoseStyleShift: resolveEffectivePoseAdapt(s.platform, s.stylePreset, s.poseAdaptOverride),
            }),
      })),
    setActiveCameraCard: (activeCameraCard) => set({ activeCameraCard }),
    setPromptStyleEnabled: (promptStyleEnabled) => set({ promptStyleEnabled }),
    setPromptStylePreset: (promptStylePreset) => set({ promptStylePreset }),
    setAllowFaceStyleShift: (updater) =>
      set((s) => ({
        allowFaceStyleShift:
          typeof updater === 'function' ? updater(s.allowFaceStyleShift) : updater,
      })),
    setAllowPoseStyleShift: (updater) =>
      set((s) => {
        const next = typeof updater === 'function' ? updater(s.allowPoseStyleShift) : updater
        const defaultForStyle = resolveStyleDefaultPoseAdapt(s.platform, s.stylePreset)
        const nextOverride =
          s.stylePreset && s.stylePreset !== 'none' && next !== defaultForStyle
            ? { styleId: s.stylePreset, enabled: next }
            : null
        return {
          poseAdaptOverride: nextOverride,
          allowPoseStyleShift: next,
        }
      }),
    setAspectRatio: (aspectRatio) => set({ aspectRatio }),
    setPromptAspectRatioEnabled: (promptAspectRatioEnabled) => set({ promptAspectRatioEnabled }),
    setPromptAspectRatio: (promptAspectRatio) => set({ promptAspectRatio }),
    setPromptResolutionEnabled: (promptResolutionEnabled) => set({ promptResolutionEnabled }),
    setHistory: (updater) =>
      set((s) => ({ history: typeof updater === 'function' ? updater(s.history) : updater })),
    setHistoryTotal: (historyTotal) =>
      set((s) => (s.historyTotal === historyTotal ? s : { historyTotal })),
    setHistoryStats: (historyStats) =>
      set((s) => {
        const prev = s.historyStats
        if (
          prev === historyStats ||
          (prev &&
            historyStats &&
            prev.totalSucceeded === historyStats.totalSucceeded &&
            prev.monthSucceeded === historyStats.monthSucceeded &&
            prev.todaySucceeded === historyStats.todaySucceeded &&
            prev.totalCreditsSpent === historyStats.totalCreditsSpent)
        ) {
          return s
        }
        return { historyStats }
      }),
    setPoseDepthModeState: (updater) =>
      set((s) => ({ poseDepthMode: typeof updater === 'function' ? updater(s.poseDepthMode) : updater })),
    setPoseFrontOnly: (updater) =>
      set((s) => ({ poseFrontOnly: typeof updater === 'function' ? updater(s.poseFrontOnly) : updater })),
    setSceneNote: (updater) =>
      set((s) => ({ sceneNote: typeof updater === 'function' ? updater(s.sceneNote) : updater })),
    setTextToImageMode: (updater) =>
      set((s) => ({ textToImageMode: typeof updater === 'function' ? updater(s.textToImageMode) : updater })),
    setStudioMode: (studioMode) => set({ studioMode }),
    setUserPrompt: (updater) =>
      set((s) => ({ userPrompt: typeof updater === 'function' ? updater(s.userPrompt) : updater })),
    setRemixGallerySource: (remixGallerySource) => set({ remixGallerySource }),
    setPreviewUrl: (updater) =>
      set((s) => {
        const next = typeof updater === 'function' ? updater(s.previewUrl) : updater
        if (next) writePreviewDismissed(false)
        return { previewUrl: next }
      }),
    dismissPreview: () => {
      writePreviewDismissed(true)
      set({ previewUrl: '', generationError: '', failedGenerationMeta: null })
    },
    setIsSubmitting: (isSubmitting) => set({ isSubmitting }),
    setSubmittingMeta: (submittingProvider, submittingProfileId) =>
      set({ submittingProvider, submittingProfileId }),
    setSubmittingProgress: (submittingProgress) => set({ submittingProgress }),
    setForegroundJobId: (foregroundJobId) => set({ foregroundJobId }),
    setCancellingJobId: (jobId, cancelling) =>
      set((s) => {
        const next = { ...s.cancellingJobIds }
        if (cancelling) next[jobId] = true
        else delete next[jobId]
        return { cancellingJobIds: next }
      }),
    setGenerationError: (generationError, meta) =>
      set((s) =>
        generationError === ''
          ? { generationError: '', failedGenerationMeta: null }
          : {
              generationError,
              failedGenerationMeta: meta !== undefined ? meta : s.failedGenerationMeta,
            }
      ),
    setIdbHydrated: (idbHydrated) => set({ idbHydrated }),
    setAuthModalOpen: (authModalOpen) => set({ authModalOpen }),
    setAuthModalTab: (authModalTab) => set({ authModalTab }),
    setAccountModalOpen: (accountModalOpen) => set({ accountModalOpen }),
    setAccountModalTab: (accountModalTab) => set({ accountModalTab }),
  }
})

interface StudioContextValue {
  user: PublicUser | null
  bootstrapLoaded: boolean
  providersLoaded: boolean
  platform: PlatformConfig
  providers: ProviderPublicInfo[]
  wechatLogin: WechatLoginPublicInfo
  hydrated: boolean
  recipe: RecipeState
  selectedProvider: ImageProviderId
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  selectedResolutionByProfile: Record<string, StudioResolution>
  stylePreset: string
  activeCustomStyleCard: ActiveCustomStyleCard | null
  activeCameraCard: ActiveCameraCard | null
  promptStyleEnabled: boolean
  promptStylePreset: string
  allowFaceStyleShift: boolean
  allowPoseStyleShift: boolean
  aspectRatio: StudioAspectRatio
  promptAspectRatioEnabled: boolean
  promptAspectRatio: StudioAspectRatio
  promptResolutionEnabled: boolean
  history: GenerationHistoryItem[]
  historyTotal: number
  historyStats: GenerationStatsSummary | null
  poseDepthMode: boolean
  poseFrontOnly: boolean
  sceneNote: string
  textToImageMode: boolean
  studioMode: StudioGenerationMode
  userPrompt: string
  remixGallerySource: RemixGallerySource | null
  previewUrl: string
  isSubmitting: boolean
  submittingProvider: ImageProviderId | null
  submittingProfileId: string | null
  submittingProgress: StreamGenerationProgress | null
  foregroundJobId: string | null
  cancellingJobIds: Record<string, boolean>
  generationError: string
  failedGenerationMeta: FailedGenerationMeta | null
  authModalOpen: boolean
  authModalTab: AuthModalTab
  accountModalOpen: boolean
  accountModalTab: AccountModalTab
  openAuthModal: (tab?: AuthModalTab) => void
  closeAuthModal: () => void
  openAccountModal: (tab?: AccountModalTab) => void
  closeAccountModal: () => void
  refreshBootstrap: () => Promise<void>
  refreshHistory: () => Promise<void>
  loadMoreHistory: () => Promise<boolean>
  login: (account: string, password: string) => Promise<PublicUser>
  register: (payload: {
    username: string
    email?: string
    displayName?: string
    password: string
    inviteCode?: string
  }) => Promise<PublicUser>
  logout: () => Promise<void>
  unbindWechat: () => Promise<PublicUser | null>
  redeemCode: (code: string) => Promise<{ credits: number; creditBalance: number }>
  setSelectedProvider: (id: ImageProviderId) => void
  setSelectedProfileForProvider: (providerId: ImageProviderId, profileId: string) => void
  setSelectedResolutionForProfile: (profileId: string, resolution: StudioResolution) => void
  setStylePreset: (preset: string) => void
  setActiveCustomStyleCard: (card: ActiveCustomStyleCard | null) => void
  setActiveCameraCard: (card: ActiveCameraCard | null) => void
  setPromptStyleEnabled: (enabled: boolean) => void
  setPromptStylePreset: (preset: string) => void
  setAllowFaceStyleShift: (updater: Updater<boolean>) => void
  setAllowPoseStyleShift: (updater: Updater<boolean>) => void
  setAspectRatio: (ratio: StudioAspectRatio) => void
  setPromptAspectRatioEnabled: (enabled: boolean) => void
  setPromptAspectRatio: (ratio: StudioAspectRatio) => void
  setPromptResolutionEnabled: (enabled: boolean) => void
  setPoseDepthMode: (val: boolean) => void
  setPoseFrontOnly: (val: boolean) => void
  setSceneNote: (updater: Updater<string>) => void
  setTextToImageMode: (updater: Updater<boolean>) => void
  setStudioMode: (mode: StudioGenerationMode) => void
  setUserPrompt: (updater: Updater<string>) => void
  setRemixGallerySource: (source: RemixGallerySource | null) => void
  applyGalleryRemix: (
    item: GalleryItemDTO,
    options?: { includeReferenceImages?: boolean; useArtworkAsReference?: boolean; silent?: boolean }
  ) => void
  applyLibraryRedrawSwap: (pick: {
    kind: LibrarySwapKind
    itemId: string
    label: string
    url: string
    r2Key?: string
  }) => void
  toggleRecipePoseDepth: () => void
  setPreviewUrl: (url: string) => void
  dismissPreview: () => void
  sendForegroundToBackground: () => void
  focusJobInMonitor: (jobId: string) => void
  cancelQueuedJob: (jobId: string) => Promise<boolean>
  setGenerationError: (val: string, meta?: FailedGenerationMeta | null) => void
  startGeneration: (
    sceneNote?: string,
    options?: {
      textToImage?: boolean
      transparentBackground?: boolean
      batchCount?: 1 | 2 | 4
      castRefs?: Array<{ characterId: string; itemId?: string | null }>
      localEdit?: LocalEditPayload
    }
  ) => Promise<void>
  cancelGeneration: () => void
  setPortrait: (item: PortraitItem | null) => void
  setCostume: (item: CostumeItem | null) => void
  setPose: (item: PoseItem | null) => void
  applyRecipe: (next: RecipeState) => void
  togglePortrait: (item: PortraitItem) => void
  toggleCostume: (item: CostumeItem) => void
  togglePose: (item: PoseItem) => void
  addExtraImage: (item: { name: string; url: string; r2Key?: string; silent?: boolean }) => void
  removeExtraImage: (id: string) => void
  updateExtraImageName: (id: string, name: string) => void
  reorderExtraImages: (activeId: string, overId: string) => void
  clearRecipe: (options?: { silent?: boolean }) => void
  removeRecipeAssetByUrl: (url: string, assetId?: string) => void
  randomizeRecipe: (pools: { portraits?: PortraitItem[]; costumes?: CostumeItem[]; poses?: PoseItem[] }) => void
  randomizeSlot: (slot: ReferenceSlot, scope: RandomScope, pools: ReferencePools, expectedId?: string | null) => void
  removeHistoryItem: (id: string) => Promise<void>
  removeHistoryItems: (ids: string[]) => Promise<void>
}

export type StudioActionsValue = Pick<
  StudioContextValue,
  | 'openAuthModal'
  | 'closeAuthModal'
  | 'openAccountModal'
  | 'closeAccountModal'
  | 'refreshBootstrap'
  | 'refreshHistory'
  | 'loadMoreHistory'
  | 'login'
  | 'register'
  | 'logout'
  | 'unbindWechat'
  | 'redeemCode'
  | 'setSelectedProvider'
  | 'setSelectedProfileForProvider'
  | 'setSelectedResolutionForProfile'
  | 'setStylePreset'
  | 'setActiveCustomStyleCard'
  | 'setActiveCameraCard'
  | 'setPromptStyleEnabled'
  | 'setPromptStylePreset'
  | 'setAllowFaceStyleShift'
  | 'setAllowPoseStyleShift'
  | 'setAspectRatio'
  | 'setPromptAspectRatioEnabled'
  | 'setPromptAspectRatio'
  | 'setPromptResolutionEnabled'
  | 'setPoseDepthMode'
  | 'setPoseFrontOnly'
  | 'setSceneNote'
  | 'setTextToImageMode'
  | 'setStudioMode'
  | 'setUserPrompt'
  | 'setRemixGallerySource'
  | 'applyGalleryRemix'
  | 'applyLibraryRedrawSwap'
  | 'toggleRecipePoseDepth'
  | 'setPreviewUrl'
  | 'dismissPreview'
  | 'sendForegroundToBackground'
  | 'focusJobInMonitor'
  | 'cancelQueuedJob'
  | 'setGenerationError'
  | 'startGeneration'
  | 'cancelGeneration'
  | 'setPortrait'
  | 'setCostume'
  | 'setPose'
  | 'applyRecipe'
  | 'togglePortrait'
  | 'toggleCostume'
  | 'togglePose'
  | 'addExtraImage'
  | 'removeExtraImage'
  | 'updateExtraImageName'
  | 'reorderExtraImages'
  | 'clearRecipe'
  | 'removeRecipeAssetByUrl'
  | 'randomizeRecipe'
  | 'randomizeSlot'
  | 'removeHistoryItem'
  | 'removeHistoryItems'
>

const StudioActionsContext = createContext<StudioActionsValue | null>(null)

export function StudioProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  // Zustand setter 引用在应用生命周期内恒定，直接从 getState 读取，避免根 Provider 订阅全量状态导致每次按键/轮询触发全树重算
  const {
    setUser,
    setBootstrapLoaded,
    setProvidersLoaded,
    setPlatform,
    setProviders,
    setWechatLogin,
    setRecipe,
    setSelectedProvider,
    setSelectedProfileForProvider,
    setSelectedProfileByProviderState,
    setSelectedResolutionForProfile,
    setSelectedResolutionByProfileState,
    setStylePreset,
    setActiveCustomStyleCard,
    setActiveCameraCard,
    setPromptStyleEnabled,
    setPromptStylePreset,
    setAllowFaceStyleShift,
    setAllowPoseStyleShift,
    setAspectRatio,
    setPromptAspectRatioEnabled,
    setPromptAspectRatio,
    setPromptResolutionEnabled,
    setHistory,
    setPoseDepthModeState,
    setPoseFrontOnly,
    setSceneNote,
    setTextToImageMode,
    setStudioMode,
    setUserPrompt,
    setRemixGallerySource,
    setPreviewUrl,
    dismissPreview,
    setIsSubmitting,
    setSubmittingMeta,
    setSubmittingProgress,
    setForegroundJobId,
    setCancellingJobId,
    setGenerationError,
    setIdbHydrated,
    setAuthModalOpen,
    setAuthModalTab,
    setAccountModalOpen,
    setAccountModalTab,
  } = useStudioStore.getState()

  const activeUserId = useStudioStore((s) => s.user?.id ?? null)
  const idbHydrated = useStudioStore((s) => s.idbHydrated)
  const hasActiveCloudJobs = useStudioStore((s) =>
    s.history.some((item) => item.status === 'processing' || item.status === 'queued')
  )

  const isSubmittingRef = useRef(false)
  const pendingSubmitTokenRef = useRef<string | null>(null)
  const pendingSubmitAbortRef = useRef<AbortController | null>(null)
  const activeStreamsRef = useRef<Map<string, AbortController>>(new Map())
  const sseActiveJobIdsRef = useRef<Set<string>>(new Set())
  const sseLiveProgressRef = useRef<Map<string, StreamGenerationProgress>>(new Map())
  const lastBootstrapAtRef = useRef(0)
  const lastHistoryAtRef = useRef(0)
  const bootstrapInFlightRef = useRef<Promise<void> | null>(null)
  const historyInFlightRef = useRef<Promise<void> | null>(null)
  const prevActiveStatusRef = useRef<Map<string, GenerationStatus>>(new Map())
  const bootAutoFocusDoneRef = useRef(false)
  const bootPreviewInitializedRef = useRef(false)
  const prevPreviewBeforeSubmitRef = useRef<string>('')
  const historyPollFailCountRef = useRef(0)

  const syncEffectiveSfwMode = useCallback(
    (platformCfg: PlatformConfig, currentUser: PublicUser | null) => {
      const nextSfwMode = platformCfg.sfwMode !== false && !currentUser?.allowNsfw
      if (setGallerySfwMode(nextSfwMode)) {
        invalidateExternalGalleryCaches()
        void queryClient.invalidateQueries({ queryKey: ['gallery'] })
        void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
        void queryClient.invalidateQueries({ queryKey: ['gallery-bookmarks'] })
      }
    },
    [queryClient]
  )

  useEffect(() => {
    const cur = useStudioStore.getState()
    syncEffectiveSfwMode(cur.platform, cur.user)
    return useStudioStore.subscribe((state) => {
      syncEffectiveSfwMode(state.platform, state.user)
    })
  }, [syncEffectiveSfwMode])

  const clearUserScopedQueryCaches = useCallback(() => {
    const userScopedPrefixes = [
      'user-characters',
      'user-character-detail',
      'ref-source-gallery-bookmarks',
      'ref-source-vault-assets',
      'user-assets',
      'gallery-mine',
      'gallery-bookmarks',
      'gallery-item-detail',
      'gallery-comments',
      'canvas-drawer-vault',
    ]
    for (const prefix of userScopedPrefixes) {
      queryClient.removeQueries({ queryKey: [prefix] })
    }
  }, [queryClient])

  const resetLocalSessionState = useCallback(
    (options?: { clearDraft?: boolean }) => {
      for (const ctrl of activeStreamsRef.current.values()) {
        ctrl.abort()
      }
      activeStreamsRef.current.clear()
      pendingSubmitAbortRef.current = null
      pendingSubmitTokenRef.current = null
      isSubmittingRef.current = false
      bootAutoFocusDoneRef.current = false
      bootPreviewInitializedRef.current = false
      prevPreviewBeforeSubmitRef.current = ''
      prevActiveStatusRef.current.clear()
      sseActiveJobIdsRef.current.clear()
      sseLiveProgressRef.current.clear()
      setIsSubmitting(false)
      setSubmittingMeta(null, null)
      setSubmittingProgress(null)
      setForegroundJobId(null)
      setUser(null)
      setHistory([])
      useStudioStore.getState().setHistoryTotal(0)
      useStudioStore.getState().setHistoryStats(null)
      setPreviewUrl('')
      setGenerationError('')
      clearUserScopedQueryCaches()
      if (options?.clearDraft) {
        const isPrivateRef = (url?: string | null, source?: string, r2Key?: string) =>
          Boolean(
            r2Key ||
              source === 'upload' ||
              (url && (url.startsWith('/api/files/') || url.startsWith('data:')))
          )
        setRecipe((prev) => ({
          portrait:
            prev.portrait && isPrivateRef(prev.portrait.原图, prev.portrait.source, prev.portrait.r2Key)
              ? null
              : prev.portrait,
          costume:
            prev.costume && isPrivateRef(prev.costume.原图, prev.costume.source, prev.costume.r2Key)
              ? null
              : prev.costume,
          pose:
            prev.pose && isPrivateRef(prev.pose.原图, prev.pose.source, prev.pose.r2Key)
              ? null
              : prev.pose,
          extraImages: (prev.extraImages || []).filter(
            (img) => !isPrivateRef(img.url, undefined, img.r2Key)
          ),
        }))
        setUserPrompt('')
        setSceneNote('')
        setRemixGallerySource(null)
        setActiveCustomStyleCard(null)
        const currentCam = useStudioStore.getState().activeCameraCard
        if (currentCam && currentCam.source === 'private') {
          setActiveCameraCard(null)
        }
        setTextToImageMode(false)
        setAccountModalOpen(false)
      }
    },
    [
      clearUserScopedQueryCaches,
      setAccountModalOpen,
      setActiveCameraCard,
      setActiveCustomStyleCard,
      setForegroundJobId,
      setGenerationError,
      setHistory,
      setIsSubmitting,
      setPreviewUrl,
      setRecipe,
      setRemixGallerySource,
      setSceneNote,
      setSubmittingMeta,
      setSubmittingProgress,
      setTextToImageMode,
      setUser,
      setUserPrompt,
    ]
  )

  const refreshHistory = useCallback(async () => {
    if (historyInFlightRef.current) return historyInFlightRef.current
    const task = (async () => {
    lastHistoryAtRef.current = Date.now()
    try {
      const res = await fetchGenerationsApi(60, 0)
      historyPollFailCountRef.current = 0
      const prevMap = prevActiveStatusRef.current
      const liveState = useStudioStore.getState()

      const finishedJobs: GenerationHistoryItem[] = []
      const failedJobs: GenerationHistoryItem[] = []
      const cancelledJobs: GenerationHistoryItem[] = []

      const mergedItems = res.items.map((item) => {
        if (item.status !== 'processing') {
          sseLiveProgressRef.current.delete(item.id)
          return item
        }
        const localProg = sseLiveProgressRef.current.get(item.id)
        if (!localProg) return item
        const localPct = localProg.percent ?? 0
        const serverPct = item.liveProgress?.percent ?? 0
        if (localPct >= serverPct) {
          return { ...item, liveProgress: localProg }
        }
        return localProg.partialImageUrl && item.liveProgress
          ? { ...item, liveProgress: { ...item.liveProgress, partialImageUrl: localProg.partialImageUrl } }
          : item
      })

      // 保留正在建连中的本地占位任务（避免与并发 in-flight refreshHistory 竞态丢失）
      const returnedIds = new Set(mergedItems.map((x) => x.id))
      const livePlaceholders = liveState.history.filter(
        (x) => sseActiveJobIdsRef.current.has(x.id) && !returnedIds.has(x.id)
      )
      // 若用户已在我的作品加载过第 2 页以后的历史，仅合并第 60 条之后的尾部，避免第 1 页已删作品复活
      const extraLoadedTail =
        liveState.history.length > 60
          ? liveState.history
              .slice(60)
              .filter((x) => !returnedIds.has(x.id) && !sseActiveJobIdsRef.current.has(x.id))
          : []
      const nextHistory = [
        ...livePlaceholders,
        ...mergedItems,
        ...extraLoadedTail,
      ]

      for (const item of res.items) {
        const hadActiveStatus = prevMap.get(item.id)
        if (!hadActiveStatus) continue
        if (item.status === 'succeeded' && item.imageUrl) {
          finishedJobs.push(item)
        } else if (item.status === 'failed') {
          failedJobs.push(item)
        } else if (hadActiveStatus === 'queued' && item.status === 'cancelled') {
          cancelledJobs.push(item)
        }
      }

      const nextActiveMap = new Map<string, GenerationStatus>()
      for (const item of nextHistory) {
        if (item.status === 'processing' || item.status === 'queued') {
          nextActiveMap.set(item.id, item.status)
        }
      }
      prevActiveStatusRef.current = nextActiveMap

      setHistory((prev) => (isSameHistoryList(prev, nextHistory) ? prev : nextHistory))
      useStudioStore.getState().setHistoryTotal(res.total)
      if (res.stats) {
        useStudioStore.getState().setHistoryStats(res.stats)
      }
      setUser((prev) => (prev ? { ...prev, creditBalance: res.creditBalance } : prev))

      let curFg = useStudioStore.getState().foregroundJobId
      const isSubmittingNow = isSubmittingRef.current

      // 首次加载时若云端存在未完成任务，自动将最近一个活跃任务恢复到监视器
      if (!bootAutoFocusDoneRef.current) {
        bootAutoFocusDoneRef.current = true
        if (!curFg && !isSubmittingNow) {
          const autoFocusTarget =
            nextHistory.find((x) => x.status === 'processing') ??
            nextHistory.find((x) => x.status === 'queued') ??
            null
          if (autoFocusTarget) {
            curFg = autoFocusTarget.id
            bootPreviewInitializedRef.current = true
            setForegroundJobId(autoFocusTarget.id)
          }
        }
      }

      // 如果当前聚焦的任务已不在活跃态，释放前景焦点
      if (curFg) {
        const fgItem = nextHistory.find((x) => x.id === curFg)
        if (!fgItem || (fgItem.status !== 'processing' && fgItem.status !== 'queued')) {
          setForegroundJobId(null)
          curFg = null
        }
      }

      const isForegroundBusyForOther = (jobId: string) =>
        isSubmittingNow || (Boolean(curFg) && curFg !== jobId)

      let previewUpdated = false
      for (const finished of finishedJobs) {
        autoSaveJobImageLazy(finished)
        const wasForeground = finished.id === liveState.foregroundJobId
        if (wasForeground || !isForegroundBusyForOther(finished.id)) {
          setPreviewUrl(finished.imageUrl)
          setGenerationError('')
          previewUpdated = true
          toast.success(
            wasForeground
              ? '作品已生成并保存到我的作品'
              : '后台生成完成，已自动展示并保存到我的作品'
          )
        } else {
          toast.success(`后台作品「${finished.recipeSummary}」已生成完成，可在我的作品查看`)
        }
      }

      for (const failed of failedJobs) {
        const wasForeground = failed.id === liveState.foregroundJobId
        const msg = failed.errorMessage || '生成失败，积分已全额退还'
        if (wasForeground || !isForegroundBusyForOther(failed.id)) {
          setGenerationError(msg, {
            providerId: failed.provider,
            profileId: failed.profileId ?? null,
          })
          toast.error(msg.split('\n')[0])
        } else {
          toast.error(`后台任务「${failed.recipeSummary}」生成失败（已退积分）：${msg.split('\n')[0]}`)
        }
      }

      for (const cancelled of cancelledJobs) {
        if (cancelled.id === liveState.foregroundJobId) {
          bootPreviewInitializedRef.current = true
          setPreviewUrl(prevPreviewBeforeSubmitRef.current || '')
          setGenerationError('')
        }
        toast.info(
          cancelled.creditsRefunded > 0
            ? `任务「${cancelled.recipeSummary}」已取消排队，退还 ${cancelled.creditsRefunded} 积分`
            : `任务「${cancelled.recipeSummary}」已取消排队`
        )
      }

      if (!previewUpdated && finishedJobs.length === 0) {
        const allowInitialBackfill =
          !bootPreviewInitializedRef.current && !curFg && !isSubmittingNow
        if (allowInitialBackfill) {
          bootPreviewInitializedRef.current = true
        }
        const shouldBackfillLatest = allowInitialBackfill && !readPreviewDismissed()
        setPreviewUrl((prev) => {
          if (prev) return prev
          if (shouldBackfillLatest) {
            return res.items.find((x) => x.status === 'succeeded' && x.imageUrl)?.imageUrl || ''
          }
          return ''
        })
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const hadUser = Boolean(useStudioStore.getState().user)
        resetLocalSessionState({ clearDraft: true })
        if (hadUser) {
          toast.error('登录已过期，请重新登录')
          setAuthModalTab('login')
          setAuthModalOpen(true)
        }
        return
      }
      if (err instanceof ApiError && err.status === 403) {
        historyPollFailCountRef.current = 6
        return
      }
      const liveNow = useStudioStore.getState()
      const hasActive = liveNow.history.some(
        (x) => x.status === 'processing' || x.status === 'queued'
      )
      if (liveNow.user && hasActive) {
        historyPollFailCountRef.current += 1
        if (historyPollFailCountRef.current === 3) {
          toast.info('网络连接不稳定，正在继续尝试同步生成进度')
        } else if (historyPollFailCountRef.current === 6) {
          toast.info('网络连续异常，已暂停自动轮询，切回页面后将自动恢复')
        }
      }
    }
    })().finally(() => {
      historyInFlightRef.current = null
    })
    historyInFlightRef.current = task
    return task
  }, [
    resetLocalSessionState,
    setAuthModalOpen,
    setAuthModalTab,
    setForegroundJobId,
    setGenerationError,
    setHistory,
    setPreviewUrl,
    setUser,
  ])

  const loadMoreHistory = useCallback(async (): Promise<boolean> => {
    const live = useStudioStore.getState()
    if (!live.user) return false
    const loadedCount = live.history.filter((x) => !sseActiveJobIdsRef.current.has(x.id)).length
    if (live.historyTotal > 0 && loadedCount >= live.historyTotal) return false
    try {
      const res = await fetchGenerationsApi(60, loadedCount)
      useStudioStore.getState().setHistoryTotal(res.total)
      if (res.items.length === 0) return false
      setHistory((prev) => {
        const existingIds = new Set(prev.map((x) => x.id))
        const appended = res.items.filter((x) => !existingIds.has(x.id))
        return appended.length > 0 ? [...prev, ...appended] : prev
      })
      return res.items.length > 0
    } catch {
      toast.error('加载更多作品失败，请稍后重试')
      return false
    }
  }, [setHistory])

  const refreshBootstrap = useCallback(async () => {
    if (bootstrapInFlightRef.current) return bootstrapInFlightRef.current
    const task = (async () => {
    lastBootstrapAtRef.current = Date.now()
    try {
      const prevUserId = useStudioStore.getState().user?.id ?? null
      const data = await fetchBootstrap()
      if (!data || !data.platform || !Array.isArray(data.providers)) {
        return
      }
      const nextUserId = data.user?.id ?? null
      if (prevUserId && prevUserId !== nextUserId) {
        resetLocalSessionState({ clearDraft: true })
      }
      setUser(data.user)
      setPlatform(data.platform)
      syncEffectiveSfwMode(data.platform, data.user)
      setProviders(data.providers)
      setWechatLogin(data.wechatLogin ?? DEFAULT_WECHAT_LOGIN_INFO)
      setProvidersLoaded(true)

      const validStyleIds = new Set(getEffectiveStyleCatalog(data.platform).map((s) => s.id))
      const isValidStyle = (id: string | undefined) => id === 'none' || (Boolean(id) && validStyleIds.has(id!))

      let hasSavedPrefs = false
      try {
        hasSavedPrefs = Boolean(localStorage.getItem(PREFS_KEY))
      } catch {
        hasSavedPrefs = false
      }

      if (!hasSavedPrefs) {
        if (isValidStyle(data.platform.defaultStylePreset)) {
          setStylePreset(data.platform.defaultStylePreset)
        }
        const firstReady = data.providers.find((p) => p.enabled && p.configured)
        if (firstReady) {
          setSelectedProvider(firstReady.providerId)
        }
      } else {
        const curStyle = useStudioStore.getState().stylePreset
        if (!isValidStyle(curStyle)) {
          setStylePreset(
            isValidStyle(data.platform.defaultStylePreset) ? data.platform.defaultStylePreset : 'none'
          )
        }
        // 如果当前选中的画师已下线或未配置，自动切换到可用画师
        const cur = useStudioStore.getState().selectedProvider
        const curMeta = data.providers.find((p) => p.providerId === cur)
        if (!curMeta || !curMeta.enabled || !curMeta.configured) {
          const fallback =
            data.providers.find((p) => p.enabled && p.configured) ||
            data.providers.find((p) => p.enabled)
          if (fallback) setSelectedProvider(fallback.providerId)
        }
      }

      const curPromptStyle = useStudioStore.getState().promptStylePreset
      if (curPromptStyle !== 'none' && !validStyleIds.has(curPromptStyle)) {
        setPromptStylePreset('none')
        setPromptStyleEnabled(false)
      }

      // 对每个画师已保存的模型档位与分辨率做有效性与回退校准
      const curState = useStudioStore.getState()
      const nextProfiles: Partial<Record<ImageProviderId, string>> = {}
      const nextResolutions: Record<string, StudioResolution> = {}
      for (const pInfo of data.providers) {
        const resolvedProfile = resolveActiveProviderProfile(
          pInfo,
          curState.selectedProfileByProvider[pInfo.providerId]
        )
        if (resolvedProfile) {
          nextProfiles[pInfo.providerId] = resolvedProfile.profileId
          for (const modelOpt of pInfo.models) {
            const res = resolveActiveProfileResolution(
              modelOpt,
              curState.selectedResolutionByProfile[modelOpt.profileId]
            )
            if (res) nextResolutions[modelOpt.profileId] = res
          }
        }
      }
      setSelectedProfileByProviderState(nextProfiles)
      setSelectedResolutionByProfileState(nextResolutions)

      if (data.user) {
        // 非阻塞并发拉取历史作品，避免首屏 bootstrapLoaded 多等一整个额外 RTT
        void refreshHistory()
      } else {
        setHistory([])
      }
    } catch {
      // ignore network blip on boot
    } finally {
      setBootstrapLoaded(true)
    }
    })().finally(() => {
      bootstrapInFlightRef.current = null
    })
    bootstrapInFlightRef.current = task
    return task
  }, [
    refreshHistory,
    resetLocalSessionState,
    setBootstrapLoaded,
    setHistory,
    setPlatform,
    setProviders,
    setProvidersLoaded,
    setSelectedProfileByProviderState,
    setSelectedProvider,
    setSelectedResolutionByProfileState,
    setPromptStyleEnabled,
    setPromptStylePreset,
    setStylePreset,
    setUser,
    setWechatLogin,
  ])

  const refreshBootstrapIfStale = useCallback(
    (maxAgeMs = 8000) => {
      if (Date.now() - lastBootstrapAtRef.current >= maxAgeMs) {
        void refreshBootstrap()
      }
    },
    [refreshBootstrap]
  )

  useEffect(() => {
    void refreshBootstrap()
  }, [refreshBootstrap])

  // 处理微信 OAuth 回调重定向回前端后的状态提示并清理 URL 参数
  const wxCallbackHandledRef = useRef(false)
  useEffect(() => {
    if (wxCallbackHandledRef.current || typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const wxStatus = url.searchParams.get('wx_status')
    if (!wxStatus) return
    wxCallbackHandledRef.current = true
    const wxCredits = Number(url.searchParams.get('wx_credits') || '0')
    const wxMessage = url.searchParams.get('wx_message') || ''
    url.searchParams.delete('wx_status')
    url.searchParams.delete('wx_credits')
    url.searchParams.delete('wx_message')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)

    const timer = window.setTimeout(() => {
      if (wxStatus === 'login') {
        toast.success('微信登录成功，欢迎回来')
      } else if (wxStatus === 'registered') {
        toast.success(
          wxCredits > 0
            ? `微信注册成功，已赠送 ${wxCredits} 积分`
            : '微信注册成功'
        )
      } else if (wxStatus === 'bound') {
        toast.success(
          wxCredits > 0
            ? `微信账号已成功绑定，获得首次绑定奖励 +${wxCredits} 积分`
            : '微信账号已成功绑定'
        )
        setAccountModalTab('security')
        setAccountModalOpen(true)
      } else if (wxStatus === 'cancelled') {
        toast.info(wxMessage || '已取消微信授权')
      } else if (wxStatus === 'error') {
        toast.error(wxMessage || '微信登录失败，请重试')
      }
    }, 80)

    return () => window.clearTimeout(timer)
  }, [setAccountModalOpen, setAccountModalTab])

  useEffect(() => {
    // 仅在切回标签页且数据已过期时静默刷新，避免任意窗口焦点切换触发频繁重拉与界面闪烁
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const now = Date.now()
      refreshBootstrapIfStale(60_000)
      if (
        useStudioStore.getState().user &&
        !isSubmittingRef.current &&
        now - lastHistoryAtRef.current >= 15_000
      ) {
        void refreshHistory()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshBootstrapIfStale, refreshHistory])

  // 本地草稿配方恢复（含未登录时上传的本地图片）
  useEffect(() => {
    let active = true
    idbRead<RecipeState>(RECIPE_KEY)
      .then((savedRecipe) => {
        if (!active) return
        if (savedRecipe) {
          const cleanRecipe = sanitizeHydratedRecipe(savedRecipe)
          if (cleanRecipe.pose?.useDepth !== undefined) {
            setPoseDepthModeState(Boolean(cleanRecipe.pose.useDepth))
          }
          setRecipe(cleanRecipe)
        }
        setIdbHydrated(true)
      })
      .catch(() => {
        if (active) setIdbHydrated(true)
      })
    return () => {
      active = false
    }
  }, [setIdbHydrated, setPoseDepthModeState, setRecipe])

  // 通过 Zustand 订阅 + 防抖落盘草稿配方与偏好，避免每次按键同步阻塞主线程
  useEffect(() => {
    let recipeTimer: number | null = null
    let prefsTimer: number | null = null
    let recipeDirty = false
    let prefsDirty = false

    const flushRecipe = () => {
      if (recipeTimer !== null) {
        window.clearTimeout(recipeTimer)
        recipeTimer = null
      }
      if (!recipeDirty) return
      const s = useStudioStore.getState()
      if (!s.idbHydrated) return
      recipeDirty = false
      void idbWrite(RECIPE_KEY, s.recipe).catch(() => {})
      try {
        localStorage.setItem(RECIPE_KEY, JSON.stringify(recipeBackup(s.recipe)))
      } catch {}
    }

    const flushPrefs = () => {
      if (prefsTimer !== null) {
        window.clearTimeout(prefsTimer)
        prefsTimer = null
      }
      if (!prefsDirty) return
      prefsDirty = false
      const s = useStudioStore.getState()
      try {
        localStorage.setItem(
          PREFS_KEY,
          JSON.stringify({
            studioMode: s.studioMode,
            userPrompt: s.userPrompt,
            selectedProvider: s.selectedProvider,
            selectedProfileByProvider: s.selectedProfileByProvider,
            selectedResolutionByProfile: s.selectedResolutionByProfile,
            stylePreset: s.stylePreset,
            activeCustomStyleCard: s.activeCustomStyleCard,
            activeCameraCard: s.activeCameraCard,
            allowFaceStyleShift: s.allowFaceStyleShift,
            poseAdaptOverride: s.poseAdaptOverride,
            aspectRatio: s.aspectRatio,
            poseFrontOnly: s.poseFrontOnly,
            sceneNote: s.sceneNote,
          })
        )
      } catch {}
    }

    const unsubscribe = useStudioStore.subscribe((state, prev) => {
      if (state.idbHydrated && (state.recipe !== prev.recipe || !prev.idbHydrated)) {
        recipeDirty = true
        if (recipeTimer !== null) window.clearTimeout(recipeTimer)
        recipeTimer = window.setTimeout(flushRecipe, 260)
      }
      if (
        state.studioMode !== prev.studioMode ||
        state.userPrompt !== prev.userPrompt ||
        state.selectedProvider !== prev.selectedProvider ||
        state.selectedProfileByProvider !== prev.selectedProfileByProvider ||
        state.selectedResolutionByProfile !== prev.selectedResolutionByProfile ||
        state.stylePreset !== prev.stylePreset ||
        state.activeCustomStyleCard !== prev.activeCustomStyleCard ||
        state.activeCameraCard !== prev.activeCameraCard ||
        state.allowFaceStyleShift !== prev.allowFaceStyleShift ||
        state.poseAdaptOverride !== prev.poseAdaptOverride ||
        state.aspectRatio !== prev.aspectRatio ||
        state.poseFrontOnly !== prev.poseFrontOnly ||
        state.sceneNote !== prev.sceneNote
      ) {
        prefsDirty = true
        if (prefsTimer !== null) window.clearTimeout(prefsTimer)
        prefsTimer = window.setTimeout(flushPrefs, 320)
      }
    })

    const onPageHide = () => {
      flushRecipe()
      flushPrefs()
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', onPageHide)
      flushRecipe()
      flushPrefs()
    }
  }, [])

  // 轮询未完成的云端任务（queued 排队位次/晋升 + processing 后台或重连任务）；标签页隐藏时暂停轮询
  useEffect(() => {
    if (!activeUserId || !hasActiveCloudJobs) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return
      if (historyPollFailCountRef.current >= 6) return
      void refreshHistory()
    }, 2500)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        historyPollFailCountRef.current = 0
        void refreshHistory()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [activeUserId, hasActiveCloudJobs, refreshHistory])

  useEffect(() => {
    const streams = activeStreamsRef.current
    return () => {
      for (const ctrl of streams.values()) {
        ctrl.abort()
      }
      streams.clear()
    }
  }, [])

  const openAuthModal = useCallback(
    (tab: AuthModalTab = 'login') => {
      const wasOpen = useStudioStore.getState().authModalOpen
      setAuthModalTab(tab)
      setAuthModalOpen(true)
      if (!wasOpen) refreshBootstrapIfStale(0)
    },
    [refreshBootstrapIfStale, setAuthModalOpen, setAuthModalTab]
  )
  const closeAuthModal = useCallback(() => setAuthModalOpen(false), [setAuthModalOpen])
  const openAccountModal = useCallback(
    (tab: AccountModalTab = 'overview') => {
      setAccountModalTab(tab)
      setAccountModalOpen(true)
    },
    [setAccountModalOpen, setAccountModalTab]
  )
  const closeAccountModal = useCallback(() => setAccountModalOpen(false), [setAccountModalOpen])

  const login = useCallback(
    async (account: string, password: string) => {
      const res = await loginApi({ account, password })
      clearUserScopedQueryCaches()
      setUser(res.user)
      setAuthModalOpen(false)
      await refreshHistory()
      return res.user
    },
    [clearUserScopedQueryCaches, refreshHistory, setAuthModalOpen, setUser]
  )

  const register = useCallback(
    async (payload: {
      username: string
      email?: string
      displayName?: string
      password: string
      inviteCode?: string
    }) => {
      const res = await registerApi(payload)
      clearUserScopedQueryCaches()
      setUser(res.user)
      setAuthModalOpen(false)
      await refreshHistory()
      return res.user
    },
    [clearUserScopedQueryCaches, refreshHistory, setAuthModalOpen, setUser]
  )

  const logout = useCallback(async () => {
    await logoutApi()
    resetLocalSessionState({ clearDraft: true })
    await refreshBootstrap()
  }, [refreshBootstrap, resetLocalSessionState])

  const unbindWechat = useCallback(async () => {
    const res = await unbindWechatApi()
    setUser(res.user)
    return res.user
  }, [setUser])

  const redeemCode = useCallback(
    async (code: string) => {
      const res = await redeemCodeApi(code)
      setUser((prev) => (prev ? { ...prev, creditBalance: res.creditBalance } : prev))
      return res
    },
    [setUser]
  )

  const setPortrait = useCallback(
    (portrait: PortraitItem | null) => {
      setRecipe((r) => ({ ...r, portrait }))
      if (portrait) dismissPreview()
    },
    [dismissPreview, setRecipe]
  )
  const setCostume = useCallback(
    (costume: CostumeItem | null) => {
      setRecipe((r) => ({ ...r, costume }))
      if (costume) dismissPreview()
    },
    [dismissPreview, setRecipe]
  )
  const setPose = useCallback(
    (pose: PoseItem | null) => {
      setRecipe((r) => ({ ...r, pose }))
      if (pose) dismissPreview()
    },
    [dismissPreview, setRecipe]
  )
  const applyRecipe = useCallback(
    (next: RecipeState) => {
      dismissPreview()
      setRecipe({
        portrait: next.portrait ?? null,
        costume: next.costume ?? null,
        pose: next.pose ?? null,
        extraImages: next.extraImages ? [...next.extraImages] : [],
      })
    },
    [dismissPreview, setRecipe]
  )

  const setPoseDepthMode = useCallback(
    (val: boolean) => {
      setPoseDepthModeState(val)
      setRecipe((r) => {
        if (!r.pose || !hasPoseDepthMap(r.pose) || Boolean(r.pose.useDepth) === val) return r
        return { ...r, pose: { ...r.pose, useDepth: val } }
      })
    },
    [setPoseDepthModeState, setRecipe]
  )

  const toggleRecipePoseDepth = useCallback(() => {
    const live = useStudioStore.getState()
    if (live.recipe.pose && !hasPoseDepthMap(live.recipe.pose)) {
      toast.info('当前姿势图不提供深度图视图')
      return
    }
    const next = !(live.recipe.pose?.useDepth ?? live.poseDepthMode)
    setPoseDepthMode(next)
    toast.success(next ? '已切换姿势图为：深度图' : '已切换姿势图为：原图')
  }, [setPoseDepthMode])

  const togglePortrait = useCallback(
    (item: PortraitItem) => {
      const current = useStudioStore.getState().recipe.portrait
      const remove = current?.id === item.id
      setRecipe((r) => ({ ...r, portrait: remove ? null : item }))
      if (!remove) dismissPreview()
      toast.success(remove ? '已移除人像' : `已选人像：${item.发型名称}`)
    },
    [dismissPreview, setRecipe]
  )
  const toggleCostume = useCallback(
    (item: CostumeItem) => {
      const current = useStudioStore.getState().recipe.costume
      const remove =
        current?.id === item.id &&
        (current.selectedView || 'front') === (item.selectedView || 'front')
      setRecipe((r) => ({ ...r, costume: remove ? null : item }))
      if (!remove) dismissPreview()
      toast.success(remove ? '已移除服装' : `已选服装：${item.服装名称}`)
    },
    [dismissPreview, setRecipe]
  )
  const togglePose = useCallback(
    (item: PoseItem) => {
      const live = useStudioStore.getState()
      const useDepth = hasPoseDepthMap(item) ? (item.useDepth ?? live.poseDepthMode) : false
      const remove = live.recipe.pose?.id === item.id && Boolean(live.recipe.pose?.useDepth) === useDepth
      setRecipe((r) => ({ ...r, pose: remove ? null : { ...item, useDepth } }))
      if (!remove) dismissPreview()
      toast.success(remove ? '已移除姿势' : `已选姿势：${item.姿势名称}（${item.角度}${useDepth ? ' · 深度图' : ''}）`)
    },
    [dismissPreview, setRecipe]
  )

  const addExtraImage = useCallback(
    (item: { name: string; url: string; r2Key?: string; silent?: boolean }) => {
      dismissPreview()
      const newImg: ExtraReferenceImage = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: item.name || '附加参考',
        url: item.url,
        r2Key: item.r2Key,
      }
      setRecipe((r) => {
        const list = r.extraImages || []
        const exists = list.some((x) => x.url === item.url)
        return {
          ...r,
          extraImages: exists
            ? list.map((x) => (x.url === item.url ? { ...x, name: newImg.name, r2Key: item.r2Key ?? x.r2Key } : x))
            : [...list, newImg],
        }
      })
      if (!item.silent) toast.success('已添加附加参考图')
    },
    [dismissPreview, setRecipe]
  )

  const removeExtraImage = useCallback(
    (id: string) => {
      setRecipe((r) => ({
        ...r,
        extraImages: (r.extraImages || []).filter((x) => x.id !== id),
      }))
    },
    [setRecipe]
  )

  const updateExtraImageName = useCallback(
    (id: string, name: string) => {
      setRecipe((r) => ({
        ...r,
        extraImages: (r.extraImages || []).map((x) => (x.id === id ? { ...x, name } : x)),
      }))
    },
    [setRecipe]
  )

  const reorderExtraImages = useCallback(
    (activeId: string, overId: string) => {
      if (activeId === overId) return
      setRecipe((r) => {
        const list = r.extraImages || []
        const oldIdx = list.findIndex((x) => x.id === activeId)
        const newIdx = list.findIndex((x) => x.id === overId)
        if (oldIdx < 0 || newIdx < 0) return r
        return { ...r, extraImages: arrayMove(list, oldIdx, newIdx) }
      })
    },
    [setRecipe]
  )

  const clearRecipe = useCallback(
    (options?: { silent?: boolean }) => {
      const snapshot = useStudioStore.getState().recipe
      const hasContent = Boolean(
        snapshot.portrait ||
          snapshot.costume ||
          snapshot.pose ||
          (snapshot.extraImages?.length ?? 0) > 0
      )
      if (!hasContent) {
        if (!options?.silent) toast.info('参考组合已是空的')
        return
      }
      setRecipe({ portrait: null, costume: null, pose: null, extraImages: [] })
      if (!options?.silent) {
        toast.info('已清空参考组合', {
          duration: 4000,
          action: {
            label: '撤销',
            onClick: () => {
              setRecipe(snapshot)
            },
          },
        })
      }
    },
    [setRecipe]
  )

  const removeRecipeAssetByUrl = useCallback(
    (url: string, assetId?: string) => {
      const targetPrivId = assetId ? `priv_${assetId}` : ''
      const matchesSlot = (item: { id?: string; 原图?: string; 缩略图?: string } | null) =>
        Boolean(
          item &&
            ((targetPrivId && item.id === targetPrivId) ||
              (url && (item.原图 === url || item.缩略图 === url)))
        )
      setRecipe((prev) => {
        const nextPortrait = matchesSlot(prev.portrait) ? null : prev.portrait
        const nextCostume = matchesSlot(prev.costume) ? null : prev.costume
        const nextPose = matchesSlot(prev.pose) ? null : prev.pose
        const nextExtras = (prev.extraImages || []).filter(
          (img) => img.url !== url && (!targetPrivId || img.id !== targetPrivId)
        )
        if (
          nextPortrait === prev.portrait &&
          nextCostume === prev.costume &&
          nextPose === prev.pose &&
          nextExtras.length === (prev.extraImages || []).length
        ) {
          return prev
        }
        return {
          portrait: nextPortrait,
          costume: nextCostume,
          pose: nextPose,
          extraImages: nextExtras,
        }
      })
    },
    [setRecipe]
  )

  const randomizeRecipe = useCallback(
    (pools: {
      portraits?: PortraitItem[]
      costumes?: CostumeItem[]
      poses?: PoseItem[]
    }) => {
      const live = useStudioStore.getState()
      const snapshot = {
        ...live.recipe,
        extraImages: [...(live.recipe.extraImages || [])],
      }
      const hadExisting = Boolean(snapshot.portrait || snapshot.costume || snapshot.pose)
      const allPoses = pools.poses || []
      const frontPosePool = live.poseFrontOnly
        ? allPoses.filter((p) => p.角度 === '正面')
        : allPoses
      const posePool = frontPosePool.length ? frontPosePool : allPoses
      const costumePool = pools.costumes || []
      const portraitPool = pools.portraits || []

      dismissPreview()
      setRecipe((prev) => ({
        ...prev,
        portrait: portraitPool.length
          ? portraitPool[Math.floor(Math.random() * portraitPool.length)]
          : prev.portrait,
        costume: costumePool.length
          ? costumePool[Math.floor(Math.random() * costumePool.length)]
          : prev.costume,
        pose: (() => {
          if (!posePool.length) return prev.pose
          const picked = posePool[Math.floor(Math.random() * posePool.length)]
          return { ...picked, useDepth: hasPoseDepthMap(picked) ? live.poseDepthMode : false }
        })(),
      }))
      if (hadExisting) {
        toast.success('已随机抽取一组参考素材', {
          duration: 5000,
          action: {
            label: '撤销',
            onClick: () => {
              setRecipe(snapshot)
            },
          },
        })
      } else {
        toast.success('已随机抽取一组参考素材')
      }
    },
    [setRecipe]
  )

  const randomizeSlot = useCallback(
    (
      slot: ReferenceSlot,
      scope: RandomScope,
      pools: ReferencePools,
      expectedId?: string | null
    ) => {
      const live = useStudioStore.getState()
      const current = {
        recipe: live.recipe,
        poseDepthMode: live.poseDepthMode,
        poseFrontOnly: live.poseFrontOnly,
      }
      if (expectedId !== undefined && (current.recipe[slot]?.id ?? null) !== expectedId) {
        toast.info('参考已更改，本次换样已取消')
        return
      }
      const next = randomSlot(
        current.recipe,
        slot,
        scope,
        pools,
        current.poseDepthMode,
        current.poseFrontOnly
      )
      if (!next) {
        if (scope === 'similar' && current.recipe[slot]?.source === 'upload') {
          toast.info('当前为本地上传参考，请点击“换其他”从素材库抽取')
        } else {
          toast.info(scope === 'similar' ? '没有其他同类素材，可点击“换其他”试试' : '没有其他可用素材')
        }
        return
      }
      dismissPreview()
      setRecipe((previous) => ({ ...previous, [slot]: next[slot] }))
      const slotLabel = { portrait: '人像', costume: '服装', pose: '姿势' }[slot]
      toast.success(
        `已为${slotLabel}${scope === 'similar' ? '换同类' : '换其他'}参考，其他槽位保持不变`
      )
    },
    [setRecipe]
  )

  const pruneHistoryIds = useCallback(
    (deletedIds: Set<string>) => {
      if (deletedIds.size === 0) return
      const live = useStudioStore.getState()
      const removedItems = live.history.filter((x) => deletedIds.has(x.id))
      if (removedItems.length === 0) return
      const next = live.history.filter((x) => !deletedIds.has(x.id))
      setHistory(next)
      live.setHistoryTotal(Math.max(0, live.historyTotal - removedItems.length))
      if (live.historyStats) {
        const succeededRemoved = removedItems.filter((x) => x.status === 'succeeded').length
        const now = new Date()
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime()
        const todayRemoved = removedItems.filter(
          (x) => x.status === 'succeeded' && x.createdAt >= todayStart
        ).length
        const monthRemoved = removedItems.filter(
          (x) => x.status === 'succeeded' && x.createdAt >= monthStart
        ).length
        live.setHistoryStats({
          ...live.historyStats,
          totalSucceeded: Math.max(0, live.historyStats.totalSucceeded - succeededRemoved),
          monthSucceeded: Math.max(0, live.historyStats.monthSucceeded - monthRemoved),
          todaySucceeded: Math.max(0, live.historyStats.todaySucceeded - todayRemoved),
        })
      }
      setPreviewUrl((prev) => {
        const removedActive = removedItems.some((x) => x.imageUrl === prev)
        if (removedActive) {
          return next.find((x) => x.status === 'succeeded' && x.imageUrl)?.imageUrl || ''
        }
        return prev
      })
    },
    [setHistory, setPreviewUrl]
  )

  const removeHistoryItem = useCallback(
    async (id: string) => {
      try {
        await deleteGenerationApi(id)
        pruneHistoryIds(new Set([id]))
        toast.success('已删除该条生成记录')
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '删除失败')
      }
    },
    [pruneHistoryIds]
  )

  const removeHistoryItems = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return
      const deleted = new Set<string>()
      let failCount = 0
      for (const id of ids) {
        try {
          await deleteGenerationApi(id)
          deleted.add(id)
        } catch {
          failCount += 1
        }
      }
      pruneHistoryIds(deleted)
      if (deleted.size > 0 && failCount === 0) {
        toast.success(`已批量删除 ${deleted.size} 条记录`)
      } else if (deleted.size > 0) {
        toast.info(`已删除 ${deleted.size} 条记录，另有 ${failCount} 条删除失败`)
      } else {
        toast.error('批量删除失败，请稍后重试')
      }
    },
    [pruneHistoryIds]
  )

  const ensureRecipeImagesUploaded = useCallback(
    async (currentRecipe: RecipeState): Promise<RecipeState> => {
      const next = structuredClone(currentRecipe)
      let changed = false
      const needsUpload =
        (next.portrait?.source === 'upload' && !next.portrait.r2Key && next.portrait.原图.startsWith('data:')) ||
        (next.costume?.source === 'upload' && !next.costume.r2Key && next.costume.原图.startsWith('data:')) ||
        (next.pose?.source === 'upload' && !next.pose.r2Key && next.pose.原图.startsWith('data:')) ||
        (next.extraImages || []).some((extra) => !extra.r2Key && extra.url.startsWith('data:'))
      if (!needsUpload) return next
      const { dataUrlToBlob, compressReferenceBlob } = await import('@/services/aiGenerator')
      const uploadTasks: Promise<void>[] = []

      if (next.portrait?.source === 'upload' && !next.portrait.r2Key && next.portrait.原图.startsWith('data:')) {
        const portrait = next.portrait
        uploadTasks.push(
          (async () => {
            const compressed = await compressReferenceBlob(
              dataUrlToBlob(portrait.原图),
              `${portrait.发型名称 || 'portrait'}.jpg`
            )
            const uploaded = await uploadReferenceFileApi({
              file: compressed.file,
              filename: compressed.filename,
              purpose: 'portrait',
              width: portrait.宽 || compressed.width,
              height: portrait.高 || compressed.height,
            })
            portrait.r2Key = uploaded.r2Key
            portrait.原图 = uploaded.url
            portrait.缩略图 = uploaded.url
            changed = true
          })()
        )
      }

      if (next.costume?.source === 'upload' && !next.costume.r2Key && next.costume.原图.startsWith('data:')) {
        const costume = next.costume
        uploadTasks.push(
          (async () => {
            const compressed = await compressReferenceBlob(
              dataUrlToBlob(costume.原图),
              `${costume.服装名称 || 'costume'}.jpg`
            )
            const uploaded = await uploadReferenceFileApi({
              file: compressed.file,
              filename: compressed.filename,
              purpose: 'costume',
            })
            costume.r2Key = uploaded.r2Key
            costume.原图 = uploaded.url
            costume.预览图 = uploaded.url
            costume.缩略图 = uploaded.url
            changed = true
          })()
        )
      }

      if (next.pose?.source === 'upload' && !next.pose.r2Key && next.pose.原图.startsWith('data:')) {
        const pose = next.pose
        uploadTasks.push(
          (async () => {
            const compressed = await compressReferenceBlob(
              dataUrlToBlob(pose.原图),
              `${pose.姿势名称 || 'pose'}.jpg`
            )
            const uploaded = await uploadReferenceFileApi({
              file: compressed.file,
              filename: compressed.filename,
              purpose: 'pose',
            })
            pose.r2Key = uploaded.r2Key
            pose.原图 = uploaded.url
            pose.缩略图 = uploaded.url
            changed = true
          })()
        )
      }

      for (const extra of next.extraImages || []) {
        if (!extra.r2Key && extra.url.startsWith('data:')) {
          uploadTasks.push(
            (async () => {
              const compressed = await compressReferenceBlob(
                dataUrlToBlob(extra.url),
                `${extra.name || 'extra'}.jpg`
              )
              const uploaded = await uploadReferenceFileApi({
                file: compressed.file,
                filename: compressed.filename,
                purpose: 'extra',
              })
              extra.r2Key = uploaded.r2Key
              extra.url = uploaded.url
              changed = true
            })()
          )
        }
      }

      if (uploadTasks.length > 0) {
        await Promise.all(uploadTasks)
      }

      if (changed) {
        const curr = useStudioStore.getState().recipe
        const uploadedExtrasById = new Map(
          (next.extraImages || []).map((item) => [item.id, item] as const)
        )
        setRecipe({
          ...curr,
          portrait:
            curr.portrait &&
            next.portrait &&
            curr.portrait.原图 === currentRecipe.portrait?.原图
              ? next.portrait
              : curr.portrait,
          costume:
            curr.costume &&
            next.costume &&
            curr.costume.原图 === currentRecipe.costume?.原图
              ? next.costume
              : curr.costume,
          pose:
            curr.pose &&
            next.pose &&
            curr.pose.原图 === currentRecipe.pose?.原图
              ? next.pose
              : curr.pose,
          extraImages: (curr.extraImages || []).map((item) => {
            const uploaded = uploadedExtrasById.get(item.id)
            return uploaded && !item.r2Key && item.url.startsWith('data:') ? uploaded : item
          }),
        })
      }
      return next
    },
    [setRecipe]
  )

  // 登录后自动将游客期间本地暂存的 data: 参考图同步至云端 R2
  useEffect(() => {
    if (!activeUserId || !idbHydrated) return
    const liveRecipe = useStudioStore.getState().recipe
    const hasPendingDataUrl = Boolean(
      (liveRecipe.portrait?.source === 'upload' &&
        !liveRecipe.portrait.r2Key &&
        liveRecipe.portrait.原图.startsWith('data:')) ||
        (liveRecipe.costume?.source === 'upload' &&
          !liveRecipe.costume.r2Key &&
          liveRecipe.costume.原图.startsWith('data:')) ||
        (liveRecipe.pose?.source === 'upload' &&
          !liveRecipe.pose.r2Key &&
          liveRecipe.pose.原图.startsWith('data:')) ||
        (liveRecipe.extraImages || []).some((img) => !img.r2Key && img.url.startsWith('data:'))
    )
    if (!hasPendingDataUrl) return
    void ensureRecipeImagesUploaded(liveRecipe).catch(() => {})
  }, [activeUserId, idbHydrated, ensureRecipeImagesUploaded])

  const sendForegroundToBackground = useCallback(() => {
    bootPreviewInitializedRef.current = true
    setForegroundJobId(null)
    setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
    setGenerationError('')
  }, [setForegroundJobId, setGenerationError, setPreviewUrl])

  const focusJobInMonitor = useCallback(
    (jobId: string) => {
      bootPreviewInitializedRef.current = true
      setGenerationError('')
      setForegroundJobId(jobId)
    },
    [setForegroundJobId, setGenerationError]
  )

  const cancelQueuedJob = useCallback(
    async (jobId: string): Promise<boolean> => {
      if (useStudioStore.getState().cancellingJobIds[jobId]) return false
      setCancellingJobId(jobId, true)
      try {
        const res = await cancelQueuedGenerationApi(jobId)
        prevActiveStatusRef.current.delete(jobId)
        sseActiveJobIdsRef.current.delete(jobId)
        sseLiveProgressRef.current.delete(jobId)
        setUser((prev) => (prev ? { ...prev, creditBalance: res.creditBalance } : prev))
        if (res.job) {
          setHistory((prev) => prev.map((x) => (x.id === jobId ? res.job! : x)))
        }
        if (useStudioStore.getState().foregroundJobId === jobId) {
          bootPreviewInitializedRef.current = true
          setForegroundJobId(null)
          setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
          setGenerationError('')
        }
        toast.success(
          res.refunded > 0
            ? `已取消排队，已全额退还 ${res.refunded} 积分`
            : '已取消排队任务'
        )
        return true
      } catch (e) {
        const msg = e instanceof Error ? e.message : '取消排队失败，请刷新状态'
        toast.error(msg)
        void refreshHistory()
        return false
      } finally {
        setCancellingJobId(jobId, false)
      }
    },
    [refreshHistory, setCancellingJobId, setForegroundJobId, setGenerationError, setHistory, setPreviewUrl, setUser]
  )

  const cancelGeneration = useCallback(() => {
    bootPreviewInitializedRef.current = true
    setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
    setGenerationError('')
    const controller = pendingSubmitAbortRef.current
    if (!controller) return
    controller.abort()
  }, [setGenerationError, setPreviewUrl])

  const runGenerationTask = useCallback(
    async (params: {
      providerId: ImageProviderId
      activeProfile: ProviderModelPublicInfo | null
      activeResolution: StudioResolution | null
      activeCost: number
      stylePreset: string
      allowFaceStyleShift: boolean
      allowPoseStyleShift: boolean
      aspectRatio: GenerationAspectRatio
      sceneNote: string
      cameraDirective?: string
      customStyleDirective?: string
      recipe: RecipeState
      castRefs?: Array<{ characterId: string; itemId?: string | null }>
      providerMeta: ProviderPublicInfo
      mode: 'regular' | 'text_fallback' | 'prompt'
      userPrompt?: string
      remixGalleryItemId?: string
      localEdit?: LocalEditPayload
      transparentBackground?: boolean
      batchCount?: 1 | 2 | 4
    }) => {
      const isTextFallback = params.mode === 'text_fallback'
      const isPromptMode = params.mode === 'prompt'
      const isLocalEdit = Boolean(params.localEdit)
      const batchCount: 1 | 2 | 4 =
        isLocalEdit || !params.batchCount ? 1 : params.batchCount === 4 ? 4 : params.batchCount === 2 ? 2 : 1
      const clientStartedAt = Date.now()
      const localToken = crypto.randomUUID()
      let maxPercent = isTextFallback ? 8 : 5
      let activeJobId: string | null = null
      let latestPartialImageUrl: string | undefined
      let uploadedRecipe = params.recipe

      const controller = new AbortController()
      activeStreamsRef.current.set(localToken, controller)
      pendingSubmitTokenRef.current = localToken
      pendingSubmitAbortRef.current = controller

      isSubmittingRef.current = true
      bootPreviewInitializedRef.current = true
      prevPreviewBeforeSubmitRef.current = useStudioStore.getState().previewUrl || ''
      setIsSubmitting(true)
      setSubmittingMeta(params.providerId, params.activeProfile?.profileId ?? null)
      setGenerationError('')
      setSubmittingProgress(
        isTextFallback
          ? {
              stage: 'transcribing_refs',
              message: '正在将参考图转为文字描述…',
              startedAt: clientStartedAt,
              stageStartedAt: clientStartedAt,
              percent: 8,
            }
          : isPromptMode
            ? {
                stage: 'deducted',
                message: '正在提交文生图创作任务…',
                startedAt: clientStartedAt,
                stageStartedAt: clientStartedAt,
                percent: 10,
              }
            : {
                stage: 'uploading',
                message: '正在准备参考素材…',
                startedAt: clientStartedAt,
                stageStartedAt: clientStartedAt,
                percent: 5,
              }
      )

      const releaseSubmitSlotIfOwner = () => {
        if (pendingSubmitTokenRef.current !== localToken) return
        pendingSubmitTokenRef.current = null
        pendingSubmitAbortRef.current = null
        isSubmittingRef.current = false
        setIsSubmitting(false)
        setSubmittingMeta(null, null)
        setSubmittingProgress(null)
      }

      const summaryFallback = isLocalEdit
        ? `局部重绘 · ${(params.userPrompt || '').replace(/\s+/g, ' ').slice(0, 40)}`
        : isPromptMode
          ? `文生图 · ${(params.userPrompt || '').replace(/\s+/g, ' ').slice(0, 40)}`
          : [
              params.recipe.pose?.姿势名称,
              params.recipe.costume?.服装名称,
              params.recipe.portrait?.发型名称,
            ]
              .filter(Boolean)
              .join(' + ') || '自定义合成'

      const batchTracker =
        batchCount > 1
          ? { total: batchCount, succeeded: 0, failed: 0, queued: 0, settledToastShown: false }
          : null

      const notifyBatchSettledIfDone = () => {
        if (!batchTracker || batchTracker.settledToastShown) return
        if (batchTracker.succeeded + batchTracker.failed + batchTracker.queued < batchTracker.total) return
        batchTracker.settledToastShown = true
        if (batchTracker.queued > 0) {
          toast.info(
            `连抽已提交：${batchTracker.succeeded} 张已完成，${batchTracker.queued} 张云端排队中`
          )
        } else if (batchTracker.failed === 0) {
          toast.success(`连抽完成：共生成 ${batchTracker.succeeded} 张，可在底部胶片条切换选优`)
        } else if (batchTracker.succeeded > 0) {
          toast.info(
            `连抽完成：成功 ${batchTracker.succeeded} 张，失败 ${batchTracker.failed} 张（失败部分已自动退还积分）`
          )
        }
      }

      try {
        // 先让出 1 帧给浏览器完成点击反馈与精灵起飞首帧绘制，避免同步画布拼图/编码卡住点击瞬间
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
        }
        uploadedRecipe = isLocalEdit
          ? params.recipe
          : isPromptMode
            ? await ensureRecipeImagesUploaded({
                portrait: null,
                costume: null,
                pose: null,
                extraImages: params.recipe.extraImages || [],
              })
            : await ensureRecipeImagesUploaded(params.recipe)

        const refImageCount =
          (uploadedRecipe.pose ? 1 : 0) +
          (uploadedRecipe.costume ? 1 : 0) +
          (uploadedRecipe.portrait ? 1 : 0) +
          (uploadedRecipe.extraImages?.length || 0)

        let stitchedR2Key: string | undefined
        const hasCastRefs = Boolean(params.castRefs && params.castRefs.length > 0)
        const livePlatform = useStudioStore.getState().platform
        const stitchedThreshold = params.activeProfile?.stitchedAboveRefCount
        const needsStitchedForCount = Boolean(
          refImageCount >= 2 &&
            (params.activeProfile?.needsStitchedSheet ||
              (typeof stitchedThreshold === 'number' && refImageCount > stitchedThreshold))
        )
        if (
          !isLocalEdit &&
          !isTextFallback &&
          !hasCastRefs &&
          refImageCount >= 2 &&
          (livePlatform.sendStitchedSheet || needsStitchedForCount)
        ) {
          const { dataUrlToBlob, stitchRecipeCanvas } = await import('@/services/aiGenerator')
          const stitchMax = params.activeProfile?.maxInputSize
          const stitchedDataUrl = await stitchRecipeCanvas(uploadedRecipe, {
            sanitizeForCloud: true,
            ...(stitchMax ? { maxWidth: stitchMax.width, maxHeight: stitchMax.height } : {}),
          })
          const stitchedRes = await uploadReferenceFileApi({
            file: dataUrlToBlob(stitchedDataUrl),
            filename: 'stitched.jpg',
            purpose: 'stitched',
          })
          stitchedR2Key = stitchedRes.r2Key
        }

        if (controller.signal.aborted) {
          releaseSubmitSlotIfOwner()
          bootPreviewInitializedRef.current = true
          setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
          setGenerationError('')
          toast.info('已取消生成请求')
          return
        }

        const pendingSummary = isPromptMode
          ? summaryFallback
          : [
              uploadedRecipe.pose?.姿势名称,
              uploadedRecipe.costume?.服装名称,
              uploadedRecipe.portrait?.发型名称,
            ]
              .filter(Boolean)
              .join(' + ') || summaryFallback

        const basePayload = {
          generationMode: (isPromptMode ? 'prompt' : 'recipe') as StudioGenerationMode,
          ...(params.localEdit ? { localEdit: params.localEdit } : {}),
          ...(isPromptMode && params.userPrompt ? { userPrompt: params.userPrompt } : {}),
          ...(params.remixGalleryItemId ? { remixGalleryItemId: params.remixGalleryItemId } : {}),
          provider: params.providerId,
          modelProfileId: params.activeProfile?.profileId,
          resolution: params.activeResolution ?? undefined,
          stylePreset: params.stylePreset,
          allowFaceStyleShift: params.allowFaceStyleShift,
          allowPoseStyleShift: params.allowPoseStyleShift,
          aspectRatio: params.aspectRatio,
          sceneNote: params.sceneNote,
          ...(params.cameraDirective ? { cameraDirective: params.cameraDirective } : {}),
          ...(params.customStyleDirective ? { customStyleDirective: params.customStyleDirective } : {}),
          recipe: uploadedRecipe,
          ...(params.castRefs && params.castRefs.length > 0 ? { castRefs: params.castRefs } : {}),
          ...(stitchedR2Key ? { stitchedR2Key } : {}),
          ...(isTextFallback ? { textFallbackOnly: true } : {}),
          ...(params.transparentBackground ? { transparentBackground: true } : {}),
        }

        const launchBatchSibling = (siblingIdx: number) => {
          const siblingStartedAt = Date.now()
          let siblingJobId: string | null = null
          let siblingMaxPercent = 10
          void (async () => {
            if (siblingIdx > 0) {
              await new Promise<void>((resolve) => setTimeout(resolve, siblingIdx * 140))
            }
            if (controller.signal.aborted) return
            try {
              const sibResult = await startGenerationStreamApi(
                {
                  ...basePayload,
                  idempotencyKey: crypto.randomUUID(),
                },
                {
                  signal: controller.signal,
                  onProgress: (p) => {
                    if (controller.signal.aborted) return
                    siblingMaxPercent = Math.max(
                      siblingMaxPercent,
                      typeof p.percent === 'number' ? p.percent : siblingMaxPercent
                    )
                    const normalized: StreamGenerationProgress = {
                      ...p,
                      startedAt: siblingStartedAt,
                      stageStartedAt: p.stageStartedAt ?? Date.now(),
                      percent: siblingMaxPercent,
                    }
                    if (typeof normalized.creditBalance === 'number') {
                      const nextBal = normalized.creditBalance
                      setUser((prev) => (prev ? { ...prev, creditBalance: nextBal } : prev))
                    }
                    if (!normalized.jobId) return
                    siblingJobId = normalized.jobId
                    sseActiveJobIdsRef.current.add(normalized.jobId)
                    sseLiveProgressRef.current.set(normalized.jobId, normalized)
                    prevActiveStatusRef.current.set(normalized.jobId, 'processing')
                    setHistory((prev) => {
                      const idx = prev.findIndex((item) => item.id === normalized.jobId)
                      if (idx >= 0) {
                        const next = [...prev]
                        next[idx] = { ...next[idx], liveProgress: normalized }
                        return next
                      }
                      const placeholder: GenerationHistoryItem = {
                        id: normalized.jobId!,
                        createdAt: siblingStartedAt,
                        startedAt: siblingStartedAt,
                        status: 'processing',
                        creditsCost: params.activeCost,
                        creditsRefunded: 0,
                        provider: params.providerId,
                        profileId: params.activeProfile?.profileId ?? null,
                        profileName: params.activeProfile?.displayName ?? null,
                        resolution: params.activeResolution,
                        model: params.activeProfile?.displayName || '默认画笔',
                        prompt: '',
                        aspectRatio: params.aspectRatio,
                        stylePreset: params.stylePreset,
                        imageUrl: '',
                        recipeSummary: pendingSummary,
                        liveProgress: normalized,
                      }
                      return [placeholder, ...prev]
                    })
                  },
                }
              )

              if (controller.signal.aborted) return
              if (sibResult.kind === 'queued') {
                siblingJobId = sibResult.job.id
                prevActiveStatusRef.current.set(sibResult.job.id, 'queued')
                setUser((prev) => (prev ? { ...prev, creditBalance: sibResult.creditBalance } : prev))
                setHistory((prev) => [sibResult.job, ...prev.filter((x) => x.id !== sibResult.job.id)])
                if (batchTracker) {
                  batchTracker.queued += 1
                  notifyBatchSettledIfDone()
                }
                return
              }

              siblingJobId = sibResult.job.id
              sseActiveJobIdsRef.current.delete(sibResult.job.id)
              sseLiveProgressRef.current.delete(sibResult.job.id)
              prevActiveStatusRef.current.delete(sibResult.job.id)
              setUser((prev) => (prev ? { ...prev, creditBalance: sibResult.creditBalance } : prev))
              setHistory((prev) => [sibResult.job, ...prev.filter((x) => x.id !== sibResult.job.id)])
              autoSaveJobImageLazy(sibResult.job)

              if (batchTracker) {
                batchTracker.succeeded += 1
                const live = useStudioStore.getState()
                if (!live.isSubmitting && !live.foregroundJobId && !live.previewUrl) {
                  setGenerationError('')
                  setPreviewUrl(sibResult.job.imageUrl)
                }
                notifyBatchSettledIfDone()
              }
            } catch (sibErr) {
              if (controller.signal.aborted) return
              const errJobId = sibErr instanceof ApiError ? sibErr.jobId || siblingJobId : siblingJobId
              if (errJobId) {
                sseActiveJobIdsRef.current.delete(errJobId)
                sseLiveProgressRef.current.delete(errJobId)
                prevActiveStatusRef.current.delete(errJobId)
              }
              if (batchTracker) {
                batchTracker.failed += 1
                notifyBatchSettledIfDone()
              }
              void refreshHistory()
            } finally {
              if (siblingJobId) {
                sseActiveJobIdsRef.current.delete(siblingJobId)
              }
            }
          })()
        }

        if (batchCount > 1) {
          for (let i = 1; i < batchCount; i++) {
            launchBatchSibling(i)
          }
        }

        const result = await startGenerationStreamApi(
          {
            ...basePayload,
            idempotencyKey: crypto.randomUUID(),
          },
          {
            signal: controller.signal,
            onProgress: (p) => {
              maxPercent = Math.max(maxPercent, typeof p.percent === 'number' ? p.percent : maxPercent)
              if (p.partialImageUrl) {
                latestPartialImageUrl = p.partialImageUrl
              }
              const normalized: StreamGenerationProgress = {
                ...p,
                ...(latestPartialImageUrl ? { partialImageUrl: latestPartialImageUrl } : {}),
                startedAt: clientStartedAt,
                stageStartedAt: p.stageStartedAt ?? Date.now(),
                percent: maxPercent,
              }
              if (typeof normalized.creditBalance === 'number') {
                const nextBal = normalized.creditBalance
                setUser((prev) => (prev ? { ...prev, creditBalance: nextBal } : prev))
              }
              if (normalized.jobId) {
                const firstAttachment = activeJobId === null
                activeJobId = normalized.jobId
                sseActiveJobIdsRef.current.add(normalized.jobId)
                sseLiveProgressRef.current.set(normalized.jobId, normalized)
                prevActiveStatusRef.current.set(normalized.jobId, 'processing')

                if (firstAttachment) {
                  releaseSubmitSlotIfOwner()
                  bootPreviewInitializedRef.current = true
                  setForegroundJobId(normalized.jobId)
                }

                setHistory((prev) => {
                  const idx = prev.findIndex((item) => item.id === normalized.jobId)
                  if (idx >= 0) {
                    const next = [...prev]
                    next[idx] = { ...next[idx], liveProgress: normalized }
                    return next
                  }
                  const placeholder: GenerationHistoryItem = {
                    id: normalized.jobId!,
                    createdAt: clientStartedAt,
                    startedAt: clientStartedAt,
                    status: 'processing',
                    creditsCost: params.activeCost,
                    creditsRefunded: 0,
                    provider: params.providerId,
                    profileId: params.activeProfile?.profileId ?? null,
                    profileName: params.activeProfile?.displayName ?? null,
                    resolution: params.activeResolution,
                    model: params.activeProfile?.displayName || '默认画笔',
                    prompt: '',
                    aspectRatio: params.aspectRatio,
                    stylePreset: params.stylePreset,
                    imageUrl: '',
                    recipeSummary: pendingSummary,
                    liveProgress: normalized,
                  }
                  return [placeholder, ...prev]
                })
              } else if (pendingSubmitTokenRef.current === localToken) {
                setSubmittingProgress(normalized)
              }
            },
          }
        )

        if (result.kind === 'queued') {
          activeJobId = result.job.id
          releaseSubmitSlotIfOwner()
          bootAutoFocusDoneRef.current = true
          bootPreviewInitializedRef.current = true
          prevActiveStatusRef.current.set(result.job.id, 'queued')
          setUser((prev) => (prev ? { ...prev, creditBalance: result.creditBalance } : prev))
          setHistory((prev) => [result.job, ...prev.filter((x) => x.id !== result.job.id)])
          setForegroundJobId(result.job.id)
          toast.info(
            result.queueInfo.aheadCount > 0
              ? `已进入排队：第 ${result.queueInfo.position} 位（前面还有 ${result.queueInfo.aheadCount} 个任务）`
              : '已进入排队：第 1 位，即将开始绘制'
          )
          return
        }

        // 直通任务 SSE 完成
        activeJobId = result.job.id
        sseActiveJobIdsRef.current.delete(result.job.id)
        sseLiveProgressRef.current.delete(result.job.id)
        prevActiveStatusRef.current.delete(result.job.id)
        releaseSubmitSlotIfOwner()
        setUser((prev) => (prev ? { ...prev, creditBalance: result.creditBalance } : prev))
        setHistory((prev) => [result.job, ...prev.filter((x) => x.id !== result.job.id)])
        autoSaveJobImageLazy(result.job)

        const live = useStudioStore.getState()
        const isMyForeground = live.foregroundJobId === result.job.id
        const isForegroundBusy =
          live.isSubmitting || (Boolean(live.foregroundJobId) && !isMyForeground)

        if (isMyForeground) {
          setForegroundJobId(null)
          setGenerationError('')
          setPreviewUrl(result.job.imageUrl)
          if (batchTracker) {
            batchTracker.succeeded += 1
            if (batchTracker.succeeded + batchTracker.failed < batchTracker.total) {
              toast.success(`第 1 张已出图，其余 ${batchTracker.total - batchTracker.succeeded - batchTracker.failed} 张仍在并行绘制中`)
            } else {
              notifyBatchSettledIfDone()
            }
          } else {
            toast.success('作品已生成并保存到我的作品')
          }
        } else if (!isForegroundBusy) {
          setGenerationError('')
          setPreviewUrl(result.job.imageUrl)
          if (batchTracker) {
            batchTracker.succeeded += 1
            notifyBatchSettledIfDone()
          } else {
            toast.success('后台生成完成，已自动展示并保存到我的作品')
          }
        } else {
          if (batchTracker) {
            batchTracker.succeeded += 1
            notifyBatchSettledIfDone()
          } else {
            toast.success(`后台作品「${result.job.recipeSummary}」已生成完成，可在我的作品查看`)
          }
        }
      } catch (e) {
        releaseSubmitSlotIfOwner()

        if (controller.signal.aborted || (e instanceof DOMException && e.name === 'AbortError')) {
          bootPreviewInitializedRef.current = true
          if (activeJobId) {
            sseActiveJobIdsRef.current.delete(activeJobId)
            sseLiveProgressRef.current.delete(activeJobId)
            if (useStudioStore.getState().foregroundJobId === activeJobId) {
              setForegroundJobId(null)
              setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
              setGenerationError('')
            }
            toast.info('已转为后台处理，完成后会自动同步到我的作品')
            void refreshHistory()
          } else {
            setPreviewUrl((prev) => prev || prevPreviewBeforeSubmitRef.current || '')
            setGenerationError('')
            toast.info('已取消生成请求')
          }
          return
        }

        const isRecoverableNetworkError =
          !(e instanceof ApiError) || e.status === 502 || e.status === 504
        if (activeJobId && isRecoverableNetworkError) {
          try {
            const latest = await fetchGenerationByIdApi(activeJobId)
            if (latest.job.status === 'processing' || latest.job.status === 'queued') {
              sseActiveJobIdsRef.current.delete(activeJobId)
              prevActiveStatusRef.current.set(latest.job.id, latest.job.status)
              setHistory((prev) => [latest.job, ...prev.filter((x) => x.id !== latest.job.id)])
              toast.info('连接短暂中断，云端仍在继续处理并自动同步进度')
              return
            }
            if (latest.job.status === 'succeeded' && latest.job.imageUrl) {
              sseActiveJobIdsRef.current.delete(latest.job.id)
              sseLiveProgressRef.current.delete(latest.job.id)
              prevActiveStatusRef.current.delete(latest.job.id)
              setHistory((prev) => [latest.job, ...prev.filter((x) => x.id !== latest.job.id)])
              autoSaveJobImageLazy(latest.job)
              const live = useStudioStore.getState()
              const isMyForeground = live.foregroundJobId === latest.job.id
              const isForegroundBusy =
                live.isSubmitting || (Boolean(live.foregroundJobId) && !isMyForeground)
              if (isMyForeground || !isForegroundBusy) {
                if (isMyForeground) setForegroundJobId(null)
                setGenerationError('')
                setPreviewUrl(latest.job.imageUrl)
                toast.success(
                  isMyForeground
                    ? '作品已在云端生成并保存'
                    : '后台生成完成，已自动展示并保存到我的作品'
                )
              } else {
                toast.success(`后台作品「${latest.job.recipeSummary}」已生成完成`)
              }
              void refreshHistory()
              return
            }
            if (latest.job.status === 'failed') {
              sseActiveJobIdsRef.current.delete(latest.job.id)
              sseLiveProgressRef.current.delete(latest.job.id)
              prevActiveStatusRef.current.delete(latest.job.id)
              const live = useStudioStore.getState()
              const isMyForeground = live.foregroundJobId === latest.job.id
              const isForegroundBusy =
                live.isSubmitting || (Boolean(live.foregroundJobId) && !isMyForeground)
              if (isMyForeground) setForegroundJobId(null)
              const failMsg = latest.job.errorMessage || '生成失败，积分已全额退还'
              if (isMyForeground || !isForegroundBusy) {
                setGenerationError(failMsg, {
                  providerId: params.providerId,
                  profileId: params.activeProfile?.profileId ?? null,
                })
                toast.error(failMsg.split('\n')[0])
              } else {
                toast.error(`后台任务生成失败（已退积分）：${failMsg.split('\n')[0]}`)
              }
              void refreshHistory()
              return
            }
          } catch {
            // fall through to normal error handling
          }
        }

        const resolvedErrorJobId = e instanceof ApiError ? e.jobId || activeJobId : activeJobId
        if (resolvedErrorJobId) {
          sseActiveJobIdsRef.current.delete(resolvedErrorJobId)
          sseLiveProgressRef.current.delete(resolvedErrorJobId)
          prevActiveStatusRef.current.delete(resolvedErrorJobId)
        }

        if (e instanceof ApiError && e.status === 401) {
          resetLocalSessionState({ clearDraft: true })
          toast.error('登录已过期，请重新登录')
          openAuthModal('login')
          return
        } else if (e instanceof ApiError && e.code === 'INSUFFICIENT_CREDITS') {
          openAccountModal('redeem')
        }

        const msg = e instanceof Error ? e.message : '生成失败，请稍后重试'
        const live = useStudioStore.getState()
        const isMyForeground =
          resolvedErrorJobId ? live.foregroundJobId === resolvedErrorJobId : !live.foregroundJobId
        const isForegroundBusy =
          live.isSubmitting ||
          (Boolean(live.foregroundJobId) && live.foregroundJobId !== resolvedErrorJobId)

        if (resolvedErrorJobId && live.foregroundJobId === resolvedErrorJobId) {
          setForegroundJobId(null)
        }

        if (batchTracker) {
          batchTracker.failed += 1
          if (batchTracker.succeeded + batchTracker.failed >= batchTracker.total && batchTracker.succeeded > 0) {
            notifyBatchSettledIfDone()
          } else if (batchTracker.failed < batchTracker.total) {
            toast.error(`连抽中有 1 张失败（已退积分），其余仍在绘制中`)
          } else if (isMyForeground || !isForegroundBusy) {
            setGenerationError(msg, {
              providerId: params.providerId,
              profileId: params.activeProfile?.profileId ?? null,
            })
            toast.error(msg.split('\n')[0])
          }
        } else if (isMyForeground || !isForegroundBusy) {
          setGenerationError(msg, {
            providerId: params.providerId,
            profileId: params.activeProfile?.profileId ?? null,
          })
          toast.error(msg.split('\n')[0])
        } else {
          toast.error(`后台任务失败：${msg.split('\n')[0]}`)
        }
        void refreshHistory()
      } finally {
        activeStreamsRef.current.delete(localToken)
        if (activeJobId) {
          sseActiveJobIdsRef.current.delete(activeJobId)
        }
        releaseSubmitSlotIfOwner()
      }
    },
    [
      ensureRecipeImagesUploaded,
      openAccountModal,
      openAuthModal,
      refreshHistory,
      setForegroundJobId,
      setGenerationError,
      setHistory,
      setIsSubmitting,
      setPreviewUrl,
      setSubmittingMeta,
      setSubmittingProgress,
      setUser,
    ]
  )

  const startGeneration = useCallback(
    async (
      sceneNoteArg = '',
      options?: {
        textToImage?: boolean
        transparentBackground?: boolean
        batchCount?: 1 | 2 | 4
        castRefs?: Array<{ characterId: string; itemId?: string | null }>
        localEdit?: LocalEditPayload
      }
    ) => {
      const live = useStudioStore.getState()
      if (live.idbHydrated === false || isSubmittingRef.current) {
        return
      }

      if (!live.user) {
        toast.info('请先登录或注册账号后再开始生成')
        openAuthModal('login')
        return
      }

      const qCfg = mergeGenerationQueueConfig(live.platform.queueConfig)
      const runningCount = live.history.filter((x) => x.status === 'processing').length
      const queuedCount = live.history.filter((x) => x.status === 'queued').length
      if (
        runningCount >= qCfg.maxUserConcurrency &&
        queuedCount >= qCfg.maxUserQueuedJobs
      ) {
        toast.error(
          `您当前已有 ${runningCount} 个任务绘制中、${queuedCount} 个任务排队中（已达个人队列上限），请稍候再发起新任务`
        )
        return
      }

      const providerId = live.selectedProvider
      const providerMeta = live.providers.find((p) => p.providerId === providerId)
      if (!providerMeta || !providerMeta.enabled || !providerMeta.configured) {
        toast.error('当前模型暂未开放，请切换其他模型试试')
        return
      }

      const activeProfile = resolveActiveProviderProfile(
        providerMeta,
        live.selectedProfileByProvider[providerId]
      )
      if (providerMeta.models.length > 0 && (!activeProfile || !activeProfile.enabled || !activeProfile.configured)) {
        toast.error('当前画笔暂不可用，请更换画笔或切换其他模型')
        return
      }

      if (options?.localEdit) {
        const activeResolution = resolveActiveProfileResolution(
          activeProfile,
          activeProfile ? live.selectedResolutionByProfile[activeProfile.profileId] : undefined
        )
        const activeCost = activeProfile
          ? getEffectiveProfileCreditCost(activeProfile, activeResolution)
          : providerMeta.creditCost
        if (live.user.creditBalance < activeCost) {
          toast.error(`积分不足：本次需要 ${activeCost} 积分，当前剩余 ${live.user.creditBalance} 积分`)
          openAccountModal('redeem')
          return
        }
        const editCompat = getProfileModeCompatibility(activeProfile, 'recipe', {
          textFallbackEnabled: false,
          refCount: 2,
        })
        if (!editCompat.compatible) {
          toast.error(
            editCompat.incompatibleReason || '当前画笔不支持局部重绘，请切换支持 2 张及以上参考图的画笔'
          )
          return
        }
        const localEdit = options.localEdit
        const cleanSummary = formatLocalEditSummary(localEdit)
        await runGenerationTask({
          providerId,
          activeProfile,
          activeResolution,
          activeCost,
          stylePreset: 'none',
          allowFaceStyleShift: false,
          allowPoseStyleShift: false,
          aspectRatio: 'auto',
          sceneNote: '',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: 'local_edit_source',
                name: '原图',
                url: localEdit.sourceUrl,
                ...(localEdit.sourceR2Key ? { r2Key: localEdit.sourceR2Key } : {}),
              },
            ],
          },
          providerMeta,
          mode: 'prompt',
          userPrompt: cleanSummary,
          localEdit,
        })
        return
      }

      const extraImages = live.recipe.extraImages || []
      const castRefs = options?.castRefs ?? []
      const hasCoreSlots = Boolean(live.recipe.portrait || live.recipe.costume || live.recipe.pose)
      const hasExtraRefs = extraImages.length > 0
      const hasCastRefs = castRefs.length > 0
      const hasAnyRef = hasCoreSlots || hasExtraRefs || hasCastRefs
      const cleanPrompt = (live.userPrompt || sceneNoteArg || '').trim()

      // 统一创作台自动路由（与 studio.tsx 共用 resolveEffectiveStudioMode 单一真相源）
      const isPromptRoute =
        resolveEffectiveStudioMode({ hasCoreSlots, hasExtraRefs, hasCastRefs, cleanPrompt }) ===
        'prompt'
      if (!hasAnyRef && cleanPrompt.length < 2) {
        toast.error('请输入画面描述，或在下方选择 / 上传至少 1 张参考图')
        return
      }

      const activeResolution = resolveActiveProfileResolution(
        activeProfile,
        activeProfile ? live.selectedResolutionByProfile[activeProfile.profileId] : undefined
      )
      const activeCost = activeProfile
        ? getEffectiveProfileCreditCost(activeProfile, activeResolution)
        : providerMeta.creditCost
      const batchCount: 1 | 2 | 4 =
        options?.batchCount === 4 ? 4 : options?.batchCount === 2 ? 2 : 1
      const totalBatchCost = activeCost * batchCount

      if (live.user.creditBalance < totalBatchCost) {
        toast.error(`积分不足：本次需要 ${totalBatchCost} 积分，当前剩余 ${live.user.creditBalance} 积分`)
        openAccountModal('redeem')
        return
      }

      const totalRefCount =
        (live.recipe.portrait ? 1 : 0) +
        (live.recipe.costume ? 1 : 0) +
        (live.recipe.pose ? 1 : 0) +
        extraImages.length +
        castRefs.length
      const isPromptRedraw = isPromptRoute && (hasExtraRefs || hasCastRefs)
      const featureEnabled = live.platform.textFallbackEnabled !== false
      const modeCompat = getProfileModeCompatibility(
        activeProfile,
        hasAnyRef ? 'recipe' : 'prompt',
        { textFallbackEnabled: isPromptRedraw ? false : featureEnabled, refCount: totalRefCount }
      )
      if (!modeCompat.compatible) {
        toast.error(
          modeCompat.incompatibleReason || '当前画笔暂不支持该创作方式，请更换画笔或调整参考图'
        )
        return
      }
      const customStyleDirective = (live.activeCustomStyleCard?.promptPayload || '').trim() || undefined
      const liveBuiltInCamera = live.activeCameraCard
        ? PUBLIC_CAMERA_PRESETS.find((c) => c.id === live.activeCameraCard?.id)
        : undefined
      const cameraDirective =
        (liveBuiltInCamera?.promptPayload || live.activeCameraCard?.promptPayload || '').trim() ||
        undefined

      if (isPromptRoute) {
        await runGenerationTask({
          providerId,
          activeProfile,
          activeResolution,
          activeCost,
          stylePreset: live.stylePreset,
          allowFaceStyleShift: false,
          allowPoseStyleShift: false,
          aspectRatio: live.aspectRatio,
          sceneNote: '',
          cameraDirective,
          customStyleDirective,
          recipe: { portrait: null, costume: null, pose: null, extraImages },
          castRefs,
          providerMeta,
          mode: 'prompt',
          userPrompt: cleanPrompt,
          remixGalleryItemId: live.remixGallerySource?.itemId,
          transparentBackground: Boolean(options?.transparentBackground),
          batchCount,
        })
        return
      }

      const requestedTextMode =
        options?.textToImage ?? (live.textToImageMode || modeCompat.requiresTextFallback)
      const profileSupports =
        providerMeta.models.length === 0
          ? providerMeta.configured
          : Boolean(activeProfile?.supportsTextFallback)
      if (options?.textToImage === true && (!featureEnabled || !profileSupports)) {
        toast.error(
          !featureEnabled
            ? '当前暂未开启文字描述还原模式'
            : '当前画笔暂不支持此模式，请更换画笔或切换其他模型'
        )
        return
      }
      const effectiveTextMode = Boolean(requestedTextMode && featureEnabled && profileSupports)

      await runGenerationTask({
        providerId,
        activeProfile,
        activeResolution,
        activeCost,
        stylePreset: live.stylePreset,
        allowFaceStyleShift: live.allowFaceStyleShift,
        allowPoseStyleShift: live.allowPoseStyleShift,
        aspectRatio: live.aspectRatio,
        sceneNote: cleanPrompt,
        cameraDirective,
        customStyleDirective,
        recipe: live.recipe,
        castRefs,
        providerMeta,
        mode: effectiveTextMode ? 'text_fallback' : 'regular',
        remixGalleryItemId: live.remixGallerySource?.itemId,
        transparentBackground: Boolean(options?.transparentBackground),
        batchCount,
      })
    },
    [openAccountModal, openAuthModal, runGenerationTask]
  )

  const applyGalleryRemix = useCallback(
    (
      item: GalleryItemDTO,
      options?: { includeReferenceImages?: boolean; useArtworkAsReference?: boolean; silent?: boolean }
    ) => {
      const notifySuccess = (msg: string) => {
        if (!options?.silent) toast.success(msg)
      }
      dismissPreview()
      setActiveCameraCard(null)
      setActiveCustomStyleCard(null)
      setTextToImageMode(false)

      const hasPublicRecipe = Boolean(
        item.sourceType === 'user_recipe' &&
          item.recipePublic &&
          (item.recipePublic.pose || item.recipePublic.costume || item.recipePublic.portrait)
      )

      if (hasPublicRecipe && item.recipePublic) {
        setRemixGallerySource({
          itemId: item.id,
          title: item.title || '画廊作品',
          authorName: item.authorName || '创作者',
          mode: 'recipe',
        })
        setAspectRatio(item.aspectRatio)
        setStudioMode('recipe')
        const nextRecipe: RecipeState = {
          pose: item.recipePublic.pose?.item ?? null,
          costume: item.recipePublic.costume?.item ?? null,
          portrait: item.recipePublic.portrait?.item ?? null,
          extraImages: [],
        }
        applyRecipe(nextRecipe)
        setStylePreset(item.recipePublic.stylePreset || 'none')
        const restoredNote = item.recipePublic.sceneNote || ''
        setSceneNote(restoredNote)
        setUserPrompt(restoredNote)
        notifySuccess('已载入画廊同款参考组合到创作台')
        return
      }

      const isRedraw = item.creationKind === 'i2i_redraw' || (item.referenceImages?.length ?? 0) > 0
      const includeRefs = Boolean(options?.includeReferenceImages && item.referenceImages?.length > 0)
      const preferredPrompt = (item.promptText || item.promptZh || '').trim()
      const fallbackToArtworkRef = Boolean(
        options?.useArtworkAsReference ||
          (item.sourceType === 'user_recipe' && !hasPublicRecipe && !preferredPrompt && item.imageUrl)
      )

      setStudioMode('prompt')
      setAspectRatio(item.aspectRatio)
      setUserPrompt(preferredPrompt)
      const nextStyle = item.stylePreset && item.stylePreset !== 'none' ? item.stylePreset : 'none'
      setStylePreset(nextStyle)

      const matchAndSelectProfile = (rawProfileName?: string | null): string | null => {
        const clean = (rawProfileName || '').trim()
        if (!clean) return null
        const providers = useStudioStore
          .getState()
          .providers.filter((p) => p.enabled && p.configured)
        if (providers.length === 0) return null
        const lower = clean.toLowerCase()

        if (item.sourceType === 'user_t2i') {
          for (const p of providers) {
            const hit = p.models.find(
              (prof) =>
                prof.enabled && prof.configured && prof.displayName.trim().toLowerCase() === lower
            )
            if (hit) {
              setSelectedProvider(p.providerId)
              setSelectedProfileForProvider(p.providerId, hit.profileId)
              return hit.displayName
            }
          }
        }

        const badge = resolveGalleryModelBadge(clean)
        if (!badge?.providerId) return null
        const targetProvider = providers.find((p) => p.providerId === badge.providerId)
        if (!targetProvider) return null
        const enabledProfiles = targetProvider.models.filter((prof) => prof.enabled && prof.configured)
        if (enabledProfiles.length === 0) return null
        const picked = enabledProfiles[0]
        setSelectedProvider(targetProvider.providerId)
        setSelectedProfileForProvider(targetProvider.providerId, picked.profileId)
        return picked.displayName
      }

      const matchedProfileLabel = matchAndSelectProfile(item.profileName)
      const switchedSuffix = matchedProfileLabel ? `，已切换至 ${matchedProfileLabel}` : ''

      if (fallbackToArtworkRef && item.imageUrl) {
        const mediaMatch = item.imageUrl.match(
          /^\/api\/gallery\/media\/([a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|gif))$/i
        )
        const derivedR2Key = mediaMatch ? `gallery/public/${mediaMatch[1]}` : undefined
        setUserPrompt('')
        applyRecipe({
          portrait: null,
          costume: null,
          pose: null,
          extraImages: [
            {
              id: `gallery_art_${item.id}`,
              url: item.imageUrl,
              r2Key: derivedR2Key,
              name: item.title ? `底图：${item.title.slice(0, 14)}` : '主底图',
            },
          ],
        })
        setRemixGallerySource({
          itemId: item.id,
          title: item.title || '画廊作品',
          authorName: item.authorName || '创作者',
          mode: 'redraw_with_ref',
        })
        notifySuccess(`已将该成品图载入参考图位${switchedSuffix}，可输入 @ 换上你的演员或描述改动`)
        return
      }

      if (isRedraw) {
        const nextExtras: ExtraReferenceImage[] = includeRefs
          ? item.referenceImages.slice(0, 4).map((ref, idx) => ({
              id: `gallery_ref_${item.id}_${idx}`,
              url: ref.url,
              r2Key: ref.r2Key,
              name: ref.label || `原参考图 ${idx + 1}`,
            }))
          : []
        applyRecipe({
          portrait: null,
          costume: null,
          pose: null,
          extraImages: nextExtras,
        })
        setRemixGallerySource({
          itemId: item.id,
          title: item.title || '画廊作品',
          authorName: item.authorName || '创作者',
          mode: includeRefs ? 'redraw_with_ref' : 'redraw_own',
        })
        notifySuccess(
          includeRefs
            ? `已载入参考原图与画面描述${switchedSuffix}`
            : `已载入画面描述${switchedSuffix}，请上传或选择你的参考图`
        )
        return
      }

      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: [],
      })
      setRemixGallerySource({
        itemId: item.id,
        title: item.title || '画廊作品',
        authorName: item.authorName || '创作者',
        mode: 't2i',
      })
      notifySuccess(`已载入画廊画面描述到创作台${switchedSuffix}`)
    },
    [
      applyRecipe,
      dismissPreview,
      setActiveCameraCard,
      setActiveCustomStyleCard,
      setAspectRatio,
      setRemixGallerySource,
      setSceneNote,
      setSelectedProfileForProvider,
      setSelectedProvider,
      setStudioMode,
      setStylePreset,
      setTextToImageMode,
      setUserPrompt,
    ]
  )

  const applyLibraryRedrawSwap = useCallback(
    (pick: { kind: LibrarySwapKind; itemId: string; label: string; url: string; r2Key?: string }) => {
      dismissPreview()
      const live = useStudioStore.getState()
      const snapshot = {
        ...live.recipe,
        extraImages: [...(live.recipe.extraImages || [])],
      }
      const prevStudioMode = live.studioMode
      const prevUserPrompt = live.userPrompt
      const hadCoreSlots = Boolean(live.recipe.portrait || live.recipe.costume || live.recipe.pose)
      const baseExtras = (live.recipe.extraImages || []).filter(
        (img) => !img.id.startsWith('lib_swap_')
      )
      const prefix =
        pick.kind === 'portrait' ? '换人' : pick.kind === 'costume' ? '换装' : '换姿'
      const resolvedR2Key =
        pick.r2Key ||
        (pick.url.startsWith('/api/files/') ? pick.url.slice('/api/files/'.length) : undefined)
      const nextExtra: ExtraReferenceImage = {
        id: `lib_swap_${pick.kind}_${pick.itemId}`,
        url: pick.url,
        name: `${prefix}：${pick.label.slice(0, 12)}`,
        ...(resolvedR2Key ? { r2Key: resolvedR2Key } : {}),
      }
      setStudioMode('prompt')
      applyRecipe({
        portrait: null,
        costume: null,
        pose: null,
        extraImages: [...baseExtras, nextExtra],
      })
      const knownTemplates = new Set(Object.values(LIBRARY_SWAP_TEMPLATES))
      const currTrimmed = live.userPrompt.trim()
      if (baseExtras.length > 0 && (!currTrimmed || knownTemplates.has(currTrimmed))) {
        setUserPrompt(LIBRARY_SWAP_TEMPLATES[pick.kind])
      }
      toast.success(
        `已载入转绘${prefix}参考图「${pick.label}」`,
        hadCoreSlots
          ? {
              duration: 5000,
              action: {
                label: '恢复原参考组合',
                onClick: () => {
                  setStudioMode(prevStudioMode)
                  setUserPrompt(prevUserPrompt)
                  applyRecipe(snapshot)
                },
              },
            }
          : undefined
      )
    },
    [applyRecipe, dismissPreview, setStudioMode, setUserPrompt]
  )

  const actionsValue = useMemo<StudioActionsValue>(
    () => ({
      openAuthModal,
      closeAuthModal,
      openAccountModal,
      closeAccountModal,
      refreshBootstrap,
      refreshHistory,
      loadMoreHistory,
      login,
      register,
      logout,
      unbindWechat,
      redeemCode,
      setSelectedProvider,
      setSelectedProfileForProvider,
      setSelectedResolutionForProfile,
      setStylePreset,
      setActiveCustomStyleCard,
      setActiveCameraCard,
      setPromptStyleEnabled,
      setPromptStylePreset,
      setAllowFaceStyleShift,
      setAllowPoseStyleShift,
      setAspectRatio,
      setPromptAspectRatioEnabled,
      setPromptAspectRatio,
      setPromptResolutionEnabled,
      setPoseDepthMode,
      setPoseFrontOnly,
      setSceneNote,
      setTextToImageMode,
      setStudioMode,
      setUserPrompt,
      setRemixGallerySource,
      applyGalleryRemix,
      applyLibraryRedrawSwap,
      toggleRecipePoseDepth,
      setPreviewUrl,
    dismissPreview,
      sendForegroundToBackground,
      focusJobInMonitor,
      cancelQueuedJob,
      setGenerationError,
      startGeneration,
      cancelGeneration,
      setPortrait,
      setCostume,
      setPose,
      applyRecipe,
      togglePortrait,
      toggleCostume,
      togglePose,
      addExtraImage,
      removeExtraImage,
      updateExtraImageName,
      reorderExtraImages,
      clearRecipe,
      removeRecipeAssetByUrl,
      randomizeRecipe,
      randomizeSlot,
      removeHistoryItem,
      removeHistoryItems,
    }),
    [
      openAuthModal,
      closeAuthModal,
      openAccountModal,
      closeAccountModal,
      refreshBootstrap,
      refreshHistory,
      loadMoreHistory,
      login,
      register,
      logout,
      unbindWechat,
      redeemCode,
      setSelectedProvider,
      setSelectedProfileForProvider,
      setSelectedResolutionForProfile,
      setStylePreset,
      setActiveCustomStyleCard,
      setActiveCameraCard,
      setPromptStyleEnabled,
      setPromptStylePreset,
      setAllowFaceStyleShift,
      setAllowPoseStyleShift,
      setAspectRatio,
      setPromptAspectRatioEnabled,
      setPromptAspectRatio,
      setPromptResolutionEnabled,
      setPoseDepthMode,
      setPoseFrontOnly,
      setSceneNote,
      setTextToImageMode,
      setStudioMode,
      setUserPrompt,
      setRemixGallerySource,
      applyGalleryRemix,
      applyLibraryRedrawSwap,
      toggleRecipePoseDepth,
      setPreviewUrl,
    dismissPreview,
      sendForegroundToBackground,
      focusJobInMonitor,
      cancelQueuedJob,
      setGenerationError,
      startGeneration,
      cancelGeneration,
      setPortrait,
      setCostume,
      setPose,
      applyRecipe,
      togglePortrait,
      toggleCostume,
      togglePose,
      addExtraImage,
      removeExtraImage,
      updateExtraImageName,
      reorderExtraImages,
      clearRecipe,
      removeRecipeAssetByUrl,
      randomizeRecipe,
      randomizeSlot,
      removeHistoryItem,
      removeHistoryItems,
    ]
  )

  return (
    <StudioActionsContext.Provider value={actionsValue}>
      {children}
    </StudioActionsContext.Provider>
  )
}

// oxlint-disable-next-line react/only-export-components
export function useStudio(): StudioContextValue {
  const store = useStudioStore()
  const actions = useStudioActions()
  return useMemo<StudioContextValue>(
    () => ({
      user: store.user,
      bootstrapLoaded: store.bootstrapLoaded,
      providersLoaded: store.providersLoaded,
      platform: store.platform,
      providers: store.providers,
      wechatLogin: store.wechatLogin,
      hydrated: store.idbHydrated,
      recipe: store.recipe,
      selectedProvider: store.selectedProvider,
      selectedProfileByProvider: store.selectedProfileByProvider,
      selectedResolutionByProfile: store.selectedResolutionByProfile,
      stylePreset: store.stylePreset,
      activeCustomStyleCard: store.activeCustomStyleCard,
      activeCameraCard: store.activeCameraCard,
      promptStyleEnabled: store.promptStyleEnabled,
      promptStylePreset: store.promptStylePreset,
      allowFaceStyleShift: store.allowFaceStyleShift,
      allowPoseStyleShift: store.allowPoseStyleShift,
      aspectRatio: store.aspectRatio,
      promptAspectRatioEnabled: store.promptAspectRatioEnabled,
      promptAspectRatio: store.promptAspectRatio,
      promptResolutionEnabled: store.promptResolutionEnabled,
      history: store.history,
      historyTotal: store.historyTotal,
      historyStats: store.historyStats,
      poseDepthMode: store.poseDepthMode,
      poseFrontOnly: store.poseFrontOnly,
      sceneNote: store.sceneNote,
      textToImageMode: store.textToImageMode,
      studioMode: store.studioMode,
      userPrompt: store.userPrompt,
      remixGallerySource: store.remixGallerySource,
      previewUrl: store.previewUrl,
      isSubmitting: store.isSubmitting,
      submittingProvider: store.submittingProvider,
      submittingProfileId: store.submittingProfileId,
      submittingProgress: store.submittingProgress,
      foregroundJobId: store.foregroundJobId,
      cancellingJobIds: store.cancellingJobIds,
      generationError: store.generationError,
      failedGenerationMeta: store.failedGenerationMeta,
      authModalOpen: store.authModalOpen,
      authModalTab: store.authModalTab,
      accountModalOpen: store.accountModalOpen,
      accountModalTab: store.accountModalTab,
      ...actions,
    }),
    [store, actions]
  )
}

// oxlint-disable-next-line react/only-export-components
export function useStudioActions() {
  const ctx = useContext(StudioActionsContext)
  if (!ctx) throw new Error('useStudioActions must be used within StudioProvider')
  return ctx
}

// oxlint-disable-next-line react/only-export-components
export function useStudioShallow<T>(selector: (state: StudioZustandStore) => T): T {
  return useStudioStore(useShallow(selector))
}
