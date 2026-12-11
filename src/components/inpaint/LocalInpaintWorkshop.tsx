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
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  BookmarkPlusIcon,
  CheckIcon,
  CircleAlertIcon,
  Columns2Icon,
  DownloadIcon,
  ExpandIcon,
  FileCode2Icon,
  ImageIcon,
  LanguagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  Maximize2Icon,
  Paintbrush2Icon,
  RotateCcwIcon,
  SparklesIcon,
  TypeIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import {
  ReferenceEmptyDropzone,
  ReferenceSourceBar,
} from '@/components/common/ReferenceSourceBar'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import {
  EditorialTextEffect,
  KineticRollText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import {
  StudioInlineInpaintCanvas,
  StudioInlineInpaintToolbar,
  useStudioInlineInpaint,
} from '@/components/studio/StudioInlineInpaintStage'
import { Button } from '@/components/ui/button'
import { HexColorInsertChip } from '@/components/common/HexColorInsertChip'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  ApiError,
  cancelQueuedGenerationApi,
  createUserAssetApi,
  fetchGenerationByIdApi,
  generateLayeredSvgApi,
  isRecoverableStreamDisconnect,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { INPAINT_CIRCLED_NUMS } from '@/lib/inpaintCanvas'
import {
  SVG_COLOR_SWATCHES,
  SVG_FONT_OPTIONS,
  attachSvgTextPointerDrag,
  parseEditableSvgTextSnapshots,
  renderSvgElementToPngBlob,
  serializeCleanSvg,
  triggerSvgBlobDownload,
  type EditableSvgTextSnapshot,
} from '@/lib/layeredSvgDom'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import {
  playBrassDialTick,
  playCameraShutter,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  IMAGE_TRANSLATE_LANGUAGES,
  STUDIO_ASPECT_RATIOS,
  filterProvidersByCapability,
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  type ImageProviderId,
  type ImageTranslateTargetLang,
  type ProviderModelPublicInfo,
  type StudioAspectRatio,
  type StudioResolution,
} from '../../../shared/studio'
import { sanitizeLayeredSvg } from '../../../shared/svgSanitizer'

interface InpaintSource {
  id: string
  previewUrl: string
  title: string
  file?: File
  uploadedUrl?: string
  width?: number
  height?: number
}

interface EditHistoryStep {
  id: string
  jobId: string
  sourceUrl: string
  resultUrl: string
  summary: string
  createdAt: number
}

interface BrushChoice {
  key: string
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  resolution: StudioResolution | null
  cost: number
}

type StageViewMode = 'edit' | 'result' | 'compare'
type InpaintToolMode = 'inpaint' | 'expand' | 'upscale' | 'svg'

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const INPAINT_SESSION_KEY = 'castdeck_inpaint_session_v1'

interface PendingInpaintJob {
  jobId: string
  originUrl: string
  summary: string
  isQueued?: boolean
  progressText?: string
}

interface PendingSvgJob {
  jobId: string
  prompt?: string
}

interface InpaintSessionSnapshot {
  userId: string | null
  source: {
    id: string
    previewUrl: string
    title: string
    uploadedUrl?: string
  } | null
  editSteps: EditHistoryStep[]
  activeStepId: string | null
  stageMode: StageViewMode
  toolMode?: InpaintToolMode
  pendingJob?: PendingInpaintJob | null
  pendingSvgJob?: PendingSvgJob | null
  svgUrl?: string | null
  svgPrompt?: string
}

function readInpaintSession(): InpaintSessionSnapshot | null {
  try {
    const raw = window.sessionStorage.getItem(INPAINT_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<InpaintSessionSnapshot>
    const safeSource =
      parsed.source &&
      typeof parsed.source.previewUrl === 'string' &&
      !parsed.source.previewUrl.startsWith('blob:')
        ? {
            id: typeof parsed.source.id === 'string' ? parsed.source.id : makeId('src'),
            previewUrl: parsed.source.previewUrl,
            title: typeof parsed.source.title === 'string' ? parsed.source.title : '参考图',
            uploadedUrl:
              typeof parsed.source.uploadedUrl === 'string' ? parsed.source.uploadedUrl : undefined,
          }
        : null
    const safeSteps = Array.isArray(parsed.editSteps)
      ? parsed.editSteps
          .filter(
            (s): s is EditHistoryStep =>
              Boolean(s && typeof s.id === 'string' && typeof s.resultUrl === 'string')
          )
          .slice(0, 12)
      : []
    const stageMode: StageViewMode =
      parsed.stageMode === 'result' || parsed.stageMode === 'compare' ? parsed.stageMode : 'edit'
    const rawPending = parsed.pendingJob
    const safePending: PendingInpaintJob | null =
      rawPending &&
      typeof rawPending.jobId === 'string' &&
      rawPending.jobId.trim().length > 0 &&
      typeof rawPending.originUrl === 'string'
        ? {
            jobId: rawPending.jobId,
            originUrl: rawPending.originUrl,
            summary: typeof rawPending.summary === 'string' ? rawPending.summary : '局部修改',
            isQueued: Boolean(rawPending.isQueued),
            progressText:
              typeof rawPending.progressText === 'string' ? rawPending.progressText : undefined,
          }
        : null
    const rawPendingSvg = parsed.pendingSvgJob
    const safePendingSvg: PendingSvgJob | null =
      rawPendingSvg &&
      typeof rawPendingSvg.jobId === 'string' &&
      rawPendingSvg.jobId.trim().length > 0
        ? {
            jobId: rawPendingSvg.jobId,
            prompt: typeof rawPendingSvg.prompt === 'string' ? rawPendingSvg.prompt : undefined,
          }
        : null
    const safeToolMode: InpaintToolMode | undefined =
      parsed.toolMode === 'inpaint' ||
      parsed.toolMode === 'expand' ||
      parsed.toolMode === 'upscale' ||
      parsed.toolMode === 'svg'
        ? parsed.toolMode
        : parsed.toolMode === 'translate'
          ? 'inpaint'
          : undefined
    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      source: safeSource,
      editSteps: safeSteps,
      activeStepId: typeof parsed.activeStepId === 'string' ? parsed.activeStepId : null,
      stageMode: safeSteps.length > 0 ? stageMode : 'edit',
      toolMode: safeToolMode,
      pendingJob: safePending,
      pendingSvgJob: safePendingSvg,
      svgUrl: typeof parsed.svgUrl === 'string' && parsed.svgUrl.trim() ? parsed.svgUrl : null,
      svgPrompt: typeof parsed.svgPrompt === 'string' ? parsed.svgPrompt : undefined,
    }
  } catch {
    return null
  }
}

function patchInpaintSession(
  updater: (prev: InpaintSessionSnapshot) => InpaintSessionSnapshot
): void {
  try {
    const base: InpaintSessionSnapshot = readInpaintSession() ?? {
      userId: null,
      source: null,
      editSteps: [],
      activeStepId: null,
      stageMode: 'edit',
      pendingJob: null,
    }
    window.sessionStorage.setItem(INPAINT_SESSION_KEY, JSON.stringify(updater(base)))
  } catch {
    // ignore storage quota errors
  }
}

export function LocalInpaintWorkshop({
  initialSourceUrl,
  initialMode,
}: {
  initialSourceUrl?: string
  initialMode?: 'inpaint' | 'expand' | 'translate' | 'upscale' | 'svg'
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const prefersReduced = useReducedMotion()
  const [savingResultVault, setSavingResultVault] = useState(false)
  const [savedResultVaultUrl, setSavedResultVaultUrl] = useState<string | null>(null)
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
    refreshBootstrap,
    refreshHistory,
  } = useStudioActions()

  const initialSession = useMemo(() => readInpaintSession(), [])
  const shouldRestoreSession = Boolean(
    initialSession &&
      (!initialSourceUrl ||
        initialSession.source?.previewUrl === initialSourceUrl ||
        initialSession.source?.uploadedUrl === initialSourceUrl)
  )
  const restoredUserIdRef = useRef<string | null>(initialSession?.userId ?? null)
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const pinInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const abortRef = useRef<AbortController | null>(null)
  const svgAbortRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<number | null>(null)
  const svgPollTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const resumedJobIdRef = useRef<string | null>(null)
  const resumedSvgJobIdRef = useRef<string | null>(null)
  const [svgPollNonce, setSvgPollNonce] = useState(0)

  const initialPendingJob = shouldRestoreSession ? initialSession?.pendingJob ?? null : null
  const initialPendingSvgJob = shouldRestoreSession ? initialSession?.pendingSvgJob ?? null : null
  const boundInitialSourceRef = useRef<string | undefined>(
    initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))
      ? initialSourceUrl
      : undefined
  )
  const [source, setSource] = useState<InpaintSource | null>(() => {
    if (initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))) {
      return {
        id: makeId('src'),
        previewUrl: initialSourceUrl,
        title: '参考图',
        uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
      }
    }
    return shouldRestoreSession ? initialSession?.source ?? null : null
  })
  const sourceRef = useRef<InpaintSource | null>(source)
  useEffect(() => {
    sourceRef.current = source
  }, [source])
  const [dragOver, setDragOver] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('works')
  const [stageMode, setStageMode] = useState<StageViewMode>(() =>
    shouldRestoreSession && initialSession?.stageMode ? initialSession.stageMode : 'edit'
  )
  const [toolMode, setToolMode] = useState<InpaintToolMode>(() => {
    if (
      initialMode === 'upscale' ||
      initialMode === 'expand' ||
      initialMode === 'svg' ||
      initialMode === 'inpaint'
    ) {
      return initialMode
    }
    if (initialMode === 'translate') {
      return 'inpaint'
    }
    if (shouldRestoreSession && initialSession?.toolMode) {
      return initialSession.toolMode
    }
    return 'inpaint'
  })
  const [expandRatio, setExpandRatio] = useState<StudioAspectRatio>('16:9')
  const [expandNote, setExpandNote] = useState('')
  const [inpaintTranslateLang, setInpaintTranslateLang] = useState<ImageTranslateTargetLang | null>(
    () => (initialMode === 'translate' ? 'en' : null)
  )
  const [upscaleTier, setUpscaleTier] = useState<'4K' | '8K'>('4K')
  const [svgPrompt, setSvgPrompt] = useState(
    () => (shouldRestoreSession && initialSession?.svgPrompt ? initialSession.svgPrompt : '')
  )
  const [svgAspectRatio, setSvgAspectRatio] = useState<StudioAspectRatio>('3:4')
  const [pendingSvgJob, setPendingSvgJob] = useState<PendingSvgJob | null>(() => initialPendingSvgJob)
  const [savedSvgUrl, setSavedSvgUrl] = useState<string | null>(() =>
    shouldRestoreSession ? initialSession?.svgUrl ?? null : null
  )
  const [svgGenerating, setSvgGenerating] = useState(() => Boolean(initialPendingSvgJob))
  const [svgExporting, setSvgExporting] = useState(false)
  const [svgSource, setSvgSource] = useState('')
  const [svgError, setSvgError] = useState<string | null>(null)
  const [svgTextEntries, setSvgTextEntries] = useState<EditableSvgTextSnapshot[]>([])
  const [activeSvgTextIndex, setActiveSvgTextIndex] = useState(0)
  const svgStageHostRef = useRef<HTMLDivElement | null>(null)
  const svgElRef = useRef<SVGSVGElement | null>(null)
  const svgTextElsRef = useRef<SVGTextElement[]>([])
  const svgTextEntriesRef = useRef<EditableSvgTextSnapshot[]>([])

  const [pendingJob, setPendingJob] = useState<PendingInpaintJob | null>(() => initialPendingJob)
  const [isRunning, setIsRunning] = useState(() => Boolean(initialPendingJob))
  const [activeJobId, setActiveJobId] = useState<string | null>(() => initialPendingJob?.jobId ?? null)
  const [isQueued, setIsQueued] = useState(() => Boolean(initialPendingJob?.isQueued))
  const [progressText, setProgressText] = useState(
    () =>
      initialPendingJob?.progressText ||
      (initialPendingJob ? '正在恢复局部重绘进度…' : '')
  )
  const [cancelling, setCancelling] = useState(false)

  const [editSteps, setEditSteps] = useState<EditHistoryStep[]>(() =>
    shouldRestoreSession && initialSession?.editSteps ? initialSession.editSteps : []
  )
  const [activeStepId, setActiveStepId] = useState<string | null>(() =>
    shouldRestoreSession ? initialSession?.activeStepId ?? null : null
  )
  const [viewerImage, setViewerImage] = useState<{ url: string; title: string } | null>(null)

  // 刷新/切页保活：防抖持久化非 blob 原图、当前工具页签、修改记录与进行中的云端任务 ID
  const latestSessionSnapshotRef = useRef<InpaintSessionSnapshot | null>(null)
  useEffect(() => {
    const persistedSourceUrl =
      source?.uploadedUrl ||
      (source && !source.previewUrl.startsWith('blob:') ? source.previewUrl : null)
    const snapshot: InpaintSessionSnapshot = {
      userId: user?.id ?? restoredUserIdRef.current,
      source:
        source && persistedSourceUrl
          ? {
              id: source.id,
              previewUrl: persistedSourceUrl,
              title: source.title,
              uploadedUrl: source.uploadedUrl,
            }
          : null,
      editSteps: editSteps.slice(0, 12),
      activeStepId,
      stageMode,
      toolMode,
      pendingJob,
      pendingSvgJob,
      svgUrl: savedSvgUrl,
      svgPrompt,
    }
    latestSessionSnapshotRef.current = snapshot
    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.setItem(INPAINT_SESSION_KEY, JSON.stringify(snapshot))
      } catch {
        // ignore storage quota errors
      }
    }, 280)
    return () => window.clearTimeout(timer)
  }, [
    activeStepId,
    editSteps,
    pendingJob,
    pendingSvgJob,
    savedSvgUrl,
    source,
    stageMode,
    svgPrompt,
    toolMode,
    user?.id,
  ])

  const authPromptedSourceRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user || !initialSourceUrl?.startsWith('/api/files/')) return
    if (authPromptedSourceRef.current === initialSourceUrl) return
    authPromptedSourceRef.current = initialSourceUrl
    toast.info('请先登录后加载带入参考图')
    openAuthModal('login')
  }, [bootstrapLoaded, user, initialSourceUrl, openAuthModal])

  const appliedInitialModeRef = useRef<typeof initialMode>(initialMode)
  useEffect(() => {
    if (!initialMode || initialMode === appliedInitialModeRef.current) return
    appliedInitialModeRef.current = initialMode
    if (initialMode === 'translate') {
      setToolMode('inpaint')
      setInpaintTranslateLang((prev) => prev ?? 'en')
    } else if (
      initialMode === 'upscale' ||
      initialMode === 'expand' ||
      initialMode === 'svg' ||
      initialMode === 'inpaint'
    ) {
      setToolMode(initialMode)
      if (initialMode === 'inpaint') setInpaintTranslateLang(null)
    }
  }, [initialMode])

  const inpaint = useStudioInlineInpaint(
    Boolean(source) && stageMode === 'edit',
    source?.previewUrl ?? null
  )
  const resetInpaint = inpaint.reset
  const inpaintTool = inpaint.tool
  const setInpaintTool = inpaint.setTool

  useEffect(() => {
    if (inpaintTranslateLang && inpaintTool === 'arrow') {
      setInpaintTool('brush')
    }
  }, [inpaintTranslateLang, inpaintTool, setInpaintTool])

  const activeStep = useMemo(
    () =>
      (activeStepId ? editSteps.find((s) => s.id === activeStepId) : editSteps[0]) ?? null,
    [activeStepId, editSteps]
  )

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 48),
    [history]
  )

  const requiredRefCount =
    toolMode === 'expand' ||
    (toolMode === 'inpaint' &&
      Boolean(inpaintTranslateLang) &&
      !(inpaint.hasVisibleMask || inpaint.pins.length > 0))
      ? 1
      : 2

  // 计算兼容当前模式参考张数的可用画笔与清晰度
  const availableBrushes = useMemo<BrushChoice[]>(() => {
    const out: BrushChoice[] = []
    for (const prov of providers) {
      if (!prov.enabled || !prov.configured) continue
      for (const prof of prov.models) {
        if (!prof.enabled || !prof.configured) continue
        const compat = getProfileModeCompatibility(prof, 'recipe', {
          textFallbackEnabled: false,
          refCount: requiredRefCount,
        })
        if (!compat.compatible) continue
        const non8kResolutions = prof.resolutions.filter((r) => r.resolution !== '8K')
        const chosenRes =
          selectedResolutionByProfile[prof.profileId] ??
          prof.defaultResolution ??
          non8kResolutions[0]?.resolution ??
          null
        const resValid =
          chosenRes && non8kResolutions.some((r) => r.resolution === chosenRes)
            ? chosenRes
            : (prof.defaultResolution && prof.defaultResolution !== '8K'
                ? prof.defaultResolution
                : non8kResolutions[0]?.resolution ?? null)
        out.push({
          key: `${prov.providerId}:${prof.profileId}`,
          providerId: prov.providerId,
          profile: { ...prof, resolutions: non8kResolutions },
          resolution: resValid,
          cost: getUserEffectiveCreditCost(getEffectiveProfileCreditCost(prof, resValid), user?.role),
        })
      }
    }
    return out
  }, [providers, requiredRefCount, selectedResolutionByProfile, user?.role])

  const activeBrush = useMemo<BrushChoice | null>(() => {
    if (availableBrushes.length === 0) return null
    const preferredProfileId = selectedProfileByProvider[selectedProvider]
    if (preferredProfileId) {
      const hit = availableBrushes.find(
        (b) => b.providerId === selectedProvider && b.profile.profileId === preferredProfileId
      )
      if (hit) return hit
    }
    return availableBrushes.find((b) => b.providerId === selectedProvider) ?? availableBrushes[0]!
  }, [availableBrushes, selectedProfileByProvider, selectedProvider])

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const stopSvgPolling = useCallback(() => {
    if (svgPollTimerRef.current !== null) {
      window.clearTimeout(svgPollTimerRef.current)
      svgPollTimerRef.current = null
    }
  }, [])

  // 切换账号或登出时清空当前局部改图会话，防止跨账号残留私有图
  useEffect(() => {
    const currentId = user?.id ?? null
    const restoredMismatch =
      restoredUserIdRef.current !== null &&
      currentId !== null &&
      restoredUserIdRef.current !== currentId
    const switchedOrLoggedOut =
      (prevUserIdRef.current !== null && prevUserIdRef.current !== currentId) ||
      (bootstrapLoaded && currentId === null && restoredUserIdRef.current !== null)
    if (restoredMismatch || switchedOrLoggedOut) {
      restoredUserIdRef.current = null
      resumedJobIdRef.current = null
      resumedSvgJobIdRef.current = null
      boundInitialSourceRef.current = undefined
      abortRef.current?.abort()
      abortRef.current = null
      svgAbortRef.current?.abort()
      svgAbortRef.current = null
      stopPolling()
      stopSvgPolling()
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setSource(null)
      setEditSteps([])
      setActiveStepId(null)
      setStageMode('edit')
      setPendingJob(null)
      setPendingSvgJob(null)
      setSavedSvgUrl(null)
      setSavedResultVaultUrl(null)
      setSvgPrompt('')
      setSvgGenerating(false)
      setIsRunning(false)
      setSvgSource('')
      setSvgError(null)
      setSvgTextEntries([])
      setIsQueued(false)
      setActiveJobId(null)
      setProgressText('')
      resetInpaint()
      try {
        window.sessionStorage.removeItem(INPAINT_SESSION_KEY)
      } catch {
        // ignore
      }
    }
    prevUserIdRef.current = currentId
  }, [bootstrapLoaded, resetInpaint, stopPolling, stopSvgPolling, user?.id])

  // 响应路由 ?source= 参数变化（含登录后补载私密图，切图前完整停止旧轮询与活跃请求防串图）
  useEffect(() => {
    if (!initialSourceUrl || initialSourceUrl === boundInitialSourceRef.current) return
    if (initialSourceUrl.startsWith('/api/files/') && !user) return
    boundInitialSourceRef.current = initialSourceUrl
    if (
      sourceRef.current?.previewUrl === initialSourceUrl ||
      sourceRef.current?.uploadedUrl === initialSourceUrl
    ) {
      return
    }
    abortRef.current?.abort()
    abortRef.current = null
    svgAbortRef.current?.abort()
    svgAbortRef.current = null
    stopPolling()
    stopSvgPolling()
    resumedJobIdRef.current = null
    resumedSvgJobIdRef.current = null
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setSource({
      id: makeId('src'),
      previewUrl: initialSourceUrl,
      title: '参考图',
      uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
    })
    setEditSteps([])
    setStageMode('edit')
    setActiveStepId(null)
    setSvgSource('')
    setSvgTextEntries([])
    setSvgError(null)
    setSavedSvgUrl(null)
    setSavedResultVaultUrl(null)
    setPendingJob(null)
    setPendingSvgJob(null)
    setIsRunning(false)
    setIsQueued(false)
    setActiveJobId(null)
    setProgressText('')
    setSvgGenerating(false)
    resetInpaint()
  }, [initialSourceUrl, resetInpaint, stopPolling, stopSvgPolling, user])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPolling()
      stopSvgPolling()
      // 切页卸载时立即同步落盘，避免 280ms 防抖窗口内切走导致 pendingJob/pendingSvgJob 丢失
      try {
        if (latestSessionSnapshotRef.current) {
          window.sessionStorage.setItem(
            INPAINT_SESSION_KEY,
            JSON.stringify(latestSessionSnapshotRef.current)
          )
        }
      } catch {
        // ignore
      }
      // 切页时不中断云端生成流，由 sessionStorage 承接任务进度与成图回写
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [stopPolling, stopSvgPolling])

  const loadSourceFromUrl = useCallback(
    (url: string, title = '参考图', options?: { keepHistory?: boolean }) => {
      if (isRunning || svgGenerating) {
        toast.info('当前任务进行中，请完成后再换图')
        return
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setSource({
        id: makeId('src'),
        previewUrl: url,
        title,
        uploadedUrl: url.startsWith('/api/files/') ? url : undefined,
      })
      if (!options?.keepHistory) {
        setEditSteps([])
        setSavedSvgUrl(null)
        setSvgSource('')
        setSvgTextEntries([])
        setSvgError(null)
      }
      setSavedResultVaultUrl(null)
      resetInpaint()
      setStageMode('edit')
      setActiveStepId(null)
      playCameraShutter()
    },
    [isRunning, resetInpaint, svgGenerating]
  )

  const clearSource = useCallback(() => {
    if (isRunning || svgGenerating) {
      toast.info('当前任务进行中，请完成后再清空')
      return
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setSource(null)
    setEditSteps([])
    setSavedSvgUrl(null)
    setSavedResultVaultUrl(null)
    setSvgSource('')
    setSvgTextEntries([])
    setSvgError(null)
    setStageMode('edit')
    setActiveStepId(null)
    resetInpaint()
    playBrassDialTick()
  }, [isRunning, resetInpaint, svgGenerating])

  const loadSourceFromFile = useCallback(
    (file: File) => {
      if (isRunning || svgGenerating) {
        toast.info('当前任务进行中，请完成后再换图')
        return
      }
      if (!file.type.startsWith('image/')) {
        toast.error('请上传 PNG、JPG 或 WebP 图片文件')
        return
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error('单张图片请控制在 15 MB 以内')
        return
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
      const previewUrl = URL.createObjectURL(file)
      objectUrlRef.current = previewUrl
      setSource({
        id: makeId('src'),
        previewUrl,
        title: file.name.replace(/\.[^.]+$/, '') || '本地图片',
        file,
      })
      setEditSteps([])
      setSavedSvgUrl(null)
      setSavedResultVaultUrl(null)
      setSvgSource('')
      setSvgTextEntries([])
      setSvgError(null)
      resetInpaint()
      setStageMode('edit')
      setActiveStepId(null)
      playCameraShutter()
    },
    [isRunning, resetInpaint, svgGenerating]
  )

  // 全局粘贴图片与 Ctrl+Z 撤销标注（拆出原始字段依赖避免每次渲染重复绑解 window 事件）
  const canUndoInpaint = inpaint.canUndo
  const undoInpaint = inpaint.undo
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (pickerOpen || viewerImage) return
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
            loadSourceFromFile(file)
            return
          }
        }
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (stageMode !== 'edit' || !source || pickerOpen || viewerImage) return
      const target = e.target as HTMLElement | null
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      if (!inEditable && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (canUndoInpaint) {
          e.preventDefault()
          playBrassDialTick()
          undoInpaint()
        }
      }
    }

    window.addEventListener('paste', onPaste)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [canUndoInpaint, undoInpaint, loadSourceFromFile, pickerOpen, source, stageMode, viewerImage])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) loadSourceFromFile(file)
    e.target.value = ''
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files?.[0]
    if (file) loadSourceFromFile(file)
  }

  const ensureSourceReadyForServer = useCallback(async (): Promise<string> => {
    if (!source) throw new Error('请先放入一张待修改的图片')
    if (source.uploadedUrl) return source.uploadedUrl
    if (source.previewUrl.startsWith('/api/files/')) return source.previewUrl

    let blobToUpload: Blob | File | undefined = source.file
    if (!blobToUpload) {
      const isSameOrigin =
        source.previewUrl.startsWith('/') ||
        source.previewUrl.startsWith('blob:') ||
        source.previewUrl.startsWith(window.location.origin)
      try {
        const resp = await fetch(
          source.previewUrl,
          isSameOrigin ? { credentials: 'include' } : undefined
        )
        if (!resp.ok) throw new Error('读取原图失败，请重新选图或改用本地上传')
        blobToUpload = await resp.blob()
      } catch (err) {
        if (/^https:\/\//i.test(source.previewUrl)) {
          return source.previewUrl
        }
        throw err instanceof Error ? err : new Error('读取原图失败，请重新选图')
      }
    }

    const natW = inpaint.imageRef.current?.naturalWidth || inpaint.imgSize.w || undefined
    const natH = inpaint.imageRef.current?.naturalHeight || inpaint.imgSize.h || undefined
    const ext = blobToUpload.type.includes('png')
      ? 'png'
      : blobToUpload.type.includes('webp')
        ? 'webp'
        : 'jpg'
    const rawName = source.file?.name || `inpaint-source-${Date.now()}.${ext}`
    const prepared = await compressReferenceBlob(blobToUpload, rawName)
    const uploaded = await uploadReferenceFileApi({
      file: prepared.file,
      filename: prepared.filename,
      purpose: 'extra',
      width: prepared.width ?? natW,
      height: prepared.height ?? natH,
    })

    setSource((prev) =>
      prev && prev.id === source.id ? { ...prev, uploadedUrl: uploaded.url } : prev
    )
    return uploaded.url
  }, [inpaint.imageRef, inpaint.imgSize.h, inpaint.imgSize.w, source])

  const finishJobSuccess = useCallback(
    (job: { id: string; imageUrl?: string | null }, originUrl: string, summary: string) => {
      stopPolling()
      resumedJobIdRef.current = null
      const step: EditHistoryStep | null = job.imageUrl
        ? {
            id: makeId('step'),
            jobId: job.id,
            sourceUrl: originUrl,
            resultUrl: job.imageUrl,
            summary,
            createdAt: Date.now(),
          }
        : null
      patchInpaintSession((prev) => ({
        ...prev,
        pendingJob: null,
        ...(step
          ? {
              editSteps: [step, ...prev.editSteps.filter((s) => s.jobId !== step.jobId)].slice(0, 12),
              activeStepId: step.id,
              stageMode: 'result' as const,
            }
          : {}),
      }))
      if (mountedRef.current) {
        setPendingJob(null)
        setIsRunning(false)
        setIsQueued(false)
        setActiveJobId(null)
        setProgressText('')
        if (step) {
          setEditSteps((prev) => [step, ...prev.filter((s) => s.jobId !== step.jobId)].slice(0, 12))
          setActiveStepId(step.id)
          setStageMode('result')
          playCameraShutter()
          toast.success(
            summary.startsWith('智能扩图')
              ? '智能扩图已完成'
              : summary.startsWith('图内翻译')
                ? '图内翻译已完成'
                : summary.includes('超分') || summary.includes('4K') || summary.includes('8K')
                  ? '高清超分已完成'
                  : '局部重绘已完成'
          )
        } else {
          toast.error('未获取到生成成图，请重试')
        }
      }
      void refreshBootstrap()
      void refreshHistory()
    },
    [refreshBootstrap, refreshHistory, stopPolling]
  )

  const startPollingQueuedJob = useCallback(
    (
      jobId: string,
      originUrl: string,
      summary: string,
      options?: { immediate?: boolean }
    ) => {
      stopPolling()
      resumedJobIdRef.current = jobId
      let round = 0
      let consecutiveErrors = 0
      const poll = async () => {
        if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
        round += 1
        if (round > 90) {
          stopPolling()
          resumedJobIdRef.current = null
          patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
          setPendingJob(null)
          setIsRunning(false)
          setIsQueued(false)
          setActiveJobId(null)
          setProgressText('')
          toast.info('等待超时，可稍后到「我的作品」查看成图')
          return
        }
        try {
          const { job } = await fetchGenerationByIdApi(jobId)
          if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
          if (job.status === 'succeeded') {
            finishJobSuccess(job, originUrl, summary)
            return
          }
          if (job.status === 'failed' || job.status === 'cancelled') {
            stopPolling()
            resumedJobIdRef.current = null
            patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
            setPendingJob(null)
            setIsRunning(false)
            setIsQueued(false)
            setActiveJobId(null)
            setProgressText('')
            toast.error(
              job.errorMessage ||
                (job.status === 'cancelled' ? '任务已取消' : '局部重绘失败，积分已退回')
            )
            void refreshBootstrap()
            void refreshHistory()
            return
          }
          const nextQueued = job.status === 'queued'
          const ahead = Math.max(0, job.queueInfo?.aheadCount ?? 0)
          const nextText = nextQueued
            ? ahead > 0
              ? `云端排队中（前方 ${ahead} 项）…`
              : '云端排队中…'
            : job.liveProgress?.message || '正在绘制局部修改…'
          consecutiveErrors = 0
          setIsQueued(nextQueued)
          setProgressText(nextText)
          setPendingJob((prev) =>
            prev && prev.jobId === jobId
              ? { ...prev, isQueued: nextQueued, progressText: nextText }
              : prev
          )
          pollTimerRef.current = window.setTimeout(() => void poll(), 2500)
        } catch (err) {
          if (!mountedRef.current || resumedJobIdRef.current !== jobId) return
          const isFatal =
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          consecutiveErrors += 1
          if (isFatal || consecutiveErrors >= 3) {
            stopPolling()
            resumedJobIdRef.current = null
            patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
            setPendingJob(null)
            setIsRunning(false)
            setIsQueued(false)
            setActiveJobId(null)
            setProgressText('')
            toast.error(
              err instanceof ApiError && err.status === 401
                ? '登录状态已过期，请重新登录后查看进度'
                : '进度查询中断，请稍后在「我的作品」查看结果'
            )
            return
          }
          pollTimerRef.current = window.setTimeout(() => void poll(), 3500)
        }
      }
      if (options?.immediate) {
        void poll()
      } else {
        pollTimerRef.current = window.setTimeout(() => void poll(), 2200)
      }
    },
    [finishJobSuccess, refreshBootstrap, refreshHistory, stopPolling]
  )

  // 切回页面或刷新后自动恢复仍在云端运行/排队的局部改图任务轮询
  useEffect(() => {
    if (!user?.id || !pendingJob?.jobId) return
    if (resumedJobIdRef.current === pendingJob.jobId) return
    resumedJobIdRef.current = pendingJob.jobId
    startPollingQueuedJob(pendingJob.jobId, pendingJob.originUrl, pendingJob.summary, {
      immediate: true,
    })
  }, [pendingJob, startPollingQueuedJob, user?.id])

  const loadSvgFromUrl = useCallback(async (svgUrl: string): Promise<string> => {
    const res = await fetch(svgUrl, { credentials: 'include' })
    if (!res.ok) throw new Error('读取活字排版失败，请稍后重试')
    const raw = await res.text()
    const safe = sanitizeLayeredSvg(raw)
    if (!safe) throw new Error('未能解析有效的活字排版内容')
    return safe
  }, [])

  // 切回页面或刷新后自动恢复仍在云端运行的活字排版任务轮询
  useEffect(() => {
    const targetJobId = pendingSvgJob?.jobId
    if (!user?.id || !targetJobId) return
    if (resumedSvgJobIdRef.current === targetJobId) return
    resumedSvgJobIdRef.current = targetJobId
    stopSvgPolling()

    let cancelled = false
    let round = 0
    let consecutiveErrors = 0
    const pollSvg = async () => {
      if (!mountedRef.current || cancelled || resumedSvgJobIdRef.current !== targetJobId) return
      round += 1
      if (round > 120) {
        stopSvgPolling()
        resumedSvgJobIdRef.current = null
        patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
        setPendingSvgJob(null)
        setSvgGenerating(false)
        toast.info('等待超时，可稍后到「我的作品」打开活字排版')
        return
      }
      try {
        const { job } = await fetchGenerationByIdApi(targetJobId)
        if (!mountedRef.current || cancelled || resumedSvgJobIdRef.current !== targetJobId) return
        if (job.status === 'succeeded') {
          stopSvgPolling()
          resumedSvgJobIdRef.current = null
          const resolvedSvgUrl =
            job.snapshot?.svgUrl ||
            (job.imageUrl
              ? job.imageUrl.replace(/\.(?:png|jpe?g|webp)(?:\?.*)?$/i, '.svg')
              : null)
          if (resolvedSvgUrl) {
            try {
              const safeSvg = await loadSvgFromUrl(resolvedSvgUrl)
              if (!mountedRef.current || cancelled) return
              setSvgSource(safeSvg)
              setSvgTextEntries(parseEditableSvgTextSnapshots(safeSvg))
              setActiveSvgTextIndex(0)
              setSavedSvgUrl(resolvedSvgUrl)
              setSvgError(null)
              patchInpaintSession((prev) => ({
                ...prev,
                pendingSvgJob: null,
                svgUrl: resolvedSvgUrl,
              }))
              toast.success('活字排版已就绪，点击画面文字即可实时修改')
            } catch (loadErr) {
              const msg = loadErr instanceof Error ? loadErr.message : '读取活字排版失败'
              setSvgError(msg)
              toast.error(msg)
              patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
            }
          } else {
            patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
            toast.success('活字排版已完成，可在「我的作品」查看')
          }
          setPendingSvgJob(null)
          setSvgGenerating(false)
          void refreshBootstrap()
          void refreshHistory()
          return
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          stopSvgPolling()
          resumedSvgJobIdRef.current = null
          patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
          setPendingSvgJob(null)
          setSvgGenerating(false)
          const errMsg =
            job.errorMessage ||
            (job.status === 'cancelled' ? '任务已取消' : '活字排版生成失败，积分已退还')
          setSvgError(errMsg)
          toast.error(errMsg)
          void refreshBootstrap()
          void refreshHistory()
          return
        }
        consecutiveErrors = 0
        svgPollTimerRef.current = window.setTimeout(() => void pollSvg(), 2500)
      } catch (err) {
        if (!mountedRef.current || cancelled || resumedSvgJobIdRef.current !== targetJobId) return
        const isFatal =
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        consecutiveErrors += 1
        if (isFatal || consecutiveErrors >= 3) {
          stopSvgPolling()
          resumedSvgJobIdRef.current = null
          patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
          setPendingSvgJob(null)
          setSvgGenerating(false)
          toast.error(
            err instanceof ApiError && err.status === 401
              ? '登录状态已过期，请重新登录后查看进度'
              : '活字任务进度查询中断，请稍后在「我的作品」查看结果'
          )
          return
        }
        svgPollTimerRef.current = window.setTimeout(() => void pollSvg(), 3500)
      }
    }
    void pollSvg()
    return () => {
      cancelled = true
      stopSvgPolling()
    }
  }, [
    loadSvgFromUrl,
    pendingSvgJob?.jobId,
    refreshBootstrap,
    refreshHistory,
    stopSvgPolling,
    svgPollNonce,
    user?.id,
  ])

  // 切回页面后若本次会话已生成过活字 SVG，则自动从 R2 重新载入到可编辑舞台
  useEffect(() => {
    if (!user?.id || !savedSvgUrl || svgSource || svgGenerating || pendingSvgJob) return
    let alive = true
    void loadSvgFromUrl(savedSvgUrl)
      .then((safeSvg) => {
        if (!alive) return
        setSvgSource(safeSvg)
        setSvgTextEntries(parseEditableSvgTextSnapshots(safeSvg))
        setActiveSvgTextIndex(0)
      })
      .catch(() => {
        if (!alive) return
        setSavedSvgUrl(null)
        patchInpaintSession((prev) => ({ ...prev, svgUrl: null }))
      })
    return () => {
      alive = false
    }
  }, [loadSvgFromUrl, pendingSvgJob, savedSvgUrl, svgGenerating, svgSource, user?.id])

  const upscale4kProviders = useMemo(
    () =>
      filterProvidersByCapability(
        providers,
        (m) =>
          m.supportsImageToImage !== false &&
          m.resolutions.some((r) => r.resolution === '4K' || r.resolution === '8K')
      ),
    [providers]
  )

  const upscale4kTarget = (() => {
    const preferredProv =
      upscale4kProviders.find((p) => p.providerId === selectedProvider) ??
      upscale4kProviders.find((p) => p.providerId === 'gemini') ??
      upscale4kProviders[0]
    if (!preferredProv) return null
    const chosenId = selectedProfileByProvider[preferredProv.providerId]
    const candidates = [...preferredProv.models].sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault)
    )
    const model =
      (chosenId ? candidates.find((m) => m.profileId === chosenId) : null) ?? candidates[0]
    if (!model) return null
    const r4k = model.resolutions.find((r) => r.resolution === '4K')
    const r8k = model.resolutions.find((r) => r.resolution === '8K')
    const activeTier: '4K' | '8K' = upscaleTier === '8K' && r8k ? '8K' : r4k ? '4K' : '8K'
    const chosenTierEntry = activeTier === '8K' ? r8k : r4k
    if (!chosenTierEntry) return null
    return {
      providerId: preferredProv.providerId,
      profileId: model.profileId,
      displayName: model.displayName,
      tier: activeTier,
      has4k: Boolean(r4k),
      has8k: Boolean(r8k),
      creditCost: getUserEffectiveCreditCost(chosenTierEntry.creditCost, user?.role),
    }
  })()

  const hasSourceRef = Boolean(source)
  const hasAnySvgProvider = useMemo(
    () =>
      filterProvidersByCapability(providers, (m) => m.supportsLayeredSvg === true).length > 0,
    [providers]
  )
  const svgProviders = useMemo(
    () =>
      filterProvidersByCapability(
        providers,
        (m, prov) =>
          m.supportsLayeredSvg === true && (!hasSourceRef || prov.providerId !== 'gpt')
      ),
    [providers, hasSourceRef]
  )

  const svgEngineTarget = (() => {
    const preferredProv =
      svgProviders.find((p) => p.providerId === selectedProvider) ??
      svgProviders.find((p) => p.providerId === 'gemini') ??
      svgProviders[0]
    if (!preferredProv) return null
    const chosenId = selectedProfileByProvider[preferredProv.providerId]
    const candidates = [...preferredProv.models].sort(
      (a, b) => Number(b.isDefault) - Number(a.isDefault)
    )
    const model =
      (chosenId ? candidates.find((m) => m.profileId === chosenId) : null) ?? candidates[0]
    if (!model) return null
    return {
      providerId: preferredProv.providerId as 'gemini' | 'gpt',
      profileId: model.profileId,
      displayName: model.displayName,
      creditCost: getUserEffectiveCreditCost(model.creditCost, user?.role),
    }
  })()

  // 内嵌活字 SVG 舞台挂载（依赖 toolMode 与 svgGenerating，切页或重生成后始终正确挂载）
  useEffect(() => {
    if (toolMode !== 'svg') return
    const host = svgStageHostRef.current
    if (!host) return
    host.replaceChildren()
    svgElRef.current = null
    svgTextElsRef.current = []

    const safe = sanitizeLayeredSvg(svgSource)
    if (!safe) return

    const parsed = new DOMParser().parseFromString(safe, 'image/svg+xml')
    const root = parsed.documentElement
    if (!root || root.tagName.toLowerCase() !== 'svg') return

    const imported = document.importNode(root, true) as unknown as SVGSVGElement
    imported.style.width = '100%'
    imported.style.height = '100%'
    imported.style.maxWidth = '100%'
    imported.style.maxHeight = '100%'
    imported.style.display = 'block'

    const textNodes = Array.from(imported.querySelectorAll('text'))
    const detachDrag = attachSvgTextPointerDrag(imported, textNodes, {
      getCurrentOffset: (idx) => {
        const item = svgTextEntriesRef.current[idx]
        return item ? { dx: item.dx, dy: item.dy } : { dx: 0, dy: 0 }
      },
      onSelect: (idx) => setActiveSvgTextIndex(idx),
      onMove: (idx, dx, dy) => {
        setSvgTextEntries((prev) =>
          prev.map((item, i) => (i === idx ? { ...item, dx, dy } : item))
        )
      },
    })

    host.appendChild(imported)
    svgElRef.current = imported
    svgTextElsRef.current = textNodes
    return () => {
      detachDrag()
    }
  }, [svgSource, toolMode, svgError])

  useEffect(() => {
    svgTextEntriesRef.current = svgTextEntries
    if (toolMode !== 'svg') return
    svgTextElsRef.current.forEach((node, idx) => {
      const entry = svgTextEntries[idx]
      if (!entry) return
      if ((node.textContent || '') !== entry.text) {
        node.textContent = entry.text
      }
      node.setAttribute('fill', entry.fill)
      const scaledSize = Math.max(8, Math.round((entry.baseFontSize * entry.fontSizeScale) / 100))
      node.setAttribute('font-size', String(scaledSize))
      const fontSpec = SVG_FONT_OPTIONS.find((f) => f.id === entry.fontId)
      if (fontSpec && fontSpec.family) {
        node.setAttribute('font-family', fontSpec.family)
      } else {
        node.removeAttribute('font-family')
      }
      const nextTransform =
        entry.dx !== 0 || entry.dy !== 0
          ? `${entry.baseTransform ? `${entry.baseTransform} ` : ''}translate(${entry.dx}, ${entry.dy})`
          : entry.baseTransform
      if (nextTransform) node.setAttribute('transform', nextTransform)
      else node.removeAttribute('transform')

      if (idx === activeSvgTextIndex) {
        node.setAttribute('data-svg-active', '1')
        node.style.outline = '1.5px dashed #E5A918'
      } else {
        node.removeAttribute('data-svg-active')
        node.style.outline = ''
      }
    })
  }, [svgTextEntries, activeSvgTextIndex, toolMode])

  const activeSvgEntry = svgTextEntries[activeSvgTextIndex] ?? null
  const patchActiveSvgText = (patch: Partial<EditableSvgTextSnapshot>) => {
    setSvgTextEntries((prev) =>
      prev.map((item, idx) => (idx === activeSvgTextIndex ? { ...item, ...patch } : item))
    )
  }

  const handleSubmitSvg = async () => {
    if (svgGenerating || isRunning) return
    if (!user) {
      openAuthModal('login')
      return
    }
    const cleanPrompt = svgPrompt.trim()
    if (!cleanPrompt && !source) {
      toast.info('请先放入参考图，或填写海报与标题文案描述')
      return
    }
    if (!svgEngineTarget) {
      toast.error('当前暂无可用的活字排版画笔')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < svgEngineTarget.creditCost) {
      toast.error(
        `积分不足（需 ${svgEngineTarget.creditCost} 积分，当前剩余 ${user.creditBalance} 积分）`
      )
      openAccountModal('redeem')
      return
    }
    const submitUid = user.id
    let startedJobId: string | null = null
    let streamCompleted = false
    let handedOffToRecovery = false
    stopSvgPolling()
    svgAbortRef.current?.abort()
    const controller = new AbortController()
    svgAbortRef.current = controller
    playCameraShutter()
    setSvgError(null)
    setSvgGenerating(true)
    try {
      let imageUrl: string | undefined
      let r2Key: string | undefined
      if (source) {
        imageUrl = await ensureSourceReadyForServer()
        if (controller.signal.aborted) return
        if (imageUrl.startsWith('/api/files/')) {
          r2Key = imageUrl.slice('/api/files/'.length).split('?')[0]
        }
      }
      const persistedSourceSnapshot =
        source && imageUrl && !imageUrl.startsWith('blob:')
          ? {
              id: source.id,
              previewUrl: imageUrl,
              title: source.title,
              uploadedUrl: imageUrl,
            }
          : null
      const res = await generateLayeredSvgApi(
        {
          idempotencyKey: makeId('svg'),
          prompt: cleanPrompt,
          aspectRatio: source ? 'auto' : svgAspectRatio,
          ...(imageUrl ? { imageUrl } : {}),
          ...(r2Key ? { r2Key } : {}),
          provider: svgEngineTarget.providerId,
          profileId: svgEngineTarget.profileId,
        },
        {
          signal: controller.signal,
          onStarted: ({ jobId }) => {
            if (controller.signal.aborted) return
            startedJobId = jobId
            resumedSvgJobIdRef.current = jobId
            const nextPending: PendingSvgJob = { jobId, prompt: cleanPrompt }
            patchInpaintSession((prev) => ({
              ...prev,
              userId: submitUid,
              toolMode: 'svg',
              source: persistedSourceSnapshot ?? prev.source,
              pendingSvgJob: nextPending,
              svgUrl: null,
              svgPrompt: cleanPrompt,
            }))
            if (mountedRef.current && prevUserIdRef.current === submitUid) {
              setPendingSvgJob(nextPending)
              setSavedSvgUrl(null)
            }
          },
        }
      )
      streamCompleted = true
      if (controller.signal.aborted) return
      const safeSvg = sanitizeLayeredSvg(res.svgText)
      resumedSvgJobIdRef.current = null
      patchInpaintSession((prev) => ({
        ...prev,
        userId: submitUid,
        toolMode: 'svg',
        pendingSvgJob: null,
        svgUrl: res.svgUrl,
        svgPrompt: cleanPrompt,
      }))
      if (mountedRef.current && prevUserIdRef.current === submitUid) {
        setPendingSvgJob(null)
        setSavedSvgUrl(res.svgUrl)
        setSvgSource(safeSvg)
        setSvgTextEntries(parseEditableSvgTextSnapshots(safeSvg))
        setActiveSvgTextIndex(0)
        toast.success('活字排版已就绪，点击画面文字即可实时修改')
      }
      void refreshBootstrap()
      void refreshHistory()
    } catch (err) {
      if (controller.signal.aborted) return
      if (startedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        // 若已切走页面或挂载态真实网络断流且云端已建单，保留 pendingSvgJob 并交由轮询恢复
        if (!mountedRef.current) return
        if (prevUserIdRef.current === submitUid) {
          handedOffToRecovery = true
          resumedSvgJobIdRef.current = null
          const nextPending: PendingSvgJob = { jobId: startedJobId, prompt: cleanPrompt }
          patchInpaintSession((prev) => ({
            ...prev,
            userId: submitUid,
            toolMode: 'svg',
            pendingSvgJob: nextPending,
          }))
          setPendingSvgJob(nextPending)
          setSvgPollNonce((n) => n + 1)
          toast.info('网络波动，活字排版仍在云端生成，正在恢复进度同步')
          return
        }
      }
      resumedSvgJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
      if (mountedRef.current && prevUserIdRef.current === submitUid) {
        setPendingSvgJob(null)
        const msg = err instanceof Error ? err.message : '活字排版生成失败，积分已退还'
        setSvgError(msg)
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
        setSvgGenerating(false)
      }
    }
  }

  const handleDownloadInlineSvg = () => {
    const svgEl = svgElRef.current
    if (!svgEl) return
    const serialized = serializeCleanSvg(svgEl)
    if (!serialized) return
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
    triggerSvgBlobDownload(blob, downloadFileName('layered-svg', '', 'svg'))
    toast.success('已下载分层 SVG')
  }

  const handleDownloadInlineSvgPng = async () => {
    const svgEl = svgElRef.current
    if (!svgEl || svgExporting) return
    setSvgExporting(true)
    try {
      const blob = await renderSvgElementToPngBlob(svgEl)
      triggerSvgBlobDownload(blob, downloadFileName('layered-poster', '', 'png'))
      toast.success('已导出高清 PNG')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出 PNG 失败')
    } finally {
      setSvgExporting(false)
    }
  }

  const handleSubmitExpand = async () => {
    if (isRunning || inpaint.submitting || svgGenerating) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.error('请先上传、粘贴或选取一张需要扩图的图片')
      return
    }
    if (stageMode !== 'edit') {
      toast.info('请先点击「以此图继续改」或「返回原图」')
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < activeBrush.cost) {
      toast.error(`积分不足（需 ${activeBrush.cost} 积分，当前剩余 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }

    const submitUid = user.id
    stopPolling()
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setIsRunning(true)
    setIsQueued(false)
    setProgressText('正在准备原图…')
    let receivedJobId: string | null = null
    let streamCompleted = false
    let pendingOriginUrl = ''
    let pendingSummary = ''
    try {
      const originPermanentUrl = await ensureSourceReadyForServer()
      if (controller.signal.aborted || !mountedRef.current || prevUserIdRef.current !== submitUid) return
      const r2Key = originPermanentUrl.startsWith('/api/files/')
        ? originPermanentUrl.slice('/api/files/'.length).split('?')[0]
        : undefined
      const cleanSummary = `智能扩图（${expandRatio}）`
      pendingOriginUrl = originPermanentUrl
      pendingSummary = cleanSummary
      const persistedSourceSnapshot = !originPermanentUrl.startsWith('blob:')
        ? {
            id: source.id,
            previewUrl: originPermanentUrl,
            title: source.title,
            uploadedUrl: originPermanentUrl,
          }
        : null
      playCameraShutter()
      setProgressText(`正在向 ${expandRatio} 画幅自然延展画面…`)
      const result = await startGenerationStreamApi(
        {
          idempotencyKey: makeId('expand'),
          generationMode: 'prompt',
          sourceKind: 'expand',
          kitLabel: (source.title || '参考图').slice(0, 36),
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio: expandRatio,
          ...(expandNote.trim() ? { sceneNote: expandNote.trim() } : {}),
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `inpaint_expand_${Date.now()}`,
                name: '待扩图原图',
                url: originPermanentUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextText = p.message || `正在扩图至 ${expandRatio}…`
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingInpaintJob = {
                jobId: p.jobId,
                originUrl: originPermanentUrl,
                summary: cleanSummary,
                isQueued: false,
                progressText: nextText,
              }
              patchInpaintSession((prev) => ({
                ...prev,
                source: persistedSourceSnapshot ?? prev.source,
                pendingJob: nextPending,
              }))
              if (mountedRef.current) {
                setActiveJobId(p.jobId)
                setPendingJob(nextPending)
              }
            }
            if (mountedRef.current) setProgressText(nextText)
          },
        }
      )
      streamCompleted = true

      if (result.kind === 'done') {
        finishJobSuccess(result.job, originPermanentUrl, cleanSummary)
        return
      }
      const ahead = Math.max(
        0,
        result.queueInfo.aheadCount ?? Math.max(0, result.queueInfo.position - 1)
      )
      const queuedText = ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…'
      resumedJobIdRef.current = result.job.id
      const queuedPending: PendingInpaintJob = {
        jobId: result.job.id,
        originUrl: originPermanentUrl,
        summary: cleanSummary,
        isQueued: true,
        progressText: queuedText,
      }
      patchInpaintSession((prev) => ({
        ...prev,
        source: persistedSourceSnapshot ?? prev.source,
        pendingJob: queuedPending,
      }))
      if (mountedRef.current) {
        setActiveJobId(result.job.id)
        setIsQueued(true)
        setProgressText(queuedText)
        setPendingJob(queuedPending)
        startPollingQueuedJob(result.job.id, originPermanentUrl, cleanSummary)
      }
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return
      if (receivedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        if (!mountedRef.current) return
        setProgressText('网络波动，已转入后台继续同步进度…')
        toast.info('网络波动，云端任务仍在继续处理，正在恢复进度同步')
        startPollingQueuedJob(receivedJobId, pendingOriginUrl, pendingSummary)
        return
      }
      resumedJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        setIsRunning(false)
        setIsQueued(false)
        setActiveJobId(null)
        setProgressText('')
        toast.error(
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : '智能扩图失败，积分已退还'
        )
      }
      void refreshBootstrap()
    }
  }

  const handleSubmitTranslate = async (targetLang: ImageTranslateTargetLang) => {
    if (isRunning || inpaint.submitting || svgGenerating) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.error('请先上传、粘贴或选取一张含文字的图片')
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }
    if (user.role !== 'admin' && user.creditBalance < activeBrush.cost) {
      toast.error(`积分不足（需 ${activeBrush.cost} 积分，当前剩余 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }

    const submitUid = user.id
    const langLabel =
      IMAGE_TRANSLATE_LANGUAGES.find((l) => l.id === targetLang)?.label ?? targetLang
    stopPolling()
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setIsRunning(true)
    setIsQueued(false)
    setProgressText('正在准备原图…')
    let receivedJobId: string | null = null
    let streamCompleted = false
    let pendingOriginUrl = ''
    let pendingSummary = ''
    try {
      const originPermanentUrl = await ensureSourceReadyForServer()
      if (controller.signal.aborted || !mountedRef.current || prevUserIdRef.current !== submitUid) return
      const r2Key = originPermanentUrl.startsWith('/api/files/')
        ? originPermanentUrl.slice('/api/files/'.length).split('?')[0]
        : undefined
      const cleanSummary = `图内翻译（${langLabel}）`
      pendingOriginUrl = originPermanentUrl
      pendingSummary = cleanSummary
      const persistedSourceSnapshot = !originPermanentUrl.startsWith('blob:')
        ? {
            id: source.id,
            previewUrl: originPermanentUrl,
            title: source.title,
            uploadedUrl: originPermanentUrl,
          }
        : null
      playCameraShutter()
      setProgressText(`正在将图内文字翻译为${langLabel}…`)
      const result = await startGenerationStreamApi(
        {
          idempotencyKey: makeId('translate'),
          generationMode: 'prompt',
          sourceKind: 'translate',
          targetLanguage: targetLang,
          kitLabel: (source.title || '参考图').slice(0, 36),
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio: 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `inpaint_translate_${Date.now()}`,
                name: '待翻译原图',
                url: originPermanentUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextText = p.message || `正在翻译为${langLabel}…`
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingInpaintJob = {
                jobId: p.jobId,
                originUrl: originPermanentUrl,
                summary: cleanSummary,
                isQueued: false,
                progressText: nextText,
              }
              patchInpaintSession((prev) => ({
                ...prev,
                source: persistedSourceSnapshot ?? prev.source,
                pendingJob: nextPending,
              }))
              if (mountedRef.current) {
                setActiveJobId(p.jobId)
                setPendingJob(nextPending)
              }
            }
            if (mountedRef.current) setProgressText(nextText)
          },
        }
      )
      streamCompleted = true

      if (result.kind === 'done') {
        finishJobSuccess(result.job, originPermanentUrl, cleanSummary)
        return
      }
      const ahead = Math.max(
        0,
        result.queueInfo.aheadCount ?? Math.max(0, result.queueInfo.position - 1)
      )
      const queuedText = ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…'
      resumedJobIdRef.current = result.job.id
      const queuedPending: PendingInpaintJob = {
        jobId: result.job.id,
        originUrl: originPermanentUrl,
        summary: cleanSummary,
        isQueued: true,
        progressText: queuedText,
      }
      patchInpaintSession((prev) => ({
        ...prev,
        source: persistedSourceSnapshot ?? prev.source,
        pendingJob: queuedPending,
      }))
      if (mountedRef.current) {
        setActiveJobId(result.job.id)
        setIsQueued(true)
        setProgressText(queuedText)
        setPendingJob(queuedPending)
        startPollingQueuedJob(result.job.id, originPermanentUrl, cleanSummary)
      }
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return
      if (receivedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        if (!mountedRef.current) return
        setProgressText('网络波动，已转入后台继续同步进度…')
        toast.info('网络波动，云端任务仍在继续处理，正在恢复进度同步')
        startPollingQueuedJob(receivedJobId, pendingOriginUrl, pendingSummary)
        return
      }
      resumedJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        setIsRunning(false)
        setIsQueued(false)
        setActiveJobId(null)
        setProgressText('')
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : '图内翻译失败，积分已退还'
        toast.error(msg)
      }
      void refreshBootstrap()
    }
  }

  const handleSubmitUpscale4k = async () => {
    if (isRunning || inpaint.submitting || svgGenerating) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.error('请先上传或选取一张需要超分的图片')
      return
    }
    if (stageMode !== 'edit') {
      toast.info('请先点击「以此图继续改」或「返回原图」')
      return
    }
    if (!upscale4kTarget) {
      toast.error('当前暂无已启用高清超分档位的画笔')
      return
    }
    const targetTier = upscale4kTarget.tier
    if (user.role !== 'admin' && user.creditBalance < upscale4kTarget.creditCost) {
      toast.error(
        `积分不足（需 ${upscale4kTarget.creditCost} 积分，当前剩余 ${user.creditBalance} 积分）`
      )
      openAccountModal('redeem')
      return
    }

    const submitUid = user.id
    stopPolling()
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setIsRunning(true)
    setIsQueued(false)
    setProgressText('正在准备原图…')
    let receivedJobId: string | null = null
    let streamCompleted = false
    let pendingOriginUrl = ''
    let pendingSummary = ''
    try {
      const originPermanentUrl = await ensureSourceReadyForServer()
      if (controller.signal.aborted || !mountedRef.current || prevUserIdRef.current !== submitUid) return
      const r2Key = originPermanentUrl.startsWith('/api/files/')
        ? originPermanentUrl.slice('/api/files/'.length).split('?')[0]
        : undefined
      const cleanSummary = `${targetTier} 高清超分`
      pendingOriginUrl = originPermanentUrl
      pendingSummary = cleanSummary
      const persistedSourceSnapshot = !originPermanentUrl.startsWith('blob:')
        ? {
            id: source.id,
            previewUrl: originPermanentUrl,
            title: source.title,
            uploadedUrl: originPermanentUrl,
          }
        : null
      playCameraShutter()
      setProgressText(`正在发起 ${targetTier} 高清超分…`)
      const result = await startGenerationStreamApi(
        {
          idempotencyKey: makeId(`upscale_${targetTier.toLowerCase()}`),
          generationMode: 'prompt',
          sourceKind: 'upscale',
          kitLabel: (source.title || '参考图').slice(0, 36),
          provider: upscale4kTarget.providerId,
          modelProfileId: upscale4kTarget.profileId,
          resolution: targetTier,
          stylePreset: 'none',
          aspectRatio: 'auto',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: [
              {
                id: `inpaint_upscale_${Date.now()}`,
                name: '待超分原图',
                url: originPermanentUrl,
                ...(r2Key ? { r2Key } : {}),
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextText = p.message || `正在超分渲染 ${targetTier} 细节…`
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingInpaintJob = {
                jobId: p.jobId,
                originUrl: originPermanentUrl,
                summary: cleanSummary,
                isQueued: false,
                progressText: nextText,
              }
              patchInpaintSession((prev) => ({
                ...prev,
                source: persistedSourceSnapshot ?? prev.source,
                pendingJob: nextPending,
              }))
              if (mountedRef.current) {
                setActiveJobId(p.jobId)
                setPendingJob(nextPending)
              }
            }
            if (mountedRef.current) setProgressText(nextText)
          },
        }
      )
      streamCompleted = true

      if (result.kind === 'done') {
        finishJobSuccess(result.job, originPermanentUrl, cleanSummary)
        return
      }
      const ahead = Math.max(
        0,
        result.queueInfo.aheadCount ?? Math.max(0, result.queueInfo.position - 1)
      )
      const queuedText = ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…'
      resumedJobIdRef.current = result.job.id
      const queuedPending: PendingInpaintJob = {
        jobId: result.job.id,
        originUrl: originPermanentUrl,
        summary: cleanSummary,
        isQueued: true,
        progressText: queuedText,
      }
      patchInpaintSession((prev) => ({
        ...prev,
        source: persistedSourceSnapshot ?? prev.source,
        pendingJob: queuedPending,
      }))
      if (mountedRef.current) {
        setActiveJobId(result.job.id)
        setIsQueued(true)
        setProgressText(queuedText)
        setPendingJob(queuedPending)
        startPollingQueuedJob(result.job.id, originPermanentUrl, cleanSummary)
      }
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return
      if (receivedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        if (!mountedRef.current) return
        setProgressText('网络波动，已转入后台继续同步进度…')
        toast.info('网络波动，云端任务仍在继续处理，正在恢复进度同步')
        startPollingQueuedJob(receivedJobId, pendingOriginUrl, pendingSummary)
        return
      }
      resumedJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        setIsRunning(false)
        setIsQueued(false)
        setActiveJobId(null)
        setProgressText('')
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : '高清超分失败，积分已退还'
        toast.error(msg)
      }
      void refreshBootstrap()
    }
  }

  const handleSubmit = async () => {
    if (isRunning || inpaint.submitting || svgGenerating) return
    if (!source) {
      toast.error('请先上传或选取一张需要修改的图片')
      return
    }
    if (inpaint.imgLoadError) {
      toast.error('原图加载失败，请重新更换参考图')
      return
    }
    if (stageMode !== 'edit') {
      setStageMode('edit')
      toast.info('已切回标注视图，请确认涂抹或图钉后再提交')
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }

    const hasMarkedArea = inpaintTranslateLang
      ? inpaint.hasVisibleMask || inpaint.pins.length > 0
      : inpaint.hasVisibleMask || inpaint.pins.length > 0 || inpaint.arrows.length > 0
    // 开启图内翻译且未涂抹/未打图钉时，直接执行整图翻译；有涂抹/图钉则仅翻译标记区域
    if (inpaintTranslateLang && !hasMarkedArea) {
      await handleSubmitTranslate(inpaintTranslateLang)
      return
    }

    const translateMeta = inpaintTranslateLang
      ? IMAGE_TRANSLATE_LANGUAGES.find((l) => l.id === inpaintTranslateLang) ??
        IMAGE_TRANSLATE_LANGUAGES[0]!
      : null
    const extraNote = inpaint.instruction.trim()
    const translateInstruction = translateMeta
      ? `将标记区域内的所有可见文字自然翻译并原位重排为${translateMeta.label}（${translateMeta.englishName}），严格保留原图字效、排版透视、背景与未标记区域不变${extraNote ? `；补充要求：${extraNote}` : ''}`
      : undefined

    const submitUid = user?.id ?? null
    const payload = await inpaint.buildAndUploadPayload({
      isAuthenticated: Boolean(user),
      onRequireAuth: () => openAuthModal('login'),
      onBeforeUpload: () => {
        if (user && user.role !== 'admin' && user.creditBalance < activeBrush.cost) {
          toast.error(
            `积分不足（需 ${activeBrush.cost} 积分，当前剩余 ${user.creditBalance} 积分）`
          )
          openAccountModal('redeem')
          return false
        }
        return true
      },
      resolveSourceUrl: ensureSourceReadyForServer,
      ...(translateMeta
        ? {
            ignoreArrows: true,
            instructionOverride: translateInstruction,
            pinDefaultNote: `将此处文字自然翻译为${translateMeta.label}`,
          }
        : {}),
    })
    if (!payload || !mountedRef.current || prevUserIdRef.current !== submitUid) return

    const originPermanentUrl = payload.sourceUrl || source.uploadedUrl || source.previewUrl
    const persistedSourceSnapshot = !originPermanentUrl.startsWith('blob:')
      ? {
          id: source.id,
          previewUrl: originPermanentUrl,
          title: source.title,
          uploadedUrl: originPermanentUrl,
        }
      : null
    const cleanSummary =
      payload.instruction ||
      (payload.pins && payload.pins.length > 0
        ? payload.pins.map((p) => `${INPAINT_CIRCLED_NUMS[p.index - 1] ?? p.index}${p.note}`).join('；')
        : '局部修改')

    stopPolling()
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setIsRunning(true)
    setIsQueued(false)
    setProgressText('正在提交局部重绘任务…')
    let receivedJobId: string | null = null
    let streamCompleted = false
    const pendingOriginUrl = originPermanentUrl
    const pendingSummary = cleanSummary

    try {
      const result = await startGenerationStreamApi(
        {
          idempotencyKey: makeId('inpaint'),
          generationMode: 'recipe',
          sourceKind: 'studio',
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio: 'auto',
          recipe: { portrait: null, costume: null, pose: null, extraImages: [] },
          localEdit: payload,
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextText = p.message || '正在绘制局部修改…'
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingInpaintJob = {
                jobId: p.jobId,
                originUrl: originPermanentUrl,
                summary: cleanSummary,
                isQueued: false,
                progressText: nextText,
              }
              patchInpaintSession((prev) => ({
                ...prev,
                source: persistedSourceSnapshot ?? prev.source,
                pendingJob: nextPending,
              }))
              if (mountedRef.current) {
                setActiveJobId(p.jobId)
                setPendingJob(nextPending)
              }
            }
            if (mountedRef.current) setProgressText(nextText)
          },
        }
      )
      streamCompleted = true

      if (result.kind === 'done') {
        finishJobSuccess(result.job, originPermanentUrl, cleanSummary)
        return
      }

      const ahead = Math.max(0, result.queueInfo.aheadCount ?? Math.max(0, result.queueInfo.position - 1))
      const queuedText =
        ahead > 0
          ? `云端排队中（前方 ${ahead} 项）…`
          : '云端排队中…'
      resumedJobIdRef.current = result.job.id
      const queuedPending: PendingInpaintJob = {
        jobId: result.job.id,
        originUrl: originPermanentUrl,
        summary: cleanSummary,
        isQueued: true,
        progressText: queuedText,
      }
      patchInpaintSession((prev) => ({
        ...prev,
        source: persistedSourceSnapshot ?? prev.source,
        pendingJob: queuedPending,
      }))
      if (mountedRef.current) {
        setActiveJobId(result.job.id)
        setIsQueued(true)
        setProgressText(queuedText)
        setPendingJob(queuedPending)
        startPollingQueuedJob(result.job.id, originPermanentUrl, cleanSummary)
      }
    } catch (err) {
      if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return
      if (receivedJobId && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        if (!mountedRef.current) return
        setProgressText('网络波动，已转入后台继续同步进度…')
        toast.info('网络波动，云端任务仍在继续处理，正在恢复进度同步')
        startPollingQueuedJob(receivedJobId, pendingOriginUrl, pendingSummary)
        return
      }
      resumedJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        setIsRunning(false)
        setIsQueued(false)
        setActiveJobId(null)
        setProgressText('')
        const msg =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : '局部重绘失败，请稍后重试'
        toast.error(msg)
      }
      void refreshBootstrap()
    }
  }

  const handleCancelQueued = async () => {
    if (!activeJobId || !isQueued || cancelling) return
    setCancelling(true)
    try {
      await cancelQueuedGenerationApi(activeJobId)
      stopPolling()
      resumedJobIdRef.current = null
      patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
      setPendingJob(null)
      setIsRunning(false)
      setIsQueued(false)
      setActiveJobId(null)
      setProgressText('')
      toast.info('已取消排队任务，积分已退回')
      void refreshBootstrap()
      void refreshHistory()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '取消失败，任务可能已开始绘制')
    } finally {
      setCancelling(false)
    }
  }

  const handleStopWaiting = () => {
    if (!isRunning) return
    abortRef.current?.abort()
    abortRef.current = null
    stopPolling()
    resumedJobIdRef.current = null
    patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
    setPendingJob(null)
    setIsRunning(false)
    setIsQueued(false)
    setActiveJobId(null)
    setProgressText('')
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }

  const handleStopSvgWaiting = () => {
    if (!svgGenerating) return
    svgAbortRef.current?.abort()
    svgAbortRef.current = null
    stopSvgPolling()
    resumedSvgJobIdRef.current = null
    patchInpaintSession((prev) => ({ ...prev, pendingSvgJob: null }))
    setPendingSvgJob(null)
    setSvgGenerating(false)
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }

  const handleContinueEditFromResult = (resultUrl: string) => {
    loadSourceFromUrl(resultUrl, '二改底图', { keepHistory: true })
  }

  const handleDownloadResult = (url: string, label: string) => {
    const a = document.createElement('a')
    a.href = url
    a.download = downloadFileName(label || '局部重绘', url)
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const pillTransition = prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP
  const natW = inpaint.imgSize.w
  const natH = inpaint.imgSize.h
  const hasLoadedDims = Boolean(source && natW > 0 && natH > 0 && !inpaint.imgLoadError)
  const isUpscaleMode = toolMode === 'upscale'
  const isExpandMode = toolMode === 'expand'
  const isSvgMode = toolMode === 'svg'
  const hasInpaintMarks = inpaintTranslateLang
    ? inpaint.hasVisibleMask || inpaint.pins.length > 0
    : inpaint.hasVisibleMask || inpaint.pins.length > 0 || inpaint.arrows.length > 0
  const activeTranslateMeta = inpaintTranslateLang
    ? IMAGE_TRANSLATE_LANGUAGES.find((l) => l.id === inpaintTranslateLang) ?? null
    : null
  const anyBusy = isRunning || svgGenerating
  const isResultLockedInpaint = !isSvgMode && Boolean(source) && stageMode !== 'edit'
  const canSubmit = isSvgMode
    ? Boolean(svgEngineTarget && !anyBusy && (Boolean(source) || Boolean(svgPrompt.trim())))
    : isUpscaleMode
      ? Boolean(source && !inpaint.imgLoadError && stageMode === 'edit' && upscale4kTarget && !anyBusy)
      : isExpandMode
        ? Boolean(source && !inpaint.imgLoadError && stageMode === 'edit' && activeBrush && !anyBusy)
        : Boolean(
            source &&
              !inpaint.imgLoadError &&
              stageMode === 'edit' &&
              activeBrush &&
              !anyBusy &&
              !inpaint.submitting
          )

  const ctaLabel = !user
    ? '登录后生成'
    : anyBusy || inpaint.submitting
      ? inpaint.submitting
        ? '上传标注…'
        : isSvgMode
          ? '正在生成活字…'
          : isUpscaleMode
            ? '超分渲染中…'
            : isExpandMode
              ? '扩图渲染中…'
              : activeTranslateMeta
                ? '翻译重排中…'
                : '生成中…'
      : isSvgMode
        ? !svgEngineTarget
          ? providersLoaded
            ? '暂无可用画笔'
            : '加载画笔中…'
          : !source && !svgPrompt.trim()
            ? '放图或填文案开始'
            : svgEngineTarget.creditCost > 0
              ? `${
                  svgSource
                    ? '重新生成活字'
                    : source && !svgPrompt.trim()
                      ? '提取活字'
                      : '生成活字'
                } · ${svgEngineTarget.creditCost} 积分`
              : svgSource
                ? '重新生成活字'
                : source && !svgPrompt.trim()
                  ? '提取活字'
                  : '生成活字'
        : !source
          ? '请先放入参考图'
          : inpaint.imgLoadError
            ? '原图加载失败'
            : stageMode !== 'edit'
              ? '请先点击「以此图继续改」或「返回原图」'
              : isUpscaleMode
                ? !upscale4kTarget
                  ? providersLoaded
                    ? '暂无超分画笔'
                    : '加载画笔中…'
                  : upscale4kTarget.creditCost > 0
                    ? `超分到 ${upscale4kTarget.tier} · ${upscale4kTarget.creditCost} 积分`
                    : `超分到 ${upscale4kTarget.tier}`
                : isExpandMode
                  ? !activeBrush
                    ? providersLoaded
                      ? '暂无可用画笔'
                      : '加载画笔中…'
                    : activeBrush.cost > 0
                      ? `扩图至 ${expandRatio} · ${activeBrush.cost} 积分`
                      : `扩图至 ${expandRatio}`
                  : activeTranslateMeta
                    ? !activeBrush
                      ? providersLoaded
                        ? '暂无可用画笔'
                        : '加载画笔中…'
                      : `${hasInpaintMarks ? '翻译选区' : '整图翻译'}（${activeTranslateMeta.label}）${
                          activeBrush.cost > 0 ? ` · ${activeBrush.cost} 积分` : ''
                        }`
                    : !activeBrush
                      ? providersLoaded
                        ? '暂无可用画笔'
                        : '加载画笔中…'
                      : activeBrush.cost > 0
                        ? `局部重绘 · ${activeBrush.cost} 积分`
                        : '局部重绘'

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部工作台头：左标题，右状态印章 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          <EditorialTextEffect text="图片精修" stagger={0.04} />
        </h1>

        {(anyBusy || hasLoadedDims) && (
          <div className="flex items-center gap-2 text-xs">
            {anyBusy ? (
              <span className="ed-oval-stamp bg-card/85 text-foreground">
                <span
                  aria-hidden="true"
                  className="size-1.5 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none"
                />
                <span>{svgGenerating ? '正在生成活字…' : progressText || '生成中…'}</span>
              </span>
            ) : (
              <span className="ed-oval-stamp bg-card/85 font-mono text-foreground tabular-nums">
                <span className="size-1.5 rounded-full bg-[#19857B]" />
                <span>
                  {natW}×{natH}
                </span>
              </span>
            )}
          </div>
        )}
      </header>

      {/* 主工作区：12 列和纸玻璃双栏（左 8 列画布/对比舞台 + 右 4 列等高说明与画笔控台） */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12 lg:items-stretch">
        {/* 左侧主舞台 */}
        <section
          aria-label="图片精修画布舞台"
          onDragOver={(e) => {
            if (anyBusy) return
            e.preventDefault()
            if (!dragOver) setDragOver(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setDragOver(false)
          }}
          onDrop={handleDrop}
          className={cn(
            'atelier-glass relative flex min-h-[420px] flex-col overflow-hidden rounded-[22px] transition-[border-color,box-shadow] sm:min-h-[540px] lg:col-span-8 lg:h-[calc(100svh-13.5rem)] lg:min-h-[540px] lg:max-h-[780px]',
            dragOver && 'ring-2 ring-[#855B00] dark:ring-[#E5A918]'
          )}
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 z-10 h-[1.5px]"
          />
          <ReferenceSourceBar
            hasSource={Boolean(source)}
            disabled={anyBusy}
            clearTitle={anyBusy ? '处理进行中暂不可清空' : '清空'}
            onPickLocal={() => fileInputRef.current?.click()}
            onOpenPicker={() => {
              setPickerTab(user ? 'works' : 'gallery')
              setPickerOpen(true)
            }}
            onClearSource={clearSource}
          />
          {isSvgMode ? (
            /* 活字排版实时 SVG 编辑舞台 */
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {svgSource && (
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    点击画面中的任意文字即可实时改字、换色与调位
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={svgGenerating}
                      onClick={() => {
                        setSvgSource('')
                        setSvgTextEntries([])
                        setSvgError(null)
                        setSavedSvgUrl(null)
                      }}
                      className="h-8 rounded-full px-3 text-xs font-semibold"
                    >
                      <XIcon className="size-3.5" />
                      <span>清空结果</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={svgGenerating}
                      onClick={handleDownloadInlineSvg}
                      className="h-8 rounded-full px-3 text-xs font-semibold"
                    >
                      <FileCode2Icon className="size-3.5" />
                      <span>下载 SVG</span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={svgExporting || svgGenerating}
                      onClick={() => void handleDownloadInlineSvgPng()}
                      className="h-8 rounded-full bg-foreground px-3 text-xs font-semibold text-background hover:opacity-90"
                    >
                      <DownloadIcon className="size-3.5" />
                      <span>导出 PNG</span>
                    </Button>
                  </div>
                </div>
              )}
              <div className="relative flex min-h-[320px] flex-1 items-center justify-center overflow-hidden bg-[#EAE5DA]/60 p-4 sm:min-h-[420px] lg:min-h-0 dark:bg-[#161513]/85">
                {svgError && !svgGenerating ? (
                  <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-destructive/35 bg-card p-6 text-center shadow-xs">
                    <CircleAlertIcon className="size-7 text-destructive" />
                    <div className="text-sm font-semibold text-destructive">活字排版未完成</div>
                    <p className="text-xs leading-relaxed text-muted-foreground">{svgError}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleSubmitSvg()}
                      className="h-8.5 rounded-full px-4 text-xs font-semibold"
                    >
                      <RotateCcwIcon className="size-3.5" />
                      <span>重新尝试</span>
                    </Button>
                  </div>
                ) : svgSource ? (
                  <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-2xl border border-border/80 bg-card p-3 shadow-sm">
                    <div
                      ref={svgStageHostRef}
                      className="flex h-full w-full items-center justify-center overflow-hidden"
                    />
                    <OpticalScanOverlay active={svgGenerating} className="rounded-2xl" />
                  </div>
                ) : source ? (
                  <div className="flex max-h-full max-w-full flex-col items-center gap-2.5 text-center">
                    <div className="relative inline-flex max-h-[calc(100%-2rem)] max-w-full overflow-hidden rounded-2xl border border-border shadow-sm">
                      <button
                        type="button"
                        disabled={svgGenerating}
                        aria-label="点击放大查看待拆分原图"
                        onClick={() => {
                          setViewerImage({
                            url: source.previewUrl,
                            title: source.title || '待拆分原图',
                          })
                        }}
                        className="block cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default"
                      >
                        <img
                          src={source.previewUrl}
                          alt={source.title || '待拆分原图'}
                          className="block max-h-[420px] max-w-full object-contain"
                        />
                      </button>
                      <OpticalScanOverlay active={svgGenerating} className="rounded-2xl" />
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {svgGenerating
                        ? '正在扫描识别原图文字并拆分活字图层…'
                        : '可直接点击生成按钮提取原图文字为活字层，或补充改字要求'}
                    </span>
                  </div>
                ) : svgGenerating ? (
                  <div className="relative flex h-full min-h-[260px] w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-2xl border border-border/80 bg-card/75 text-center">
                    <OpticalScanOverlay active className="rounded-2xl" />
                    <span className="relative z-10 text-sm font-semibold text-foreground">
                      正在生成可编辑活字…
                    </span>
                  </div>
                ) : (
                  <ReferenceEmptyDropzone
                    title="放入含字图片直接拆活字，或直接输入文案生成"
                    icon={TypeIcon}
                    disabled={anyBusy}
                    onPickLocal={() => fileInputRef.current?.click()}
                    onOpenPicker={() => {
                      setPickerTab(user ? 'works' : 'gallery')
                      setPickerOpen(true)
                    }}
                  />
                )}
              </div>
            </div>
          ) : !source ? (
            /* 统一暖纸取景底垫 + 空态双入口 */
            <div
              className="relative flex flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 dark:bg-[#161513]/85"
              style={{
                backgroundImage:
                  'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.08) 0%, transparent 74%)',
              }}
            >
              <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-3 border-t-2 border-l-2 border-[#855B00]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-3 border-t-2 border-r-2 border-[#855B00]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-3 border-b-2 border-l-2 border-[#855B00]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-3 border-r-2 border-b-2 border-[#855B00]/40 dark:border-[#E5A918]/40" />
              <ReferenceEmptyDropzone
                title={
                  isExpandMode
                    ? '放入参考图开始智能扩图'
                    : isUpscaleMode
                      ? '放入参考图开始高清超分'
                      : '放入参考图开始局部修改'
                }
                icon={isExpandMode ? ExpandIcon : isUpscaleMode ? Maximize2Icon : Paintbrush2Icon}
                disabled={isRunning}
                onPickLocal={() => fileInputRef.current?.click()}
                onOpenPicker={() => {
                  setPickerTab(user ? 'works' : 'gallery')
                  setPickerOpen(true)
                }}
              />
            </div>
          ) : stageMode === 'edit' ? (
            /* 编辑模式：顶部内嵌工具条 + 1:1 原地标注画布（图内翻译 / 4K 超分直接预览原图） */
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
                {isUpscaleMode ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Maximize2Icon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                    <span>待超分原图</span>
                  </span>
                ) : isExpandMode ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <ExpandIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                    <span>待扩图原图 · 目标 {expandRatio}</span>
                  </span>
                ) : (
                  <StudioInlineInpaintToolbar
                    inpaint={inpaint}
                    embedded
                    disableArrowTool={Boolean(inpaintTranslateLang)}
                    disableArrowHint="图内翻译仅识别涂抹与图钉，暂不支持移位箭头"
                  />
                )}

                {activeStep && (
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setStageMode('result')
                    }}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-secondary/70 px-3 text-xs font-semibold text-foreground transition-colors hover:bg-secondary"
                  >
                    <ImageIcon className="size-3.5" />
                    <span>查看最新成片</span>
                  </button>
                )}
              </div>

              <div className="relative flex min-h-[320px] flex-1 items-center justify-center p-3 sm:min-h-[420px] sm:p-4 lg:min-h-0">
                {isUpscaleMode || isExpandMode ? (
                  inpaint.imgLoadError ? (
                    <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-card/85 px-6 py-8 text-center text-xs text-muted-foreground">
                      <CircleAlertIcon className="size-6 text-destructive" />
                      <span>原图加载失败，请检查网络或重新选图</span>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            inpaint.setImgLoadError(false)
                            inpaint.setImgRetryKey((k) => k + 1)
                          }}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                        >
                          <RotateCcwIcon className="size-3.5" />
                          <span>重新加载</span>
                        </button>
                        <button
                          type="button"
                          onClick={clearSource}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <XIcon className="size-3.5" />
                          <span>清空</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label="点击放大查看待处理原图"
                      onClick={() =>
                        setViewerImage({
                          url: source.previewUrl,
                          title: source.title || '待处理原图',
                        })
                      }
                      className="flex max-h-full max-w-full cursor-zoom-in items-center justify-center rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      <img
                        key={`${source.previewUrl}-${inpaint.imgRetryKey}`}
                        ref={inpaint.imageRef}
                        src={source.previewUrl}
                        alt={source.title || '待处理原图'}
                        onLoad={(e) => {
                          const el = e.currentTarget
                          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                            inpaint.setImgSize({ w: el.naturalWidth, h: el.naturalHeight })
                            inpaint.setImgLoadError(false)
                          }
                        }}
                        onError={() => inpaint.setImgLoadError(true)}
                        className="max-h-[420px] max-w-full rounded-2xl object-contain shadow-sm lg:max-h-full"
                      />
                    </button>
                  )
                ) : (
                  <StudioInlineInpaintCanvas
                    imageUrl={source.previewUrl}
                    inpaint={inpaint}
                    onFocusPinInput={(pinId) => {
                      window.setTimeout(() => {
                        pinInputRefs.current[pinId]?.focus()
                      }, 30)
                    }}
                  />
                )}
              </div>
            </div>
          ) : activeStep ? (
            /* 成片与前后对比模式 */
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
                {/* 成片 / 拉帘对比 切换 */}
                <div
                  role="tablist"
                  aria-label="结果查看模式"
                  className="inline-flex items-center rounded-full bg-secondary/75 p-0.5 dark:bg-white/[0.08]"
                >
                  {(
                    [
                      { id: 'result', label: '修改成片', icon: ImageIcon },
                      { id: 'compare', label: '对比原图', icon: Columns2Icon },
                    ] as const
                  ).map((tab) => {
                    const active = stageMode === tab.id
                    const Icon = tab.icon
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          playBrassDialTick()
                          setStageMode(tab.id)
                        }}
                        className={cn(
                          'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                          active ? 'text-background dark:text-[#F5C443]' : 'text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="inpaint-result-mode-pill"
                            transition={pillTransition}
                            className="pointer-events-none absolute inset-0 rounded-full bg-foreground shadow-xs dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/45"
                          />
                        )}
                        <Icon className="relative z-10 size-3.5" />
                        <span className="relative z-10">{tab.label}</span>
                      </button>
                    )
                  })}
                </div>

                {/* 成片操作 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      playMechanicalSwitch(0.95)
                      setStageMode('edit')
                    }}
                    className="h-8.5 rounded-full px-3 text-xs font-semibold"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>{toolMode === 'inpaint' ? '回到标注' : '返回原图'}</span>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleContinueEditFromResult(activeStep.resultUrl)}
                    className="h-8.5 rounded-full bg-foreground px-3 text-xs font-semibold text-background hover:opacity-90"
                  >
                    <ArrowRightIcon className="size-3.5" />
                    <span>以此图继续改</span>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      playMechanicalSwitch(1.04)
                      void navigate({
                        to: '/studio',
                        search: {
                          source: activeStep.resultUrl,
                          label: (activeStep.summary || '精修成片').slice(0, 20),
                        },
                      })
                    }}
                    className="h-8.5 rounded-full px-3 text-xs font-medium"
                  >
                    <SparklesIcon className="size-3.5 text-muted-foreground" />
                    <span>发创作台</span>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingResultVault || savedResultVaultUrl === activeStep.resultUrl}
                    onClick={async () => {
                      if (!user) {
                        openAuthModal('login')
                        return
                      }
                      setSavingResultVault(true)
                      try {
                        const r2Key = activeStep.resultUrl.startsWith('/api/files/')
                          ? activeStep.resultUrl.slice('/api/files/'.length)
                          : undefined
                        await createUserAssetApi({
                          dimension: 'scene',
                          assetFormat: 'image',
                          subType: activeStep.summary.startsWith('智能扩图')
                            ? 'expand-result'
                            : activeStep.summary.startsWith('图内翻译')
                              ? 'translate-result'
                              : activeStep.summary.includes('超分') ||
                                  activeStep.summary.includes('4K') ||
                                  activeStep.summary.includes('8K')
                                ? 'upscale-result'
                                : 'inpaint-result',
                          title: (activeStep.summary || '图片精修成片').slice(0, 36),
                          r2Key,
                          imageUrl: activeStep.resultUrl,
                          tags: ['图片精修'],
                        })
                        setSavedResultVaultUrl(activeStep.resultUrl)
                        invalidateUserAssetsQueries(queryClient)
                        toast.success('已存入我的素材')
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : '存入素材失败')
                      } finally {
                        setSavingResultVault(false)
                      }
                    }}
                    className="h-8.5 rounded-full px-3 text-xs font-medium"
                  >
                    {savingResultVault ? (
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                    ) : savedResultVaultUrl === activeStep.resultUrl ? (
                      <CheckIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                    ) : (
                      <BookmarkPlusIcon className="size-3.5 text-muted-foreground" />
                    )}
                    <span>{savedResultVaultUrl === activeStep.resultUrl ? '已存素材' : '存为素材'}</span>
                  </Button>

                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    onClick={() =>
                      setViewerImage({
                        url: activeStep.resultUrl,
                        title: activeStep.summary || '局部重绘',
                      })
                    }
                    title="放大查看"
                    aria-label="放大查看原图"
                    className="size-8.5 rounded-full"
                  >
                    <Maximize2Icon className="size-3.5" />
                  </Button>

                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    onClick={() => handleDownloadResult(activeStep.resultUrl, activeStep.summary)}
                    title="下载原图"
                    aria-label="下载原图"
                    className="size-8.5 rounded-full"
                  >
                    <DownloadIcon className="size-3.5" />
                  </Button>
                </div>
              </div>

              <div className="relative flex min-h-[320px] flex-1 items-center justify-center p-3 sm:min-h-[420px] sm:p-4 lg:min-h-0">
                {stageMode === 'compare' ? (
                  <OpticalSplitCurtain
                    leftSrc={activeStep.sourceUrl}
                    rightSrc={activeStep.resultUrl}
                    leftLabel="原图"
                    rightLabel="修改后"
                    backdropTone="neutral"
                    hideHeader
                    imageFit="contain"
                    ariaLabel="拖动滑块对比原图与修改结果"
                    viewportClassName="h-[320px] w-full sm:h-[420px] lg:h-full lg:min-h-[360px] lg:max-h-[660px]"
                    className="h-full w-full"
                  />
                ) : (
                  <button
                    type="button"
                    aria-label="点击放大查看修改成片"
                    onClick={() =>
                      setViewerImage({
                        url: activeStep.resultUrl,
                        title: activeStep.summary || '局部重绘',
                      })
                    }
                    className="flex max-h-full max-w-full cursor-zoom-in items-center justify-center rounded-2xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <motion.img
                      key={activeStep.id}
                      src={activeStep.resultUrl}
                      alt={activeStep.summary}
                      initial={prefersReduced ? false : { opacity: 0, scale: 0.985 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
                      className="max-h-[420px] max-w-full rounded-2xl object-contain shadow-sm lg:max-h-full"
                    />
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {/* 生成进行中的统一光学扫描线 + 底部轻量状态条（保留原图清晰可见） */}
          <AnimatePresence>
            {(isRunning || svgGenerating) && (
              <>
                {isRunning && <OpticalScanOverlay active className="z-30 rounded-[22px]" />}
                <motion.div
                  initial={prefersReduced ? false : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.18 }}
                  className="pointer-events-auto absolute inset-x-0 bottom-4 z-30 flex justify-center px-4"
                >
                  <div className="inline-flex items-center gap-2.5 rounded-full border border-border/85 bg-card/94 px-3.5 py-1.5 shadow-lg backdrop-blur-md dark:bg-[#1A1916]/94">
                    <span
                      aria-hidden="true"
                      className="size-2 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none"
                    />
                    <span className="text-xs font-semibold text-foreground">
                      {svgGenerating ? '正在生成可编辑活字…' : progressText || '正在处理图片…'}
                    </span>
                    {svgGenerating ? (
                      <button
                        type="button"
                        onClick={handleStopSvgWaiting}
                        className="cursor-pointer rounded-full border border-border/80 bg-secondary/70 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        停止等待
                      </button>
                    ) : isQueued && activeJobId ? (
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancelQueued()}
                        className="cursor-pointer rounded-full border border-border/80 bg-secondary/70 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                      >
                        {cancelling ? '取消中…' : '取消排队'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopWaiting}
                        className="cursor-pointer rounded-full border border-border/80 bg-secondary/70 px-2.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        停止等待
                      </button>
                    )}
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </section>

        {/* 右侧控制面板：桌面端与左侧舞台等高，画笔槽与主按钮沉底对齐 */}
        <aside
          aria-label="修改说明与画笔参数"
          className="atelier-glass relative flex flex-col gap-4 rounded-[22px] p-4 sm:p-5 lg:col-span-4 lg:h-[calc(100svh-13.5rem)] lg:min-h-[540px] lg:max-h-[780px]"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px] rounded-t-[22px]"
          />
          {/* 区块头：模式切换栏（局部重绘 / 图内翻译 / 4K 超分 / 活字排版） */}
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-border/70 pb-3">
            <div
              role="tablist"
              aria-label="精修模式"
              className={cn(
                'grid gap-1 rounded-2xl border border-border/80 bg-secondary/50 p-1',
                hasAnySvgProvider || isSvgMode ? 'grid-cols-4' : 'grid-cols-3'
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={toolMode === 'inpaint'}
                disabled={anyBusy}
                onClick={() => {
                  playMechanicalSwitch(0.96)
                  setToolMode('inpaint')
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-xl px-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50',
                  toolMode === 'inpaint'
                    ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                局部重绘
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isExpandMode}
                disabled={anyBusy}
                onClick={() => {
                  playMechanicalSwitch(0.99)
                  setToolMode('expand')
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-xl px-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50',
                  isExpandMode
                    ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                智能扩图
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isUpscaleMode}
                disabled={anyBusy}
                onClick={() => {
                  playMechanicalSwitch(1.05)
                  setToolMode('upscale')
                }}
                className={cn(
                  'h-7 cursor-pointer rounded-xl px-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50',
                  isUpscaleMode
                    ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                高清超分
              </button>
              {(hasAnySvgProvider || isSvgMode) && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSvgMode}
                  disabled={anyBusy}
                  onClick={() => {
                    playMechanicalSwitch(1.09)
                    setToolMode('svg')
                  }}
                  className={cn(
                    'h-7 cursor-pointer rounded-xl px-1.5 text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50',
                    isSvgMode
                      ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  活字排版
                </button>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              {toolMode === 'inpaint' ? (
                <div className="flex items-center gap-1.5">
                  <HexColorInsertChip
                    disabled={!source || anyBusy}
                    onInsertHex={(hex) => {
                      if (inpaint.pins.length > 0 && !inpaint.hasVisibleMask) {
                        const targetPin =
                          inpaint.pins.find((p) => p.id === inpaint.activePinId) ??
                          inpaint.pins[inpaint.pins.length - 1]
                        if (targetPin) {
                          inpaint.updatePinNote(
                            targetPin.id,
                            targetPin.note.trim() ? `${targetPin.note.trim()}（${hex}）` : `${hex} 色`
                          )
                          return
                        }
                      }
                      inpaint.setInstruction((prev) =>
                        prev.trim() ? `${prev.trim()}（${hex}）` : `改为 ${hex} 色`
                      )
                    }}
                  />
                  <button
                    type="button"
                    disabled={!source || anyBusy}
                    onClick={() => {
                      playMechanicalSwitch(inpaintTranslateLang ? 0.94 : 1.06)
                      const nextLang = inpaintTranslateLang ? null : 'en'
                      setInpaintTranslateLang(nextLang)
                      if (nextLang && inpaint.arrows.length > 0) {
                        toast.info('图内翻译支持涂抹或图钉标选局部，移位箭头不生效')
                      }
                    }}
                    className={cn(
                      'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition-colors disabled:opacity-45',
                      inpaintTranslateLang
                        ? 'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border/80 bg-secondary/50 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                    )}
                  >
                    <LanguagesIcon className="size-3.5" />
                    <span>{activeTranslateMeta ? `翻译 · ${activeTranslateMeta.label}` : '图内翻译'}</span>
                  </button>
                </div>
              ) : (
                <span className="text-xs font-semibold text-foreground">
                  {isSvgMode
                    ? '文字与版式'
                    : isExpandMode
                      ? '目标画幅'
                      : '超分清晰度'}
                </span>
              )}
              <span className="truncate text-xs text-muted-foreground">
                {isSvgMode
                  ? source
                    ? '有图可留空直接拆活字'
                    : '纯文字直出活字海报'
                  : !source
                    ? '等待选图'
                    : isExpandMode
                      ? `无裁切延展至 ${expandRatio}`
                      : isUpscaleMode
                        ? `${upscale4kTarget?.tier ?? '4K'} 高清细节增强`
                        : activeTranslateMeta
                          ? hasInpaintMarks
                            ? '仅翻译标记区域'
                            : '未标记将翻译整图'
                          : [
                              inpaint.hasVisibleMask ? '涂抹' : '',
                              inpaint.pins.length > 0 ? `${inpaint.pins.length} 个图钉` : '',
                              inpaint.arrows.length > 0 ? `${inpaint.arrows.length} 条移位` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || '涂抹、打图钉或拖移位箭头'}
              </span>
            </div>
          </div>

          {/* 中部内容区：撑开高度，让底部画笔与主按钮自然沉底 */}
          <div className="flex min-h-0 flex-1 flex-col gap-4 pr-0.5 lg:overflow-y-auto">
            {isSvgMode ? (
              <div className="space-y-3.5">
                <Textarea
                  value={svgPrompt}
                  onChange={(e) => setSvgPrompt(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={svgGenerating}
                  placeholder={
                    source
                      ? '选填：留空直接提取原图文字为活字图层；也可填写改字或加标题要求（如：2026改成2027）…'
                      : '描述海报或设定卡的主题与标题文案，例如：时尚杂志封面，主标题「秋日私语」，副标题「2026.12.19」…'
                  }
                  className="resize-none rounded-xl border-border/85 bg-card/85 text-base leading-relaxed sm:text-sm"
                />

                {!source && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {STUDIO_ASPECT_RATIOS.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        disabled={svgGenerating}
                        onClick={() => {
                          playBrassDialTick()
                          setSvgAspectRatio(r.id)
                        }}
                        className={cn(
                          'h-7 cursor-pointer rounded-full border px-2.5 font-mono text-xs transition-colors',
                          svgAspectRatio === r.id
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {r.id}
                      </button>
                    ))}
                  </div>
                )}

                {svgTextEntries.length > 0 && (
                  <div className="space-y-3 border-t border-border/75 pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-foreground">
                        可编辑文字层（{svgTextEntries.length}）
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          patchActiveSvgText({
                            fontSizeScale: 100,
                            fontId: 'inherit',
                            dx: 0,
                            dy: 0,
                          })
                        }
                        className="inline-flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
                      >
                        <RotateCcwIcon className="size-3" />
                        <span>复位当前字</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {svgTextEntries.map((entry, idx) => (
                        <button
                          key={entry.index}
                          type="button"
                          onClick={() => setActiveSvgTextIndex(idx)}
                          className={cn(
                            'max-w-[120px] cursor-pointer truncate rounded-lg border px-2 py-1 text-xs font-medium transition-colors',
                            idx === activeSvgTextIndex
                              ? 'border-[#E5A918] bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                              : 'border-border bg-secondary/50 text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {entry.text || `文字 ${idx + 1}`}
                        </button>
                      ))}
                    </div>

                    {activeSvgEntry && (
                      <div className="space-y-2.5 rounded-xl border border-border/80 bg-secondary/35 p-3">
                        <Input
                          aria-label="当前文字内容"
                          value={activeSvgEntry.text}
                          onChange={(e) => patchActiveSvgText({ text: e.target.value })}
                          className="h-8 rounded-lg text-base sm:text-xs"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <input
                            type="color"
                            value={activeSvgEntry.fill}
                            onChange={(e) =>
                              patchActiveSvgText({ fill: e.target.value.toUpperCase() })
                            }
                            aria-label="自定义文字颜色"
                            className="h-7 w-8 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
                          />
                          {SVG_COLOR_SWATCHES.map((c) => (
                            <button
                              key={c}
                              type="button"
                              onClick={() => patchActiveSvgText({ fill: c })}
                              aria-label={`设为 ${c}`}
                              className={cn(
                                'size-6 cursor-pointer rounded-md border',
                                activeSvgEntry.fill === c
                                  ? 'border-foreground ring-1 ring-foreground/40'
                                  : 'border-black/15 dark:border-white/20'
                              )}
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {SVG_FONT_OPTIONS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => patchActiveSvgText({ fontId: f.id })}
                              className={cn(
                                'h-7 cursor-pointer rounded-lg border px-2 text-xs',
                                activeSvgEntry.fontId === f.id
                                  ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
                              )}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <label className="space-y-1">
                            <span className="flex justify-between text-muted-foreground">
                              <span>字号</span>
                              <span className="font-mono">{activeSvgEntry.fontSizeScale}%</span>
                            </span>
                            <input
                              type="range"
                              min={60}
                              max={180}
                              step={5}
                              value={activeSvgEntry.fontSizeScale}
                              onChange={(e) =>
                                patchActiveSvgText({ fontSizeScale: Number(e.target.value) })
                              }
                              className="w-full accent-[#855B00] dark:accent-[#E5A918]"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="flex justify-between text-muted-foreground">
                              <span>左右</span>
                              <span className="font-mono">{activeSvgEntry.dx}</span>
                            </span>
                            <input
                              type="range"
                              min={-400}
                              max={400}
                              step={4}
                              value={activeSvgEntry.dx}
                              onChange={(e) => patchActiveSvgText({ dx: Number(e.target.value) })}
                              className="w-full accent-[#855B00] dark:accent-[#E5A918]"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="flex justify-between text-muted-foreground">
                              <span>上下</span>
                              <span className="font-mono">{activeSvgEntry.dy}</span>
                            </span>
                            <input
                              type="range"
                              min={-400}
                              max={400}
                              step={4}
                              value={activeSvgEntry.dy}
                              onChange={(e) => patchActiveSvgText({ dy: Number(e.target.value) })}
                              className="w-full accent-[#855B00] dark:accent-[#E5A918]"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : isExpandMode ? (
              <div className="space-y-3.5">
                <div className="grid grid-cols-3 gap-1.5">
                  {STUDIO_ASPECT_RATIOS.map((r) => {
                    const active = expandRatio === r.id
                    return (
                      <button
                        key={r.id}
                        type="button"
                        disabled={anyBusy}
                        onClick={() => {
                          playBrassDialTick()
                          setExpandRatio(r.id)
                        }}
                        className={cn(
                          'flex h-11 cursor-pointer flex-col items-center justify-center rounded-xl border transition-colors disabled:opacity-50',
                          active
                            ? 'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                            : 'border-border/80 bg-secondary/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                        )}
                      >
                        <span className="font-mono text-xs font-bold">{r.id}</span>
                        <span className="text-xs opacity-80">{r.hint}</span>
                      </button>
                    )
                  })}
                </div>
                <Textarea
                  value={expandNote}
                  onChange={(e) => setExpandNote(e.target.value)}
                  rows={3}
                  maxLength={400}
                  disabled={!source || anyBusy}
                  placeholder="选填：描述四周延展的场景细节（如：左右延展落地窗与夕阳海景），留空将自动按原图环境自然补全…"
                  className="resize-none rounded-xl border-border/85 bg-card/85 text-base leading-relaxed sm:text-sm"
                />
              </div>
            ) : isUpscaleMode ? (
              <div className="space-y-3">
                {upscale4kTarget && upscale4kTarget.has4k && upscale4kTarget.has8k && (
                  <div className="grid grid-cols-2 gap-2">
                    {(['4K', '8K'] as const).map((tier) => {
                      const active = upscale4kTarget.tier === tier
                      return (
                        <button
                          key={tier}
                          type="button"
                          disabled={anyBusy}
                          onClick={() => {
                            playBrassDialTick()
                            setUpscaleTier(tier)
                          }}
                          className={cn(
                            'flex h-12 cursor-pointer flex-col items-center justify-center rounded-xl border transition-colors disabled:opacity-50',
                            active
                              ? 'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                              : 'border-border/80 bg-secondary/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                          )}
                        >
                          <span className="font-mono text-sm font-bold">{tier}</span>
                          <span className="text-xs opacity-80">
                            {tier === '8K' ? '巨幅极清放大' : '超清细节增强'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
                <div className="space-y-2 rounded-2xl border border-border/80 bg-secondary/35 p-3.5">
                  <div className="text-xs font-bold text-foreground">
                    {upscale4kTarget?.tier ?? '4K'} 高清超分放大
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    保持原图构图、人物五官、文字与光影不变，重绘增强布料肌理、发丝与材质细节；完成后可拖动滑块前后对比。
                  </p>
                  {upscale4kTarget?.tier === '8K' &&
                    hasLoadedDims &&
                    Math.max(natW, natH) < 2048 && (
                      <p className="rounded-xl border border-[#E5A918]/45 bg-[#E5A918]/10 px-2.5 py-2 text-xs leading-relaxed text-[#855B00] dark:text-[#F5C443]">
                        当前原图尺寸为 {natW}×{natH}，直出 8K 建议先超分到 4K 再继续放大至 8K，成功率更高。
                      </p>
                    )}
                </div>
              </div>
            ) : (
              <>
            {/* 内联图内翻译语言选择器（支持涂抹/图钉翻局部，未标记翻整图） */}
            {inpaintTranslateLang && (
              <div className="shrink-0 space-y-2 rounded-2xl border border-[#E5A918]/45 bg-[#E5A918]/[0.06] p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {hasInpaintMarks ? '局部翻译目标语言' : '整图翻译目标语言'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInpaintTranslateLang(null)}
                    className="cursor-pointer text-muted-foreground hover:text-foreground"
                  >
                    关闭翻译
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {IMAGE_TRANSLATE_LANGUAGES.map((lang) => {
                    const active = inpaintTranslateLang === lang.id
                    return (
                      <button
                        key={lang.id}
                        type="button"
                        disabled={anyBusy}
                        onClick={() => {
                          playBrassDialTick()
                          setInpaintTranslateLang(lang.id)
                        }}
                        className={cn(
                          'h-8 cursor-pointer rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50',
                          active
                            ? 'border-[#E5A918]/75 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                            : 'border-border/80 bg-card/80 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                        )}
                      >
                        {lang.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            {/* 编号图钉列表 */}
            {inpaint.pins.length > 0 && (
              <div className="shrink-0 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>图钉修改点</span>
                  <span className="font-mono tabular-nums">{inpaint.pins.length} / 6</span>
                </div>
                  <div className="space-y-1.5 pr-0.5 lg:max-h-52 lg:overflow-y-auto">
                  {inpaint.pins.map((pin, idx) => {
                    const num = idx + 1
                    const active = inpaint.activePinId === pin.id
                    return (
                      <div
                        key={pin.id}
                        onClick={() => inpaint.setActivePinId(pin.id)}
                        className={cn(
                          'flex items-center gap-2 rounded-xl border px-2 py-1.5 transition-colors',
                          active
                            ? 'border-[#D9381E]/60 bg-[#D9381E]/[0.06]'
                            : 'border-border/80 bg-card/70'
                        )}
                      >
                        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-[#D9381E] font-mono text-xs font-bold text-white">
                          {num}
                        </span>
                        <Input
                          ref={(el) => {
                            pinInputRefs.current[pin.id] = el
                          }}
                          value={pin.note}
                          onChange={(e) => inpaint.updatePinNote(pin.id, e.target.value)}
                          onFocus={() => inpaint.setActivePinId(pin.id)}
                          onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                              e.preventDefault()
                              void handleSubmit()
                            }
                          }}
                          placeholder={`图钉 ${INPAINT_CIRCLED_NUMS[idx] ?? num} 想改成什么…`}
                          className="h-7 flex-1 border-0 bg-transparent px-1 text-base shadow-none focus-visible:ring-0 sm:text-xs"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            inpaint.removePin(pin.id)
                          }}
                          aria-label={`删除图钉 ${num}`}
                          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* 局部修改描述输入框 */}
            <div className="flex min-h-[120px] flex-1 flex-col">
              <Textarea
                value={inpaint.instruction}
                onChange={(e) => inpaint.setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleSubmit()
                  }
                }}
                disabled={!source || isRunning}
                rows={5}
                placeholder={
                  inpaintTranslateLang
                    ? hasInpaintMarks
                      ? '选填：补充局部翻译要求（如：保留品牌名不翻、口语化表达…），留空将直接翻译标记区域'
                      : '选填：补充翻译风格要求，留空将自动翻译整张图；也可先在画布涂抹或打图钉只翻局部'
                    : inpaint.pins.length > 0
                      ? '补充整体光影、材质或细节要求（可选）'
                      : '描述涂抹区域想改成什么，例如：换成黑色皮夹克、去掉背景路人、把发色改为银白…'
                }
                className="min-h-[120px] flex-1 resize-none rounded-xl border-border/85 bg-card/85 text-base leading-relaxed focus:border-[#855B00]/65 sm:text-sm dark:focus:border-[#E5A918]/70"
              />
            </div>
              </>
            )}

            {/* 本次会话的连续改图记录（活字排版模式下隐藏，避免点击步骤无响应） */}
            {!isSvgMode && editSteps.length > 0 && (
              <div className="shrink-0 space-y-2.5 border-t border-border/70 pt-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">本次修改记录</span>
                  <span className="font-mono text-muted-foreground tabular-nums">
                    {editSteps.length} 张
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {editSteps.map((step) => {
                    const selected = activeStep?.id === step.id && stageMode !== 'edit'
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => {
                          playBrassDialTick()
                          setActiveStepId(step.id)
                          setStageMode('result')
                        }}
                        className={cn(
                          'group relative aspect-square cursor-pointer overflow-hidden rounded-xl border bg-secondary/40 transition-[border-color,box-shadow]',
                          selected
                            ? 'border-[#D9381E] ring-2 ring-[#D9381E]/25'
                            : 'border-border/80 hover:border-foreground/40'
                        )}
                        title={step.summary}
                      >
                        <img
                          src={toPrivateThumbUrl(step.resultUrl)}
                          alt={step.summary}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                        {selected && (
                          <span className="absolute top-1.5 right-1.5 inline-flex size-5 items-center justify-center rounded-full bg-[#D9381E] text-white shadow-xs">
                            <CheckIcon className="size-3" />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          {/* 沉底通栏：画笔与清晰度选择 + 唯一朱砂红主按钮 */}
          <div className="mt-auto -mx-4 -mb-4 shrink-0 rounded-b-[22px] border-t border-border/80 bg-card/94 px-4 py-3 backdrop-blur-xl sm:-mx-5 sm:-mb-5 sm:px-5 dark:bg-[#181715]/94">
            <BrushPickerDock
              providers={
                isSvgMode ? svgProviders : isUpscaleMode ? upscale4kProviders : providers
              }
              hideUnsupported
              providersLoaded={providersLoaded}
              activeProviderId={
                isSvgMode
                  ? (svgEngineTarget?.providerId ?? selectedProvider)
                  : isUpscaleMode
                    ? (upscale4kTarget?.providerId ?? selectedProvider)
                    : (activeBrush?.providerId ?? selectedProvider)
              }
              activeProfileId={
                isSvgMode
                  ? (svgEngineTarget?.profileId ?? null)
                  : isUpscaleMode
                    ? (upscale4kTarget?.profileId ?? null)
                    : (activeBrush?.profile.profileId ?? null)
              }
              selectedProfileByProvider={selectedProfileByProvider}
              activeBrushName={
                isSvgMode
                  ? (svgEngineTarget?.displayName ??
                    (providersLoaded ? '暂无可用画笔' : '加载画笔中…'))
                  : isUpscaleMode
                    ? (upscale4kTarget?.displayName ??
                      (providersLoaded ? '暂无超分画笔' : '加载画笔中…'))
                    : (activeBrush?.profile.displayName ??
                      (providersLoaded ? '暂无可用画笔' : '加载画笔中…'))
              }
              activeResolution={
                isSvgMode || isUpscaleMode ? null : (activeBrush?.resolution ?? null)
              }
              resolutionOptions={
                isSvgMode || isUpscaleMode ? undefined : activeBrush?.profile.resolutions
              }
              onSelectResolution={
                !isSvgMode && !isUpscaleMode && activeBrush
                  ? (res) => setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                  : undefined
              }
              onSelectProvider={setSelectedProvider}
              onSelectProfile={(providerId, profileId) => {
                setSelectedProvider(providerId)
                setSelectedProfileForProvider(providerId, profileId)
              }}
              studioMode={isSvgMode ? (source ? 'recipe' : 'prompt') : 'recipe'}
              refCount={
                isSvgMode
                  ? source
                    ? 1
                    : 0
                  : isUpscaleMode || isExpandMode || (Boolean(inpaintTranslateLang) && !hasInpaintMarks)
                    ? 1
                    : 2
              }
              disabled={anyBusy}
              action={
                <ViewfinderButton
                  type="button"
                  tone={isResultLockedInpaint ? 'paper' : 'vermilion'}
                  size="lg"
                  foley="none"
                  disabled={Boolean(user) && !canSubmit}
                  onClick={() => {
                    if (!user) {
                      openAuthModal('login')
                      return
                    }
                    if (isSvgMode) {
                      void handleSubmitSvg()
                    } else if (isUpscaleMode) {
                      void handleSubmitUpscale4k()
                    } else if (isExpandMode) {
                      void handleSubmitExpand()
                    } else {
                      void handleSubmit()
                    }
                  }}
                  className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                >
                  {!user ? (
                    <LogInIcon className="size-4" />
                  ) : anyBusy || inpaint.submitting ? (
                    <LoaderCircleIcon className="size-4 animate-spin" />
                  ) : isSvgMode ? (
                    <TypeIcon className="size-4" />
                  ) : isUpscaleMode ? (
                    <Maximize2Icon className="size-4" />
                  ) : isExpandMode ? (
                    <ExpandIcon className="size-4" />
                  ) : activeTranslateMeta ? (
                    <LanguagesIcon className="size-4" />
                  ) : (
                    <SparklesIcon className="size-4" />
                  )}
                  <KineticRollText text={ctaLabel} />
                </ViewfinderButton>
              }
            />
          </div>
        </aside>
      </div>

      {/* 统一参考图选取弹窗 */}
      <ReferenceSourcePickerDialog
        open={pickerOpen}
        activeTab={pickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        title="选择参考图"
        worksLoginHint={
          isSvgMode
            ? '登录后可从我的作品选图提取活字图层'
            : isExpandMode
              ? '登录后可从我的作品选图进行智能扩图'
              : isUpscaleMode
                ? '登录后可从我的作品选图进行高清超分'
                : '登录后可从我的作品直接选图进行局部修改'
        }
        currentImageUrl={source?.previewUrl ?? null}
        onSelectLocalFile={(file) => {
          setPickerOpen(false)
          loadSourceFromFile(file)
        }}
        onTabChange={setPickerTab}
        onOpenChange={setPickerOpen}
        onSelectImage={({ imageUrl, title }) => {
          setPickerOpen(false)
          loadSourceFromUrl(imageUrl, title)
        }}
        onRequestLogin={() => {
          setPickerOpen(false)
          openAuthModal('login')
        }}
      />

      {/* 成片大图查看器 */}
      <ImageViewer
        open={Boolean(viewerImage)}
        onOpenChange={(open) => {
          if (!open) setViewerImage(null)
        }}
        imageUrl={viewerImage?.url ?? ''}
        title={viewerImage?.title ?? '图片精修成片'}
      />
    </div>
  )
}
