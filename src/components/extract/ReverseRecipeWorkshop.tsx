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
import { motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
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
  SearchIcon,
  SmileIcon,
  Trash2Icon,
  UsersIcon,
  UsersRoundIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import {
  EXTRACT_CHANNEL_SPECS,
  ExtractLightTableConsole,
  type ExtractChannelSpec,
  type ExtractKind,
} from '@/components/extract/ExtractLightTableConsole'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import {
  EditorialTextEffect,
} from '@/components/motion/SignatureBlocks'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { DarkroomDotMatrixField } from '@/components/motion/TactileMotion'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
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
  presetId?: string
  presetLabel?: string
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

interface ExtractSessionSnapshot {
  userId: string | null
  source: SourceImageDraft | null
  selectedChannels: Record<ExtractKind, boolean>
  presetByChannel: Record<ExtractKind, string>
  channelStates: Record<ExtractKind, ChannelRunState>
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
        if (st && (st.status === 'succeeded' || st.status === 'failed')) {
          channelStates[ch.id] = { ...st, saving: false }
        }
      }
    }
    return {
      userId: typeof parsed.userId === 'string' ? parsed.userId : null,
      source,
      selectedChannels: { ...DEFAULT_SELECTED_CHANNELS, ...parsed.selectedChannels },
      presetByChannel: { ...DEFAULT_PRESET_BY_CHANNEL, ...parsed.presetByChannel },
      channelStates,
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
      })
    )
  } catch {
    // 隐私模式或配额受限时静默忽略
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

/** 上传前将超大参考图压缩至长边 <= 1440px 的轻量 JPEG，降低传图耗时与上游超时率 */
async function compressReferenceBlob(
  blob: Blob,
  filename: string
): Promise<{ file: Blob; filename: string; width?: number; height?: number }> {
  if (blob.size <= 600 * 1024 && blob.type === 'image/jpeg') {
    return { file: blob, filename }
  }
  const objUrl = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片解码失败'))
      el.src = objUrl
    })
    const maxEdge = 1440
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
    const w = Math.max(64, Math.round((img.naturalWidth || 1024) * scale))
    const h = Math.max(64, Math.round((img.naturalHeight || 1024) * scale))
    if (scale === 1 && blob.size <= 600 * 1024) {
      return { file: blob, filename, width: w, height: h }
    }
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return { file: blob, filename, width: w, height: h }
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    )
    if (!compressed || compressed.size >= blob.size) {
      return { file: blob, filename, width: img.naturalWidth || w, height: img.naturalHeight || h }
    }
    const nextName = filename.replace(/\.[^.]+$/, '') + '.jpg'
    return { file: compressed, filename: nextName, width: w, height: h }
  } catch {
    return { file: blob, filename }
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

export function ReverseRecipeWorkshop({
  initialSourceUrl,
}: {
  initialSourceUrl?: string
} = {}) {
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
    setSelectedResolutionForProfile,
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

  const initialSession = useMemo(() => readExtractSession(), [])
  const restoredUserIdRef = useRef<string | null>(initialSession?.userId ?? null)
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)

  const [workspaceTab, setWorkspaceTab] = useState<'workbench' | 'vault'>('workbench')
  const [source, setSource] = useState<SourceImageDraft | null>(() =>
    initialSourceUrl ? null : (initialSession?.source ?? null)
  )
  const [dragOver, setDragOver] = useState(false)
  const [selectedChannels, setSelectedChannels] = useState<Record<ExtractKind, boolean>>(
    () => initialSession?.selectedChannels ?? DEFAULT_SELECTED_CHANNELS
  )
  const [presetByChannel, setPresetByChannel] = useState<Record<ExtractKind, string>>(
    () => initialSession?.presetByChannel ?? DEFAULT_PRESET_BY_CHANNEL
  )
  const [channelStates, setChannelStates] = useState<Record<ExtractKind, ChannelRunState>>(() =>
    initialSourceUrl ? createIdleChannelStates() : (initialSession?.channelStates ?? createIdleChannelStates())
  )

  const [inspectKind, setInspectKind] = useState<ExtractKind | null>(null)
  const [inspectFocusName, setInspectFocusName] = useState(false)

  // 我的素材状态
  const [vaultAssets, setVaultAssets] = useState<UserAssetDTO[]>([])
  const [vaultLoadedUserId, setVaultLoadedUserId] = useState<string | null>(null)
  const [vaultTab, setVaultTab] = useState<'all' | UserAssetDimension>('all')
  const [vaultSearch, setVaultSearch] = useState('')
  const [renamingAssetId, setRenamingAssetId] = useState<string | null>(null)
  const [renamingValue, setRenamingValue] = useState('')
  const [pendingDeleteAsset, setPendingDeleteAsset] = useState<UserAssetDTO | null>(null)
  const [deletingAsset, setDeletingAsset] = useState(false)

  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('gallery')
  const [selectedBrushKey, setSelectedBrushKey] = useState<string>('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const resultsSectionRef = useRef<HTMLElement | null>(null)
  const controllersRef = useRef<Partial<Record<ExtractKind, AbortController>>>({})
  const objectUrlRef = useRef<string | null>(
    !initialSourceUrl && initialSession?.source?.previewUrl?.startsWith('blob:')
      ? initialSession.source.previewUrl
      : null
  )
  const activeSourceKeyRef = useRef<string | null>(
    !initialSourceUrl ? (initialSession?.source?.r2Key ?? null) : null
  )
  const suggestedTitlesRef = useRef<{
    r2Key: string | null
    titles: Partial<Record<ExtractKind, string>>
  }>({ r2Key: null, titles: {} })
  const userEditedTitlesRef = useRef<Partial<Record<ExtractKind, boolean>>>({})
  const savedAssetIdsRef = useRef<Partial<Record<ExtractKind, string>>>(
    initialSourceUrl || !initialSession
      ? {}
      : {
          pose: initialSession.channelStates.pose.savedAssetId,
          costume: initialSession.channelStates.costume.savedAssetId,
          portrait: initialSession.channelStates.portrait.savedAssetId,
          scene: initialSession.channelStates.scene.savedAssetId,
        }
  )

  const vaultLoading = Boolean(user && vaultLoadedUserId !== user.id)

  // 读取平台用户并发上限，前端滑动窗口与之保持一致，避免本地抢占排队位
  const maxBatchConcurrency = useMemo(() => {
    const qCfg = mergeGenerationQueueConfig(platform.queueConfig)
    return Math.max(1, qCfg.maxUserConcurrency)
  }, [platform.queueConfig])

  // 会话级现场保留：切换页面或轻刷新后保留当前参考图、维度配置与已出结果
  useEffect(() => {
    const ownerId = user?.id ?? restoredUserIdRef.current
    writeExtractSession({
      userId: ownerId,
      source,
      selectedChannels,
      presetByChannel,
      channelStates: settleChannelStatesForPersist(channelStates),
    })
  }, [user?.id, source, selectedChannels, presetByChannel, channelStates])

  // 账号切换或退出登录时，清理上一用户的拆图现场，防止跨账号串图
  useEffect(() => {
    const curUserId = user?.id ?? null
    const prevUserId = prevUserIdRef.current
    prevUserIdRef.current = curUserId
    const switchedAccount =
      (curUserId !== null &&
        restoredUserIdRef.current !== null &&
        restoredUserIdRef.current !== curUserId) ||
      (prevUserId !== null && curUserId === null)
    if (switchedAccount) {
      restoredUserIdRef.current = curUserId
      writeExtractSession(null)
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      setSource(null)
      setChannelStates(createIdleChannelStates())
      setInspectKind(null)
      savedAssetIdsRef.current = {}
    } else if (curUserId !== null && restoredUserIdRef.current === null) {
      restoredUserIdRef.current = curUserId
    }
  }, [user?.id])

  useEffect(() => {
    const controllers = controllersRef.current
    return () => {
      for (const ctrl of Object.values(controllers)) {
        ctrl?.abort()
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

  const currentUserVaultAssets = useMemo(
    () => (user && vaultLoadedUserId === user.id ? vaultAssets : []),
    [user, vaultLoadedUserId, vaultAssets]
  )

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
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 48),
    [history]
  )

  const isAnyRunning = Object.values(channelStates).some(
    (st) =>
      st.status === 'waiting' ||
      st.status === 'uploading' ||
      st.status === 'queued' ||
      st.status === 'generating'
  )

  const resetForNewSource = useCallback(() => {
    for (const ctrl of Object.values(controllersRef.current)) {
      ctrl?.abort()
    }
    controllersRef.current = {}
    activeSourceKeyRef.current = null
    suggestedTitlesRef.current = { r2Key: null, titles: {} }
    userEditedTitlesRef.current = {}
    savedAssetIdsRef.current = {}
    setChannelStates(createIdleChannelStates())
    setInspectKind(null)
  }, [])

  const applyLocalFile = useCallback(
    async (file: File) => {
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
    [isAnyRunning, resetForNewSource]
  )

  const applyPlatformImageAsSource = useCallback(
    async ({
      imageUrl,
      title,
      sourceKind,
    }: {
      imageUrl: string
      title: string
      sourceKind: 'gallery' | 'works' | 'vault' | 'passed'
    }) => {
      if (isAnyRunning) {
        toast.info('拆图进行中，请等待当前任务完成后再更换参考图')
        return
      }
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
        filename: `${title.slice(0, 24) || (sourceKind === 'gallery' ? 'gallery-work' : sourceKind === 'vault' ? 'my-asset' : 'cloud-work')}.png`,
        sourceBadge:
          sourceKind === 'gallery'
            ? '来自画廊'
            : sourceKind === 'vault'
              ? '来自我的素材'
              : sourceKind === 'passed'
                ? '站内带入'
                : '来自作品集',
        width: dims.width,
        height: dims.height,
      })
      resetForNewSource()
      playCameraShutter()
    },
    [isAnyRunning, resetForNewSource]
  )

  const initialSourceAppliedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!initialSourceUrl || initialSourceAppliedRef.current === initialSourceUrl) return
    initialSourceAppliedRef.current = initialSourceUrl
    void applyPlatformImageAsSource({
      imageUrl: initialSourceUrl,
      title: '参考图',
      sourceKind: 'passed',
    })
  }, [initialSourceUrl, applyPlatformImageAsSource])

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (workspaceTab !== 'workbench') return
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
  }, [applyLocalFile, workspaceTab])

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
      const matchingBrush =
        (preferredProfileId
          ? availableBrushes.find(
              (b) => b.providerId === providerId && b.profile.profileId === preferredProfileId
            )
          : null) ?? availableBrushes.find((b) => b.providerId === providerId)
      if (matchingBrush) {
        setSelectedProvider(providerId)
        setSelectedBrushKey(matchingBrush.key)
      } else {
        toast.info('该分组暂无支持拆图的画笔，已保持当前可用画笔')
      }
    },
    [availableBrushes, selectedProfileByProvider, setSelectedProvider]
  )

  const handleSelectBrushProfile = useCallback(
    (providerId: ImageProviderId, profileId: string) => {
      const hit = availableBrushes.find(
        (b) => b.providerId === providerId && b.profile.profileId === profileId
      )
      if (hit) {
        setSelectedProvider(providerId)
        setSelectedProfileForProvider(providerId, profileId)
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

  const extractedReadyCount = Object.values(channelStates).filter(
    (st) => st.status === 'succeeded' && Boolean(st.resultUrl)
  ).length

  const activeResultChannels = EXTRACT_CHANNEL_SPECS.filter(
    (ch) => channelStates[ch.id].status !== 'idle'
  )
  const hasAnyExtractActivity = activeResultChannels.length > 0
  const totalCost = activeBrush ? activeBrush.cost * activeChannelList.length : 0

  const ensureSourceUploaded = async (): Promise<{ url: string; r2Key?: string }> => {
    if (!source) throw new Error('请先放入一张参考图')
    if (source.uploadedUrl && source.r2Key) {
      return { url: source.uploadedUrl, r2Key: source.r2Key }
    }
    let fileToUpload: Blob | File | undefined = source.file
    if (!fileToUpload) {
      const resp = await fetch(source.previewUrl)
      if (!resp.ok) {
        throw new Error('读取参考图失败，请重新选图或改用本地上传')
      }
      fileToUpload = await resp.blob()
    }
    const prepared = await compressReferenceBlob(fileToUpload, source.filename)
    const uploaded = await uploadReferenceFileApi({
      file: prepared.file,
      filename: prepared.filename,
      purpose: 'extra',
      width: prepared.width ?? source.width,
      height: prepared.height ?? source.height,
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
                presetId: preset.id,
                presetLabel: preset.label,
                errorMessage: polled.job.errorMessage || '拆解失败，积分已自动退还',
              },
            }))
            void refreshBootstrap()
            return
          }
        }

        setChannelStates((prev) => ({
          ...prev,
          [channel.id]: {
            status: 'failed',
            presetId: preset.id,
            presetLabel: preset.label,
            errorMessage: '排队等待超时，请在作品记录中查看或重试这项',
          },
        }))
        void refreshBootstrap()
      }
    } catch (err) {
      if (controller.signal.aborted) return
      setChannelStates((prev) => ({
        ...prev,
        [channel.id]: {
          status: 'failed',
          presetId: preset.id,
          presetLabel: preset.label,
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
      toast.error('请先上传本地图，或从画廊、作品集选一张参考图')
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
      const chosenPreset =
        ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
      const inFirstWave = i < maxBatchConcurrency
      savedAssetIdsRef.current[ch.id] = undefined
      setChannelStates((prev) => ({
        ...prev,
        [ch.id]: {
          status: inFirstWave ? 'uploading' : 'waiting',
          presetId: chosenPreset.id,
          presetLabel: chosenPreset.label,
          progressText: inFirstWave ? '准备参考图中…' : '等待前项完成自动接力…',
        },
      }))
    }

    window.requestAnimationFrame(() => {
      resultsSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'nearest',
      })
    })

    let uploadedRef: { url: string; r2Key?: string }
    try {
      uploadedRef = await ensureSourceUploaded()
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传参考图失败'
      toast.error(msg)
      for (const ch of targets) {
        setChannelStates((prev) => ({
          ...prev,
          [ch.id]: {
            ...prev[ch.id],
            status: 'failed',
            errorMessage: msg,
          },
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
    const effectivePresetId = st.presetId ?? presetByChannel[channelId]
    const preset = spec.presets.find((p) => p.id === effectivePresetId) ?? spec.presets[0]!
    const presetLabel = st.presetLabel ?? preset.label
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
          [channelId]: { ...prev[channelId], saving: false, saveTitle: cleanTitle },
        }))
        if (updated.asset) {
          setVaultAssets((prev) =>
            prev.map((a) => (a.id === updated.asset!.id ? updated.asset! : a))
          )
        }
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
      playInkStamp()
      toast.success(`已存入我的素材：「${cleanTitle}」`)
    } catch (err) {
      setChannelStates((prev) => ({
        ...prev,
        [channelId]: { ...prev[channelId], saving: false },
      }))
      toast.error(err instanceof Error ? err.message : '保存失败')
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
        silent: true,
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
          addExtraImage({
            name: `${ch.label}：${label}`,
            url: st.resultUrl,
            r2Key: st.resultR2Key,
            silent: true,
          })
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
          silent: true,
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
      setChannelStates((prev) => {
        let changed = false
        const next = { ...prev }
        for (const ch of EXTRACT_CHANNEL_SPECS) {
          if (next[ch.id].savedAssetId === assetId) {
            next[ch.id] = { ...next[ch.id], saveTitle: clean }
            changed = true
          }
        }
        return changed ? next : prev
      })
      toast.success('已更新名称')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '改名失败')
    } finally {
      setRenamingAssetId(null)
    }
  }

  const handleConfirmDeleteVaultAsset = async () => {
    if (!pendingDeleteAsset) return
    const asset = pendingDeleteAsset
    setDeletingAsset(true)
    try {
      await deleteUserAssetApi(asset.id)
      setVaultAssets((prev) => prev.filter((a) => a.id !== asset.id))
      setChannelStates((prev) => {
        let changed = false
        const next = { ...prev }
        for (const ch of EXTRACT_CHANNEL_SPECS) {
          if (next[ch.id].savedAssetId === asset.id) {
            next[ch.id] = { ...next[ch.id], savedAssetId: undefined }
            savedAssetIdsRef.current[ch.id] = undefined
            changed = true
          }
        }
        return changed ? next : prev
      })
      setPendingDeleteAsset(null)
      toast.success(`已删除「${asset.title}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeletingAsset(false)
    }
  }

  const eligibleVaultAssets = useMemo(
    () => currentUserVaultAssets.filter((a) => a.dimension !== 'camera'),
    [currentUserVaultAssets]
  )

  const vaultCountByDim = useMemo(() => {
    const counts: Record<string, number> = { all: eligibleVaultAssets.length }
    for (const a of eligibleVaultAssets) {
      counts[a.dimension] = (counts[a.dimension] || 0) + 1
    }
    return counts
  }, [eligibleVaultAssets])

  const vaultTabs = useMemo<Array<{ id: 'all' | UserAssetDimension; label: string }>>(() => {
    const tabs: Array<{ id: 'all' | UserAssetDimension; label: string }> = [...BASE_VAULT_TABS]
    for (const extraDim of ['prop', 'style'] as const) {
      if ((vaultCountByDim[extraDim] || 0) > 0) {
        tabs.push({ id: extraDim, label: DIM_LABEL[extraDim] })
      }
    }
    return tabs
  }, [vaultCountByDim])

  const visibleVaultAssets = useMemo(() => {
    const byTab =
      vaultTab === 'all'
        ? eligibleVaultAssets
        : eligibleVaultAssets.filter((a) => a.dimension === vaultTab)
    const q = vaultSearch.trim().toLowerCase()
    if (!q) return byTab
    return byTab.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q)) ||
        (DIM_LABEL[a.dimension] || '').includes(q)
    )
  }, [eligibleVaultAssets, vaultTab, vaultSearch])

  const inspectSpec = inspectKind
    ? EXTRACT_CHANNEL_SPECS.find((c) => c.id === inspectKind) ?? null
    : null
  const inspectState = inspectKind ? channelStates[inspectKind] : null

  const activeBrushProviderId = activeBrush?.providerId ?? selectedProvider
  const activeBrushProfileId =
    activeBrush?.profile.profileId ?? selectedProfileByProvider[activeBrushProviderId] ?? null
  const activeBrushName = activeBrush?.profile.displayName || '选择拆图画笔'

  const isSingleResult = activeResultChannels.length === 1
  const resultGridClass = isSingleResult
    ? 'grid-cols-1'
    : activeResultChannels.length === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : activeResultChannels.length === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'

  return (
    <div className="flex w-full flex-1 flex-col gap-5 pb-10">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* 顶部工作台头：单行宋体标题 + 实时状态 + 右双签（拆图台 | 我的素材） */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[36px]">
            <EditorialTextEffect text="灵感拆图" stagger={0.04} />
          </h1>
          {(isAnyRunning || extractedReadyCount > 0) && (
            <span className="ed-oval-stamp bg-card/85 text-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 rounded-full',
                  isAnyRunning ? 'animate-pulse bg-[#E5A918] motion-reduce:animate-none' : 'bg-[#19857B]'
                )}
              />
              <span className="tabular-nums">
                {isAnyRunning
                  ? `拆图中 · 已出 ${extractedReadyCount}/${activeResultChannels.length}`
                  : `已完成 ${extractedReadyCount} 项`}
              </span>
            </span>
          )}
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
            <FolderHeartIcon className="size-3.5" />
            <span>我的素材</span>
            {user && eligibleVaultAssets.length > 0 && (
              <span className="font-mono text-xs tabular-nums opacity-80">
                {eligibleVaultAssets.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {workspaceTab === 'workbench' ? (
        <div className="flex flex-col gap-6">
          {/* 上层：左右严格等高 12 列拆图控制台 */}
          <ExtractLightTableConsole
            sourcePreviewUrl={source?.previewUrl ?? null}
            sourceBadge={source?.sourceBadge}
            dragOver={dragOver}
            selectedChannels={selectedChannels}
            presetByChannel={presetByChannel}
            isAnyRunning={isAnyRunning}
            isLoggedIn={Boolean(user)}
            totalCost={totalCost}
            providers={providers}
            providersLoaded={providersLoaded}
            activeProviderId={activeBrushProviderId}
            activeProfileId={activeBrushProfileId}
            selectedProfileByProvider={selectedProfileByProvider}
            activeBrushName={activeBrushName}
            activeResolution={activeBrush?.resolution ?? null}
            resolutionOptions={activeBrush?.profile.resolutions}
            hasAvailableBrush={availableBrushes.length > 0}
            recentWorksCount={recentSucceededWorks.length}
            onOpenGalleryPicker={() => {
              setSourcePickerTab('gallery')
              setSourcePickerOpen(true)
            }}
            onOpenVaultPicker={() => {
              setSourcePickerTab('vault')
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
              if (isAnyRunning) {
                toast.info('拆图进行中，请等待当前任务完成后再清空')
                return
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
              activeBrush
                ? (res) => setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                : undefined
            }
            onStartExtract={() => void handleExtractSelected()}
          />

          {/* 下层：全宽 12 列拆图结果展台 */}
          {hasAnyExtractActivity && (
            <section ref={resultsSectionRef} className="space-y-4 border-t border-border/75 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <span className="size-2 rounded-full bg-[#E5A918]" />
                  <h2 className="ed-display-serif text-xl text-foreground sm:text-2xl">
                    拆图结果
                  </h2>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {extractedReadyCount} / {activeResultChannels.length}
                  </span>
                  {!isAnyRunning && (
                    <button
                      type="button"
                      title="仅清空当前预览，已存入我的素材不受影响"
                      onClick={() => {
                        playBrassDialTick()
                        resetForNewSource()
                      }}
                      className="ml-1 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                      <span>清空结果</span>
                    </button>
                  )}
                </div>

                {extractedReadyCount >= 2 && (
                  <button
                    type="button"
                    onClick={handleSendAllToStudio}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-bold text-background transition-colors hover:opacity-90 dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]"
                  >
                    <span>全部去创作台（{extractedReadyCount} 项）</span>
                    <ArrowRightIcon className="size-3.5" />
                  </button>
                )}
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
                    ? `改用「${selectedPreset.label}」重新拆解（旧图已保留在我的素材）`
                    : '重新拆解这项（旧图已保留在我的素材）'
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
                          <DarkroomDotMatrixField
                            active={isBusy}
                            mode={st.status === 'queued' ? 'ripple' : 'warp'}
                          />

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
                                <Columns2Icon className="size-3.5 text-[#E5A918]" />
                                <span>对比原图</span>
                              </span>
                            </button>
                          ) : isWaiting ? (
                            <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                              <ClockIcon className="size-6 text-muted-foreground" />
                              <div className="text-xs font-medium text-muted-foreground">
                                {st.progressText || '等待前项完成…'}
                              </div>
                            </div>
                          ) : isBusy ? (
                            <div className="relative z-10 flex flex-col items-center gap-3 text-center">
                              <LoaderCircleIcon className="size-8 animate-spin text-[#B88300] dark:text-[#E5A918]" />
                              <div className="text-xs font-semibold text-foreground">
                                {st.progressText || '正在拆解中…'}
                              </div>
                            </div>
                          ) : (
                            <div className="relative z-10 flex max-w-[260px] flex-col items-center gap-2.5 text-center">
                              <CircleAlertIcon className="size-7 text-destructive" />
                              <div className="text-sm font-semibold text-destructive">
                                拆解失败（已退积分）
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
                                <Icon style={{ color: ch.ledHex }} className="size-4.5 shrink-0" />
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
                                    <span>已进创作台</span>
                                  </>
                                ) : (
                                  <>
                                    <ArrowRightIcon className="size-4" />
                                    <span>去创作台使用</span>
                                  </>
                                )}
                              </button>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInspectFocusName(false)
                                    setInspectKind(ch.id)
                                  }}
                                  className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-secondary/45 px-3 text-xs font-semibold text-foreground hover:bg-secondary"
                                >
                                  <Columns2Icon className="size-3.5 shrink-0" />
                                  <span>对比原图</span>
                                </button>
                                {!st.savedAssetId && (
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveChannelToVault(ch.id)}
                                    disabled={st.saving}
                                    className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-secondary/45 px-3 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
                                  >
                                    <BookmarkPlusIcon className="size-3.5 shrink-0" />
                                    <span>{st.saving ? '保存中…' : '存素材'}</span>
                                  </button>
                                )}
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

                              {ch.id === 'portrait' && (
                                <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-2.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playBrassDialTick()
                                      void navigate({
                                        to: '/character-sheet',
                                        search: { source: st.resultUrl },
                                      })
                                    }}
                                    className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-secondary/40 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                                  >
                                    <UsersIcon className="size-3.5 text-muted-foreground" />
                                    <span>角色设定</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playBrassDialTick()
                                      void navigate({
                                        to: '/two-shot',
                                        search: { source: st.resultUrl },
                                      })
                                    }}
                                    className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-secondary/40 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                                  >
                                    <UsersRoundIcon className="size-3.5 text-muted-foreground" />
                                    <span>多人合影</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      playBrassDialTick()
                                      void navigate({
                                        to: '/stickers',
                                        search: { source: st.resultUrl },
                                      })
                                    }}
                                    className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-secondary/40 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                                  >
                                    <SmileIcon className="size-3.5 text-muted-foreground" />
                                    <span>表情包</span>
                                  </button>
                                </div>
                              )}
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
                          <Icon style={{ color: ch.ledHex }} className="size-4 shrink-0" />
                          <span className="text-sm font-bold text-foreground">{ch.label}</span>
                        </div>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                          {displayPresetLabel}
                        </span>
                      </div>

                      <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-secondary/65 p-3.5 text-foreground dark:bg-[#161513] dark:text-[#F5F1E8]">
                        <DarkroomDotMatrixField
                          active={isBusy}
                          mode={st.status === 'queued' ? 'ripple' : 'warp'}
                        />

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
                              <Columns2Icon className="size-3.5 text-[#E5A918]" />
                              <span>对比原图</span>
                            </span>
                          </button>
                        ) : isWaiting ? (
                          <div className="relative z-10 flex flex-col items-center gap-2.5 text-center">
                            <ClockIcon className="size-6 text-muted-foreground" />
                            <div className="text-xs font-medium text-muted-foreground">
                              {st.progressText || '等待前项完成…'}
                            </div>
                          </div>
                        ) : isBusy ? (
                          <div className="relative z-10 flex flex-col items-center gap-3 text-center">
                            <LoaderCircleIcon className="size-8 animate-spin text-[#B88300] dark:text-[#E5A918]" />
                            <div className="text-xs font-semibold text-foreground">
                              {st.progressText || '正在拆解中…'}
                            </div>
                          </div>
                        ) : (
                          <div className="relative z-10 flex max-w-[220px] flex-col items-center gap-2.5 text-center">
                            <CircleAlertIcon className="size-7 text-destructive" />
                            <div className="text-sm font-semibold text-destructive">
                              拆解失败（已退积分）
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

                            {!st.savedAssetId ? (
                              <button
                                type="button"
                                disabled={st.saving}
                                onClick={() => void handleSaveChannelToVault(ch.id)}
                                title="存入我的素材"
                                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/50 px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                              >
                                <BookmarkPlusIcon className="size-3.5" />
                                <span>{st.saving ? '保存中' : '存素材'}</span>
                              </button>
                            ) : (
                              <a
                                href={st.resultUrl}
                                download={downloadFileName(resolvedDisplayTitle, st.resultUrl)}
                                aria-label={`下载${ch.label}原图`}
                                title="下载原图"
                                className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-secondary/45 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                              >
                                <DownloadIcon className="size-3.5" />
                              </a>
                            )}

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
      ) : (
        /* 我的素材独立页签 */
        <section className="space-y-4">
          {user && (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {vaultTabs.map((tab) => {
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
                      {count > 0 && (
                        <span className="font-mono text-xs tabular-nums opacity-75">{count}</span>
                      )}
                    </button>
                  )
                })}
              </div>

              {eligibleVaultAssets.length > 0 && (
                <div className="flex h-9 w-full items-center gap-2 rounded-full border border-border/85 bg-card px-3 focus-within:border-[#E5A918]/65 sm:w-60">
                  <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    type="text"
                    value={vaultSearch}
                    onChange={(e) => setVaultSearch(e.target.value)}
                    placeholder="搜索素材名或形态…"
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
                  />
                  {vaultSearch && (
                    <button
                      type="button"
                      aria-label="清空素材搜索"
                      onClick={() => setVaultSearch('')}
                      className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <XIcon className="size-3" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {!user ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/60 py-12 text-center">
              <p className="text-sm font-medium text-muted-foreground">
                登录后拆图成果会自动存入我的素材，支持姿势、服装、人像与场景跨设备调用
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
              <span>正在加载我的素材…</span>
            </div>
          ) : visibleVaultAssets.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/50 py-12 text-center">
              <p className="text-sm text-muted-foreground">
                {vaultSearch.trim()
                  ? `没有找到包含「${vaultSearch.trim()}」的素材`
                  : '这个分类还没有素材，在拆图台拆解完成后会自动保存在这里'}
              </p>
              {vaultSearch.trim() ? (
                <button
                  type="button"
                  onClick={() => setVaultSearch('')}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary"
                >
                  <XIcon className="size-3.5" />
                  <span>清空搜索</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    setWorkspaceTab('workbench')
                  }}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary"
                >
                  <ScissorsIcon className="size-3.5" />
                  <span>返回拆图台</span>
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {visibleVaultAssets.map((asset) => {
                const isPromptCard = asset.assetFormat === 'prompt_card'
                const isRenaming = renamingAssetId === asset.id
                const dimLabel = DIM_LABEL[asset.dimension]
                const primaryTag = asset.tags.find((t) => t && t !== dimLabel)
                return (
                  <article
                    key={asset.id}
                    className="group flex flex-col overflow-hidden rounded-[20px] border border-border/85 bg-card transition-colors hover:border-foreground/35"
                  >
                    {isPromptCard ? (
                      <div className="flex aspect-[3/4] flex-col justify-between gap-2 bg-secondary/45 p-3">
                        {asset.imageUrl ? (
                          <button
                            type="button"
                            aria-label={`放大查看 ${asset.title}`}
                            onClick={() =>
                              asset.imageUrl &&
                              setZoomImage({ url: asset.imageUrl, title: asset.title })
                            }
                            className="relative flex-1 cursor-zoom-in overflow-hidden rounded-xl border border-border/60 bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <img
                              src={asset.imageUrl}
                              alt={asset.title}
                              loading="lazy"
                              className="size-full object-cover"
                            />
                            <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                              {dimLabel}
                            </span>
                          </button>
                        ) : (
                          <div className="relative flex flex-1 overflow-hidden rounded-xl border border-border/60">
                            {(asset.palette.length > 0
                              ? asset.palette
                              : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF', '#1B1916']
                            ).map((hex, idx) => (
                              <span key={`${hex}_${idx}`} style={{ backgroundColor: hex }} className="flex-1" />
                            ))}
                            <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                              {dimLabel}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`放大查看 ${asset.title}`}
                        onClick={() =>
                          asset.imageUrl && setZoomImage({ url: asset.imageUrl, title: asset.title })
                        }
                        className="relative aspect-[3/4] w-full cursor-zoom-in overflow-hidden bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {asset.imageUrl && (
                          <img
                            src={asset.imageUrl}
                            alt={asset.title}
                            loading="lazy"
                            className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        )}
                        <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                            {dimLabel}
                          </span>
                          {primaryTag && (
                            <span className="max-w-[110px] truncate rounded-full bg-black/55 px-2 py-0.5 text-xs text-white/90 backdrop-blur-xs">
                              {primaryTag}
                            </span>
                          )}
                        </div>
                      </button>
                    )}

                    <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                      {isRenaming ? (
                        <div className="flex items-center gap-1">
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
                            className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-base text-foreground outline-none focus:border-[#E5A918] sm:text-xs"
                          />
                          <button
                            type="button"
                            aria-label="确认改名"
                            onClick={() => void handleConfirmRename(asset.id)}
                            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-foreground text-background"
                          >
                            <CheckIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="取消改名"
                            onClick={() => setRenamingAssetId(null)}
                            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
                          >
                            <XIcon className="size-3.5" />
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
                              onClick={() => setPendingDeleteAsset(asset)}
                              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                            >
                              <Trash2Icon className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => applyVaultAssetToStudio(asset)}
                          className="inline-flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full bg-secondary px-2.5 text-xs font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
                        >
                          <span className="truncate">去创作台</span>
                          <ArrowRightIcon className="size-3.5 shrink-0" />
                        </button>
                        {asset.imageUrl && (
                          <>
                            <button
                              type="button"
                              disabled={isAnyRunning}
                              aria-label={`将「${asset.title}」设为参考图`}
                              title="设为参考图再拆"
                              onClick={() => {
                                setWorkspaceTab('workbench')
                                void applyPlatformImageAsSource({
                                  imageUrl: asset.imageUrl!,
                                  title: asset.title,
                                  sourceKind: 'vault',
                                })
                              }}
                              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <ScissorsIcon className="size-3.5" />
                            </button>
                            <a
                              href={asset.imageUrl}
                              download={downloadFileName(asset.title, asset.imageUrl)}
                              aria-label={`下载「${asset.title}」`}
                              title="下载原图"
                              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <DownloadIcon className="size-3.5" />
                            </a>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </section>
      )}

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
                        <span>保存中</span>
                      </>
                    ) : inspectState.savedAssetId ? (
                      <>
                        <CheckIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
                        <span>保存名称</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlusIcon className="size-3.5" />
                        <span>存入我的素材</span>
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

                  {inspectSpec.id === 'portrait' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const targetUrl = inspectState.resultUrl
                          setInspectKind(null)
                          playBrassDialTick()
                          void navigate({ to: '/character-sheet', search: { source: targetUrl } })
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                      >
                        <UsersIcon className="size-3.5 text-muted-foreground" />
                        <span>角色设定</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetUrl = inspectState.resultUrl
                          setInspectKind(null)
                          playBrassDialTick()
                          void navigate({ to: '/two-shot', search: { source: targetUrl } })
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                      >
                        <UsersRoundIcon className="size-3.5 text-muted-foreground" />
                        <span>多人合影</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetUrl = inspectState.resultUrl
                          setInspectKind(null)
                          playBrassDialTick()
                          void navigate({ to: '/stickers', search: { source: targetUrl } })
                        }}
                        className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                      >
                        <SmileIcon className="size-3.5 text-muted-foreground" />
                        <span>表情包</span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => injectChannelToStudio(inspectSpec.id, true)}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-bold text-background hover:opacity-90"
                >
                  <span>去创作台使用</span>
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

      <AlertDialog
        open={pendingDeleteAsset !== null}
        onOpenChange={(next) => {
          if (!next && !deletingAsset) setPendingDeleteAsset(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这条素材？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除「{pendingDeleteAsset?.title}」及其云端原图，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingAsset}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingAsset}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmDeleteVaultAsset()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingAsset ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
