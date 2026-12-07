import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  CheckIcon,
  Columns2Icon,
  DownloadIcon,
  ImageIcon,
  LoaderCircleIcon,
  LogInIcon,
  Maximize2Icon,
  Paintbrush2Icon,
  RotateCcwIcon,
  SparklesIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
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
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  ApiError,
  cancelQueuedGenerationApi,
  fetchGenerationByIdApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { INPAINT_CIRCLED_NUMS } from '@/lib/inpaintCanvas'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import {
  playBrassDialTick,
  playCameraShutter,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioResolution,
} from '../../../shared/studio'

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
  pendingJob?: PendingInpaintJob | null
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
    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      source: safeSource,
      editSteps: safeSteps,
      activeStepId: typeof parsed.activeStepId === 'string' ? parsed.activeStepId : null,
      stageMode: safeSteps.length > 0 ? stageMode : 'edit',
      pendingJob: safePending,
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
}: {
  initialSourceUrl?: string
}) {
  const prefersReduced = useReducedMotion()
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
  const pollTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const resumedJobIdRef = useRef<string | null>(null)

  const initialPendingJob = shouldRestoreSession ? initialSession?.pendingJob ?? null : null
  const [boundInitialSource, setBoundInitialSource] = useState<string | undefined>(initialSourceUrl)
  const [source, setSource] = useState<InpaintSource | null>(() => {
    if (initialSourceUrl) {
      return {
        id: makeId('src'),
        previewUrl: initialSourceUrl,
        title: '参考图',
        uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
      }
    }
    return shouldRestoreSession ? initialSession?.source ?? null : null
  })
  const [dragOver, setDragOver] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('works')
  const [stageMode, setStageMode] = useState<StageViewMode>(() =>
    shouldRestoreSession && initialSession?.stageMode ? initialSession.stageMode : 'edit'
  )

  const [pendingJob, setPendingJob] = useState<PendingInpaintJob | null>(() => initialPendingJob)
  const [isRunning, setIsRunning] = useState(() => Boolean(initialPendingJob))
  const [activeJobId, setActiveJobId] = useState<string | null>(() => initialPendingJob?.jobId ?? null)
  const [isQueued, setIsQueued] = useState(() => Boolean(initialPendingJob?.isQueued))
  const [progressText, setProgressText] = useState(
    () =>
      initialPendingJob?.progressText ||
      (initialPendingJob ? '正在恢复局部改图进度…' : '')
  )
  const [cancelling, setCancelling] = useState(false)

  const [editSteps, setEditSteps] = useState<EditHistoryStep[]>(() =>
    shouldRestoreSession && initialSession?.editSteps ? initialSession.editSteps : []
  )
  const [activeStepId, setActiveStepId] = useState<string | null>(() =>
    shouldRestoreSession ? initialSession?.activeStepId ?? null : null
  )
  const [viewerImage, setViewerImage] = useState<{ url: string; title: string } | null>(null)

  // 刷新/切页保活：防抖持久化非 blob 原图、修改记录与进行中的云端任务 ID
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const persistedUrl =
          source?.uploadedUrl ||
          (source && !source.previewUrl.startsWith('blob:') ? source.previewUrl : null)
        const snapshot: InpaintSessionSnapshot = {
          userId: user?.id ?? restoredUserIdRef.current,
          source:
            source && persistedUrl
              ? {
                  id: source.id,
                  previewUrl: persistedUrl,
                  title: source.title,
                  uploadedUrl: source.uploadedUrl,
                }
              : null,
          editSteps: editSteps.slice(0, 12),
          activeStepId,
          stageMode,
          pendingJob,
        }
        window.sessionStorage.setItem(INPAINT_SESSION_KEY, JSON.stringify(snapshot))
      } catch {
        // ignore storage quota errors
      }
    }, 280)
    return () => window.clearTimeout(timer)
  }, [activeStepId, editSteps, pendingJob, source, stageMode, user?.id])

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
      abortRef.current?.abort()
      abortRef.current = null
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setSource(null)
      setEditSteps([])
      setActiveStepId(null)
      setStageMode('edit')
      setPendingJob(null)
      setIsRunning(false)
      setIsQueued(false)
      setActiveJobId(null)
      setProgressText('')
      try {
        window.sessionStorage.removeItem(INPAINT_SESSION_KEY)
      } catch {
        // ignore
      }
    }
    prevUserIdRef.current = currentId
  }, [bootstrapLoaded, user?.id])

  // 响应路由 ?source= 参数变化（渲染期同步，避免 effect 级联重绘）
  if (initialSourceUrl !== boundInitialSource) {
    setBoundInitialSource(initialSourceUrl)
    if (
      initialSourceUrl &&
      (!initialSourceUrl.startsWith('/api/files/') || Boolean(user)) &&
      source?.previewUrl !== initialSourceUrl &&
      source?.uploadedUrl !== initialSourceUrl
    ) {
      setSource({
        id: makeId('src'),
        previewUrl: initialSourceUrl,
        title: '参考图',
        uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
      })
      setEditSteps([])
      setStageMode('edit')
      setActiveStepId(null)
    }
  }

  const inpaint = useStudioInlineInpaint(
    Boolean(source) && stageMode === 'edit',
    source?.previewUrl ?? null
  )

  const activeStep = useMemo(
    () =>
      (activeStepId ? editSteps.find((s) => s.id === activeStepId) : editSteps[0]) ?? null,
    [activeStepId, editSteps]
  )

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 48),
    [history]
  )

  // 计算兼容参考图编辑的可用画笔与清晰度
  const availableBrushes = useMemo<BrushChoice[]>(() => {
    const out: BrushChoice[] = []
    for (const prov of providers) {
      if (!prov.enabled || !prov.configured) continue
      for (const prof of prov.models) {
        if (!prof.enabled || !prof.configured) continue
        const compat = getProfileModeCompatibility(prof, 'recipe', {
          textFallbackEnabled: false,
          refCount: 2,
        })
        if (!compat.compatible) continue
        const chosenRes =
          selectedResolutionByProfile[prof.profileId] ??
          prof.defaultResolution ??
          prof.resolutions[0]?.resolution ??
          null
        const resValid =
          chosenRes && prof.resolutions.some((r) => r.resolution === chosenRes)
            ? chosenRes
            : prof.defaultResolution ?? prof.resolutions[0]?.resolution ?? null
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

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPolling()
      // 切页时不中断云端生成流，由 sessionStorage 承接任务进度与成图回写
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
    }
  }, [stopPolling])

  const loadSourceFromUrl = useCallback(
    (url: string, title = '参考图', options?: { keepHistory?: boolean }) => {
      if (isRunning) {
        toast.info('当前改图进行中，请完成后再换图')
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
      }
      setStageMode('edit')
      setActiveStepId(null)
      playCameraShutter()
    },
    [isRunning]
  )

  const clearSource = useCallback(() => {
    if (isRunning) {
      toast.info('当前改图进行中，请完成后再清空')
      return
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    setSource(null)
    setEditSteps([])
    setStageMode('edit')
    setActiveStepId(null)
    playBrassDialTick()
  }, [isRunning])

  const loadSourceFromFile = useCallback(
    (file: File) => {
      if (isRunning) {
        toast.info('当前改图进行中，请完成后再换图')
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
      setStageMode('edit')
      setActiveStepId(null)
      playCameraShutter()
    },
    [isRunning]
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
          toast.success('局部修改已完成')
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
      let round = 0
      let consecutiveErrors = 0
      const poll = async () => {
        if (!mountedRef.current) return
        round += 1
        if (round > 90) {
          stopPolling()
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
          if (!mountedRef.current) return
          if (job.status === 'succeeded') {
            finishJobSuccess(job, originUrl, summary)
            return
          }
          if (job.status === 'failed' || job.status === 'cancelled') {
            stopPolling()
            patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
            setPendingJob(null)
            setIsRunning(false)
            setIsQueued(false)
            setActiveJobId(null)
            setProgressText('')
            toast.error(
              job.errorMessage ||
                (job.status === 'cancelled' ? '任务已取消' : '局部改图失败，积分已退回')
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
          if (!mountedRef.current) return
          const isFatal =
            err instanceof ApiError &&
            (err.status === 401 || err.status === 403 || err.status === 404)
          consecutiveErrors += 1
          if (isFatal || consecutiveErrors >= 3) {
            stopPolling()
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

  const handleSubmit = async () => {
    if (isRunning || inpaint.submitting) return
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

    const submitUid = user?.id ?? null
    const payload = await inpaint.buildAndUploadPayload({
      isAuthenticated: Boolean(user),
      onRequireAuth: () => openAuthModal('login'),
      onBeforeUpload: () => {
        if (user && user.role !== 'admin' && user.creditBalance < activeBrush.cost) {
          toast.error(`积分不足，本次局部改图需要 ${activeBrush.cost} 积分`)
          openAccountModal('redeem')
          return false
        }
        return true
      },
      resolveSourceUrl: ensureSourceReadyForServer,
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
    setProgressText('正在提交局部改图任务…')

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
                source: prev.source ?? persistedSourceSnapshot,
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
        source: prev.source ?? persistedSourceSnapshot,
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
      if ((err as Error)?.name === 'AbortError') return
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
              : '局部改图失败，请稍后重试'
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
    patchInpaintSession((prev) => ({ ...prev, pendingJob: null }))
    setPendingJob(null)
    setIsRunning(false)
    setIsQueued(false)
    setActiveJobId(null)
    setProgressText('')
    toast.info('已停止等待，若云端任务已开始稍后可在「我的作品」查看')
  }

  const handleContinueEditFromResult = (resultUrl: string) => {
    loadSourceFromUrl(resultUrl, '二改底图', { keepHistory: true })
  }

  const handleDownloadResult = (url: string, label: string) => {
    const a = document.createElement('a')
    a.href = url
    a.download = downloadFileName(label || '局部改图', url)
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
  }

  const pillTransition = prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP
  const natW = inpaint.imgSize.w
  const natH = inpaint.imgSize.h
  const hasLoadedDims = Boolean(source && natW > 0 && natH > 0 && !inpaint.imgLoadError)
  const canSubmit = Boolean(
    source && !inpaint.imgLoadError && (stageMode !== 'edit' || activeBrush) && !isRunning && !inpaint.submitting
  )

  const ctaLabel = !user
    ? '登录后生成'
    : isRunning || inpaint.submitting
      ? inpaint.submitting
        ? '上传标注…'
        : '生成中…'
      : !source
        ? '请先放入参考图'
        : inpaint.imgLoadError
          ? '原图加载失败'
          : stageMode !== 'edit'
            ? '切回标注态继续改图'
            : !activeBrush
              ? providersLoaded
                ? '暂无可用画笔'
                : '加载画笔中…'
              : activeBrush.cost > 0
                ? `局部改图 · ${activeBrush.cost} 积分`
                : '局部改图'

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
          <EditorialTextEffect text="局部改图" stagger={0.04} />
        </h1>

        {(isRunning || hasLoadedDims) && (
          <div className="flex items-center gap-2 text-xs">
            {isRunning ? (
              <span className="ed-oval-stamp bg-card/85 text-foreground">
                <span
                  aria-hidden="true"
                  className="size-1.5 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none"
                />
                <span>{progressText || '生成中…'}</span>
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
          aria-label="局部改图画布舞台"
          onDragOver={(e) => {
            if (isRunning) return
            e.preventDefault()
            if (!dragOver) setDragOver(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setDragOver(false)
          }}
          onDrop={handleDrop}
          className={cn(
            'atelier-glass relative flex h-[420px] flex-col overflow-hidden rounded-[22px] transition-[border-color,box-shadow] sm:h-[540px] lg:col-span-8 lg:h-[calc(100svh-13.5rem)] lg:min-h-[540px] lg:max-h-[780px]',
            dragOver && 'ring-2 ring-[#E5A918]'
          )}
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 z-10 h-[1.5px]"
          />
          <ReferenceSourceBar
            hasSource={Boolean(source)}
            disabled={isRunning}
            clearTitle={isRunning ? '改图进行中暂不可清空' : '清空'}
            onPickLocal={() => fileInputRef.current?.click()}
            onOpenPicker={() => {
              setPickerTab(user ? 'works' : 'gallery')
              setPickerOpen(true)
            }}
            onClearSource={clearSource}
          />
          {!source ? (
            /* 统一暖纸取景底垫 + 空态双入口 */
            <div
              className="relative flex flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 dark:bg-[#161513]/85"
              style={{
                backgroundImage:
                  'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.08) 0%, transparent 74%)',
              }}
            >
              <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-3 border-t-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-3 border-t-2 border-r-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-3 border-b-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
              <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-3 border-r-2 border-b-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
              <ReferenceEmptyDropzone
                title="放入参考图开始局部修改"
                icon={Paintbrush2Icon}
                disabled={isRunning}
                onPickLocal={() => fileInputRef.current?.click()}
                onOpenPicker={() => {
                  setPickerTab(user ? 'works' : 'gallery')
                  setPickerOpen(true)
                }}
              />
            </div>
          ) : stageMode === 'edit' ? (
            /* 编辑模式：顶部内嵌工具条 + 1:1 原地标注画布 */
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2.5">
                <StudioInlineInpaintToolbar inpaint={inpaint} embedded />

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

              <div className="relative flex min-h-0 flex-1 items-center justify-center p-3 sm:p-4">
                <StudioInlineInpaintCanvas
                  imageUrl={source.previewUrl}
                  inpaint={inpaint}
                  onFocusPinInput={(pinId) => {
                    window.setTimeout(() => {
                      pinInputRefs.current[pinId]?.focus()
                    }, 30)
                  }}
                />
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
                    <span>回到标注</span>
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
                    size="icon"
                    variant="outline"
                    onClick={() =>
                      setViewerImage({
                        url: activeStep.resultUrl,
                        title: activeStep.summary || '局部改图',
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

              <div className="relative flex min-h-0 flex-1 items-center justify-center p-3 sm:p-4">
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
                    viewportClassName="h-full min-h-[220px] w-full max-h-[660px] sm:min-h-[360px]"
                    className="h-full w-full"
                  />
                ) : (
                  <motion.img
                    key={activeStep.id}
                    src={activeStep.resultUrl}
                    alt={activeStep.summary}
                    initial={prefersReduced ? false : { opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
                    onClick={() =>
                      setViewerImage({
                        url: activeStep.resultUrl,
                        title: activeStep.summary || '局部改图',
                      })
                    }
                    className="max-h-full max-w-full cursor-zoom-in rounded-2xl object-contain shadow-sm"
                  />
                )}
              </div>
            </div>
          ) : null}

          {/* 生成进行中的柔和遮罩 */}
          <AnimatePresence>
            {isRunning && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-background/72 backdrop-blur-sm"
              >
                <div className="flex size-12 items-center justify-center rounded-2xl border border-border/80 bg-card shadow-sm">
                  <LoaderCircleIcon className="size-6 animate-spin text-[#D9381E]" />
                </div>
                <p className="text-sm font-semibold text-foreground">
                  {progressText || '正在绘制局部修改…'}
                </p>
                {isQueued && activeJobId ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={cancelling}
                    onClick={() => void handleCancelQueued()}
                    className="mt-1 h-8.5 rounded-full px-3.5 text-xs"
                  >
                    {cancelling ? '取消中…' : '取消排队'}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleStopWaiting}
                    className="mt-1 h-8.5 rounded-full px-3.5 text-xs"
                  >
                    停止等待
                  </Button>
                )}
              </motion.div>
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
          {/* 区块头：左标题，右标注状态 */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 pb-3">
            <h2 className="text-sm font-semibold text-foreground">修改说明</h2>
            <span className="text-xs text-muted-foreground">
              {!source
                ? '等待选图'
                : inpaint.pins.length > 0 && inpaint.hasVisibleMask
                  ? `涂抹 + ${inpaint.pins.length} 个图钉`
                  : inpaint.pins.length > 0
                    ? `已放 ${inpaint.pins.length} 个图钉`
                    : inpaint.hasVisibleMask
                      ? '已涂抹区域'
                      : '请在左图涂抹或打图钉'}
            </span>
          </div>

          {/* 中部内容区：撑开高度，让底部画笔与主按钮自然沉底 */}
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-0.5">
            {/* 编号图钉列表 */}
            {inpaint.pins.length > 0 && (
              <div className="shrink-0 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>图钉修改点</span>
                  <span className="font-mono tabular-nums">{inpaint.pins.length} / 6</span>
                </div>
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-0.5">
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
                  inpaint.pins.length > 0
                    ? '补充整体光影、材质或细节要求（可选）'
                    : '描述涂抹区域想改成什么，例如：换成黑色皮夹克、去掉背景路人、把发色改为银白…'
                }
                className="min-h-[120px] flex-1 resize-none rounded-xl border-border/85 bg-card/85 text-base leading-relaxed focus:border-[#E5A918]/70 sm:text-sm"
              />
            </div>

            {/* 本次会话的连续改图记录 */}
            {editSteps.length > 0 && (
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
                          src={step.resultUrl}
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
              providers={providers}
              providersLoaded={providersLoaded}
              activeProviderId={activeBrush?.providerId ?? selectedProvider}
              activeProfileId={activeBrush?.profile.profileId ?? null}
              selectedProfileByProvider={selectedProfileByProvider}
              activeBrushName={
                activeBrush?.profile.displayName ??
                (providersLoaded ? '暂无可用画笔' : '加载画笔中…')
              }
              activeResolution={activeBrush?.resolution ?? null}
              resolutionOptions={activeBrush?.profile.resolutions}
              onSelectResolution={
                activeBrush
                  ? (res) => setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                  : undefined
              }
              onSelectProvider={setSelectedProvider}
              onSelectProfile={(providerId, profileId) => {
                setSelectedProvider(providerId)
                setSelectedProfileForProvider(providerId, profileId)
              }}
              studioMode="recipe"
              refCount={2}
              disabled={isRunning}
              action={
                <ViewfinderButton
                  type="button"
                  tone="vermilion"
                  size="lg"
                  foley="none"
                  disabled={Boolean(user) && !canSubmit}
                  onClick={() => {
                    if (!user) {
                      openAuthModal('login')
                      return
                    }
                    void handleSubmit()
                  }}
                  className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                >
                  {!user ? (
                    <LogInIcon className="size-4" />
                  ) : isRunning || inpaint.submitting ? (
                    <LoaderCircleIcon className="size-4 animate-spin" />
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
        worksLoginHint="登录后可从我的作品直接选图进行局部修改"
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
        title={viewerImage?.title ?? '局部改图成片'}
      />
    </div>
  )
}
