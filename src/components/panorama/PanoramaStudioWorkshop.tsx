import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightIcon,
  BookmarkPlusIcon,
  CameraIcon,
  CheckIcon,
  CompassIcon,
  DownloadIcon,
  Grid3X3Icon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  RotateCcwIcon,
  ShuffleIcon,
  SparklesIcon,
  UploadIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import {
  EditorialTextEffect,
  KineticRollText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { Textarea } from '@/components/ui/textarea'
import {
  ApiError,
  cancelQueuedGenerationApi,
  createUserAssetApi,
  fetchGenerationByIdApi,
  isRecoverableStreamDisconnect,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import {
  PANORAMA_FOCAL_PRESETS,
  PANORAMA_MAX_FOCAL_MM,
  PANORAMA_MIN_FOCAL_MM,
  PANORAMA_SHOT_RATIOS,
  PanoramaWebGLRenderer,
  capturePanoramaShot,
  clampFocalMm,
  clampPitchRad,
  computeShotTanHalfV,
  computeViewfinderFrameRect,
  createPanoramaTemplateBlob,
  getShotRatioMeta,
  loadPanoramaBitmap,
  normalizeYawRad,
  pitchRadToDeg,
  yawRadToCompassDeg,
  type PanoramaCameraState,
} from '@/lib/panoramaEngine'
import { downloadFileName } from '@/lib/recipeImages'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { buildZipBlob } from '@/lib/zipBuilder'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioAspectRatio,
  type StudioResolution,
} from '../../../shared/studio'

interface PanoramaSource {
  url: string
  r2Key?: string
  title: string
  width?: number
  height?: number
  isLocalObjectUrl?: boolean
}

interface SceneRefDraft {
  previewUrl: string
  uploadedUrl?: string
  r2Key?: string
  file?: File
  title: string
}

interface CapturedShot {
  id: string
  dataUrl: string
  blob?: Blob
  width: number
  height: number
  aspectRatio: StudioAspectRatio
  focalMm: number
  compassDeg: number
  pitchDeg: number
  uploadedUrl?: string
  r2Key?: string
  savedAssetId?: string
  busyAction?: 'studio' | 'vault' | null
}

interface PendingPanoramaJob {
  jobId: string
  sceneTitle: string
  isQueued?: boolean
  progressText?: string
}

interface PanoramaSessionSnapshot {
  userId: string | null
  prompt: string
  lightingId: string | null
  panorama: Omit<PanoramaSource, 'isLocalObjectUrl'> | null
  pendingJob: PendingPanoramaJob | null
}

let livePanoramaShots: { userId: string | null; panoramaUrl: string | null; shots: CapturedShot[] } = {
  userId: null,
  panoramaUrl: null,
  shots: [],
}

const PANORAMA_SESSION_KEY = 'castdeck_panorama_session_v1'

const LIGHTING_PRESETS: ReadonlyArray<{ id: string; label: string; cue: string }> = [
  { id: 'daylight', label: '自然日光', cue: '自然清透的日间光影' },
  { id: 'golden', label: '黄金日落', cue: '温暖通透的黄金时刻夕阳斜光' },
  { id: 'bluehour', label: '蓝调夜景', cue: '静谧通透的蓝调时刻夜景与柔和灯光' },
  { id: 'warm-indoor', label: '室内暖灯', cue: '温暖柔和的室内氛围灯光与自然阴影' },
  { id: 'overcast', label: '阴天柔光', cue: '细腻均匀的阴天漫反射柔光' },
]

const SAMPLE_PROMPTS: ReadonlyArray<string> = [
  '法式复古转角咖啡馆室内，弧形落地玻璃窗外是梧桐街道，胡桃木吧台、黄铜吊灯、皮质卡座与绿植错落摆放，宽敞留有走位空间',
  '京都雨后木质回廊庭院，青苔石灯笼、红叶枫树、锦鲤水池与拉开的纸拉门室内茶室，空间通透开阔',
  '挑高极简现代设计客厅，微水泥墙面、超大落地窗俯瞰城市天际线、亚麻低矮沙发与原木长桌，电影级建筑空间',
  '赛博朋克高楼天台露台，霓虹灯牌、潮湿反光地砖、金属护栏与远处层叠摩天楼夜景，空间开阔层次分明',
  '北欧海边木屋工作室，大面积斜顶天窗、画架、书柜、原木长桌与窗外礁石海岸线，氛围宁静通透',
  '复古欧式图书馆大厅，双层实木书架环绕、螺旋铁艺楼梯、拱形彩绘玻璃窗与长条阅览木桌',
]

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

function readPanoramaSession(): PanoramaSessionSnapshot | null {
  try {
    const raw = window.sessionStorage.getItem(PANORAMA_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PanoramaSessionSnapshot>
    const safePanorama =
      parsed.panorama &&
      typeof parsed.panorama.url === 'string' &&
      !parsed.panorama.url.startsWith('blob:')
        ? {
            url: parsed.panorama.url,
            r2Key: typeof parsed.panorama.r2Key === 'string' ? parsed.panorama.r2Key : undefined,
            title: typeof parsed.panorama.title === 'string' ? parsed.panorama.title : '全景片场',
            width: typeof parsed.panorama.width === 'number' ? parsed.panorama.width : undefined,
            height: typeof parsed.panorama.height === 'number' ? parsed.panorama.height : undefined,
          }
        : null
    const safePending =
      parsed.pendingJob &&
      typeof parsed.pendingJob.jobId === 'string' &&
      parsed.pendingJob.jobId.trim()
        ? {
            jobId: parsed.pendingJob.jobId,
            sceneTitle:
              typeof parsed.pendingJob.sceneTitle === 'string'
                ? parsed.pendingJob.sceneTitle
                : '全景片场',
            isQueued: Boolean(parsed.pendingJob.isQueued),
            progressText:
              typeof parsed.pendingJob.progressText === 'string'
                ? parsed.pendingJob.progressText
                : undefined,
          }
        : null
    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
      lightingId: typeof parsed.lightingId === 'string' ? parsed.lightingId : null,
      panorama: safePanorama,
      pendingJob: safePending,
    }
  } catch {
    return null
  }
}

function writePanoramaSession(snapshot: PanoramaSessionSnapshot | null): void {
  try {
    if (!snapshot) {
      window.sessionStorage.removeItem(PANORAMA_SESSION_KEY)
      return
    }
    const safePanorama =
      snapshot.panorama && !snapshot.panorama.url.startsWith('blob:')
        ? snapshot.panorama
        : null
    window.sessionStorage.setItem(
      PANORAMA_SESSION_KEY,
      JSON.stringify({
        userId: snapshot.userId,
        prompt: snapshot.prompt,
        lightingId: snapshot.lightingId,
        panorama: safePanorama,
        pendingJob: snapshot.pendingJob,
      })
    )
  } catch {
    // ignore storage quota errors
  }
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl)
  return res.blob()
}

export function PanoramaStudioWorkshop({
  initialSourceUrl,
}: {
  initialSourceUrl?: string
} = {}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const {
    user,
    bootstrapLoaded,
    providers,
    providersLoaded,
    selectedProvider,
    selectedProfileByProvider,
    selectedResolutionByProfile,
    history,
  } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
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
    setUserPrompt,
    setSceneNote,
    setRemixGallerySource,
    clearRecipe,
    addExtraImage,
    refreshBootstrap,
    refreshHistory,
  } = useStudioActions()

  const initialSession = useMemo(() => readPanoramaSession(), [])
  const shouldRestore = !initialSourceUrl || initialSession?.panorama?.url === initialSourceUrl
  const restoredUserIdRef = useRef<string | null>(initialSession?.userId ?? null)
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)

  const [prompt, setPrompt] = useState(() => (shouldRestore ? initialSession?.prompt ?? '' : ''))
  const [lightingId, setLightingId] = useState<string | null>(() =>
    shouldRestore ? initialSession?.lightingId ?? null : null
  )
  const [sceneRef, setSceneRef] = useState<SceneRefDraft | null>(null)
  const [panorama, setPanorama] = useState<PanoramaSource | null>(() => {
    if (initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))) {
      const r2Key = initialSourceUrl.startsWith('/api/files/')
        ? initialSourceUrl.slice('/api/files/'.length)
        : undefined
      return { url: initialSourceUrl, r2Key, title: '全景片场' }
    }
    return shouldRestore ? initialSession?.panorama ?? null : null
  })
  const [pendingJob, setPendingJob] = useState<PendingPanoramaJob | null>(() =>
    shouldRestore ? initialSession?.pendingJob ?? null : null
  )
  const [isGenerating, setIsGenerating] = useState(() =>
    Boolean(shouldRestore && initialSession?.pendingJob)
  )
  const [progressText, setProgressText] = useState(() =>
    shouldRestore ? initialSession?.pendingJob?.progressText ?? '正在搭建 360° 空间…' : ''
  )
  const [generateError, setGenerateError] = useState<string | null>(null)
  const [cancellingQueue, setCancellingQueue] = useState(false)

  // 取景器状态
  const [camera, setCamera] = useState<PanoramaCameraState>({ yaw: 0, pitch: 0, focalMm: 35 })
  const [shotRatio, setShotRatio] = useState<StudioAspectRatio>('16:9')
  const [showGrid, setShowGrid] = useState(true)
  const [seamBlend, setSeamBlend] = useState(true)
  const [loadingImage, setLoadingImage] = useState(false)
  const [viewerError, setViewerError] = useState<string | null>(null)
  const [panoRetryKey, setPanoRetryKey] = useState(0)
  const [shutterFlash, setShutterFlash] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [shots, setShots] = useState<CapturedShot[]>(() => {
    const targetUrl = initialSourceUrl || (shouldRestore ? initialSession?.panorama?.url ?? null : null)
    if (
      targetUrl &&
      livePanoramaShots.panoramaUrl === targetUrl &&
      (!initialSession?.userId || livePanoramaShots.userId === initialSession.userId)
    ) {
      return livePanoramaShots.shots.map((s) => ({ ...s, busyAction: null }))
    }
    return []
  })
  const [packingZip, setPackingZip] = useState(false)
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const [stageDragOver, setStageDragOver] = useState(false)

  // 选图器（支持区分「载入已有全景图」与「选择参考场景图」）
  const [pickerTarget, setPickerTarget] = useState<'panorama' | 'sceneRef' | null>(null)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('works')

  // 本地画笔覆盖（默认优先选用高清晰度多模态画笔，避免被其他页面状态卡住）
  const [localProvider, setLocalProvider] = useState<ImageProviderId | null>(null)
  const [localProfileByProvider, setLocalProfileByProvider] = useState<
    Partial<Record<ImageProviderId, string>>
  >({})
  const [localResByProfile, setLocalResByProfile] = useState<Record<string, StudioResolution>>({})

  const stageWrapRef = useRef<HTMLDivElement | null>(null)
  const shotsSectionRef = useRef<HTMLElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const rendererRef = useRef<PanoramaWebGLRenderer | null>(null)
  const rendererCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const loadedSurfaceRef = useRef<HTMLCanvasElement | null>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })

  const panoFileInputRef = useRef<HTMLInputElement | null>(null)
  const refFileInputRef = useRef<HTMLInputElement | null>(null)
  const cachedTemplateRef = useRef<{ userId: string; url: string; r2Key: string } | null>(null)
  const sampleIdxRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<number | null>(null)
  const resumedJobIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  const cameraRef = useRef(camera)
  cameraRef.current = camera
  const shotRatioRef = useRef(shotRatio)
  shotRatioRef.current = shotRatio
  const seamBlendRef = useRef(seamBlend)
  seamBlendRef.current = seamBlend
  const dragStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startYaw: number
    startPitch: number
  } | null>(null)

  const effectiveProfileByProvider = useMemo(
    () => ({ ...selectedProfileByProvider, ...localProfileByProvider }),
    [selectedProfileByProvider, localProfileByProvider]
  )

  // 计算可用画笔与默认清晰度（有空间参考图时自动回退支持图生图且满足参考张数的兼容画笔）
  const resolvedBrush = useMemo<{
    providerId: ImageProviderId
    profile: ProviderModelPublicInfo | null
  }>(() => {
    const isModelCompat = (m: ProviderModelPublicInfo) => {
      if (!m.enabled || !m.configured) return false
      if (sceneRef) {
        return getProfileModeCompatibility(m, 'recipe', {
          textFallbackEnabled: false,
          refCount: 2,
        }).compatible
      }
      return getProfileModeCompatibility(m, 'prompt', { textFallbackEnabled: true }).compatible
    }

    const pickModelFromProvider = (provId: ImageProviderId) => {
      const prov = providers.find((p) => p.providerId === provId && p.enabled && p.configured)
      if (!prov) return null
      const compatModels = prov.models.filter(isModelCompat)
      if (compatModels.length === 0) return null
      const preferredId = effectiveProfileByProvider[provId]
      if (preferredId) {
        const hit = compatModels.find((m) => m.profileId === preferredId)
        if (hit) return { providerId: prov.providerId, profile: hit }
      }
      return {
        providerId: prov.providerId,
        profile: compatModels.find((m) => m.isDefault) ?? compatModels[0]!,
      }
    }

    const order: ImageProviderId[] = []
    if (localProvider) order.push(localProvider)
    order.push('gemini')
    if (selectedProvider) order.push(selectedProvider)
    for (const p of providers) {
      if (!order.includes(p.providerId)) order.push(p.providerId)
    }

    for (const pid of order) {
      const picked = pickModelFromProvider(pid)
      if (picked) return picked
    }
    return { providerId: localProvider ?? selectedProvider, profile: null }
  }, [localProvider, providers, selectedProvider, effectiveProfileByProvider, sceneRef])

  const activeProviderId: ImageProviderId = resolvedBrush.providerId
  const activeProfile: ProviderModelPublicInfo | null = resolvedBrush.profile

  const resolutionOptions = useMemo(() => {
    if (!activeProfile) return []
    return activeProfile.resolutions
  }, [activeProfile])

  const activeResolution: StudioResolution | null = useMemo(() => {
    if (!activeProfile || resolutionOptions.length === 0) return null
    const localPick = localResByProfile[activeProfile.profileId]
    if (localPick && resolutionOptions.some((r) => r.resolution === localPick)) {
      return localPick
    }
    const storePick = selectedResolutionByProfile[activeProfile.profileId]
    if (storePick && resolutionOptions.some((r) => r.resolution === storePick)) {
      return storePick
    }
    // 全景片场需要裁切局部视角，默认优先 2K，其次 4K 或画笔默认档位
    const prefer2k = resolutionOptions.find((r) => r.resolution === '2K')
    if (prefer2k) return prefer2k.resolution
    const prefer4k = resolutionOptions.find((r) => r.resolution === '4K')
    if (prefer4k) return prefer4k.resolution
    return activeProfile.defaultResolution ?? resolutionOptions[0]?.resolution ?? null
  }, [activeProfile, resolutionOptions, localResByProfile, selectedResolutionByProfile])

  const creditCost = useMemo(() => {
    if (!activeProfile) return 0
    return getUserEffectiveCreditCost(
      getEffectiveProfileCreditCost(activeProfile, activeResolution),
      user?.role
    )
  }, [activeProfile, activeResolution, user?.role])

  // 会话持久化
  const persistRef = useRef<PanoramaSessionSnapshot | null>(null)
  persistRef.current = {
    userId: user?.id ?? restoredUserIdRef.current,
    prompt,
    lightingId,
    panorama: panorama && !panorama.isLocalObjectUrl ? panorama : null,
    pendingJob,
  }

  useEffect(() => {
    livePanoramaShots = {
      userId: user?.id ?? restoredUserIdRef.current,
      panoramaUrl: panorama?.url ?? null,
      shots: shots.slice(0, 8),
    }
  }, [user?.id, panorama?.url, shots])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (persistRef.current) writePanoramaSession(persistRef.current)
    }, 240)
    return () => window.clearTimeout(timer)
  }, [user?.id, prompt, lightingId, panorama, pendingJob])

  // 账号切换 / 退出登录隔离清理
  const authPromptedSourceRef = useRef<string | null>(null)
  const syncedInitialSourceRef = useRef<string | null>(
    initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))
      ? initialSourceUrl
      : null
  )

  useEffect(() => {
    const curUserId = user?.id ?? null
    const prevUserId = prevUserIdRef.current
    prevUserIdRef.current = curUserId
    const switched =
      (curUserId !== null &&
        restoredUserIdRef.current !== null &&
        restoredUserIdRef.current !== curUserId) ||
      (prevUserId !== null && curUserId === null) ||
      (bootstrapLoaded && curUserId === null && restoredUserIdRef.current !== null)
    if (switched) {
      restoredUserIdRef.current = curUserId
      writePanoramaSession(null)
      livePanoramaShots = { userId: curUserId, panoramaUrl: null, shots: [] }
      abortRef.current?.abort()
      abortRef.current = null
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      resumedJobIdRef.current = null
      cachedTemplateRef.current = null
      authPromptedSourceRef.current = null
      syncedInitialSourceRef.current = null
      const oldPanoUrl = blobUrlsRef.current.panoUrl
      const oldRefUrl = blobUrlsRef.current.sceneRefUrl
      if (oldPanoUrl) URL.revokeObjectURL(oldPanoUrl)
      if (oldRefUrl) URL.revokeObjectURL(oldRefUrl)
      setPanorama(null)
      setSceneRef(null)
      setShots([])
      setPendingJob(null)
      setIsGenerating(false)
      setGenerateError(null)
      setPrompt('')
      setLightingId(null)
    } else if (curUserId !== null && restoredUserIdRef.current === null) {
      restoredUserIdRef.current = curUserId
    }
  }, [bootstrapLoaded, user?.id])

  const blobUrlsRef = useRef<{ panoUrl: string | null; sceneRefUrl: string | null }>({
    panoUrl: null,
    sceneRefUrl: null,
  })
  useEffect(() => {
    blobUrlsRef.current = {
      panoUrl: panorama?.url.startsWith('blob:') ? panorama.url : null,
      sceneRefUrl: sceneRef?.previewUrl.startsWith('blob:') ? sceneRef.previewUrl : null,
    }
  }, [panorama?.url, sceneRef?.previewUrl])

  const releaseLoadedSurface = useCallback(() => {
    const surface = loadedSurfaceRef.current
    if (surface) {
      if (surface instanceof HTMLCanvasElement) {
        surface.width = 0
        surface.height = 0
      }
      loadedSurfaceRef.current = null
    }
  }, [])

  // 卸载清理
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (persistRef.current) writePanoramaSession(persistRef.current)
      if (blobUrlsRef.current.panoUrl) URL.revokeObjectURL(blobUrlsRef.current.panoUrl)
      if (blobUrlsRef.current.sceneRefUrl) URL.revokeObjectURL(blobUrlsRef.current.sceneRefUrl)
      releaseLoadedSurface()
      abortRef.current?.abort()
      abortRef.current = null
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      rendererRef.current?.dispose(true)
      rendererRef.current = null
      rendererCanvasRef.current = null
    }
  }, [releaseLoadedSurface])

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    abortRef.current?.abort()
    abortRef.current = null
    resumedJobIdRef.current = null
  }, [])

  const startPollingJob = useCallback(
    (jobId: string, sceneTitle: string, options?: { immediate?: boolean }) => {
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      resumedJobIdRef.current = jobId
      setIsGenerating(true)
      let round = 0
      let consecutiveNetErrors = 0

      const pollOnce = async () => {
        if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
        round += 1
        if (round > 120) {
          stopPolling()
          setPendingJob(null)
          setIsGenerating(false)
          setProgressText('')
          toast.info('等待超时，可稍后到「我的作品」查看全景片场')
          return
        }
        try {
          const res = await fetchGenerationByIdApi(jobId)
          consecutiveNetErrors = 0
          if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
          const job = res.job
          if (job.status === 'succeeded' && job.imageUrl) {
            if (pollTimerRef.current !== null) {
              window.clearTimeout(pollTimerRef.current)
              pollTimerRef.current = null
            }
            resumedJobIdRef.current = null
            setPendingJob(null)
            setIsGenerating(false)
            setGenerateError(null)
            setPanorama({
              url: job.imageUrl,
              r2Key: job.imageUrl.startsWith('/api/files/')
                ? job.imageUrl.slice('/api/files/'.length)
                : undefined,
              title: sceneTitle || '全景片场',
            })
            setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
            setShots([])
            void refreshHistory()
            void refreshBootstrap()
            toast.success('360° 全景片场已搭建完成，可自由旋转取景')
            return
          }
          if (job.status === 'failed' || job.status === 'cancelled') {
            if (pollTimerRef.current !== null) {
              window.clearTimeout(pollTimerRef.current)
              pollTimerRef.current = null
            }
            resumedJobIdRef.current = null
            setPendingJob(null)
            setIsGenerating(false)
            setGenerateError(
              job.errorMessage || (job.status === 'cancelled' ? '任务已取消' : '搭建失败')
            )
            void refreshHistory()
            void refreshBootstrap()
            return
          }
          const ahead = job.queueInfo?.aheadCount ?? 0
          const nextText =
            job.status === 'queued'
              ? ahead > 0
                ? `排队中（前方 ${ahead} 项）…`
                : '排队中，即将开始搭建…'
              : job.liveProgress?.message || '正在搭建 360° 空间…'
          setProgressText(nextText)
          setPendingJob((prev) =>
            prev && prev.jobId === jobId
              ? { ...prev, isQueued: job.status === 'queued', progressText: nextText }
              : prev
          )
          pollTimerRef.current = window.setTimeout(() => void pollOnce(), 2500)
        } catch (err) {
          if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
          if (
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          ) {
            stopPolling()
            setPendingJob(null)
            setIsGenerating(false)
            return
          }
          consecutiveNetErrors += 1
          if (consecutiveNetErrors >= 4) {
            stopPolling()
            setPendingJob(null)
            setIsGenerating(false)
            setGenerateError('网络波动导致轮询中断，请在「我的作品」查看生成结果')
            return
          }
          pollTimerRef.current = window.setTimeout(() => void pollOnce(), 3500)
        }
      }

      if (options?.immediate) {
        void pollOnce()
      } else {
        pollTimerRef.current = window.setTimeout(() => void pollOnce(), 1200)
      }
    },
    [refreshBootstrap, refreshHistory, stopPolling]
  )

  // 外部 ?source= 带入未登录拦截（按 URL 去重）+ 页内路由切换/登录后同步
  useEffect(() => {
    if (!initialSourceUrl) return
    if (bootstrapLoaded && !user && initialSourceUrl.startsWith('/api/files/')) {
      if (authPromptedSourceRef.current === initialSourceUrl) return
      authPromptedSourceRef.current = initialSourceUrl
      toast.info('请先登录后打开站内全景图')
      openAuthModal('login')
      return
    }
    if (initialSourceUrl.startsWith('/api/files/') && !user) return
    if (syncedInitialSourceRef.current === initialSourceUrl) return
    syncedInitialSourceRef.current = initialSourceUrl
    const r2Key = initialSourceUrl.startsWith('/api/files/')
      ? initialSourceUrl.slice('/api/files/'.length)
      : undefined
    setPanorama({ url: initialSourceUrl, r2Key, title: '全景片场' })
    setShots([])
    setGenerateError(null)
  }, [initialSourceUrl, bootstrapLoaded, user, openAuthModal])

  // 切页返回后无缝恢复进行中的全景搭建任务轮询
  useEffect(() => {
    const jobId = pendingJob?.jobId
    if (!jobId || !user) return
    if (resumedJobIdRef.current === jobId) return
    startPollingJob(jobId, pendingJob.sceneTitle, { immediate: true })
  }, [pendingJob?.jobId, pendingJob?.sceneTitle, user, startPollingJob])

  // 监测取景器容器尺寸
  useEffect(() => {
    const el = stageWrapRef.current
    if (!el) return
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      setStageSize({ width: Math.round(rect.width), height: Math.round(rect.height) })
    }
    updateSize()
    const ro = new ResizeObserver(updateSize)
    ro.observe(el)
    return () => ro.disconnect()
  }, [Boolean(panorama)])

  const stageSizeRef = useRef(stageSize)
  useEffect(() => {
    stageSizeRef.current = stageSize
  }, [stageSize])

  const succeededHistory = useMemo(
    () => history.filter((item) => item.status === 'succeeded' && Boolean(item.imageUrl)),
    [history]
  )

  // 渲染当前帧到 WebGL 取景器（使用 ResizeObserver 缓存尺寸，避免拖拽每帧触发 getBoundingClientRect 同步回流）
  const renderViewfinderFrame = useCallback(() => {
    const renderer = rendererRef.current
    const canvas = canvasRef.current
    if (!renderer || !canvas || !loadedSurfaceRef.current) return
    const width = stageSizeRef.current.width || canvas.clientWidth
    const height = stageSizeRef.current.height || canvas.clientHeight
    if (width < 4 || height < 4) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const ratioMeta = getShotRatioMeta(shotRatioRef.current)
    const frame = computeViewfinderFrameRect(width, height, ratioMeta.ratio)
    const shotTanHalfV = computeShotTanHalfV(cameraRef.current.focalMm, ratioMeta.ratio)
    renderer.render({
      width: width * dpr,
      height: height * dpr,
      tanHalfV: shotTanHalfV * frame.scaleY,
      yaw: cameraRef.current.yaw,
      pitch: cameraRef.current.pitch,
      seamBlend: seamBlendRef.current,
      supersample: false,
    })
  }, [])

  // 加载全景图到 WebGL 纹理
  useEffect(() => {
    if (!panorama?.url) {
      releaseLoadedSurface()
      rendererRef.current?.dispose(true)
      rendererRef.current = null
      rendererCanvasRef.current = null
      setViewerError(null)
      setLoadingImage(false)
      return
    }
    let cancelled = false
    setLoadingImage(true)
    setViewerError(null)

    void loadPanoramaBitmap(panorama.url)
      .then((bmp) => {
        if (cancelled || !mountedRef.current) {
          if (bmp.surface instanceof HTMLCanvasElement) {
            bmp.surface.width = 0
            bmp.surface.height = 0
          }
          return
        }
        releaseLoadedSurface()
        loadedSurfaceRef.current = bmp.surface
        setPanorama((prev) =>
          prev &&
          prev.url === panorama.url &&
          (prev.width !== bmp.naturalWidth || prev.height !== bmp.naturalHeight)
            ? { ...prev, width: bmp.naturalWidth, height: bmp.naturalHeight }
            : prev
        )
        const canvas = canvasRef.current
        if (!canvas) return
        if (!rendererRef.current || rendererCanvasRef.current !== canvas) {
          rendererRef.current?.dispose(true)
          rendererRef.current = new PanoramaWebGLRenderer(canvas, false)
          rendererCanvasRef.current = canvas
        }
        rendererRef.current.setImage(bmp.surface)
        setLoadingImage(false)
        renderViewfinderFrame()
      })
      .catch((err) => {
        if (cancelled || !mountedRef.current) return
        setLoadingImage(false)
        setViewerError(err instanceof Error ? err.message : '全景图加载失败')
      })

    return () => {
      cancelled = true
    }
  }, [panorama?.url, panoRetryKey, renderViewfinderFrame, releaseLoadedSurface])

  // 当相机、画幅、接缝开关或容器尺寸变化时即时重绘
  useEffect(() => {
    renderViewfinderFrame()
  }, [camera, shotRatio, seamBlend, stageSize.width, stageSize.height, renderViewfinderFrame])

  const frameRect = useMemo(() => {
    if (stageSize.width < 10 || stageSize.height < 10) return null
    const ratioMeta = getShotRatioMeta(shotRatio)
    return computeViewfinderFrameRect(stageSize.width, stageSize.height, ratioMeta.ratio)
  }, [stageSize.width, stageSize.height, shotRatio])

  // 指针拖拽旋转取景器 + 移动端双指捏合变焦（直接驱动 WebGL 重绘并节流 HUD 读数，避免 60–120Hz 整页 React 重渲染）
  const lastHudSyncRef = useRef(0)
  const touchPointsRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; focalMm: number } | null>(null)
  const handleStagePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch') {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touchPointsRef.current.size === 2) {
        const [a, b] = Array.from(touchPointsRef.current.values())
        pinchStartRef.current = {
          dist: Math.max(12, Math.hypot(b!.x - a!.x, b!.y - a!.y)),
          focalMm: cameraRef.current.focalMm,
        }
        dragStateRef.current = null
        return
      }
    }
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startYaw: cameraRef.current.yaw,
      startPitch: cameraRef.current.pitch,
    }
  }

  const handleStagePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch' && touchPointsRef.current.has(e.pointerId)) {
      touchPointsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (pinchStartRef.current && touchPointsRef.current.size >= 2) {
        const [a, b] = Array.from(touchPointsRef.current.values())
        const curDist = Math.max(12, Math.hypot(b!.x - a!.x, b!.y - a!.y))
        const scale = curDist / pinchStartRef.current.dist
        const nextCamera: PanoramaCameraState = {
          ...cameraRef.current,
          focalMm: clampFocalMm(Math.round(pinchStartRef.current.focalMm * scale)),
        }
        cameraRef.current = nextCamera
        renderViewfinderFrame()
        const now = performance.now()
        if (now - lastHudSyncRef.current >= 64) {
          lastHudSyncRef.current = now
          setCamera(nextCamera)
        }
        return
      }
    }
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    const focalScale = 35 / cameraRef.current.focalMm
    const sens = 0.0038 * focalScale
    // 自然手势：向右拖拽场景向右移动（镜头向左转），与主流 360° 全景一致
    const nextCamera: PanoramaCameraState = {
      ...cameraRef.current,
      yaw: normalizeYawRad(drag.startYaw - dx * sens),
      pitch: clampPitchRad(drag.startPitch + dy * sens),
    }
    cameraRef.current = nextCamera
    renderViewfinderFrame()
    const now = performance.now()
    if (now - lastHudSyncRef.current >= 64) {
      lastHudSyncRef.current = now
      setCamera(nextCamera)
    }
  }

  const handleStagePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') {
      touchPointsRef.current.delete(e.pointerId)
      if (touchPointsRef.current.size < 2 && pinchStartRef.current) {
        pinchStartRef.current = null
        setCamera({ ...cameraRef.current })
      }
    }
    if (dragStateRef.current?.pointerId === e.pointerId) {
      dragStateRef.current = null
      setCamera({ ...cameraRef.current })
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    }
  }

  // 原生非 passive wheel 监听，避免 React 合成 onWheel 触发浏览器 passive preventDefault 警告并阻止页面误滚动
  const hasPanoramaLoaded = Boolean(panorama)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !hasPanoramaLoaded) return
    const onNativeWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY > 0 ? -3 : 3
      const nextCamera: PanoramaCameraState = {
        ...cameraRef.current,
        focalMm: clampFocalMm(cameraRef.current.focalMm + delta),
      }
      cameraRef.current = nextCamera
      renderViewfinderFrame()
      const now = performance.now()
      if (now - lastHudSyncRef.current >= 64) {
        lastHudSyncRef.current = now
        setCamera(nextCamera)
      }
    }
    canvas.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onNativeWheel)
  }, [hasPanoramaLoaded, renderViewfinderFrame])

  const prevTopShotIdRef = useRef<string | null>(shots[0]?.id ?? null)
  useEffect(() => {
    const topId = shots[0]?.id ?? null
    if (topId && topId !== prevTopShotIdRef.current) {
      window.requestAnimationFrame(() => {
        shotsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    }
    prevTopShotIdRef.current = topId
  }, [shots])

  // 拍下当前机位（0 积分，本地 2x2 超采样无畸变截取）
  const handleCaptureShot = useCallback(async () => {
    const surface = loadedSurfaceRef.current
    if (!surface || capturing) return
    setCapturing(true)
    playCameraShutter()
    setShutterFlash(true)
    window.setTimeout(() => setShutterFlash(false), 180)
    try {
      const snap = cameraRef.current
      const ratioId = shotRatioRef.current
      const captured = await capturePanoramaShot(surface, snap, ratioId, seamBlendRef.current)
      const shot: CapturedShot = {
        id: makeId('shot'),
        dataUrl: captured.dataUrl,
        blob: captured.blob,
        width: captured.width,
        height: captured.height,
        aspectRatio: ratioId,
        focalMm: Math.round(snap.focalMm),
        compassDeg: yawRadToCompassDeg(snap.yaw),
        pitchDeg: pitchRadToDeg(snap.pitch),
      }
      setShots((prev) => [shot, ...prev])
      toast.success(
        `已拍下机位（${shot.focalMm}mm · ${String(shot.compassDeg).padStart(3, '0')}°），可在下方带进创作台或存为素材`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '截取机位失败')
    } finally {
      setCapturing(false)
    }
  }, [capturing])

  const handleStageKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!panorama) return
    const step = 0.08 * (35 / cameraRef.current.focalMm)
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setCamera((p) => ({ ...p, yaw: normalizeYawRad(p.yaw - step) }))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setCamera((p) => ({ ...p, yaw: normalizeYawRad(p.yaw + step) }))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCamera((p) => ({ ...p, pitch: clampPitchRad(p.pitch + step) }))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCamera((p) => ({ ...p, pitch: clampPitchRad(p.pitch - step) }))
    } else if (e.key === ' ') {
      e.preventDefault()
      void handleCaptureShot()
    }
  }

  // 上传机位图片到 R2（先经 compressReferenceBlob 压缩再上传并缓存，供发创作台 / 存素材复用）
  const ensureShotUploaded = async (shot: CapturedShot): Promise<{ url: string; r2Key: string }> => {
    if (shot.uploadedUrl && shot.r2Key) {
      return { url: shot.uploadedUrl, r2Key: shot.r2Key }
    }
    const rawBlob = shot.blob ?? (await dataUrlToBlob(shot.dataUrl))
    const rawFilename = `panorama_shot_${shot.compassDeg}deg_${shot.focalMm}mm.png`
    const compressed = await compressReferenceBlob(rawBlob, rawFilename)
    const uploaded = await uploadReferenceFileApi({
      file: compressed.file,
      filename: compressed.filename,
      purpose: 'extra',
      width: compressed.width,
      height: compressed.height,
    })
    setShots((prev) =>
      prev.map((s) => (s.id === shot.id ? { ...s, uploadedUrl: uploaded.url, r2Key: uploaded.r2Key } : s))
    )
    return { url: uploaded.url, r2Key: uploaded.r2Key }
  }

  const handleSendShotToStudio = async (shot: CapturedShot) => {
    if (!user) {
      toast.info('请先登录后带入创作台')
      openAuthModal('login')
      return
    }
    setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...s, busyAction: 'studio' } : s)))
    try {
      const { url, r2Key } = await ensureShotUploaded(shot)
      clearRecipe({ silent: true })
      setStudioMode('prompt')
      setUserPrompt('')
      setSceneNote('')
      setRemixGallerySource(null)
      addExtraImage({
        name: `片场机位 ${String(shot.compassDeg).padStart(3, '0')}° (${shot.focalMm}mm)`,
        url,
        r2Key,
        silent: true,
      })
      playInkStamp()
      toast.success('已将机位空景带入创作台，可直接 @演员卡 开拍')
      void navigate({ to: '/studio' })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '带入创作台失败')
    } finally {
      setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...s, busyAction: null } : s)))
    }
  }

  const handleSaveShotToVault = async (shot: CapturedShot) => {
    if (!user) {
      toast.info('请先登录后存入我的素材')
      openAuthModal('login')
      return
    }
    if (shot.savedAssetId) {
      toast.info('该机位已存入我的素材')
      return
    }
    setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...s, busyAction: 'vault' } : s)))
    try {
      const { url, r2Key } = await ensureShotUploaded(shot)
      const baseTitle = (panorama?.title || '全景片场').slice(0, 18)
      const created = await createUserAssetApi({
        dimension: 'scene',
        title: `${baseTitle} · ${String(shot.compassDeg).padStart(3, '0')}° ${shot.focalMm}mm`,
        r2Key,
        imageUrl: url,
        subType: '360° 片场机位',
        tags: ['全景片场', `${shot.focalMm}mm`, shot.aspectRatio],
      })
      setShots((prev) =>
        prev.map((s) => (s.id === shot.id ? { ...s, savedAssetId: created.asset.id } : s))
      )
      invalidateUserAssetsQueries(queryClient)
      playInkStamp()
      toast.success('已存入「我的素材 · 场景」')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入素材失败')
    } finally {
      setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...s, busyAction: null } : s)))
    }
  }

  const handleDownloadShot = async (shot: CapturedShot) => {
    const blob = shot.blob ?? (await dataUrlToBlob(shot.dataUrl))
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = downloadFileName(`片场机位_${shot.compassDeg}deg_${shot.focalMm}mm`, '', 'png')
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDownloadAllShotsZip = async () => {
    if (packingZip || shots.length < 2) return
    setPackingZip(true)
    try {
      const entries = await Promise.all(
        shots.map(async (shot, idx) => {
          const blob = shot.blob ?? (await dataUrlToBlob(shot.dataUrl))
          const bytes = new Uint8Array(await blob.arrayBuffer())
          return {
            name: `${String(idx + 1).padStart(2, '0')}_${String(shot.compassDeg).padStart(3, '0')}deg_${shot.focalMm}mm_${shot.aspectRatio.replace(':', 'x')}.png`,
            data: bytes,
          }
        })
      )
      const zipBlob = buildZipBlob(entries)
      const url = URL.createObjectURL(zipBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = downloadFileName(`${(panorama?.title || '全景片场').slice(0, 18)}_多机位`, '', 'zip')
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success(`已打包下载 ${entries.length} 张机位空景`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '打包下载失败')
    } finally {
      setPackingZip(false)
    }
  }

  const handleDownloadRawPanorama = async () => {
    if (!panorama?.url) return
    try {
      const res = await fetch(panorama.url, { credentials: 'include' })
      if (!res.ok) throw new Error('下载全景图失败')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = downloadFileName(`${(panorama.title || '全景片场').slice(0, 20)}_360`, panorama.url, 'png')
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '下载全景图失败')
    }
  }

  const clearPanorama = useCallback(() => {
    if (isGenerating) {
      toast.info('全景搭建进行中，请等待完成后再清空')
      return
    }
    const prevPanoBlob = blobUrlsRef.current.panoUrl
    if (prevPanoBlob) URL.revokeObjectURL(prevPanoBlob)
    setPanorama(null)
    setShots([])
    setViewerError(null)
    setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
    playBrassDialTick()
  }, [isGenerating])

  // 加载本地全景图（直接进入取景器，0 积分）
  const loadLocalPanoramaFile = (file: File) => {
    if (isGenerating) {
      toast.info('全景搭建进行中，请等待完成后再更换')
      return
    }
    if (!file.type.startsWith('image/')) {
      toast.error('请上传 PNG、JPG 或 WebP 图片文件')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('单张全景图请控制在 15 MB 以内')
      return
    }
    const prevPanoBlob = blobUrlsRef.current.panoUrl
    if (prevPanoBlob) URL.revokeObjectURL(prevPanoBlob)
    const objUrl = URL.createObjectURL(file)
    setPanorama({
      url: objUrl,
      title: file.name.replace(/\.[^.]+$/, '') || '本地全景图',
      isLocalObjectUrl: true,
    })
    setViewerError(null)
    setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
    setShots([])
    playMechanicalSwitch()
  }

  const applyLocalSceneRefFile = (file: File) => {
    if (isGenerating) {
      toast.info('全景搭建进行中，请等待完成后再更换')
      return
    }
    if (!file.type.startsWith('image/')) {
      toast.error('请上传 PNG、JPG 或 WebP 图片文件')
      return
    }
    if (file.size > 15 * 1024 * 1024) {
      toast.error('单张参考图请控制在 15 MB 以内')
      return
    }
    const prevRefBlob = blobUrlsRef.current.sceneRefUrl
    if (prevRefBlob) URL.revokeObjectURL(prevRefBlob)
    const previewUrl = URL.createObjectURL(file)
    setSceneRef({
      previewUrl,
      file,
      title: file.name.replace(/\.[^.]+$/, '') || '参考场景',
    })
  }

  const handlePanoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) loadLocalPanoramaFile(file)
  }

  const handleStageDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setStageDragOver(false)
    if (isGenerating) return
    const file = e.dataTransfer.files?.[0]
    if (file) loadLocalPanoramaFile(file)
  }

  // 参考场景图选择（本地上传）
  const handleRefFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) applyLocalSceneRefFile(file)
  }

  // 搭建 360° 全景片场（调用后端 generation pipeline）
  const handleGeneratePanorama = async () => {
    if (isGenerating) return
    if (!user) {
      toast.info('请先登录后搭建全景片场')
      openAuthModal('login')
      return
    }
    const trimmedPrompt = prompt.trim()
    if (!trimmedPrompt && !sceneRef) {
      toast.info('请先输入空间描述，或选择一张参考场景图')
      return
    }
    if (!activeProfile) {
      toast.error('当前暂无可用生图画笔，请稍后再试')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < creditCost) {
      toast.error(`当前积分不足（需要 ${creditCost} 积分）`)
      openAccountModal('redeem')
      return
    }

    stopPolling()
    setGenerateError(null)
    setIsGenerating(true)
    setProgressText('正在准备 2:1 全景画布…')
    playCameraShutter()

    const ctrl = new AbortController()
    abortRef.current = ctrl
    let receivedJobId: string | null = null
    let streamCompleted = false
    const sceneTitle = (trimmedPrompt || sceneRef?.title || '全景片场').slice(0, 28)

    try {
      // 检查当前画笔是否支持带参考图（I2I），支持时自动注入 2048×1024 2:1 模板确保精确 2:1 等距柱状输出
      const modeCompat = getProfileModeCompatibility(activeProfile, 'recipe', {
        textFallbackEnabled: false,
        refCount: sceneRef ? 2 : 1,
      })
      const supportsI2I = modeCompat.compatible
      if (sceneRef && !supportsI2I) {
        throw new Error('当前所选画笔不支持参考场景图，请切换支持图生图的画笔')
      }

      const extraImages: Array<{ id: string; name: string; url: string; r2Key?: string }> = []
      if (supportsI2I) {
        if (cachedTemplateRef.current && cachedTemplateRef.current.userId === user.id) {
          extraImages.push({
            id: 'panorama_2x1_template',
            name: '2:1 全景画布',
            url: cachedTemplateRef.current.url,
            r2Key: cachedTemplateRef.current.r2Key,
          })
        } else {
          const tplBlob = await createPanoramaTemplateBlob()
          const uploadedTpl = await uploadReferenceFileApi({
            file: tplBlob,
            filename: 'panorama_2x1_template.jpg',
            purpose: 'extra',
            width: 2048,
            height: 1024,
          })
          cachedTemplateRef.current = {
            userId: user.id,
            url: uploadedTpl.url,
            r2Key: uploadedTpl.r2Key,
          }
          extraImages.push({
            id: 'panorama_2x1_template',
            name: '2:1 全景画布',
            url: uploadedTpl.url,
            r2Key: uploadedTpl.r2Key,
          })
        }
      }

      if (sceneRef) {
        setProgressText('正在上传参考场景图…')
        let refUrl = sceneRef.uploadedUrl || sceneRef.previewUrl
        let refR2Key = sceneRef.r2Key
        if (sceneRef.file && !sceneRef.r2Key) {
          const compressed = await compressReferenceBlob(
            sceneRef.file,
            `${sceneRef.title.slice(0, 24) || 'scene-ref'}.jpg`
          )
          const uploadedRef = await uploadReferenceFileApi({
            file: compressed.file,
            filename: compressed.filename,
            purpose: 'extra',
            width: compressed.width,
            height: compressed.height,
          })
          refUrl = uploadedRef.url
          refR2Key = uploadedRef.r2Key
          setSceneRef((prev) =>
            prev ? { ...prev, uploadedUrl: uploadedRef.url, r2Key: uploadedRef.r2Key } : prev
          )
        }
        extraImages.push({
          id: 'panorama_scene_ref',
          name: sceneRef.title || '参考场景',
          url: refUrl,
          ...(refR2Key ? { r2Key: refR2Key } : {}),
        })
      }

      if (ctrl.signal.aborted) return

      const lightingMeta = lightingId
        ? LIGHTING_PRESETS.find((l) => l.id === lightingId)
        : null
      const composedSceneNote = [trimmedPrompt, lightingMeta?.cue].filter(Boolean).join('，')

      setProgressText('正在搭建 360° 全景空间…')
      const result = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'panorama',
          provider: activeProviderId,
          modelProfileId: activeProfile.profileId,
          ...(activeResolution ? { resolution: activeResolution } : {}),
          stylePreset: 'none',
          aspectRatio: activeProviderId === 'gemini' ? 'auto' : '16:9',
          sceneNote: composedSceneNote,
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages,
          },
        },
        {
          signal: ctrl.signal,
          onProgress: (p) => {
            if (!mountedRef.current || ctrl.signal.aborted) return
            if (p.message) setProgressText(p.message)
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              setPendingJob({
                jobId: p.jobId,
                sceneTitle,
                isQueued: p.stage === 'queued',
                progressText: p.message || '正在搭建 360° 空间…',
              })
            }
          },
        }
      )

      streamCompleted = true
      if (!mountedRef.current || ctrl.signal.aborted) return
      if (result.kind === 'queued') {
        const ahead = result.queueInfo.aheadCount ?? 0
        const qMsg = ahead > 0 ? `排队中（前方 ${ahead} 项）…` : '排队中，即将开始搭建…'
        setProgressText(qMsg)
        setPendingJob({
          jobId: result.job.id,
          sceneTitle,
          isQueued: true,
          progressText: qMsg,
        })
        startPollingJob(result.job.id, sceneTitle)
        void refreshBootstrap()
        return
      }

      if (result.job.status === 'succeeded' && result.job.imageUrl) {
        resumedJobIdRef.current = null
        setPendingJob(null)
        setIsGenerating(false)
        setPanorama({
          url: result.job.imageUrl,
          r2Key: result.job.imageUrl.startsWith('/api/files/')
            ? result.job.imageUrl.slice('/api/files/'.length)
            : undefined,
          title: sceneTitle,
        })
        setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
        setShots([])
        void refreshHistory()
        void refreshBootstrap()
        toast.success('360° 全景片场已就绪，拖拽视角即可连拍多机位空景')
      } else {
        throw new Error(result.job.errorMessage || '全景片场搭建失败，请稍后重试')
      }
    } catch (err) {
      if (ctrl.signal.aborted) return
      if (!mountedRef.current) return
      if (receivedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        // SSE 流在云端已扣费立项后断流：直接切入轮询继续同步进度
        setProgressText('网络波动，已转入后台继续同步进度…')
        toast.info('网络波动，全景空间仍在云端搭建，正在恢复进度同步')
        startPollingJob(receivedJobId, sceneTitle, { immediate: true })
        return
      }
      resumedJobIdRef.current = null
      setPendingJob(null)
      setIsGenerating(false)
      const msg = err instanceof Error ? err.message : '全景片场搭建失败'
      setGenerateError(msg)
      toast.error(msg)
      void refreshBootstrap()
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null
    }
  }

  const handleStopWaiting = () => {
    stopPolling()
    setPendingJob(null)
    setIsGenerating(false)
    setProgressText('')
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }

  const handleCancelQueued = async () => {
    if (!pendingJob?.jobId || cancellingQueue) return
    setCancellingQueue(true)
    try {
      await cancelQueuedGenerationApi(pendingJob.jobId)
      stopPolling()
      setPendingJob(null)
      setIsGenerating(false)
      setGenerateError(null)
      setProgressText('')
      toast.success('已取消排队，积分已退还')
      void refreshBootstrap()
      void refreshHistory()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '取消排队失败')
    } finally {
      setCancellingQueue(false)
    }
  }

  const compassDeg = yawRadToCompassDeg(camera.yaw)
  const pitchDeg = pitchRadToDeg(camera.pitch)
  const focalRounded = Math.round(camera.focalMm)

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      {/* 隐藏文件输入：载入已有全景图 / 上传参考场景图 */}
      <input
        ref={panoFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        onChange={handlePanoFileChange}
      />
      <input
        ref={refFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        onChange={handleRefFileChange}
      />

      {/* 顶部工作台头：左主标题，右运行状态/分辨率印章 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          <EditorialTextEffect text="全景片场" stagger={0.04} />
        </h1>

        {(isGenerating || (panorama?.width && panorama?.height)) && (
          <div className="flex items-center gap-2 text-xs">
            {isGenerating ? (
              <span className="ed-oval-stamp bg-card/85 text-foreground">
                <span className="size-1.5 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none" />
                <span>{progressText || '正在搭建全景片场…'}</span>
              </span>
            ) : (
              panorama?.width &&
              panorama?.height && (
                <span className="ed-oval-stamp bg-card/85 font-mono text-foreground tabular-nums">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-[#19857B]" />
                  <span>
                    {panorama.width}×{panorama.height}
                  </span>
                </span>
              )
            )}
          </div>
        )}
      </header>

      {/* 双栏主工作台：左侧 360° 光学取景器 + 机位胶片条，右侧片场搭建控制台 */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_372px] xl:grid-cols-[minmax(0,1fr)_396px]">
        {/* 左区：360° 取景器 + 已拍机位 */}
        <div className="flex min-w-0 flex-col gap-5">
          <section className="atelier-glass relative flex flex-col gap-3 overflow-hidden rounded-[22px] p-3.5 sm:p-4">
            <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]" />
            {/* 取景器顶栏：左标题与角度读数，右状态开关与载入/导出 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <CompassIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
                  <span>取景器</span>
                </h2>
                {panorama && (
                  <span className="rounded-full border border-border/80 bg-secondary/75 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                    方位 {String(compassDeg).padStart(3, '0')}° · 俯仰{' '}
                    {pitchDeg >= 0 ? `+${pitchDeg}` : pitchDeg}° · {focalRounded}mm
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {panorama && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setShowGrid((v) => !v)
                      }}
                      title="九宫格构图辅助线"
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                        showGrid
                          ? 'border-foreground/30 bg-secondary text-foreground'
                          : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <Grid3X3Icon className="size-3.5" />
                      <span className="hidden sm:inline">九宫格</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setSeamBlend((v) => !v)
                      }}
                      title="自动柔化 0°/360° 首尾接缝"
                      className={cn(
                        'inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                        seamBlend
                          ? 'border-[#855B00]/35 bg-[#E5A918]/12 text-[#855B00] dark:border-[#E5A918]/40 dark:text-[#F5C443]'
                          : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <span>边缘融合</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
                      }}
                      title="水平归位"
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <RotateCcwIcon className="size-3.5" />
                      <span className="hidden sm:inline">归位</span>
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        setPickerTarget('panorama')
                        setPickerTab(user ? 'works' : 'gallery')
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ImagesIcon className="size-3.5" />
                      <span>换全景图</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadRawPanorama()}
                      title="下载 360° 全景原图"
                      aria-label="下载 360° 全景原图"
                      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <DownloadIcon className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={clearPanorama}
                      title={isGenerating ? '搭建进行中暂不可清空' : '清空全景图'}
                      aria-label="清空全景图"
                      className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* 光学取景画布主体 */}
            <div
              ref={stageWrapRef}
              tabIndex={panorama ? 0 : -1}
              onKeyDown={handleStageKeyDown}
              onDragOver={(e) => {
                if (isGenerating) return
                e.preventDefault()
                setStageDragOver(true)
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                setStageDragOver(false)
              }}
              onDrop={handleStageDrop}
              className={cn(
                'relative h-[clamp(300px,50vh,480px)] w-full overflow-hidden rounded-[16px] border outline-none focus-visible:ring-2 focus-visible:ring-ring',
                panorama
                  ? 'border-border/90 bg-[#121110]'
                  : 'ed-mat border-border/80',
                stageDragOver && !isGenerating && 'ring-2 ring-[#855B00] dark:ring-[#E5A918]'
              )}
            >
              {panorama ? (
                <>
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={handleStagePointerUp}
                    className="block size-full cursor-grab touch-none select-none active:cursor-grabbing"
                  />

                  {/* 亮线构图取景框：框内与导出机位 1:1 像素一致 */}
                  {frameRect && !viewerError && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 overflow-hidden"
                    >
                      <div
                        style={{
                          left: frameRect.left,
                          top: frameRect.top,
                          width: frameRect.width,
                          height: frameRect.height,
                          boxShadow: '0 0 0 9999px rgba(10, 9, 8, 0.52)',
                        }}
                        className="absolute border border-white/55 transition-[left,top,width,height] duration-150 ease-[var(--ease-out)]"
                      >
                        {/* 四角金箔取景角标 */}
                        <span className="absolute -top-px -left-px h-3.5 w-3.5 border-t-2 border-l-2 border-[#E5A918]" />
                        <span className="absolute -top-px -right-px h-3.5 w-3.5 border-t-2 border-r-2 border-[#E5A918]" />
                        <span className="absolute -bottom-px -left-px h-3.5 w-3.5 border-b-2 border-l-2 border-[#E5A918]" />
                        <span className="absolute -right-px -bottom-px h-3.5 w-3.5 border-r-2 border-b-2 border-[#E5A918]" />

                        {/* 九宫格辅助线 */}
                        {showGrid && (
                          <>
                            <span className="absolute top-0 bottom-0 left-1/3 w-px bg-white/25" />
                            <span className="absolute top-0 bottom-0 left-2/3 w-px bg-white/25" />
                            <span className="absolute top-1/3 right-0 left-0 h-px bg-white/25" />
                            <span className="absolute top-2/3 right-0 left-0 h-px bg-white/25" />
                          </>
                        )}

                        {/* 中心准星 */}
                        <span className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-white/45" />
                        <span className="absolute top-1/2 left-1/2 h-px w-3 -translate-x-1/2 -translate-y-1/2 bg-white/45" />

                        {/* 框内左下角比例与焦段铭牌 */}
                        <span className="absolute bottom-2 left-2.5 rounded-full bg-black/55 px-2 py-0.5 font-mono text-xs text-white/90 backdrop-blur-sm">
                          {shotRatio} · {focalRounded}mm
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 快门闪白反馈 */}
                  {shutterFlash && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-10 bg-white/65 transition-opacity duration-150"
                    />
                  )}

                  {/* 加载中 / 异常提示 */}
                  {loadingImage && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 text-xs text-white backdrop-blur-xs">
                      <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
                      <span>正在载入 360° 全景贴图…</span>
                    </div>
                  )}
                  {viewerError && (
                    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/75 p-4 text-center text-xs text-white">
                      <p>{viewerError}</p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setViewerError(null)
                            setPanoRetryKey((k) => k + 1)
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-medium text-white hover:bg-white/25"
                        >
                          <RotateCcwIcon className="size-3.5" />
                          <span>重试加载</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearPanorama}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-transparent px-3.5 text-xs font-medium text-white/90 hover:bg-white/10"
                        >
                          <XIcon className="size-3.5" />
                          <span>清空</span>
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-4 p-6 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl border border-border/80 bg-card/85 text-[#855B00] shadow-xs dark:text-[#F5C443]">
                    <CompassIcon className="size-7" />
                  </div>
                  <div className="max-w-md space-y-1.5">
                    <p className="text-sm font-semibold text-foreground">
                      拖拽 360° 空间自由找机位，连拍绝对一致的多角度空景
                    </p>
                    <p className="text-xs text-muted-foreground">
                      描述场景搭建新片场，或直接载入已有的 360° 全景图开始取景
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        setPickerTarget('panorama')
                        setPickerTab(user ? 'works' : 'gallery')
                      }}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ImagesIcon className="size-3.5" />
                      <span>从站内载入全景图</span>
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => panoFileInputRef.current?.click()}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-4 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <UploadIcon className="size-3.5" />
                      <span>上传本地全景图</span>
                    </button>
                  </div>
                </div>
              )}

              {/* 统一全站光学扫描光带 */}
              <OpticalScanOverlay active={isGenerating} />
            </div>

            {/* 取景器底部机位控制栏：焦段 + 构图比例 + 拍下当前机位 */}
            {panorama && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  {/* 焦段快捷档位 */}
                  <div className="ks-recess inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full p-0.5 no-scrollbar">
                    {PANORAMA_FOCAL_PRESETS.map((preset) => {
                      const active = Math.abs(focalRounded - preset.mm) <= 3
                      const [mmText, descText] = preset.label.split(' ')
                      return (
                        <button
                          key={preset.mm}
                          type="button"
                          onClick={() => {
                            playBrassDialTick()
                            setCamera((p) => ({ ...p, focalMm: preset.mm }))
                          }}
                          className={cn(
                            'h-7.5 shrink-0 cursor-pointer rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                            active
                              ? 'bg-card font-semibold text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          <span className="font-mono">{mmText}</span>
                          {descText && <span className="hidden sm:inline"> {descText}</span>}
                        </button>
                      )
                    })}
                  </div>

                  {/* 无级变焦滑块 */}
                  <input
                    type="range"
                    aria-label="镜头焦距"
                    min={PANORAMA_MIN_FOCAL_MM}
                    max={PANORAMA_MAX_FOCAL_MM}
                    step={1}
                    value={focalRounded}
                    onChange={(e) =>
                      setCamera((p) => ({ ...p, focalMm: clampFocalMm(Number(e.target.value)) }))
                    }
                    className="h-1.5 w-20 cursor-pointer accent-[#855B00] sm:w-24 dark:accent-[#E5A918]"
                  />

                  {/* 构图比例 */}
                  <div className="ks-recess inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full p-0.5 no-scrollbar">
                    {PANORAMA_SHOT_RATIOS.map((opt) => {
                      const active = shotRatio === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            playBrassDialTick()
                            setShotRatio(opt.id)
                          }}
                          className={cn(
                            'h-7.5 shrink-0 cursor-pointer rounded-full px-2.5 font-mono text-xs whitespace-nowrap transition-colors',
                            active
                              ? 'bg-card font-semibold text-foreground shadow-xs'
                              : 'text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* 墨黑实体快门按钮（不与右侧朱砂红主 CTA 冲突） */}
                <button
                  type="button"
                  disabled={capturing || loadingImage || Boolean(viewerError)}
                  onClick={() => void handleCaptureShot()}
                  className="inline-flex h-9.5 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-foreground px-4 text-xs font-semibold text-background shadow-xs transition-[transform,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] disabled:opacity-50"
                >
                  {capturing ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <CameraIcon className="size-3.5" />
                  )}
                  <span>拍下当前机位</span>
                </button>
              </div>
            )}
          </section>

          {/* 已拍机位胶片条 */}
          {shots.length > 0 && (
            <section
              ref={shotsSectionRef}
              className="atelier-glass relative flex flex-col gap-3.5 overflow-hidden rounded-[22px] p-4"
            >
              <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-foreground">已拍机位</h2>
                  <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-xs text-muted-foreground tabular-nums">
                    {shots.length}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {shots.length >= 2 && (
                    <button
                      type="button"
                      disabled={packingZip}
                      onClick={() => void handleDownloadAllShotsZip()}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {packingZip ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <DownloadIcon className="size-3.5" />
                      )}
                      <span>{packingZip ? '打包中…' : '打包下载 ZIP'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setShots([])
                    }}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                  >
                    <XIcon className="size-3" />
                    <span>清空</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
                {shots.map((shot, idx) => (
                  <article
                    key={shot.id}
                    className={cn(
                      'group flex flex-col overflow-hidden rounded-[16px] border bg-card transition-colors',
                      idx === 0
                        ? 'border-[#855B00]/55 ring-1 ring-[#855B00]/20 dark:border-[#E5A918]/75 dark:ring-[#E5A918]/25'
                        : 'border-border/80 hover:border-foreground/25'
                    )}
                  >
                    <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-secondary/60">
                      <button
                        type="button"
                        aria-label={`放大查看机位 ${String(shot.compassDeg).padStart(3, '0')}° ${shot.focalMm}mm`}
                        onClick={() =>
                          setZoomImage({
                            url: shot.dataUrl,
                            title: `机位 ${String(shot.compassDeg).padStart(3, '0')}° · ${shot.focalMm}mm · ${shot.aspectRatio}`,
                          })
                        }
                        className="flex size-full cursor-zoom-in items-center justify-center focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <img
                          src={shot.dataUrl}
                          alt={`片场机位 ${shot.compassDeg}° ${shot.focalMm}mm`}
                          className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
                        />
                      </button>
                      <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 font-mono text-xs text-white backdrop-blur-xs">
                        {shot.focalMm}mm · {String(shot.compassDeg).padStart(3, '0')}° ·{' '}
                        {shot.aspectRatio}
                      </span>
                      <button
                        type="button"
                        aria-label="删除该机位"
                        onClick={() => setShots((prev) => prev.filter((s) => s.id !== shot.id))}
                        className="absolute top-2 right-2 inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-black/55 text-white/90 transition-colors hover:bg-black/80"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 border-t border-border/70 p-2">
                      <button
                        type="button"
                        disabled={Boolean(shot.busyAction)}
                        onClick={() => void handleSendShotToStudio(shot)}
                        className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full bg-foreground px-2.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {shot.busyAction === 'studio' ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : (
                          <ArrowRightIcon className="size-3.5" />
                        )}
                        <span>发创作台</span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(shot.busyAction) || Boolean(shot.savedAssetId)}
                        onClick={() => void handleSaveShotToVault(shot)}
                        className={cn(
                          'inline-flex h-8 items-center justify-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                          shot.savedAssetId
                            ? 'cursor-default border-[#19857B]/40 bg-[#19857B]/10 text-[#116E65] dark:text-[#4FD1C5]'
                            : 'cursor-pointer border-border/80 bg-card text-foreground hover:bg-secondary disabled:opacity-50'
                        )}
                      >
                        {shot.busyAction === 'vault' ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : shot.savedAssetId ? (
                          <CheckIcon className="size-3.5" />
                        ) : (
                          <BookmarkPlusIcon className="size-3.5" />
                        )}
                        <span>{shot.savedAssetId ? '已存素材' : '存为素材'}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="下载原图"
                        title="下载原图"
                        onClick={() => void handleDownloadShot(shot)}
                        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                      >
                        <DownloadIcon className="size-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* 右区：搭建片场控制台 */}
        <aside className="atelier-glass relative flex flex-col gap-4 overflow-hidden rounded-[22px] p-4 sm:p-5 lg:sticky lg:top-20">
          <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]" />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-foreground">搭建片场</h2>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => {
                playBrassDialTick()
                const next = SAMPLE_PROMPTS[sampleIdxRef.current % SAMPLE_PROMPTS.length]!
                sampleIdxRef.current += 1
                setPrompt(next)
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ShuffleIcon className="size-3" />
              <span>随机灵感</span>
            </button>
          </div>

          {/* 空间描述 */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="panorama-scene-prompt" className="text-xs font-medium text-muted-foreground">
              空间描述
            </label>
            <Textarea
              id="panorama-scene-prompt"
              rows={4}
              disabled={isGenerating}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="描述你想进入的 360° 空间，例如：午后阳光洒进的法式复古咖啡馆，木质吧台、弧形落地窗外是梧桐街景…"
              className="resize-none rounded-2xl border-border/85 bg-card/85 text-base leading-relaxed sm:text-sm"
            />
          </div>

          {/* 时段光影（可选单选，再点取消） */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">时段光影</span>
              {lightingId && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setLightingId(null)}
                  className="cursor-pointer text-xs text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                >
                  重置
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {LIGHTING_PRESETS.map((preset) => {
                const active = lightingId === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isGenerating}
                    onClick={() => {
                      playBrassDialTick()
                      setLightingId(active ? null : preset.id)
                    }}
                    className={cn(
                      'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                      active
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border/80 bg-card text-foreground/85 hover:border-foreground/30 hover:bg-secondary'
                    )}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 可选空间参考图 */}
          <div className="flex flex-col gap-2 border-t border-border/70 pt-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">空间参考图</span>
              <span className="text-xs text-muted-foreground">可选</span>
            </div>

            {sceneRef ? (
              <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-card/90 p-2">
                <img
                  src={sceneRef.previewUrl}
                  alt={sceneRef.title}
                  className="size-13 shrink-0 rounded-xl object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-foreground">{sceneRef.title}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    保留该图风格向四周延展为 360° 全景
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isGenerating}
                  aria-label="移除参考场景图"
                  onClick={() => {
                    if (sceneRef.previewUrl.startsWith('blob:')) {
                      URL.revokeObjectURL(sceneRef.previewUrl)
                    }
                    setSceneRef(null)
                  }}
                  className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <XIcon className="size-3.5" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => refFileInputRef.current?.click()}
                  className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/80 bg-card text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <UploadIcon className="size-3.5" />
                  <span>本地上传</span>
                </button>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    setPickerTarget('sceneRef')
                    setPickerTab(user ? 'works' : 'gallery')
                  }}
                  className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/80 bg-card text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ImagesIcon className="size-3.5" />
                  <span>站内选图</span>
                </button>
              </div>
            )}
          </div>

          {generateError && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
              {generateError}
            </div>
          )}

          {/* 沉底通栏：画笔选择 + 唯一朱砂红主操作按钮 */}
          <div className="-mx-4 -mb-4 mt-1 rounded-b-[22px] border-t border-border/80 bg-card/94 px-4 py-3 backdrop-blur-xl sm:-mx-5 sm:-mb-5 sm:px-5 dark:bg-[#181715]/94">
            <BrushPickerDock
              providers={providers}
              providersLoaded={providersLoaded}
              activeProviderId={activeProviderId}
              activeProfileId={activeProfile?.profileId ?? null}
              selectedProfileByProvider={effectiveProfileByProvider}
              activeBrushName={activeProfile?.displayName ?? '选择画笔'}
              activeResolution={activeResolution}
              resolutionOptions={resolutionOptions}
              onSelectResolution={(res) => {
                if (!activeProfile) return
                setLocalResByProfile((prev) => ({ ...prev, [activeProfile.profileId]: res }))
                if (res !== '8K') {
                  setSelectedResolutionForProfile(activeProfile.profileId, res)
                }
              }}
              onSelectProvider={(pid) => {
                setLocalProvider(pid)
                setSelectedProvider(pid)
              }}
              onSelectProfile={(pid, profileId) => {
                setLocalProvider(pid)
                setLocalProfileByProvider((prev) => ({ ...prev, [pid]: profileId }))
                setSelectedProvider(pid)
                setSelectedProfileForProvider(pid, profileId)
              }}
              studioMode={sceneRef ? 'recipe' : 'prompt'}
              refCount={sceneRef ? 2 : 1}
              hideUnsupported
              disabled={isGenerating}
              action={
                isGenerating && pendingJob?.isQueued ? (
                  <button
                    type="button"
                    disabled={cancellingQueue}
                    onClick={() => void handleCancelQueued()}
                    className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-secondary px-5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                  >
                    {cancellingQueue ? (
                      <LoaderCircleIcon className="size-4 animate-spin" />
                    ) : (
                      <XIcon className="size-4" />
                    )}
                    <span>取消排队</span>
                  </button>
                ) : isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStopWaiting}
                    className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-secondary px-5 text-xs font-semibold text-foreground transition-colors hover:bg-muted @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                  >
                    <XIcon className="size-4" />
                    <span>停止等待</span>
                  </button>
                ) : (
                  <ViewfinderButton
                    type="button"
                    tone="vermilion"
                    size="lg"
                    foley="none"
                    disabled={
                      Boolean(user) && (!activeProfile || (!prompt.trim() && !sceneRef))
                    }
                    onClick={() => {
                      if (!user) {
                        openAuthModal('login')
                        return
                      }
                      void handleGeneratePanorama()
                    }}
                    className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                  >
                    {!user ? (
                      <>
                        <LogInIcon className="size-4 shrink-0" />
                        <span>登录后生成</span>
                      </>
                    ) : !activeProfile ? (
                      <span>{providersLoaded ? '暂无可用画笔' : '加载画笔中…'}</span>
                    ) : !prompt.trim() && !sceneRef ? (
                      <span>请输入描述或选参考图</span>
                    ) : (
                      <>
                        <SparklesIcon className="size-4 shrink-0" />
                        <KineticRollText
                          text={creditCost > 0 ? `搭建片场 · ${creditCost} 积分` : '搭建片场'}
                        />
                      </>
                    )}
                  </ViewfinderButton>
                )
              }
            />
          </div>
        </aside>
      </div>

      {/* 站内选图弹窗（支持载入已有全景图或选择参考场景图） */}
      <ReferenceSourcePickerDialog
        open={pickerTarget !== null}
        isLoggedIn={Boolean(user)}
        recentWorks={succeededHistory}
        preferVaultDimension="scene"
        currentImageUrl={
          pickerTarget === 'panorama' ? panorama?.url ?? null : sceneRef?.previewUrl ?? null
        }
        onOpenChange={(open) => {
          if (!open) setPickerTarget(null)
        }}
        title={pickerTarget === 'panorama' ? '选择 360° 全景图' : '选择空间参考图'}
        activeTab={pickerTab}
        onTabChange={setPickerTab}
        onRequestLogin={() => {
          setPickerTarget(null)
          openAuthModal('login')
        }}
        onSelectLocalFile={(file) => {
          if (pickerTarget === 'panorama') {
            loadLocalPanoramaFile(file)
          } else if (pickerTarget === 'sceneRef') {
            applyLocalSceneRefFile(file)
          }
          setPickerTarget(null)
        }}
        onSelectImage={({ imageUrl, title }) => {
          const r2Key = imageUrl.startsWith('/api/files/')
            ? imageUrl.slice('/api/files/'.length)
            : undefined
          if (pickerTarget === 'panorama') {
            setPanorama({ url: imageUrl, r2Key, title: title || '全景片场' })
            setCamera({ yaw: 0, pitch: 0, focalMm: 35 })
            setShots([])
            playMechanicalSwitch()
          } else if (pickerTarget === 'sceneRef') {
            setSceneRef({
              previewUrl: imageUrl,
              uploadedUrl: r2Key ? imageUrl : undefined,
              r2Key,
              title: title || '空间参考图',
            })
          }
          setPickerTarget(null)
        }}
      />

      {/* 机位高清预览灯箱 */}
      {zoomImage && (
        <ImageViewer
          open={Boolean(zoomImage)}
          onOpenChange={(open) => {
            if (!open) setZoomImage(null)
          }}
          imageUrl={zoomImage.url}
          title={zoomImage.title}
        />
      )}
    </div>
  )
}
