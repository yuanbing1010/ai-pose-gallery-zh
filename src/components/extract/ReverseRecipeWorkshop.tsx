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
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  ClockIcon,
  Columns2Icon,
  DownloadIcon,
  FolderHeartIcon,
  LoaderCircleIcon,
  PencilIcon,
  RotateCcwIcon,
  ScissorsIcon,
  Trash2Icon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import {
  EXTRACT_CHANNEL_SPECS,
  ExtractLightTableConsole,
  type ExtractChannelSpec,
  type ExtractKind,
} from '@/components/extract/ExtractLightTableConsole'
import {
  ExtractSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/extract/ExtractSourcePickerDialog'
import {
  EditorialInkAnnotation,
  EditorialTextEffect,
  VariableProximityText,
} from '@/components/motion/SignatureBlocks'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { DarkroomDotMatrixField } from '@/components/motion/TactileMotion'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  createUserAssetApi,
  deleteUserAssetApi,
  fetchGenerationByIdApi,
  fetchUserAssetsApi,
  nameExtractedAssetsApi,
  startGenerationStreamApi,
  updateUserAssetApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, uploadedReferences } from '@/lib/recipeImages'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  mergeGenerationQueueConfig,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioResolution,
  type UserAssetDimension,
  type UserAssetDTO,
} from '../../../shared/studio'

const BASE_VAULT_TABS: ReadonlyArray<{ id: 'all' | ExtractKind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'pose', label: '姿势' },
  { id: 'costume', label: '服装' },
  { id: 'portrait', label: '人像' },
  { id: 'scene', label: '场景' },
]

const DIM_LABEL: Record<UserAssetDimension, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
  scene: '场景',
  prop: '单品',
  style: '画风',
  camera: '镜头',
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
  progressText?: string
  resultUrl?: string
  resultR2Key?: string
  jobId?: string
  errorMessage?: string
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
  /^(?:img|dsc|dcim|pxl|photo|image|pic|picture|screenshot|screen_shot|capture|clipboard|reference|untitled|file|upload|temp|tmp|wechat|wx|mmexport|qq|b612|snapseed|meitu)[\s_\-\d]*$/i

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

function readImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve({ width: img.naturalWidth || 1024, height: img.naturalHeight || 1024 })
    img.onerror = () => resolve({ width: 1024, height: 1024 })
    img.src = url
  })
}

export function ReverseRecipeWorkshop() {
  const navigate = useNavigate()
  const prefersReduced = useReducedMotion()
  const {
    user,
    platform,
    providers,
    providersLoaded,
    selectedProvider,
    selectedProfileByProvider,
    selectedResolutionByProfile,
    setSelectedProvider,
    setSelectedProfileForProvider,
    history,
    openAuthModal,
    openAccountModal,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
    setActiveCustomStyleCard,
    refreshBootstrap,
  } = useStudio()

  const [workspaceTab, setWorkspaceTab] = useState<'workbench' | 'vault'>('workbench')
  const [source, setSource] = useState<SourceImageDraft | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [selectedChannels, setSelectedChannels] = useState<Record<ExtractKind, boolean>>({
    pose: true,
    costume: true,
    portrait: false,
    scene: false,
  })
  const [presetByChannel, setPresetByChannel] = useState<Record<ExtractKind, string>>({
    pose: 'pose-mannequin',
    costume: 'costume-mannequin',
    portrait: 'portrait-clean',
    scene: 'scene-clean',
  })
  const [channelStates, setChannelStates] = useState<Record<ExtractKind, ChannelRunState>>(
    createIdleChannelStates
  )

  const [inspectKind, setInspectKind] = useState<ExtractKind | null>(null)
  const [inspectStep, setInspectStep] = useState<'compare' | 'save'>('compare')

  // 素材夹状态
  const [vaultAssets, setVaultAssets] = useState<UserAssetDTO[]>([])
  const [vaultLoadedUserId, setVaultLoadedUserId] = useState<string | null>(null)
  const [vaultTab, setVaultTab] = useState<'all' | ExtractKind>('all')
  const [renamingAssetId, setRenamingAssetId] = useState<string | null>(null)
  const [renamingValue, setRenamingValue] = useState('')

  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('gallery')
  const [selectedBrushKey, setSelectedBrushKey] = useState<string>('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const controllersRef = useRef<Partial<Record<ExtractKind, AbortController>>>({})
  const objectUrlRef = useRef<string | null>(null)
  const activeSourceKeyRef = useRef<string | null>(null)
  const suggestedTitlesRef = useRef<{
    r2Key: string | null
    titles: Partial<Record<ExtractKind, string>>
  }>({ r2Key: null, titles: {} })
  const userEditedTitlesRef = useRef<Partial<Record<ExtractKind, boolean>>>({})
  const savedAssetIdsRef = useRef<Partial<Record<ExtractKind, string>>>({})

  const vaultLoading = Boolean(user && vaultLoadedUserId !== user.id)

  // 读取平台用户并发上限，前端滑动窗口与之保持一致，避免本地抢占排队位
  const maxBatchConcurrency = useMemo(() => {
    const qCfg = mergeGenerationQueueConfig(platform.queueConfig)
    return Math.max(1, qCfg.maxUserConcurrency)
  }, [platform.queueConfig])

  useEffect(() => {
    const controllers = controllersRef.current
    return () => {
      for (const ctrl of Object.values(controllers)) {
        ctrl?.abort()
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!user) return
    let alive = true
    fetchUserAssetsApi()
      .then((res) => {
        if (alive) {
          setVaultAssets(res.assets)
          setVaultLoadedUserId(user.id)
        }
      })
      .catch(() => {
        if (alive) setVaultLoadedUserId(user.id)
      })
    return () => {
      alive = false
    }
  }, [user])

  const availableBrushes = useMemo<BrushChoice[]>(() => {
    const out: BrushChoice[] = []
    for (const prov of providers) {
      if (!prov.enabled || !prov.configured) continue
      for (const prof of prov.models) {
        if (!prof.enabled || !prof.configured) continue
        const compat = getProfileModeCompatibility(prof, 'recipe', { textFallbackEnabled: false })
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
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 16),
    [history]
  )

  const resetForNewSource = useCallback(() => {
    activeSourceKeyRef.current = null
    suggestedTitlesRef.current = { r2Key: null, titles: {} }
    userEditedTitlesRef.current = {}
    savedAssetIdsRef.current = {}
    setChannelStates(createIdleChannelStates())
    setInspectKind(null)
  }, [])

  const applyLocalFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        toast.error('请上传 PNG / JPG / WebP 等图片文件')
        return
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error('单张原型图请控制在 15 MB 以内')
        return
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
      }
      const previewUrl = URL.createObjectURL(file)
      objectUrlRef.current = previewUrl
      const dims = await readImageDimensions(previewUrl)
      setSource({
        previewUrl,
        file,
        filename: file.name || 'reference.png',
        sourceBadge: '本地上传',
        width: dims.width,
        height: dims.height,
      })
      resetForNewSource()
      playCameraShutter()
    },
    [resetForNewSource]
  )

  const applyPlatformImageAsSource = useCallback(
    async ({
      imageUrl,
      title,
      sourceKind,
    }: {
      imageUrl: string
      title: string
      sourceKind: 'gallery' | 'works'
    }) => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      const r2Key = imageUrl.startsWith('/api/files/') ? imageUrl.slice('/api/files/'.length) : undefined
      const dims = await readImageDimensions(imageUrl)
      setSource({
        previewUrl: imageUrl,
        uploadedUrl: r2Key ? imageUrl : undefined,
        r2Key,
        filename: `${title.slice(0, 24) || (sourceKind === 'gallery' ? 'gallery-work' : 'cloud-work')}.png`,
        sourceBadge: sourceKind === 'gallery' ? '来自画廊' : '来自作品集',
        width: dims.width,
        height: dims.height,
      })
      resetForNewSource()
      playCameraShutter()
    },
    [resetForNewSource]
  )

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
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
      setSelectedProvider(providerId)
      const preferredProfileId = selectedProfileByProvider[providerId]
      const matchingBrush =
        (preferredProfileId
          ? availableBrushes.find(
              (b) => b.providerId === providerId && b.profile.profileId === preferredProfileId
            )
          : null) ?? availableBrushes.find((b) => b.providerId === providerId)
      if (matchingBrush) {
        setSelectedBrushKey(matchingBrush.key)
      } else {
        toast.info('该分组暂无支持拆图的画笔，已保持当前可用画笔')
      }
    },
    [availableBrushes, selectedProfileByProvider, setSelectedProvider]
  )

  const handleSelectBrushProfile = useCallback(
    (providerId: ImageProviderId, profileId: string) => {
      setSelectedProvider(providerId)
      setSelectedProfileForProvider(providerId, profileId)
      const hit = availableBrushes.find(
        (b) => b.providerId === providerId && b.profile.profileId === profileId
      )
      if (hit) {
        setSelectedBrushKey(hit.key)
      } else {
        toast.info('该画笔仅支持纯文生图，请选择支持图生图的画笔')
      }
    },
    [availableBrushes, setSelectedProfileForProvider, setSelectedProvider]
  )

  const activeChannelList = useMemo(
    () => EXTRACT_CHANNEL_SPECS.filter((ch) => selectedChannels[ch.id]),
    [selectedChannels]
  )

  const isAnyRunning = Object.values(channelStates).some(
    (st) =>
      st.status === 'waiting' ||
      st.status === 'uploading' ||
      st.status === 'queued' ||
      st.status === 'generating'
  )

  const extractedReadyCount = Object.values(channelStates).filter(
    (st) => st.status === 'succeeded' && Boolean(st.resultUrl)
  ).length

  const activeResultChannels = EXTRACT_CHANNEL_SPECS.filter(
    (ch) => channelStates[ch.id].status !== 'idle'
  )
  const hasAnyExtractActivity = activeResultChannels.length > 0
  const totalCost = activeBrush ? activeBrush.cost * activeChannelList.length : 0

  const ensureSourceUploaded = async (): Promise<{ url: string; r2Key?: string }> => {
    if (!source) throw new Error('请先放入一张原型图')
    if (source.uploadedUrl && source.r2Key) {
      return { url: source.uploadedUrl, r2Key: source.r2Key }
    }
    let fileToUpload: Blob | File | undefined = source.file
    if (!fileToUpload) {
      const resp = await fetch(source.previewUrl)
      if (!resp.ok) {
        throw new Error('读取原型图失败，请重新选图或改用本地上传')
      }
      fileToUpload = await resp.blob()
    }
    const uploaded = await uploadReferenceFileApi({
      file: fileToUpload,
      filename: source.filename,
      purpose: 'extra',
      width: source.width,
      height: source.height,
    })
    setSource((prev) =>
      prev ? { ...prev, uploadedUrl: uploaded.url, r2Key: uploaded.r2Key } : prev
    )
    return { url: uploaded.url, r2Key: uploaded.r2Key }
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
          })
          .catch(() => {
            // 同步名称失败不影响主流程
          })
      }
    } catch {
      // 视觉命名失败时自动保留干净的兜底名称
    }
  }, [])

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
          }
        }
      } catch {
        // 自动归档失败时保持可手动点「存素材夹」兜底
      }
    },
    []
  )

  const runSingleChannel = async (
    channel: ExtractChannelSpec,
    uploadedRef: { url: string; r2Key?: string },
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
    const aspectRatio: '3:4' | '4:3' = channel.id === 'scene' ? '4:3' : '3:4'

    setChannelStates((prev) => ({
      ...prev,
      [channel.id]: {
        status: 'generating',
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
          userPrompt: preset.instruction,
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
                name: '原型图',
              },
            ],
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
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
        setChannelStates((prev) => ({
          ...prev,
          [channel.id]: {
            ...prev[channel.id],
            status: 'queued',
            jobId: queuedJobId,
            progressText: `云端排队中（前方 ${Math.max(0, res.queueInfo.aheadCount)} 项）…`,
          },
        }))

        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted) return
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted) return
          const polled = await fetchGenerationByIdApi(queuedJobId)
          if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
            const resultR2Key = polled.job.imageUrl.startsWith('/api/files/')
              ? polled.job.imageUrl.slice('/api/files/'.length)
              : undefined
            const resolvedTitle = resolvePreferredTitle(channel.id, uploadedRef.r2Key)
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                status: 'succeeded',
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
            void archiveExtractedResultToVault({
              channel: channel.id,
              preset,
              resultUrl: polled.job.imageUrl,
              resultR2Key,
              sourceR2Key: uploadedRef.r2Key,
              jobId: polled.job.id,
              title: resolvedTitle,
            })
            return
          }
          if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
            setChannelStates((prev) => ({
              ...prev,
              [channel.id]: {
                status: 'failed',
                errorMessage: polled.job.errorMessage || '拆解失败，积分已自动退还',
              },
            }))
            void refreshBootstrap()
            return
          }
        }
      }
    } catch (err) {
      if (controller.signal.aborted) return
      setChannelStates((prev) => ({
        ...prev,
        [channel.id]: {
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : '拆解失败，积分已自动退还',
        },
      }))
      void refreshBootstrap()
    }
  }

  // 滑动窗口并发池：严格遵守后台用户并发上限（最多同时跑 2 项），其余本地温和接力，避免自己排自己队或触发 429
  const handleExtractSelected = async (onlyChannel?: ExtractKind) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.error('请先上传本地图，或从画廊、作品集选一张原型图')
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
    const neededCredits = activeBrush.cost * targets.length
    if (user.creditBalance < neededCredits) {
      toast.error(`积分不足：本次需要 ${neededCredits} 积分，当前剩余 ${user.creditBalance} 积分`)
      openAccountModal('redeem')
      return
    }

    playCameraShutter()
    for (let i = 0; i < targets.length; i++) {
      const ch = targets[i]!
      const inFirstWave = i < maxBatchConcurrency
      setChannelStates((prev) => ({
        ...prev,
        [ch.id]: {
          ...prev[ch.id],
          status: inFirstWave ? 'uploading' : 'waiting',
          progressText: inFirstWave ? '准备原型图中…' : '等待前项完成自动接力…',
        },
      }))
    }

    let uploadedRef: { url: string; r2Key?: string }
    try {
      uploadedRef = await ensureSourceUploaded()
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传原型图失败'
      toast.error(msg)
      for (const ch of targets) {
        setChannelStates((prev) => ({
          ...prev,
          [ch.id]: { status: 'failed', errorMessage: msg },
        }))
      }
      return
    }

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
      while (cursor < targets.length) {
        const nextIdx = cursor
        cursor += 1
        const ch = targets[nextIdx]!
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
    if (!st.resultUrl || st.saving) return
    const spec = EXTRACT_CHANNEL_SPECS.find((c) => c.id === channelId)!
    const preset = spec.presets.find((p) => p.id === presetByChannel[channelId]) ?? spec.presets[0]!
    const cleanTitle = (st.saveTitle || resolvePreferredTitle(channelId, source?.r2Key)).trim()
    if (!cleanTitle) {
      toast.error('请先给这份素材起个名字')
      return
    }
    setChannelStates((prev) => ({
      ...prev,
      [channelId]: { ...prev[channelId], saving: true },
    }))
    try {
      if (st.savedAssetId) {
        const updated = await updateUserAssetApi(st.savedAssetId, { title: cleanTitle })
        setChannelStates((prev) => ({
          ...prev,
          [channelId]: { ...prev[channelId], saving: false },
        }))
        if (updated.asset) {
          setVaultAssets((prev) =>
            prev.map((a) => (a.id === updated.asset!.id ? updated.asset! : a))
          )
        }
        playInkStamp()
        toast.success(`已更新素材名称：「${cleanTitle}」`)
        return
      }
      const res = await createUserAssetApi({
        dimension: channelId,
        assetFormat: 'image',
        subType: preset.id,
        title: cleanTitle,
        r2Key: st.resultR2Key,
        imageUrl: st.resultUrl,
        tags: [preset.label],
        sourceJobId: st.jobId ?? null,
      })
      setChannelStates((prev) => ({
        ...prev,
        [channelId]: { ...prev[channelId], saving: false, savedAssetId: res.asset.id },
      }))
      setVaultAssets((prev) =>
        prev.some((a) => a.id === res.asset.id) ? prev : [res.asset, ...prev]
      )
      playInkStamp()
      toast.success(`已存入素材夹：「${cleanTitle}」`)
    } catch (err) {
      setChannelStates((prev) => ({
        ...prev,
        [channelId]: { ...prev[channelId], saving: false },
      }))
      toast.error(err instanceof Error ? err.message : '收藏失败')
    }
  }

  const injectChannelToStudio = (channelId: ExtractKind, goNow = false) => {
    const st = channelStates[channelId]
    if (!st.resultUrl) return
    const spec = EXTRACT_CHANNEL_SPECS.find((c) => c.id === channelId)!
    const label = (st.saveTitle || resolvePreferredTitle(channelId, source?.r2Key)).trim()
    if (channelId === 'scene') {
      addExtraImage({
        name: `${spec.label}：${label}`,
        url: st.resultUrl,
        r2Key: st.resultR2Key,
      })
    } else {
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
    toast.success(`已将「${label}」放入创作台`)
    if (goNow) {
      setInspectKind(null)
      void navigate({ to: '/studio' })
    }
  }

  const handleSendAllToStudio = () => {
    let count = 0
    for (const ch of EXTRACT_CHANNEL_SPECS) {
      const st = channelStates[ch.id]
      if (st.status === 'succeeded' && st.resultUrl) {
        const label = (st.saveTitle || resolvePreferredTitle(ch.id, source?.r2Key)).trim()
        if (ch.id === 'scene') {
          addExtraImage({ name: `${ch.label}：${label}`, url: st.resultUrl, r2Key: st.resultR2Key })
        } else {
          const refs = uploadedReferences(label, st.resultUrl, 1024, 1365, 0, st.resultR2Key)
          if (ch.id === 'pose') setPose(refs.pose)
          else if (ch.id === 'costume') setCostume(refs.costume)
          else setPortrait(refs.portrait)
        }
        count += 1
      }
    }
    if (count > 0) {
      playInkStamp()
      toast.success(`已将 ${count} 项素材送入创作台`)
      void navigate({ to: '/studio' })
    }
  }

  const applyVaultAssetToStudio = (asset: UserAssetDTO) => {
    if (asset.dimension === 'style') {
      setActiveCustomStyleCard({
        id: asset.id,
        title: asset.title,
        tags: asset.tags,
        palette: asset.palette,
        previewUrl: asset.imageUrl ?? null,
        promptPayload: asset.promptPayload,
      })
    } else if (asset.imageUrl) {
      if (asset.dimension === 'scene' || asset.dimension === 'prop') {
        addExtraImage({
          name: `${DIM_LABEL[asset.dimension]}：${asset.title}`,
          url: asset.imageUrl,
          r2Key: asset.r2Key ?? undefined,
        })
      } else {
        const refs = uploadedReferences(
          asset.title,
          asset.imageUrl,
          1024,
          1365,
          0,
          asset.r2Key ?? undefined
        )
        if (asset.dimension === 'pose') setPose(refs.pose)
        else if (asset.dimension === 'costume') setCostume(refs.costume)
        else setPortrait(refs.portrait)
      }
    }
    playInkStamp()
    toast.success(`已选中${DIM_LABEL[asset.dimension]}「${asset.title}」`)
    void navigate({ to: '/studio' })
  }

  const handleConfirmRename = async (assetId: string) => {
    const clean = renamingValue.trim()
    if (!clean) {
      setRenamingAssetId(null)
      return
    }
    try {
      const res = await updateUserAssetApi(assetId, { title: clean })
      if (res.asset) {
        setVaultAssets((prev) => prev.map((a) => (a.id === assetId ? res.asset! : a)))
      }
      toast.success('已更新名称')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '改名失败')
    } finally {
      setRenamingAssetId(null)
    }
  }

  const handleDeleteVaultAsset = async (asset: UserAssetDTO) => {
    try {
      await deleteUserAssetApi(asset.id)
      setVaultAssets((prev) => prev.filter((a) => a.id !== asset.id))
      toast.success(`已移出素材夹：「${asset.title}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  const visibleVaultAssets = useMemo(() => {
    const base = user ? vaultAssets.filter((a) => a.dimension !== 'camera') : []
    if (vaultTab === 'all') return base
    return base.filter((a) => a.dimension === vaultTab)
  }, [user, vaultAssets, vaultTab])

  const vaultCountByDim = useMemo(() => {
    const base = user ? vaultAssets.filter((a) => a.dimension !== 'camera') : []
    const counts: Record<string, number> = { all: base.length }
    for (const a of base) {
      counts[a.dimension] = (counts[a.dimension] || 0) + 1
    }
    return counts
  }, [user, vaultAssets])

  const inspectSpec = inspectKind
    ? EXTRACT_CHANNEL_SPECS.find((c) => c.id === inspectKind) ?? null
    : null
  const inspectState = inspectKind ? channelStates[inspectKind] : null

  const activeBrushProviderId = activeBrush?.providerId ?? selectedProvider
  const activeBrushProfileId =
    activeBrush?.profile.profileId ?? selectedProfileByProvider[activeBrushProviderId] ?? null
  const activeBrushName = activeBrush?.profile.displayName || '选择拆图画笔'

  // 按本次激活结果数动态选择最均衡的全宽列数（彻底消灭原 5:7 双栏左侧大片空白）
  const resultGridClass =
    activeResultChannels.length === 1
      ? 'grid-cols-1 max-w-md'
      : activeResultChannels.length === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : activeResultChannels.length === 3
          ? 'grid-cols-1 sm:grid-cols-3'
          : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'

  return (
    <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-5 px-4 pt-5 pb-16 sm:px-6 lg:px-8">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部美术馆展签工作台头：东方画册宋体大字 + 可变字重眉标 + 右双签（拆图台 | 素材夹） */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/75 pb-5">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="ed-oval-stamp text-foreground/85">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[#D9381E]" />
              <span>ATELIER · DECOMPOSE</span>
            </span>
            <VariableProximityText
              text="OPTICAL REVERSE LIGHT-TABLE"
              fromWeight={450}
              toWeight={820}
              className="text-xs tracking-[0.08em] text-muted-foreground"
            />
            {(isAnyRunning || extractedReadyCount > 0) && (
              <span className="ed-oval-stamp bg-card/85 text-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    isAnyRunning ? 'animate-pulse bg-[#E5A918]' : 'bg-[#19857B]'
                  )}
                />
                <span>
                  {isAnyRunning
                    ? `拆图中 · 已出 ${extractedReadyCount}/${activeResultChannels.length}`
                    : `已完成 ${extractedReadyCount} 项`}
                </span>
              </span>
            )}
          </div>
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            <EditorialTextEffect text="灵感拆图" stagger={0.04} />
          </h1>
          <p className="ed-editorial-prose max-w-2xl text-xs text-muted-foreground sm:text-sm">
            从本地、灵感画廊或作品集选一张原型图，一键拆解出可复用的
            <EditorialInkAnnotation variant="kinpaku-mark" className="mx-1 text-foreground">
              姿势、服装、人像与场景
            </EditorialInkAnnotation>
            标本。
          </p>
        </div>

        <div
          role="tablist"
          aria-label="灵感拆图视图切换"
          className="inline-flex h-9.5 shrink-0 items-center rounded-full border border-border/85 bg-card/80 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'workbench'}
            onClick={() => {
              playBrassDialTick()
              setWorkspaceTab('workbench')
            }}
            className={cn(
              'inline-flex h-full cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
              workspaceTab === 'workbench'
                ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <ScissorsIcon className="size-3.5" />
            <span>拆图台</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'vault'}
            onClick={() => {
              playBrassDialTick()
              setWorkspaceTab('vault')
            }}
            className={cn(
              'inline-flex h-full cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
              workspaceTab === 'vault'
                ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <FolderHeartIcon className="size-3.5 text-[#D9381E]" />
            <span>素材夹</span>
            {user && vaultAssets.length > 0 && (
              <span className="font-mono text-xs tabular-nums opacity-80">
                {vaultAssets.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {workspaceTab === 'workbench' ? (
        <div className="flex flex-col gap-6">
          {/* 上层：左右严格等高 12 列光学分色暗房台 */}
          <ExtractLightTableConsole
            sourcePreviewUrl={source?.previewUrl ?? null}
            sourceBadge={source?.sourceBadge}
            dragOver={dragOver}
            selectedChannels={selectedChannels}
            presetByChannel={presetByChannel}
            isAnyRunning={isAnyRunning}
            isLoggedIn={Boolean(user)}
            totalCost={totalCost}
            maxBatchConcurrency={maxBatchConcurrency}
            providers={providers}
            providersLoaded={providersLoaded}
            activeProviderId={activeBrushProviderId}
            activeProfileId={activeBrushProfileId}
            selectedProfileByProvider={selectedProfileByProvider}
            activeBrushName={activeBrushName}
            hasAvailableBrush={availableBrushes.length > 0}
            recentWorksCount={recentSucceededWorks.length}
            onOpenGalleryPicker={() => {
              setSourcePickerTab('gallery')
              setSourcePickerOpen(true)
            }}
            onOpenWorksPicker={() => {
              setSourcePickerTab('works')
              setSourcePickerOpen(true)
            }}
            onDragOverChange={setDragOver}
            onDropFile={handleDrop}
            onPickFile={() => fileInputRef.current?.click()}
            onClearSource={() => {
              setSource(null)
              resetForNewSource()
            }}
            onZoomSource={() => source && setZoomUrl(source.previewUrl)}
            onToggleChannel={(kind) =>
              setSelectedChannels((prev) => ({ ...prev, [kind]: !prev[kind] }))
            }
            onSelectPreset={(kind, presetId) =>
              setPresetByChannel((prev) => ({ ...prev, [kind]: presetId }))
            }
            onSelectProvider={handleSelectBrushProvider}
            onSelectProfile={handleSelectBrushProfile}
            onStartExtract={() => void handleExtractSelected()}
          />

          {/* 下层：全宽 12 列暗房印相成品展台（多维度并行拆解时满幅展开，零左侧大片空白） */}
          {hasAnyExtractActivity && (
            <section className="space-y-4 border-t border-border/75 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-[#E5A918]" />
                  <h2 className="ed-display-serif text-xl text-foreground sm:text-2xl">
                    拆图结果
                  </h2>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {extractedReadyCount} / {activeResultChannels.length}
                  </span>
                </div>

                {extractedReadyCount > 0 ? (
                  <button
                    type="button"
                    onClick={handleSendAllToStudio}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-bold text-background transition-colors hover:opacity-90 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
                  >
                    <span>全部去创作台（{extractedReadyCount} 项）</span>
                    <ArrowRightIcon className="size-3.5" />
                  </button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    完成后可拉帘对比原型图、存素材夹或一键送入创作台
                  </span>
                )}
              </div>

              <div className={cn('grid gap-4', resultGridClass)}>
                {activeResultChannels.map((ch) => {
                  const st = channelStates[ch.id]
                  const preset =
                    ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
                  const Icon = ch.icon
                  const isBusy =
                    st.status === 'uploading' || st.status === 'queued' || st.status === 'generating'
                  const isWaiting = st.status === 'waiting'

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
                          <span className="font-mono text-xs text-muted-foreground">{ch.code}</span>
                          <Icon style={{ color: ch.ledHex }} className="size-4 shrink-0" />
                          <span className="text-sm font-bold text-foreground">{ch.label}</span>
                        </div>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {preset.label}
                        </span>
                      </div>

                      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-[#16161B] p-3.5 text-[#F5F1E8]">
                        <DarkroomDotMatrixField
                          active={isBusy}
                          mode={st.status === 'queued' ? 'ripple' : 'warp'}
                        />

                        {st.status === 'succeeded' && st.resultUrl ? (
                          <button
                            type="button"
                            onClick={() => {
                              setInspectKind(ch.id)
                              setInspectStep('compare')
                            }}
                            className="group relative flex size-full cursor-pointer items-center justify-center"
                          >
                            <img
                              src={st.resultUrl}
                              alt={ch.label}
                              className="max-h-full max-w-full rounded-xl object-contain shadow-lg transition-transform duration-200 group-hover:scale-[1.02]"
                            />
                            <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7.5 items-center gap-1 rounded-full bg-black/75 px-2.5 text-xs font-medium text-white opacity-90 backdrop-blur-xs">
                              <Columns2Icon className="size-3.5 text-[#E5A918]" />
                              <span>对比原图</span>
                            </span>
                          </button>
                        ) : isWaiting ? (
                          <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                            <ClockIcon className="size-6 text-[#A6A199]" />
                            <div className="text-xs font-medium text-[#D6D1C7]">
                              {st.progressText || '等待前项完成自动接力…'}
                            </div>
                          </div>
                        ) : isBusy ? (
                          <div className="relative z-10 flex flex-col items-center gap-3 text-center">
                            <LoaderCircleIcon className="size-8 animate-spin text-[#E5A918]" />
                            <div className="text-xs font-semibold text-[#F5F1E8]">
                              {st.progressText || '正在拆解中…'}
                            </div>
                          </div>
                        ) : (
                          <div className="relative z-10 flex max-w-[220px] flex-col items-center gap-2.5 text-center">
                            <CircleAlertIcon className="size-7 text-destructive" />
                            <div className="text-sm font-semibold text-[#FF8A80]">
                              拆解失败（已退积分）
                            </div>
                            <p className="text-xs leading-relaxed text-[#A6A199]">
                              {st.errorMessage}
                            </p>
                            <button
                              type="button"
                              onClick={() => void handleExtractSelected(ch.id)}
                              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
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
                              setInspectKind(ch.id)
                              setInspectStep('save')
                            }}
                            title={st.saveTitle || ch.label}
                            className="group/title flex items-center justify-between gap-2 text-left"
                          >
                            <span className="truncate text-xs font-bold text-foreground transition-colors group-hover/title:text-[#D9381E]">
                              {st.saveTitle || resolvePreferredTitle(ch.id, source?.r2Key)}
                            </span>
                            <PencilIcon className="size-3.5 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/title:opacity-100" />
                          </button>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => injectChannelToStudio(ch.id, false)}
                              className={cn(
                                'inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors',
                                st.injected
                                  ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                                  : 'bg-foreground text-background hover:opacity-90'
                              )}
                            >
                              {st.injected ? (
                                <>
                                  <CheckCircle2Icon className="size-3.5" />
                                  <span>已进创作台</span>
                                </>
                              ) : (
                                <>
                                  <ArrowRightIcon className="size-3.5" />
                                  <span>去创作台</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setInspectKind(ch.id)
                                setInspectStep('save')
                              }}
                              className={cn(
                                'inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors',
                                st.savedAssetId
                                  ? 'border-[#19857B]/45 bg-[#19857B]/12 text-[#116E65] dark:text-[#4FD1C5]'
                                  : 'border-border bg-secondary/50 text-foreground hover:bg-secondary'
                              )}
                            >
                              {st.savedAssetId ? (
                                <>
                                  <BookmarkCheckIcon className="size-3.5" />
                                  <span>已存</span>
                                </>
                              ) : (
                                <>
                                  <BookmarkPlusIcon className="size-3.5" />
                                  <span>存素材</span>
                                </>
                              )}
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
      ) : (
        /* 素材夹独立页签 */
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FolderHeartIcon className="size-5 text-[#D9381E]" />
              <h2 className="ed-display-serif text-xl text-foreground sm:text-2xl">素材夹</h2>
              <span className="rounded-full bg-secondary px-3 py-0.5 font-mono text-xs font-semibold text-muted-foreground">
                {user ? vaultAssets.length : 0} 项
              </span>
            </div>
            <span className="text-xs text-muted-foreground">
              云端同步 · 创作台与参考库均可直接调用
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {BASE_VAULT_TABS.map((tab) => {
              const active = vaultTab === tab.id
              const count = vaultCountByDim[tab.id] || 0
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    setVaultTab(tab.id)
                  }}
                  className={cn(
                    'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-colors',
                    active
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                      : 'border-border/85 bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <span>{tab.label}</span>
                  {count > 0 && <span className="font-mono text-xs opacity-75">{count}</span>}
                </button>
              )
            })}
          </div>

          {!user ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/60 py-12 text-center">
              <p className="text-sm font-medium text-muted-foreground">
                登录后拆图成果会自动存入素材夹，支持姿势、服装、人像与场景跨设备调用
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => openAuthModal('login')}
                className="h-10 rounded-full border-[#E5A918]/45 px-6 text-xs font-semibold hover:border-[#E5A918]"
              >
                立即登录
              </Button>
            </div>
          ) : vaultLoading ? (
            <div className="flex items-center justify-center py-12 text-xs text-muted-foreground">
              <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
              <span>正在加载素材夹…</span>
            </div>
          ) : visibleVaultAssets.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/85 bg-card/50 py-12 text-center text-sm text-muted-foreground">
              这个分类还没有素材，在拆图台拆解完成后会自动保存在这里
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {visibleVaultAssets.map((asset) => {
                const isPromptCard = asset.assetFormat === 'prompt_card'
                const isRenaming = renamingAssetId === asset.id
                return (
                  <article
                    key={asset.id}
                    className="group flex flex-col overflow-hidden rounded-[20px] border border-border/85 bg-card transition-colors hover:border-foreground/35"
                  >
                    {isPromptCard ? (
                      <div className="flex aspect-[4/3] flex-col justify-between gap-2 bg-secondary/45 p-3">
                        {asset.imageUrl ? (
                          <div className="relative flex-1 overflow-hidden rounded-xl border border-border/60 bg-[#141311]">
                            <img
                              src={asset.imageUrl}
                              alt={asset.title}
                              loading="lazy"
                              className="size-full object-cover"
                            />
                            <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                              {DIM_LABEL[asset.dimension]}
                            </span>
                          </div>
                        ) : (
                          <div className="relative flex flex-1 overflow-hidden rounded-xl border border-border/60">
                            {(asset.palette.length > 0
                              ? asset.palette
                              : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF', '#1B1916']
                            ).map((hex, idx) => (
                              <span key={`${hex}_${idx}`} style={{ backgroundColor: hex }} className="flex-1" />
                            ))}
                            <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                              {DIM_LABEL[asset.dimension]}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => asset.imageUrl && setZoomUrl(asset.imageUrl)}
                        className="relative aspect-[3/4] w-full cursor-zoom-in overflow-hidden bg-[#141311]"
                      >
                        {asset.imageUrl && (
                          <img
                            src={asset.imageUrl}
                            alt={asset.title}
                            loading="lazy"
                            className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        )}
                        <span className="absolute top-2.5 left-2.5 rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                          {DIM_LABEL[asset.dimension]}
                        </span>
                      </button>
                    )}

                    <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={renamingValue}
                            autoFocus
                            maxLength={40}
                            onChange={(e) => setRenamingValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void handleConfirmRename(asset.id)
                              if (e.key === 'Escape') setRenamingAssetId(null)
                            }}
                            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none focus:border-[#E5A918]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleConfirmRename(asset.id)}
                            className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-foreground text-background"
                          >
                            <CheckIcon className="size-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-bold text-foreground" title={asset.title}>
                            {asset.title}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              aria-label="改名"
                              onClick={() => {
                                setRenamingAssetId(asset.id)
                                setRenamingValue(asset.title)
                              }}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                            >
                              <PencilIcon className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="删除"
                              onClick={() => void handleDeleteVaultAsset(asset)}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                            >
                              <Trash2Icon className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => applyVaultAssetToStudio(asset)}
                        className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-secondary text-xs font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
                      >
                        <span>去创作台使用</span>
                        <ArrowRightIcon className="size-3.5" />
                      </button>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

      {/* 结果检查弹窗（对比原图 / 命名收藏 / 下载 / 去创作台） */}
      <Dialog
        open={inspectKind !== null && Boolean(inspectState?.resultUrl)}
        onOpenChange={(open) => {
          if (!open) setInspectKind(null)
        }}
      >
        <DialogContent className="flex max-h-[88vh] flex-col gap-4 overflow-hidden rounded-[24px] p-5 sm:max-w-2xl sm:p-6">
          {inspectSpec && inspectState?.resultUrl && (
            <>
              <DialogHeader className="flex flex-row items-center justify-between gap-3 space-y-0 border-b border-border/75 pb-3.5">
                <DialogTitle className="text-base font-extrabold text-foreground">
                  {inspectSpec.label}拆图结果
                </DialogTitle>
                <div className="mr-6 inline-flex rounded-full border border-border bg-secondary/45 p-1">
                  {(
                    [
                      { id: 'compare', label: '对比原图' },
                      { id: 'save', label: '命名与收藏' },
                    ] as const
                  ).map((step) => (
                    <button
                      key={step.id}
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setInspectStep(step.id)
                      }}
                      className={cn(
                        'h-8 cursor-pointer rounded-full px-3.5 text-xs font-semibold transition-colors',
                        inspectStep === step.id
                          ? 'bg-foreground text-background'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {step.label}
                    </button>
                  ))}
                </div>
              </DialogHeader>

              <AnimatePresence mode="wait" initial={false}>
                {inspectStep === 'compare' ? (
                  <motion.div
                    key="step-compare"
                    initial={prefersReduced ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
                    transition={MOTION_SPRING_CRISP}
                    className="space-y-4 overflow-y-auto"
                  >
                    <div className="overflow-hidden rounded-2xl bg-[#121110]">
                      {source ? (
                        <OpticalSplitCurtain
                          leftSrc={source.previewUrl}
                          rightSrc={inspectState.resultUrl}
                          leftLabel="原型图"
                          heading={`原型图 ⇄ ${inspectSpec.label}`}
                          rightLabel={`拆出的${inspectSpec.label}`}
                          title={`${inspectSpec.label}对比`}
                          hintText="左右拖动滑块或按方向键，实时对照原型图与拆解结果"
                          countLabel="对比"
                          viewportClassName="h-[360px] sm:h-[420px]"
                          className="w-full"
                        />
                      ) : (
                        <img
                          src={inspectState.resultUrl}
                          alt={inspectSpec.label}
                          className="mx-auto max-h-[420px] object-contain p-3"
                        />
                      )}
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="step-save"
                    initial={prefersReduced ? false : { opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? undefined : { opacity: 0, y: -6 }}
                    transition={MOTION_SPRING_CRISP}
                    className="space-y-4"
                  >
                    <div className="flex flex-col items-center gap-4 sm:flex-row">
                      <img
                        src={inspectState.resultUrl}
                        alt={inspectSpec.label}
                        className="h-44 w-36 shrink-0 rounded-2xl border border-border bg-[#121110] object-contain p-1.5"
                      />
                      <div className="w-full flex-1 space-y-3">
                        <label className="block space-y-1.5">
                          <span className="text-xs font-bold text-foreground">
                            给这份{inspectSpec.label}起个好记的名字
                          </span>
                          <input
                            type="text"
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
                            maxLength={40}
                            placeholder="例如：黑色风衣、雨夜街道…"
                            className="h-11 w-full rounded-xl border border-border bg-secondary/35 px-3.5 text-sm font-semibold text-foreground outline-none focus:border-[#E5A918]"
                          />
                        </label>

                        <button
                          type="button"
                          disabled={inspectState.saving}
                          onClick={() => void handleSaveChannelToVault(inspectSpec.id)}
                          className={cn(
                            'inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full border text-sm font-bold transition-colors',
                            inspectState.savedAssetId
                              ? 'border-[#19857B]/45 bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]'
                              : 'border-border bg-secondary/50 text-foreground hover:bg-secondary'
                          )}
                        >
                          {inspectState.savedAssetId ? (
                            <>
                              <BookmarkCheckIcon className="size-4" />
                              <span>已存素材夹 · 保存新名称</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlusIcon className="size-4" />
                              <span>存入素材夹</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border/75 pt-3.5">
                <a
                  href={inspectState.resultUrl}
                  download={downloadFileName(`extract-${inspectSpec.id}`, inspectState.resultUrl)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-secondary/45 px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                >
                  <DownloadIcon className="size-4" />
                  <span>下载原图</span>
                </a>

                <div className="flex items-center gap-2">
                  {inspectStep === 'compare' && (
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setInspectStep('save')
                      }}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                    >
                      <BookmarkPlusIcon className="size-4" />
                      <span>命名并收藏</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => injectChannelToStudio(inspectSpec.id, true)}
                    className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-bold text-background hover:opacity-90"
                  >
                    <span>去创作台使用</span>
                    <ArrowRightIcon className="size-4" />
                  </button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ExtractSourcePickerDialog
        open={sourcePickerOpen}
        activeTab={sourcePickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        onTabChange={setSourcePickerTab}
        onOpenChange={setSourcePickerOpen}
        onSelectImage={(picked) => void applyPlatformImageAsSource(picked)}
        onRequestLogin={() => openAuthModal('login')}
      />

      <ImageViewer
        open={zoomUrl !== null}
        onOpenChange={(next) => {
          if (!next) setZoomUrl(null)
        }}
        imageUrl={zoomUrl || ''}
        title="原型图大图预览"
      />
    </div>
  )
}
