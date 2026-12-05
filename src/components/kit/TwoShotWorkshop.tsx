import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Link, useNavigate } from '@tanstack/react-router'
import { useReducedMotion } from 'motion/react'
import {
  ArrowLeftRightIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  Columns2Icon,
  DownloadIcon,
  FolderHeartIcon,
  GripVerticalIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  LogInIcon,
  MountainIcon,
  PersonStandingIcon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  SmileIcon,
  SparklesIcon,
  Trash2Icon,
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
import {
  EditorialTextEffect,
  KineticRollText,
  ViewfinderButton,
} from '@/components/motion/SignatureBlocks'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { Button } from '@/components/ui/button'
import {
  createUserAssetApi,
  fetchGenerationByIdApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName } from '@/lib/recipeImages'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import type { KitGenerationPayload } from '../../../shared/characterKit'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  type GenerationHistoryItem,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioResolution,
} from '../../../shared/studio'
import {
  buildTwoShotSummary,
  CAST_SEAT_ORDER,
  pickClosestTwoShotAspectRatio,
  TWO_SHOT_ASPECT_RATIOS,
  TWO_SHOT_LAYOUTS,
  TWO_SHOT_STYLE_MODES,
  type CastSeatId,
  type TwoShotAspectRatioId,
  type TwoShotLayoutId,
  type TwoShotStyleModeId,
} from '../../../shared/twoShot'

interface RoleDraft {
  previewUrl: string
  uploadedUrl?: string
  r2Key?: string
  file?: File
  filename: string
  label: string
  sourceBadge?: string
}

type SlotTarget = CastSeatId | 'scene' | 'compRef'

interface BrushChoice {
  key: string
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  resolution: StudioResolution | null
  cost: number
}

interface SessionShot {
  job: GenerationHistoryItem
  summary: string
  layoutLabel: string
  aspectRatio: string
  castPreviews: Array<{ seat: CastSeatId; url: string }>
}

interface PersistedDraft {
  castCount?: number
  castBySeat?: Partial<Record<CastSeatId, Omit<RoleDraft, 'file'> | null>>
  compRef?: Omit<RoleDraft, 'file'> | null
  sceneRef?: Omit<RoleDraft, 'file'> | null
  layout?: TwoShotLayoutId
  aspectRatio?: TwoShotAspectRatioId
  styleMode?: TwoShotStyleModeId
  storyPrompt?: string
}

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024
const TWO_SHOT_DRAFT_KEY = 'castdeck_multishot_draft_v3'

const SEAT_STYLE: Record<
  CastSeatId,
  { badge: string; ring: string; dot: string; label: string }
> = {
  A: {
    badge: 'border-[#E5A918]/55 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F5C443]',
    ring: 'border-[#E5A918]',
    dot: 'bg-[#E5A918]',
    label: '角色 A',
  },
  B: {
    badge: 'border-[#19857B]/55 bg-[#19857B]/14 text-[#116E65] dark:text-[#5EEAD4]',
    ring: 'border-[#19857B]',
    dot: 'bg-[#19857B]',
    label: '角色 B',
  },
  C: {
    badge: 'border-[#D9381E]/50 bg-[#D9381E]/12 text-[#B82914] dark:text-[#FF8A75]',
    ring: 'border-[#D9381E]',
    dot: 'bg-[#D9381E]',
    label: '角色 C',
  },
  D: {
    badge: 'border-[#9B4D5B]/50 bg-[#9B4D5B]/14 text-[#7A3442] dark:text-[#E8A3AE]',
    ring: 'border-[#9B4D5B]',
    dot: 'bg-[#9B4D5B]',
    label: '角色 D',
  },
}

const VIEWFINDER_ASPECT: Record<TwoShotAspectRatioId, string> = {
  '9:16': 'aspect-[9/16] max-w-[235px]',
  '3:4': 'aspect-[3/4] max-w-[300px]',
  '1:1': 'aspect-square max-w-[340px]',
  '4:3': 'aspect-[4/3] max-w-[420px]',
  '16:9': 'aspect-[16/9] max-w-[460px]',
}

const RATIO_ICON_BOX: Record<TwoShotAspectRatioId, string> = {
  '9:16': 'h-3.5 w-2',
  '3:4': 'h-3.5 w-2.5',
  '1:1': 'h-3 w-3',
  '4:3': 'h-2.5 w-3.5',
  '16:9': 'h-2 w-3.5',
}

function toPersistableDraft(draft: RoleDraft | null | undefined): Omit<RoleDraft, 'file'> | null {
  if (!draft || !draft.previewUrl || draft.previewUrl.startsWith('blob:')) return null
  return {
    previewUrl: draft.previewUrl,
    uploadedUrl: draft.uploadedUrl,
    r2Key: draft.r2Key,
    filename: draft.filename,
    label: draft.label,
    sourceBadge: draft.sourceBadge,
  }
}

function readSavedDraft(): PersistedDraft | null {
  try {
    const raw = window.sessionStorage.getItem(TWO_SHOT_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PersistedDraft
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function makeDraftFromUrl(url: string, fallbackLabel: string, badge: string): RoleDraft {
  const ownedKey = url.startsWith('/api/files/') ? url.slice('/api/files/'.length) : undefined
  return {
    previewUrl: url,
    uploadedUrl: ownedKey ? url : undefined,
    r2Key: ownedKey,
    filename: `${fallbackLabel}.png`,
    label: fallbackLabel,
    sourceBadge: badge,
  }
}

async function compressReferenceBlob(
  blob: Blob,
  filename: string
): Promise<{ file: Blob; filename: string }> {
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
    return { file: compressed, filename: filename.replace(/\.[^.]+$/, '') + '.jpg' }
  } catch {
    return { file: blob, filename }
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

function normalizeDefaultSeatLabel(
  draft: RoleDraft | null | undefined,
  nextSeat: CastSeatId
): RoleDraft | null {
  if (!draft) return null
  return /^角色 [A-D]$/.test(draft.label) ? { ...draft, label: `角色 ${nextSeat}` } : draft
}

interface SortableSeatCardProps {
  seat: CastSeatId
  castCount: number
  canRemove: boolean
  draft: RoleDraft | null
  running: boolean
  isFileDragOver: boolean
  isPulsing: boolean
  registerCardEl: (el: HTMLDivElement | null) => void
  registerFileInput: (el: HTMLInputElement | null) => void
  onFocusSeat: () => void
  onFileDragOver: (e: DragEvent<HTMLDivElement>) => void
  onFileDragLeave: () => void
  onFileDrop: (e: DragEvent<HTMLDivElement>) => void
  onFileChange: (e: ChangeEvent<HTMLInputElement>) => void
  onClearDraft: () => void
  onRemoveSeat: () => void
  onZoomDraft: (url: string, title: string) => void
  onBrokenImage: () => void
  onTriggerUpload: () => void
  onOpenPicker: () => void
}

function SortableSeatCard({
  seat,
  castCount,
  canRemove,
  draft,
  running,
  isFileDragOver,
  isPulsing,
  registerCardEl,
  registerFileInput,
  onFocusSeat,
  onFileDragOver,
  onFileDragLeave,
  onFileDrop,
  onFileChange,
  onClearDraft,
  onRemoveSeat,
  onZoomDraft,
  onBrokenImage,
  onTriggerUpload,
  onOpenPicker,
}: SortableSeatCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: seat,
    disabled: running,
  })
  const style = SEAT_STYLE[seat]

  return (
    <div
      ref={(el) => {
        setNodeRef(el)
        registerCardEl(el)
      }}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      onClick={onFocusSeat}
      onDragOver={onFileDragOver}
      onDragLeave={onFileDragLeave}
      onDrop={onFileDrop}
      className={cn(
        'relative flex min-w-0 flex-1 flex-col gap-2 rounded-2xl border p-2.5 transition-[border-color,background-color,box-shadow] duration-150 sm:p-3',
        isDragging
          ? 'z-30 border-[#E5A918] bg-card shadow-xl ring-2 ring-[#E5A918]/35'
          : isFileDragOver
            ? 'border-[#D9381E] bg-[#D9381E]/5'
            : isPulsing
              ? 'border-[#D9381E] bg-[#D9381E]/5 ring-2 ring-[#D9381E]/25'
              : 'border-border/80 bg-card/85'
      )}
    >
      <input
        ref={registerFileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        className="hidden"
        onChange={onFileChange}
      />

      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          disabled={running}
          title="拖动调整出场顺序"
          aria-label={`拖动调整${style.label}顺序`}
          {...attributes}
          {...listeners}
          className={cn(
            'inline-flex touch-none items-center gap-1 rounded-full border py-0.5 pr-2 pl-1.5 text-xs font-bold transition-opacity disabled:pointer-events-none disabled:opacity-50',
            isDragging ? 'cursor-grabbing' : 'cursor-grab',
            style.badge
          )}
        >
          <GripVerticalIcon className="size-3 shrink-0 opacity-65" />
          <span>{style.label}</span>
        </button>
        <div className="flex items-center gap-0.5">
          {draft && (
            <button
              type="button"
              disabled={running}
              aria-label={`清空${style.label}`}
              title="清空图片"
              onClick={onClearDraft}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              disabled={running}
              aria-label={`移除${style.label}席位`}
              title="移除席位"
              onClick={onRemoveSeat}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive disabled:pointer-events-none disabled:opacity-40"
            >
              <Trash2Icon className="size-3" />
            </button>
          )}
        </div>
      </div>

      {draft ? (
        <div className="flex flex-1 flex-col justify-between gap-2">
          <button
            type="button"
            onClick={() => onZoomDraft(draft.previewUrl, draft.label)}
            title="点击查看大图"
            className={cn(
              'group relative w-full cursor-zoom-in overflow-hidden rounded-xl border border-border/80 bg-secondary',
              castCount >= 3 ? 'aspect-square' : 'aspect-[4/5]'
            )}
          >
            <img
              src={draft.previewUrl}
              alt={draft.label}
              onError={onBrokenImage}
              className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
            />
            {draft.sourceBadge && (
              <span className="absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white">
                {draft.sourceBadge}
              </span>
            )}
            <span
              aria-hidden="true"
              className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100"
            >
              <ZoomInIcon className="size-3.5" />
            </span>
          </button>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={running}
              onClick={onTriggerUpload}
              className="inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-xl border border-border bg-secondary/50 px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
            >
              <UploadIcon className="hidden size-3 shrink-0 sm:inline-block" />
              <span>重传</span>
            </button>
            <button
              type="button"
              disabled={running}
              onClick={onOpenPicker}
              className="inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-xl border border-border bg-secondary/50 px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
            >
              <FolderHeartIcon className="hidden size-3 shrink-0 text-[#D9381E] sm:inline-block dark:text-[#FF7A63]" />
              <span>换图</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            'flex flex-1 flex-col items-center justify-between gap-2 rounded-xl border border-dashed border-border bg-secondary/35 p-2.5 text-center',
            castCount >= 3 ? 'min-h-[146px] sm:aspect-square' : 'min-h-[180px] sm:aspect-[4/5]'
          )}
        >
          <button
            type="button"
            disabled={running}
            onClick={onTriggerUpload}
            className="group flex w-full flex-1 cursor-pointer flex-col items-center justify-center gap-1.5 focus:outline-none disabled:pointer-events-none disabled:opacity-50"
          >
            <span className="flex size-9 items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors group-hover:border-[#E5A918]/65 group-hover:text-foreground">
              <ImagePlusIcon className="size-4" />
            </span>
            <span className="text-xs font-medium text-muted-foreground group-hover:text-foreground">
              上传本地图
            </span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={onOpenPicker}
            className="inline-flex h-7.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full bg-foreground px-2.5 text-xs font-semibold whitespace-nowrap text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
          >
            <FolderHeartIcon className="size-3.5 shrink-0" />
            <span>从素材选</span>
          </button>
        </div>
      )}
    </div>
  )
}

export function TwoShotWorkshop({
  initialSourceUrl,
  initialCompRefUrl,
  initialCompRefLabel,
}: {
  initialSourceUrl?: string
  initialCompRefUrl?: string
  initialCompRefLabel?: string
}) {
  const navigate = useNavigate()
  const prefersReduced = useReducedMotion()
  const {
    user,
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
    refreshHistory,
  } = useStudio()

  const savedDraft = useMemo(() => readSavedDraft(), [])

  const [castCount, setCastCount] = useState<number>(() => {
    const n = savedDraft?.castCount
    return typeof n === 'number' && n >= 2 && n <= 4 ? Math.round(n) : 2
  })
  const [castBySeat, setCastBySeat] = useState<Record<CastSeatId, RoleDraft | null>>(() => {
    const base: Record<CastSeatId, RoleDraft | null> = {
      A: savedDraft?.castBySeat?.A ?? null,
      B: savedDraft?.castBySeat?.B ?? null,
      C: savedDraft?.castBySeat?.C ?? null,
      D: savedDraft?.castBySeat?.D ?? null,
    }
    if (initialSourceUrl) {
      base.A = makeDraftFromUrl(initialSourceUrl, '角色 A', '传入参考')
    }
    return base
  })
  const [compRef, setCompRef] = useState<RoleDraft | null>(() =>
    initialCompRefUrl
      ? makeDraftFromUrl(
          initialCompRefUrl,
          (initialCompRefLabel || '构图参考').slice(0, 18),
          '姿势库'
        )
      : savedDraft?.compRef ?? null
  )
  const [sceneRef, setSceneRef] = useState<RoleDraft | null>(() => savedDraft?.sceneRef ?? null)

  const [layout, setLayout] = useState<TwoShotLayoutId>(() =>
    initialCompRefUrl
      ? 'single'
      : TWO_SHOT_LAYOUTS.some((l) => l.id === savedDraft?.layout)
        ? savedDraft!.layout!
        : 'single'
  )
  const [aspectRatio, setAspectRatio] = useState<TwoShotAspectRatioId>(() =>
    TWO_SHOT_ASPECT_RATIOS.some((r) => r.id === savedDraft?.aspectRatio)
      ? savedDraft!.aspectRatio!
      : '3:4'
  )
  const [styleMode, setStyleMode] = useState<TwoShotStyleModeId>(() =>
    TWO_SHOT_STYLE_MODES.some((s) => s.id === savedDraft?.styleMode)
      ? savedDraft!.styleMode!
      : 'preserve'
  )
  const [storyPrompt, setStoryPrompt] = useState(() =>
    typeof savedDraft?.storyPrompt === 'string' ? savedDraft.storyPrompt.slice(0, 320) : ''
  )

  const [pickerTarget, setPickerTarget] = useState<SlotTarget | null>(null)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('portraits')
  const [dragTarget, setDragTarget] = useState<SlotTarget | null>(null)
  const [pulseSeat, setPulseSeat] = useState<CastSeatId | null>(null)
  const [brushDrawerOpen, setBrushDrawerOpen] = useState(false)
  const [compareRefsOpen, setCompareRefsOpen] = useState(false)

  const [running, setRunning] = useState(false)
  const [progressMsg, setProgressMsg] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [sessionShots, setSessionShots] = useState<SessionShot[]>([])
  const [activeShotId, setActiveShotId] = useState<string | null>(null)
  const [savingVaultJobId, setSavingVaultJobId] = useState<string | null>(null)
  const [savedVaultJobIds, setSavedVaultJobIds] = useState<Record<string, boolean>>({})

  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)

  const fileInputsRef = useRef<Partial<Record<SlotTarget, HTMLInputElement | null>>>({})
  const seatElRefs = useRef<Partial<Record<CastSeatId, HTMLDivElement | null>>>({})
  const stageSectionRef = useRef<HTMLElement | null>(null)
  const createdObjectUrlsRef = useRef<Set<string>>(new Set())
  const lastFocusedSeatRef = useRef<CastSeatId>('A')
  const abortRef = useRef<AbortController | null>(null)

  const activeSeats = useMemo(() => CAST_SEAT_ORDER.slice(0, castCount), [castCount])

  const syncAspectRatioFromUrl = useCallback((url: string) => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setAspectRatio(pickClosestTwoShotAspectRatio(img.naturalWidth, img.naturalHeight))
      }
    }
    img.src = url
  }, [])

  // 路由 ?source= / ?compRef= 变化时在渲染期同步
  const [prevInitialSourceUrl, setPrevInitialSourceUrl] = useState(initialSourceUrl)
  if (initialSourceUrl && initialSourceUrl !== prevInitialSourceUrl) {
    setPrevInitialSourceUrl(initialSourceUrl)
    const emptySeat = CAST_SEAT_ORDER.slice(0, castCount).find((s) => !castBySeat[s]) ?? 'A'
    setCastBySeat((prev) => ({
      ...prev,
      [emptySeat]: makeDraftFromUrl(initialSourceUrl, `角色 ${emptySeat}`, '传入参考'),
    }))
  }

  const [prevInitialCompRefUrl, setPrevInitialCompRefUrl] = useState(initialCompRefUrl)
  if (initialCompRefUrl && initialCompRefUrl !== prevInitialCompRefUrl) {
    setPrevInitialCompRefUrl(initialCompRefUrl)
    setCompRef(
      makeDraftFromUrl(
        initialCompRefUrl,
        (initialCompRefLabel || '构图参考').slice(0, 18),
        '姿势库'
      )
    )
    setLayout('single')
  }

  useEffect(() => {
    if (initialCompRefUrl) {
      syncAspectRatioFromUrl(initialCompRefUrl)
    }
  }, [initialCompRefUrl, syncAspectRatioFromUrl])

  // 自动回收已被替换或清空的本地 ObjectURL
  useEffect(() => {
    const activeUrls = new Set([
      castBySeat.A?.previewUrl,
      castBySeat.B?.previewUrl,
      castBySeat.C?.previewUrl,
      castBySeat.D?.previewUrl,
      compRef?.previewUrl,
      sceneRef?.previewUrl,
    ])
    for (const url of createdObjectUrlsRef.current) {
      if (!activeUrls.has(url)) {
        URL.revokeObjectURL(url)
        createdObjectUrlsRef.current.delete(url)
      }
    }
  }, [
    castBySeat.A?.previewUrl,
    castBySeat.B?.previewUrl,
    castBySeat.C?.previewUrl,
    castBySeat.D?.previewUrl,
    compRef?.previewUrl,
    sceneRef?.previewUrl,
  ])

  useEffect(() => {
    const urls = createdObjectUrlsRef.current
    return () => {
      abortRef.current?.abort()
      urls.forEach((u) => URL.revokeObjectURL(u))
      urls.clear()
    }
  }, [])

  // 草稿自动同步 sessionStorage
  useEffect(() => {
    try {
      const payload: PersistedDraft = {
        castCount,
        castBySeat: {
          A: toPersistableDraft(castBySeat.A),
          B: toPersistableDraft(castBySeat.B),
          C: toPersistableDraft(castBySeat.C),
          D: toPersistableDraft(castBySeat.D),
        },
        compRef: toPersistableDraft(compRef),
        sceneRef: toPersistableDraft(sceneRef),
        layout,
        aspectRatio,
        styleMode,
        storyPrompt,
      }
      window.sessionStorage.setItem(TWO_SHOT_DRAFT_KEY, JSON.stringify(payload))
    } catch {
      // 存储受限时忽略
    }
  }, [castCount, castBySeat, compRef, sceneRef, layout, aspectRatio, styleMode, storyPrompt])

  // 拦截整页意外拖放
  useEffect(() => {
    const prevent = (e: globalThis.DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault()
    }
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [])

  const brushChoices = useMemo<BrushChoice[]>(() => {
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
    const prefId = selectedProfileByProvider[selectedProvider]
    return (
      brushChoices.find(
        (b) => b.providerId === selectedProvider && b.profile.profileId === prefId
      ) ??
      brushChoices.find((b) => b.providerId === selectedProvider) ??
      brushChoices[0] ??
      null
    )
  }, [brushChoices, selectedProvider, selectedProfileByProvider])

  const recentSucceededWorks = useMemo(
    () => history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)),
    [history]
  )

  const filmstripShots = useMemo<SessionShot[]>(() => {
    const seen = new Set<string>()
    const merged: SessionShot[] = []
    for (const s of sessionShots) {
      if (seen.has(s.job.id)) continue
      seen.add(s.job.id)
      merged.push(s)
    }
    for (const h of recentSucceededWorks) {
      if (seen.has(h.id)) continue
      const summary = h.recipeSummary || ''
      if (!summary.includes('合影')) continue
      seen.add(h.id)
      const extras = h.snapshot?.recipe?.extraImages ?? []
      const castPreviews = extras
        .filter((ex) => !ex.id?.includes('scene') && !ex.id?.includes('comp'))
        .slice(0, 4)
        .map((ex, idx) => ({ seat: CAST_SEAT_ORDER[idx]!, url: ex.url }))
      merged.push({
        job: h,
        summary,
        layoutLabel:
          summary.includes('四格连拍') || summary.includes('人生四格')
            ? '四格连拍'
            : summary.includes('三格电影') || summary.includes('电影三格')
              ? '三格电影'
              : summary.includes('分屏同框')
                ? '分屏同框'
                : '单张合影',
        aspectRatio: h.aspectRatio || '3:4',
        castPreviews,
      })
      if (merged.length >= 8) break
    }
    return merged
  }, [sessionShots, recentSucceededWorks])

  const activeShot = useMemo(
    () => (activeShotId ? filmstripShots.find((s) => s.job.id === activeShotId) ?? null : null),
    [filmstripShots, activeShotId]
  )
  const resultJob = activeShot?.job ?? null
  const supportsCustomRatio = layout === 'single' || layout === 'split'
  const effectiveRatio: TwoShotAspectRatioId = supportsCustomRatio ? aspectRatio : '3:4'
  const activeLayoutSpec = TWO_SHOT_LAYOUTS.find((l) => l.id === layout) ?? TWO_SHOT_LAYOUTS[0]!
  const activeLayoutLabel = activeLayoutSpec.label
  const creditCost = activeBrush?.cost ?? 0
  const totalRefCount =
    castCount +
    (layout === 'single' && compRef ? 1 : 0) +
    (layout !== 'photobooth' && sceneRef ? 1 : 0)
  // shortcut: 前端按当前后端硬上限（Grok 5 / Seedream 6）提示，若后续后台透出单画笔 maxImages 可改为直接读取
  const providerMaxRefs =
    activeBrush?.providerId === 'grok' ? 5 : activeBrush?.providerId === 'seedream' ? 6 : 10
  const refLimitNotice =
    activeBrush && activeBrush.profile.needsStitchedSheet
      ? '当前画笔对多图支持较弱，建议切换其他画笔'
      : activeBrush && totalRefCount > providerMaxRefs
        ? `当前画笔最多接收 ${providerMaxRefs} 张参考图，已装入 ${totalRefCount} 张，建议减少参考图或切换画笔`
        : ''

  const setDraftForSlot = useCallback((slot: SlotTarget, draft: RoleDraft | null) => {
    if (slot === 'scene') setSceneRef(draft)
    else if (slot === 'compRef') setCompRef(draft)
    else setCastBySeat((prev) => ({ ...prev, [slot]: draft }))
  }, [])

  const handleBrokenSlotImage = useCallback(
    (slot: SlotTarget) => {
      setDraftForSlot(slot, null)
      toast.info('已清理失效的参考图缓存')
    },
    [setDraftForSlot]
  )

  const openPickerForSlot = useCallback(
    (slot: SlotTarget) => {
      if (running) return
      playBrassDialTick()
      if (slot === 'scene') {
        setPickerTab('gallery')
      } else if (slot === 'compRef') {
        setPickerTab('poses')
      } else {
        lastFocusedSeatRef.current = slot
        setPickerTab(user ? 'vault' : 'portraits')
      }
      setPickerTarget(slot)
    },
    [running, user]
  )

  const applyLocalFileToSlot = useCallback(
    (slot: SlotTarget, file: File) => {
      if (running) return
      if (!file.type.startsWith('image/')) {
        toast.error('请上传 PNG / JPG / WebP 等图片文件')
        return
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        toast.error('单张参考图请控制在 15 MB 以内')
        return
      }
      const objUrl = URL.createObjectURL(file)
      createdObjectUrlsRef.current.add(objUrl)
      if (slot !== 'scene' && slot !== 'compRef') {
        lastFocusedSeatRef.current = slot
      }
      const fallbackName =
        slot === 'scene' ? '场景参考' : slot === 'compRef' ? '构图参考' : `角色 ${slot}`
      const cleanLabel = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 18) || fallbackName
      setDraftForSlot(slot, {
        previewUrl: objUrl,
        file,
        filename: file.name || `${fallbackName}.png`,
        label: cleanLabel,
        sourceBadge: '本地上传',
      })
      if (slot === 'compRef') {
        syncAspectRatioFromUrl(objUrl)
      }
      playCameraShutter()
    },
    [running, setDraftForSlot, syncAspectRatioFromUrl]
  )

  // 全局 Ctrl+V 粘贴图片：按首个空席位 → 最近焦点席位装入
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (running || pickerTarget !== null) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            e.preventDefault()
            const targetSeat =
              activeSeats.find((s) => !castBySeat[s]) ?? lastFocusedSeatRef.current
            applyLocalFileToSlot(targetSeat, file)
            toast.success(`已粘贴到角色 ${targetSeat}`)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [running, pickerTarget, activeSeats, castBySeat, applyLocalFileToSlot])

  const handleFileChange = (slot: SlotTarget) => (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) applyLocalFileToSlot(slot, file)
  }

  const seatSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 140, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleSeatDragEnd = useCallback(
    (event: DragEndEvent) => {
      if (running) return
      const { active, over } = event
      if (!over || active.id === over.id) return
      const oldIdx = activeSeats.indexOf(active.id as CastSeatId)
      const newIdx = activeSeats.indexOf(over.id as CastSeatId)
      if (oldIdx < 0 || newIdx < 0 || oldIdx === newIdx) return
      playMechanicalSwitch(1.04)
      setCastBySeat((prev) => {
        const reordered = arrayMove(
          activeSeats.map((s) => prev[s]),
          oldIdx,
          newIdx
        )
        const next = { ...prev }
        activeSeats.forEach((seat, idx) => {
          next[seat] = normalizeDefaultSeatLabel(reordered[idx], seat)
        })
        return next
      })
    },
    [running, activeSeats]
  )

  const handleSwapPair = () => {
    if (running || castCount !== 2 || !activeSeats.some((s) => castBySeat[s])) return
    playMechanicalSwitch(1.04)
    setCastBySeat((prev) => ({
      ...prev,
      A: normalizeDefaultSeatLabel(prev.B, 'A'),
      B: normalizeDefaultSeatLabel(prev.A, 'B'),
    }))
  }

  const handleAddSeat = () => {
    if (running || castCount >= 4) return
    playMechanicalSwitch(1.08)
    const nextCount = castCount + 1
    setCastCount(nextCount)
    if (nextCount >= 3 && !compRef && (aspectRatio === '3:4' || aspectRatio === '9:16')) {
      setAspectRatio(nextCount === 3 ? '4:3' : '16:9')
    }
  }

  const handleRemoveSeat = (seat: CastSeatId) => {
    if (running || castCount <= 2) return
    playMechanicalSwitch(0.95)
    const remaining = activeSeats.filter((s) => s !== seat).map((s) => castBySeat[s])
    setCastBySeat({
      A: normalizeDefaultSeatLabel(remaining[0], 'A'),
      B: normalizeDefaultSeatLabel(remaining[1], 'B'),
      C: normalizeDefaultSeatLabel(remaining[2], 'C'),
      D: null,
    })
    setCastCount(castCount - 1)
  }

  const handleDropOnSlot = (slot: SlotTarget) => (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragTarget(null)
    if (running) return
    const file = e.dataTransfer.files?.[0]
    if (file) applyLocalFileToSlot(slot, file)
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
      if (!pickerTarget) return
      const ownedKey =
        (sourceKind === 'works' || sourceKind === 'vault') && imageUrl.startsWith('/api/files/')
          ? imageUrl.slice('/api/files/'.length)
          : undefined
      const fallback =
        pickerTarget === 'scene'
          ? '场景参考'
          : pickerTarget === 'compRef'
            ? '构图参考'
            : `角色 ${pickerTarget}`
      setDraftForSlot(pickerTarget, {
        previewUrl: imageUrl,
        uploadedUrl: ownedKey ? imageUrl : undefined,
        r2Key: ownedKey,
        filename: `${title || fallback}.png`,
        label: title.trim().slice(0, 18) || fallback,
        sourceBadge:
          sourceBadge ||
          (sourceKind === 'vault' ? '素材' : sourceKind === 'works' ? '作品集' : '画廊'),
      })
      if (pickerTarget === 'compRef') {
        syncAspectRatioFromUrl(imageUrl)
      }
      playInkStamp()
    },
    [pickerTarget, setDraftForSlot, syncAspectRatioFromUrl]
  )

  const ensureUploadedRef = useCallback(
    async (
      slot: SlotTarget,
      draft: RoleDraft,
      purpose: 'portrait' | 'extra'
    ): Promise<{ url: string; r2Key?: string }> => {
      if (draft.r2Key) {
        return { url: draft.uploadedUrl || `/api/files/${draft.r2Key}`, r2Key: draft.r2Key }
      }
      let rawBlob: Blob
      if (draft.file) {
        rawBlob = draft.file
      } else {
        const res = await fetch(draft.previewUrl, { credentials: 'include' })
        if (!res.ok) throw new Error(`读取参考图「${draft.label}」失败`)
        rawBlob = await res.blob()
      }
      const compressed = await compressReferenceBlob(rawBlob, draft.filename)
      const uploaded = await uploadReferenceFileApi({
        file: compressed.file,
        filename: compressed.filename,
        purpose,
      })
      const resolvedUrl = uploaded.url || `/api/files/${uploaded.r2Key}`
      const updateDraft = (prev: RoleDraft | null) =>
        prev && prev.previewUrl === draft.previewUrl
          ? { ...prev, uploadedUrl: resolvedUrl, r2Key: uploaded.r2Key }
          : prev
      if (slot === 'scene') setSceneRef(updateDraft)
      else if (slot === 'compRef') setCompRef(updateDraft)
      else setCastBySeat((prev) => ({ ...prev, [slot]: updateDraft(prev[slot]) }))
      return { url: resolvedUrl, r2Key: uploaded.r2Key }
    },
    []
  )

  const highlightMissingSeat = (seat: CastSeatId) => {
    setPulseSeat(seat)
    const el = seatElRefs.current[seat]
    if (el) {
      const rect = el.getBoundingClientRect()
      if (rect.top < 72 || rect.bottom > window.innerHeight - 72) {
        el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'center' })
      }
    }
    window.setTimeout(() => setPulseSeat((cur) => (cur === seat ? null : cur)), 1400)
  }

  const handleCancelGenerate = () => {
    if (!running) return
    abortRef.current?.abort()
    abortRef.current = null
    setRunning(false)
    setProgressMsg('')
    toast.info('已停止等待，若云端任务已开始稍后可在作品集查看')
  }

  const handleGenerate = async () => {
    if (running) return
    if (!user) {
      openAuthModal('login')
      return
    }
    const missingSeat = activeSeats.find((s) => !castBySeat[s])
    if (missingSeat) {
      highlightMissingSeat(missingSeat)
      toast.info(`请先装入角色 ${missingSeat}`)
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无可用画笔，请稍后再试')
      return
    }
    if (user.role !== 'admin' && creditCost > user.creditBalance) {
      toast.error(`积分不足：本次需要 ${creditCost} 积分，当前剩余 ${user.creditBalance} 积分`)
      openAccountModal('redeem')
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setBrushDrawerOpen(false)
    setErrorMessage('')
    setRunning(true)
    setProgressMsg('正在整理角色参考图…')
    playCameraShutter()

    if (window.innerWidth < 1024) {
      window.setTimeout(() => {
        stageSectionRef.current?.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        })
      }, 80)
    }

    const chosenLayout = layout
    const chosenRatio: TwoShotAspectRatioId =
      chosenLayout === 'single' || chosenLayout === 'split' ? aspectRatio : '3:4'
    const chosenStyle = styleMode
    const chosenStory = storyPrompt.trim()

    try {
      const castUploaded = await Promise.all(
        activeSeats.map((seat) => ensureUploadedRef(seat, castBySeat[seat]!, 'portrait'))
      )
      const [compUploaded, sceneUploaded] = await Promise.all([
        chosenLayout === 'single' && compRef
          ? ensureUploadedRef('compRef', compRef, 'extra')
          : Promise.resolve(null),
        chosenLayout !== 'photobooth' && sceneRef
          ? ensureUploadedRef('scene', sceneRef, 'extra')
          : Promise.resolve(null),
      ])
      if (controller.signal.aborted) return

      const hasCompositionRef = Boolean(compUploaded)
      const hasSceneRef = Boolean(sceneUploaded)
      const summary = buildTwoShotSummary({
        castCount,
        layout: chosenLayout,
        aspectRatio: chosenRatio,
        hasCompositionRef,
        hasSceneRef,
      })

      const kitPayload: KitGenerationPayload = {
        kind: 'two-shot',
        castCount,
        layout: chosenLayout,
        aspectRatio: chosenRatio,
        styleMode: chosenStyle,
        hasCompositionRef,
        hasSceneRef,
        storyPrompt: chosenStory || undefined,
      }

      const extraImages = [
        ...activeSeats.map((seat, idx) => ({
          id: `cast_${seat.toLowerCase()}`,
          name: `角色 ${seat}：${castBySeat[seat]?.label || `角色 ${seat}`}`,
          url: castUploaded[idx]!.url,
          ...(castUploaded[idx]!.r2Key ? { r2Key: castUploaded[idx]!.r2Key } : {}),
        })),
        ...(compUploaded
          ? [
              {
                id: 'cast_comp_ref',
                name: `构图参考：${compRef?.label || '构图参考'}`,
                url: compUploaded.url,
                ...(compUploaded.r2Key ? { r2Key: compUploaded.r2Key } : {}),
              },
            ]
          : []),
        ...(sceneUploaded
          ? [
              {
                id: 'cast_scene_ref',
                name: `场景参考：${sceneRef?.label || '场景参考'}`,
                url: sceneUploaded.url,
                ...(sceneUploaded.r2Key ? { r2Key: sceneUploaded.r2Key } : {}),
              },
            ]
          : []),
      ]

      setProgressMsg('正在绘制多人合影…')
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'kit',
          kitLabel: summary.slice(0, 48),
          kitPayload,
          userPrompt: '',
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio: chosenRatio,
          recipe: { portrait: null, costume: null, pose: null, extraImages },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            setProgressMsg(p.message || '正在绘制多人合影…')
          },
        }
      )

      let finalJob: GenerationHistoryItem | null = res.kind === 'done' ? res.job : null
      if (res.kind === 'queued') {
        const ahead = Math.max(0, res.queueInfo.aheadCount)
        setProgressMsg(ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…')
        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted) return
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted) return
          const { job } = await fetchGenerationByIdApi(res.job.id)
          if (job.status === 'succeeded' && job.imageUrl) {
            finalJob = job
            break
          }
          if (job.status === 'failed' || job.status === 'cancelled') {
            throw new Error(job.errorMessage || '合影生成失败，积分已全额退还')
          }
        }
        if (!finalJob) throw new Error('生成超时，请稍后在作品集中查看')
      }

      if (controller.signal.aborted) return
      if (!finalJob || finalJob.status !== 'succeeded' || !finalJob.imageUrl) {
        throw new Error(finalJob?.errorMessage || '未能生成合影，积分已自动退还')
      }

      const shot: SessionShot = {
        job: finalJob,
        summary,
        layoutLabel:
          TWO_SHOT_LAYOUTS.find((l) => l.id === chosenLayout)?.label ?? '单张合影',
        aspectRatio: chosenRatio,
        castPreviews: activeSeats.map((seat, idx) => ({
          seat,
          url: castUploaded[idx]!.url,
        })),
      }
      setSessionShots((prev) => [shot, ...prev.filter((s) => s.job.id !== finalJob.id)].slice(0, 8))
      setActiveShotId(finalJob.id)
      playInkStamp()
      toast.success('多人合影已生成')
      void refreshHistory()
      void refreshBootstrap()
    } catch (err) {
      if (controller.signal.aborted) return
      const msg = err instanceof Error ? err.message : '合影生成失败'
      setErrorMessage(msg)
      toast.error(msg)
      void refreshBootstrap()
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setRunning(false)
        setProgressMsg('')
      }
    }
  }

  const handleDownloadResult = () => {
    if (!resultJob?.imageUrl) return
    const baseName = activeShot?.summary || `多人合影-${resultJob.id.slice(0, 6)}`
    const link = document.createElement('a')
    link.href = resultJob.imageUrl
    link.download = downloadFileName(baseName, resultJob.imageUrl)
    link.rel = 'noopener'
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  const handleSaveShotToVault = async () => {
    if (!resultJob?.imageUrl || !activeShot) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (savingVaultJobId === resultJob.id || savedVaultJobIds[resultJob.id]) return
    setSavingVaultJobId(resultJob.id)
    try {
      const ownedKey = resultJob.imageUrl.startsWith('/api/files/')
        ? resultJob.imageUrl.slice('/api/files/'.length)
        : undefined
      let finalR2Key = ownedKey
      let finalUrl = resultJob.imageUrl
      if (!finalR2Key) {
        const res = await fetch(resultJob.imageUrl, { credentials: 'include' })
        const blob = await res.blob()
        const uploaded = await uploadReferenceFileApi({
          file: blob,
          filename: `group-shot-${Date.now()}.png`,
          purpose: 'portrait',
        })
        finalR2Key = uploaded.r2Key
        finalUrl = uploaded.url
      }
      await createUserAssetApi({
        dimension: 'portrait',
        assetFormat: 'image',
        subType: 'two-shot',
        title: activeShot.summary.slice(0, 40),
        r2Key: finalR2Key,
        imageUrl: finalUrl,
        tags: ['多人合影', activeShot.layoutLabel],
        sourceJobId: resultJob.id,
      })
      setSavedVaultJobIds((prev) => ({ ...prev, [resultJob.id]: true }))
      playInkStamp()
      toast.success('已存入我的素材')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '存入素材失败')
    } finally {
      setSavingVaultJobId(null)
    }
  }

  const handleSendToStudio = () => {
    if (!resultJob?.imageUrl || !activeShot) return
    clearRecipe()
    setStudioMode('prompt')
    setUserPrompt('')
    const r2Key = resultJob.imageUrl.startsWith('/api/files/')
      ? resultJob.imageUrl.slice('/api/files/'.length)
      : undefined
    addExtraImage({
      name: activeShot.summary,
      url: resultJob.imageUrl,
      r2Key,
    })
    playInkStamp()
    toast.success('已带入创作台继续精修')
    void navigate({ to: '/studio' })
  }

  const renderOptionalRefChip = (
    slot: 'compRef' | 'scene',
    draft: RoleDraft | null,
    label: string,
    icon: typeof PersonStandingIcon,
    accentClass: string
  ) => {
    const Icon = icon
    const isDropOver = dragTarget === slot
    return (
      <div
        onDragOver={(e) => {
          if (running) return
          e.preventDefault()
          setDragTarget(slot)
        }}
        onDragLeave={() => setDragTarget((cur) => (cur === slot ? null : cur))}
        onDrop={handleDropOnSlot(slot)}
        className={cn(
          'min-w-0 flex-1 rounded-xl border transition-colors',
          isDropOver
            ? 'border-[#D9381E] bg-[#D9381E]/6'
            : draft
              ? 'border-[#E5A918]/55 bg-card/90 p-1.5'
              : 'border-dashed border-border/85 bg-secondary/25 p-1.5'
        )}
      >
        <input
          ref={(el) => {
            fileInputsRef.current[slot] = el
          }}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif"
          className="hidden"
          onChange={handleFileChange(slot)}
        />
        {draft ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoomUrl({ url: draft.previewUrl, title: draft.label })}
              className="size-9 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-border/80 bg-secondary"
            >
              <img
                src={draft.previewUrl}
                alt={draft.label}
                onError={() => handleBrokenSlotImage(slot)}
                className="size-full object-cover object-top"
              />
            </button>
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-foreground">{label}</div>
              <div className="truncate text-xs text-muted-foreground">{draft.label}</div>
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => openPickerForSlot(slot)}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-full border border-border bg-secondary/60 px-2 text-xs font-medium text-foreground hover:bg-secondary"
            >
              换
            </button>
            <button
              type="button"
              disabled={running}
              aria-label={`移除${label}`}
              onClick={() => setDraftForSlot(slot, null)}
              className="inline-flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-destructive"
            >
              <XIcon className="size-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-1.5 px-1 py-0.5">
            <button
              type="button"
              disabled={running}
              onClick={() => openPickerForSlot(slot)}
              className="inline-flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs font-medium text-foreground/85 transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
            >
              <Icon className={cn('size-3.5 shrink-0', accentClass)} />
              <span className="truncate">{label}</span>
            </button>
            <button
              type="button"
              disabled={running}
              aria-label={`上传${label}`}
              title="上传本地图"
              onClick={() => fileInputsRef.current[slot]?.click()}
              className="inline-flex size-6.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <UploadIcon className="size-3" />
            </button>
          </div>
        )}
      </div>
    )
  }

  const isSavedCurrentShot = Boolean(resultJob && savedVaultJobIds[resultJob.id])
  const isSavingCurrentShot = Boolean(resultJob && savingVaultJobId === resultJob.id)
  const loadedCount = activeSeats.filter((s) => Boolean(castBySeat[s])).length
  const compareList =
    activeShot?.castPreviews.length
      ? activeShot.castPreviews
      : activeSeats
          .filter((s) => Boolean(castBySeat[s]?.previewUrl))
          .map((s) => ({ seat: s, url: castBySeat[s]!.previewUrl }))

  return (
    <div className="flex w-full flex-1 flex-col gap-5 pb-6">
      {/* 极简编辑部页头 */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/75 pb-4">
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[36px]">
          <EditorialTextEffect text="多人合影" stagger={0.04} />
        </h1>
      </header>

      {/* 主工作区：左 4 项正交控制台 + 右实时预览/成片 */}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,510px)_1fr]">
        {/* 左栏 */}
        <section className="atelier-glass relative flex flex-col gap-5 rounded-[22px] p-4 sm:p-5">
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px] rounded-t-[22px]"
          />

          {/* 1. 出场角色（2～4 人） */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-foreground">出场角色</span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {loadedCount}/{castCount}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {castCount < 4 && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleAddSeat}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:pointer-events-none disabled:opacity-40"
                  >
                    <PlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                    <span>加角色</span>
                  </button>
                )}
                {castCount === 2 && (
                  <button
                    type="button"
                    disabled={running || loadedCount === 0}
                    onClick={handleSwapPair}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <ArrowLeftRightIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                    <span>互换左右</span>
                  </button>
                )}
              </div>
            </div>

            <DndContext
              sensors={seatSensors}
              collisionDetection={closestCenter}
              onDragEnd={handleSeatDragEnd}
            >
              <SortableContext items={[...activeSeats]} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-2 gap-2.5">
                  {activeSeats.map((seat, idx) => (
                    <SortableSeatCard
                      key={seat}
                      seat={seat}
                      castCount={castCount}
                      canRemove={castCount > 2 && idx >= 2}
                      draft={castBySeat[seat]}
                      running={running}
                      isFileDragOver={dragTarget === seat}
                      isPulsing={pulseSeat === seat}
                      registerCardEl={(el) => {
                        seatElRefs.current[seat] = el
                      }}
                      registerFileInput={(el) => {
                        fileInputsRef.current[seat] = el
                      }}
                      onFocusSeat={() => {
                        lastFocusedSeatRef.current = seat
                      }}
                      onFileDragOver={(e) => {
                        if (running) return
                        e.preventDefault()
                        setDragTarget(seat)
                      }}
                      onFileDragLeave={() =>
                        setDragTarget((cur) => (cur === seat ? null : cur))
                      }
                      onFileDrop={handleDropOnSlot(seat)}
                      onFileChange={handleFileChange(seat)}
                      onClearDraft={() => setDraftForSlot(seat, null)}
                      onRemoveSeat={() => handleRemoveSeat(seat)}
                      onZoomDraft={(url, title) => setZoomUrl({ url, title })}
                      onBrokenImage={() => handleBrokenSlotImage(seat)}
                      onTriggerUpload={() => fileInputsRef.current[seat]?.click()}
                      onOpenPicker={() => openPickerForSlot(seat)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </div>

          {/* 2. 成片形态：单张合影 / 分屏同框 / 三格电影 / 四格连拍 */}
          <div className="space-y-2 border-t border-border/75 pt-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-foreground">成片形态</span>
              <span className="truncate text-xs text-muted-foreground">
                {activeLayoutSpec.hint}
              </span>
            </div>
            <div
              role="radiogroup"
              aria-label="成片形态"
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
            >
              {TWO_SHOT_LAYOUTS.map((item) => {
                const active = item.id === layout
                const glyphBorder = active ? 'border-[#E5A918]' : 'border-current opacity-60'
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={running}
                    title={item.hint}
                    onClick={() => {
                      playBrassDialTick()
                      setLayout(item.id)
                    }}
                    className={cn(
                      'flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-xs font-semibold whitespace-nowrap transition-[border-color,background-color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-55',
                      active
                        ? 'border-[#E5A918]/90 bg-card text-foreground shadow-[0_6px_16px_-10px_rgba(20,18,14,0.28)] dark:border-[#E5A918]/65 dark:bg-[#22211e]'
                        : 'border-border/80 bg-secondary/25 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                    )}
                  >
                    {item.id === 'single' ? (
                      <span
                        aria-hidden="true"
                        className={cn('h-3.5 w-3 shrink-0 rounded-[2px] border-[1.5px]', glyphBorder)}
                      />
                    ) : item.id === 'split' ? (
                      <span
                        aria-hidden="true"
                        className="grid h-3.5 w-3.5 shrink-0 grid-cols-2 gap-[1.5px]"
                      >
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                      </span>
                    ) : item.id === 'triptych' ? (
                      <span
                        aria-hidden="true"
                        className="flex h-3.5 w-3 shrink-0 flex-col justify-between"
                      >
                        <span className={cn('h-[3.5px] w-full rounded-[1px] border', glyphBorder)} />
                        <span className={cn('h-[3.5px] w-full rounded-[1px] border', glyphBorder)} />
                        <span className={cn('h-[3.5px] w-full rounded-[1px] border', glyphBorder)} />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="grid h-3.5 w-3 shrink-0 grid-cols-2 grid-rows-2 gap-[1.5px]"
                      >
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                        <span className={cn('rounded-[1px] border', glyphBorder)} />
                      </span>
                    )}
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 3. 画面内容：自然语言描述 + 可选参考图 */}
          <div className="space-y-2.5 border-t border-border/75 pt-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="multi-shot-story" className="text-sm font-semibold text-foreground">
                画面描述
              </label>
              {storyPrompt.length > 0 && (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {storyPrompt.length}/320
                </span>
              )}
            </div>

            <textarea
              id="multi-shot-story"
              value={storyPrompt}
              disabled={running}
              onChange={(e) => setStoryPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !running) {
                  e.preventDefault()
                  void handleGenerate()
                }
              }}
              rows={3}
              maxLength={320}
              placeholder={
                layout === 'photobooth'
                  ? '可写四格各自的表情与动作，留空自动搭配四组互动…'
                  : layout === 'triptych'
                    ? '可写三格剧情推进或中文字幕台词，留空自动排布远景相遇→互动特写→并肩定格…'
                    : layout === 'split'
                      ? '可写各自场景与呼应细节，留空自动营造隔空分屏氛围，例如：左格雨夜街头、右格晴朗海边，各自抬头望天…'
                      : castCount === 2
                        ? '描述互动动作、景别、服装、场景或画面文字，留空则自然合影，例如：微雨街头共撑透明雨伞，半身微笑看向镜头…'
                        : `描述 ${castCount} 人的互动、景别、场景或画面文字，留空则自然合影，例如：落日天台并肩举杯大笑，中景电影感逆光…`
              }
              className="w-full resize-none rounded-xl border border-border/85 bg-secondary/35 px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground transition-colors focus:border-[#E5A918]/70 focus:bg-card focus:outline-none disabled:opacity-55 sm:text-xs"
            />

            {layout === 'single' ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {renderOptionalRefChip(
                  'compRef',
                  compRef,
                  '构图参考',
                  PersonStandingIcon,
                  'text-[#855B00] dark:text-[#F5C443]'
                )}
                {renderOptionalRefChip(
                  'scene',
                  sceneRef,
                  '场景参考',
                  MountainIcon,
                  'text-[#19857B] dark:text-[#4FD1C5]'
                )}
              </div>
            ) : layout === 'split' || layout === 'triptych' ? (
              <div className="grid grid-cols-1">
                {renderOptionalRefChip(
                  'scene',
                  sceneRef,
                  '场景参考',
                  MountainIcon,
                  'text-[#19857B] dark:text-[#4FD1C5]'
                )}
              </div>
            ) : null}
          </div>

          {/* 4. 画面规格：纯画幅比例 + 互斥画风 */}
          <div className="space-y-3.5 border-t border-border/75 pt-4">
            {supportsCustomRatio && (
              <div className="space-y-2">
                <span className="block text-sm font-semibold text-foreground">画幅比例</span>
                <div
                  role="radiogroup"
                  aria-label="画幅比例"
                  className="grid grid-cols-5 gap-1.5"
                >
                  {TWO_SHOT_ASPECT_RATIOS.map((item) => {
                    const active = item.id === aspectRatio
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={running}
                        onClick={() => {
                          playBrassDialTick()
                          setAspectRatio(item.id)
                        }}
                        className={cn(
                          'flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-1 font-mono text-xs font-semibold whitespace-nowrap transition-[border-color,background-color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-55',
                          active
                            ? 'border-[#E5A918]/90 bg-card text-foreground shadow-[0_6px_16px_-10px_rgba(20,18,14,0.28)] dark:border-[#E5A918]/65 dark:bg-[#22211e]'
                            : 'border-border/80 bg-secondary/25 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'hidden shrink-0 rounded-[2px] border-[1.5px] sm:inline-block',
                            RATIO_ICON_BOX[item.id],
                            active ? 'border-[#E5A918]' : 'border-current opacity-60'
                          )}
                        />
                        <span>{item.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="block text-sm font-semibold text-foreground">画风处理</span>
              <div
                role="radiogroup"
                aria-label="画风处理"
                className="grid grid-cols-3 gap-2"
              >
                {TWO_SHOT_STYLE_MODES.map((item) => {
                  const active = item.id === styleMode
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      disabled={running}
                      onClick={() => {
                        playBrassDialTick()
                        setStyleMode(item.id)
                      }}
                      className={cn(
                        'flex h-8.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-[border-color,background-color,box-shadow] duration-150 disabled:pointer-events-none disabled:opacity-55',
                        active
                          ? 'border-[#E5A918]/90 bg-card text-foreground shadow-[0_6px_16px_-10px_rgba(20,18,14,0.28)] dark:border-[#E5A918]/65 dark:bg-[#22211e]'
                          : 'border-border/80 bg-secondary/25 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                      )}
                    >
                      {active && (
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-[#E5A918]" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 无缝吸底发令栏（共用 BrushPickerDock） */}
          <div className="sticky bottom-0 z-30 -mx-4 -mb-4 rounded-b-[22px] border-t border-border/80 bg-card/94 px-4 py-3 backdrop-blur-xl sm:-mx-5 sm:-mb-5 sm:px-5 dark:bg-[#181715]/94">
            {refLimitNotice && !running && (
              <p className="mb-2 rounded-xl border border-[#E5A918]/45 bg-[#E5A918]/10 px-3 py-1.5 text-xs text-[#855B00] dark:text-[#F5C443]">
                {refLimitNotice}
              </p>
            )}
            <BrushPickerDock
              providers={providers}
              providersLoaded={providersLoaded}
              activeProviderId={activeBrush?.providerId ?? selectedProvider}
              activeProfileId={activeBrush?.profile.profileId ?? null}
              selectedProfileByProvider={selectedProfileByProvider}
              activeBrushName={
                activeBrush?.profile.displayName ||
                (providersLoaded ? '暂无可用画笔' : '加载画笔中…')
              }
              activeResolution={activeBrush?.resolution ?? null}
              resolutionOptions={activeBrush?.profile.resolutions}
              onSelectResolution={
                activeBrush
                  ? (res) =>
                      setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                  : undefined
              }
              onSelectProvider={(providerId) => setSelectedProvider(providerId)}
              onSelectProfile={(providerId, profileId) => {
                setSelectedProvider(providerId)
                setSelectedProfileForProvider(providerId, profileId)
              }}
              disabled={running}
              open={brushDrawerOpen}
              onOpenChange={setBrushDrawerOpen}
              action={
                !user ? (
                  <ViewfinderButton
                    type="button"
                    tone="vermilion"
                    size="md"
                    foley="none"
                    onClick={() => openAuthModal('login')}
                    className="flex-1 px-5 sm:flex-initial"
                  >
                    <LogInIcon className="size-4 shrink-0" />
                    <span>登录后生成</span>
                  </ViewfinderButton>
                ) : (
                  <ViewfinderButton
                    type="button"
                    tone="vermilion"
                    size="md"
                    foley="none"
                    disabled={running || !activeBrush}
                    onClick={() => void handleGenerate()}
                    className="flex-1 px-5 sm:flex-initial"
                  >
                    {running ? (
                      <>
                        <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
                        <span>绘制中…</span>
                      </>
                    ) : (
                      <>
                        <SparklesIcon className="size-4 shrink-0" />
                        <KineticRollText
                          text={creditCost > 0 ? `生成合影 · ${creditCost} 积分` : '生成合影'}
                        />
                      </>
                    )}
                  </ViewfinderButton>
                )
              }
            />
          </div>
        </section>

        {/* 右栏：安静的实时取景预览 / 成片台 */}
        <section
          ref={stageSectionRef}
          className="atelier-glass relative flex min-h-[340px] flex-col overflow-hidden rounded-[22px] p-4 sm:p-5 lg:sticky lg:top-20 lg:min-h-[540px]"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
          />

          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-border/75 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-foreground">
                {resultJob?.imageUrl && !running ? '合影成片' : '取景预览'}
              </span>
              {resultJob?.imageUrl && !running && (
                <>
                  {compareList.length > 0 && (
                    <button
                      type="button"
                      aria-pressed={compareRefsOpen}
                      onClick={() => {
                        playBrassDialTick()
                        setCompareRefsOpen((v) => !v)
                      }}
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                        compareRefsOpen
                          ? 'border-[#E5A918]/75 bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                          : 'border-border/80 bg-secondary/50 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <Columns2Icon className="size-3.5" />
                      <span>对照原角</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setCompareRefsOpen(false)
                      setActiveShotId(null)
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-secondary/50 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>返回预览</span>
                  </button>
                </>
              )}
            </div>
            <span className="truncate text-xs text-muted-foreground">
              {activeShot && !running ? (
                <>
                  {activeShot.layoutLabel} ·{' '}
                  <span className="font-mono">{activeShot.aspectRatio}</span>
                </>
              ) : (
                <>
                  {castCount}人 · {activeLayoutLabel} ·{' '}
                  <span className="font-mono">{effectiveRatio}</span>
                </>
              )}
            </span>
          </div>

          {errorMessage && !running && (
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
              <span className="min-w-0 flex-1">{errorMessage}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loadedCount < castCount || !activeBrush}
                onClick={() => void handleGenerate()}
                className="h-7.5 shrink-0 rounded-full border-destructive/40 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10"
              >
                <RotateCcwIcon className="size-3.5" />
                <span>重新生成</span>
              </Button>
            </div>
          )}

          <div className="ed-mat relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl p-4 sm:p-6">
            {running ? (
              <div className="flex flex-col items-center gap-3.5 py-16 text-center">
                <LoaderCircleIcon className="size-8 animate-spin text-[#D9381E] dark:text-[#F5C443]" />
                <div className="text-sm font-semibold text-foreground">
                  {progressMsg || '正在绘制多人合影…'}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCancelGenerate}
                  className="mt-1 h-8 rounded-full px-3.5 text-xs"
                >
                  停止等待
                </Button>
              </div>
            ) : resultJob?.imageUrl ? (
              <div className="flex w-full flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setZoomUrl({
                      url: resultJob.imageUrl,
                      title: activeShot?.summary || resultJob.recipeSummary || '多人合影',
                    })
                  }
                  className="group relative flex max-w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-xl"
                >
                  <img
                    src={resultJob.imageUrl}
                    alt={activeShot?.summary || '多人合影'}
                    className="max-h-[60dvh] max-w-full rounded-xl border border-border/70 object-contain shadow-lg"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute right-2.5 bottom-2.5 flex size-8 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                  >
                    <ZoomInIcon className="size-4" />
                  </span>
                </button>

                {compareRefsOpen && compareList.length > 0 && (
                  <div className="flex w-full max-w-lg flex-wrap items-center justify-center gap-2 rounded-xl border border-border/80 bg-card/90 p-2 backdrop-blur-md">
                    {compareList.map((ref) => (
                      <button
                        key={ref.seat}
                        type="button"
                        onClick={() =>
                          setZoomUrl({ url: ref.url, title: SEAT_STYLE[ref.seat].label })
                        }
                        className="flex cursor-zoom-in items-center gap-1.5 rounded-lg p-1 hover:bg-secondary/60"
                      >
                        <img
                          src={ref.url}
                          alt={SEAT_STYLE[ref.seat].label}
                          className={cn(
                            'size-10 rounded-md border-2 object-cover object-top',
                            SEAT_STYLE[ref.seat].ring
                          )}
                        />
                        <span className="font-mono text-xs font-bold text-foreground">
                          {ref.seat}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* 安静的实时取景预览框 */
              <div className="flex w-full flex-col items-center justify-center py-3">
                <div
                  className={cn(
                    'relative flex w-full items-center justify-center overflow-hidden rounded-2xl border border-foreground/15 bg-card/55 transition-[max-width] duration-200 dark:border-white/12 dark:bg-black/25',
                    VIEWFINDER_ASPECT[effectiveRatio]
                  )}
                >
                  {sceneRef?.previewUrl && layout !== 'photobooth' && (
                    <>
                      <img
                        src={sceneRef.previewUrl}
                        alt=""
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-22 saturate-125 blur-md"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-background/45 dark:bg-black/50"
                      />
                    </>
                  )}

                  {/* 四角取景 L 标 */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2.5 left-2.5 z-20 size-3 border-t-2 border-l-2 border-[#855B00]/45 dark:border-[#E5A918]/50"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2.5 right-2.5 z-20 size-3 border-t-2 border-r-2 border-[#855B00]/45 dark:border-[#E5A918]/50"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute bottom-2.5 left-2.5 z-20 size-3 border-b-2 border-l-2 border-[#855B00]/45 dark:border-[#E5A918]/50"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-2.5 bottom-2.5 z-20 size-3 border-r-2 border-b-2 border-[#855B00]/45 dark:border-[#E5A918]/50"
                  />

                  <span className="pointer-events-none absolute top-2.5 left-1/2 z-20 -translate-x-1/2 rounded-full bg-background/85 px-2 py-0.5 font-mono text-xs text-muted-foreground backdrop-blur-xs">
                    {layout === 'photobooth'
                      ? '2×2'
                      : layout === 'triptych'
                        ? '3×1'
                        : effectiveRatio}
                  </span>

                  {layout === 'photobooth' ? (
                    <div className="relative z-10 grid size-full grid-cols-2 grid-rows-2 gap-1.5 bg-white/85 p-3 dark:bg-[#1E1D1A]">
                      {['01', '02', '03', '04'].map((idxLabel) => (
                        <div
                          key={idxLabel}
                          className="relative flex items-center justify-center overflow-hidden rounded-lg border border-border/75 bg-secondary/50 p-1.5"
                        >
                          <span className="absolute top-1 left-1.5 font-mono text-xs text-muted-foreground/75">
                            {idxLabel}
                          </span>
                          <div className="flex items-center -space-x-2">
                            {activeSeats.map((seat) => {
                              const draft = castBySeat[seat]
                              return (
                                <span
                                  key={seat}
                                  className={cn(
                                    'flex items-center justify-center overflow-hidden rounded-full border-2 bg-card text-xs font-bold shadow-xs',
                                    castCount >= 4 ? 'size-8' : 'size-10',
                                    SEAT_STYLE[seat].ring
                                  )}
                                >
                                  {draft?.previewUrl ? (
                                    <img
                                      src={draft.previewUrl}
                                      alt={draft.label}
                                      className="size-full object-cover object-top"
                                    />
                                  ) : (
                                    <span className="font-mono">{seat}</span>
                                  )}
                                </span>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : layout === 'triptych' ? (
                    <div className="relative z-10 grid size-full grid-rows-3 gap-1.5 bg-[#161513]/92 p-2.5">
                      {['01', '02', '03'].map((idxLabel) => (
                        <div
                          key={idxLabel}
                          className="relative flex items-center justify-center overflow-hidden rounded-md border border-white/10 bg-white/6 px-3"
                        >
                          <span className="absolute top-1 left-2 font-mono text-xs text-white/45">
                            {idxLabel}
                          </span>
                          <div className="flex items-center gap-2">
                            {activeSeats.map((seat) => {
                              const draft = castBySeat[seat]
                              return (
                                <span
                                  key={seat}
                                  className={cn(
                                    'flex items-center justify-center overflow-hidden rounded-full border-2 bg-card text-xs font-bold shadow-xs',
                                    castCount >= 4 ? 'size-8' : 'size-9',
                                    SEAT_STYLE[seat].ring
                                  )}
                                >
                                  {draft?.previewUrl ? (
                                    <img
                                      src={draft.previewUrl}
                                      alt={draft.label}
                                      className="size-full object-cover object-top"
                                    />
                                  ) : (
                                    <span className="font-mono">{seat}</span>
                                  )}
                                </span>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : layout === 'split' ? (
                    <div
                      className={cn(
                        'relative z-10 grid size-full gap-[2px] bg-foreground/20 p-[2px] dark:bg-white/20',
                        castCount === 2
                          ? effectiveRatio === '9:16'
                            ? 'grid-rows-2'
                            : 'grid-cols-2'
                          : castCount === 3
                            ? effectiveRatio === '9:16'
                              ? 'grid-rows-3'
                              : 'grid-cols-3'
                            : effectiveRatio === '16:9' || effectiveRatio === '4:3'
                              ? 'grid-cols-4'
                              : 'grid-cols-2 grid-rows-2'
                      )}
                    >
                      {activeSeats.map((seat) => {
                        const draft = castBySeat[seat]
                        const style = SEAT_STYLE[seat]
                        return (
                          <button
                            key={seat}
                            type="button"
                            disabled={running}
                            onClick={() => openPickerForSlot(seat)}
                            title={draft ? `更换${style.label}` : `装入${style.label}`}
                            className="relative flex size-full cursor-pointer items-center justify-center overflow-hidden bg-card/85 transition-opacity hover:opacity-95"
                          >
                            {draft?.previewUrl ? (
                              <img
                                src={draft.previewUrl}
                                alt={draft.label}
                                className="size-full object-cover object-top"
                              />
                            ) : (
                              <span className="flex flex-col items-center gap-1 text-muted-foreground">
                                <ImagePlusIcon className="size-4" />
                                <span className="font-mono text-xs font-bold text-foreground">
                                  {seat}
                                </span>
                              </span>
                            )}
                            <span
                              aria-hidden="true"
                              className={cn(
                                'pointer-events-none absolute top-1.5 left-1.5 flex size-4.5 items-center justify-center rounded-full font-mono text-xs font-bold text-white shadow-xs',
                                style.dot
                              )}
                            >
                              {seat}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  ) : compRef?.previewUrl ? (
                    <div className="relative z-10 flex size-full flex-col items-center justify-center gap-2.5 p-4 pt-8">
                      <img
                        src={compRef.previewUrl}
                        alt={compRef.label}
                        className="min-h-0 flex-1 rounded-xl border border-border/70 object-contain shadow-sm"
                      />
                      <div className="flex items-center gap-1.5">
                        {activeSeats.map((seat) => {
                          const draft = castBySeat[seat]
                          return (
                            <button
                              key={seat}
                              type="button"
                              disabled={running}
                              onClick={() => openPickerForSlot(seat)}
                              className={cn(
                                'flex size-8 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 bg-card text-xs font-bold shadow-xs transition-transform hover:scale-105',
                                SEAT_STYLE[seat].ring
                              )}
                            >
                              {draft?.previewUrl ? (
                                <img
                                  src={draft.previewUrl}
                                  alt={draft.label}
                                  className="size-full object-cover object-top"
                                />
                              ) : (
                                <span className="font-mono">{seat}</span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="relative z-10 flex w-full items-center justify-center gap-2 px-5 py-8 sm:gap-3">
                      {activeSeats.map((seat) => {
                        const draft = castBySeat[seat]
                        const style = SEAT_STYLE[seat]
                        return (
                          <button
                            key={seat}
                            type="button"
                            disabled={running}
                            onClick={() => openPickerForSlot(seat)}
                            title={draft ? `更换${style.label}` : `装入${style.label}`}
                            className={cn(
                              'relative flex aspect-[3/4] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 bg-card/90 shadow-sm transition-transform duration-150 hover:-translate-y-0.5',
                              castCount === 2 ? 'max-w-[110px]' : castCount === 3 ? 'max-w-[92px]' : 'max-w-[78px]',
                              style.ring
                            )}
                          >
                            {draft?.previewUrl ? (
                              <img
                                src={draft.previewUrl}
                                alt={draft.label}
                                className="size-full object-cover object-top"
                              />
                            ) : (
                              <span className="flex flex-col items-center gap-1 text-muted-foreground">
                                <ImagePlusIcon className="size-4" />
                                <span className="font-mono text-xs font-bold text-foreground">
                                  {seat}
                                </span>
                              </span>
                            )}
                            <span
                              aria-hidden="true"
                              className={cn(
                                'pointer-events-none absolute top-1 left-1 flex size-4.5 items-center justify-center rounded-full font-mono text-xs font-bold text-white shadow-xs',
                                style.dot
                              )}
                            >
                              {seat}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {sceneRef && layout !== 'photobooth' && (
                    <span className="pointer-events-none absolute bottom-2.5 left-1/2 z-20 max-w-[75%] -translate-x-1/2 truncate rounded-full bg-background/85 px-2.5 py-0.5 text-xs text-muted-foreground backdrop-blur-xs">
                      {sceneRef.label}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 最近合影胶片条 */}
          {(filmstripShots.length > 1 || (filmstripShots.length === 1 && !activeShot)) &&
            !running && (
              <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-0.5">
                <span className="shrink-0 text-xs text-muted-foreground">最近合影</span>
                {filmstripShots.map((shot) => {
                  const isSelected = shot.job.id === resultJob?.id
                  return (
                    <button
                      key={shot.job.id}
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        setActiveShotId(shot.job.id)
                      }}
                      title={shot.summary}
                      className={cn(
                        'relative size-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border transition-[border-color,opacity] duration-150',
                        isSelected
                          ? 'border-[#E5A918] opacity-100 ring-1 ring-[#E5A918]/50'
                          : 'border-border/80 opacity-65 hover:opacity-100'
                      )}
                    >
                      <img
                        src={shot.job.imageUrl}
                        alt={shot.summary}
                        className="size-full object-cover"
                      />
                    </button>
                  )
                })}
              </div>
            )}

          {/* 成片底部 5 颗高频操作 */}
          {resultJob?.imageUrl && !running && (
            <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/75 pt-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleDownloadResult}
                  className="h-8.5 rounded-full px-3 text-xs font-medium"
                >
                  <DownloadIcon className="size-3.5" />
                  <span>下载</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSavingCurrentShot || isSavedCurrentShot}
                  onClick={() => void handleSaveShotToVault()}
                  className={cn(
                    'h-8.5 rounded-full px-3 text-xs font-medium',
                    isSavedCurrentShot &&
                      'border-[#19857B]/50 bg-[#19857B]/12 text-[#116E65] dark:text-[#4FD1C5]'
                  )}
                >
                  {isSavingCurrentShot ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : isSavedCurrentShot ? (
                    <BookmarkCheckIcon className="size-3.5" />
                  ) : (
                    <BookmarkPlusIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  )}
                  <span>{isSavedCurrentShot ? '已存素材' : '存为素材'}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPublishJob(resultJob)}
                  className="h-8.5 rounded-full px-3 text-xs font-medium"
                >
                  <SendIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                  <span>投稿画廊</span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSendToStudio}
                  className="h-8.5 rounded-full px-3 text-xs font-medium"
                >
                  <WandSparklesIcon className="size-3.5" />
                  <span>发创作台</span>
                </Button>
                <Link
                  to="/stickers"
                  search={{ source: resultJob.imageUrl }}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full border border-border bg-secondary/45 px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary"
                >
                  <SmileIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  <span>做表情包</span>
                </Link>
              </div>
            </div>
          )}
        </section>
      </div>

      <ReferenceSourcePickerDialog
        open={pickerTarget !== null}
        activeTab={pickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        showPortraitsTab={pickerTarget !== 'scene' && pickerTarget !== 'compRef'}
        showPosesTab={pickerTarget === 'compRef'}
        preferVaultDimension={
          pickerTarget === 'scene'
            ? 'scene'
            : pickerTarget === 'compRef'
              ? 'pose'
              : 'portrait'
        }
        title={
          pickerTarget === 'scene'
            ? '选择场景参考图'
            : pickerTarget === 'compRef'
              ? '选择构图参考图'
              : `选择角色 ${pickerTarget || 'A'}`
        }
        currentImageUrl={
          pickerTarget === 'scene'
            ? sceneRef?.previewUrl
            : pickerTarget === 'compRef'
              ? compRef?.previewUrl
              : pickerTarget
                ? castBySeat[pickerTarget]?.previewUrl
                : null
        }
        onSelectLocalFile={(file) => {
          if (pickerTarget) applyLocalFileToSlot(pickerTarget, file)
        }}
        onTabChange={setPickerTab}
        onOpenChange={(open) => {
          if (!open) setPickerTarget(null)
        }}
        onSelectImage={handleSelectPickerImage}
        onRequestLogin={() => openAuthModal('login')}
      />

      <PublishToGalleryDialog
        open={Boolean(publishJob)}
        onOpenChange={(open) => {
          if (!open) setPublishJob(null)
        }}
        job={publishJob}
      />

      <ImageViewer
        open={Boolean(zoomUrl)}
        onOpenChange={(open) => {
          if (!open) setZoomUrl(null)
        }}
        imageUrl={zoomUrl?.url ?? ''}
        title={zoomUrl?.title ?? ''}
      />
    </div>
  )
}
