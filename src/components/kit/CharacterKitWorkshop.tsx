import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useReducedMotion } from 'motion/react'
import {
  AlertTriangleIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ContactRoundIcon,
  DownloadIcon,
  EraserIcon,
  LoaderCircleIcon,
  LogInIcon,
  PencilIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SendIcon,
  SparklesIcon,
  UploadIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import {
  ReferenceEmptyDropzone,
  ReferenceSourceBar,
} from '@/components/common/ReferenceSourceBar'
import { SaveToCharacterDialog } from '@/components/common/SaveToCharacterDialog'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import { PublishToGalleryDialog } from '@/components/gallery/PublishToGalleryDialog'
const SheetBlueprintEditor = lazy(() =>
  import('@/components/kit/SheetBlueprintEditor').then((m) => ({
    default: m.SheetBlueprintEditor,
  }))
)
const SheetResultWorkbench = lazy(() =>
  import('@/components/kit/SheetResultWorkbench').then((m) => ({
    default: m.SheetResultWorkbench,
  }))
)
const StickerResultWorkbench = lazy(() =>
  import('@/components/kit/StickerResultWorkbench').then((m) => ({
    default: m.StickerResultWorkbench,
  }))
)
import {
  EditorialTextEffect,
  KineticRollText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ApiError,
  addCharacterItemApi,
  cancelQueuedGenerationApi,
  createUserAssetApi,
  fetchCharacterDetailApi,
  fetchGenerationByIdApi,
  isRecoverableStreamDisconnect,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import {
  extractPaletteFromImageUrl,
  normalizeCaptionHex,
  renderCharacterSpecCardPng,
  renderStickerTileBlob,
  renderTransparentImagePng,
  sliceGridImage,
  type SlicedGridTile,
  type StickerCaptionColor,
  clearStickerSlicerCaches,
  type StickerCaptionCoord,
  type StickerCaptionFont,
  type StickerCaptionStyle,
} from '@/lib/stickerGridSlicer'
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
  autoLayoutBlueprintBlocks,
  createDefaultAddonSelections,
  getAddonSelectedLabels,
  isAddonCompatibleWithLayout,
  isAddonSubOptionCompatibleWithLayout,
  isBlueprintBlockOvercrowded,
  SHEET_ADDONS,
  SHEET_BLUEPRINT_PRESETS,
  SHEET_LAYOUTS,
  SHEET_POSE_SPECS,
  STICKER_GRIDS,
  STICKER_STYLES,
  STICKER_THEMES,
  type BlueprintArrangement,
  type CharacterKitMode,
  type KitGenerationPayload,
  type SheetAddonId,
  type SheetAddonSelectionsMap,
  type SheetAspectRatioId,
  type SheetBlueprintBlock,
  type SheetBlueprintPreset,
  type SheetLayoutId,
  type SheetPoseSpecId,
  type StickerCellScript,
  type StickerGridId,
  type StickerStyleId,
} from '../../../shared/characterKit'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  type GenerationHistoryItem,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioResolution,
} from '../../../shared/studio'

interface SourceDraft {
  previewUrl: string
  uploadedUrl?: string
  r2Key?: string
  file?: File
  filename: string
  sourceBadge?: string
}

interface BrushChoice {
  key: string
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  resolution: StudioResolution | null
  cost: number
}

interface ResultSnapshot {
  mode: CharacterKitMode
  imageUrl: string
  job: GenerationHistoryItem | null
  title: string
  // 设定图参数
  sheetLayoutId?: SheetLayoutId
  // 表情包参数
  stickerGridId?: StickerGridId
}

interface PendingKitJob {
  jobId: string
  mode: CharacterKitMode
  title: string
  sheetLayoutId: SheetLayoutId
  stickerGridId: StickerGridId
  progressText?: string
}

const MAX_STICKER_CELLS = Math.max(...STICKER_GRIDS.map((g) => g.count))
const STICKER_SESSION_KEY = 'castdeck_stickers_session_v1'

interface StickerSessionState {
  userId?: string | null
  source?: Omit<SourceDraft, 'file'> | null
  stickerGridId?: StickerGridId
  stickerStyleId?: StickerStyleId
  stickerThemeId?: string
  customStickerCells?: StickerCellScript[] | null
  removeBg?: boolean
  captionStyle?: StickerCaptionStyle
  captionFont?: StickerCaptionFont
  captionColor?: StickerCaptionColor
  captionScale?: number
  captionPositions?: Record<number, StickerCaptionCoord>
  savedVaultUrls?: string[]
  result?: ResultSnapshot | null
  pendingJob?: PendingKitJob | null
}

const SHEET_SESSION_KEY = 'castdeck_sheet_session_v1'

interface SheetSessionState {
  userId?: string | null
  source?: Omit<SourceDraft, 'file'> | null
  sheetLayoutId?: SheetLayoutId
  sheetPoseSpecId?: SheetPoseSpecId
  sheetAspectRatio?: SheetAspectRatioId
  sheetAddonIds?: SheetAddonId[]
  addonSelections?: SheetAddonSelectionsMap
  blueprintArrangement?: BlueprintArrangement
  blueprintBlocks?: SheetBlueprintBlock[]
  extraNote?: string
  specCardName?: string
  savedVaultUrls?: string[]
  sheetVersions?: ResultSnapshot[]
  result?: ResultSnapshot | null
  pendingJob?: PendingKitJob | null
}

function patchKitSession(
  targetMode: CharacterKitMode,
  updater: (prev: SheetSessionState & StickerSessionState) => SheetSessionState & StickerSessionState
): void {
  const key = targetMode === 'turnaround' ? SHEET_SESSION_KEY : STICKER_SESSION_KEY
  try {
    const raw = window.sessionStorage.getItem(key)
    const base = raw ? (JSON.parse(raw) as SheetSessionState & StickerSessionState) : {}
    window.sessionStorage.setItem(key, JSON.stringify(updater(base && typeof base === 'object' ? base : {})))
  } catch {
    // 忽略隐私模式或配额异常
  }
}

function loadSheetSession(): SheetSessionState | null {
  try {
    const raw = window.sessionStorage.getItem(SHEET_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as SheetSessionState
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function loadStickerSession(): StickerSessionState | null {
  try {
    const raw = window.sessionStorage.getItem(STICKER_SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StickerSessionState
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const clean = raw.replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 16)
  return clean || fallback
}

function triggerDownload(url: string, filename: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function CharacterKitWorkshop({
  mode,
  initialSourceUrl,
  initialCharacterId,
}: {
  mode: CharacterKitMode
  initialSourceUrl?: string
  initialCharacterId?: string
}) {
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
    clearRecipe,
    addExtraImage,
    setStudioMode,
    setUserPrompt,
    setSceneNote,
    setRemixGallerySource,
    refreshBootstrap,
    refreshHistory,
  } = useStudioActions()

  const toolCatalog = platform.toolCatalog
  const [bindingAnchorBusy, setBindingAnchorBusy] = useState(false)

  // 离开角色设定 / 表情包工坊时统一释放模块级离屏画布与原图解码缓存
  useEffect(() => {
    return () => {
      clearStickerSlicerCaches()
    }
  }, [])

  const [detachedCharId, setDetachedCharId] = useState<string | null>(null)
  const effectiveCharacterId =
    initialCharacterId && detachedCharId !== initialCharacterId ? initialCharacterId : undefined

  const boundCharacterQuery = useQuery({
    queryKey: ['user-character-detail', user?.id ?? null, effectiveCharacterId],
    enabled: Boolean(user && effectiveCharacterId),
    staleTime: 20_000,
    queryFn: () => fetchCharacterDetailApi(effectiveCharacterId!),
  })
  const boundCharacter = boundCharacterQuery.data?.character ?? null
  const syncedBoundCharRef = useRef<string | null>(null)

  const authPromptedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user) return
    const key = effectiveCharacterId
      ? `char:${effectiveCharacterId}`
      : initialSourceUrl?.startsWith('/api/files/')
        ? `src:${initialSourceUrl}`
        : null
    if (!key || authPromptedRef.current === key) return
    authPromptedRef.current = key
    toast.info('请先登录后继续加载带入素材')
    openAuthModal('login')
  }, [bootstrapLoaded, user, effectiveCharacterId, initialSourceUrl, openAuthModal])

  const handleBindResultAsCharacterAnchor = async () => {
    if (!boundCharacter || !result?.imageUrl || bindingAnchorBusy) return
    setBindingAnchorBusy(true)
    const isStickerMode = mode === 'stickers'
    try {
      const res = await addCharacterItemApi(boundCharacter.id, {
        kind: isStickerMode ? 'sticker' : 'sheet',
        title: isStickerMode
          ? result.title || `${boundCharacter.name} · 表情包`
          : `${boundCharacter.name} · ${activeResultSheetLayout.label}`,
        imageUrl: result.imageUrl,
        sourceJobId: result.job?.id ?? null,
        setAsAnchor: !isStickerMode,
      })
      playInkStamp()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, boundCharacter.id],
        }),
      ])
      toast.success(
        isStickerMode
          ? res.alreadyExists
            ? `这张表情包已在 @${boundCharacter.name} 的演员卡中`
            : `已将表情包存回 @${boundCharacter.name}`
          : `已设为 @${boundCharacter.name} 的默认设定图`,
        {
          action: {
            label: '返回演员卡',
            onClick: () => void navigate({ to: '/cast', search: { id: boundCharacter.id } }),
          },
        }
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isStickerMode ? '保存表情包失败' : '保存设定图失败')
    } finally {
      setBindingAnchorBusy(false)
    }
  }

  // 合并后台可配置的公开选项目录（绝不含英文提示词）
  const configuredLayouts = useMemo(() => {
    const map = new Map(toolCatalog?.sheetLayouts.map((item) => [item.id, item]))
    const list = SHEET_LAYOUTS.map((base) => {
      const ov = map.get(base.id)
      return {
        ...base,
        label: ov?.label || base.label,
        subtitle: ov?.subtitle || base.subtitle,
        enabled: ov ? ov.enabled : true,
      }
    }).filter((item) => item.enabled)
    return list.length > 0 ? list : SHEET_LAYOUTS.map((l) => ({ ...l, enabled: true }))
  }, [toolCatalog])

  const configuredPoses = useMemo(() => {
    const map = new Map(toolCatalog?.sheetPoses.map((item) => [item.id, item]))
    const list = SHEET_POSE_SPECS.map((base) => {
      const ov = map.get(base.id)
      return {
        ...base,
        label: ov?.label || base.label,
        hint: ov?.hint || base.hint,
        enabled: ov ? ov.enabled : true,
      }
    }).filter((item) => item.enabled)
    return list.length > 0 ? list : SHEET_POSE_SPECS.map((p) => ({ ...p, enabled: true }))
  }, [toolCatalog])

  const configuredAddons = useMemo(() => {
    const map = new Map(toolCatalog?.sheetAddons.map((item) => [item.id, item]))
    return SHEET_ADDONS.map((base) => {
      const ov = map.get(base.id)
      const baseSubMap = new Map(base.subOptions.map((o) => [o.id, o]))
      const subOptions =
        ov && ov.subOptions.length > 0
          ? ov.subOptions.map((o) => ({
              ...o,
              fullBodyOnly: o.fullBodyOnly ?? baseSubMap.get(o.id)?.fullBodyOnly,
            }))
          : base.subOptions.map((o) => ({
              id: o.id,
              label: o.label,
              defaultSelected: base.defaultOptionIds.includes(o.id),
              fullBodyOnly: o.fullBodyOnly,
            }))
      return {
        ...base,
        label: ov?.label || base.label,
        enabled: ov ? ov.enabled : true,
        subOptions,
      }
    }).filter((item) => item.enabled)
  }, [toolCatalog])

  const addonLabelMap = useMemo(() => {
    const out: Partial<Record<SheetAddonId, string>> = {}
    for (const a of configuredAddons) out[a.id] = a.label
    return out
  }, [configuredAddons])

  const addonOptionsMap = useMemo(() => {
    const out: Partial<
      Record<
        SheetAddonId,
        ReadonlyArray<{
          id: string
          label: string
          defaultSelected?: boolean
          fullBodyOnly?: boolean
        }>
      >
    > = {}
    for (const a of configuredAddons) out[a.id] = a.subOptions
    return out
  }, [configuredAddons])

  const configuredStickerStyles = useMemo(() => {
    const map = new Map(toolCatalog?.stickerStyles.map((item) => [item.id, item]))
    const list = STICKER_STYLES.map((base) => {
      const ov = map.get(base.id)
      return {
        ...base,
        label: ov?.label || base.label,
        hint: ov?.hint || base.hint,
        enabled: ov ? ov.enabled : true,
      }
    }).filter((item) => item.enabled)
    return list.length > 0 ? list : STICKER_STYLES.map((s) => ({ ...s, enabled: true }))
  }, [toolCatalog])

  const configuredStickerThemes = useMemo(() => {
    if (toolCatalog?.stickerThemes && toolCatalog.stickerThemes.length > 0) {
      return toolCatalog.stickerThemes
    }
    return STICKER_THEMES.map((t) => ({
      id: t.id,
      label: t.label,
      cells: t.cells.map((c) => ({ ...c })),
    }))
  }, [toolCatalog])

  // 角色设定与表情包会话恢复（刷新/误触导航后保留参考图、排版参数与本轮结果）
  const [initialSheetSession] = useState<SheetSessionState | null>(() =>
    mode === 'turnaround' ? loadSheetSession() : null
  )
  const [initialStickerSession] = useState<StickerSessionState | null>(() =>
    mode === 'stickers' ? loadStickerSession() : null
  )
  const activeInitialSession =
    mode === 'turnaround' ? initialSheetSession : initialStickerSession
  const restoredUserIdRef = useRef<string | null>(
    typeof activeInitialSession?.userId === 'string' ? activeInitialSession.userId : null
  )
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)
  const initialSourceDiffersFromSession = Boolean(
    initialSourceUrl &&
      activeInitialSession?.source?.previewUrl !== initialSourceUrl &&
      activeInitialSession?.source?.uploadedUrl !== initialSourceUrl
  )

  const [source, setSource] = useState<SourceDraft | null>(() => {
    if (initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))) {
      return {
        previewUrl: initialSourceUrl,
        uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
        r2Key: initialSourceUrl.startsWith('/api/files/')
          ? initialSourceUrl.slice('/api/files/'.length)
          : undefined,
        filename: 'character.png',
        sourceBadge: '已带入',
      }
    }
    const savedSrc = mode === 'turnaround' ? initialSheetSession?.source : initialStickerSession?.source
    if (
      savedSrc &&
      typeof savedSrc.previewUrl === 'string' &&
      savedSrc.previewUrl &&
      !savedSrc.previewUrl.startsWith('blob:')
    ) {
      return {
        previewUrl: savedSrc.previewUrl,
        uploadedUrl: typeof savedSrc.uploadedUrl === 'string' ? savedSrc.uploadedUrl : undefined,
        r2Key: typeof savedSrc.r2Key === 'string' ? savedSrc.r2Key : undefined,
        filename: typeof savedSrc.filename === 'string' ? savedSrc.filename : 'character.png',
        sourceBadge: typeof savedSrc.sourceBadge === 'string' ? savedSrc.sourceBadge : undefined,
      }
    }
    return null
  })
  const sourcePreviewRef = useRef<string | undefined>(source?.previewUrl)
  useEffect(() => {
    sourcePreviewRef.current = source?.previewUrl
  }, [source?.previewUrl])

  useEffect(() => {
    if (!boundCharacter || initialSourceUrl) return
    if (syncedBoundCharRef.current === boundCharacter.id) return
    syncedBoundCharRef.current = boundCharacter.id
    const url =
      mode === 'stickers'
        ? boundCharacter.anchorUrl || boundCharacter.coverUrl
        : boundCharacter.coverUrl
    const prevUrl = sourcePreviewRef.current
    window.queueMicrotask(() => {
      if (prevUrl !== url) {
        setResult(null)
        setSheetVersions([])
        setSlicedTiles([])
        setSpecCardName('')
        setSavedVaultUrls([])
        setErrorMessage('')
        setPendingJob(null)
        patchKitSession(mode, (s) => ({
          ...s,
          result: null,
          sheetVersions: [],
          pendingJob: null,
        }))
      }
      setSource({
        previewUrl: url,
        uploadedUrl: url.startsWith('/api/files/') ? url : undefined,
        r2Key: url.startsWith('/api/files/') ? url.slice('/api/files/'.length) : undefined,
        filename: `${boundCharacter.name}.png`,
        sourceBadge: `@${boundCharacter.name}`,
      })
    })
  }, [boundCharacter, initialSourceUrl, mode])
  const [dragOver, setDragOver] = useState(false)
  const [failedSourceUrl, setFailedSourceUrl] = useState<string | null>(null)
  const sourceLoadError = Boolean(source && failedSourceUrl === source.previewUrl)

  // 角色设定图参数
  const [sheetLayoutId, setSheetLayoutId] = useState<SheetLayoutId>(() =>
    initialSheetSession?.sheetLayoutId &&
    SHEET_LAYOUTS.some((l) => l.id === initialSheetSession.sheetLayoutId)
      ? initialSheetSession.sheetLayoutId
      : 'three-view'
  )
  const [sheetPoseSpecId, setSheetPoseSpecId] = useState<SheetPoseSpecId>(() =>
    initialSheetSession?.sheetPoseSpecId &&
    SHEET_POSE_SPECS.some((p) => p.id === initialSheetSession.sheetPoseSpecId)
      ? initialSheetSession.sheetPoseSpecId
      : 'natural'
  )
  const [sheetAspectRatio, setSheetAspectRatio] = useState<SheetAspectRatioId>(() =>
    initialSheetSession?.sheetAspectRatio === '4:3' ||
    initialSheetSession?.sheetAspectRatio === '3:4'
      ? initialSheetSession.sheetAspectRatio
      : '16:9'
  )
  const [sheetAddonIds, setSheetAddonIds] = useState<SheetAddonId[]>(() => {
    if (!Array.isArray(initialSheetSession?.sheetAddonIds)) return []
    const valid = new Set(SHEET_ADDONS.map((a) => a.id))
    return initialSheetSession.sheetAddonIds.filter((id) => valid.has(id))
  })
  const [addonSelections, setAddonSelections] = useState<SheetAddonSelectionsMap>(() => {
    const base = createDefaultAddonSelections()
    const saved = initialSheetSession?.addonSelections
    if (saved && typeof saved === 'object') {
      for (const addon of SHEET_ADDONS) {
        const entry = saved[addon.id]
        if (entry && Array.isArray(entry.optionIds) && entry.optionIds.length > 0) {
          base[addon.id] = {
            optionIds: entry.optionIds.filter((x): x is string => typeof x === 'string'),
          }
        }
      }
    }
    return base
  })
  const [focusedAddonId, setFocusedAddonId] = useState<SheetAddonId | null>(() =>
    Array.isArray(initialSheetSession?.sheetAddonIds) &&
    initialSheetSession.sheetAddonIds.length > 0
      ? initialSheetSession.sheetAddonIds[0]!
      : null
  )
  const [blueprintArrangement, setBlueprintArrangement] = useState<BlueprintArrangement>(() =>
    initialSheetSession?.blueprintArrangement === 'right-main' ||
    initialSheetSession?.blueprintArrangement === 'top-main' ||
    initialSheetSession?.blueprintArrangement === 'bottom-main'
      ? initialSheetSession.blueprintArrangement
      : 'left-main'
  )
  const [blueprintBlocks, setBlueprintBlocks] = useState<SheetBlueprintBlock[]>(() => {
    const valid = new Set(SHEET_ADDONS.map((a) => a.id))
    const restoredAddons = Array.isArray(initialSheetSession?.sheetAddonIds)
      ? initialSheetSession.sheetAddonIds.filter((id) => valid.has(id))
      : []
    const restoredArrangement: BlueprintArrangement =
      initialSheetSession?.blueprintArrangement === 'right-main' ||
      initialSheetSession?.blueprintArrangement === 'top-main' ||
      initialSheetSession?.blueprintArrangement === 'bottom-main'
        ? initialSheetSession.blueprintArrangement
        : 'left-main'
    return autoLayoutBlueprintBlocks(restoredAddons, restoredArrangement)
  })

  // 表情包参数（始终保留最大格数 MAX_STICKER_CELLS；null 表示直接跟随当前主题默认文案，免去异步同步 effect）
  const [stickerGridId, setStickerGridId] = useState<StickerGridId>(
    () => initialStickerSession?.stickerGridId ?? '3x3'
  )
  const [stickerStyleId, setStickerStyleId] = useState<StickerStyleId>(
    () => initialStickerSession?.stickerStyleId ?? 'chibi'
  )
  const [stickerThemeId, setStickerThemeId] = useState<string>(
    () => initialStickerSession?.stickerThemeId ?? 'daily'
  )
  const [customStickerCells, setCustomStickerCells] = useState<StickerCellScript[] | null>(() =>
    Array.isArray(initialStickerSession?.customStickerCells) &&
    initialStickerSession.customStickerCells.length === MAX_STICKER_CELLS
      ? initialStickerSession.customStickerCells
      : null
  )
  const [scriptEditorOpen, setScriptEditorOpen] = useState(false)

  const [extraNote, setExtraNote] = useState(() =>
    mode === 'turnaround' && typeof initialSheetSession?.extraNote === 'string'
      ? initialSheetSession.extraNote
      : ''
  )
  const [selectedBrushKey, setSelectedBrushKey] = useState('')
  const [brushDrawerOpen, setBrushDrawerOpen] = useState(false)

  // 运行与产出
  const initialPendingJob: PendingKitJob | null = (() => {
    if (initialSourceDiffersFromSession) return null
    const raw =
      mode === 'turnaround' ? initialSheetSession?.pendingJob : initialStickerSession?.pendingJob
    return raw && raw.mode === mode && typeof raw.jobId === 'string' && raw.jobId.trim()
      ? raw
      : null
  })()
  const [pendingJob, setPendingJob] = useState<PendingKitJob | null>(() => initialPendingJob)
  const [running, setRunning] = useState(() => Boolean(initialPendingJob))
  const [progressText, setProgressText] = useState(
    () => initialPendingJob?.progressText || (initialPendingJob ? '正在恢复生成进度…' : '')
  )
  const [result, setResult] = useState<ResultSnapshot | null>(() => {
    if (initialSourceDiffersFromSession) return null
    if (mode === 'turnaround') {
      const savedSheet = initialSheetSession?.result
      if (
        savedSheet &&
        savedSheet.mode === 'turnaround' &&
        typeof savedSheet.imageUrl === 'string' &&
        savedSheet.imageUrl &&
        !savedSheet.imageUrl.startsWith('blob:')
      ) {
        return savedSheet
      }
      return null
    }
    const saved = initialStickerSession?.result
    if (
      mode === 'stickers' &&
      saved &&
      saved.mode === 'stickers' &&
      typeof saved.imageUrl === 'string' &&
      saved.imageUrl &&
      !saved.imageUrl.startsWith('blob:')
    ) {
      return saved
    }
    return null
  })
  const [errorMessage, setErrorMessage] = useState('')

  // 表情包后处理台（纯前端 0 积分透明抠底 + 自由拖拽配字，统一 512×512 高清输出）
  const [removeBg, setRemoveBg] = useState(
    () => initialStickerSession?.removeBg ?? true
  )
  const [captionStyle, setCaptionStyle] = useState<StickerCaptionStyle>(
    () => initialStickerSession?.captionStyle ?? 'pop-outline'
  )
  const [captionFont, setCaptionFont] = useState<StickerCaptionFont>(
    () => initialStickerSession?.captionFont ?? 'sans'
  )
  const [captionColor, setCaptionColor] = useState<StickerCaptionColor>(
    () => normalizeCaptionHex(initialStickerSession?.captionColor)
  )
  const [captionScale, setCaptionScale] = useState<number>(() =>
    typeof initialStickerSession?.captionScale === 'number'
      ? Math.max(70, Math.min(140, initialStickerSession.captionScale))
      : 100
  )
  const [directSliceCaptionStyle, setDirectSliceCaptionStyle] =
    useState<StickerCaptionStyle>('none')
  const [captionPositions, setCaptionPositions] = useState<Record<number, StickerCaptionCoord>>(
    () =>
      !initialSourceDiffersFromSession &&
      initialStickerSession?.captionPositions &&
      typeof initialStickerSession.captionPositions === 'object'
        ? initialStickerSession.captionPositions
        : {}
  )
  const [slicing, setSlicing] = useState(false)
  const [sliceError, setSliceError] = useState('')
  const [sliceRetrySeq, setSliceRetrySeq] = useState(0)
  const [slicedTiles, setSlicedTiles] = useState<SlicedGridTile[]>([])
  const [copiedTileIdx, setCopiedTileIdx] = useState<number | null>(null)
  const [packingZip, setPackingZip] = useState(false)

  // 设定图后处理台（色卡提取 + 角色名设定卡 + 整图去白底 + 整图存私人库 + 本轮多版切换）
  const [sheetVersions, setSheetVersions] = useState<ResultSnapshot[]>(() =>
    !initialSourceDiffersFromSession &&
    mode === 'turnaround' &&
    Array.isArray(initialSheetSession?.sheetVersions)
      ? initialSheetSession.sheetVersions
          .filter(
            (v) =>
              v &&
              v.mode === 'turnaround' &&
              typeof v.imageUrl === 'string' &&
              v.imageUrl &&
              !v.imageUrl.startsWith('blob:')
          )
          .slice(0, 6)
      : []
  )
  const [sheetPaletteState, setSheetPaletteState] = useState<{ url: string; colors: string[] }>({
    url: '',
    colors: [],
  })
  const [specCardName, setSpecCardName] = useState(() =>
    !initialSourceDiffersFromSession &&
    mode === 'turnaround' &&
    typeof initialSheetSession?.specCardName === 'string'
      ? initialSheetSession.specCardName
      : ''
  )
  const [savingSheetToVault, setSavingSheetToVault] = useState(false)
  const [savedVaultUrls, setSavedVaultUrls] = useState<string[]>(() => {
    if (initialSourceDiffersFromSession) return []
    const list =
      mode === 'turnaround'
        ? initialSheetSession?.savedVaultUrls
        : initialStickerSession?.savedVaultUrls
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string') : []
  })
  const savedSheetToVault = Boolean(result && savedVaultUrls.includes(result.imageUrl))
  const [exportingSpecCard, setExportingSpecCard] = useState(false)
  const [exportingAlphaSheet, setExportingAlphaSheet] = useState(false)
  const [copiedHex, setCopiedHex] = useState<string | null>(null)

  // 弹窗
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('works')
  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)
  const [saveCharOpen, setSaveCharOpen] = useState(false)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const directSliceInputRef = useRef<HTMLInputElement | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const resumedJobIdRef = useRef<string | null>(null)
  const flushSessionDraftRef = useRef<(() => void) | null>(null)
  const sessionDraftDirtyRef = useRef(false)
  const latestPendingJobRef = useRef<PendingKitJob | null>(pendingJob)
  useEffect(() => {
    latestPendingJobRef.current = pendingJob
  }, [pendingJob])
  const cellCaptionInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const pendingFocusCellIdxRef = useRef<number | null>(null)
  const tileUrlsRef = useRef<string[]>([])
  const lastSliceScopeRef = useRef<string>('')
  const objectUrlRef = useRef<string | null>(null)
  const directSliceUrlRef = useRef<string | null>(null)
  const zoomBlobUrlRef = useRef<string | null>(null)
  const topConsoleRef = useRef<HTMLDivElement | null>(null)
  const resultSectionRef = useRef<HTMLElement | null>(null)
  const syncedInitialSourceRef = useRef<string | undefined>(
    initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))
      ? initialSourceUrl
      : undefined
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (sessionDraftDirtyRef.current) {
        sessionDraftDirtyRef.current = false
        flushSessionDraftRef.current?.()
      }
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      // 切页时不中断云端生成流，由 sessionStorage 承接任务进度与成图回写
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      if (directSliceUrlRef.current) URL.revokeObjectURL(directSliceUrlRef.current)
      if (zoomBlobUrlRef.current) URL.revokeObjectURL(zoomBlobUrlRef.current)
      tileUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      tileUrlsRef.current = []
    }
  }, [])

  // 账号切换、退出登录或过期会话重载时清理会话缓存与上一用户的现场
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
      sessionDraftDirtyRef.current = false
      flushSessionDraftRef.current = null
      latestPendingJobRef.current = null
      resumedJobIdRef.current = null
      syncedInitialSourceRef.current = undefined
      authPromptedRef.current = null
      try {
        window.sessionStorage.removeItem(SHEET_SESSION_KEY)
        window.sessionStorage.removeItem(STICKER_SESSION_KEY)
      } catch {
        // ignore storage errors
      }
      controllerRef.current?.abort()
      controllerRef.current = null
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      if (directSliceUrlRef.current) {
        URL.revokeObjectURL(directSliceUrlRef.current)
        directSliceUrlRef.current = null
      }
      tileUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      tileUrlsRef.current = []
      lastSliceScopeRef.current = ''
      setPendingJob(null)
      setRunning(false)
      setProgressText('')
      setSource(null)
      setFailedSourceUrl(null)
      setResult(null)
      setSlicedTiles([])
      setSliceError('')
      setSheetVersions([])
      setSpecCardName('')
      setSavedVaultUrls([])
      setCaptionPositions({})
      setErrorMessage('')
    } else if (curUserId !== null && restoredUserIdRef.current === null) {
      restoredUserIdRef.current = curUserId
    }
  }, [bootstrapLoaded, user?.id])

  // 路由停留在本页时若外部带入新的 ?source= 参数，自动同步参考图并清理旧结果
  useEffect(() => {
    if (!initialSourceUrl || initialSourceUrl === syncedInitialSourceRef.current) return
    if (initialSourceUrl.startsWith('/api/files/') && !user) return
    syncedInitialSourceRef.current = initialSourceUrl
    setSource({
      previewUrl: initialSourceUrl,
      uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
      r2Key: initialSourceUrl.startsWith('/api/files/')
        ? initialSourceUrl.slice('/api/files/'.length)
        : undefined,
      filename: 'character.png',
      sourceBadge: '已带入',
    })
    setFailedSourceUrl(null)
    setErrorMessage('')
    setPendingJob(null)
    resumedJobIdRef.current = null
    setResult(null)
    setSheetVersions([])
    setSpecCardName('')
    setSavedVaultUrls([])
    setCaptionPositions({})
    setSlicedTiles([])
    setSliceError('')
    lastSliceScopeRef.current = ''
    patchKitSession(mode, (s) => ({
      ...s,
      pendingJob: null,
      result: null,
      sheetVersions: [],
      specCardName: '',
      savedVaultUrls: [],
      captionPositions: {},
    }))
  }, [initialSourceUrl, mode, user])

  const activeSheetLayout = useMemo(
    () => configuredLayouts.find((l) => l.id === sheetLayoutId) ?? configuredLayouts[0]!,
    [configuredLayouts, sheetLayoutId]
  )
  const activeSheetPose = useMemo(
    () => configuredPoses.find((p) => p.id === sheetPoseSpecId) ?? configuredPoses[0]!,
    [configuredPoses, sheetPoseSpecId]
  )
  const activeStickerGrid = useMemo(
    () => STICKER_GRIDS.find((g) => g.id === stickerGridId) ?? STICKER_GRIDS[1]!,
    [stickerGridId]
  )
  const activeStickerStyle = useMemo(
    () =>
      configuredStickerStyles.find((s) => s.id === stickerStyleId) ?? configuredStickerStyles[0]!,
    [configuredStickerStyles, stickerStyleId]
  )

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

  const isOriginal4x3 =
    mode === 'stickers' && activeStickerStyle.id === 'original' && stickerGridId === '4x3'

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)),
    [history]
  )

  const activeStickerThemeId = useMemo(() => {
    if (configuredStickerThemes.some((t) => t.id === stickerThemeId)) return stickerThemeId
    return configuredStickerThemes[0]?.id ?? 'daily'
  }, [configuredStickerThemes, stickerThemeId])

  const themeDefaultCells = useMemo<StickerCellScript[]>(() => {
    const theme =
      configuredStickerThemes.find((t) => t.id === activeStickerThemeId) ??
      configuredStickerThemes[0]
    const base = theme?.cells ?? []
    const out: StickerCellScript[] = []
    for (let i = 0; i < MAX_STICKER_CELLS; i++) {
      const cell = base[i]
      out.push(cell ? { action: cell.action, caption: cell.caption } : { action: '', caption: '' })
    }
    return out
  }, [activeStickerThemeId, configuredStickerThemes])

  const stickerCells = customStickerCells ?? themeDefaultCells
  const cellsCustomized = customStickerCells !== null

  // 点击预览小标签展开编辑器后，自动聚焦并滚动到对应格的配字输入框
  useEffect(() => {
    if (!scriptEditorOpen || pendingFocusCellIdxRef.current === null) return
    const idx = pendingFocusCellIdxRef.current
    pendingFocusCellIdxRef.current = null
    window.requestAnimationFrame(() => {
      const input = cellCaptionInputRefs.current[idx]
      if (input) {
        input.scrollIntoView({ block: 'nearest', behavior: prefersReduced ? 'auto' : 'smooth' })
        input.focus()
        input.select()
      }
    })
  }, [prefersReduced, scriptEditorOpen])

  const updateStickerCell = (idx: number, patch: Partial<StickerCellScript>) => {
    setCustomStickerCells((prev) =>
      (prev ?? themeDefaultCells).map((c, i) => (i === idx ? { ...c, ...patch } : c))
    )
  }

  const handleSelectStickerGrid = (nextGrid: StickerGridId) => {
    playBrassDialTick()
    setStickerGridId(nextGrid)
    const spec = STICKER_GRIDS.find((g) => g.id === nextGrid) ?? STICKER_GRIDS[1]!
    // 仅在无云端成图或处于本地导入切图模式时清理越界定位，避免预览 3×3 成图时误毁 #5~#9 位置
    if (!result || result.job === null) {
      setCaptionPositions((prev) => {
        const keys = Object.keys(prev)
        if (!keys.some((k) => Number(k) >= spec.count)) return prev
        const next: Record<number, StickerCaptionCoord> = {}
        for (const k of keys) {
          const idx = Number(k)
          if (idx >= 0 && idx < spec.count) next[idx] = prev[idx]!
        }
        return next
      })
    }
    // 本地导入的网格图支持随时改切图格数
    setResult((prev) =>
      prev && prev.mode === 'stickers' && prev.job === null
        ? { ...prev, stickerGridId: nextGrid, title: `${spec.label} 网格` }
        : prev
    )
  }

  const handleSelectStickerTheme = (nextTheme: string) => {
    playBrassDialTick()
    setStickerThemeId(nextTheme)
    setCustomStickerCells(null)
  }

  const handleResetStickerCells = () => {
    playMechanicalSwitch(0.96)
    setCustomStickerCells(null)
  }

  const handleSelectSheetLayout = (nextLayoutId: SheetLayoutId) => {
    playBrassDialTick()
    setSheetLayoutId(nextLayoutId)
    const compatibleAddons = sheetAddonIds.filter((id) =>
      isAddonCompatibleWithLayout(id, nextLayoutId)
    )
    if (compatibleAddons.length !== sheetAddonIds.length) {
      setSheetAddonIds(compatibleAddons)
      setBlueprintBlocks(autoLayoutBlueprintBlocks(compatibleAddons, blueprintArrangement))
      if (focusedAddonId && !compatibleAddons.includes(focusedAddonId)) {
        setFocusedAddonId(compatibleAddons[compatibleAddons.length - 1] ?? null)
      }
    }
    // 切到半身视图时，若某附带特写仅选了全身子项，自动补选半身适用项避免空选
    if (SHEET_LAYOUTS.find((l) => l.id === nextLayoutId)?.isBust) {
      setAddonSelections((prev) => {
        let changed = false
        const next = { ...prev }
        for (const addon of configuredAddons) {
          if (!isAddonCompatibleWithLayout(addon.id, nextLayoutId)) continue
          const curIds = prev[addon.id]?.optionIds ?? []
          const kept = curIds.filter((id) =>
            isAddonSubOptionCompatibleWithLayout(addon.id, id, nextLayoutId)
          )
          if (kept.length > 0) continue
          const fallback = addon.subOptions.find((o) =>
            isAddonSubOptionCompatibleWithLayout(addon.id, o.id, nextLayoutId)
          )
          if (fallback) {
            next[addon.id] = { optionIds: [fallback.id] }
            changed = true
          }
        }
        return changed ? next : prev
      })
    }
  }

  const handleChangeSheetAspectRatio = (nextRatio: SheetAspectRatioId) => {
    setSheetAspectRatio(nextRatio)
    const nextArr: BlueprintArrangement =
      nextRatio === '3:4' &&
      (blueprintArrangement === 'left-main' || blueprintArrangement === 'right-main')
        ? 'top-main'
        : blueprintArrangement
    if (nextArr !== blueprintArrangement) {
      setBlueprintArrangement(nextArr)
      setBlueprintBlocks(autoLayoutBlueprintBlocks(sheetAddonIds, nextArr))
    }
  }

  const handleToggleSheetAddon = (addonId: SheetAddonId) => {
    if (!isAddonCompatibleWithLayout(addonId, activeSheetLayout.id)) return
    const exists = sheetAddonIds.includes(addonId)
    const nextAddons = exists
      ? sheetAddonIds.filter((id) => id !== addonId)
      : [...sheetAddonIds, addonId]
    playMechanicalSwitch(exists ? 0.92 : 1.06)
    setSheetAddonIds(nextAddons)
    setBlueprintBlocks(autoLayoutBlueprintBlocks(nextAddons, blueprintArrangement))
    if (!exists) {
      setFocusedAddonId(addonId)
    } else if (focusedAddonId === addonId) {
      setFocusedAddonId(nextAddons[nextAddons.length - 1] ?? null)
    }
  }

  const handleToggleAddonSubOption = (addonId: SheetAddonId, optionId: string) => {
    if (!isAddonSubOptionCompatibleWithLayout(addonId, optionId, activeSheetLayout.id)) return
    const cur = addonSelections[addonId]
    const validIds = new Set(
      (addonOptionsMap[addonId] ?? [])
        .filter((o) => isAddonSubOptionCompatibleWithLayout(addonId, o.id, activeSheetLayout.id))
        .map((o) => o.id)
    )
    const activeValidIds =
      validIds.size > 0 ? cur.optionIds.filter((id) => validIds.has(id)) : cur.optionIds
    const exists = activeValidIds.includes(optionId)
    if (exists && activeValidIds.length <= 1) {
      toast.info('至少保留 1 项，不需要可点击对应标签取消')
      return
    }
    playBrassDialTick()
    const nextIds = exists
      ? activeValidIds.filter((id) => id !== optionId)
      : [...activeValidIds, optionId]
    setAddonSelections((prev) => ({
      ...prev,
      [addonId]: { optionIds: nextIds },
    }))
  }

  const handleAutoLayoutBlueprint = (arrangement: BlueprintArrangement) => {
    setBlueprintArrangement(arrangement)
    setBlueprintBlocks(autoLayoutBlueprintBlocks(sheetAddonIds, arrangement))
  }

  const handleCommitMagneticReflow = (next: {
    arrangement: BlueprintArrangement
    addonOrder: SheetAddonId[]
    blocks: SheetBlueprintBlock[]
  }) => {
    setBlueprintArrangement(next.arrangement)
    setSheetAddonIds(next.addonOrder)
    setBlueprintBlocks(next.blocks)
  }

  const visibleSheetPresets = useMemo(() => {
    const enabledLayoutIds = new Set(configuredLayouts.map((l) => l.id))
    return SHEET_BLUEPRINT_PRESETS.filter((p) => enabledLayoutIds.has(p.layoutId))
  }, [configuredLayouts])

  const handleApplySheetPreset = (preset: SheetBlueprintPreset) => {
    playMechanicalSwitch(1.04)
    const enabledAddonIds = new Set(configuredAddons.map((a) => a.id))
    const enabledPoseIds = new Set(configuredPoses.map((p) => p.id))
    const nextLayoutId = configuredLayouts.some((l) => l.id === preset.layoutId)
      ? preset.layoutId
      : configuredLayouts[0]!.id
    const nextPoseId = enabledPoseIds.has(preset.poseSpecId)
      ? preset.poseSpecId
      : configuredPoses[0]!.id
    const nextAddons = preset.addonIds.filter((id) => enabledAddonIds.has(id))
    const nextArrangement: BlueprintArrangement =
      sheetAspectRatio === '3:4' &&
      nextAddons.length > 0 &&
      (preset.arrangement === 'left-main' || preset.arrangement === 'right-main')
        ? 'top-main'
        : preset.arrangement
    setSheetLayoutId(nextLayoutId)
    setSheetPoseSpecId(nextPoseId)
    setBlueprintArrangement(nextArrangement)
    setSheetAddonIds(nextAddons)
    setBlueprintBlocks(autoLayoutBlueprintBlocks(nextAddons, nextArrangement))
    const nextSelections = createDefaultAddonSelections()
    for (const addon of configuredAddons) {
      const cfgDefaults = addon.subOptions.filter((o) => o.defaultSelected).map((o) => o.id)
      if (cfgDefaults.length > 0) {
        nextSelections[addon.id] = { optionIds: cfgDefaults }
      }
    }
    if (preset.addonOptionOverrides) {
      for (const [addonId, optIds] of Object.entries(preset.addonOptionOverrides) as Array<
        [SheetAddonId, readonly string[] | undefined]
      >) {
        if (optIds && enabledAddonIds.has(addonId)) {
          const validIds = new Set((addonOptionsMap[addonId] ?? []).map((o) => o.id))
          const filtered = validIds.size > 0 ? optIds.filter((id) => validIds.has(id)) : [...optIds]
          if (filtered.length > 0) {
            nextSelections[addonId] = { optionIds: filtered }
          }
        }
      }
    }
    setAddonSelections(nextSelections)
    setFocusedAddonId(nextAddons[0] ?? null)
  }

  const activeSheetPresetId = useMemo(() => {
    const enabledAddonIds = new Set(configuredAddons.map((a) => a.id))
    return (
      visibleSheetPresets.find((p) => {
        if (p.layoutId !== activeSheetLayout.id) return false
        const layout = SHEET_LAYOUTS.find((l) => l.id === p.layoutId)
        const poseMatches = !layout?.supportsPoseSpec || p.poseSpecId === activeSheetPose.id
        const expectedAddons = p.addonIds.filter((id) => enabledAddonIds.has(id))
        const expectedArrangement: BlueprintArrangement =
          sheetAspectRatio === '3:4' &&
          expectedAddons.length > 0 &&
          (p.arrangement === 'left-main' || p.arrangement === 'right-main')
            ? 'top-main'
            : p.arrangement
        const arrMatches = expectedAddons.length === 0 || blueprintArrangement === expectedArrangement
        return (
          poseMatches &&
          arrMatches &&
          expectedAddons.length === sheetAddonIds.length &&
          expectedAddons.every((id, idx) => sheetAddonIds[idx] === id)
        )
      })?.id ?? null
    )
  }, [
    activeSheetLayout.id,
    activeSheetPose.id,
    blueprintArrangement,
    configuredAddons,
    sheetAddonIds,
    sheetAspectRatio,
    visibleSheetPresets,
  ])

  const activeFocusedAddonSpec = useMemo(() => {
    if (!focusedAddonId || !sheetAddonIds.includes(focusedAddonId)) return null
    return configuredAddons.find((a) => a.id === focusedAddonId) ?? null
  }, [configuredAddons, focusedAddonId, sheetAddonIds])

  // 表情包实时后处理（切图 + 透明抠底 + 高清中文配字，全浏览器端 0 积分）
  const activeResultGrid = useMemo(() => {
    const id = result?.stickerGridId ?? stickerGridId
    return STICKER_GRIDS.find((g) => g.id === id) ?? STICKER_GRIDS[1]!
  }, [result?.stickerGridId, stickerGridId])

  // 将当前角色设定会话写入 sessionStorage（跳过本地 blob 链接），刷新/切页返回不丢参考图、版面与版本
  useEffect(() => {
    if (mode !== 'turnaround') return
    const writeDraft = () => {
      try {
        const persistableSource =
          source && !source.previewUrl.startsWith('blob:')
            ? {
                previewUrl: source.previewUrl,
                uploadedUrl: source.uploadedUrl,
                r2Key: source.r2Key,
                filename: source.filename,
                sourceBadge: source.sourceBadge,
              }
            : source && source.uploadedUrl && !source.uploadedUrl.startsWith('blob:')
              ? {
                  previewUrl: source.uploadedUrl,
                  uploadedUrl: source.uploadedUrl,
                  r2Key: source.r2Key,
                  filename: source.filename,
                  sourceBadge: source.sourceBadge,
                }
              : null
        const persistableResult =
          result && result.mode === 'turnaround' && !result.imageUrl.startsWith('blob:')
            ? result
            : null
        const persistableVersions = sheetVersions
          .filter((v) => v.mode === 'turnaround' && !v.imageUrl.startsWith('blob:'))
          .slice(0, 6)
        const currentPending = latestPendingJobRef.current
        const payload: SheetSessionState = {
          userId: user?.id ?? restoredUserIdRef.current,
          source: persistableSource,
          sheetLayoutId,
          sheetPoseSpecId,
          sheetAspectRatio,
          sheetAddonIds,
          addonSelections,
          blueprintArrangement,
          blueprintBlocks,
          extraNote,
          specCardName,
          savedVaultUrls,
          sheetVersions: persistableVersions,
          result: persistableResult,
          pendingJob: currentPending && currentPending.mode === 'turnaround' ? currentPending : null,
        }
        window.sessionStorage.setItem(SHEET_SESSION_KEY, JSON.stringify(payload))
      } catch {
        // 忽略隐私模式或配额异常
      }
    }
    flushSessionDraftRef.current = writeDraft
    sessionDraftDirtyRef.current = true
    const timer = window.setTimeout(() => {
      sessionDraftDirtyRef.current = false
      writeDraft()
    }, 280)
    return () => window.clearTimeout(timer)
  }, [
    addonSelections,
    blueprintArrangement,
    blueprintBlocks,
    extraNote,
    mode,
    pendingJob,
    result,
    savedVaultUrls,
    sheetAddonIds,
    sheetAspectRatio,
    sheetLayoutId,
    sheetPoseSpecId,
    sheetVersions,
    source,
    specCardName,
    user?.id,
  ])

  // 将当前表情包精修会话防抖写入 sessionStorage（跳过本地 blob 链接），刷新不丢参考图、排版与拖拽位置
  useEffect(() => {
    if (mode !== 'stickers') return
    const writeDraft = () => {
      try {
        const persistableSource =
          source && !source.previewUrl.startsWith('blob:')
            ? {
                previewUrl: source.previewUrl,
                uploadedUrl: source.uploadedUrl,
                r2Key: source.r2Key,
                filename: source.filename,
                sourceBadge: source.sourceBadge,
              }
            : source && source.uploadedUrl && !source.uploadedUrl.startsWith('blob:')
              ? {
                  previewUrl: source.uploadedUrl,
                  uploadedUrl: source.uploadedUrl,
                  r2Key: source.r2Key,
                  filename: source.filename,
                  sourceBadge: source.sourceBadge,
                }
              : null
        const persistableResult =
          result && result.mode === 'stickers' && !result.imageUrl.startsWith('blob:')
            ? result
            : null
        const currentPending = latestPendingJobRef.current
        const payload: StickerSessionState = {
          userId: user?.id ?? restoredUserIdRef.current,
          source: persistableSource,
          stickerGridId,
          stickerStyleId,
          stickerThemeId,
          customStickerCells,
          removeBg,
          captionStyle,
          captionFont,
          captionColor,
          captionScale,
          captionPositions,
          savedVaultUrls,
          result: persistableResult,
          pendingJob: currentPending && currentPending.mode === 'stickers' ? currentPending : null,
        }
        window.sessionStorage.setItem(STICKER_SESSION_KEY, JSON.stringify(payload))
      } catch {
        // 忽略隐私模式或配额异常
      }
    }
    flushSessionDraftRef.current = writeDraft
    sessionDraftDirtyRef.current = true
    const timer = window.setTimeout(() => {
      sessionDraftDirtyRef.current = false
      writeDraft()
    }, 280)
    return () => window.clearTimeout(timer)
  }, [
    captionColor,
    captionFont,
    captionPositions,
    captionScale,
    captionStyle,
    customStickerCells,
    mode,
    pendingJob,
    removeBg,
    result,
    savedVaultUrls,
    source,
    stickerGridId,
    stickerStyleId,
    stickerThemeId,
    user?.id,
  ])

  // 仅在结果图、网格规格或去白底开关变化时切出 512×512 纯净角色图；配字与拖拽 0ms 纯前端实时生效
  useEffect(() => {
    if (!result || result.mode !== 'stickers') return
    let cancelled = false
    const sliceScope = `${result.imageUrl}|${activeResultGrid.rows}x${activeResultGrid.cols}`
    if (lastSliceScopeRef.current !== sliceScope) {
      lastSliceScopeRef.current = sliceScope
      const prevUrls = tileUrlsRef.current
      tileUrlsRef.current = []
      setSlicedTiles([])
      if (prevUrls.length > 0) {
        window.setTimeout(() => prevUrls.forEach((u) => URL.revokeObjectURL(u)), 200)
      }
    }
    setSliceError('')
    const timer = window.setTimeout(() => {
      setSlicing(true)
      sliceGridImage({
        imageUrl: result.imageUrl,
        rows: activeResultGrid.rows,
        cols: activeResultGrid.cols,
        trimRatio: 0.03,
        outputWidth: 512,
        outputHeight: 512,
        removeBackground: removeBg,
        bgTolerance: 16,
      })
        .then((tiles) => {
          if (cancelled) {
            tiles.forEach((t) => URL.revokeObjectURL(t.dataUrl))
            return
          }
          const prevUrls = tileUrlsRef.current
          tileUrlsRef.current = tiles.map((t) => t.dataUrl)
          setSlicedTiles(tiles)
          setSliceError('')
          if (prevUrls.length > 0) {
            window.setTimeout(() => prevUrls.forEach((u) => URL.revokeObjectURL(u)), 200)
          }
        })
        .catch((err) => {
          if (!cancelled) {
            const msg = err instanceof Error ? err.message : '自动切图失败'
            setSliceError(msg)
            toast.error(msg)
          }
        })
        .finally(() => {
          if (!cancelled) setSlicing(false)
        })
    }, 60)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeResultGrid.cols, activeResultGrid.rows, removeBg, result, sliceRetrySeq])

  // 设定图自动提取 5 色主色卡
  const activeResultSheetLayout = useMemo(() => {
    const id = result?.sheetLayoutId ?? sheetLayoutId
    return (
      configuredLayouts.find((l) => l.id === id) ??
      SHEET_LAYOUTS.find((l) => l.id === id) ??
      SHEET_LAYOUTS[0]!
    )
  }, [configuredLayouts, result?.sheetLayoutId, sheetLayoutId])

  useEffect(() => {
    if (!result || result.mode !== 'turnaround') return
    let cancelled = false
    const targetUrl = result.imageUrl
    extractPaletteFromImageUrl(targetUrl, 5)
      .then((colors) => {
        if (!cancelled) setSheetPaletteState({ url: targetUrl, colors })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [result])

  const visibleStickerTiles = result?.mode === 'stickers' ? slicedTiles : []
  const visiblePalette =
    result?.mode === 'turnaround' && sheetPaletteState.url === result.imageUrl
      ? sheetPaletteState.colors
      : []

  const resetWorkOutput = useCallback(() => {
    setErrorMessage('')
    setFailedSourceUrl(null)
    setPendingJob(null)
    resumedJobIdRef.current = null
    setResult(null)
    setSheetVersions([])
    setSlicedTiles([])
    setSliceError('')
    setSpecCardName('')
    setSavedVaultUrls([])
    setCaptionPositions({})
    lastSliceScopeRef.current = ''
    patchKitSession(mode, (s) => ({
      ...s,
      pendingJob: null,
      result: null,
      sheetVersions: [],
      specCardName: '',
      savedVaultUrls: [],
      captionPositions: {},
    }))
  }, [mode])

  const applyLocalFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith('image/')) {
        toast.error('请上传 PNG / JPG / WebP 等图片文件')
        return
      }
      if (file.size > 15 * 1024 * 1024) {
        toast.error('单张参考图请控制在 15 MB 以内')
        return
      }
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      const nextUrl = URL.createObjectURL(file)
      objectUrlRef.current = nextUrl
      if (initialCharacterId) setDetachedCharId(initialCharacterId)
      resetWorkOutput()
      setSource({
        previewUrl: nextUrl,
        file,
        filename: file.name || 'character.png',
        sourceBadge: '本地上传',
      })
      playInkStamp()
    },
    [initialCharacterId, resetWorkOutput]
  )

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (running || sourcePickerOpen || zoomUrl !== null || publishJob !== null) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          Boolean(target.closest('[role="dialog"]')))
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
            applyLocalFile(file)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [applyLocalFile, publishJob, running, sourcePickerOpen, zoomUrl])

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file && !running) applyLocalFile(file)
  }

  const handleClearSource = () => {
    if (running) return
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current)
      objectUrlRef.current = null
    }
    playMechanicalSwitch(0.92)
    if (initialCharacterId) setDetachedCharId(initialCharacterId)
    resetWorkOutput()
    setSource(null)
  }

  const handleDirectSliceUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || running) return
    if (!file.type.startsWith('image/')) {
      toast.error('请上传 PNG / JPG / WebP 等图片文件')
      return
    }
    if (directSliceUrlRef.current) URL.revokeObjectURL(directSliceUrlRef.current)
    const nextUrl = URL.createObjectURL(file)
    directSliceUrlRef.current = nextUrl
    setErrorMessage('')
    setCaptionPositions({})
    setDirectSliceCaptionStyle('none')
    setResult({
      mode: 'stickers',
      imageUrl: nextUrl,
      job: null,
      title: `${activeStickerGrid.label} 网格`,
      stickerGridId,
    })
    playInkStamp()
    toast.success(`已导入网格，按 ${activeStickerGrid.label} 切图`)
    window.setTimeout(() => {
      resultSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      })
    }, 60)
  }

  const handleDropFile = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (running) return
    const file = e.dataTransfer.files?.[0]
    if (file) applyLocalFile(file)
  }

  const handleSelectPickerImage = useCallback(
    ({
      imageUrl,
      title,
      sourceKind,
      sourceBadge,
    }: {
      imageUrl: string
      title: string
      sourceKind: 'gallery' | 'works' | 'vault'
      sourceBadge?: string
    }) => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      const ownedKey =
        (sourceKind === 'works' || sourceKind === 'vault') && imageUrl.startsWith('/api/files/')
          ? imageUrl.slice('/api/files/'.length)
          : undefined
      if (initialCharacterId) setDetachedCharId(initialCharacterId)
      resetWorkOutput()
      setSource({
        previewUrl: imageUrl,
        uploadedUrl: ownedKey ? imageUrl : undefined,
        r2Key: ownedKey,
        filename: `${title || 'character'}.png`,
        sourceBadge:
          sourceBadge ||
          (sourceKind === 'vault' ? '我的素材' : sourceKind === 'works' ? '我的作品' : '画廊'),
      })
      playInkStamp()
    },
    [initialCharacterId, resetWorkOutput]
  )

  const ensureSourceUploaded = useCallback(
    async (draft: SourceDraft): Promise<{ url: string; r2Key?: string }> => {
      if (draft.uploadedUrl && draft.r2Key) {
        return { url: draft.uploadedUrl, r2Key: draft.r2Key }
      }
      let fileToUpload = draft.file
      if (!fileToUpload) {
        try {
          const res = await fetch(draft.previewUrl, { credentials: 'include' })
          if (res.ok) {
            const blob = await res.blob()
            fileToUpload = new File([blob], draft.filename || 'character.png', {
              type: blob.type || 'image/png',
            })
          } else if (/^https:\/\//i.test(draft.previewUrl)) {
            return { url: draft.previewUrl }
          } else {
            throw new Error('读取角色参考图失败，请重新选择')
          }
        } catch (err) {
          if (/^https:\/\//i.test(draft.previewUrl)) {
            return { url: draft.previewUrl }
          }
          throw err instanceof Error && err.message.includes('读取角色参考图失败')
            ? err
            : new Error('读取角色参考图失败，请重新选择')
        }
      }
      const optimized = await compressReferenceBlob(fileToUpload, draft.filename || 'character.png')
      const uploaded = await uploadReferenceFileApi({
        file: optimized.file,
        filename: optimized.filename,
        purpose: 'extra',
      })
      const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
      setSource((prev) =>
        prev && prev.previewUrl === draft.previewUrl
          ? { ...prev, uploadedUrl: resolvedUrl, r2Key: uploaded.r2Key }
          : prev
      )
      return { url: resolvedUrl, r2Key: uploaded.r2Key }
    },
    []
  )

  // 切回页面或刷新后自动恢复仍在云端运行/排队的角色设定或表情包任务轮询
  useEffect(() => {
    if (!user?.id || !pendingJob?.jobId || pendingJob.mode !== mode) return
    if (resumedJobIdRef.current === pendingJob.jobId) return
    resumedJobIdRef.current = pendingJob.jobId
    const target = pendingJob
    let cancelled = false
    let round = 0
    let consecutiveErrors = 0

    const poll = async () => {
      if (cancelled || !mountedRef.current) return
      round += 1
      if (round > 90) {
        patchKitSession(target.mode, (prev) => ({ ...prev, pendingJob: null }))
        setPendingJob(null)
        setRunning(false)
        setProgressText('')
        toast.info('等待超时，可稍后到「我的作品」查看成图')
        return
      }
      try {
        const polled = await fetchGenerationByIdApi(target.jobId)
        consecutiveErrors = 0
        if (cancelled || !mountedRef.current) return
        if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
          const snap: ResultSnapshot = {
            mode: target.mode,
            imageUrl: polled.job.imageUrl,
            job: polled.job,
            title: target.title,
            sheetLayoutId: target.sheetLayoutId,
            stickerGridId: target.stickerGridId,
          }
          patchKitSession(target.mode, (prev) => ({
            ...prev,
            pendingJob: null,
            result: snap,
            ...(target.mode === 'turnaround'
              ? {
                  sheetVersions: [
                    snap,
                    ...(prev.sheetVersions ?? []).filter((v) => v.imageUrl !== snap.imageUrl),
                  ].slice(0, 6),
                }
              : {}),
          }))
          setPendingJob(null)
          setRunning(false)
          setProgressText('')
          setResult(snap)
          if (target.mode === 'turnaround') {
            setSheetVersions((prev) =>
              [snap, ...prev.filter((item) => item.imageUrl !== snap.imageUrl)].slice(0, 6)
            )
          }
          playInkStamp()
          void refreshHistory()
          void refreshBootstrap()
          return
        }
        if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
          patchKitSession(target.mode, (prev) => ({ ...prev, pendingJob: null }))
          const msg =
            polled.job.errorMessage ||
            (polled.job.status === 'cancelled' ? '任务已取消' : '生成失败，积分已全额退还')
          setPendingJob(null)
          setRunning(false)
          setProgressText('')
          setErrorMessage(msg)
          toast.error(msg)
          void refreshBootstrap()
          return
        }
        if (polled.job.status === 'queued') {
          const ahead = Math.max(0, polled.job.queueInfo?.aheadCount ?? 0)
          setProgressText(ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中，即将开始绘制…')
        } else {
          setProgressText(polled.job.liveProgress?.message || `正在绘制${target.title}…`)
        }
        pollTimerRef.current = window.setTimeout(() => void poll(), 2500)
      } catch (err) {
        if (cancelled || !mountedRef.current) return
        const isFatal =
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        consecutiveErrors += 1
        if (isFatal || consecutiveErrors >= 3) {
          patchKitSession(target.mode, (prev) => ({ ...prev, pendingJob: null }))
          setPendingJob(null)
          setRunning(false)
          setProgressText('')
          const msg =
            err instanceof ApiError && err.status === 401
              ? '登录已失效，请重新登录'
              : err instanceof ApiError && err.status === 404
                ? '云端任务记录不存在'
                : '网络连接中断，可稍后到「我的作品」查看成图'
          setErrorMessage(msg)
          toast.error(msg)
          return
        }
        pollTimerRef.current = window.setTimeout(() => void poll(), 3500)
      }
    }

    void poll()
    return () => {
      cancelled = true
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
    }
  }, [mode, pendingJob, refreshBootstrap, refreshHistory, user?.id])

  const handleCancelGenerate = () => {
    if (!running) return
    controllerRef.current?.abort()
    controllerRef.current = null
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current)
      pollTimerRef.current = null
    }
    resumedJobIdRef.current = null
    latestPendingJobRef.current = null
    if (pendingJob?.jobId) {
      void cancelQueuedGenerationApi(pendingJob.jobId)
        .then(() => {
          void refreshBootstrap()
        })
        .catch(() => {})
    }
    patchKitSession(mode, (prev) => ({ ...prev, pendingJob: null }))
    setPendingJob(null)
    setRunning(false)
    setProgressText('')
    toast.info('已停止等待；若仍在排队将自动取消并退回积分')
  }

  const handleGenerateKit = async () => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!source) {
      toast.info('请先上传或选择一张角色参考图')
      topConsoleRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      })
      return
    }
    if (sourceLoadError) {
      toast.error('当前角色参考图加载失败，请重新选择或上传')
      return
    }
    if (!activeBrush) {
      toast.error('当前没有支持图生图的可用画笔')
      return
    }
    const effectiveCost = getUserEffectiveCreditCost(activeBrush.cost, user.role)
    if (effectiveCost > 0 && user.creditBalance < effectiveCost) {
      toast.error(`积分不足：本次生成需 ${effectiveCost} 积分`)
      openAccountModal('redeem')
      return
    }

    setBrushDrawerOpen(false)
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller

    const chosenMode = mode
    const chosenLayoutId = activeSheetLayout.id
    const chosenPoseSpecId = activeSheetPose.id
    const chosenSheetRatio = sheetAspectRatio
    const chosenBlocks = autoLayoutBlueprintBlocks(sheetAddonIds, blueprintArrangement)
    const chosenGridId = stickerGridId
    const kitTitle =
      chosenMode === 'turnaround'
        ? `角色${activeSheetLayout.label}${activeSheetLayout.supportsPoseSpec ? ` · ${activeSheetPose.label}` : ''}${sheetAddonIds.length > 0 ? ` + ${sheetAddonIds.length}项特写` : ''}`
        : `${activeStickerStyle.label} · ${activeStickerGrid.label}表情包`
    const aspectRatio =
      chosenMode === 'turnaround' ? chosenSheetRatio : activeStickerGrid.aspectRatio
    const kitPayload: KitGenerationPayload =
      chosenMode === 'turnaround'
        ? {
            kind: 'sheet',
            layoutId: chosenLayoutId,
            poseSpecId: chosenPoseSpecId,
            aspectRatio: chosenSheetRatio,
            blocks: chosenBlocks,
            addonSelections,
            hasBlueprintGuideImage: false,
            extraNote,
          }
        : {
            kind: 'sticker-grid',
            gridId: chosenGridId,
            styleId: activeStickerStyle.id,
            cells: stickerCells.slice(0, activeStickerGrid.count),
          }

    setRunning(true)
    setErrorMessage('')
    if (chosenMode === 'stickers') {
      setCaptionPositions((prev) => {
        const keys = Object.keys(prev)
        if (!keys.some((k) => Number(k) >= activeStickerGrid.count)) return prev
        const next: Record<number, StickerCaptionCoord> = {}
        for (const k of keys) {
          const idx = Number(k)
          if (idx >= 0 && idx < activeStickerGrid.count) next[idx] = prev[idx]!
        }
        return next
      })
    }
    setProgressText('正在上传角色参考图…')
    playCameraShutter()

    window.setTimeout(() => {
      resultSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      })
    }, 80)

    let receivedJobId: string | null = null
    let enteredQueuedPoll = false
    let streamCompleted = false
    let handedOffToRecovery = false
    try {
      const uploadedRef = await ensureSourceUploaded(source)
      if (controller.signal.aborted) return
      const extraRefs: Array<{ id: string; url: string; r2Key?: string; name: string }> = [
        {
          id: `kit_src_${chosenMode}`,
          url: uploadedRef.url,
          r2Key: uploadedRef.r2Key,
          name: '角色参考图',
        },
      ]

      setProgressText(`正在绘制${kitTitle}…`)

      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'kit',
          kitLabel: kitTitle,
          kitPayload,
          userPrompt: '',
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio,
          sceneNote: chosenMode === 'turnaround' ? extraNote.trim() : '',
          recipe: {
            portrait: null,
            costume: null,
            pose: null,
            extraImages: extraRefs,
          },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextText = p.message || `正在绘制${kitTitle}…`
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingKitJob = {
                jobId: p.jobId,
                mode: chosenMode,
                title: kitTitle,
                sheetLayoutId: chosenLayoutId,
                stickerGridId: chosenGridId,
                progressText: nextText,
              }
              latestPendingJobRef.current = nextPending
              patchKitSession(chosenMode, (prev) => ({ ...prev, pendingJob: nextPending }))
              if (mountedRef.current) setPendingJob(nextPending)
            }
            if (mountedRef.current) setProgressText(nextText)
          },
        }
      )
      streamCompleted = true

      const commitResult = (job: GenerationHistoryItem) => {
        if (!job.imageUrl) return
        const snap: ResultSnapshot = {
          mode: chosenMode,
          imageUrl: job.imageUrl,
          job,
          title: kitTitle,
          sheetLayoutId: chosenLayoutId,
          stickerGridId: chosenGridId,
        }
        latestPendingJobRef.current = null
        patchKitSession(chosenMode, (prev) => ({
          ...prev,
          pendingJob: null,
          result: snap,
          ...(chosenMode === 'turnaround'
            ? {
                sheetVersions: [
                  snap,
                  ...(prev.sheetVersions ?? []).filter((item) => item.imageUrl !== snap.imageUrl),
                ].slice(0, 6),
              }
            : {}),
        }))
        if (mountedRef.current) {
          setPendingJob(null)
          setResult(snap)
          if (chosenMode === 'turnaround') {
            setSheetVersions((prev) =>
              [snap, ...prev.filter((item) => item.imageUrl !== snap.imageUrl)].slice(0, 6)
            )
          }
          playInkStamp()
        }
        void refreshHistory()
        void refreshBootstrap()
      }

      if (res.kind === 'done' && res.job.imageUrl) {
        commitResult(res.job)
        return
      }

      if (res.kind === 'queued') {
        enteredQueuedPoll = true
        const queuedJobId = res.job.id
        const aheadInit = Math.max(0, res.queueInfo.aheadCount)
        const queuedText = aheadInit > 0 ? `云端排队中（前方 ${aheadInit} 项）…` : '云端排队中…'
        resumedJobIdRef.current = queuedJobId
        const nextPending: PendingKitJob = {
          jobId: queuedJobId,
          mode: chosenMode,
          title: kitTitle,
          sheetLayoutId: chosenLayoutId,
          stickerGridId: chosenGridId,
          progressText: queuedText,
        }
        patchKitSession(chosenMode, (prev) => ({ ...prev, pendingJob: nextPending }))
        if (mountedRef.current) {
          setPendingJob(nextPending)
          setProgressText(queuedText)
        }
        let consecutiveErrors = 0
        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted || !mountedRef.current) return
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted || !mountedRef.current) return
          let polled: { job: GenerationHistoryItem }
          try {
            polled = await fetchGenerationByIdApi(queuedJobId)
            consecutiveErrors = 0
          } catch (pollErr) {
            const isFatal =
              pollErr instanceof ApiError &&
              (pollErr.status === 401 || pollErr.status === 403 || pollErr.status === 404)
            consecutiveErrors += 1
            if (isFatal || consecutiveErrors >= 6) {
              throw new Error(
                pollErr instanceof ApiError && pollErr.status === 401
                  ? '登录状态已过期，请重新登录后查看进度'
                  : '网络波动导致进度查询中断，请稍后在「我的作品」查看结果'
              )
            }
            continue
          }
          if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
            commitResult(polled.job)
            return
          }
          if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
            throw new Error(
              polled.job.errorMessage ||
                (polled.job.status === 'cancelled' ? '任务已取消' : '生成失败，积分已全额退还')
            )
          }
          if (mountedRef.current) {
            const ahead = Math.max(0, polled.job.queueInfo?.aheadCount ?? 0)
            const nextText =
              polled.job.status === 'queued'
                ? ahead > 0
                  ? `云端排队中（前方 ${ahead} 项）…`
                  : '云端排队中…'
                : polled.job.liveProgress?.message || '正在绘制成图…'
            setProgressText(nextText)
          }
        }
        throw new Error('生成超时，请稍后在「我的作品」查看')
      }

      throw new Error('未返回成品图像')
    } catch (err) {
      if (controller.signal.aborted) return
      if (receivedJobId && !enteredQueuedPoll && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        // SSE 流在云端已扣费立项后断流：保留 pendingJob 并交给恢复轮询接管
        handedOffToRecovery = true
        resumedJobIdRef.current = null
        if (mountedRef.current) {
          const recoveryText = '网络波动，已转入后台继续同步进度…'
          setProgressText(recoveryText)
          setPendingJob((prev) =>
            prev
              ? { ...prev, progressText: recoveryText }
              : {
                  jobId: receivedJobId!,
                  mode: chosenMode,
                  title: kitTitle,
                  sheetLayoutId: chosenLayoutId,
                  stickerGridId: chosenGridId,
                  progressText: recoveryText,
                }
          )
          toast.info('网络波动，云端任务仍在继续绘制，正在恢复进度同步')
        }
        return
      }
      latestPendingJobRef.current = null
      patchKitSession(chosenMode, (prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        const msg = err instanceof Error ? err.message : '生成失败，请稍后重试'
        setErrorMessage(msg)
        toast.error(msg)
      }
      void refreshBootstrap()
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        if (mountedRef.current && !handedOffToRecovery) {
          setRunning(false)
          setProgressText('')
        }
      }
    }
  }

  const isDirectSliceResult = Boolean(result && result.mode === 'stickers' && result.job === null)
  const effectiveCaptionStyle = isDirectSliceResult ? directSliceCaptionStyle : captionStyle

  const composeFinalStickerBlob = (tile: SlicedGridTile, idx: number): Promise<Blob> => {
    const caption = stickerCells[idx]?.caption ?? ''
    return renderStickerTileBlob({
      tile,
      caption,
      style: effectiveCaptionStyle,
      font: captionFont,
      color: captionColor,
      scale: captionScale,
      coord: captionPositions[idx],
    })
  }

  const handleDownloadTilesZip = async (
    tiles: readonly SlicedGridTile[],
    prefix: string
  ) => {
    if (tiles.length === 0 || packingZip) return
    setPackingZip(true)
    try {
      const entries = await Promise.all(
        tiles.map(async (tile, idx) => {
          const cell = stickerCells[idx]
          const safeLabel = sanitizeFilenameSegment(
            cell?.caption || cell?.action || tile.label,
            `tile-${tile.index}`
          )
          const composedBlob = await composeFinalStickerBlob(tile, idx)
          return {
            name: `${String(tile.index).padStart(2, '0')}-${safeLabel}.png`,
            data: new Uint8Array(await composedBlob.arrayBuffer()),
          }
        })
      )
      const zipBlob = buildZipBlob(entries)
      const blobUrl = URL.createObjectURL(zipBlob)
      triggerDownload(blobUrl, downloadFileName(prefix, '', 'zip'))
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30000)
      playInkStamp()
      toast.success(`已打包下载 ${tiles.length} 张图片`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '打包 ZIP 失败')
    } finally {
      setPackingZip(false)
    }
  }

  const handleExportSpecCard = async () => {
    if (!result || result.mode !== 'turnaround' || exportingSpecCard) return
    setExportingSpecCard(true)
    try {
      const cardTitle = specCardName.trim() || result.title
      const subtitle =
        visiblePalette.length > 0
          ? `${activeResultSheetLayout.subtitle} · ${visiblePalette.length} 组主色`
          : activeResultSheetLayout.subtitle
      const blob = await renderCharacterSpecCardPng({
        imageUrl: result.imageUrl,
        title: cardTitle,
        subtitle,
        palette: visiblePalette,
      })
      const blobUrl = URL.createObjectURL(blob)
      triggerDownload(blobUrl, downloadFileName(cardTitle || 'character-spec-card', '', 'png'))
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30000)
      playInkStamp()
      toast.success('已导出带色卡的角色设定卡')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出设定卡失败')
    } finally {
      setExportingSpecCard(false)
    }
  }

  const handleExportAlphaSheet = async () => {
    if (!result || result.mode !== 'turnaround' || exportingAlphaSheet) return
    setExportingAlphaSheet(true)
    try {
      const baseName = specCardName.trim() || result.title || 'character-sheet'
      const blob = await renderTransparentImagePng(result.imageUrl, 18)
      const blobUrl = URL.createObjectURL(blob)
      triggerDownload(blobUrl, downloadFileName(`${baseName}-transparent`, '', 'png'))
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30000)
      playInkStamp()
      toast.success('已导出透明底设定图 PNG')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '透明抠底失败')
    } finally {
      setExportingAlphaSheet(false)
    }
  }

  const handleSaveWholeSheetToVault = async () => {
    if (!result) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (savingSheetToVault || savedSheetToVault) return
    const isStickerResult = result.mode === 'stickers'
    setSavingSheetToVault(true)
    try {
      const ownedKey = result.imageUrl.startsWith('/api/files/')
        ? result.imageUrl.slice('/api/files/'.length)
        : undefined
      let finalR2Key = ownedKey
      let finalUrl = result.imageUrl
      if (!finalR2Key) {
        const res = await fetch(result.imageUrl, { credentials: 'include' })
        const blob = await res.blob()
        const uploaded = await uploadReferenceFileApi({
          file: blob,
          filename: `${isStickerResult ? 'sticker-sheet' : 'character-sheet'}-${Date.now()}.png`,
          purpose: 'portrait',
        })
        finalR2Key = uploaded.r2Key
        finalUrl = uploaded.url
      }
      await createUserAssetApi({
        dimension: 'portrait',
        assetFormat: 'image',
        subType: isStickerResult ? 'sticker-sheet' : 'character-sheet',
        title: (isStickerResult ? result.title : specCardName.trim() || result.title).slice(0, 40),
        r2Key: finalR2Key,
        imageUrl: finalUrl,
        tags: isStickerResult
          ? ['表情包', activeResultGrid.label]
          : ['角色设定图', activeResultSheetLayout.label],
        palette: isStickerResult ? [] : visiblePalette,
        sourceJobId: result.job?.id ?? null,
      })
      const savedUrl = result.imageUrl
      setSavedVaultUrls((prev) => (prev.includes(savedUrl) ? prev : [...prev, savedUrl]))
      invalidateUserAssetsQueries(queryClient)
      playInkStamp()
      toast.success('已存入我的素材')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入素材失败')
    } finally {
      setSavingSheetToVault(false)
    }
  }

  const handleCopyHex = async (hex: string) => {
    try {
      await navigator.clipboard.writeText(hex)
      setCopiedHex(hex)
      playBrassDialTick()
      window.setTimeout(() => setCopiedHex((cur) => (cur === hex ? null : cur)), 1400)
    } catch {
      toast.error('复制失败')
    }
  }

  const handleSendToStudio = () => {
    if (!result?.imageUrl) return
    clearRecipe({ silent: true })
    setStudioMode('prompt')
    setUserPrompt('')
    setSceneNote('')
    setRemixGallerySource(null)
    const r2Key = result.imageUrl.startsWith('/api/files/')
      ? result.imageUrl.slice('/api/files/'.length)
      : undefined
    addExtraImage({
      name: result.title,
      url: result.imageUrl,
      r2Key,
      silent: true,
    })
    toast.success('已带入创作台继续精修')
    void navigate({ to: '/studio' })
  }

  const handleCopyTilePng = async (tile: SlicedGridTile, idx: number) => {
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('当前浏览器不支持复制图片，请点击下载 PNG')
      }
      const composedBlob = await composeFinalStickerBlob(tile, idx)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': composedBlob })])
      setCopiedTileIdx(idx)
      playInkStamp()
      toast.success('已复制贴纸图片，可直接粘贴到聊天窗口')
      window.setTimeout(() => setCopiedTileIdx((cur) => (cur === idx ? null : cur)), 1500)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '复制图片失败，请点击下载 PNG')
    }
  }

  const handleDownloadSingleTile = async (tile: SlicedGridTile, idx: number) => {
    try {
      const cell = stickerCells[idx]
      const safeName = `${String(tile.index).padStart(2, '0')}-${sanitizeFilenameSegment(cell?.caption || cell?.action || tile.label, `tile-${tile.index}`)}.png`
      const composedBlob = await composeFinalStickerBlob(tile, idx)
      const blobUrl = URL.createObjectURL(composedBlob)
      triggerDownload(blobUrl, safeName)
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 30000)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出 PNG 失败')
    }
  }

  const handleZoomStickerTile = async (tile: SlicedGridTile, idx: number) => {
    try {
      const cell = stickerCells[idx]
      const composedBlob = await composeFinalStickerBlob(tile, idx)
      if (zoomBlobUrlRef.current) URL.revokeObjectURL(zoomBlobUrlRef.current)
      const blobUrl = URL.createObjectURL(composedBlob)
      zoomBlobUrlRef.current = blobUrl
      setZoomUrl({
        url: blobUrl,
        title: `#${String(tile.index).padStart(2, '0')} ${cell?.caption || cell?.action || tile.label}`,
      })
    } catch {
      setZoomUrl({ url: tile.dataUrl, title: tile.label })
    }
  }

  const creditCost = getUserEffectiveCreditCost(activeBrush?.cost ?? 0, user?.role)
  const isLocalSliceMode = result?.mode === 'stickers' && !result.job
  const pageTitle = mode === 'turnaround' ? '角色设定' : '表情包'
  const primaryCtaVerb =
    mode === 'turnaround'
      ? `生成${activeSheetLayout.label}`
      : `生成 ${activeStickerGrid.label} 表情包`
  const tPoseCrowded =
    mode === 'turnaround' &&
    activeSheetLayout.supportsPoseSpec &&
    activeSheetPose.id === 't-pose' &&
    (activeSheetLayout.figureCount >= 4 || sheetAddonIds.length > 0)
  const sheetDensityOvercrowded =
    mode === 'turnaround' &&
    (sheetAddonIds.length >= 3 ||
      blueprintBlocks.some(
        (blk) =>
          blk.id !== 'main-views' &&
          isBlueprintBlockOvercrowded(
            blk,
            getAddonSelectedLabels(
              blk.id,
              addonSelections[blk.id],
              addonOptionsMap[blk.id],
              Boolean(activeSheetLayout.isBust)
            ).length
          )
      ))

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* 页头：左操作（和纸宋体大标题 + 快捷入口）、右实时状态 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            <EditorialTextEffect text={pageTitle} stagger={0.04} />
          </h1>

          {boundCharacter && (
            <Link
              to="/cast"
              search={{ id: boundCharacter.id }}
              className="inline-flex h-8 items-center gap-2 rounded-full border border-[#E5A918]/55 bg-[#E5A918]/12 pr-3 pl-1.5 text-xs font-semibold text-[#855B00] transition-colors hover:bg-[#E5A918]/20 dark:text-[#F5C443]"
            >
              <img
                src={toPrivateThumbUrl(boundCharacter.coverUrl)}
                alt={boundCharacter.name}
                className="size-5 rounded-full object-cover object-top"
              />
              <span>
                为 @{boundCharacter.name} {mode === 'stickers' ? '制作表情包' : '制作设定图'}
              </span>
            </Link>
          )}

          {mode === 'stickers' && (
            <>
              <input
                ref={directSliceInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif"
                className="hidden"
                onChange={handleDirectSliceUpload}
              />
              {!isLocalSliceMode && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={running}
                  title="已有 2×2 / 3×3 / 4×3 表情拼图？跳过生成直接切图、去白底并配字"
                  onClick={() => {
                    playBrassDialTick()
                    directSliceInputRef.current?.click()
                  }}
                  className="h-8.5 rounded-full px-3.5 text-xs font-medium"
                >
                  <ScissorsIcon className="size-3.5 text-muted-foreground" />
                  <span>切分已有拼图</span>
                </Button>
              )}
            </>
          )}
        </div>

        {!running && result && (
          <span className="ed-oval-stamp bg-card/85 text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[#19857B]" />
            <span>{isLocalSliceMode ? '切图就绪' : '已完成'}</span>
          </span>
        )}
      </header>

      {/* ==================== 主工作台（与 /extract 统一 12 列和纸玻璃双栏） ==================== */}
      <div
        ref={topConsoleRef}
        className="grid items-stretch gap-5 lg:grid-cols-12 lg:items-start lg:gap-6"
      >
        {/* 左栏（5 列）：参考图（首屏饱满 + 桌面端吸顶跟随） */}
        <section
          onDragOver={(e) => {
            if (running) return
            e.preventDefault()
            setDragOver(true)
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setDragOver(false)
            }
          }}
          onDrop={handleDropFile}
          className={cn(
            'atelier-glass relative flex flex-col overflow-hidden rounded-[22px] transition-shadow lg:sticky lg:top-20 lg:col-span-5 lg:h-[min(600px,calc(100dvh-10.5rem))]',
            dragOver && 'ring-2 ring-[#E5A918]'
          )}
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
          />

          <ReferenceSourceBar
            hasSource={Boolean(source)}
            sourceBadge={source?.sourceBadge}
            disabled={running}
            clearTitle={running ? '生成中暂不可清空' : '清空'}
            onPickLocal={() => fileInputRef.current?.click()}
            onOpenPicker={() => {
              setSourcePickerTab(user ? 'works' : 'gallery')
              setSourcePickerOpen(true)
            }}
            onClearSource={handleClearSource}
          />

          <div
            className="relative flex min-h-[340px] flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 lg:min-h-0 dark:bg-[#161513]/85"
            style={{
              backgroundImage:
                'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.08) 0%, transparent 74%)',
            }}
          >
            <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-3 border-t-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
            <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-3 border-t-2 border-r-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-3 border-b-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
            <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-3 border-r-2 border-b-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />

            {source ? (
              sourceLoadError ? (
                <div className="flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-destructive/40 bg-card/80 px-6 py-8 text-center">
                  <p className="text-xs font-medium text-destructive">参考图加载失败</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 rounded-full px-3.5 text-xs"
                  >
                    重新选择图片
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label="放大查看参考图"
                  onClick={() => setZoomUrl({ url: source.previewUrl, title: '参考图' })}
                  className="relative inline-flex max-h-full max-w-full cursor-zoom-in overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_18px_42px_rgba(20,18,14,0.16)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A918] dark:border-white/12 dark:bg-[#121110]/92 dark:shadow-[0_22px_54px_rgba(0,0,0,0.6)]"
                >
                  <img
                    src={source.previewUrl}
                    alt="参考图"
                    onError={() => setFailedSourceUrl(source.previewUrl)}
                    className="block max-h-full max-w-full object-contain"
                  />
                  <OpticalScanOverlay active={running} className="rounded-2xl" />
                </button>
              )
            ) : (
              <ReferenceEmptyDropzone
                title={mode === 'turnaround' ? '放入角色参考图' : '放入角色参考图制作表情包'}
                disabled={running}
                onPickLocal={() => fileInputRef.current?.click()}
                onOpenPicker={() => {
                  setSourcePickerTab(user ? 'works' : 'gallery')
                  setSourcePickerOpen(true)
                }}
              />
            )}
          </div>
        </section>

        {/* 右栏（7 列）：参数配置 */}
        <section className="atelier-glass relative flex min-w-0 flex-col justify-between gap-5 rounded-[22px] p-4 sm:p-5 lg:col-span-7">
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px] rounded-t-[22px]"
          />

          {mode === 'turnaround' ? (
            <div className="space-y-4">
              {/* 预设 */}
              {visibleSheetPresets.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-border/75 pb-3.5">
                  <span className="mr-1 text-xs font-medium text-muted-foreground">预设</span>
                  {visibleSheetPresets.map((preset) => {
                    const active = activeSheetPresetId === preset.id
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        title={preset.summary}
                        disabled={running}
                        onClick={() => handleApplySheetPreset(preset)}
                        className={cn(
                          'inline-flex h-7 cursor-pointer items-center rounded-full border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                          active
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/60 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border/85 bg-secondary/45 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                        )}
                      >
                        {preset.label}
                      </button>
                    )
                  })}
                </div>
              )}

              {/* 视图 + 站姿（等高双栏和纸金箔卡片语言统一） */}
              <div className="grid gap-4 xl:grid-cols-[1.45fr_0.95fr]">
                <div className="flex flex-col space-y-2">
                  <span className="block text-sm font-semibold text-foreground">视图</span>
                  <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3">
                    {configuredLayouts.map((layout) => {
                      const active = activeSheetLayout.id === layout.id
                      return (
                        <button
                          key={layout.id}
                          type="button"
                          aria-pressed={active}
                          disabled={running}
                          onClick={() => handleSelectSheetLayout(layout.id)}
                          className={cn(
                            'flex cursor-pointer flex-col justify-center rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                            active
                              ? 'border-[#E5A918]/85 bg-card text-foreground shadow-[0_6px_18px_-12px_rgba(20,18,14,0.28)] dark:bg-[#22211e]'
                              : 'border-border/80 bg-secondary/35 text-foreground/85 hover:border-foreground/25 hover:bg-card/80'
                          )}
                        >
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            {active && (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-[#E5A918] dark:bg-[#F5C443]"
                              />
                            )}
                            <span className="truncate">{layout.label}</span>
                          </span>
                          <span className="mt-0.5 truncate text-xs text-muted-foreground">
                            {layout.subtitle}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="flex flex-col space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">站姿</span>
                    {!activeSheetLayout.supportsPoseSpec ? (
                      <span className="text-xs text-muted-foreground">半身不适用</span>
                    ) : activeSheetLayout.poseNote ? (
                      <span className="text-xs text-muted-foreground">
                        {activeSheetLayout.poseNote}
                      </span>
                    ) : null}
                  </div>
                  <div className="grid flex-1 grid-cols-3 gap-2 xl:grid-cols-1 xl:gap-1.5">
                    {configuredPoses.map((pose) => {
                      const poseDisabled = running || !activeSheetLayout.supportsPoseSpec
                      const active =
                        activeSheetLayout.supportsPoseSpec && activeSheetPose.id === pose.id
                      return (
                        <button
                          key={pose.id}
                          type="button"
                          aria-pressed={active}
                          title={activeSheetLayout.supportsPoseSpec ? pose.hint : '半身视图不适用'}
                          disabled={poseDisabled}
                          onClick={() => {
                            playBrassDialTick()
                            setSheetPoseSpecId(pose.id)
                          }}
                          className={cn(
                            'flex cursor-pointer flex-col items-center justify-center rounded-xl border px-2.5 py-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 xl:flex-row xl:items-center xl:justify-between xl:px-3 xl:text-left',
                            active
                              ? 'border-[#E5A918]/85 bg-card text-foreground shadow-[0_6px_18px_-12px_rgba(20,18,14,0.28)] dark:bg-[#22211e]'
                              : 'border-border/80 bg-secondary/35 text-foreground/85 hover:border-foreground/25 hover:bg-card/80'
                          )}
                        >
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            {active && (
                              <span
                                aria-hidden="true"
                                className="size-1.5 shrink-0 rounded-full bg-[#E5A918] dark:bg-[#F5C443]"
                              />
                            )}
                            <span>{pose.label}</span>
                          </span>
                          <span className="hidden truncate text-xs text-muted-foreground xl:inline">
                            {pose.hint}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* 附带特写 */}
              <div className="space-y-2.5 border-t border-border/75 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">附带特写</span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {sheetAddonIds.filter((id) => isAddonCompatibleWithLayout(id, activeSheetLayout.id)).length}{' '}
                    /{' '}
                    {configuredAddons.filter((a) => isAddonCompatibleWithLayout(a.id, activeSheetLayout.id)).length}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2">
                  {configuredAddons.map((addon) => {
                    const compatible = isAddonCompatibleWithLayout(addon.id, activeSheetLayout.id)
                    const active = compatible && sheetAddonIds.includes(addon.id)
                    const isFocused = activeFocusedAddonSpec?.id === addon.id
                    const pickedCount = getAddonSelectedLabels(
                      addon.id,
                      addonSelections[addon.id],
                      addon.subOptions,
                      Boolean(activeSheetLayout.isBust)
                    ).length
                    return (
                      <div
                        key={addon.id}
                        className={cn(
                          'inline-flex h-8 items-center overflow-hidden rounded-full border transition-colors',
                          !compatible
                            ? 'border-border/65 bg-secondary/25 text-muted-foreground opacity-45'
                            : active
                              ? isFocused
                                ? 'border-[#E5A918]/85 bg-card text-foreground shadow-xs dark:bg-[#22211e]'
                                : 'border-foreground/30 bg-secondary/80 text-foreground'
                              : 'border-border/85 bg-secondary/35 text-muted-foreground hover:border-foreground/25 hover:text-foreground'
                        )}
                      >
                        <button
                          type="button"
                          aria-pressed={active}
                          title={
                            compatible
                              ? active
                                ? `点击取消「${addon.label}」`
                                : addon.hint
                              : '半身视图不适用'
                          }
                          disabled={running || !compatible}
                          onClick={() => handleToggleSheetAddon(addon.id)}
                          className="inline-flex h-full cursor-pointer items-center gap-1.5 px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <span
                            aria-hidden="true"
                            className="size-2 rounded-full"
                            style={{ backgroundColor: addon.accentHex }}
                          />
                          <span>{addon.label}</span>
                        </button>
                        {active && (
                          <button
                            type="button"
                            disabled={running}
                            aria-expanded={isFocused}
                            aria-label={
                              isFocused
                                ? `收起 ${addon.label} 细项`
                                : `展开 ${addon.label} 细项`
                            }
                            title={isFocused ? '收起细项' : '展开选择细项'}
                            onClick={() => {
                              playBrassDialTick()
                              setFocusedAddonId(isFocused ? null : addon.id)
                            }}
                            className="inline-flex h-full cursor-pointer items-center gap-1 border-l border-border/60 pr-2.5 pl-2 text-xs text-[#855B00] transition-colors hover:bg-card/80 disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#F5C443]"
                          >
                            <span className="font-mono tabular-nums">{pickedCount}</span>
                            {isFocused ? (
                              <ChevronUpIcon className="size-3.5" />
                            ) : (
                              <ChevronDownIcon className="size-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>

                {activeFocusedAddonSpec && (
                  <div className="space-y-2.5 rounded-xl bg-secondary/45 p-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                          <span
                            className="size-2 rounded-full"
                            style={{ backgroundColor: activeFocusedAddonSpec.accentHex }}
                          />
                          <span>{activeFocusedAddonSpec.label}</span>
                        </span>
                      </div>
                      <span className="text-muted-foreground tabular-nums">
                        已选{' '}
                        <span className="font-mono">
                          {
                            getAddonSelectedLabels(
                              activeFocusedAddonSpec.id,
                              addonSelections[activeFocusedAddonSpec.id],
                              activeFocusedAddonSpec.subOptions,
                              Boolean(activeSheetLayout.isBust)
                            ).length
                          }
                          /
                          {
                            activeFocusedAddonSpec.subOptions.filter((o) =>
                              isAddonSubOptionCompatibleWithLayout(
                                activeFocusedAddonSpec.id,
                                o.id,
                                activeSheetLayout.id
                              )
                            ).length
                          }
                        </span>
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {activeFocusedAddonSpec.subOptions.map((opt) => {
                        const optCompatible = isAddonSubOptionCompatibleWithLayout(
                          activeFocusedAddonSpec.id,
                          opt.id,
                          activeSheetLayout.id
                        )
                        const selected =
                          optCompatible &&
                          addonSelections[activeFocusedAddonSpec.id].optionIds.includes(opt.id)
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={selected}
                            title={optCompatible ? undefined : '半身视图不适用'}
                            disabled={running || !optCompatible}
                            onClick={() =>
                              handleToggleAddonSubOption(activeFocusedAddonSpec.id, opt.id)
                            }
                            className={cn(
                              'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                              selected
                                ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/70 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                                : 'border-border/80 bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                            )}
                          >
                            {selected && <CheckIcon className="size-3" />}
                            <span>{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* 版面 */}
              <div className="border-t border-border/75 pt-4">
                <Suspense
                  fallback={
                    <div className="flex h-36 items-center justify-center text-xs text-muted-foreground">
                      <LoaderCircleIcon className="mr-2 size-4 animate-spin text-[#E5A918]" />
                      <span>加载版面编辑器…</span>
                    </div>
                  }
                >
                  <SheetBlueprintEditor
                    layoutId={activeSheetLayout.id}
                    layoutLabel={activeSheetLayout.label}
                    poseSpecId={activeSheetPose.id}
                    poseLabel={activeSheetPose.label}
                    aspectRatio={sheetAspectRatio}
                    arrangement={blueprintArrangement}
                    addonOrder={sheetAddonIds}
                    blocks={blueprintBlocks}
                    addonSelections={addonSelections}
                    addonLabelMap={addonLabelMap}
                    addonOptionsMap={addonOptionsMap}
                    focusedAddonId={activeFocusedAddonSpec?.id ?? null}
                    disabled={running}
                    onChangeAspectRatio={handleChangeSheetAspectRatio}
                    onSelectAddon={(id) => setFocusedAddonId(id)}
                    onCommitMagneticReflow={handleCommitMagneticReflow}
                    onAutoLayout={handleAutoLayoutBlueprint}
                    onRemoveAddon={handleToggleSheetAddon}
                  />
                </Suspense>
              </div>

              <Input
                value={extraNote}
                disabled={running}
                onChange={(e) => setExtraNote(e.target.value)}
                maxLength={200}
                placeholder="补充细节，如：补全背面长发层次、保留左耳耳饰（可选）"
                className="h-9 rounded-xl border-border/85 bg-card/85 text-base focus:border-[#E5A918]/70 sm:text-xs dark:border-white/15 dark:bg-[#161513]/90"
              />
            </div>
          ) : (
            <div className="space-y-4">
              {/* 网格 + 画风 */}
              <div className="grid gap-4 xl:grid-cols-[0.9fr_1.3fr]">
                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-foreground">网格</span>
                  <div className="grid grid-cols-3 gap-2">
                    {STICKER_GRIDS.map((grid) => {
                      const active = stickerGridId === grid.id
                      return (
                        <button
                          key={grid.id}
                          type="button"
                          aria-pressed={active}
                          disabled={running}
                          onClick={() => handleSelectStickerGrid(grid.id)}
                          className={cn(
                            'flex cursor-pointer flex-col items-start rounded-xl border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                            active
                              ? 'border-[#E5A918]/85 bg-card text-foreground shadow-[0_6px_18px_-12px_rgba(20,18,14,0.28)] dark:bg-[#22211e]'
                              : 'border-border/80 bg-secondary/35 text-foreground/85 hover:border-foreground/25 hover:bg-card/80'
                          )}
                        >
                          <span className="font-mono text-xs font-semibold text-foreground">
                            {grid.label}
                          </span>
                          <span className="mt-0.5 text-xs text-muted-foreground">
                            {grid.subtitle}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="block text-sm font-semibold text-foreground">画风</span>
                  <div className="flex flex-wrap gap-1.5">
                    {configuredStickerStyles.map((st) => {
                      const active = activeStickerStyle.id === st.id
                      return (
                        <button
                          key={st.id}
                          type="button"
                          aria-pressed={active}
                          title={st.hint}
                          disabled={running}
                          onClick={() => {
                            playBrassDialTick()
                            setStickerStyleId(st.id)
                          }}
                          className={cn(
                            'h-8 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                            active
                              ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/75 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                              : 'border-border/80 bg-secondary/35 text-muted-foreground hover:border-foreground/25 hover:text-foreground'
                          )}
                        >
                          {st.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              {/* 主题与分镜（左操右态：左侧标题与操作按钮，右侧状态数量） */}
              <div className="space-y-3 border-t border-border/75 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">主题</span>
                    <button
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setScriptEditorOpen((o) => !o)
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-card"
                    >
                      <PencilIcon className="size-3 text-muted-foreground" />
                      <span>{scriptEditorOpen ? '收起编辑' : '编辑每格'}</span>
                    </button>
                    {cellsCustomized && (
                      <button
                        type="button"
                        disabled={running}
                        onClick={handleResetStickerCells}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-transparent px-2.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <RotateCcwIcon className="size-3" />
                        <span>恢复默认</span>
                      </button>
                    )}
                  </div>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {activeStickerGrid.label} · {activeStickerGrid.count} 格
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {configuredStickerThemes.map((theme) => {
                    const active = activeStickerThemeId === theme.id
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        aria-pressed={active}
                        disabled={running}
                        onClick={() => handleSelectStickerTheme(theme.id)}
                        className={cn(
                          'h-8 cursor-pointer rounded-full border px-3.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45',
                          active
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/75 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border/80 bg-secondary/35 text-muted-foreground hover:border-foreground/25 hover:text-foreground'
                        )}
                      >
                        {theme.label}
                      </button>
                    )
                  })}
                </div>

                {scriptEditorOpen ? (
                  <div className="grid max-h-[320px] gap-2 overflow-y-auto rounded-xl bg-secondary/45 p-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    {stickerCells.slice(0, activeStickerGrid.count).map((cell, idx) => (
                      <div
                        key={`cell-${idx}`}
                        className="space-y-1.5 rounded-lg bg-card p-2 shadow-2xs"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-[#855B00] tabular-nums dark:text-[#F5C443]">
                            #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <Input
                            ref={(el) => {
                              cellCaptionInputRefs.current[idx] = el
                            }}
                            value={cell.caption}
                            onChange={(e) => updateStickerCell(idx, { caption: e.target.value })}
                            maxLength={12}
                            placeholder="配字"
                            className="h-7 rounded-md px-2 text-base font-medium sm:text-xs"
                          />
                        </div>
                        <Input
                          value={cell.action}
                          disabled={running}
                          onChange={(e) => updateStickerCell(idx, { action: e.target.value })}
                          maxLength={40}
                          placeholder="动作描述"
                          className="h-7 rounded-md px-2 text-base text-muted-foreground sm:text-xs"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    className={cn(
                      'grid gap-2',
                      activeStickerGrid.cols === 2
                        ? 'grid-cols-2'
                        : activeStickerGrid.cols === 4
                          ? 'grid-cols-2 sm:grid-cols-4'
                          : 'grid-cols-2 sm:grid-cols-3'
                    )}
                  >
                    {stickerCells.slice(0, activeStickerGrid.count).map((cell, idx) => {
                      const captionText = cell.caption.trim()
                      const actionText = cell.action.trim()
                      return (
                        <button
                          key={`preview-${idx}`}
                          type="button"
                          title={actionText || '点击编辑此格配字与动作'}
                          onClick={() => {
                            playBrassDialTick()
                            pendingFocusCellIdxRef.current = idx
                            setScriptEditorOpen(true)
                          }}
                          className="group flex min-w-0 cursor-pointer flex-col gap-0.5 rounded-xl border border-border/70 bg-secondary/35 px-2.5 py-2 text-left transition-colors hover:border-[#E5A918]/65 hover:bg-card"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums group-hover:text-[#855B00] dark:group-hover:text-[#F5C443]">
                              #{String(idx + 1).padStart(2, '0')}
                            </span>
                            <span
                              className={cn(
                                'truncate text-xs font-semibold',
                                captionText ? 'text-foreground' : 'text-muted-foreground'
                              )}
                            >
                              {captionText || '无配字'}
                            </span>
                          </div>
                          <span className="truncate text-xs text-muted-foreground">
                            {actionText || '点击填写动作'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 生图前高危排布预警（T-Pose 撞手 / 多特写偏密 / 原画风 4×3 细节过密） */}
          {(tPoseCrowded || sheetDensityOvercrowded || isOriginal4x3) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5A918]/45 bg-[#E5A918]/10 px-3 py-2 text-xs text-[#855B00] dark:border-[#E5A918]/35 dark:bg-[#E5A918]/12 dark:text-[#F5C443]">
              <div className="flex min-w-0 items-center gap-1.5">
                <AlertTriangleIcon className="size-3.5 shrink-0" />
                <span>
                  {isOriginal4x3
                    ? '原画风在 4×3 格子下细节较密，建议改用 3×3 或切换 Q 版'
                    : tPoseCrowded && sheetDensityOvercrowded
                      ? 'T-Pose 臂展较宽且特写偏密，容易撞手或裁切，建议改用 A-Pose 并精简至 1~2 项特写'
                      : tPoseCrowded
                        ? 'T-Pose 臂展较宽，四视图或带特写时容易撞手，建议改用 A-Pose'
                        : '当前特写偏密，容易裁切或糊图，建议精简至 1~2 项特写或减少子项'}
                </span>
              </div>
              {isOriginal4x3 ? (
                <button
                  type="button"
                  disabled={running}
                  onClick={() => handleSelectStickerGrid('3x3')}
                  className="shrink-0 cursor-pointer rounded-full border border-[#855B00]/35 bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground transition-colors hover:border-[#855B00] disabled:cursor-not-allowed disabled:opacity-45 dark:border-[#F5C443]/40 dark:bg-[#22211e] dark:text-[#F5C443]"
                >
                  改用 3×3
                </button>
              ) : (
                tPoseCrowded &&
                configuredPoses.some((p) => p.id === 'a-pose') && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => {
                      playBrassDialTick()
                      setSheetPoseSpecId('a-pose')
                    }}
                    className="shrink-0 cursor-pointer rounded-full border border-[#855B00]/35 bg-card px-2.5 py-0.5 text-xs font-semibold text-foreground transition-colors hover:border-[#855B00] disabled:cursor-not-allowed disabled:opacity-45 dark:border-[#F5C443]/40 dark:bg-[#22211e] dark:text-[#F5C443]"
                  >
                    改用 A-Pose
                  </button>
                )
              )}
            </div>
          )}

          {/* 底部吸底发令栏：共享画笔抽屉 + 唯一主按钮（与多人合影一致） */}
          <div className="sticky bottom-0 z-30 -mx-4 -mb-4 rounded-b-[22px] border-t border-border/80 bg-card/94 px-4 py-3 backdrop-blur-xl sm:-mx-5 sm:-mb-5 sm:px-5 dark:bg-[#181715]/94">
            <BrushPickerDock
              providers={providers}
              providersLoaded={providersLoaded}
              hideUnsupported
              activeProviderId={activeBrush?.providerId ?? selectedProvider}
              activeProfileId={activeBrush?.profile.profileId ?? null}
              selectedProfileByProvider={selectedProfileByProvider}
              activeBrushName={
                activeBrush?.profile.displayName ||
                (providersLoaded ? '暂无可用画笔' : '加载画笔中…')
              }
              activeResolution={activeBrush?.resolution ?? null}
              resolutionOptions={activeBrush?.profile.resolutions.filter(
                (r) => r.resolution !== '8K'
              )}
              onSelectResolution={
                activeBrush
                  ? (res) =>
                      setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                  : undefined
              }
              onSelectProvider={(providerId) => {
                setSelectedProvider(providerId)
                const prefProfileId = selectedProfileByProvider[providerId]
                const match =
                  (prefProfileId
                    ? availableBrushes.find(
                        (b) =>
                          b.providerId === providerId &&
                          b.profile.profileId === prefProfileId
                      )
                    : undefined) ??
                  availableBrushes.find((b) => b.providerId === providerId)
                if (match) setSelectedBrushKey(match.key)
              }}
              onSelectProfile={(providerId, profileId) => {
                setSelectedProvider(providerId)
                setSelectedProfileForProvider(providerId, profileId)
                setSelectedBrushKey(`${providerId}:${profileId}`)
              }}
              disabled={running}
              open={brushDrawerOpen}
              onOpenChange={setBrushDrawerOpen}
              action={
                <ViewfinderButton
                  type="button"
                  tone="vermilion"
                  size="lg"
                  foley="none"
                  disabled={running || (Boolean(user) && !activeBrush)}
                  onClick={() => void handleGenerateKit()}
                  className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:min-w-[192px]"
                >
                  {running ? (
                    <>
                      <LoaderCircleIcon className="size-4 animate-spin" />
                      <span>生成中…</span>
                    </>
                  ) : !user ? (
                    <>
                      <LogInIcon className="size-4" />
                      <span>登录后生成</span>
                    </>
                  ) : !activeBrush ? (
                    <span>{providersLoaded ? '暂无可用画笔' : '加载画笔中…'}</span>
                  ) : (
                    <>
                      <SparklesIcon className="size-4" />
                      <KineticRollText
                        text={
                          creditCost > 0 ? `${primaryCtaVerb} · ${creditCost} 积分` : primaryCtaVerb
                        }
                      />
                    </>
                  )}
                </ViewfinderButton>
              }
            />
          </div>
        </section>
      </div>

      {/* ==================== 生成结果 ==================== */}
      {(running || result || errorMessage) && (
        <section
          ref={resultSectionRef}
          className="atelier-glass relative rounded-[22px] p-4 sm:p-6"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px] rounded-t-[22px]"
          />

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-foreground">
                {result?.mode === 'stickers' && !result.job ? '切图结果' : '生成结果'}
              </h2>
              {result && !running && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.mode === 'stickers' && !result.job ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        playBrassDialTick()
                        directSliceInputRef.current?.click()
                      }}
                      className="h-8.5 rounded-full px-3 text-xs font-medium"
                    >
                      <UploadIcon className="size-3.5" />
                      <span>更换拼图</span>
                    </Button>
                  ) : result.mode === 'turnaround' ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          triggerDownload(
                            result.imageUrl,
                            downloadFileName(
                              specCardName.trim() || result.title,
                              result.imageUrl,
                              'png'
                            )
                          )
                        }
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        <DownloadIcon className="size-3.5" />
                        <span>下载原图</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={exportingAlphaSheet}
                        onClick={() => void handleExportAlphaSheet()}
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        {exportingAlphaSheet ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : (
                          <EraserIcon className="size-3.5 text-muted-foreground" />
                        )}
                        <span>透明 PNG</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingSheetToVault || savedSheetToVault}
                        onClick={() => void handleSaveWholeSheetToVault()}
                        className={cn(
                          'h-8.5 rounded-full px-3 text-xs font-medium',
                          savedSheetToVault &&
                            'border-[#19857B]/50 bg-[#19857B]/12 text-[#116E65] dark:text-[#4FD1C5]'
                        )}
                      >
                        {savingSheetToVault ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : savedSheetToVault ? (
                          <BookmarkCheckIcon className="size-3.5" />
                        ) : (
                          <BookmarkPlusIcon className="size-3.5 text-muted-foreground" />
                        )}
                        <span>{savedSheetToVault ? '已存素材' : '存为素材'}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleSendToStudio}
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        <SparklesIcon className="size-3.5" />
                        <span>发创作台</span>
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          triggerDownload(
                            result.imageUrl,
                            downloadFileName(
                              result.title || `character-${result.mode}`,
                              result.imageUrl,
                              'png'
                            )
                          )
                        }
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        <DownloadIcon className="size-3.5" />
                        <span>下载原图</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={savingSheetToVault || savedSheetToVault}
                        onClick={() => void handleSaveWholeSheetToVault()}
                        className={cn(
                          'h-8.5 rounded-full px-3 text-xs font-medium',
                          savedSheetToVault &&
                            'border-[#19857B]/50 bg-[#19857B]/12 text-[#116E65] dark:text-[#4FD1C5]'
                        )}
                      >
                        {savingSheetToVault ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : savedSheetToVault ? (
                          <BookmarkCheckIcon className="size-3.5" />
                        ) : (
                          <BookmarkPlusIcon className="size-3.5 text-muted-foreground" />
                        )}
                        <span>{savedSheetToVault ? '已存素材' : '存为素材'}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleSendToStudio}
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        <SparklesIcon className="size-3.5" />
                        <span>发创作台</span>
                      </Button>
                    </>
                  )}
                  {result.job && (
                    <>
                      {boundCharacter ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={bindingAnchorBusy}
                          onClick={() => void handleBindResultAsCharacterAnchor()}
                          className="h-8.5 rounded-full border-[#19857B]/55 bg-[#19857B]/12 px-3 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                        >
                          {bindingAnchorBusy ? (
                            <LoaderCircleIcon className="size-3.5 animate-spin" />
                          ) : (
                            <CheckIcon className="size-3.5" />
                          )}
                          <span>
                            {mode === 'stickers'
                              ? `存回 @${boundCharacter.name} 表情包`
                              : `设为 @${boundCharacter.name} 设定图`}
                          </span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            playBrassDialTick()
                            setSaveCharOpen(true)
                          }}
                          className="h-8.5 rounded-full px-3 text-xs font-medium"
                        >
                          <ContactRoundIcon className="size-3.5 text-muted-foreground" />
                          <span>存为演员卡</span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPublishJob(result.job!)}
                        className="h-8.5 rounded-full px-3 text-xs font-medium"
                      >
                        <SendIcon className="size-3.5 text-muted-foreground" />
                        <span>投稿画廊</span>
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>

            {result && (
              <span className="text-xs text-muted-foreground">{result.title}</span>
            )}
          </div>

          {errorMessage && !running && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              <span>{errorMessage}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!source || !activeBrush}
                onClick={() => void handleGenerateKit()}
                className="h-8 shrink-0 rounded-full border-destructive/40 px-3.5 text-xs font-semibold text-destructive hover:bg-destructive/10"
              >
                <RotateCcwIcon className="size-3.5" />
                <span>重新生成</span>
              </Button>
            </div>
          )}

          {running ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/75 bg-secondary/35 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="truncate text-sm font-medium text-foreground">
                    {progressText || '生成中…'}
                  </div>
                  <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-border/70">
                    <div className="h-full w-2/5 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none" />
                  </div>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleCancelGenerate}
                className="h-8 shrink-0 rounded-full px-3.5 text-xs"
              >
                停止等待
              </Button>
            </div>
          ) : result?.mode === 'turnaround' ? (
            <Suspense
              fallback={
                <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
                  <LoaderCircleIcon className="mr-2 size-4 animate-spin text-[#E5A918]" />
                  <span>加载角色设定中…</span>
                </div>
              }
            >
              <SheetResultWorkbench
                imageUrl={result.imageUrl}
                title={result.title}
                versions={sheetVersions}
                palette={visiblePalette}
                copiedHex={copiedHex}
                specCardName={specCardName}
                exportingSpecCard={exportingSpecCard}
                onSelectVersion={(url) => {
                  const hit = sheetVersions.find((v) => v.imageUrl === url)
                  if (hit) setResult(hit)
                }}
                onZoomImage={(url, title) => setZoomUrl({ url, title })}
                onCopyHex={(hex) => void handleCopyHex(hex)}
                onChangeSpecCardName={setSpecCardName}
                onExportSpecCard={() => void handleExportSpecCard()}
              />
            </Suspense>
          ) : (
            result && (
              <Suspense
                fallback={
                  <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
                    <LoaderCircleIcon className="mr-2 size-4 animate-spin text-[#E5A918]" />
                    <span>加载表情包中…</span>
                  </div>
                }
              >
                <StickerResultWorkbench
                  imageUrl={result.imageUrl}
                  title={result.title}
                  isGeneratedJob={Boolean(result.job)}
                  activeResultGrid={activeResultGrid}
                  stickerCells={stickerCells}
                  tiles={visibleStickerTiles}
                  slicing={slicing}
                  sliceError={sliceError}
                  packingZip={packingZip}
                  removeBg={removeBg}
                  captionStyle={effectiveCaptionStyle}
                  captionFont={captionFont}
                  captionColor={captionColor}
                  captionScale={captionScale}
                  captionPositions={captionPositions}
                  copiedTileIdx={copiedTileIdx}
                  onSelectGrid={handleSelectStickerGrid}
                  onRetrySlice={() => setSliceRetrySeq((n) => n + 1)}
                  onChangeRemoveBg={setRemoveBg}
                  onChangeCaptionStyle={
                    isDirectSliceResult ? setDirectSliceCaptionStyle : setCaptionStyle
                  }
                  onChangeCaptionFont={setCaptionFont}
                  onChangeCaptionColor={setCaptionColor}
                  onChangeCaptionScale={setCaptionScale}
                  onChangeCaptionPosition={(idx, coord) =>
                    setCaptionPositions((prev) => {
                      if (!coord) {
                        if (!(idx in prev)) return prev
                        const next = { ...prev }
                        delete next[idx]
                        return next
                      }
                      return { ...prev, [idx]: coord }
                    })
                  }
                  onApplyCaptionPositionToAll={(coord) => {
                    const next: Record<number, StickerCaptionCoord> = {}
                    for (let i = 0; i < activeResultGrid.count; i++) {
                      next[i] = { ...coord }
                    }
                    setCaptionPositions(next)
                    toast.success(`已将文字位置同步到全部 ${activeResultGrid.count} 张贴纸`)
                  }}
                  onResetCaptionPositions={() => setCaptionPositions({})}
                  onChangeCellCaption={(idx, caption) => updateStickerCell(idx, { caption })}
                  onZoomFullGrid={() => setZoomUrl({ url: result.imageUrl, title: result.title })}
                  onZoomTile={(tile, idx) => void handleZoomStickerTile(tile, idx)}
                  onCopyTilePng={(tile, idx) => void handleCopyTilePng(tile, idx)}
                  onDownloadSingleTile={(tile, idx) => void handleDownloadSingleTile(tile, idx)}
                  onDownloadZip={() =>
                    void handleDownloadTilesZip(
                      visibleStickerTiles,
                      sanitizeFilenameSegment(result.title, `stickers-${activeResultGrid.id}`)
                    )
                  }
                />
              </Suspense>
            )
          )}
        </section>
      )}

      <ReferenceSourcePickerDialog
        open={sourcePickerOpen}
        activeTab={sourcePickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        showPortraitsTab
        currentImageUrl={source?.previewUrl}
        onSelectLocalFile={(file) => applyLocalFile(file)}
        onTabChange={setSourcePickerTab}
        onOpenChange={setSourcePickerOpen}
        onSelectImage={handleSelectPickerImage}
        onRequestLogin={() => openAuthModal('login')}
      />

      <PublishToGalleryDialog
        job={publishJob}
        open={publishJob !== null}
        onOpenChange={(open) => {
          if (!open) setPublishJob(null)
        }}
      />

      <SaveToCharacterDialog
        open={saveCharOpen}
        onOpenChange={setSaveCharOpen}
        imageUrl={result?.imageUrl ?? ''}
        defaultTitle={result?.title ?? ''}
        defaultKind={result?.mode === 'turnaround' ? 'sheet' : 'sticker'}
        sourceJobId={result?.job?.id ?? null}
      />

      <ImageViewer
        open={zoomUrl !== null}
        imageUrl={zoomUrl?.url || ''}
        title={zoomUrl?.title || '预览'}
        onOpenChange={(open) => {
          if (!open) setZoomUrl(null)
        }}
      />
    </div>
  )
}
