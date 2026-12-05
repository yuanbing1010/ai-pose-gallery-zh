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
  AlertTriangleIcon,
  BookmarkCheckIcon,
  BookmarkIcon,
  BookmarkPlusIcon,
  CheckIcon,
  DownloadIcon,
  EraserIcon,
  FolderHeartIcon,
  ImagePlusIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  PencilIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SendIcon,
  SparklesIcon,
  UploadIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
import { PublishToGalleryDialog } from '@/components/gallery/PublishToGalleryDialog'
import { SheetBlueprintEditor } from '@/components/kit/SheetBlueprintEditor'
import { SheetResultWorkbench } from '@/components/kit/SheetResultWorkbench'
import { StickerResultWorkbench } from '@/components/kit/StickerResultWorkbench'
import {
  EditorialTextEffect,
  KineticRollText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  createUserAssetApi,
  fetchGenerationByIdApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import {
  extractPaletteFromImageUrl,
  normalizeCaptionHex,
  renderCharacterSpecCardPng,
  renderStickerTileBlob,
  renderTransparentImagePng,
  sliceGridImage,
  type SlicedGridTile,
  type StickerCaptionColor,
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
import { useStudio } from '@/store/studioStore'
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

const MAX_STICKER_CELLS = Math.max(...STICKER_GRIDS.map((g) => g.count))
const STICKER_SESSION_KEY = 'castdeck_stickers_session_v1'

interface StickerSessionState {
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
  result?: ResultSnapshot | null
}

const SHEET_SESSION_KEY = 'castdeck_sheet_session_v1'

interface SheetSessionState {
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

/** 上传前将超大参考图压缩至长边 ≤1280px 的轻量 JPEG，大幅减少上游传图耗时与超时率 */
async function compressReferenceBlob(blob: Blob, filename: string): Promise<{ file: Blob; filename: string }> {
  if (blob.size <= 550 * 1024 && blob.type === 'image/jpeg') {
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
    const maxEdge = 1280
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1))
    const w = Math.max(64, Math.round((img.naturalWidth || 1024) * scale))
    const h = Math.max(64, Math.round((img.naturalHeight || 1024) * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return { file: blob, filename }
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    )
    if (!compressed || compressed.size >= blob.size) return { file: blob, filename }
    const nextName = filename.replace(/\.[^.]+$/, '') + '.jpg'
    return { file: compressed, filename: nextName }
  } catch {
    return { file: blob, filename }
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

export function CharacterKitWorkshop({
  mode,
  initialSourceUrl,
}: {
  mode: CharacterKitMode
  initialSourceUrl?: string
}) {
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
    clearRecipe,
    addExtraImage,
    setStudioMode,
    setUserPrompt,
    refreshBootstrap,
  } = useStudio()

  const toolCatalog = platform.toolCatalog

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
      const subOptions =
        ov && ov.subOptions.length > 0
          ? ov.subOptions
          : base.subOptions.map((o) => ({
              id: o.id,
              label: o.label,
              defaultSelected: base.defaultOptionIds.includes(o.id),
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
      Record<SheetAddonId, ReadonlyArray<{ id: string; label: string; defaultSelected?: boolean }>>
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

  const [source, setSource] = useState<SourceDraft | null>(() => {
    if (initialSourceUrl) {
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
  const [running, setRunning] = useState(false)
  const [progressText, setProgressText] = useState('')
  const [result, setResult] = useState<ResultSnapshot | null>(() => {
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
  const [captionPositions, setCaptionPositions] = useState<Record<number, StickerCaptionCoord>>(
    () =>
      initialStickerSession?.captionPositions &&
      typeof initialStickerSession.captionPositions === 'object'
        ? initialStickerSession.captionPositions
        : {}
  )
  const [slicing, setSlicing] = useState(false)
  const [slicedTiles, setSlicedTiles] = useState<SlicedGridTile[]>([])
  const [copiedTileIdx, setCopiedTileIdx] = useState<number | null>(null)
  const [packingZip, setPackingZip] = useState(false)

  // 设定图后处理台（色卡提取 + 角色名设定卡 + 整图去白底 + 整图存私人库 + 本轮多版切换）
  const [sheetVersions, setSheetVersions] = useState<ResultSnapshot[]>(() =>
    mode === 'turnaround' && Array.isArray(initialSheetSession?.sheetVersions)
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
    mode === 'turnaround' && typeof initialSheetSession?.specCardName === 'string'
      ? initialSheetSession.specCardName
      : ''
  )
  const [savingSheetToVault, setSavingSheetToVault] = useState(false)
  const [savedVaultUrls, setSavedVaultUrls] = useState<string[]>(() =>
    mode === 'turnaround' && Array.isArray(initialSheetSession?.savedVaultUrls)
      ? initialSheetSession.savedVaultUrls.filter((u): u is string => typeof u === 'string')
      : []
  )
  const savedSheetToVault = Boolean(result && savedVaultUrls.includes(result.imageUrl))
  const [exportingSpecCard, setExportingSpecCard] = useState(false)
  const [exportingAlphaSheet, setExportingAlphaSheet] = useState(false)
  const [copiedHex, setCopiedHex] = useState<string | null>(null)

  // 弹窗
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('works')
  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const directSliceInputRef = useRef<HTMLInputElement | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const cellCaptionInputRefs = useRef<Array<HTMLInputElement | null>>([])
  const pendingFocusCellIdxRef = useRef<number | null>(null)
  const tileUrlsRef = useRef<string[]>([])
  const objectUrlRef = useRef<string | null>(null)
  const directSliceUrlRef = useRef<string | null>(null)
  const zoomBlobUrlRef = useRef<string | null>(null)
  const topConsoleRef = useRef<HTMLDivElement | null>(null)
  const resultSectionRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    return () => {
      controllerRef.current?.abort()
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
      if (directSliceUrlRef.current) URL.revokeObjectURL(directSliceUrlRef.current)
      if (zoomBlobUrlRef.current) URL.revokeObjectURL(zoomBlobUrlRef.current)
      tileUrlsRef.current.forEach((u) => URL.revokeObjectURL(u))
      tileUrlsRef.current = []
    }
  }, [])

  // 路由停留在本页时若外部带入新的 ?source= 参数，自动同步参考图
  const [syncedInitialSource, setSyncedInitialSource] = useState(initialSourceUrl)
  if (initialSourceUrl && initialSourceUrl !== syncedInitialSource) {
    setSyncedInitialSource(initialSourceUrl)
    setSource((prev) =>
      prev?.previewUrl === initialSourceUrl
        ? prev
        : {
            previewUrl: initialSourceUrl,
            uploadedUrl: initialSourceUrl.startsWith('/api/files/') ? initialSourceUrl : undefined,
            r2Key: initialSourceUrl.startsWith('/api/files/')
              ? initialSourceUrl.slice('/api/files/'.length)
              : undefined,
            filename: 'character.png',
            sourceBadge: '已带入',
          }
    )
  }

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

  const isHighResBrushSelected =
    activeBrush?.resolution === '2K' ||
    (activeBrush?.resolution === '1.5K' &&
      !activeBrush.profile.resolutions.some((r) => r.resolution === '2K'))
  const showHighDensityHint =
    !isHighResBrushSelected &&
    (mode === 'turnaround'
      ? Boolean(activeSheetLayout.highDensity || sheetAddonIds.length >= 3)
      : Boolean(activeStickerGrid.highDensity))

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)).slice(0, 16),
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
    // 切到半身视图时，若服饰与道具只选了下装/鞋履，自动补选一个半身适用项避免空选
    if (SHEET_LAYOUTS.find((l) => l.id === nextLayoutId)?.isBust) {
      setAddonSelections((prev) => {
        const outfitOpts = addonOptionsMap['outfit-props'] ?? []
        const curIds = prev['outfit-props']?.optionIds ?? []
        const kept = curIds.filter((id) =>
          isAddonSubOptionCompatibleWithLayout('outfit-props', id, nextLayoutId)
        )
        if (kept.length > 0) return prev
        const fallback = outfitOpts.find((o) =>
          isAddonSubOptionCompatibleWithLayout('outfit-props', o.id, nextLayoutId)
        )
        if (!fallback) return prev
        return { ...prev, 'outfit-props': { optionIds: [fallback.id] } }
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
      toast.info('至少保留 1 项，不需要可直接点 × 移除')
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
      const payload: SheetSessionState = {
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
      }
      window.sessionStorage.setItem(SHEET_SESSION_KEY, JSON.stringify(payload))
    } catch {
      // 忽略隐私模式或配额异常
    }
  }, [
    addonSelections,
    blueprintArrangement,
    blueprintBlocks,
    extraNote,
    mode,
    result,
    savedVaultUrls,
    sheetAddonIds,
    sheetAspectRatio,
    sheetLayoutId,
    sheetPoseSpecId,
    sheetVersions,
    source,
    specCardName,
  ])

  // 将当前表情包精修会话写入 sessionStorage（跳过本地 blob 链接），刷新不丢参考图、排版与拖拽位置
  useEffect(() => {
    if (mode !== 'stickers') return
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
      const payload: StickerSessionState = {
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
        result: persistableResult,
      }
      window.sessionStorage.setItem(STICKER_SESSION_KEY, JSON.stringify(payload))
    } catch {
      // 忽略隐私模式或配额异常
    }
  }, [
    captionColor,
    captionFont,
    captionPositions,
    captionScale,
    captionStyle,
    customStickerCells,
    mode,
    removeBg,
    result,
    source,
    stickerGridId,
    stickerStyleId,
    stickerThemeId,
  ])

  // 仅在结果图、网格规格或去白底开关变化时切出 512×512 纯净角色图；配字与拖拽 0ms 纯前端实时生效
  useEffect(() => {
    if (!result || result.mode !== 'stickers') return
    let cancelled = false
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
          if (prevUrls.length > 0) {
            window.setTimeout(() => prevUrls.forEach((u) => URL.revokeObjectURL(u)), 200)
          }
        })
        .catch((err) => {
          if (!cancelled) toast.error(err instanceof Error ? err.message : '自动切图失败')
        })
        .finally(() => {
          if (!cancelled) setSlicing(false)
        })
    }, 60)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [activeResultGrid.cols, activeResultGrid.rows, removeBg, result])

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

  const applyLocalFile = useCallback((file: File) => {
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
    setErrorMessage('')
    setSource({
      previewUrl: nextUrl,
      file,
      filename: file.name || 'character.png',
      sourceBadge: '本地角色图',
    })
    playInkStamp()
  }, [])

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (running) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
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
  }, [applyLocalFile, running])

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
    setSyncedInitialSource(undefined)
    setSource(null)
  }

  const handleDirectSliceUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error('请上传 PNG / JPG / WebP 等图片文件')
      return
    }
    if (directSliceUrlRef.current) URL.revokeObjectURL(directSliceUrlRef.current)
    const nextUrl = URL.createObjectURL(file)
    directSliceUrlRef.current = nextUrl
    setErrorMessage('')
    setCaptionPositions({})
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
    }: {
      imageUrl: string
      title: string
      sourceKind: 'gallery' | 'works' | 'vault'
    }) => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = null
      }
      const ownedKey =
        (sourceKind === 'works' || sourceKind === 'vault') && imageUrl.startsWith('/api/files/')
          ? imageUrl.slice('/api/files/'.length)
          : undefined
      setErrorMessage('')
      setSource({
        previewUrl: imageUrl,
        uploadedUrl: ownedKey ? imageUrl : undefined,
        r2Key: ownedKey,
        filename: `${title || 'character'}.png`,
        sourceBadge:
          sourceKind === 'vault' ? '素材' : sourceKind === 'works' ? '作品集' : '画廊',
      })
      playInkStamp()
    },
    []
  )

  const ensureSourceUploaded = useCallback(
    async (draft: SourceDraft): Promise<{ url: string; r2Key?: string }> => {
      if (draft.uploadedUrl && draft.r2Key) {
        return { url: draft.uploadedUrl, r2Key: draft.r2Key }
      }
      let fileToUpload = draft.file
      if (!fileToUpload) {
        const res = await fetch(draft.previewUrl, { credentials: 'include' })
        if (!res.ok) throw new Error('读取角色参考图失败，请重新选择')
        const blob = await res.blob()
        fileToUpload = new File([blob], draft.filename || 'character.png', {
          type: blob.type || 'image/png',
        })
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
    if (!activeBrush) {
      toast.error('当前没有支持图生图的可用画笔')
      return
    }
    if (user.creditBalance < activeBrush.cost) {
      toast.error(`积分不足：本次生成需 ${activeBrush.cost} 积分`)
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
    if (chosenMode === 'stickers') setCaptionPositions({})
    setProgressText('正在上传角色参考图…')
    playCameraShutter()

    window.setTimeout(() => {
      resultSectionRef.current?.scrollIntoView({
        behavior: prefersReduced ? 'auto' : 'smooth',
        block: 'start',
      })
    }, 80)

    try {
      const uploadedRef = await ensureSourceUploaded(source)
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
            setProgressText(p.message || `正在绘制${kitTitle}…`)
          },
        }
      )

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
        setResult(snap)
        if (chosenMode === 'turnaround') {
          setSheetVersions((prev) => [
            snap,
            ...prev.filter((item) => item.imageUrl !== snap.imageUrl),
          ].slice(0, 6))
        }
        playInkStamp()
        void refreshBootstrap()
      }

      if (res.kind === 'done' && res.job.imageUrl) {
        commitResult(res.job)
        return
      }

      if (res.kind === 'queued') {
        const queuedJobId = res.job.id
        setProgressText(`云端排队中（前方 ${Math.max(0, res.queueInfo.aheadCount)} 项）…`)
        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted) return
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted) return
          const polled = await fetchGenerationByIdApi(queuedJobId)
          if (polled.job.status === 'succeeded' && polled.job.imageUrl) {
            commitResult(polled.job)
            return
          }
          if (polled.job.status === 'failed' || polled.job.status === 'cancelled') {
            throw new Error(polled.job.errorMessage || '生成失败，积分已全额退还')
          }
        }
        throw new Error('生成超时，请稍后在云端作品集查看')
      }

      throw new Error('未返回成品图像')
    } catch (err) {
      if (controller.signal.aborted) return
      const msg = err instanceof Error ? err.message : '生成失败，请稍后重试'
      setErrorMessage(msg)
      toast.error(msg)
      void refreshBootstrap()
    } finally {
      if (!controller.signal.aborted) setRunning(false)
    }
  }

  const composeFinalStickerBlob = (tile: SlicedGridTile, idx: number): Promise<Blob> => {
    const caption = stickerCells[idx]?.caption ?? ''
    return renderStickerTileBlob({
      tile,
      caption,
      style: captionStyle,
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
      toast.success(`已打包下载 ${tiles.length} 张图片 (.zip)`)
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
          ? `${activeResultSheetLayout.subtitle} · ${visiblePalette.length} COLOR SWATCHES`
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
    if (!result || result.mode !== 'turnaround') return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (savingSheetToVault || savedSheetToVault) return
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
          filename: `character-sheet-${Date.now()}.png`,
          purpose: 'portrait',
        })
        finalR2Key = uploaded.r2Key
        finalUrl = uploaded.url
      }
      await createUserAssetApi({
        dimension: 'portrait',
        assetFormat: 'image',
        subType: 'character-sheet',
        title: (specCardName.trim() || result.title).slice(0, 40),
        r2Key: finalR2Key,
        imageUrl: finalUrl,
        tags: ['角色设定图', activeResultSheetLayout.label],
        palette: visiblePalette,
        sourceJobId: result.job?.id ?? null,
      })
      const savedUrl = result.imageUrl
      setSavedVaultUrls((prev) => (prev.includes(savedUrl) ? prev : [...prev, savedUrl]))
      playInkStamp()
      toast.success('已将整张设定图存入私人人像素材库')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入私人库失败')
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
    clearRecipe()
    setStudioMode('prompt')
    setUserPrompt('')
    const r2Key = result.imageUrl.startsWith('/api/files/')
      ? result.imageUrl.slice('/api/files/'.length)
      : undefined
    addExtraImage({
      name: result.title,
      url: result.imageUrl,
      r2Key,
    })
    toast.success('已带入创作台继续精修')
    void navigate({ to: '/studio' })
  }

  const handleUseSheetForStickers = () => {
    if (!result || result.mode !== 'turnaround') return
    playInkStamp()
    void navigate({ to: '/stickers', search: { source: result.imageUrl } })
  }

  const handleUseSheetForTwoShot = () => {
    if (!result || result.mode !== 'turnaround') return
    playInkStamp()
    void navigate({ to: '/two-shot', search: { source: result.imageUrl } })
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

  const creditCost = activeBrush?.cost ?? 0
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
    <div className="flex w-full flex-1 flex-col gap-5 pb-10">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* 页头：与全站统一（和纸宋体大标题 + 极简右工具） */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/75 pb-5">
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          <EditorialTextEffect text={pageTitle} stagger={0.04} />
        </h1>

        {mode === 'stickers' && (
          <div className="flex items-center gap-2">
            <input
              ref={directSliceInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/avif"
              className="hidden"
              onChange={handleDirectSliceUpload}
            />
            <Button
              type="button"
              variant="outline"
              title="已有 2×2 / 3×3 / 4×3 表情拼图？跳过生成直接切图、去白底并配字"
              onClick={() => {
                playBrassDialTick()
                directSliceInputRef.current?.click()
              }}
              className="h-9 rounded-full px-3.5 text-xs font-medium"
            >
              <ScissorsIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
              <span>切分已有拼图</span>
            </Button>
          </div>
        )}
      </header>

      {/* ==================== 主工作台（与 /extract 统一 12 列和纸玻璃双栏） ==================== */}
      <div ref={topConsoleRef} className="grid items-stretch gap-5 lg:grid-cols-12 lg:items-start">
        {/* 左栏（5 列）：参考图（桌面端吸顶跟随，消除底部大片留白） */}
        <section
          onDragOver={(e) => {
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
            'atelier-glass relative flex flex-col overflow-hidden rounded-[22px] transition-shadow lg:sticky lg:top-20 lg:col-span-5',
            dragOver && 'ring-2 ring-[#E5A918]'
          )}
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-sm font-semibold text-foreground">参考图</span>
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  playBrassDialTick()
                  fileInputRef.current?.click()
                }}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <UploadIcon className="size-3 text-[#855B00] dark:text-[#F5C443]" />
                <span>本地</span>
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  playBrassDialTick()
                  setSourcePickerTab('gallery')
                  setSourcePickerOpen(true)
                }}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ImagesIcon className="size-3 text-[#19857B] dark:text-[#4FD1C5]" />
                <span>画廊</span>
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  playBrassDialTick()
                  setSourcePickerTab('vault')
                  setSourcePickerOpen(true)
                }}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <BookmarkIcon className="size-3 text-[#855B00] dark:text-[#F5C443]" />
                <span>素材</span>
              </button>
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  playBrassDialTick()
                  setSourcePickerTab('works')
                  setSourcePickerOpen(true)
                }}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderHeartIcon className="size-3 text-[#D9381E] dark:text-[#FF7A63]" />
                <span>作品集</span>
                {recentSucceededWorks.length > 0 && (
                  <span className="font-mono text-xs opacity-65 tabular-nums">
                    {recentSucceededWorks.length}
                  </span>
                )}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {source && (
                <>
                  {source.sourceBadge && (
                    <span className="hidden rounded-full bg-secondary/75 px-2 py-0.5 text-xs text-muted-foreground sm:inline">
                      {source.sourceBadge}
                    </span>
                  )}
                  {!sourceLoadError && (
                    <button
                      type="button"
                      aria-label="查看大图"
                      title="查看大图"
                      onClick={() => setZoomUrl({ url: source.previewUrl, title: '参考图' })}
                      className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/50 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <ZoomInIcon className="size-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={running}
                    aria-label="清空参考图"
                    title="清空"
                    onClick={handleClearSource}
                    className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/50 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          <div
            className="relative flex min-h-[340px] flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 lg:min-h-[420px] dark:bg-[#161513]/85"
            style={{
              backgroundImage:
                'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.08) 0%, rgba(217,56,30,0.02) 52%, transparent 76%)',
            }}
          >
            {source && (
              <>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-4 left-4 size-3.5 border-t-2 border-l-2 border-[#855B00]/35 dark:border-[#E5A918]/45"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-4 right-4 size-3.5 border-t-2 border-r-2 border-[#855B00]/35 dark:border-[#E5A918]/45"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-4 left-4 size-3.5 border-b-2 border-l-2 border-[#855B00]/35 dark:border-[#E5A918]/45"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-4 bottom-4 size-3.5 border-r-2 border-b-2 border-[#855B00]/35 dark:border-[#E5A918]/45"
                />
              </>
            )}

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
                  className="relative inline-flex max-h-full max-w-full cursor-zoom-in overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_18px_42px_rgba(20,18,14,0.16)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A918] dark:border-white/12 dark:bg-black/90 dark:shadow-[0_22px_54px_rgba(0,0,0,0.6)]"
                >
                  <img
                    src={source.previewUrl}
                    alt="参考图"
                    onError={() => setFailedSourceUrl(source.previewUrl)}
                    className="block max-h-[480px] max-w-full object-contain"
                  />
                  {running && (
                    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                      {prefersReduced ? (
                        <div className="absolute inset-0 rounded-2xl ring-2 ring-inset ring-[#E5A918]/75" />
                      ) : (
                        <motion.div
                          initial={{ y: '-100%' }}
                          animate={{ y: '0%' }}
                          transition={{
                            duration: 2.1,
                            repeat: Infinity,
                            repeatType: 'reverse',
                            ease: 'easeInOut',
                          }}
                          className="absolute inset-0 flex flex-col justify-end"
                        >
                          <div className="h-20 w-full bg-gradient-to-b from-transparent via-[#E5A918]/24 to-[#E5A918]/10" />
                          <div className="h-[2px] w-full bg-gradient-to-r from-[#E5A918] via-[#FFF4D2] to-[#D9381E]" />
                        </motion.div>
                      )}
                    </div>
                  )}
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={running}
                onClick={() => {
                  playBrassDialTick()
                  fileInputRef.current?.click()
                }}
                className="group flex h-full w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-foreground/20 bg-card/55 px-5 py-8 text-center transition-colors hover:border-[#E5A918]/65 hover:bg-card/75 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A918] disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/[0.025] dark:hover:bg-white/[0.04]"
              >
                <div className="relative flex size-14 items-center justify-center rounded-full border border-[#E5A918]/45 bg-gradient-to-br from-white via-[#F4F0E6] to-[#E8E2D5] shadow-[0_10px_24px_rgba(20,18,14,0.10)] transition-transform duration-200 group-hover:scale-105 dark:from-[#2A2824] dark:via-[#1F1E1A] dark:to-[#161513]">
                  <ImagePlusIcon className="size-5 text-[#855B00] dark:text-[#F5C443]" />
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-foreground">上传角色图</div>
                  <p className="text-xs text-muted-foreground">点击选择、拖入或 Ctrl+V 粘贴</p>
                </div>
              </button>
            )}
          </div>
        </section>

        {/* 右栏（7 列）：参数配置 */}
        <section className="atelier-glass relative flex min-w-0 flex-col justify-between gap-5 rounded-[22px] p-4 sm:p-5 lg:col-span-7">
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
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
                                className="size-1.5 shrink-0 rounded-full bg-[#D9381E] dark:bg-[#F5C443]"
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
                                className="size-1.5 shrink-0 rounded-full bg-[#D9381E] dark:bg-[#F5C443]"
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
                          title={compatible ? addon.hint : '半身视图不适用'}
                          disabled={running || !compatible}
                          onClick={() => {
                            if (active) {
                              playBrassDialTick()
                              setFocusedAddonId(isFocused ? null : addon.id)
                            } else {
                              handleToggleSheetAddon(addon.id)
                            }
                          }}
                          className="inline-flex h-full cursor-pointer items-center gap-1.5 px-3 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <span
                            aria-hidden="true"
                            className="size-2 rounded-full"
                            style={{ backgroundColor: addon.accentHex }}
                          />
                          <span>{addon.label}</span>
                          {active && (
                            <span className="font-mono text-xs text-[#855B00] dark:text-[#F5C443]">
                              {pickedCount}
                            </span>
                          )}
                        </button>
                        {active && !running && (
                          <button
                            type="button"
                            aria-label={`移除 ${addon.label}`}
                            title={`移除 ${addon.label}`}
                            onClick={() => handleToggleSheetAddon(addon.id)}
                            className="inline-flex h-full cursor-pointer items-center border-l border-border/60 pr-2.5 pl-1.5 text-muted-foreground transition-colors hover:text-destructive"
                          >
                            <XIcon className="size-3" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>

                {activeFocusedAddonSpec && (
                  <div className="space-y-2.5 rounded-xl bg-secondary/45 p-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                        <span
                          className="size-2 rounded-full"
                          style={{ backgroundColor: activeFocusedAddonSpec.accentHex }}
                        />
                        <span>{activeFocusedAddonSpec.label}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-muted-foreground tabular-nums">
                          已选{' '}
                          {
                            getAddonSelectedLabels(
                              activeFocusedAddonSpec.id,
                              addonSelections[activeFocusedAddonSpec.id],
                              activeFocusedAddonSpec.subOptions,
                              Boolean(activeSheetLayout.isBust)
                            ).length
                          }{' '}
                          /{' '}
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
                        <button
                          type="button"
                          onClick={() => {
                            playBrassDialTick()
                            setFocusedAddonId(null)
                          }}
                          className="cursor-pointer rounded-full px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-card hover:text-foreground"
                        >
                          收起
                        </button>
                      </div>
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
              </div>

              <Input
                value={extraNote}
                disabled={running}
                onChange={(e) => setExtraNote(e.target.value)}
                maxLength={200}
                placeholder="补充细节，如：补全背面长发层次、保留左耳耳饰（可选）"
                className="h-9 rounded-xl border-border/90 bg-card text-base sm:text-xs dark:border-white/15 dark:bg-[#161513]/90"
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
                  {activeStickerStyle.id === 'original' && stickerGridId === '4x3' && (
                    <p className="text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
                      原画风细节较密，建议选 2×2 或 3×3
                    </p>
                  )}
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
                      <PencilIcon className="size-3 text-[#855B00] dark:text-[#F5C443]" />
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

          {/* 生图前高危排布预警（T-Pose 撞手 / 多特写偏密） */}
          {(tPoseCrowded || sheetDensityOvercrowded) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5A918]/45 bg-[#E5A918]/10 px-3 py-2 text-xs text-[#734E00] dark:border-[#E5A918]/35 dark:bg-[#E5A918]/12 dark:text-[#F5C443]">
              <div className="flex min-w-0 items-center gap-1.5">
                <AlertTriangleIcon className="size-3.5 shrink-0" />
                <span>
                  {tPoseCrowded && sheetDensityOvercrowded
                    ? 'T-Pose 臂展较宽且特写偏密，容易撞手或裁切，建议改用 A-Pose 并精简至 1~2 项特写'
                    : tPoseCrowded
                      ? 'T-Pose 臂展较宽，四视图或带特写时容易撞手，建议改用 A-Pose'
                      : '当前特写偏密，容易裁切或糊图，建议精简至 1~2 项特写或减少子项'}
                </span>
              </div>
              {tPoseCrowded && configuredPoses.some((p) => p.id === 'a-pose') && (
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
              )}
            </div>
          )}

          {/* 底部操作栏：共享画笔抽屉 + 唯一主按钮 */}
          <BrushPickerDock
            providers={providers}
            providersLoaded={providersLoaded}
            activeProviderId={activeBrush?.providerId ?? selectedProvider}
            activeProfileId={activeBrush?.profile.profileId ?? null}
            selectedProfileByProvider={selectedProfileByProvider}
            activeBrushName={
              activeBrush?.profile.displayName ||
              (providersLoaded ? '暂无可用画笔' : '选择画笔')
            }
            activeResolution={activeBrush?.resolution ?? null}
            resolutionOptions={activeBrush?.profile.resolutions}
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
            className="border-t border-border/80 pt-4"
            extraControls={
              showHighDensityHint
                ? (() => {
                    const highResTarget =
                      activeBrush?.profile.resolutions.find((r) => r.resolution === '2K')
                        ?.resolution ??
                      activeBrush?.profile.resolutions.find((r) => r.resolution === '1.5K')
                        ?.resolution ??
                      null
                    return (
                      <button
                        type="button"
                        disabled={running}
                        onClick={() => {
                          playBrassDialTick()
                          if (activeBrush && highResTarget) {
                            setSelectedResolutionForProfile(
                              activeBrush.profile.profileId,
                              highResTarget
                            )
                          } else {
                            setBrushDrawerOpen(true)
                          }
                        }}
                        className="cursor-pointer rounded-full border border-[#E5A918]/40 bg-[#E5A918]/12 px-2.5 py-1 text-xs font-medium text-[#855B00] transition-colors hover:border-[#E5A918]/75 hover:bg-[#E5A918]/20 disabled:cursor-not-allowed disabled:opacity-45 dark:text-[#F5C443]"
                      >
                        {highResTarget ? `建议切 ${highResTarget}` : '建议高分辨率画笔'}
                      </button>
                    )
                  })()
                : undefined
            }
            action={
              <ViewfinderButton
                type="button"
                tone="vermilion"
                foley="none"
                disabled={running || (Boolean(user) && !activeBrush)}
                onClick={() => void handleGenerateKit()}
                className="h-11 w-full border-0 px-6 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto sm:min-w-[192px]"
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
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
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
                      className="h-8 rounded-full px-3 text-xs font-medium"
                    >
                      <UploadIcon className="size-3.5" />
                      <span>更换网格</span>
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
                        className="h-8 rounded-full px-3 text-xs font-medium"
                      >
                        <DownloadIcon className="size-3.5" />
                        <span>下载整图</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={exportingAlphaSheet}
                        onClick={() => void handleExportAlphaSheet()}
                        className="h-8 rounded-full px-3 text-xs font-medium"
                      >
                        {exportingAlphaSheet ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : (
                          <EraserIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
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
                          'h-8 rounded-full px-3 text-xs font-medium',
                          savedSheetToVault &&
                            'border-[#19857B]/50 bg-[#19857B]/12 text-[#19857B] dark:text-[#4FD1C5]'
                        )}
                      >
                        {savingSheetToVault ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin" />
                        ) : savedSheetToVault ? (
                          <BookmarkCheckIcon className="size-3.5" />
                        ) : (
                          <BookmarkPlusIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        )}
                        <span>{savedSheetToVault ? '已存素材库' : '存为素材'}</span>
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
                            downloadFileName(`character-${result.mode}`, result.imageUrl, 'png')
                          )
                        }
                        className="h-8 rounded-full px-3 text-xs font-medium"
                      >
                        <DownloadIcon className="size-3.5" />
                        <span>下载整图</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleSendToStudio}
                        className="h-8 rounded-full px-3 text-xs font-medium"
                      >
                        <WandSparklesIcon className="size-3.5" />
                        <span>发创作台</span>
                      </Button>
                    </>
                  )}
                  {result.job && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPublishJob(result.job!)}
                      className="h-8 rounded-full px-3 text-xs font-medium"
                    >
                      <SendIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                      <span>投稿画廊</span>
                    </Button>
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
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-secondary/40 py-20 text-center">
              <LoaderCircleIcon className="size-7 animate-spin text-[#D9381E] dark:text-[#F5C443]" />
              <div className="text-sm font-medium text-foreground">
                {progressText || '生成中…'}
              </div>
            </div>
          ) : result?.mode === 'turnaround' ? (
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
              onSendToStudio={handleSendToStudio}
              onUseForTwoShot={handleUseSheetForTwoShot}
              onUseForStickers={handleUseSheetForStickers}
            />
          ) : (
            result && (
              <StickerResultWorkbench
                imageUrl={result.imageUrl}
                title={result.title}
                isGeneratedJob={Boolean(result.job)}
                activeResultGrid={activeResultGrid}
                stickerCells={stickerCells}
                tiles={visibleStickerTiles}
                slicing={slicing}
                packingZip={packingZip}
                removeBg={removeBg}
                captionStyle={captionStyle}
                captionFont={captionFont}
                captionColor={captionColor}
                captionScale={captionScale}
                captionPositions={captionPositions}
                copiedTileIdx={copiedTileIdx}
                onSelectGrid={handleSelectStickerGrid}
                onChangeRemoveBg={setRemoveBg}
                onChangeCaptionStyle={setCaptionStyle}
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
                    `stickers-${activeResultGrid.id}`
                  )
                }
              />
            )
          )}
        </section>
      )}

      <ReferenceSourcePickerDialog
        open={sourcePickerOpen}
        activeTab={sourcePickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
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
