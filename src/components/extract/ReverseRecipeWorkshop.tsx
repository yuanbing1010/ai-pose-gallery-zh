import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  BookmarkPlusIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  Columns2Icon,
  ContactRoundIcon,
  DownloadIcon,
  LayersIcon,
  LoaderCircleIcon,
  PencilIcon,
  RotateCcwIcon,
  ScissorsIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { SaveToCharacterDialog } from '@/components/common/SaveToCharacterDialog'
import {
  EXTRACT_CHANNEL_SPECS,
  ExtractLightTableConsole,
  type ExtractChannelSpec,
  type ExtractKind,
  type ExtractPresetOption,
  type ExtractWorkshopMode,
} from '@/components/extract/ExtractLightTableConsole'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import { buildZipBlob } from '@/lib/zipBuilder'
import {
  EditorialTextEffect,
} from '@/components/motion/SignatureBlocks'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ApiError,
  cancelQueuedGenerationApi,
  createUserAssetApi,
  decomposeCanvasLayersApi,
  fetchGenerationByIdApi,
  fetchUserAssetsApi,
  isRecoverableStreamDisconnect,
  nameExtractedAssetsApi,
  startGenerationStreamApi,
  updateUserAssetApi,
  uploadReferenceFileApi,
  type DecomposedCanvasLayerDTO,
} from '@/lib/apiClient'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, uploadedReferences } from '@/lib/recipeImages'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  filterProvidersByCapability,
  getEffectiveProfileCreditCost,
  getLayerDecomposeCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  mergeGenerationQueueConfig,
  type GenerationHistoryItem,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioAspectRatio,
  type StudioResolution,
  type UserAssetDTO,
} from '../../../shared/studio'

const DIM_LABEL: Record<ExtractKind, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
  scene: '场景',
}

interface SourceImageDraft {
  previewUrl: string
  uploadedUrl?: string
  r2Key?: string
  file?: File
  filename: string
  sourceBadge?: string
  width?: number
  height?: number
}

interface ChannelRunState {
  status: 'idle' | 'waiting' | 'uploading' | 'queued' | 'generating' | 'succeeded' | 'failed'
  presetId?: string
  presetLabel?: string
  progressText?: string
  resultUrl?: string
  resultR2Key?: string
  jobId?: string
  errorMessage?: string
  failureKind?: 'upload' | 'extract' | 'timeout' | 'aborted'
  refunded?: boolean
  injected?: boolean
  savedAssetId?: string
  saving?: boolean
  saveTitle?: string
}

interface BrushChoice {
  key: string
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  resolution: StudioResolution | null
  cost: number
}

const FALLBACK_DIM_NOUN: Record<ExtractKind, string> = {
  pose: '动作参考',
  costume: '穿搭参考',
  portrait: '人像参考',
  scene: '场景参考',
}

const GENERIC_FILENAME_RE =
  /^(?:img|dsc|dcim|pxl|photo|image|pic|picture|screenshot|screen_shot|capture|clipboard|reference|untitled|file|upload|temp|tmp|wechat|wx|mmexport|qq|b612|snapseed|meitu|参考图|gallery-work|cloud-work|my-asset)[\s_\-\d]*$/i

const EXTRACT_ASPECT_CANDIDATES: ReadonlyArray<{ id: StudioAspectRatio; ratio: number }> = [
  { id: '9:16', ratio: 9 / 16 },
  { id: '3:4', ratio: 3 / 4 },
  { id: '1:1', ratio: 1 },
  { id: '4:3', ratio: 4 / 3 },
  { id: '16:9', ratio: 16 / 9 },
]

function resolveExtractAspectRatio(
  width: number | undefined,
  height: number | undefined,
  channelId: ExtractKind
): StudioAspectRatio {
  // 人像卡统一输出标准竖幅，避免原图为方图或横屏剧照时产出非标人像比例
  if (channelId === 'portrait') {
    return '3:4'
  }
  if (!width || !height || width <= 0 || height <= 0) {
    return channelId === 'scene' ? '4:3' : '3:4'
  }
  const target = width / height
  let best: StudioAspectRatio = target > 1 ? '4:3' : '3:4'
  let minDiff = Number.POSITIVE_INFINITY
  for (const item of EXTRACT_ASPECT_CANDIDATES) {
    const diff = Math.abs(Math.log(target / item.ratio))
    if (diff < minDiff) {
      minDiff = diff
      best = item.id
    }
  }
  return best
}

function createSourceDraftFromUrl(
  imageUrl: string,
  title: string,
  sourceKind: 'gallery' | 'works' | 'vault' | 'passed'
): SourceImageDraft {
  const r2Key = imageUrl.startsWith('/api/files/') ? imageUrl.slice('/api/files/'.length) : undefined
  return {
    previewUrl: imageUrl,
    uploadedUrl: r2Key ? imageUrl : undefined,
    r2Key,
    filename: `${title.slice(0, 24) || (sourceKind === 'gallery' ? 'gallery-work' : sourceKind === 'vault' ? 'my-asset' : 'cloud-work')}.png`,
    sourceBadge:
      sourceKind === 'gallery'
        ? '来自画廊'
        : sourceKind === 'vault'
          ? '来自我的素材'
          : sourceKind === 'passed'
            ? '站内带入'
            : '来自我的作品',
  }
}

function inferExtractKindFromJob(job: GenerationHistoryItem): ExtractKind {
  const srcId = job.snapshot?.recipe?.extraImages?.[0]?.id ?? ''
  if (srcId.endsWith('_pose')) return 'pose'
  if (srcId.endsWith('_costume')) return 'costume'
  if (srcId.endsWith('_portrait')) return 'portrait'
  if (srcId.endsWith('_scene')) return 'scene'
  const summary = job.recipeSummary || ''
  if (/服装|穿搭/.test(summary)) return 'costume'
  if (/人像|定妆/.test(summary)) return 'portrait'
  if (/场景|空景|透视/.test(summary)) return 'scene'
  return 'pose'
}

function formatExtractJobLabel(job: GenerationHistoryItem): string {
  const cleaned = (job.recipeSummary || '').replace(/^拆图\s*[·・]\s*/, '').trim()
  return cleaned || `${DIM_LABEL[inferExtractKindFromJob(job)]}拆图`
}

function rewriteExtractDisconnectMessage(raw: string): string {
  if (raw.includes('作品集')) {
    return '连接提前断开，可在「我的作品」中确认拆解结果或退还状态'
  }
  return raw
}

function getFailureHeading(st: ChannelRunState): string {
  if (st.failureKind === 'upload') return '参考图上传失败'
  if (st.failureKind === 'timeout') return '等待超时'
  if (st.failureKind === 'aborted') return '已停止等待'
  if (st.refunded) return '拆解失败（已退积分）'
  return '拆解失败'
}

function extractMeaningfulSourceStem(source: SourceImageDraft | null): string | null {
  if (!source?.filename) return null
  const stem = source.filename
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .trim()
    .replace(/[·•|｜/\\]+/g, '・')
    .replace(/\s+/g, ' ')
  if (stem.length < 2) return null
  if (GENERIC_FILENAME_RE.test(stem)) return null
  // 排除纯数字/十六进制/UUID 风格文件名
  if (/^[0-9a-f_\-\s]+$/i.test(stem)) return null
  return stem.slice(0, 14)
}

function buildFallbackExtractTitle(channelId: ExtractKind, source: SourceImageDraft | null): string {
  const stem = extractMeaningfulSourceStem(source)
  const noun = FALLBACK_DIM_NOUN[channelId]
  return stem ? `${stem}・${noun}` : `新拆解${noun}`
}

function createIdleChannelStates(): Record<ExtractKind, ChannelRunState> {
  return {
    pose: { status: 'idle' },
    costume: { status: 'idle' },
    portrait: { status: 'idle' },
    scene: { status: 'idle' },
  }
}

const DEFAULT_SELECTED_CHANNELS: Record<ExtractKind, boolean> = {
  pose: true,
  costume: true,
  portrait: false,
  scene: false,
}

const DEFAULT_PRESET_BY_CHANNEL: Record<ExtractKind, string> = {
  pose: 'pose-mannequin',
  costume: 'costume-mannequin',
  portrait: 'portrait-clean',
  scene: 'scene-clean',
}

const EXTRACT_SESSION_STORAGE_KEY = 'castdeck_extract_session_v1'

type PersistedDecomposedLayer = DecomposedCanvasLayerDTO & {
  jobId?: string
  savedAssetId?: string
  saving?: boolean
  injected?: boolean
}

interface PersistedCutoutResult {
  jobId: string
  imageUrl: string
  r2Key?: string
  savedAssetId?: string
  saving?: boolean
  injected?: boolean
}

interface ExtractSessionSnapshot {
  userId: string | null
  source: SourceImageDraft | null
  selectedChannels: Record<ExtractKind, boolean>
  presetByChannel: Record<ExtractKind, string>
  channelStates: Record<ExtractKind, ChannelRunState>
  extractMode?: ExtractWorkshopMode
  pendingDecomposeJobId?: string | null
  decomposedLayers?: PersistedDecomposedLayer[]
  pendingCutoutJobId?: string | null
  cutoutResult?: PersistedCutoutResult | null
}

let liveExtractSession: ExtractSessionSnapshot | null = null

function settleChannelStatesForPersist(
  states: Record<ExtractKind, ChannelRunState>
): Record<ExtractKind, ChannelRunState> {
  const out = createIdleChannelStates()
  for (const ch of EXTRACT_CHANNEL_SPECS) {
    const st = states[ch.id]
    if (st.status === 'succeeded' && st.resultUrl) {
      out[ch.id] = { ...st, saving: false }
    } else if (st.status === 'failed') {
      out[ch.id] = { ...st, saving: false }
    } else if ((st.status === 'queued' || st.status === 'generating') && st.jobId) {
      out[ch.id] = { ...st, saving: false }
    }
  }
  return out
}

function readExtractSession(): ExtractSessionSnapshot | null {
  if (liveExtractSession) return liveExtractSession
  try {
    const raw = window.sessionStorage.getItem(EXTRACT_SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<ExtractSessionSnapshot>
    if (!parsed || typeof parsed !== 'object') return null
    const source =
      parsed.source &&
      typeof parsed.source.previewUrl === 'string' &&
      !parsed.source.previewUrl.startsWith('blob:')
        ? parsed.source
        : null
    const channelStates = createIdleChannelStates()
    if (parsed.channelStates && typeof parsed.channelStates === 'object') {
      for (const ch of EXTRACT_CHANNEL_SPECS) {
        const st = parsed.channelStates[ch.id]
        if (
          st &&
          (st.status === 'succeeded' ||
            st.status === 'failed' ||
            ((st.status === 'queued' || st.status === 'generating') &&
              typeof st.jobId === 'string' &&
              st.jobId.trim().length > 0))
        ) {
          channelStates[ch.id] = { ...st, saving: false }
        }
      }
    }
    const presetByChannel: Record<ExtractKind, string> = { ...DEFAULT_PRESET_BY_CHANNEL }
    if (parsed.presetByChannel && typeof parsed.presetByChannel === 'object') {
      for (const ch of EXTRACT_CHANNEL_SPECS) {
        const savedId = parsed.presetByChannel[ch.id]
        if (typeof savedId === 'string' && ch.presets.some((p) => p.id === savedId)) {
          presetByChannel[ch.id] = savedId
        }
      }
    }
    const safeExtractMode: ExtractWorkshopMode | undefined =
      parsed.extractMode === 'dimensions' ||
      parsed.extractMode === 'layers' ||
      parsed.extractMode === 'cutout'
        ? parsed.extractMode
        : undefined
    const safeLayers: PersistedDecomposedLayer[] = Array.isArray(parsed.decomposedLayers)
      ? parsed.decomposedLayers
          .filter(
            (l): l is PersistedDecomposedLayer =>
              Boolean(l && typeof l.imageUrl === 'string' && typeof l.r2Key === 'string')
          )
          .map((l) => ({ ...l, saving: false }))
      : []
    const rawCutout = parsed.cutoutResult
    const safeCutout: PersistedCutoutResult | null =
      rawCutout &&
      typeof rawCutout.jobId === 'string' &&
      typeof rawCutout.imageUrl === 'string'
        ? { ...rawCutout, saving: false }
        : null
    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      source,
      selectedChannels: { ...DEFAULT_SELECTED_CHANNELS, ...parsed.selectedChannels },
      presetByChannel,
      channelStates,
      extractMode: safeExtractMode,
      pendingDecomposeJobId:
        typeof parsed.pendingDecomposeJobId === 'string' && parsed.pendingDecomposeJobId.trim()
          ? parsed.pendingDecomposeJobId
          : null,
      decomposedLayers: safeLayers,
      pendingCutoutJobId:
        typeof parsed.pendingCutoutJobId === 'string' && parsed.pendingCutoutJobId.trim()
          ? parsed.pendingCutoutJobId
          : null,
      cutoutResult: safeCutout,
    }
  } catch {
    return null
  }
}

function writeExtractSession(snapshot: ExtractSessionSnapshot | null) {
  liveExtractSession = snapshot
  try {
    if (!snapshot) {
      window.sessionStorage.removeItem(EXTRACT_SESSION_STORAGE_KEY)
      return
    }
    const serializableSource = snapshot.source
      ? snapshot.source.uploadedUrl
        ? {
            previewUrl: snapshot.source.uploadedUrl,
            uploadedUrl: snapshot.source.uploadedUrl,
            r2Key: snapshot.source.r2Key,
            filename: snapshot.source.filename,
            sourceBadge: snapshot.source.sourceBadge,
            width: snapshot.source.width,
            height: snapshot.source.height,
          }
        : !snapshot.source.previewUrl.startsWith('blob:')
          ? {
              previewUrl: snapshot.source.previewUrl,
              r2Key: snapshot.source.r2Key,
              filename: snapshot.source.filename,
              sourceBadge: snapshot.source.sourceBadge,
              width: snapshot.source.width,
              height: snapshot.source.height,
            }
          : null
      : null
    window.sessionStorage.setItem(
      EXTRACT_SESSION_STORAGE_KEY,
      JSON.stringify({
        userId: snapshot.userId,
        source: serializableSource,
        selectedChannels: snapshot.selectedChannels,
        presetByChannel: snapshot.presetByChannel,
        channelStates: settleChannelStatesForPersist(snapshot.channelStates),
        extractMode: snapshot.extractMode,
        pendingDecomposeJobId: snapshot.pendingDecomposeJobId ?? null,
        decomposedLayers: (snapshot.decomposedLayers || []).map((l) => ({
          ...l,
          saving: false,
        })),
        pendingCutoutJobId: snapshot.pendingCutoutJobId ?? null,
        cutoutResult: snapshot.cutoutResult
          ? { ...snapshot.cutoutResult, saving: false }
          : null,
      })
    )
  } catch {
    // 隐私模式或配额受限时静默忽略
  }
}

function patchExtractSession(
  updater: (prev: ExtractSessionSnapshot) => ExtractSessionSnapshot
) {
  const base: ExtractSessionSnapshot = readExtractSession() ?? {
    userId: null,
    source: null,
    selectedChannels: { ...DEFAULT_SELECTED_CHANNELS },
    presetByChannel: { ...DEFAULT_PRESET_BY_CHANNEL },
    channelStates: createIdleChannelStates(),
  }
  writeExtractSession(updater(base))
}

function readImageDimensions(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight })
      } else {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/** 上传前将超大参考图压缩至长边 <= 1440px 的轻量 JPEG，降低传图耗时与上游超时率 */
export function ReverseRecipeWorkshop({
  initialSourceUrl,
  initialMode,
}: {
  initialSourceUrl?: string
  initialMode?: ExtractWorkshopMode
} = {}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const prefersReduced = useReducedMotion()
  const {
    user,
    bootstrapLoaded,
    platform,
    providers,
    providersLoaded,
    selectedProvider,
    selectedProfileByProvider,
    selectedResolutionByProfile,
    history,
  } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
    platform: s.platform,
    providers: s.providers,
    providersLoaded: s.providersLoaded,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
    selectedResolutionByProfile: s.selectedResolutionByProfile,
    history: s.history,
  }))
  const {
    setSelectedProvider,
    setSelectedProfileForProvider,
    setSelectedResolutionForProfile,
    openAuthModal,
    openAccountModal,
    setStudioMode,
    setRemixGallerySource,
    clearRecipe,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
    refreshBootstrap,
    refreshHistory,
  } = useStudioActions()

  const initialSession = useMemo(() => readExtractSession(), [])
  const matchesInitialSession = Boolean(
    initialSourceUrl &&
      initialSession?.source &&
      (initialSession.source.previewUrl === initialSourceUrl ||
        initialSession.source.uploadedUrl === initialSourceUrl)
  )
  const shouldRestoreSession = !initialSourceUrl || matchesInitialSession
  const restoredUserIdRef = useRef<string | null>(initialSession?.userId ?? null)
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)

  const [source, setSource] = useState<SourceImageDraft | null>(() => {
    if (shouldRestoreSession) return initialSession?.source ?? null
    if (initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))) {
      return createSourceDraftFromUrl(initialSourceUrl, '参考图', 'passed')
    }
    return null
  })
  const [uploadingSource, setUploadingSource] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [selectedChannels, setSelectedChannels] = useState<Record<ExtractKind, boolean>>(
    () => initialSession?.selectedChannels ?? DEFAULT_SELECTED_CHANNELS
  )
  const [presetByChannel, setPresetByChannel] = useState<Record<ExtractKind, string>>(
    () => initialSession?.presetByChannel ?? DEFAULT_PRESET_BY_CHANNEL
  )
  const [channelStates, setChannelStates] = useState<Record<ExtractKind, ChannelRunState>>(() =>
    shouldRestoreSession
      ? (initialSession?.channelStates ?? createIdleChannelStates())
      : createIdleChannelStates()
  )

  const [inspectKind, setInspectKind] = useState<ExtractKind | null>(null)
  const [saveCharTarget, setSaveCharTarget] = useState<{
    imageUrl: string
    title: string
    kind: 'portrait' | 'costume' | 'work'
    sourceJobId?: string | null
  } | null>(null)
  const [inspectFocusName, setInspectFocusName] = useState(false)

  // 我的素材（用于校验拆图入库去重）
  const [vaultAssets, setVaultAssets] = useState<UserAssetDTO[]>([])
  const [, setVaultLoadedUserId] = useState<string | null>(null)

  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('gallery')
  const [selectedBrushKey, setSelectedBrushKey] = useState<string>('')
  const [extractMode, setExtractMode] = useState<ExtractWorkshopMode>(() => {
    if (initialMode === 'layers' || initialMode === 'cutout' || initialMode === 'dimensions') {
      return initialMode
    }
    if (shouldRestoreSession && initialSession?.extractMode) {
      return initialSession.extractMode
    }
    return 'dimensions'
  })
  const initialPendingDecomposeJobId = shouldRestoreSession
    ? initialSession?.pendingDecomposeJobId ?? null
    : null
  const [pendingDecomposeJobId, setPendingDecomposeJobId] = useState<string | null>(
    () => initialPendingDecomposeJobId
  )
  const [decomposingLayers, setDecomposingLayers] = useState(() =>
    Boolean(initialPendingDecomposeJobId)
  )
  const [decomposedLayers, setDecomposedLayers] = useState<PersistedDecomposedLayer[]>(() =>
    shouldRestoreSession && Array.isArray(initialSession?.decomposedLayers)
      ? initialSession.decomposedLayers
      : []
  )
  const [decomposeError, setDecomposeError] = useState<string | null>(null)
  const [layerSpec, setLayerSpec] = useState('')
  const [packingLayersZip, setPackingLayersZip] = useState(false)
  const layersSectionRef = useRef<HTMLElement | null>(null)
  const initialPendingCutoutJobId = shouldRestoreSession
    ? initialSession?.pendingCutoutJobId ?? null
    : null
  const [pendingCutoutJobId, setPendingCutoutJobId] = useState<string | null>(
    () => initialPendingCutoutJobId
  )
  const [cuttingOut, setCuttingOut] = useState(() => Boolean(initialPendingCutoutJobId))
  const [cutoutResult, setCutoutResult] = useState<PersistedCutoutResult | null>(() =>
    shouldRestoreSession ? initialSession?.cutoutResult ?? null : null
  )
  const [cutoutTarget, setCutoutTarget] = useState('')
  const [cutoutError, setCutoutError] = useState<string | null>(null)
  const cutoutSectionRef = useRef<HTMLElement | null>(null)
  const mountedRef = useRef(true)
  const decomposePollTimerRef = useRef<number | null>(null)
  const cutoutPollTimerRef = useRef<number | null>(null)
  const resumedDecomposeJobIdRef = useRef<string | null>(null)
  const resumedCutoutJobIdRef = useRef<string | null>(null)
  const decomposeAbortRef = useRef<AbortController | null>(null)
  const cutoutAbortRef = useRef<AbortController | null>(null)
  const decomposeQueuedRef = useRef(false)
  const cutoutQueuedRef = useRef(false)
  const [decomposePollNonce, setDecomposePollNonce] = useState(0)
  const [cutoutPollNonce, setCutoutPollNonce] = useState(0)
  const initialSourceAppliedRef = useRef<string | null>(
    initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))
      ? initialSourceUrl
      : null
  )

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const resultsSectionRef = useRef<HTMLElement | null>(null)
  const controllersRef = useRef<Partial<Record<ExtractKind, AbortController>>>({})
  const stopBatchRequestedRef = useRef(false)
  const archivingChannelsRef = useRef<Partial<Record<ExtractKind, boolean>>>({})
  const resumedJobIdsRef = useRef<Set<string>>(new Set())
  const channelStatesRef = useRef(channelStates)
  channelStatesRef.current = channelStates
  const sourceRef = useRef(source)
  sourceRef.current = source
  const vaultAssetsRef = useRef(vaultAssets)
  vaultAssetsRef.current = vaultAssets

  const objectUrlRef = useRef<string | null>(
    shouldRestoreSession && initialSession?.source?.previewUrl?.startsWith('blob:')
      ? initialSession.source.previewUrl
      : null
  )
  const activeSourceKeyRef = useRef<string | null>(
    shouldRestoreSession ? (initialSession?.source?.r2Key ?? null) : null
  )
  const suggestedTitlesRef = useRef<{
    r2Key: string | null
    titles: Partial<Record<ExtractKind, string>>
  }>({ r2Key: null, titles: {} })
  const userEditedTitlesRef = useRef<Partial<Record<ExtractKind, boolean>>>({})
  const savedAssetIdsRef = useRef<Partial<Record<ExtractKind, string>>>(
    !shouldRestoreSession || !initialSession
      ? {}
      : {
          pose: initialSession.channelStates.pose.savedAssetId,
          costume: initialSession.channelStates.costume.savedAssetId,
          portrait: initialSession.channelStates.portrait.savedAssetId,
          scene: initialSession.channelStates.scene.savedAssetId,
        }
  )

  // 读取平台用户并发上限，前端滑动窗口与之保持一致，避免本地抢占排队位
  const maxBatchConcurrency = useMemo(() => {
    const qCfg = mergeGenerationQueueConfig(platform.queueConfig)
    return Math.max(1, qCfg.maxUserConcurrency)
  }, [platform.queueConfig])

  // 会话级现场保留（防抖写入，卸载时立即落盘确保最新 jobId 不丢失）
  const persistPayloadRef = useRef<ExtractSessionSnapshot | null>(null)
  persistPayloadRef.current = {
    userId: user?.id ?? restoredUserIdRef.current,
    source,
    selectedChannels,
    presetByChannel,
    channelStates: settleChannelStatesForPersist(channelStates),
    extractMode,
    pendingDecomposeJobId,
    decomposedLayers,
    pendingCutoutJobId,
    cutoutResult,
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (persistPayloadRef.current) {
        const existing = readExtractSession()
        const sameUser = existing && existing.userId === persistPayloadRef.current.userId
        writeExtractSession({
          ...persistPayloadRef.current,
          pendingDecomposeJobId:
            persistPayloadRef.current.pendingDecomposeJobId ??
            (sameUser ? existing.pendingDecomposeJobId ?? null : null),
          pendingCutoutJobId:
            persistPayloadRef.current.pendingCutoutJobId ??
            (sameUser ? existing.pendingCutoutJobId ?? null : null),
        })
      }
    }, 280)
    return () => window.clearTimeout(timer)
  }, [
    user?.id,
    source,
    selectedChannels,
    presetByChannel,
    channelStates,
    extractMode,
    pendingDecomposeJobId,
    decomposedLayers,
    pendingCutoutJobId,
    cutoutResult,
  ])

  // 账号切换或退出登录时，清理上一用户的拆图现场，防止跨账号串图
  useEffect(() => {
    const curUserId = user?.id ?? null
    const prevUserId = prevUserIdRef.current
    prevUserIdRef.current = curUserId
    const switchedAccount =
      (curUserId !== null &&
        restoredUserIdRef.current !== null &&
        restoredUserIdRef.current !== curUserId) ||
      (prevUserId !== null && curUserId === null) ||
      (bootstrapLoaded && curUserId === null && restoredUserIdRef.current !== null)
    if (switchedAccount) {
      restoredUserIdRef.current = curUserId
      stopBatchRequestedRef.current = true
      initialSourceAppliedRef.current = null
      writeExtractSession(null)
      for (const ctrl of Object.values(controllersRef.current)) {
        ctrl?.abort()
      }
      controllersRef.current = {}
      resumedJobIdsRef.current.clear()
      archivingChannelsRef.current = {}
      setUploadingSource(false)
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setSource(null)
      setChannelStates(createIdleChannelStates())
      setInspectKind(null)
      savedAssetIdsRef.current = {}
      setDecomposingLayers(false)
      setPendingDecomposeJobId(null)
      setDecomposedLayers([])
      setDecomposeError(null)
      setCuttingOut(false)
      setPendingCutoutJobId(null)
      setCutoutResult(null)
      setCutoutError(null)
      resumedDecomposeJobIdRef.current = null
      resumedCutoutJobIdRef.current = null
      decomposeAbortRef.current?.abort()
      decomposeAbortRef.current = null
      cutoutAbortRef.current?.abort()
      cutoutAbortRef.current = null
      decomposeQueuedRef.current = false
      cutoutQueuedRef.current = false
      if (decomposePollTimerRef.current !== null) {
        window.clearTimeout(decomposePollTimerRef.current)
        decomposePollTimerRef.current = null
      }
      if (cutoutPollTimerRef.current !== null) {
        window.clearTimeout(cutoutPollTimerRef.current)
        cutoutPollTimerRef.current = null
      }
    } else if (curUserId !== null && restoredUserIdRef.current === null) {
      restoredUserIdRef.current = curUserId
    }
  }, [bootstrapLoaded, user?.id])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (decomposePollTimerRef.current !== null) {
        window.clearTimeout(decomposePollTimerRef.current)
        decomposePollTimerRef.current = null
      }
      if (cutoutPollTimerRef.current !== null) {
        window.clearTimeout(cutoutPollTimerRef.current)
        cutoutPollTimerRef.current = null
      }
      // 切页卸载时同步落盘（合并保留刚写入的 pending*JobId，不中止可后台续跑任务）
      if (persistPayloadRef.current) {
        const existing = readExtractSession()
        const sameUser = existing && existing.userId === persistPayloadRef.current.userId
        writeExtractSession({
          ...persistPayloadRef.current,
          pendingDecomposeJobId:
            persistPayloadRef.current.pendingDecomposeJobId ??
            (sameUser ? existing.pendingDecomposeJobId ?? null : null),
          pendingCutoutJobId:
            persistPayloadRef.current.pendingCutoutJobId ??
            (sameUser ? existing.pendingCutoutJobId ?? null : null),
        })
      }
      if (
        objectUrlRef.current &&
        liveExtractSession?.source?.previewUrl !== objectUrlRef.current
      ) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
    }
  }, [])

  const userId = user?.id ?? null
  useEffect(() => {
    if (!userId) return
    let alive = true
    fetchUserAssetsApi()
      .then((res) => {
        if (alive) {
          setVaultAssets(res.assets)
          setVaultLoadedUserId(userId)
        }
      })
      .catch(() => {
        if (alive) setVaultLoadedUserId(userId)
      })
    return () => {
      alive = false
    }
  }, [userId])

  const availableBrushes = useMemo<BrushChoice[]>(() => {
    const out: BrushChoice[] = []
    for (const prov of providers) {
      if (!prov.enabled || !prov.configured) continue
      for (const prof of prov.models) {
        if (!prof.enabled || !prof.configured) continue
        const compat = getProfileModeCompatibility(prof, 'recipe', { textFallbackEnabled: false })
        if (!compat.compatible) continue
        const non8kResolutions = prof.resolutions.filter((r) => r.resolution !== '8K')
        const resPool = non8kResolutions.length > 0 ? non8kResolutions : prof.resolutions
        const chosenRes =
          selectedResolutionByProfile[prof.profileId] ??
          prof.defaultResolution ??
          resPool[0]?.resolution ??
          null
        const resValid =
          chosenRes && resPool.some((r) => r.resolution === chosenRes)
            ? chosenRes
            : prof.defaultResolution && resPool.some((r) => r.resolution === prof.defaultResolution)
              ? prof.defaultResolution
              : resPool[0]?.resolution ?? null
        out.push({
          key: `${prov.providerId}:${prof.profileId}`,
          providerId: prov.providerId,
          profile: prof,
          resolution: resValid,
          cost: getEffectiveProfileCreditCost(prof, resValid),
        })
      }
    }
    return out
  }, [providers, selectedResolutionByProfile])

  const activeBrush = useMemo<BrushChoice | null>(() => {
    if (availableBrushes.length === 0) return null
    if (selectedBrushKey) {
      const hit = availableBrushes.find((b) => b.key === selectedBrushKey)
      if (hit) return hit
    }
    const preferredProfileId = selectedProfileByProvider[selectedProvider]
    if (preferredProfileId) {
      const hit = availableBrushes.find(
        (b) => b.providerId === selectedProvider && b.profile.profileId === preferredProfileId
      )
      if (hit) return hit
    }
    return availableBrushes.find((b) => b.providerId === selectedProvider) ?? availableBrushes[0]!
  }, [availableBrushes, selectedBrushKey, selectedProfileByProvider, selectedProvider])

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 48),
    [history]
  )

  const layerProviders = useMemo(
    () =>
      filterProvidersByCapability(
        providers,
        (m) => m.supportsLayerDecompose === true && m.supportsImageToImage !== false
      ),
    [providers]
  )

  const geminiLayerBrush = useMemo(() => {
    const prov =
      layerProviders.find((p) => p.providerId === selectedProvider) ?? layerProviders[0]
    if (!prov) return null
    const chosenId = selectedProfileByProvider[prov.providerId]
    const sorted = [...prov.models].sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    const model = (chosenId ? sorted.find((m) => m.profileId === chosenId) : null) ?? sorted[0]
    if (!model) return null
    return {
      providerId: prov.providerId,
      profileId: model.profileId,
      displayName: model.displayName,
      creditCost: getLayerDecomposeCreditCost(model.creditCost, user?.role),
    }
  }, [layerProviders, selectedProvider, selectedProfileByProvider, user?.role])

  const cutoutProviders = useMemo(
    () =>
      filterProvidersByCapability(
        providers,
        (m) => m.supportsTransparentBackground === true && m.supportsImageToImage !== false
      ),
    [providers]
  )

  const cutoutBrushChoice = useMemo<BrushChoice | null>(() => {
    const compatible = availableBrushes.filter(
      (b) => b.profile.supportsTransparentBackground === true
    )
    if (compatible.length === 0) return null
    if (activeBrush && activeBrush.profile.supportsTransparentBackground === true) {
      return activeBrush
    }
    return (
      compatible.find((b) => b.providerId === 'gemini') ??
      compatible.find((b) => b.providerId === 'gpt') ??
      compatible[0]!
    )
  }, [availableBrushes, activeBrush])

  const cutoutBrush = useMemo(() => {
    if (!cutoutBrushChoice) return null
    return {
      providerId: cutoutBrushChoice.providerId,
      profileId: cutoutBrushChoice.profile.profileId,
      displayName: cutoutBrushChoice.profile.displayName,
      resolution: cutoutBrushChoice.resolution ?? undefined,
      resolutions: cutoutBrushChoice.profile.resolutions,
      creditCost: getUserEffectiveCreditCost(cutoutBrushChoice.cost, user?.role),
    }
  }, [cutoutBrushChoice, user?.role])

  const isDimensionRunning =
    uploadingSource ||
    Object.values(channelStates).some(
      (st) =>
        st.status === 'waiting' ||
        st.status === 'uploading' ||
        st.status === 'queued' ||
        st.status === 'generating'
    )

  const isAnyRunning = isDimensionRunning || decomposingLayers || cuttingOut

  const clearDimensionResults = useCallback(() => {
    stopBatchRequestedRef.current = true
    for (const ctrl of Object.values(controllersRef.current)) {
      ctrl?.abort()
    }
    controllersRef.current = {}
    resumedJobIdsRef.current.clear()
    archivingChannelsRef.current = {}
    userEditedTitlesRef.current = {}
    savedAssetIdsRef.current = {}
    setChannelStates(createIdleChannelStates())
    setInspectKind(null)
  }, [])

  const resetForNewSource = useCallback(() => {
    stopBatchRequestedRef.current = true
    setUploadingSource(false)
    for (const ctrl of Object.values(controllersRef.current)) {
      ctrl?.abort()
    }
    controllersRef.current = {}
    decomposeAbortRef.current?.abort()
    decomposeAbortRef.current = null
    cutoutAbortRef.current?.abort()
    cutoutAbortRef.current = null
    decomposeQueuedRef.current = false
    cutoutQueuedRef.current = false
    if (decomposePollTimerRef.current !== null) {
      window.clearTimeout(decomposePollTimerRef.current)
      decomposePollTimerRef.current = null
    }
    if (cutoutPollTimerRef.current !== null) {
      window.clearTimeout(cutoutPollTimerRef.current)
      cutoutPollTimerRef.current = null
    }
    archivingChannelsRef.current = {}
    activeSourceKeyRef.current = null
    suggestedTitlesRef.current = { r2Key: null, titles: {} }
    userEditedTitlesRef.current = {}
    savedAssetIdsRef.current = {}
    setChannelStates(createIdleChannelStates())
    setInspectKind(null)
    setDecomposingLayers(false)
    setDecomposedLayers([])
    setPendingDecomposeJobId(null)
    setDecomposeError(null)
    setCuttingOut(false)
    setCutoutResult(null)
    setPendingCutoutJobId(null)
    setCutoutError(null)
    resumedDecomposeJobIdRef.current = null
    resumedCutoutJobIdRef.current = null
  }, [])

  // 切回页面后自动恢复云端运行中的「拆分图层」任务轮询
  useEffect(() => {
    const targetJobId = pendingDecomposeJobId
    if (!user?.id || !targetJobId) return
    if (resumedDecomposeJobIdRef.current === targetJobId) return
    resumedDecomposeJobIdRef.current = targetJobId
    if (decomposePollTimerRef.current !== null) {
      window.clearTimeout(decomposePollTimerRef.current)
      decomposePollTimerRef.current = null
    }
    let cancelled = false
    let round = 0
    let consecutiveErrors = 0
    const pollDecompose = async () => {
      if (!mountedRef.current || cancelled || resumedDecomposeJobIdRef.current !== targetJobId) return
      round += 1
      if (round > 120) {
        resumedDecomposeJobIdRef.current = null
        decomposeQueuedRef.current = false
        setPendingDecomposeJobId(null)
        setDecomposingLayers(false)
        patchExtractSession((prev) => ({ ...prev, pendingDecomposeJobId: null }))
        toast.info('等待超时，可稍后到「我的作品」查看拆分图层结果')
        return
      }
      try {
        const { job } = await fetchGenerationByIdApi(targetJobId)
        if (!mountedRef.current || cancelled || resumedDecomposeJobIdRef.current !== targetJobId) return
        decomposeQueuedRef.current = job.status === 'queued'
        if (job.status === 'succeeded') {
          const snapshotLayers = job.snapshot?.decomposedLayers
          const nextLayers: PersistedDecomposedLayer[] =
            Array.isArray(snapshotLayers) && snapshotLayers.length > 0
              ? snapshotLayers.map((layer) => ({ ...layer, jobId: job.id }))
              : job.imageUrl
                ? [
                    {
                      index: 0,
                      label: '背景层（空景补全）',
                      imageUrl: job.imageUrl,
                      r2Key: job.imageUrl.startsWith('/api/files/')
                        ? job.imageUrl.slice('/api/files/'.length).split('?')[0]
                        : '',
                      jobId: job.id,
                    },
                  ]
                : []
          resumedDecomposeJobIdRef.current = null
          decomposeQueuedRef.current = false
          setDecomposedLayers(nextLayers)
          setPendingDecomposeJobId(null)
          setDecomposingLayers(false)
          setDecomposeError(null)
          patchExtractSession((prev) => ({
            ...prev,
            pendingDecomposeJobId: null,
            decomposedLayers: nextLayers,
          }))
          void refreshHistory()
          void refreshBootstrap()
          playInkStamp()
          toast.success(
            nextLayers.length > 0
              ? `已拆出 ${nextLayers.length} 个独立透明图层`
              : '拆分图层已完成，可在「我的作品」查看'
          )
          return
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          const errMsg = job.errorMessage || '拆分图层失败，积分已退还'
          resumedDecomposeJobIdRef.current = null
          decomposeQueuedRef.current = false
          setPendingDecomposeJobId(null)
          setDecomposingLayers(false)
          setDecomposeError(errMsg)
          patchExtractSession((prev) => ({ ...prev, pendingDecomposeJobId: null }))
          toast.error(errMsg)
          void refreshBootstrap()
          return
        }
        consecutiveErrors = 0
        decomposePollTimerRef.current = window.setTimeout(() => void pollDecompose(), 2500)
      } catch (err) {
        if (!mountedRef.current || cancelled || resumedDecomposeJobIdRef.current !== targetJobId) return
        const isFatal =
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        consecutiveErrors += 1
        if (isFatal || consecutiveErrors >= 3) {
          resumedDecomposeJobIdRef.current = null
          decomposeQueuedRef.current = false
          setPendingDecomposeJobId(null)
          setDecomposingLayers(false)
          patchExtractSession((prev) => ({ ...prev, pendingDecomposeJobId: null }))
          toast.error('拆分图层进度查询中断，请稍后在「我的作品」查看结果')
          return
        }
        decomposePollTimerRef.current = window.setTimeout(() => void pollDecompose(), 3500)
      }
    }
    void pollDecompose()
    return () => {
      cancelled = true
      if (decomposePollTimerRef.current !== null) {
        window.clearTimeout(decomposePollTimerRef.current)
        decomposePollTimerRef.current = null
      }
    }
  }, [pendingDecomposeJobId, decomposePollNonce, refreshBootstrap, refreshHistory, user?.id])

  // 切回页面后自动恢复云端运行/排队中的「透明抠图」任务轮询
  useEffect(() => {
    const targetJobId = pendingCutoutJobId
    if (!user?.id || !targetJobId) return
    if (resumedCutoutJobIdRef.current === targetJobId) return
    resumedCutoutJobIdRef.current = targetJobId
    if (cutoutPollTimerRef.current !== null) {
      window.clearTimeout(cutoutPollTimerRef.current)
      cutoutPollTimerRef.current = null
    }
    let cancelled = false
    let round = 0
    let consecutiveErrors = 0
    const pollCutout = async () => {
      if (!mountedRef.current || cancelled || resumedCutoutJobIdRef.current !== targetJobId) return
      round += 1
      if (round > 100) {
        resumedCutoutJobIdRef.current = null
        cutoutQueuedRef.current = false
        setPendingCutoutJobId(null)
        setCuttingOut(false)
        patchExtractSession((prev) => ({ ...prev, pendingCutoutJobId: null }))
        toast.info('等待超时，可稍后到「我的作品」查看抠图结果')
        return
      }
      try {
        const { job } = await fetchGenerationByIdApi(targetJobId)
        if (!mountedRef.current || cancelled || resumedCutoutJobIdRef.current !== targetJobId) return
        cutoutQueuedRef.current = job.status === 'queued'
        if (job.status === 'succeeded' && job.imageUrl) {
          const outUrl = job.imageUrl
          const outR2Key = outUrl.startsWith('/api/files/')
            ? outUrl.slice('/api/files/'.length).split('?')[0]
            : undefined
          const nextCutout: PersistedCutoutResult = {
            jobId: job.id,
            imageUrl: outUrl,
            r2Key: outR2Key,
          }
          resumedCutoutJobIdRef.current = null
          cutoutQueuedRef.current = false
          setCutoutResult(nextCutout)
          setPendingCutoutJobId(null)
          setCuttingOut(false)
          setCutoutError(null)
          patchExtractSession((prev) => ({
            ...prev,
            pendingCutoutJobId: null,
            cutoutResult: nextCutout,
          }))
          void refreshHistory()
          void refreshBootstrap()
          playInkStamp()
          toast.success('透明抠图完成')
          return
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          const errMsg = job.errorMessage || '透明抠图失败，积分已退还'
          resumedCutoutJobIdRef.current = null
          cutoutQueuedRef.current = false
          setPendingCutoutJobId(null)
          setCuttingOut(false)
          setCutoutError(errMsg)
          patchExtractSession((prev) => ({ ...prev, pendingCutoutJobId: null }))
          toast.error(errMsg)
          void refreshBootstrap()
          return
        }
        consecutiveErrors = 0
        cutoutPollTimerRef.current = window.setTimeout(() => void pollCutout(), 2500)
      } catch (err) {
        if (!mountedRef.current || cancelled || resumedCutoutJobIdRef.current !== targetJobId) return
        const isFatal =
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        consecutiveErrors += 1
        if (isFatal || consecutiveErrors >= 3) {
          resumedCutoutJobIdRef.current = null
          cutoutQueuedRef.current = false
          setPendingCutoutJobId(null)
          setCuttingOut(false)
          patchExtractSession((prev) => ({ ...prev, pendingCutoutJobId: null }))
          toast.error('透明抠图进度查询中断，请稍后在「我的作品」查看结果')
          return
        }
        cutoutPollTimerRef.current = window.setTimeout(() => void pollCutout(), 3500)
      }
    }
    void pollCutout()
    return () => {
      cancelled = true
      if (cutoutPollTimerRef.current !== null) {
        window.clearTimeout(cutoutPollTimerRef.current)
        cutoutPollTimerRef.current = null
      }
    }
  }, [pendingCutoutJobId, cutoutPollNonce, refreshBootstrap, refreshHistory, user?.id])

  const applyLocalFile = useCallback(
    (file: File) => {
      if (isAnyRunning) {
        toast.info('拆图进行中，请等待当前任务完成后再更换参考图')
        return
      }
      if (!file.type.startsWith('image/')) {
        toast.error('请上传 PNG / JPG / WebP 等图片文件')
        return
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error('单张参考图请控制在 15 MB 以内')
        return
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
      const previewUrl = URL.createObjectURL(file)
      objectUrlRef.current = previewUrl
      setSource({
        previewUrl,
        file,
        filename: file.name || 'reference.png',
        sourceBadge: '本地上传',
      })
      resetForNewSource()
      playCameraShutter()
      void readImageDimensions(previewUrl).then((dims) => {
        if (!dims) return
        setSource((prev) =>
          prev && prev.previewUrl === previewUrl
            ? { ...prev, width: dims.width, height: dims.height }
            : prev
        )
      })
    },
    [isAnyRunning, resetForNewSource]
  )

  const applyPlatformImageAsSource = useCallback(
    ({
      imageUrl,
      title,
      sourceKind,
      sourceBadge,
    }: {
      imageUrl: string
      title: string
      sourceKind: 'gallery' | 'works' | 'vault' | 'passed'
      sourceBadge?: string
    }) => {
      if (isAnyRunning) {
        toast.info('拆图进行中，请等待当前任务完成后再更换参考图')
        return
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      const nextDraft = createSourceDraftFromUrl(imageUrl, title, sourceKind)
      setSource(sourceBadge ? { ...nextDraft, sourceBadge } : nextDraft)
      resetForNewSource()
      playCameraShutter()
      void readImageDimensions(imageUrl).then((dims) => {
        if (!dims) return
        setSource((prev) =>
          prev && prev.previewUrl === imageUrl
            ? { ...prev, width: dims.width, height: dims.height }
            : prev
        )
      })
    },
    [isAnyRunning, resetForNewSource]
  )

  const authPromptedSourceRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user || !initialSourceUrl?.startsWith('/api/files/')) return
    if (authPromptedSourceRef.current === initialSourceUrl) return
    authPromptedSourceRef.current = initialSourceUrl
    toast.info('请先登录后加载带入参考图')
    openAuthModal('login')
  }, [bootstrapLoaded, user, initialSourceUrl, openAuthModal])

  const initialModeAppliedRef = useRef<ExtractWorkshopMode | undefined>(initialMode)
  useEffect(() => {
    if (!initialMode || initialMode === initialModeAppliedRef.current) return
    if (initialMode === 'layers' || initialMode === 'cutout' || initialMode === 'dimensions') {
      initialModeAppliedRef.current = initialMode
      setExtractMode(initialMode)
    }
  }, [initialMode])

  useEffect(() => {
    if (!initialSourceUrl || initialSourceAppliedRef.current === initialSourceUrl) return
    if (initialSourceUrl.startsWith('/api/files/') && !user) return
    initialSourceAppliedRef.current = initialSourceUrl
    // 若与当前参考图一致则保留现有拆解现场
    if (
      sourceRef.current &&
      (sourceRef.current.previewUrl === initialSourceUrl ||
        sourceRef.current.uploadedUrl === initialSourceUrl)
    ) {
      return
    }
    applyPlatformImageAsSource({
      imageUrl: initialSourceUrl,
      title: '参考图',
      sourceKind: 'passed',
    })
  }, [initialSourceUrl, user, applyPlatformImageAsSource])

  // 为初始带入或恢复的参考图后台补齐自然尺寸，不阻塞即时预览
  const sourcePreviewUrlForDims = source?.previewUrl ?? null
  const sourceHasDims = Boolean(source?.width && source?.height)
  useEffect(() => {
    if (!sourcePreviewUrlForDims || sourceHasDims) return
    let alive = true
    void readImageDimensions(sourcePreviewUrlForDims).then((dims) => {
      if (!alive || !dims) return
      setSource((prev) =>
        prev && prev.previewUrl === sourcePreviewUrlForDims
          ? { ...prev, width: dims.width, height: dims.height }
          : prev
      )
    })
    return () => {
      alive = false
    }
  }, [sourcePreviewUrlForDims, sourceHasDims])

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('[role="dialog"]'))
      ) {
        return
      }
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            e.preventDefault()
            void applyLocalFile(file)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [applyLocalFile])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) void applyLocalFile(file)
    e.target.value = ''
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void applyLocalFile(file)
  }

  const handleSelectBrushProvider = useCallback(
    (providerId: ImageProviderId) => {
      const preferredProfileId = selectedProfileByProvider[providerId]
      if (extractMode === 'layers') {
        const prov = layerProviders.find((p) => p.providerId === providerId)
        if (prov) {
          setSelectedProvider(providerId)
        } else {
          toast.info('该分组暂无支持拆分图层的画笔，已保持当前可用画笔')
        }
        return
      }
      const pool =
        extractMode === 'cutout'
          ? availableBrushes.filter((b) => b.profile.supportsTransparentBackground === true)
          : availableBrushes
      const matchingBrush =
        (preferredProfileId
          ? pool.find(
              (b) => b.providerId === providerId && b.profile.profileId === preferredProfileId
            )
          : null) ?? pool.find((b) => b.providerId === providerId)
      if (matchingBrush) {
        setSelectedProvider(providerId)
        setSelectedBrushKey(matchingBrush.key)
      } else {
        toast.info(
          extractMode === 'cutout'
            ? '该分组暂无支持透明抠图的画笔，已保持当前可用画笔'
            : '该分组暂无支持拆图的画笔，已保持当前可用画笔'
        )
      }
    },
    [availableBrushes, extractMode, layerProviders, selectedProfileByProvider, setSelectedProvider]
  )

  const handleSelectBrushProfile = useCallback(
    (providerId: ImageProviderId, profileId: string) => {
      if (extractMode === 'layers') {
        const prov = layerProviders.find((p) => p.providerId === providerId)
        const model = prov?.models.find((m) => m.profileId === profileId)
        if (model) {
          setSelectedProvider(providerId)
          setSelectedProfileForProvider(providerId, profileId)
        } else {
          toast.info('该画笔暂不支持拆分图层')
        }
        return
      }
      const pool =
        extractMode === 'cutout'
          ? availableBrushes.filter((b) => b.profile.supportsTransparentBackground === true)
          : availableBrushes
      const hit = pool.find(
        (b) => b.providerId === providerId && b.profile.profileId === profileId
      )
      if (hit) {
        setSelectedProvider(providerId)
        setSelectedProfileForProvider(providerId, profileId)
        setSelectedBrushKey(hit.key)
      } else {
        toast.info(
          extractMode === 'cutout'
            ? '该画笔暂不支持透明背景抠图'
            : '该画笔仅支持纯文生图，请选择支持图生图的画笔'
        )
      }
    },
    [availableBrushes, extractMode, layerProviders, setSelectedProfileForProvider, setSelectedProvider]
  )

  const activeChannelList = useMemo(
    () => EXTRACT_CHANNEL_SPECS.filter((ch) => selectedChannels[ch.id]),
    [selectedChannels]
  )

  const extractedReadyCount = Object.values(channelStates).filter(
    (st) => st.status === 'succeeded' && Boolean(st.resultUrl)
  ).length

  const activeResultChannels = EXTRACT_CHANNEL_SPECS.filter(
    (ch) => channelStates[ch.id].status !== 'idle'
  )
  const hasAnyExtractActivity = activeResultChannels.length > 0
  const totalCost = activeBrush
    ? getUserEffectiveCreditCost(activeBrush.cost * activeChannelList.length, user?.role)
    : 0

  const ensureSourceUploaded = async (): Promise<{
    url: string
    r2Key?: string
    width?: number
    height?: number
  }> => {
    if (!source) throw new Error('请先放入一张参考图')
    if (source.uploadedUrl && source.r2Key) {
      return {
        url: source.uploadedUrl,
        r2Key: source.r2Key,
        width: source.width,
        height: source.height,
      }
    }
    let fileToUpload: Blob | File | undefined = source.file
    if (!fileToUpload) {
      const isSameOrigin =
        source.previewUrl.startsWith('/') ||
        source.previewUrl.startsWith(window.location.origin)
      try {
        const resp = await fetch(
          source.previewUrl,
          isSameOrigin ? { credentials: 'include' } : undefined
        )
        if (!resp.ok) {
          throw new Error('读取参考图失败，请重新选图或改用本地上传')
        }
        fileToUpload = await resp.blob()
      } catch (err) {
        // 外部公网图片受浏览器 CORS 限制时，交由服务端直接抓取
        if (/^https:\/\//i.test(source.previewUrl)) {
          return {
            url: source.previewUrl,
            width: source.width,
            height: source.height,
          }
        }
        throw err
      }
    }
    const prepared = await compressReferenceBlob(fileToUpload, source.filename)
    const width = prepared.width ?? source.width
    const height = prepared.height ?? source.height
    const uploaded = await uploadReferenceFileApi({
      file: prepared.file,
      filename: prepared.filename,
      purpose: 'extra',
      width,
      height,
    })
    setSource((prev) =>
      prev
        ? {
            ...prev,
            uploadedUrl: uploaded.url,
            r2Key: uploaded.r2Key,
            width: width ?? prev.width,
            height: height ?? prev.height,
          }
        : prev
    )
    return { url: uploaded.url, r2Key: uploaded.r2Key, width, height }
  }

  const resolvePreferredTitle = useCallback(
    (channelId: ExtractKind, sourceR2Key?: string) => {
      if (
        sourceR2Key &&
        suggestedTitlesRef.current.r2Key === sourceR2Key &&
        suggestedTitlesRef.current.titles[channelId]
      ) {
        return suggestedTitlesRef.current.titles[channelId]!
      }
      return buildFallbackExtractTitle(channelId, source)
    },
    [source]
  )

  // 并行调用视觉命名接口，为 4 个拆解维度生成类似官方参考库的中文素材名（失败静默降级，不阻塞出图）
  const fetchAutoTitlesForSource = useCallback(async (r2Key: string) => {
    if (!r2Key || suggestedTitlesRef.current.r2Key === r2Key) return
    activeSourceKeyRef.current = r2Key
    try {
      const res = await nameExtractedAssetsApi(r2Key)
      if (activeSourceKeyRef.current !== r2Key) return
      const titles = res.titles || {}
      suggestedTitlesRef.current = { r2Key, titles }
      const entries = (Object.entries(titles) as Array<[ExtractKind, string | undefined]>).filter(
        (entry): entry is [ExtractKind, string] => Boolean(entry[1])
      )
      if (entries.length === 0) return

      setChannelStates((prev) => {
        let changed = false
        const next = { ...prev }
        for (const [dim, smartTitle] of entries) {
          if (userEditedTitlesRef.current[dim]) continue
          if (next[dim].status === 'idle') continue
          if (next[dim].saveTitle !== smartTitle) {
            next[dim] = { ...next[dim], saveTitle: smartTitle }
            changed = true
          }
        }
        return changed ? next : prev
      })

      for (const [dim, smartTitle] of entries) {
        if (userEditedTitlesRef.current[dim]) continue
        const savedId = savedAssetIdsRef.current[dim]
        if (!savedId) continue
        void updateUserAssetApi(savedId, { title: smartTitle })
          .then((updated) => {
            if (!updated.asset) return
            setVaultAssets((prev) =>
              prev.map((a) => (a.id === updated.asset!.id ? updated.asset! : a))
            )
            invalidateUserAssetsQueries(queryClient)
          })
          .catch(() => {
            // 同步名称失败不影响主流程
          })
      }
    } catch {
      // 视觉命名失败时自动保留干净的兜底名称
    }
  }, [queryClient])

  const archiveExtractedResultToVault = useCallback(
    async (params: {
      channel: ExtractKind
      preset: { id: string; label: string }
      resultUrl: string
      resultR2Key?: string
      sourceR2Key?: string
      jobId: string
      title: string
    }) => {
      const { channel, preset, resultUrl, resultR2Key, sourceR2Key, jobId, title } = params
      if (savedAssetIdsRef.current[channel] || archivingChannelsRef.current[channel]) return
      const existing = vaultAssetsRef.current.find(
        (a) => a.sourceJobId === jobId || (resultUrl && a.imageUrl === resultUrl)
      )
      if (existing) {
        savedAssetIdsRef.current[channel] = existing.id
        setChannelStates((prev) => ({
          ...prev,
          [channel]: { ...prev[channel], savedAssetId: existing.id, saving: false },
        }))
        return
      }
      archivingChannelsRef.current[channel] = true
      setChannelStates((prev) => ({
        ...prev,
        [channel]: { ...prev[channel], saving: true },
      }))
      try {
        const created = await createUserAssetApi({
          dimension: channel,
          assetFormat: 'image',
          subType: preset.id,
          title,
          r2Key: resultR2Key ?? null,
          imageUrl: resultUrl,
          tags: [preset.label],
          sourceJobId: jobId,
        })
        savedAssetIdsRef.current[channel] = created.asset.id
        setChannelStates((prev) => ({
          ...prev,
          [channel]: {
            ...prev[channel],
            savedAssetId: created.asset.id,
            saving: false,
          },
        }))
        setVaultAssets((prev) =>
          prev.some((a) => a.id === created.asset.id) ? prev : [created.asset, ...prev]
        )
        void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
        // 若视觉命名恰好在自动归档期间返回，补刷一次正式素材库名称
        const latestSmart =
          sourceR2Key && suggestedTitlesRef.current.r2Key === sourceR2Key
            ? suggestedTitlesRef.current.titles[channel]
            : undefined
        if (latestSmart && latestSmart !== title && !userEditedTitlesRef.current[channel]) {
          const updated = await updateUserAssetApi(created.asset.id, { title: latestSmart }).catch(
            () => null
          )
          if (updated?.asset) {
            setVaultAssets((prev) =>
              prev.map((a) => (a.id === updated.asset!.id ? updated.asset! : a))
            )
            invalidateUserAssetsQueries(queryClient)
          }
        }
      } catch {
        // 自动归档失败时复位 saving 状态，允许手动点「存为素材」重试
        setChannelStates((prev) => ({
          ...prev,
          [channel]: { ...prev[channel], saving: false },
        }))
      } finally {
        archivingChannelsRef.current[channel] = false
      }
    },
    [queryClient]
  )

  const pollExtractJob = useCallback(
    async (params: {
      channel: ExtractChannelSpec
      jobId: string
      preset: ExtractPresetOption
      sourceR2Key?: string
      immediate?: boolean
      controller?: AbortController
    }) => {
      const { channel, jobId, preset, sourceR2Key, immediate = false } = params
      const controller =
        params.controller ??
        (() => {
          controllersRef.current[channel.id]?.abort()
          const c = new AbortController()
          controllersRef.current[channel.id] = c
          return c
        })()

      let consecutiveErrors = 0
      for (let round = 0; round < 90; round++) {
        if (controller.signal.aborted) return
        if (round > 0 || !immediate) {
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted) return
        }
        try {
          const polled = await fetchGenerationByIdApi(jobId)
          consecutiveErrors = 0
          if (controller.signal.aborted) return

          if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
            const resultR2Key = polled.job.imageUrl.startsWith('/api/files/')
              ? polled.job.imageUrl.slice('/api/files/'.length)
              : undefined
            const fallbackLabel = formatExtractJobLabel(polled.job)
            const resolvedTitle =
              resolvePreferredTitle(channel.id, sourceR2Key) || fallbackLabel
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                status: 'succeeded',
                presetId: preset.id,
                presetLabel: preset.label,
                resultUrl: polled.job.imageUrl,
                resultR2Key,
                jobId: polled.job.id,
                injected: false,
                saveTitle: userEditedTitlesRef.current[channel.id]
                  ? prev[channel.id].saveTitle || resolvedTitle
                  : resolvedTitle,
              },
            }))
            playInkStamp()
            void refreshBootstrap()
            void refreshHistory()
            const finalTitle = userEditedTitlesRef.current[channel.id]
              ? channelStatesRef.current[channel.id]?.saveTitle || resolvedTitle
              : resolvedTitle
            void archiveExtractedResultToVault({
              channel: channel.id,
              preset,
              resultUrl: polled.job.imageUrl,
              resultR2Key,
              sourceR2Key,
              jobId: polled.job.id,
              title: finalTitle,
            })
            return
          }

          if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
            const refunded = polled.job.creditsRefunded > 0
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                status: 'failed',
                presetId: preset.id,
                presetLabel: preset.label,
                jobId: polled.job.id,
                failureKind: 'extract',
                refunded,
                errorMessage:
                  polled.job.errorMessage ||
                  (refunded ? '拆解失败，积分已自动退还' : '拆解未完成，可重试这项'),
              },
            }))
            void refreshBootstrap()
            void refreshHistory()
            return
          }

          setChannelStates((prev) => ({
            ...prev,
            [channel.id]: {
              ...prev[channel.id],
              status: polled.job.status === 'queued' ? 'queued' : 'generating',
              jobId: polled.job.id,
              progressText:
                polled.job.status === 'queued'
                  ? polled.job.queueInfo && polled.job.queueInfo.aheadCount > 0
                    ? `云端排队中（前方 ${polled.job.queueInfo.aheadCount} 项）…`
                    : '云端排队中…'
                  : polled.job.liveProgress?.message || `正在拆解${channel.label}…`,
            },
          }))
        } catch (err) {
          if (controller.signal.aborted) return
          const fatal =
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          consecutiveErrors += 1
          if (fatal || consecutiveErrors >= 3) {
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                status: 'failed',
                presetId: preset.id,
                presetLabel: preset.label,
                jobId,
                failureKind: 'extract',
                refunded: false,
                errorMessage: rewriteExtractDisconnectMessage(
                  err instanceof Error
                    ? err.message
                    : '获取拆图进度失败，可在「我的作品」查看结果'
                ),
              },
            }))
            void refreshBootstrap()
            void refreshHistory()
            return
          }
        }
      }

      if (controller.signal.aborted) return
      setChannelStates((prev) => ({
        ...prev,
        [channel.id]: {
          status: 'failed',
          presetId: preset.id,
          presetLabel: preset.label,
          jobId,
          failureKind: 'timeout',
          refunded: false,
          errorMessage: '等待超时，任务可能仍在云端处理，可在「我的作品」查看结果或退还状态',
        },
      }))
      void refreshBootstrap()
      void refreshHistory()
    },
    [archiveExtractedResultToVault, refreshBootstrap, refreshHistory, resolvePreferredTitle]
  )

  // 页面刷新后自动恢复仍在云端运行/排队的拆图任务轮询
  useEffect(() => {
    if (!userId) return
    const snapshot = channelStatesRef.current
    for (const ch of EXTRACT_CHANNEL_SPECS) {
      const st = snapshot[ch.id]
      if (
        (st.status === 'queued' || st.status === 'generating') &&
        st.jobId &&
        !resumedJobIdsRef.current.has(st.jobId)
      ) {
        resumedJobIdsRef.current.add(st.jobId)
        const preset =
          ch.presets.find((p) => p.id === (st.presetId ?? presetByChannel[ch.id])) ??
          ch.presets[0]!
        void pollExtractJob({
          channel: ch,
          jobId: st.jobId,
          preset,
          sourceR2Key: sourceRef.current?.r2Key,
          immediate: true,
        })
      }
    }
  }, [userId, pollExtractJob, presetByChannel])

  const skippedChannelsRef = useRef<Set<ExtractKind>>(new Set())

  const handleStopWaiting = useCallback(
    (onlyChannel?: ExtractKind) => {
      const targetIds: ExtractKind[] = onlyChannel
        ? [onlyChannel]
        : EXTRACT_CHANNEL_SPECS.map((c) => c.id)
      if (!onlyChannel) {
        stopBatchRequestedRef.current = true
        setUploadingSource(false)
      } else {
        skippedChannelsRef.current.add(onlyChannel)
      }
      for (const chId of targetIds) {
        controllersRef.current[chId]?.abort()
        delete controllersRef.current[chId]
        const curState = channelStatesRef.current[chId]
        if (curState?.status === 'queued' && curState.jobId) {
          void cancelQueuedGenerationApi(curState.jobId)
            .then(() => {
              void refreshBootstrap()
            })
            .catch(() => {})
        }
      }
      setChannelStates((prev) => {
        const next = { ...prev }
        let changed = false
        for (const chId of targetIds) {
          const st = next[chId]
          if (st.status === 'waiting' || st.status === 'uploading') {
            next[chId] = { status: 'idle' }
            changed = true
          } else if (st.status === 'queued' || st.status === 'generating') {
            next[chId] = {
              ...st,
              status: 'failed',
              failureKind: 'aborted',
              refunded: false,
              errorMessage: st.jobId
                ? '已停止等待，若云端任务已开始可在「我的作品」查看结果'
                : '已停止等待',
            }
            changed = true
          }
        }
        return changed ? next : prev
      })
      void refreshHistory()
      toast.info('已停止等待，可在「我的作品」查看结果')
    },
    [refreshHistory]
  )

  const runSingleChannel = async (
    channel: ExtractChannelSpec,
    uploadedRef: { url: string; r2Key?: string; width?: number; height?: number },
    brush: BrushChoice
  ) => {
    const presetId = presetByChannel[channel.id]
    const preset = channel.presets.find((p) => p.id === presetId) ?? channel.presets[0]!

    controllersRef.current[channel.id]?.abort()
    const controller = new AbortController()
    controllersRef.current[channel.id] = controller
    savedAssetIdsRef.current[channel.id] = undefined
    userEditedTitlesRef.current[channel.id] = false

    const initialTitle = resolvePreferredTitle(channel.id, uploadedRef.r2Key)
    const aspectRatio = resolveExtractAspectRatio(
      uploadedRef.width ?? source?.width,
      uploadedRef.height ?? source?.height,
      channel.id
    )
    let capturedJobId: string | undefined

    setChannelStates((prev) => ({
      ...prev,
      [channel.id]: {
        status: 'generating',
        presetId: preset.id,
        presetLabel: preset.label,
        progressText: `正在拆解${channel.label}…`,
        saveTitle: initialTitle,
      },
    }))

    try {
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'extract',
          extractLabel: initialTitle,
          extractPresetId: preset.id,
          userPrompt: '',
          provider: brush.providerId,
          modelProfileId: brush.profile.profileId,
          resolution: brush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio,
          sceneNote: '',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `extract_src_${channel.id}`,
                url: uploadedRef.url,
                r2Key: uploadedRef.r2Key,
                name: '参考图',
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (p.jobId) capturedJobId = p.jobId
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                ...prev[channel.id],
                status: p.stage === 'queued' ? 'queued' : 'generating',
                progressText: p.message || `正在拆解${channel.label}…`,
                jobId: p.jobId ?? prev[channel.id].jobId,
              },
            }))
          },
        }
      )

      if (res.kind === 'done' && res.job.imageUrl) {
        const resultR2Key = res.job.imageUrl.startsWith('/api/files/')
          ? res.job.imageUrl.slice('/api/files/'.length)
          : undefined
        const resolvedTitle = resolvePreferredTitle(channel.id, uploadedRef.r2Key)
        setChannelStates((prev) => ({
          ...prev,
          [channel.id]: {
            status: 'succeeded',
            presetId: preset.id,
            presetLabel: preset.label,
            resultUrl: res.job.imageUrl,
            resultR2Key,
            jobId: res.job.id,
            injected: false,
            saveTitle: userEditedTitlesRef.current[channel.id]
              ? prev[channel.id].saveTitle || resolvedTitle
              : resolvedTitle,
          },
        }))
        playInkStamp()
        void refreshBootstrap()
        void refreshHistory()
        void archiveExtractedResultToVault({
          channel: channel.id,
          preset,
          resultUrl: res.job.imageUrl,
          resultR2Key,
          sourceR2Key: uploadedRef.r2Key,
          jobId: res.job.id,
          title: resolvedTitle,
        })
        return
      }

      if (res.kind === 'queued') {
        const queuedJobId = res.job.id
        capturedJobId = queuedJobId
        resumedJobIdsRef.current.add(queuedJobId)
        setChannelStates((prev) => ({
          ...prev,
          [channel.id]: {
            ...prev[channel.id],
            status: 'queued',
            jobId: queuedJobId,
            progressText:
              res.queueInfo.aheadCount > 0
                ? `云端排队中（前方 ${res.queueInfo.aheadCount} 项）…`
                : '云端排队中…',
          },
        }))
        void refreshHistory()
        await pollExtractJob({
          channel,
          jobId: queuedJobId,
          preset,
          sourceR2Key: uploadedRef.r2Key,
          immediate: false,
          controller,
        })
      }
    } catch (err) {
      if (controller.signal.aborted) return
      // 若流式连接中途断开但已拿到 jobId，自动切入轮询继续恢复结果
      const isStreamDisconnect =
        err instanceof ApiError && (err.status === 502 || err.message.includes('断开'))
      if (isStreamDisconnect && capturedJobId) {
        resumedJobIdsRef.current.add(capturedJobId)
        setChannelStates((prev) => ({
          ...prev,
          [channel.id]: {
            ...prev[channel.id],
            status: 'generating',
            jobId: capturedJobId,
            progressText: '连接重连中，正在同步拆图进度…',
          },
        }))
        await pollExtractJob({
          channel,
          jobId: capturedJobId,
          preset,
          sourceR2Key: uploadedRef.r2Key,
          immediate: true,
          controller,
        })
        return
      }
      const refunded = err instanceof ApiError ? Boolean(err.refunded) : false
      const rawMessage = err instanceof Error ? err.message : '拆解失败'
      setChannelStates((prev) => ({
        ...prev,
        [channel.id]: {
          status: 'failed',
          presetId: preset.id,
          presetLabel: preset.label,
          jobId: (err instanceof ApiError && err.jobId) || capturedJobId,
          failureKind: 'extract',
          refunded,
          errorMessage: rewriteExtractDisconnectMessage(rawMessage),
        },
      }))
      void refreshBootstrap()
      void refreshHistory()
    }
  }

  // 滑动窗口并发池：严格遵守后台用户并发上限（最多同时跑 2 项），其余本地温和接力，避免自己排自己队或触发 429
  const handleExtractSelected = async (onlyChannel?: ExtractKind) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.error('请先上传本地图，或从画廊、我的作品选一张参考图')
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }
    const targets = onlyChannel
      ? EXTRACT_CHANNEL_SPECS.filter((c) => c.id === onlyChannel)
      : activeChannelList
    if (targets.length === 0) {
      toast.error('请先选择至少一个拆解维度')
      return
    }
    const neededCredits = getUserEffectiveCreditCost(activeBrush.cost * targets.length, user.role)
    if (user.role !== 'admin' && user.creditBalance < neededCredits) {
      toast.error(`积分不足：本次需要 ${neededCredits} 积分，当前剩余 ${user.creditBalance} 积分`)
      openAccountModal('redeem')
      return
    }

    stopBatchRequestedRef.current = false
    playCameraShutter()

    const prevTargetSnapshots: Partial<Record<ExtractKind, ChannelRunState>> = {}
    for (const ch of targets) {
      prevTargetSnapshots[ch.id] = channelStatesRef.current[ch.id]
    }

    const needsUpload = !(source.uploadedUrl && source.r2Key)
    let uploadedRef: { url: string; r2Key?: string; width?: number; height?: number }

    if (needsUpload) {
      setUploadingSource(true)
      // 上传期间仅对尚无成图的频道显示上传中；单频道重试时保留旧成图直到上传成功
      setChannelStates((prev) => {
        const next = { ...prev }
        let changed = false
        for (const ch of targets) {
          if (next[ch.id].status === 'succeeded' && next[ch.id].resultUrl) continue
          const chosenPreset =
            ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
          next[ch.id] = {
            status: 'uploading',
            presetId: chosenPreset.id,
            presetLabel: chosenPreset.label,
            progressText: '准备参考图中…',
          }
          changed = true
        }
        return changed ? next : prev
      })

      try {
        uploadedRef = await ensureSourceUploaded()
      } catch (err) {
        setUploadingSource(false)
        const msg = err instanceof Error ? err.message : '上传参考图失败'
        toast.error(msg)
        setChannelStates((prev) => {
          const next = { ...prev }
          for (const ch of targets) {
            const old = prevTargetSnapshots[ch.id]
            if (old?.status === 'succeeded' && old.resultUrl) {
              next[ch.id] = old
            } else {
              const chosenPreset =
                ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
              next[ch.id] = {
                status: 'failed',
                presetId: chosenPreset.id,
                presetLabel: chosenPreset.label,
                failureKind: 'upload',
                refunded: false,
                errorMessage: msg,
              }
            }
          }
          return next
        })
        return
      }
      setUploadingSource(false)
      if (stopBatchRequestedRef.current) return
    } else {
      uploadedRef = {
        url: source.uploadedUrl!,
        r2Key: source.r2Key,
        width: source.width,
        height: source.height,
      }
    }

    skippedChannelsRef.current.clear()
    for (let i = 0; i < targets.length; i++) {
      const ch = targets[i]!
      const chosenPreset =
        ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
      const inFirstWave = i < maxBatchConcurrency
      savedAssetIdsRef.current[ch.id] = undefined
      setChannelStates((prev) => ({
        ...prev,
        [ch.id]: {
          status: inFirstWave ? 'generating' : 'waiting',
          presetId: chosenPreset.id,
          presetLabel: chosenPreset.label,
          progressText: inFirstWave ? `正在拆解${ch.label}…` : '等待前项完成自动接力…',
        },
      }))
    }

    window.requestAnimationFrame(() => {
      resultsSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'nearest',
      })
    })

    // 并发触发一次原型图视觉编目命名（与生图并行，零额外等待）
    if (uploadedRef.r2Key) {
      void fetchAutoTitlesForSource(uploadedRef.r2Key)
    }

    // 滑动窗口接力执行器：同时最多运行 maxBatchConcurrency 个，完成后立刻顶进下一项
    let cursor = 0
    const workerCount = Math.min(maxBatchConcurrency, targets.length)
    const runWorker = async (workerIdx: number) => {
      if (workerIdx > 0) {
        // 轻微错峰发起请求，降低同秒并发撞车概率
        await new Promise((r) => window.setTimeout(r, workerIdx * 200))
      }
      while (cursor < targets.length && !stopBatchRequestedRef.current) {
        const nextIdx = cursor
        cursor += 1
        const ch = targets[nextIdx]!
        if (skippedChannelsRef.current.has(ch.id)) continue
        await runSingleChannel(ch, uploadedRef, activeBrush)
      }
    }

    await Promise.all(Array.from({ length: workerCount }, (_, idx) => runWorker(idx)))
  }

  const handleSaveChannelToVault = async (channelId: ExtractKind) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    const st = channelStates[channelId]
    if (!st.resultUrl || st.saving || archivingChannelsRef.current[channelId]) return
    const spec = EXTRACT_CHANNEL_SPECS.find((c) => c.id === channelId)!
    const effectivePresetId = st.presetId ?? presetByChannel[channelId]
    const preset = spec.presets.find((p) => p.id === effectivePresetId) ?? spec.presets[0]!
    const presetLabel = st.presetLabel ?? preset.label
    const cleanTitle = (st.saveTitle || resolvePreferredTitle(channelId, source?.r2Key)).trim()
    if (!cleanTitle) {
      toast.error('请先给这份素材起个名字')
      return
    }
    archivingChannelsRef.current[channelId] = true
    setChannelStates((prev) => ({
      ...prev,
      [channelId]: { ...prev[channelId], saving: true },
    }))
    try {
      if (st.savedAssetId) {
        const updated = await updateUserAssetApi(st.savedAssetId, { title: cleanTitle })
        setChannelStates((prev) => ({
          ...prev,
          [channelId]: { ...prev[channelId], saving: false, saveTitle: cleanTitle },
        }))
        if (updated.asset) {
          setVaultAssets((prev) =>
            prev.map((a) => (a.id === updated.asset!.id ? updated.asset! : a))
          )
        }
        void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
        playInkStamp()
        toast.success(`已更新名称：「${cleanTitle}」`)
        return
      }
      const res = await createUserAssetApi({
        dimension: channelId,
        assetFormat: 'image',
        subType: preset.id,
        title: cleanTitle,
        r2Key: st.resultR2Key,
        imageUrl: st.resultUrl,
        tags: [presetLabel],
        sourceJobId: st.jobId ?? null,
      })
      savedAssetIdsRef.current[channelId] = res.asset.id
      setChannelStates((prev) => ({
        ...prev,
        [channelId]: {
          ...prev[channelId],
          saving: false,
          saveTitle: cleanTitle,
          savedAssetId: res.asset.id,
        },
      }))
      setVaultAssets((prev) =>
        prev.some((a) => a.id === res.asset.id) ? prev : [res.asset, ...prev]
      )
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      playInkStamp()
      toast.success(`已存入我的素材：「${cleanTitle}」`)
    } catch (err) {
      setChannelStates((prev) => ({
        ...prev,
        [channelId]: { ...prev[channelId], saving: false },
      }))
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      archivingChannelsRef.current[channelId] = false
    }
  }

  const injectChannelToStudio = (channelId: ExtractKind, goNow = false) => {
    const st = channelStates[channelId]
    if (!st.resultUrl) return
    const spec = EXTRACT_CHANNEL_SPECS.find((c) => c.id === channelId)!
    const label = (st.saveTitle || resolvePreferredTitle(channelId, source?.r2Key)).trim()
    setRemixGallerySource(null)
    if (channelId === 'scene') {
      addExtraImage({
        name: `${spec.label}：${label}`,
        url: st.resultUrl,
        r2Key: st.resultR2Key,
        silent: true,
      })
    } else {
      setStudioMode('recipe')
      const refs = uploadedReferences(label, st.resultUrl, 1024, 1365, 0, st.resultR2Key)
      if (channelId === 'pose') setPose(refs.pose)
      else if (channelId === 'costume') setCostume(refs.costume)
      else setPortrait(refs.portrait)
    }

    setChannelStates((prev) => ({
      ...prev,
      [channelId]: { ...prev[channelId], injected: true },
    }))
    playInkStamp()
    toast.success(`已将「${label}」发至创作台`)
    if (goNow) {
      setInspectKind(null)
      void navigate({ to: '/studio' })
    }
  }

  const handleStopDecomposeWaiting = useCallback(() => {
    decomposeAbortRef.current?.abort()
    decomposeAbortRef.current = null
    if (decomposePollTimerRef.current !== null) {
      window.clearTimeout(decomposePollTimerRef.current)
      decomposePollTimerRef.current = null
    }
    const jobId = pendingDecomposeJobId
    resumedDecomposeJobIdRef.current = null
    if (jobId && decomposeQueuedRef.current) {
      void cancelQueuedGenerationApi(jobId)
        .then(() => void refreshBootstrap())
        .catch(() => {})
    }
    decomposeQueuedRef.current = false
    patchExtractSession((prev) => ({ ...prev, pendingDecomposeJobId: null }))
    setPendingDecomposeJobId(null)
    setDecomposingLayers(false)
    setUploadingSource(false)
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }, [pendingDecomposeJobId, refreshBootstrap])

  const handleStopCutoutWaiting = useCallback(() => {
    cutoutAbortRef.current?.abort()
    cutoutAbortRef.current = null
    if (cutoutPollTimerRef.current !== null) {
      window.clearTimeout(cutoutPollTimerRef.current)
      cutoutPollTimerRef.current = null
    }
    const jobId = pendingCutoutJobId
    resumedCutoutJobIdRef.current = null
    if (jobId && cutoutQueuedRef.current) {
      void cancelQueuedGenerationApi(jobId)
        .then(() => void refreshBootstrap())
        .catch(() => {})
    }
    cutoutQueuedRef.current = false
    patchExtractSession((prev) => ({ ...prev, pendingCutoutJobId: null }))
    setPendingCutoutJobId(null)
    setCuttingOut(false)
    setUploadingSource(false)
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }, [pendingCutoutJobId, refreshBootstrap])

  const handleDecomposeLayers = async () => {
    if (decomposingLayers || isAnyRunning) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.info('请先上传或选择一张参考图')
      return
    }
    if (!geminiLayerBrush) {
      toast.error('当前暂无支持拆分图层的可用画笔')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < geminiLayerBrush.creditCost) {
      toast.error(
        `积分不足：拆分图层需 ${geminiLayerBrush.creditCost} 积分，当前剩余 ${user.creditBalance} 积分`
      )
      openAccountModal('redeem')
      return
    }
    const submitUid = user.id
    let startedDecomposeJobId: string | null = null
    let streamCompleted = false
    let handedOffToRecovery = false
    decomposeAbortRef.current?.abort()
    const controller = new AbortController()
    decomposeAbortRef.current = controller
    decomposeQueuedRef.current = false
    playCameraShutter()
    setDecomposeError(null)
    setDecomposingLayers(true)
    window.setTimeout(() => {
      layersSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'nearest',
      })
    }, 80)
    try {
      let uploadedRef: { url: string; r2Key?: string }
      if (source.uploadedUrl && source.r2Key) {
        uploadedRef = { url: source.uploadedUrl, r2Key: source.r2Key }
      } else {
        setUploadingSource(true)
        try {
          uploadedRef = await ensureSourceUploaded()
        } finally {
          if (mountedRef.current) setUploadingSource(false)
        }
      }
      if (controller.signal.aborted) return
      const cleanLayerSpec = layerSpec.trim()
      const res = await decomposeCanvasLayersApi(
        {
          idempotencyKey: crypto.randomUUID(),
          imageUrl: uploadedRef.url,
          ...(uploadedRef.r2Key ? { r2Key: uploadedRef.r2Key } : {}),
          profileId: geminiLayerBrush.profileId,
          ...(cleanLayerSpec ? { layerSpec: cleanLayerSpec } : {}),
        },
        {
          signal: controller.signal,
          onStarted: ({ jobId }) => {
            if (controller.signal.aborted) return
            startedDecomposeJobId = jobId
            resumedDecomposeJobIdRef.current = jobId
            patchExtractSession((prev) => ({
              ...prev,
              userId: submitUid,
              extractMode: 'layers',
              pendingDecomposeJobId: jobId,
            }))
            if (mountedRef.current && prevUserIdRef.current === submitUid) {
              setPendingDecomposeJobId(jobId)
            }
          },
        }
      )
      streamCompleted = true
      if (controller.signal.aborted) return
      const nextLayers: PersistedDecomposedLayer[] = res.layers.map((layer) => ({
        ...layer,
        jobId: res.jobId,
      }))
      resumedDecomposeJobIdRef.current = null
      patchExtractSession((prev) => ({
        ...prev,
        pendingDecomposeJobId: null,
        decomposedLayers: nextLayers,
      }))
      if (mountedRef.current && prevUserIdRef.current === submitUid) {
        setPendingDecomposeJobId(null)
        setDecomposedLayers(nextLayers)
        playInkStamp()
        toast.success(`已拆出 ${res.layers.length} 个独立透明图层`)
        window.requestAnimationFrame(() => {
          layersSectionRef.current?.scrollIntoView({
            behavior: prefersReduced ? 'auto' : 'smooth',
            block: 'nearest',
          })
        })
      }
      void refreshHistory()
      void refreshBootstrap()
    } catch (err) {
      if (controller.signal.aborted) return
      if (startedDecomposeJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        if (!mountedRef.current) return
        if (prevUserIdRef.current === submitUid) {
          handedOffToRecovery = true
          resumedDecomposeJobIdRef.current = null
          patchExtractSession((prev) => ({
            ...prev,
            userId: submitUid,
            extractMode: 'layers',
            pendingDecomposeJobId: startedDecomposeJobId,
          }))
          setPendingDecomposeJobId(startedDecomposeJobId)
          setDecomposePollNonce((n) => n + 1)
          toast.info('网络波动，拆分图层仍在云端处理，正在恢复进度同步')
          return
        }
      }
      resumedDecomposeJobIdRef.current = null
      patchExtractSession((prev) => ({ ...prev, pendingDecomposeJobId: null }))
      if (mountedRef.current && prevUserIdRef.current === submitUid) {
        setPendingDecomposeJobId(null)
        const msg = err instanceof Error ? err.message : '拆分图层失败，积分已退还'
        setDecomposeError(msg)
        toast.error(msg)
      }
      void refreshBootstrap()
    } finally {
      if (
        !controller.signal.aborted &&
        !handedOffToRecovery &&
        mountedRef.current &&
        prevUserIdRef.current === submitUid
      ) {
        setDecomposingLayers(false)
      }
    }
  }

  const handleSaveLayerToVault = async (layerIndex: number) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    const target = decomposedLayers.find((l) => l.index === layerIndex)
    if (!target || target.saving || target.savedAssetId) return
    setDecomposedLayers((prev) =>
      prev.map((l) => (l.index === layerIndex ? { ...l, saving: true } : l))
    )
    try {
      const isBg = target.index === 0 || target.label.includes('背景')
      const res = await createUserAssetApi({
        dimension: isBg ? 'scene' : 'prop',
        assetFormat: 'image',
        subType: 'layer-decompose',
        title: target.label.slice(0, 40),
        r2Key: target.r2Key,
        imageUrl: target.imageUrl,
        tags: ['拆分图层'],
        sourceJobId: target.jobId ?? null,
      })
      setDecomposedLayers((prev) =>
        prev.map((l) =>
          l.index === layerIndex ? { ...l, saving: false, savedAssetId: res.asset.id } : l
        )
      )
      setVaultAssets((prev) =>
        prev.some((a) => a.id === res.asset.id) ? prev : [res.asset, ...prev]
      )
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      playInkStamp()
      toast.success(`已存入我的素材：「${target.label}」`)
    } catch (err) {
      setDecomposedLayers((prev) =>
        prev.map((l) => (l.index === layerIndex ? { ...l, saving: false } : l))
      )
      toast.error(err instanceof Error ? err.message : '存入素材失败')
    }
  }

  const handleSendLayerToStudio = (layerIndex: number, goNow = true) => {
    const target = decomposedLayers.find((l) => l.index === layerIndex)
    if (!target) return
    setRemixGallerySource(null)
    addExtraImage({
      name: target.label,
      url: target.imageUrl,
      r2Key: target.r2Key,
      silent: true,
    })
    setDecomposedLayers((prev) =>
      prev.map((l) => (l.index === layerIndex ? { ...l, injected: true } : l))
    )
    playInkStamp()
    toast.success(`已将「${target.label}」发至创作台`)
    if (goNow) void navigate({ to: '/studio' })
  }

  const handleDownloadLayersZip = async () => {
    if (packingLayersZip || decomposedLayers.length === 0) return
    setPackingLayersZip(true)
    try {
      const entries = await Promise.all(
        decomposedLayers.map(async (layer, idx) => {
          const res = await fetch(layer.imageUrl, { credentials: 'include' })
          if (!res.ok) throw new Error(`下载图层 ${layer.label} 失败`)
          const bytes = new Uint8Array(await res.arrayBuffer())
          const safeName = (layer.label || `layer_${idx + 1}`).replace(/[\\/:*?"<>|]/g, '_')
          return {
            name: `${String(idx + 1).padStart(2, '0')}_${safeName}.png`,
            data: bytes,
          }
        })
      )
      const blob = buildZipBlob(entries)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      const baseTitle = (source?.filename.replace(/\.[^.]+$/, '') || '拆分图层').replace(
        /[\\/:*?"<>|]/g,
        '_'
      )
      a.href = url
      a.download = `${baseTitle}_layers.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      playInkStamp()
      toast.success(`已打包下载 ${entries.length} 个透明图层（ZIP）`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '打包下载失败')
    } finally {
      setPackingLayersZip(false)
    }
  }

  const handleRunCutout = async () => {
    if (cuttingOut || isAnyRunning) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.info('请先上传或选择一张参考图')
      return
    }
    if (!cutoutBrush) {
      toast.error('当前未开启支持透明抠图的画笔')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < cutoutBrush.creditCost) {
      toast.error(
        `积分不足：透明抠图需 ${cutoutBrush.creditCost} 积分，当前剩余 ${user.creditBalance} 积分`
      )
      openAccountModal('redeem')
      return
    }
    const submitUid = user.id
    let startedCutoutJobId: string | null = null
    let queuedHandOff = false
    let streamCompleted = false
    cutoutAbortRef.current?.abort()
    const controller = new AbortController()
    cutoutAbortRef.current = controller
    cutoutQueuedRef.current = false
    playCameraShutter()
    setCutoutError(null)
    setCuttingOut(true)
    window.setTimeout(() => {
      cutoutSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'nearest',
      })
    }, 80)
    try {
      let uploadedRef: { url: string; r2Key?: string }
      if (source.uploadedUrl && source.r2Key) {
        uploadedRef = { url: source.uploadedUrl, r2Key: source.r2Key }
      } else {
        setUploadingSource(true)
        try {
          uploadedRef = await ensureSourceUploaded()
        } finally {
          if (mountedRef.current) setUploadingSource(false)
        }
      }
      if (controller.signal.aborted) return
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'cutout',
          transparentBackground: true,
          ...(cutoutTarget.trim() ? { sceneNote: cutoutTarget.trim() } : {}),
          kitLabel: (source.filename.replace(/\.[^.]+$/, '') || '透明抠图').slice(0, 36),
          provider: cutoutBrush.providerId,
          modelProfileId: cutoutBrush.profileId,
          resolution: cutoutBrush.resolution,
          stylePreset: 'none',
          aspectRatio: 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `extract_cutout_${Date.now()}`,
                name: '待抠图原图',
                url: uploadedRef.url,
                ...(uploadedRef.r2Key ? { r2Key: uploadedRef.r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (controller.signal.aborted) return
            if (p.stage === 'queued') {
              cutoutQueuedRef.current = true
            } else if (p.stage) {
              cutoutQueuedRef.current = false
            }
            if (p.jobId && startedCutoutJobId !== p.jobId) {
              startedCutoutJobId = p.jobId
              resumedCutoutJobIdRef.current = p.jobId
              patchExtractSession((prev) => ({
                ...prev,
                userId: submitUid,
                extractMode: 'cutout',
                pendingCutoutJobId: p.jobId,
              }))
              if (mountedRef.current && prevUserIdRef.current === submitUid) {
                setPendingCutoutJobId(p.jobId)
              }
            }
          },
        }
      )
      streamCompleted = true
      if (controller.signal.aborted) return
      void refreshBootstrap()
      if (res.kind === 'done' && res.job.imageUrl) {
        void refreshHistory()
        const outUrl = res.job.imageUrl
        const outR2Key = outUrl.startsWith('/api/files/')
          ? outUrl.slice('/api/files/'.length).split('?')[0]
          : undefined
        const nextCutout: PersistedCutoutResult = {
          jobId: res.job.id,
          imageUrl: outUrl,
          r2Key: outR2Key,
        }
        resumedCutoutJobIdRef.current = null
        cutoutQueuedRef.current = false
        patchExtractSession((prev) => ({
          ...prev,
          pendingCutoutJobId: null,
          cutoutResult: nextCutout,
        }))
        if (mountedRef.current && prevUserIdRef.current === submitUid) {
          setPendingCutoutJobId(null)
          setCutoutResult(nextCutout)
          playInkStamp()
          toast.success('透明抠图完成')
          window.requestAnimationFrame(() => {
            cutoutSectionRef.current?.scrollIntoView({
              behavior: prefersReduced ? 'auto' : 'smooth',
              block: 'nearest',
            })
          })
        }
      } else if (res.kind === 'queued') {
        queuedHandOff = true
        cutoutQueuedRef.current = true
        resumedCutoutJobIdRef.current = null
        patchExtractSession((prev) => ({
          ...prev,
          userId: submitUid,
          extractMode: 'cutout',
          pendingCutoutJobId: res.job.id,
        }))
        if (mountedRef.current && prevUserIdRef.current === submitUid) {
          setPendingCutoutJobId(res.job.id)
          setCutoutPollNonce((n) => n + 1)
          toast.info('已进入透明抠图队列，将自动更新结果')
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return
      if (
        startedCutoutJobId &&
        !queuedHandOff &&
        !streamCompleted &&
        isRecoverableStreamDisconnect(err)
      ) {
        if (!mountedRef.current) return
        if (prevUserIdRef.current === submitUid) {
          queuedHandOff = true
          resumedCutoutJobIdRef.current = null
          patchExtractSession((prev) => ({
            ...prev,
            userId: submitUid,
            extractMode: 'cutout',
            pendingCutoutJobId: startedCutoutJobId,
          }))
          setPendingCutoutJobId(startedCutoutJobId)
          setCutoutPollNonce((n) => n + 1)
          toast.info('网络波动，透明抠图仍在云端处理，正在恢复进度同步')
          return
        }
      }
      resumedCutoutJobIdRef.current = null
      cutoutQueuedRef.current = false
      patchExtractSession((prev) => ({ ...prev, pendingCutoutJobId: null }))
      if (mountedRef.current && prevUserIdRef.current === submitUid) {
        setPendingCutoutJobId(null)
        const msg = err instanceof Error ? err.message : '透明抠图失败，积分已退还'
        setCutoutError(msg)
        toast.error(msg)
      }
      void refreshBootstrap()
    } finally {
      if (
        !controller.signal.aborted &&
        !queuedHandOff &&
        mountedRef.current &&
        prevUserIdRef.current === submitUid
      ) {
        setCuttingOut(false)
      }
    }
  }

  const handleSaveCutoutToVault = async () => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!cutoutResult || cutoutResult.saving || cutoutResult.savedAssetId) return
    setCutoutResult((prev) => (prev ? { ...prev, saving: true } : prev))
    try {
      const title = `${extractMeaningfulSourceStem(source) || '透明抠图'}・透明素材`.slice(0, 40)
      const res = await createUserAssetApi({
        dimension: 'prop',
        assetFormat: 'image',
        subType: 'transparent-cutout',
        title,
        r2Key: cutoutResult.r2Key ?? null,
        imageUrl: cutoutResult.imageUrl,
        tags: ['透明抠图'],
        sourceJobId: cutoutResult.jobId,
      })
      setCutoutResult((prev) =>
        prev ? { ...prev, saving: false, savedAssetId: res.asset.id } : prev
      )
      setVaultAssets((prev) =>
        prev.some((a) => a.id === res.asset.id) ? prev : [res.asset, ...prev]
      )
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      playInkStamp()
      toast.success(`已存入我的素材：「${title}」`)
    } catch (err) {
      setCutoutResult((prev) => (prev ? { ...prev, saving: false } : prev))
      toast.error(err instanceof Error ? err.message : '存入素材失败')
    }
  }

  const handleSendCutoutToStudio = () => {
    if (!cutoutResult) return
    setRemixGallerySource(null)
    addExtraImage({
      name: `${extractMeaningfulSourceStem(source) || '透明主体'}`,
      url: cutoutResult.imageUrl,
      r2Key: cutoutResult.r2Key,
      silent: true,
    })
    setCutoutResult((prev) => (prev ? { ...prev, injected: true } : prev))
    playInkStamp()
    toast.success('已将透明抠图发至创作台')
    void navigate({ to: '/studio' })
  }

  const handleSendAllToStudio = () => {
    const succeeded = EXTRACT_CHANNEL_SPECS.filter(
      (ch) => channelStates[ch.id].status === 'succeeded' && Boolean(channelStates[ch.id].resultUrl)
    )
    if (succeeded.length === 0) return
    clearRecipe({ silent: true })
    setRemixGallerySource(null)
    if (succeeded.some((ch) => ch.id !== 'scene')) {
      setStudioMode('recipe')
    }
    for (const ch of succeeded) {
      const st = channelStates[ch.id]
      const label = (st.saveTitle || resolvePreferredTitle(ch.id, source?.r2Key)).trim()
      if (ch.id === 'scene') {
        addExtraImage({
          name: `${ch.label}：${label}`,
          url: st.resultUrl!,
          r2Key: st.resultR2Key,
          silent: true,
        })
      } else {
        const refs = uploadedReferences(label, st.resultUrl!, 1024, 1365, 0, st.resultR2Key)
        if (ch.id === 'pose') setPose(refs.pose)
        else if (ch.id === 'costume') setCostume(refs.costume)
        else setPortrait(refs.portrait)
      }
    }
    playInkStamp()
    toast.success(`已将 ${succeeded.length} 项素材发至创作台`)
    void navigate({ to: '/studio' })
  }

  const inspectSpec = inspectKind
    ? EXTRACT_CHANNEL_SPECS.find((c) => c.id === inspectKind) ?? null
    : null
  const inspectState = inspectKind ? channelStates[inspectKind] : null

  const activeBrushProviderId = activeBrush?.providerId ?? selectedProvider
  const activeBrushProfileId =
    activeBrush?.profile.profileId ?? selectedProfileByProvider[activeBrushProviderId] ?? null
  const activeBrushName =
    activeBrush?.profile.displayName || (providersLoaded ? '暂无可用画笔' : '加载画笔中…')

  const isSingleResult = activeResultChannels.length === 1
  const resultGridClass = isSingleResult
    ? 'grid-cols-1'
    : activeResultChannels.length === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : activeResultChannels.length === 3
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'

  const headerDoneLabel =
    extractMode === 'dimensions'
      ? !isDimensionRunning && extractedReadyCount > 0
        ? `已完成 ${extractedReadyCount} 项`
        : null
      : extractMode === 'layers'
        ? !decomposingLayers && decomposedLayers.length > 0
          ? `已完成 ${decomposedLayers.length} 层`
          : null
        : !cuttingOut && cutoutResult
          ? '透明抠图已就绪'
          : null

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部工作台头：左标题，右实时状态 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3.5">
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            <EditorialTextEffect text="逆向拆图" stagger={0.04} />
          </h1>
        </div>

        {headerDoneLabel && (
          <span className="ed-oval-stamp bg-card/85 text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[#19857B]" />
            <span>{headerDoneLabel}</span>
          </span>
        )}
      </header>

      <div className="flex flex-col gap-6">
          {/* 上层：左右严格等高 12 列拆图控制台 */}
          <ExtractLightTableConsole
            extractMode={extractMode}
            onExtractModeChange={setExtractMode}
            layerCreditCost={geminiLayerBrush?.creditCost ?? 0}
            hasLayerBrush={Boolean(geminiLayerBrush)}
            decomposingLayers={decomposingLayers}
            layerSpec={layerSpec}
            onLayerSpecChange={setLayerSpec}
            onStartLayerDecompose={() => void handleDecomposeLayers()}
            cutoutCreditCost={cutoutBrush?.creditCost ?? 0}
            hasCutoutBrush={Boolean(cutoutBrush)}
            cuttingOut={cuttingOut}
            cutoutTarget={cutoutTarget}
            onCutoutTargetChange={setCutoutTarget}
            onStartCutout={() => void handleRunCutout()}
            sourcePreviewUrl={source?.previewUrl ?? null}
            sourceBadge={source?.sourceBadge}
            dragOver={dragOver}
            selectedChannels={selectedChannels}
            presetByChannel={presetByChannel}
            isAnyRunning={isAnyRunning}
            isLoggedIn={Boolean(user)}
            totalCost={totalCost}
            providers={
              extractMode === 'layers'
                ? layerProviders
                : extractMode === 'cutout'
                  ? cutoutProviders
                  : providers
            }
            providersLoaded={providersLoaded}
            activeProviderId={
              extractMode === 'layers'
                ? (geminiLayerBrush?.providerId ?? activeBrushProviderId)
                : extractMode === 'cutout'
                  ? (cutoutBrush?.providerId ?? activeBrushProviderId)
                  : activeBrushProviderId
            }
            activeProfileId={
              extractMode === 'layers'
                ? (geminiLayerBrush?.profileId ?? activeBrushProfileId)
                : extractMode === 'cutout'
                  ? (cutoutBrush?.profileId ?? activeBrushProfileId)
                  : activeBrushProfileId
            }
            selectedProfileByProvider={selectedProfileByProvider}
            activeBrushName={
              extractMode === 'layers'
                ? (geminiLayerBrush?.displayName ??
                  (providersLoaded ? '暂无可用画笔' : '加载画笔中…'))
                : extractMode === 'cutout'
                  ? (cutoutBrush?.displayName ??
                    (providersLoaded ? '暂无可用抠图画笔' : '加载画笔中…'))
                  : activeBrushName
            }
            activeResolution={
              extractMode === 'layers'
                ? null
                : extractMode === 'cutout'
                  ? (cutoutBrush?.resolution ?? null)
                  : (activeBrush?.resolution ?? null)
            }
            resolutionOptions={
              extractMode === 'layers'
                ? undefined
                : extractMode === 'cutout'
                  ? cutoutBrush?.resolutions?.filter((r) => r.resolution !== '8K')
                  : activeBrush?.profile.resolutions.filter((r) => r.resolution !== '8K')
            }
            hasAvailableBrush={availableBrushes.length > 0}
            onOpenSourcePicker={() => {
              setSourcePickerTab(user ? 'works' : 'gallery')
              setSourcePickerOpen(true)
            }}
            onDragOverChange={setDragOver}
            onDropFile={handleDrop}
            onPickFile={() => fileInputRef.current?.click()}
            onClearSource={() => {
              if (isAnyRunning) {
                toast.info('拆图进行中，请等待当前任务完成后再清空')
                return
              }
              if (objectUrlRef.current) {
                URL.revokeObjectURL(objectUrlRef.current)
                objectUrlRef.current = null
              }
              setSource(null)
              resetForNewSource()
            }}
            onZoomSource={() =>
              source &&
              setZoomImage({
                url: source.previewUrl,
                title: source.filename.replace(/\.[^.]+$/, '') || '参考图',
              })
            }
            onToggleChannel={(kind) =>
              setSelectedChannels((prev) => ({ ...prev, [kind]: !prev[kind] }))
            }
            onSetAllChannels={(checked) =>
              setSelectedChannels({
                pose: checked,
                costume: checked,
                portrait: checked,
                scene: checked,
              })
            }
            onSelectPreset={(kind, presetId) =>
              setPresetByChannel((prev) => ({ ...prev, [kind]: presetId }))
            }
            onSelectProvider={handleSelectBrushProvider}
            onSelectProfile={handleSelectBrushProfile}
            onSelectResolution={
              extractMode === 'cutout'
                ? cutoutBrush
                  ? (res) => setSelectedResolutionForProfile(cutoutBrush.profileId, res)
                  : undefined
                : activeBrush
                  ? (res) => setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                  : undefined
            }
            onStartExtract={() => void handleExtractSelected()}
          />

          <div className="flex flex-col gap-6">
          {/* 透明抠图结果展台 */}
          {(cuttingOut || cutoutResult || cutoutError) && (
            <section
              ref={cutoutSectionRef}
              className={cn(
                'space-y-4 border-t border-border/75 pt-5',
                extractMode === 'cutout' && 'order-first'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                    <ScissorsIcon className="size-4 text-[#116E65] dark:text-[#4FD1C5]" />
                    <span>透明抠图结果</span>
                  </h2>
                  {cuttingOut && (
                    <button
                      type="button"
                      onClick={handleStopCutoutWaiting}
                      className="ml-1 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <span>停止等待</span>
                    </button>
                  )}
                  {!cuttingOut && (cutoutResult || cutoutError) && (
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setCutoutResult(null)
                        setCutoutError(null)
                      }}
                      className="ml-1 inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                      <span>清空结果</span>
                    </button>
                  )}
                </div>
                {cutoutResult && (
                  <span className="text-xs text-muted-foreground">透明底 PNG</span>
                )}
              </div>

              {cuttingOut ? (
                <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-border/85 bg-card/80 p-6 text-center">
                  <div className="text-sm font-semibold text-foreground">
                    正在提取前景主体并生成透明底 PNG…
                  </div>
                  <p className="text-xs text-muted-foreground">
                    完成后自动展示并归档到「我的作品」
                  </p>
                </div>
              ) : cutoutError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-[22px] border border-destructive/35 bg-card p-6 text-center">
                  <CircleAlertIcon className="size-7 text-destructive" />
                  <div className="text-sm font-semibold text-destructive">透明抠图失败</div>
                  <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                    {cutoutError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRunCutout()}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重新抠图</span>
                  </button>
                </div>
              ) : cutoutResult ? (
                <div className="grid grid-cols-1 overflow-hidden rounded-[22px] border border-border/90 bg-card shadow-xs md:grid-cols-12">
                  <button
                    type="button"
                    onClick={() => setZoomImage({ url: cutoutResult.imageUrl, title: '透明抠图结果' })}
                    className="group relative flex min-h-[300px] cursor-zoom-in items-center justify-center overflow-hidden p-5 md:col-span-7"
                    style={{
                      backgroundImage:
                        'linear-gradient(45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.16) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.16) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.16) 75%)',
                      backgroundSize: '18px 18px',
                      backgroundPosition: '0 0, 0 9px, 9px -9px, -9px 0',
                    }}
                  >
                    <img
                      src={cutoutResult.imageUrl}
                      alt="透明抠图结果"
                      className="max-h-[420px] max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                    />
                  </button>
                  <div className="flex flex-col justify-between gap-4 border-t border-border/75 p-5 md:col-span-5 md:border-t-0 md:border-l">
                    <div className="space-y-2">
                      <div className="text-base font-bold text-foreground">透明底主体已就绪</div>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        已保留主体细节并去除背景，输出为透明底 PNG，并同步归档到「我的作品」。
                      </p>
                    </div>
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={handleSendCutoutToStudio}
                        className={cn(
                          'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-colors',
                          cutoutResult.injected
                            ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                            : 'bg-foreground text-background hover:opacity-90'
                        )}
                      >
                        {cutoutResult.injected ? (
                          <>
                            <CheckCircle2Icon className="size-4" />
                            <span>已发创作台</span>
                          </>
                        ) : (
                          <>
                            <ArrowRightIcon className="size-4" />
                            <span>发创作台</span>
                          </>
                        )}
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={cutoutResult.saving || Boolean(cutoutResult.savedAssetId)}
                          onClick={() => void handleSaveCutoutToVault()}
                          className={cn(
                            'inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                            cutoutResult.savedAssetId
                              ? 'cursor-default border-[#19857B]/35 bg-[#19857B]/10 text-[#116E65] dark:text-[#4FD1C5]'
                              : 'cursor-pointer border-border bg-secondary/45 text-foreground hover:bg-secondary disabled:opacity-50'
                          )}
                        >
                          {cutoutResult.savedAssetId ? (
                            <>
                              <CheckIcon className="size-3.5 shrink-0" />
                              <span>已存素材</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlusIcon className="size-3.5 shrink-0" />
                              <span>{cutoutResult.saving ? '保存中…' : '存为素材'}</span>
                            </>
                          )}
                        </button>
                        <a
                          href={cutoutResult.imageUrl}
                          download={downloadFileName('transparent-cutout', cutoutResult.imageUrl, 'png')}
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-border bg-secondary/45 px-3 text-xs font-semibold text-foreground hover:bg-secondary"
                        >
                          <DownloadIcon className="size-3.5 shrink-0" />
                          <span>下载原图</span>
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          )}

          {/* 拆分图层结果展台 */}
          {(decomposingLayers || decomposedLayers.length > 0 || decomposeError) && (
            <section
              ref={layersSectionRef}
              className={cn(
                'space-y-4 border-t border-border/75 pt-5',
                extractMode === 'layers' && 'order-first'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
                    <LayersIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
                    <span>拆分图层结果</span>
                  </h2>
                  {decomposedLayers.length > 0 && (
                    <button
                      type="button"
                      disabled={packingLayersZip}
                      onClick={() => void handleDownloadLayersZip()}
                      className="ml-1 inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-bold text-background transition-colors hover:opacity-90 disabled:opacity-50 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
                    >
                      {packingLayersZip ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <DownloadIcon className="size-3.5" />
                      )}
                      <span>{packingLayersZip ? '打包中…' : '打包下载 ZIP'}</span>
                      <span className="font-mono tabular-nums opacity-80">
                        {decomposedLayers.length}
                      </span>
                    </button>
                  )}
                  {decomposingLayers && (
                    <button
                      type="button"
                      onClick={handleStopDecomposeWaiting}
                      className="ml-1 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <span>停止等待</span>
                    </button>
                  )}
                  {!decomposingLayers && (decomposedLayers.length > 0 || decomposeError) && (
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setDecomposedLayers([])
                        setDecomposeError(null)
                      }}
                      className="ml-1 inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                      <span>清空结果</span>
                    </button>
                  )}
                </div>
                {decomposedLayers.length > 0 && (
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    共 {decomposedLayers.length} 层 PNG
                  </span>
                )}
              </div>

              {decomposingLayers ? (
                <div className="flex min-h-[160px] flex-col items-center justify-center gap-2 rounded-[22px] border border-border/85 bg-card/80 p-6 text-center">
                  <div className="text-sm font-semibold text-foreground">
                    正在拆分背景层与独立透明前景图层…
                  </div>
                  <p className="text-xs text-muted-foreground">
                    完成后自动展示并归档到「我的作品」
                  </p>
                </div>
              ) : decomposeError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-[22px] border border-destructive/35 bg-card p-6 text-center">
                  <CircleAlertIcon className="size-7 text-destructive" />
                  <div className="text-sm font-semibold text-destructive">拆分图层失败</div>
                  <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                    {decomposeError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleDecomposeLayers()}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重新拆分图层</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {decomposedLayers.map((layer) => (
                    <article
                      key={`${layer.jobId ?? 'layer'}-${layer.index}`}
                      className="flex flex-col overflow-hidden rounded-[20px] border border-border/90 bg-card shadow-xs"
                    >
                      <button
                        type="button"
                        onClick={() => setZoomImage({ url: layer.imageUrl, title: layer.label })}
                        className="group relative flex aspect-[4/3] w-full cursor-zoom-in items-center justify-center overflow-hidden p-4"
                        style={{
                          backgroundImage:
                            'linear-gradient(45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.14) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.14) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.14) 75%)',
                          backgroundSize: '16px 16px',
                          backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',
                        }}
                      >
                        <img
                          src={layer.imageUrl}
                          alt={layer.label}
                          loading="lazy"
                          decoding="async"
                          className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                        <span className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-background/88 px-2 py-0.5 font-mono text-xs font-semibold text-foreground backdrop-blur-xs">
                          L{layer.index + 1}
                        </span>
                      </button>

                      <div className="flex flex-col gap-2.5 border-t border-border/75 bg-card p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-bold text-foreground">
                            {layer.label}
                          </span>
                          <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 font-mono text-xs text-muted-foreground">
                            PNG
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleSendLayerToStudio(layer.index, true)}
                            className={cn(
                              'inline-flex h-8.5 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors',
                              layer.injected
                                ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                                : 'bg-foreground text-background hover:opacity-90'
                            )}
                          >
                            {layer.injected ? (
                              <>
                                <CheckCircle2Icon className="size-3.5 shrink-0" />
                                <span className="truncate">已发创作台</span>
                              </>
                            ) : (
                              <>
                                <ArrowRightIcon className="size-3.5 shrink-0" />
                                <span className="truncate">发创作台</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={layer.saving || Boolean(layer.savedAssetId)}
                            onClick={() => void handleSaveLayerToVault(layer.index)}
                            className={cn(
                              'inline-flex h-8.5 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition-colors',
                              layer.savedAssetId
                                ? 'cursor-default border-[#19857B]/35 bg-[#19857B]/10 text-[#116E65] dark:text-[#4FD1C5]'
                                : 'cursor-pointer border-border bg-secondary/50 text-foreground hover:bg-secondary disabled:opacity-50'
                            )}
                          >
                            {layer.savedAssetId ? (
                              <>
                                <CheckIcon className="size-3.5 shrink-0" />
                                <span>已存素材</span>
                              </>
                            ) : (
                              <>
                                <BookmarkPlusIcon className="size-3.5 shrink-0" />
                                <span>{layer.saving ? '保存中…' : '存为素材'}</span>
                              </>
                            )}
                          </button>

                          <a
                            href={layer.imageUrl}
                            download={downloadFileName(layer.label, layer.imageUrl)}
                            aria-label={`下载 ${layer.label}`}
                            title="下载原图"
                            className="inline-flex size-8.5 shrink-0 items-center justify-center rounded-full border border-border bg-secondary/45 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                          >
                            <DownloadIcon className="size-3.5" />
                          </a>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* 下层：全宽 12 列拆图结果展台 */}
          {hasAnyExtractActivity && (
            <section
              ref={resultsSectionRef}
              className={cn(
                'space-y-4 border-t border-border/75 pt-5',
                extractMode === 'dimensions' && 'order-first'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-semibold text-foreground">拆图结果</h2>
                  {extractedReadyCount >= 2 && (
                    <button
                      type="button"
                      onClick={handleSendAllToStudio}
                      className="ml-1 inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-bold text-background transition-colors hover:opacity-90 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
                    >
                      <span>全部发创作台</span>
                      <span className="font-mono tabular-nums opacity-80">{extractedReadyCount}</span>
                      <ArrowRightIcon className="size-3.5" />
                    </button>
                  )}
                  {isDimensionRunning ? (
                    activeResultChannels.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => handleStopWaiting()}
                        className="ml-1 h-8.5 rounded-full px-3 text-xs"
                      >
                        全部停止等待
                      </Button>
                    )
                  ) : (
                    <button
                      type="button"
                      title="清空当前预览"
                      onClick={() => {
                        playBrassDialTick()
                        clearDimensionResults()
                      }}
                      className="ml-1 inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                      <span>清空结果</span>
                    </button>
                  )}
                </div>

                <span className="text-xs text-muted-foreground">
                  {isDimensionRunning ? '生成中' : '已完成'}{' '}
                  <span className="font-mono font-semibold text-foreground tabular-nums">
                    {extractedReadyCount} / {activeResultChannels.length}
                  </span>
                </span>
              </div>

              <div className={cn('grid gap-4', resultGridClass)}>
                {activeResultChannels.map((ch) => {
                  const st = channelStates[ch.id]
                  const selectedPreset =
                    ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
                  const displayPresetLabel = st.presetLabel ?? selectedPreset.label
                  const presetChangedSinceRun = Boolean(
                    st.presetId && st.presetId !== selectedPreset.id
                  )
                  const retryTitle = presetChangedSinceRun
                    ? `按「${selectedPreset.label}」重新拆解`
                    : '重新拆解这项'
                  const Icon = ch.icon
                  const isBusy =
                    st.status === 'uploading' || st.status === 'queued' || st.status === 'generating'
                  const isWaiting = st.status === 'waiting'
                  const isSingleLandscapeScene = isSingleResult && ch.id === 'scene'
                  const resolvedDisplayTitle =
                    st.saveTitle || resolvePreferredTitle(ch.id, source?.r2Key)

                  if (isSingleResult) {
                    return (
                      <motion.article
                        key={ch.id}
                        initial={prefersReduced ? false : { opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                        className="grid grid-cols-1 overflow-hidden rounded-[22px] border border-border/90 bg-card shadow-xs md:grid-cols-12"
                      >
                        <div
                          className={cn(
                            'relative flex w-full items-center justify-center overflow-hidden bg-secondary/65 p-5 text-foreground md:col-span-7 dark:bg-[#161513] dark:text-[#F5F1E8]',
                            isSingleLandscapeScene ? 'aspect-[4/3]' : 'min-h-[340px] md:min-h-[400px]'
                          )}
                        >
                          {st.status === 'succeeded' && st.resultUrl ? (
                            <button
                              type="button"
                              onClick={() => {
                                setInspectFocusName(false)
                                setInspectKind(ch.id)
                              }}
                              className="group relative flex size-full cursor-pointer items-center justify-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            >
                              <img
                                src={st.resultUrl}
                                alt={ch.label}
                                className="max-h-[420px] max-w-full rounded-xl object-contain shadow-lg transition-transform duration-200 group-hover:scale-[1.02]"
                              />
                              <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7.5 items-center gap-1 rounded-full bg-black/75 px-2.5 text-xs font-medium text-white opacity-90 backdrop-blur-xs">
                                <Columns2Icon className="size-3.5 text-[#F5C443]" />
                                <span>对比原图</span>
                              </span>
                            </button>
                          ) : isWaiting ? (
                            <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                              <ClockIcon className="size-6 text-muted-foreground" />
                              <div className="text-xs font-medium text-muted-foreground">
                                {st.progressText || '等待前项完成…'}
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleStopWaiting(ch.id)}
                                className="mt-1 h-8 rounded-full px-3.5 text-xs"
                              >
                                停止等待
                              </Button>
                            </div>
                          ) : isBusy ? (
                            <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                              <div className="text-xs font-semibold text-foreground">
                                {st.progressText || '正在拆解中…'}
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => handleStopWaiting(ch.id)}
                                className="mt-0.5 h-8 rounded-full px-3.5 text-xs"
                              >
                                停止等待
                              </Button>
                            </div>
                          ) : (
                            <div className="relative z-10 flex max-w-[260px] flex-col items-center gap-2.5 text-center">
                              <CircleAlertIcon className="size-7 text-destructive" />
                              <div className="text-sm font-semibold text-destructive">
                                {getFailureHeading(st)}
                              </div>
                              <p className="text-xs leading-relaxed text-muted-foreground">
                                {st.errorMessage}
                              </p>
                              <button
                                type="button"
                                disabled={isAnyRunning}
                                onClick={() => void handleExtractSelected(ch.id)}
                                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <RotateCcwIcon className="size-3.5" />
                                <span>重试这项</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col justify-between gap-4 border-t border-border/75 p-5 md:col-span-5 md:border-t-0 md:border-l">
                          <div className="space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Icon className={cn('size-4.5 shrink-0', ch.iconClass)} />
                                <span className="text-base font-bold text-foreground">{ch.label}</span>
                              </div>
                              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                                {displayPresetLabel}
                              </span>
                            </div>

                            {st.status === 'succeeded' && st.resultUrl ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setInspectFocusName(true)
                                  setInspectKind(ch.id)
                                }}
                                title={resolvedDisplayTitle}
                                className="group/title flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-border/75 bg-secondary/35 px-3 py-2.5 text-left transition-colors hover:border-foreground/30"
                              >
                                <span className="truncate text-sm font-bold text-foreground transition-colors group-hover/title:text-[#D9381E]">
                                  {resolvedDisplayTitle}
                                </span>
                                <PencilIcon className="size-3.5 shrink-0 text-muted-foreground opacity-70 transition-opacity group-hover/title:opacity-100" />
                              </button>
                            ) : (
                              <p className="text-xs leading-relaxed text-muted-foreground">
                                {isBusy
                                  ? st.progressText || `正在拆解${ch.label}，完成后将自动存入我的素材`
                                  : isWaiting
                                    ? st.progressText || '等待前项完成…'
                                    : st.errorMessage || '拆解未完成，可点击左侧按钮重试'}
                              </p>
                            )}
                          </div>

                          {st.status === 'succeeded' && st.resultUrl && (
                            <div className="space-y-2.5">
                              <button
                                type="button"
                                onClick={() => injectChannelToStudio(ch.id, true)}
                                className={cn(
                                  'inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-colors',
                                  st.injected
                                    ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                                    : 'bg-foreground text-background hover:opacity-90'
                                )}
                              >
                                {st.injected ? (
                                  <>
                                    <CheckCircle2Icon className="size-4" />
                                    <span>已发创作台</span>
                                  </>
                                ) : (
                                  <>
                                    <ArrowRightIcon className="size-4" />
                                    <span>发创作台</span>
                                  </>
                                )}
                              </button>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveChannelToVault(ch.id)}
                                  disabled={st.saving || Boolean(st.savedAssetId)}
                                  className={cn(
                                    'inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                                    st.savedAssetId
                                      ? 'cursor-default border-[#19857B]/35 bg-[#19857B]/10 text-[#116E65] dark:text-[#4FD1C5]'
                                      : 'cursor-pointer border-border bg-secondary/45 text-foreground hover:bg-secondary disabled:opacity-50'
                                  )}
                                >
                                  {st.savedAssetId ? (
                                    <>
                                      <CheckIcon className="size-3.5 shrink-0" />
                                      <span>已存素材</span>
                                    </>
                                  ) : (
                                    <>
                                      <BookmarkPlusIcon className="size-3.5 shrink-0" />
                                      <span>{st.saving ? '保存中…' : '存为素材'}</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isAnyRunning}
                                  title={retryTitle}
                                  onClick={() => void handleExtractSelected(ch.id)}
                                  className="inline-flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                                >
                                  <RotateCcwIcon className="size-3.5 shrink-0" />
                                  <span className="truncate">
                                    {presetChangedSinceRun ? `按「${selectedPreset.label}」重拆` : '重新拆解'}
                                  </span>
                                </button>
                                <a
                                  href={st.resultUrl}
                                  download={downloadFileName(resolvedDisplayTitle, st.resultUrl)}
                                  aria-label={`下载${ch.label}原图`}
                                  title="下载原图"
                                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                                >
                                  <DownloadIcon className="size-3.5" />
                                </a>
                              </div>
                            </div>
                          )}
                        </div>
                      </motion.article>
                    )
                  }

                  return (
                    <motion.article
                      key={ch.id}
                      initial={prefersReduced ? false : { opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
                      className="flex flex-col overflow-hidden rounded-[20px] border border-border/90 bg-card shadow-xs"
                    >
                      <div className="flex items-center justify-between gap-2 border-b border-border/75 px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          <Icon className={cn('size-4 shrink-0', ch.iconClass)} />
                          <span className="text-sm font-bold text-foreground">{ch.label}</span>
                        </div>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {displayPresetLabel}
                        </span>
                      </div>

                      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-secondary/65 p-3.5 text-foreground dark:bg-[#161513] dark:text-[#F5F1E8]">
                        {st.status === 'succeeded' && st.resultUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              setInspectFocusName(false)
                              setInspectKind(ch.id)
                            }}
                            className="group relative flex size-full cursor-pointer items-center justify-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <img
                              src={st.resultUrl}
                              alt={ch.label}
                              className="max-h-full max-w-full rounded-xl object-contain shadow-lg transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                            <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7.5 items-center gap-1 rounded-full bg-black/75 px-2.5 text-xs font-medium text-white opacity-90 backdrop-blur-xs">
                              <Columns2Icon className="size-3.5 text-[#F5C443]" />
                              <span>对比原图</span>
                            </span>
                          </button>
                        ) : isWaiting ? (
                          <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                            <ClockIcon className="size-6 text-muted-foreground" />
                            <div className="text-xs font-medium text-muted-foreground">
                              {st.progressText || '等待前项完成…'}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleStopWaiting(ch.id)}
                              className="mt-0.5 h-8 rounded-full px-3.5 text-xs"
                            >
                              停止等待
                            </Button>
                          </div>
                        ) : isBusy ? (
                          <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                            <div className="text-xs font-semibold text-foreground">
                              {st.progressText || '正在拆解中…'}
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleStopWaiting(ch.id)}
                              className="mt-0.5 h-8 rounded-full px-3.5 text-xs"
                            >
                              停止等待
                            </Button>
                          </div>
                        ) : (
                          <div className="relative z-10 flex max-w-[220px] flex-col items-center gap-2.5 text-center">
                            <CircleAlertIcon className="size-7 text-destructive" />
                            <div className="text-sm font-semibold text-destructive">
                              {getFailureHeading(st)}
                            </div>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {st.errorMessage}
                            </p>
                            <button
                              type="button"
                              disabled={isAnyRunning}
                              onClick={() => void handleExtractSelected(ch.id)}
                              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              <RotateCcwIcon className="size-3.5" />
                              <span>重试这项</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {st.status === 'succeeded' && st.resultUrl && (
                        <div className="flex flex-col gap-2.5 border-t border-border/75 bg-card p-3">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectFocusName(true)
                              setInspectKind(ch.id)
                            }}
                            title={st.saveTitle || ch.label}
                            className="group/title flex cursor-pointer items-center justify-between gap-2 text-left"
                          >
                            <span className="truncate text-xs font-bold text-foreground transition-colors group-hover/title:text-[#D9381E]">
                              {resolvedDisplayTitle}
                            </span>
                            <PencilIcon className="size-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/title:opacity-100" />
                          </button>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => injectChannelToStudio(ch.id, true)}
                              className={cn(
                                'inline-flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors',
                                st.injected
                                  ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                                  : 'bg-foreground text-background hover:opacity-90'
                              )}
                            >
                              {st.injected ? (
                                <>
                                  <CheckCircle2Icon className="size-3.5 shrink-0" />
                                  <span className="truncate">已发创作台</span>
                                </>
                              ) : (
                                <>
                                  <ArrowRightIcon className="size-3.5 shrink-0" />
                                  <span className="truncate">发创作台</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={st.saving || Boolean(st.savedAssetId)}
                              onClick={() => void handleSaveChannelToVault(ch.id)}
                              title={st.savedAssetId ? '已存素材' : '存为素材'}
                              className={cn(
                                'inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition-colors',
                                st.savedAssetId
                                  ? 'cursor-default border-[#19857B]/35 bg-[#19857B]/10 text-[#116E65] dark:text-[#4FD1C5]'
                                  : 'cursor-pointer border-border bg-secondary/50 text-foreground hover:bg-secondary disabled:opacity-50'
                              )}
                            >
                              {st.savedAssetId ? (
                                <>
                                  <CheckIcon className="size-3.5 shrink-0" />
                                  <span>已存素材</span>
                                </>
                              ) : (
                                <>
                                  <BookmarkPlusIcon className="size-3.5 shrink-0" />
                                  <span>{st.saving ? '保存中…' : '存为素材'}</span>
                                </>
                              )}
                            </button>

                            <a
                              href={st.resultUrl}
                              download={downloadFileName(resolvedDisplayTitle, st.resultUrl)}
                              aria-label={`下载${ch.label}原图`}
                              title="下载原图"
                              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary/45 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <DownloadIcon className="size-3.5" />
                            </a>

                            <button
                              type="button"
                              disabled={isAnyRunning}
                              aria-label={`重新拆解${ch.label}`}
                              title={retryTitle}
                              onClick={() => void handleExtractSelected(ch.id)}
                              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-secondary/45 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <RotateCcwIcon className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </motion.article>
                  )
                })}
              </div>
            </section>
          )}
          </div>
      </div>

      {/* 结果检查弹窗（单页对比原图 + 内联改名 + 下载 / 跨工具使用） */}
      <Dialog
        open={inspectKind !== null && Boolean(inspectState?.resultUrl)}
        onOpenChange={(open) => {
          if (!open) {
            setInspectKind(null)
            setInspectFocusName(false)
          }
        }}
      >
        <DialogContent className="flex max-h-[88vh] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-3.5 overflow-hidden rounded-[24px] p-5 sm:max-w-2xl sm:p-6">
          {inspectSpec && inspectState?.resultUrl && (
            <>
              <DialogHeader className="flex flex-row items-center justify-between gap-3 space-y-0 border-b border-border/75 pb-3 pr-8">
                <DialogTitle className="text-base font-extrabold text-foreground">
                  {inspectSpec.label}拆图结果
                </DialogTitle>
                {inspectState.presetLabel && (
                  <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                    {inspectState.presetLabel}
                  </span>
                )}
              </DialogHeader>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
                {source ? (
                  <OpticalSplitCurtain
                    leftSrc={source.previewUrl}
                    rightSrc={inspectState.resultUrl}
                    leftLabel="参考图"
                    heading={`参考图 ⇄ ${inspectSpec.label}`}
                    rightLabel={`拆出的${inspectSpec.label}`}
                    title={`${inspectSpec.label}对比`}
                    hintText="左右拖动滑块或按方向键，实时对照参考图与拆解结果"
                    backdropTone="neutral"
                    countLabel="对比"
                    hideHeader
                    viewportClassName="h-[300px] sm:h-[380px]"
                    className="w-full"
                  />
                ) : (
                  <div className="overflow-hidden rounded-2xl bg-secondary/70 dark:bg-[#121110]">
                    <img
                      src={inspectState.resultUrl}
                      alt={inspectSpec.label}
                      className="mx-auto max-h-[380px] object-contain p-3"
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border/80 bg-secondary/30 px-3 py-2">
                  <span className="shrink-0 text-xs font-medium text-muted-foreground">
                    素材名称
                  </span>
                  <input
                    type="text"
                    autoFocus={inspectFocusName}
                    value={inspectState.saveTitle ?? ''}
                    onChange={(e) => {
                      const nextVal = e.target.value
                      userEditedTitlesRef.current[inspectSpec.id] = true
                      setChannelStates((prev) => ({
                        ...prev,
                        [inspectSpec.id]: {
                          ...prev[inspectSpec.id],
                          saveTitle: nextVal,
                        },
                      }))
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !inspectState.saving) {
                        e.preventDefault()
                        void handleSaveChannelToVault(inspectSpec.id)
                      }
                    }}
                    maxLength={40}
                    placeholder={`给这份${inspectSpec.label}起个名字…`}
                    className="h-8 min-w-0 flex-1 rounded-lg bg-transparent px-1.5 text-base font-semibold text-foreground outline-none focus:bg-card sm:text-xs"
                  />
                  <button
                    type="button"
                    disabled={inspectState.saving}
                    onClick={() => void handleSaveChannelToVault(inspectSpec.id)}
                    className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {inspectState.saving ? (
                      <>
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                        <span>保存中…</span>
                      </>
                    ) : inspectState.savedAssetId ? (
                      <>
                        <CheckIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                        <span>保存名称</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlusIcon className="size-3.5" />
                        <span>存为素材</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/75 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={inspectState.resultUrl}
                    download={downloadFileName(
                      inspectState.saveTitle?.trim() || `extract-${inspectSpec.id}`,
                      inspectState.resultUrl
                    )}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-secondary/45 px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                  >
                    <DownloadIcon className="size-4" />
                    <span>下载原图</span>
                  </a>

                  {(inspectSpec.id === 'portrait' || inspectSpec.id === 'costume') && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!inspectState.resultUrl) return
                        playBrassDialTick()
                        setSaveCharTarget({
                          imageUrl: inspectState.resultUrl,
                          title: inspectState.saveTitle?.trim() || inspectSpec.label,
                          kind: inspectSpec.id === 'portrait' ? 'portrait' : 'costume',
                          sourceJobId: inspectState.jobId ?? null,
                        })
                      }}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:border-[#855B00]/55 hover:bg-secondary dark:hover:border-[#E5A918]/75"
                    >
                      <ContactRoundIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      <span>存为演员卡</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => injectChannelToStudio(inspectSpec.id, true)}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-bold text-background hover:opacity-90"
                >
                  <span>发创作台</span>
                  <ArrowRightIcon className="size-4" />
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ReferenceSourcePickerDialog
        open={sourcePickerOpen}
        activeTab={sourcePickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        currentImageUrl={source?.previewUrl}
        onSelectLocalFile={(file) => void applyLocalFile(file)}
        onTabChange={setSourcePickerTab}
        onOpenChange={setSourcePickerOpen}
        onSelectImage={(picked) => void applyPlatformImageAsSource(picked)}
        onRequestLogin={() => openAuthModal('login')}
      />

      <ImageViewer
        open={zoomImage !== null}
        onOpenChange={(next) => {
          if (!next) setZoomImage(null)
        }}
        imageUrl={zoomImage?.url || ''}
        title={zoomImage?.title || '参考图预览'}
      />

      <SaveToCharacterDialog
        open={saveCharTarget !== null}
        onOpenChange={(next) => {
          if (!next) setSaveCharTarget(null)
        }}
        imageUrl={saveCharTarget?.imageUrl ?? ''}
        defaultTitle={saveCharTarget?.title ?? ''}
        defaultKind={saveCharTarget?.kind ?? 'work'}
        sourceJobId={saveCharTarget?.sourceJobId ?? null}
      />
    </div>
  )
}
