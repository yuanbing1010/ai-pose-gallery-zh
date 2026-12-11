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
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useReducedMotion } from 'motion/react'
import {
  ArrowLeftRightIcon,
  BookmarkCheckIcon,
  BookmarkPlusIcon,
  CircleAlertIcon,
  Columns2Icon,
  ContactRoundIcon,
  DownloadIcon,
  GripVerticalIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  MountainIcon,
  PersonStandingIcon,
  PlusIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import { SaveToCharacterDialog } from '@/components/common/SaveToCharacterDialog'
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
  cancelQueuedGenerationApi,
  createUserAssetApi,
  ApiError,
  fetchCharactersApi,
  fetchGenerationByIdApi,
  isRecoverableStreamDisconnect,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl } from '@/lib/recipeImages'
import {
  playBrassDialTick,
  playCameraShutter,
  playInkStamp,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { KitGenerationPayload } from '../../../shared/characterKit'
import {
  getEffectiveProfileCreditCost,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  type GenerationHistoryItem,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type ProviderPublicInfo,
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

function getTwoShotProfileRefPolicy(
  profile: Pick<
    ProviderModelPublicInfo,
    'maxRefImages' | 'needsStitchedSheet' | 'stitchedAboveRefCount'
  >,
  providerId: ImageProviderId,
  refCount: number,
  sendStitchedSheet?: boolean
) {
  const stitchedThreshold = profile.stitchedAboveRefCount ?? null
  const autoStitchSupported = Boolean(
    sendStitchedSheet || profile.needsStitchedSheet || typeof stitchedThreshold === 'number'
  )
  const maxRefs =
    profile.maxRefImages ?? (providerId === 'grok' ? 5 : providerId === 'seedream' ? 6 : 10)
  const exceedsCap = !autoStitchSupported && refCount > maxRefs
  const willAutoStitch =
    refCount >= 2 &&
    Boolean(
      sendStitchedSheet ||
        profile.needsStitchedSheet ||
        (typeof stitchedThreshold === 'number' && refCount > stitchedThreshold)
    )
  return { autoStitchSupported, maxRefs, exceedsCap, willAutoStitch }
}

interface SessionShot {
  job: GenerationHistoryItem
  summary: string
  layoutLabel: string
  aspectRatio: string
  castPreviews: Array<{ seat: CastSeatId; url: string }>
}

interface PendingTwoShotJob {
  jobId: string
  summary: string
  layoutLabel: string
  aspectRatio: TwoShotAspectRatioId
  castPreviews: Array<{ seat: CastSeatId; url: string }>
  progressMsg?: string
}

interface PersistedDraft {
  userId?: string | null
  activeShotId?: string | null
  castCount?: number
  castBySeat?: Partial<Record<CastSeatId, Omit<RoleDraft, 'file'> | null>>
  compRef?: Omit<RoleDraft, 'file'> | null
  sceneRef?: Omit<RoleDraft, 'file'> | null
  layout?: TwoShotLayoutId
  aspectRatio?: TwoShotAspectRatioId
  styleMode?: TwoShotStyleModeId
  storyPrompt?: string
  sessionShots?: SessionShot[]
  pendingJob?: PendingTwoShotJob | null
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
  if (!draft) return null
  const url =
    draft.uploadedUrl && !draft.uploadedUrl.startsWith('blob:')
      ? draft.uploadedUrl
      : draft.previewUrl && !draft.previewUrl.startsWith('blob:')
        ? draft.previewUrl
        : null
  if (!url) return null
  return {
    previewUrl: url,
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

function patchTwoShotDraft(updater: (prev: PersistedDraft) => PersistedDraft): void {
  try {
    const base = readSavedDraft() ?? {}
    window.sessionStorage.setItem(TWO_SHOT_DRAFT_KEY, JSON.stringify(updater(base)))
  } catch {
    // 存储受限时忽略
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
  isBroken: boolean
  retrySeq: number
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
  onRetryImage: () => void
  onTriggerUpload: () => void
  onOpenPicker: () => void
}

function SortableSeatCard({
  seat,
  castCount,
  canRemove,
  draft,
  isBroken,
  retrySeq,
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
  onRetryImage,
  onTriggerUpload,
  onOpenPicker,
}: SortableSeatCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: seat,
    disabled: running,
  })
  const style = SEAT_STYLE[seat]
  const registerCardElRef = useRef(registerCardEl)
  useEffect(() => {
    registerCardElRef.current = registerCardEl
  }, [registerCardEl])
  const mergedCardRef = useCallback(
    (el: HTMLDivElement | null) => {
      setNodeRef(el)
      registerCardElRef.current(el)
    },
    [setNodeRef]
  )

  return (
    <div
      ref={mergedCardRef}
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
            ? 'border-[#E5A918] bg-[#E5A918]/[0.06] ring-2 ring-[#E5A918]/30'
            : isPulsing
              ? 'border-[#E5A918] bg-[#E5A918]/[0.06] ring-2 ring-[#E5A918]/30'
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
          {isBroken ? (
            <div
              className={cn(
                'flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-destructive/40 bg-secondary/45 p-2 text-center',
                castCount >= 3 ? 'aspect-square' : 'aspect-[4/5]'
              )}
            >
              <CircleAlertIcon className="size-5 text-destructive" />
              <span className="text-xs font-medium text-foreground">图片加载失败</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onRetryImage()
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary"
              >
                <RotateCcwIcon className="size-3" />
                <span>重试</span>
              </button>
            </div>
          ) : (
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
                key={`${draft.previewUrl}-${retrySeq}`}
                src={draft.previewUrl}
                alt={draft.label}
                onError={onBrokenImage}
                className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
              />
              {draft.sourceBadge && (
                <span className="absolute top-1.5 left-1.5 rounded-full bg-[#161513]/75 px-2 py-0.5 text-xs text-white">
                  {draft.sourceBadge}
                </span>
              )}
              <span
                aria-hidden="true"
                className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-[#161513]/75 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100"
              >
                <ZoomInIcon className="size-3.5" />
              </span>
            </button>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={running}
              onClick={onTriggerUpload}
              className="group inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
            >
              <UploadIcon className="hidden size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground sm:inline-block" />
              <span>本地上传</span>
            </button>
            <button
              type="button"
              disabled={running}
              onClick={onOpenPicker}
              className="group inline-flex h-7.5 cursor-pointer items-center justify-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
            >
              <ImagesIcon className="hidden size-3 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground sm:inline-block" />
              <span>站内选图</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className={cn(
            'flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-secondary/35 p-3 text-center',
            castCount >= 3 ? 'min-h-[146px] sm:aspect-square' : 'min-h-[180px] sm:aspect-[4/5]'
          )}
        >
          <button
            type="button"
            disabled={running}
            onClick={onTriggerUpload}
            className="group inline-flex h-8 w-full max-w-[124px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
          >
            <UploadIcon className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            <span>本地上传</span>
          </button>
          <button
            type="button"
            disabled={running}
            onClick={onOpenPicker}
            className="group inline-flex h-8 w-full max-w-[124px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary disabled:pointer-events-none disabled:opacity-45"
          >
            <ImagesIcon className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
            <span>站内选图</span>
          </button>
        </div>
      )}
    </div>
  )
}

export function TwoShotWorkshop({
  initialSourceUrl,
  initialCharacterId,
  initialCharacterIds,
  initialCompRefUrl,
  initialCompRefLabel,
}: {
  initialSourceUrl?: string
  initialCharacterId?: string
  initialCharacterIds?: string
  initialCompRefUrl?: string
  initialCompRefLabel?: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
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
    platform,
  } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
    providers: s.providers,
    providersLoaded: s.providersLoaded,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
    selectedResolutionByProfile: s.selectedResolutionByProfile,
    history: s.history,
    platform: s.platform,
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

  const savedDraft = useMemo(() => readSavedDraft(), [])
  const restoredUserIdRef = useRef<string | null>(
    typeof savedDraft?.userId === 'string' ? savedDraft.userId : null
  )
  const prevUserIdRef = useRef<string | null>(user?.id ?? null)

  const initialCastCount =
    typeof savedDraft?.castCount === 'number' &&
    savedDraft.castCount >= 2 &&
    savedDraft.castCount <= 4
      ? Math.round(savedDraft.castCount)
      : 2
  const [castCount, setCastCount] = useState<number>(initialCastCount)
  const [castBySeat, setCastBySeat] = useState<Record<CastSeatId, RoleDraft | null>>(() => {
    const base: Record<CastSeatId, RoleDraft | null> = {
      A: savedDraft?.castBySeat?.A ?? null,
      B: savedDraft?.castBySeat?.B ?? null,
      C: savedDraft?.castBySeat?.C ?? null,
      D: savedDraft?.castBySeat?.D ?? null,
    }
    if (initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))) {
      const activeInitSeats = CAST_SEAT_ORDER.slice(0, initialCastCount)
      const alreadyPresent = activeInitSeats.some(
        (s) => base[s]?.previewUrl === initialSourceUrl
      )
      if (!alreadyPresent) {
        const emptySeat = activeInitSeats.find((s) => !base[s]) ?? 'A'
        base[emptySeat] = makeDraftFromUrl(initialSourceUrl, `角色 ${emptySeat}`, '站内带入')
      }
    }
    return base
  })
  const [compRef, setCompRef] = useState<RoleDraft | null>(() =>
    initialCompRefUrl && (!initialCompRefUrl.startsWith('/api/files/') || Boolean(user))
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

  const initialPendingJob: PendingTwoShotJob | null =
    savedDraft?.pendingJob &&
    typeof savedDraft.pendingJob.jobId === 'string' &&
    savedDraft.pendingJob.jobId.trim()
      ? savedDraft.pendingJob
      : null
  const [pendingJob, setPendingJob] = useState<PendingTwoShotJob | null>(() => initialPendingJob)
  const [running, setRunning] = useState(() => Boolean(initialPendingJob))
  const [progressMsg, setProgressMsg] = useState(
    () => initialPendingJob?.progressMsg || (initialPendingJob ? '正在恢复合影生成进度…' : '')
  )
  const [errorMessage, setErrorMessage] = useState('')
  const [sessionShots, setSessionShots] = useState<SessionShot[]>(() =>
    Array.isArray(savedDraft?.sessionShots)
      ? savedDraft.sessionShots.filter((s) => Boolean(s?.job?.id && s?.job?.imageUrl)).slice(0, 8)
      : []
  )
  const [activeShotId, setActiveShotId] = useState<string | null>(() =>
    initialSourceUrl || initialCompRefUrl
      ? null
      : typeof savedDraft?.activeShotId === 'string'
        ? savedDraft.activeShotId
        : null
  )
  const [savingVaultJobId, setSavingVaultJobId] = useState<string | null>(null)
  const [savedVaultJobIds, setSavedVaultJobIds] = useState<Record<string, boolean>>({})
  const [brokenSlotUrls, setBrokenSlotUrls] = useState<Partial<Record<SlotTarget, string>>>({})
  const [slotRetrySeq, setSlotRetrySeq] = useState<Partial<Record<SlotTarget, number>>>({})
  const [resultImgBroken, setResultImgBroken] = useState(false)
  const [resultRetrySeq, setResultRetrySeq] = useState(0)

  const [zoomUrl, setZoomUrl] = useState<{ url: string; title: string } | null>(null)
  const [publishJob, setPublishJob] = useState<GenerationHistoryItem | null>(null)

  const fileInputsRef = useRef<Partial<Record<SlotTarget, HTMLInputElement | null>>>({})
  const seatElRefs = useRef<Partial<Record<CastSeatId, HTMLDivElement | null>>>({})
  const stageSectionRef = useRef<HTMLElement | null>(null)
  const createdObjectUrlsRef = useRef<Set<string>>(new Set())
  const lastFocusedSeatRef = useRef<CastSeatId>('A')
  const abortRef = useRef<AbortController | null>(null)
  const pollTimerRef = useRef<number | null>(null)
  const mountedRef = useRef(true)
  const resumedJobIdRef = useRef<string | null>(null)
  const flushDraftRef = useRef<(() => void) | null>(null)
  const draftDirtyRef = useRef(false)
  const latestPendingJobRef = useRef<PendingTwoShotJob | null>(pendingJob)
  useEffect(() => {
    latestPendingJobRef.current = pendingJob
  }, [pendingJob])
  const aspectRatioRef = useRef(aspectRatio)
  aspectRatioRef.current = aspectRatio
  const syncedInitialSourceRef = useRef<string | undefined>(
    initialSourceUrl && (!initialSourceUrl.startsWith('/api/files/') || Boolean(user))
      ? initialSourceUrl
      : undefined
  )
  const syncedInitialCompRef = useRef<string | undefined>(
    initialCompRefUrl && (!initialCompRefUrl.startsWith('/api/files/') || Boolean(user))
      ? initialCompRefUrl
      : undefined
  )
  const syncedInitialCharIdRef = useRef<string | undefined>(undefined)
  const syncedInitialCharIdsRef = useRef<string | undefined>(undefined)

  const activeSeats = useMemo(() => CAST_SEAT_ORDER.slice(0, castCount), [castCount])

  const userCharactersQuery = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    enabled: Boolean(user),
    staleTime: 30_000,
    queryFn: () => fetchCharactersApi(),
  })
  const userCharacters = useMemo(
    () => userCharactersQuery.data?.characters ?? [],
    [userCharactersQuery.data?.characters]
  )

  const handleQuickSeatCharacter = (char: (typeof userCharacters)[number]) => {
    if (running) return
    const targetUrl = char.anchorUrl || char.coverUrl
    const alreadySeat = activeSeats.find((s) => castBySeat[s]?.previewUrl === targetUrl)
    if (alreadySeat) {
      playBrassDialTick()
      setActiveShotId(null)
      setCompareRefsOpen(false)
      setCastBySeat((prev) => {
        const next = { ...prev }
        delete next[alreadySeat]
        return next
      })
      return
    }
    const emptySeat = activeSeats.find((s) => !castBySeat[s])
    let targetSeat: CastSeatId
    if (emptySeat) {
      targetSeat = emptySeat
    } else if (castCount < 4) {
      const nextSeat = CAST_SEAT_ORDER[castCount]!
      setCastCount(castCount + 1)
      targetSeat = nextSeat
    } else {
      targetSeat = lastFocusedSeatRef.current ?? 'A'
    }
    playBrassDialTick()
    setActiveShotId(null)
    setCompareRefsOpen(false)
    setCastBySeat((prev) => ({
      ...prev,
      [targetSeat]: makeDraftFromUrl(
        targetUrl,
        char.name.slice(0, 14),
        char.hasSheetAnchor ? '设定图' : '演员卡'
      ),
    }))
    lastFocusedSeatRef.current = targetSeat
    setPulseSeat(targetSeat)
    window.setTimeout(() => setPulseSeat((curr) => (curr === targetSeat ? null : curr)), 450)
  }

  const syncAspectRatioFromUrl = useCallback((url: string, notifyOnChange = true) => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const matched = pickClosestTwoShotAspectRatio(img.naturalWidth, img.naturalHeight)
        if (matched !== aspectRatioRef.current) {
          setAspectRatio(matched)
          if (notifyOnChange) {
            toast.info(`已按构图参考自动匹配画幅 ${matched}`)
          }
        }
      }
    }
    img.src = url
  }, [])

  const authPromptedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!bootstrapLoaded || user) return
    const privateKey = initialCharacterIds
      ? `chars:${initialCharacterIds}`
      : initialCharacterId
        ? `char:${initialCharacterId}`
        : initialSourceUrl?.startsWith('/api/files/')
          ? initialSourceUrl
          : initialCompRefUrl?.startsWith('/api/files/')
            ? initialCompRefUrl
            : null
    if (!privateKey || authPromptedRef.current === privateKey) return
    authPromptedRef.current = privateKey
    toast.info('请先登录后继续加载带入参考图')
    openAuthModal('login')
  }, [
    bootstrapLoaded,
    user,
    initialCharacterId,
    initialCharacterIds,
    initialSourceUrl,
    initialCompRefUrl,
    openAuthModal,
  ])

  // 支持 /group-shot?characterIds=a,b,c 批量将 2～4 位演员按序入座 A/B/C/D 席位
  useEffect(() => {
    if (!initialCharacterIds || !user || userCharacters.length === 0) return
    if (syncedInitialCharIdsRef.current === initialCharacterIds) return
    const ids = Array.from(
      new Set(
        initialCharacterIds
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    ).slice(0, 4)
    const matchedChars = ids
      .map((id) => userCharacters.find((c) => c.id === id))
      .filter((c): c is (typeof userCharacters)[number] => Boolean(c && (c.anchorUrl || c.coverUrl)))
    if (matchedChars.length === 0) return
    syncedInitialCharIdsRef.current = initialCharacterIds
    const targetCount = Math.max(2, Math.min(4, matchedChars.length))
    window.queueMicrotask(() => {
      setCastCount(targetCount)
      setActiveShotId(null)
      setCompareRefsOpen(false)
      setErrorMessage('')
      setCastBySeat(() => {
        const next: Record<CastSeatId, RoleDraft | null> = { A: null, B: null, C: null, D: null }
        matchedChars.forEach((char, idx) => {
          const seat = CAST_SEAT_ORDER[idx]
          if (!seat) return
          const targetUrl = char.anchorUrl || char.coverUrl
          next[seat] = makeDraftFromUrl(
            targetUrl,
            char.name.slice(0, 18),
            char.hasSheetAnchor ? '设定图' : '演员卡'
          )
        })
        return next
      })
    })
  }, [initialCharacterIds, user, userCharacters])

  // 支持 /group-shot?characterId=<id> 自动将对应演员卡装入空座位（含名称与设定图）
  useEffect(() => {
    if (!initialCharacterId || !user || userCharacters.length === 0) return
    if (syncedInitialCharIdRef.current === initialCharacterId) return
    const matched = userCharacters.find((c) => c.id === initialCharacterId)
    if (!matched) return
    const targetUrl = matched.anchorUrl || matched.coverUrl
    if (!targetUrl) return
    syncedInitialCharIdRef.current = initialCharacterId
    setActiveShotId(null)
    setCompareRefsOpen(false)
    setErrorMessage('')
    setCastBySeat((prev) => {
      const seats = CAST_SEAT_ORDER.slice(0, castCount)
      const existingSeat = seats.find((s) => prev[s]?.previewUrl === targetUrl)
      if (existingSeat) {
        return {
          ...prev,
          [existingSeat]: makeDraftFromUrl(
            targetUrl,
            matched.name.slice(0, 18),
            matched.hasSheetAnchor ? '设定图' : '演员卡'
          ),
        }
      }
      const emptySeat = seats.find((s) => !prev[s]) ?? 'A'
      return {
        ...prev,
        [emptySeat]: makeDraftFromUrl(
          targetUrl,
          matched.name.slice(0, 18),
          matched.hasSheetAnchor ? '设定图' : '演员卡'
        ),
      }
    })
  }, [initialCharacterId, user, userCharacters, castCount])

  // 路由 ?source= / ?compRef= 变化时同步
  useEffect(() => {
    if (!initialSourceUrl || initialSourceUrl === syncedInitialSourceRef.current) return
    if (initialSourceUrl.startsWith('/api/files/') && !user) return
    syncedInitialSourceRef.current = initialSourceUrl
    setActiveShotId(null)
    setCompareRefsOpen(false)
    setErrorMessage('')
    setCastBySeat((prev) => {
      const seats = CAST_SEAT_ORDER.slice(0, castCount)
      if (seats.some((s) => prev[s]?.previewUrl === initialSourceUrl)) return prev
      const emptySeat = seats.find((s) => !prev[s]) ?? 'A'
      return {
        ...prev,
        [emptySeat]: makeDraftFromUrl(initialSourceUrl, `角色 ${emptySeat}`, '站内带入'),
      }
    })
  }, [initialSourceUrl, castCount, user])

  useEffect(() => {
    if (!initialCompRefUrl) return
    if (initialCompRefUrl.startsWith('/api/files/') && !user) return
    if (initialCompRefUrl !== syncedInitialCompRef.current) {
      syncedInitialCompRef.current = initialCompRefUrl
      setActiveShotId(null)
      setCompareRefsOpen(false)
      setErrorMessage('')
      setCompRef(
        makeDraftFromUrl(
          initialCompRefUrl,
          (initialCompRefLabel || '构图参考').slice(0, 18),
          '姿势库'
        )
      )
      setLayout('single')
    }
    syncAspectRatioFromUrl(initialCompRefUrl, true)
  }, [initialCompRefUrl, initialCompRefLabel, syncAspectRatioFromUrl, user])

  // 账号切换、退出登录或过期会话重载时清理草稿缓存与上一用户的现场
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
      draftDirtyRef.current = false
      flushDraftRef.current = null
      latestPendingJobRef.current = null
      resumedJobIdRef.current = null
      syncedInitialSourceRef.current = undefined
      syncedInitialCompRef.current = undefined
      syncedInitialCharIdRef.current = undefined
      syncedInitialCharIdsRef.current = undefined
      try {
        window.sessionStorage.removeItem(TWO_SHOT_DRAFT_KEY)
      } catch {
        // ignore storage errors
      }
      abortRef.current?.abort()
      abortRef.current = null
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      setPendingJob(null)
      setRunning(false)
      setProgressMsg('')
      setErrorMessage('')
      setCastCount(2)
      setCastBySeat({ A: null, B: null, C: null, D: null })
      setCompRef(null)
      setSceneRef(null)
      setStoryPrompt('')
      setSessionShots([])
      setActiveShotId(null)
      setSavedVaultJobIds({})
      setBrokenSlotUrls({})
      lastFocusedSeatRef.current = 'A'
    } else if (curUserId !== null && restoredUserIdRef.current === null) {
      restoredUserIdRef.current = curUserId
    }
  }, [bootstrapLoaded, user?.id])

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
    mountedRef.current = true
    const urls = createdObjectUrlsRef.current
    return () => {
      mountedRef.current = false
      if (draftDirtyRef.current) {
        draftDirtyRef.current = false
        flushDraftRef.current?.()
      }
      if (pollTimerRef.current !== null) {
        window.clearTimeout(pollTimerRef.current)
        pollTimerRef.current = null
      }
      // 切页时不中断云端生成流，由 sessionStorage 承接任务进度与成图回写
      urls.forEach((u) => URL.revokeObjectURL(u))
      urls.clear()
    }
  }, [])

  // 草稿与当前预览 ID 防抖同步 sessionStorage
  useEffect(() => {
    const writeDraft = () => {
      try {
        const payload: PersistedDraft = {
          userId: user?.id ?? restoredUserIdRef.current,
          activeShotId,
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
          sessionShots: sessionShots.slice(0, 8),
          pendingJob: latestPendingJobRef.current,
        }
        window.sessionStorage.setItem(TWO_SHOT_DRAFT_KEY, JSON.stringify(payload))
      } catch {
        // 存储受限时忽略
      }
    }
    flushDraftRef.current = writeDraft
    draftDirtyRef.current = true
    const timer = window.setTimeout(() => {
      draftDirtyRef.current = false
      writeDraft()
    }, 280)
    return () => window.clearTimeout(timer)
  }, [
    user?.id,
    activeShotId,
    castCount,
    castBySeat,
    compRef,
    sceneRef,
    layout,
    aspectRatio,
    styleMode,
    storyPrompt,
    sessionShots,
    pendingJob,
  ])

  // 切回页面或刷新后自动恢复仍在云端运行/排队的多人合影任务轮询
  useEffect(() => {
    if (!user?.id || !pendingJob?.jobId) return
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
        patchTwoShotDraft((prev) => ({ ...prev, pendingJob: null }))
        setPendingJob(null)
        setRunning(false)
        setProgressMsg('')
        toast.info('等待超时，可稍后到「我的作品」查看成图')
        return
      }
      try {
        const { job } = await fetchGenerationByIdApi(target.jobId)
        consecutiveErrors = 0
        if (cancelled || !mountedRef.current) return
        if (job.status === 'succeeded' && job.imageUrl) {
          const shot: SessionShot = {
            job,
            summary: target.summary,
            layoutLabel: target.layoutLabel,
            aspectRatio: target.aspectRatio,
            castPreviews: target.castPreviews,
          }
          patchTwoShotDraft((prev) => ({
            ...prev,
            pendingJob: null,
            activeShotId: job.id,
            sessionShots: [
              shot,
              ...(prev.sessionShots ?? []).filter((s) => s.job.id !== job.id),
            ].slice(0, 8),
          }))
          setPendingJob(null)
          setRunning(false)
          setProgressMsg('')
          setSessionShots((prev) => [shot, ...prev.filter((s) => s.job.id !== job.id)].slice(0, 8))
          setActiveShotId(job.id)
          playInkStamp()
          toast.success('多人合影已生成')
          void refreshHistory()
          void refreshBootstrap()
          return
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          patchTwoShotDraft((prev) => ({ ...prev, pendingJob: null }))
          const msg =
            job.errorMessage ||
            (job.status === 'cancelled' ? '任务已取消' : '合影生成失败，积分已全额退还')
          setPendingJob(null)
          setRunning(false)
          setProgressMsg('')
          setErrorMessage(msg)
          toast.error(msg)
          void refreshBootstrap()
          return
        }
        if (job.status === 'queued') {
          const ahead = Math.max(0, job.queueInfo?.aheadCount ?? 0)
          setProgressMsg(ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中，即将开始绘制…')
        } else {
          setProgressMsg(job.liveProgress?.message || '正在绘制多人合影…')
        }
        pollTimerRef.current = window.setTimeout(() => void poll(), 2500)
      } catch (err) {
        if (cancelled || !mountedRef.current) return
        const isFatal =
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403 || err.status === 404)
        consecutiveErrors += 1
        if (isFatal || consecutiveErrors >= 3) {
          patchTwoShotDraft((prev) => ({ ...prev, pendingJob: null }))
          setPendingJob(null)
          setRunning(false)
          setProgressMsg('')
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
  }, [pendingJob, refreshBootstrap, refreshHistory, user?.id])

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

  const loadedCastCount = activeSeats.filter((seat) => Boolean(castBySeat[seat])).length
  const totalRefCount =
    loadedCastCount +
    (layout === 'single' && compRef ? 1 : 0) +
    (layout !== 'photobooth' && sceneRef ? 1 : 0)
  const effectiveRefCount = Math.max(castCount, totalRefCount)

  const brushChoices = useMemo<BrushChoice[]>(() => {
    const out: BrushChoice[] = []
    for (const prov of providers) {
      if (!prov.enabled || !prov.configured) continue
      for (const prof of prov.models) {
        if (!prof.enabled || !prof.configured) continue
        const refPolicy = getTwoShotProfileRefPolicy(
          prof,
          prov.providerId,
          effectiveRefCount,
          platform.sendStitchedSheet
        )
        const compat = getProfileModeCompatibility(prof, 'recipe', {
          textFallbackEnabled: false,
          refCount: effectiveRefCount,
          autoStitchSupported: refPolicy.autoStitchSupported,
        })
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
  }, [providers, selectedResolutionByProfile, effectiveRefCount, platform.sendStitchedSheet])

  const dockProviders = useMemo<ProviderPublicInfo[]>(() => {
    const allowedKeys = new Set(brushChoices.map((b) => b.key))
    return providers
      .map((prov) => {
        if (!prov.enabled || !prov.configured) return null
        const models = prov.models.filter((m) =>
          allowedKeys.has(`${prov.providerId}:${m.profileId}`)
        )
        if (models.length === 0) return null
        return { ...prov, models }
      })
      .filter((p): p is ProviderPublicInfo => p !== null)
  }, [providers, brushChoices])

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
      if (h.snapshot?.sourceKind !== 'kit') continue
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
      if (merged.length >= 24) break
    }
    return merged
  }, [sessionShots, recentSucceededWorks])

  const activeShot = useMemo(
    () => (activeShotId ? filmstripShots.find((s) => s.job.id === activeShotId) ?? null : null),
    [filmstripShots, activeShotId]
  )
  const resultJob = activeShot?.job ?? null
  useEffect(() => {
    setResultImgBroken(false)
  }, [resultJob?.id, resultJob?.imageUrl])

  const [saveCharOpen, setSaveCharOpen] = useState(false)
  const supportsCustomRatio = layout === 'single' || layout === 'split'
  const effectiveRatio: TwoShotAspectRatioId = supportsCustomRatio ? aspectRatio : '3:4'
  const activeLayoutSpec = TWO_SHOT_LAYOUTS.find((l) => l.id === layout) ?? TWO_SHOT_LAYOUTS[0]!
  const activeLayoutLabel = activeLayoutSpec.label
  const creditCost = getUserEffectiveCreditCost(activeBrush?.cost ?? 0, user?.role)
  const activeBrushPolicy = activeBrush
    ? getTwoShotProfileRefPolicy(
        activeBrush.profile,
        activeBrush.providerId,
        effectiveRefCount,
        platform.sendStitchedSheet
      )
    : null
  const providerMaxRefs = activeBrushPolicy?.maxRefs ?? 10
  const exceedsBrushRefCap = Boolean(activeBrushPolicy?.exceedsCap)
  const willAutoStitch = Boolean(activeBrushPolicy?.willAutoStitch)
  const refLimitNotice =
    activeBrush && exceedsBrushRefCap
      ? `当前画笔最多接收 ${providerMaxRefs} 张参考图，已装入 ${effectiveRefCount} 张，请移除多余参考或切换画笔`
      : willAutoStitch
        ? '当前画笔将合并参考图生成，细节还原度可能略降，可切换多图画笔'
        : ''

  const setDraftForSlot = useCallback((slot: SlotTarget, draft: RoleDraft | null) => {
    setActiveShotId(null)
    setCompareRefsOpen(false)
    setBrokenSlotUrls((prev) => {
      if (!(slot in prev)) return prev
      const next = { ...prev }
      delete next[slot]
      return next
    })
    if (slot === 'scene') setSceneRef(draft)
    else if (slot === 'compRef') setCompRef(draft)
    else setCastBySeat((prev) => ({ ...prev, [slot]: draft }))
  }, [])

  const handleBrokenSlotImage = useCallback((slot: SlotTarget, url: string) => {
    setBrokenSlotUrls((prev) => (prev[slot] === url ? prev : { ...prev, [slot]: url }))
  }, [])

  const handleRetrySlotImage = useCallback((slot: SlotTarget) => {
    setBrokenSlotUrls((prev) => {
      if (!(slot in prev)) return prev
      const next = { ...prev }
      delete next[slot]
      return next
    })
    setSlotRetrySeq((prev) => ({ ...prev, [slot]: (prev[slot] ?? 0) + 1 }))
  }, [])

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
      if (
        running ||
        pickerTarget !== null ||
        Boolean(zoomUrl) ||
        Boolean(publishJob) ||
        compareRefsOpen
      ) {
        return
      }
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
            const focusedSeat = activeSeats.includes(lastFocusedSeatRef.current)
              ? lastFocusedSeatRef.current
              : 'A'
            const targetSeat = activeSeats.find((s) => !castBySeat[s]) ?? focusedSeat
            applyLocalFileToSlot(targetSeat, file)
            toast.success(`已粘贴到角色 ${targetSeat}`)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [
    running,
    pickerTarget,
    zoomUrl,
    publishJob,
    compareRefsOpen,
    activeSeats,
    castBySeat,
    applyLocalFileToSlot,
  ])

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
      setActiveShotId(null)
      setCompareRefsOpen(false)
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
    setActiveShotId(null)
    setCompareRefsOpen(false)
    setCastBySeat((prev) => ({
      ...prev,
      A: normalizeDefaultSeatLabel(prev.B, 'A'),
      B: normalizeDefaultSeatLabel(prev.A, 'B'),
    }))
  }

  const handleAddSeat = () => {
    if (running || castCount >= 4) return
    playMechanicalSwitch(1.08)
    setActiveShotId(null)
    setCompareRefsOpen(false)
    const nextCount = castCount + 1
    setCastCount(nextCount)
    if (nextCount >= 3 && !compRef && (aspectRatio === '3:4' || aspectRatio === '9:16')) {
      setAspectRatio(nextCount === 3 ? '4:3' : '16:9')
    }
  }

  const handleRemoveSeat = (seat: CastSeatId) => {
    if (running || castCount <= 2) return
    playMechanicalSwitch(0.95)
    setActiveShotId(null)
    setCompareRefsOpen(false)
    const nextCount = castCount - 1
    const nextActiveSeats = CAST_SEAT_ORDER.slice(0, nextCount)
    const removedIdx = activeSeats.indexOf(seat)
    const remaining = activeSeats.filter((s) => s !== seat).map((s) => castBySeat[s])
    setCastBySeat({
      A: normalizeDefaultSeatLabel(remaining[0], 'A'),
      B: normalizeDefaultSeatLabel(remaining[1], 'B'),
      C: normalizeDefaultSeatLabel(remaining[2], 'C'),
      D: null,
    })
    setCastCount(nextCount)
    if (
      lastFocusedSeatRef.current === seat ||
      !nextActiveSeats.includes(lastFocusedSeatRef.current)
    ) {
      lastFocusedSeatRef.current =
        nextActiveSeats[Math.min(Math.max(0, removedIdx), nextActiveSeats.length - 1)] ?? 'A'
    }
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
          (sourceKind === 'vault' ? '我的素材' : sourceKind === 'works' ? '我的作品' : '画廊'),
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
        try {
          const res = await fetch(draft.previewUrl, { credentials: 'include' })
          if (!res.ok) throw new Error(`读取参考图「${draft.label}」失败`)
          rawBlob = await res.blob()
        } catch (err) {
          // 外部公网图片受浏览器 CORS 限制时，交由服务端直接抓取
          if (/^https:\/\//i.test(draft.previewUrl)) {
            return { url: draft.previewUrl }
          }
          throw err
        }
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
    patchTwoShotDraft((prev) => ({ ...prev, pendingJob: null }))
    setPendingJob(null)
    setRunning(false)
    setProgressMsg('')
    toast.info('已停止等待；若仍在排队将自动取消并退回积分')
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
    if (exceedsBrushRefCap) {
      toast.info(`当前画笔最多接收 ${providerMaxRefs} 张参考图，请移除多余参考或切换画笔`)
      setBrushDrawerOpen(true)
      return
    }
    if (creditCost > 0 && creditCost > user.creditBalance) {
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

    let receivedJobId: string | null = null
    let enteredQueuedPoll = false
    let streamCompleted = false
    let handedOffToRecovery = false
    let pendingJobMeta: Omit<PendingTwoShotJob, 'jobId' | 'progressMsg'> | null = null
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

      const layoutLabel =
        TWO_SHOT_LAYOUTS.find((l) => l.id === chosenLayout)?.label ?? '单张合影'
      const castPreviews = activeSeats.map((seat, idx) => ({
        seat,
        url: castUploaded[idx]!.url,
      }))
      pendingJobMeta = {
        summary,
        layoutLabel,
        aspectRatio: chosenRatio,
        castPreviews,
      }

      const recipeForGeneration = { portrait: null, costume: null, pose: null, extraImages }
      let stitchedR2Key: string | undefined
      if (willAutoStitch) {
        setProgressMsg('正在拼合多角色参考图…')
        const { dataUrlToBlob, stitchRecipeCanvas } = await import('@/services/aiGenerator')
        const stitchMax = activeBrush.profile.maxInputSize
        const stitchedDataUrl = await stitchRecipeCanvas(recipeForGeneration, {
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

      setProgressMsg('正在绘制多人合影…')
      const res = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'kit',
          kitLabel: summary.slice(0, 48),
          kitPayload,
          userPrompt: '',
          sceneNote: chosenStory,
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset: 'none',
          aspectRatio: chosenRatio,
          recipe: recipeForGeneration,
          ...(stitchedR2Key ? { stitchedR2Key } : {}),
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            const nextMsg = p.message || '正在绘制多人合影…'
            if (p.jobId) {
              receivedJobId = p.jobId
              resumedJobIdRef.current = p.jobId
              const nextPending: PendingTwoShotJob = {
                jobId: p.jobId,
                summary,
                layoutLabel,
                aspectRatio: chosenRatio,
                castPreviews,
                progressMsg: nextMsg,
              }
              latestPendingJobRef.current = nextPending
              patchTwoShotDraft((prev) => ({ ...prev, pendingJob: nextPending }))
              if (mountedRef.current) setPendingJob(nextPending)
            }
            if (mountedRef.current) setProgressMsg(nextMsg)
          },
        }
      )
      streamCompleted = true

      let finalJob: GenerationHistoryItem | null = res.kind === 'done' ? res.job : null
      if (res.kind === 'queued') {
        enteredQueuedPoll = true
        const ahead = Math.max(0, res.queueInfo.aheadCount)
        const queuedMsg = ahead > 0 ? `云端排队中（前方 ${ahead} 项）…` : '云端排队中…'
        resumedJobIdRef.current = res.job.id
        const nextPending: PendingTwoShotJob = {
          jobId: res.job.id,
          summary,
          layoutLabel,
          aspectRatio: chosenRatio,
          castPreviews,
          progressMsg: queuedMsg,
        }
        patchTwoShotDraft((prev) => ({ ...prev, pendingJob: nextPending }))
        if (mountedRef.current) {
          setPendingJob(nextPending)
          setProgressMsg(queuedMsg)
        }
        let consecutiveErrors = 0
        for (let round = 0; round < 90; round++) {
          if (controller.signal.aborted || !mountedRef.current) return
          await new Promise((r) => window.setTimeout(r, 2500))
          if (controller.signal.aborted || !mountedRef.current) return
          let polledJob: GenerationHistoryItem
          try {
            const { job } = await fetchGenerationByIdApi(res.job.id)
            polledJob = job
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
          if (polledJob.status === 'succeeded' && polledJob.imageUrl) {
            finalJob = polledJob
            break
          }
          if (polledJob.status === 'failed' || polledJob.status === 'cancelled') {
            throw new Error(
              polledJob.errorMessage ||
                (polledJob.status === 'cancelled' ? '任务已取消' : '合影生成失败，积分已全额退还')
            )
          }
          if (mountedRef.current) {
            const nextAhead = Math.max(0, polledJob.queueInfo?.aheadCount ?? 0)
            const nextMsg =
              polledJob.status === 'queued'
                ? nextAhead > 0
                  ? `云端排队中（前方 ${nextAhead} 项）…`
                  : '云端排队中…'
                : polledJob.liveProgress?.message || '正在绘制多人合影…'
            setProgressMsg(nextMsg)
          }
        }
        if (!finalJob) throw new Error('生成超时，请稍后在「我的作品」中查看')
      }

      if (controller.signal.aborted) return
      if (!finalJob || finalJob.status !== 'succeeded' || !finalJob.imageUrl) {
        throw new Error(finalJob?.errorMessage || '未能生成合影，积分已自动退还')
      }

      const shot: SessionShot = {
        job: finalJob,
        summary,
        layoutLabel,
        aspectRatio: chosenRatio,
        castPreviews,
      }
      latestPendingJobRef.current = null
      patchTwoShotDraft((prev) => ({
        ...prev,
        pendingJob: null,
        activeShotId: finalJob.id,
        sessionShots: [
          shot,
          ...(prev.sessionShots ?? []).filter((s) => s.job.id !== finalJob.id),
        ].slice(0, 8),
      }))
      if (mountedRef.current) {
        setPendingJob(null)
        setSessionShots((prev) => [shot, ...prev.filter((s) => s.job.id !== finalJob.id)].slice(0, 8))
        setActiveShotId(finalJob.id)
        playInkStamp()
        toast.success('多人合影已生成')
      }
      void refreshHistory()
      void refreshBootstrap()
    } catch (err) {
      if (controller.signal.aborted) return
      if (receivedJobId && !enteredQueuedPoll && !streamCompleted && isRecoverableStreamDisconnect(err)) {
        // SSE 流在云端已扣费立项后断流：保留 pendingJob 并交给恢复轮询接管
        handedOffToRecovery = true
        resumedJobIdRef.current = null
        const recoveryMsg = '网络波动，已转入后台继续同步进度…'
        const fallbackPending: PendingTwoShotJob = {
          jobId: receivedJobId,
          summary: pendingJobMeta?.summary ?? '多人合影',
          layoutLabel: pendingJobMeta?.layoutLabel ?? '单张合影',
          aspectRatio: pendingJobMeta?.aspectRatio ?? chosenRatio,
          castPreviews: pendingJobMeta?.castPreviews ?? [],
          progressMsg: recoveryMsg,
        }
        latestPendingJobRef.current = fallbackPending
        patchTwoShotDraft((prev) => ({
          ...prev,
          pendingJob: prev.pendingJob
            ? { ...prev.pendingJob, progressMsg: recoveryMsg }
            : fallbackPending,
        }))
        if (mountedRef.current) {
          setProgressMsg(recoveryMsg)
          setPendingJob((prev) =>
            prev ? { ...prev, progressMsg: recoveryMsg } : fallbackPending
          )
          toast.info('网络波动，云端任务仍在继续绘制，正在恢复进度同步')
        }
        return
      }
      latestPendingJobRef.current = null
      patchTwoShotDraft((prev) => ({ ...prev, pendingJob: null }))
      if (mountedRef.current) {
        setPendingJob(null)
        const msg = err instanceof Error ? err.message : '合影生成失败'
        setErrorMessage(msg)
        toast.error(msg)
      }
      void refreshBootstrap()
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        if (mountedRef.current && !handedOffToRecovery) {
          setRunning(false)
          setProgressMsg('')
        }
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
      invalidateUserAssetsQueries(queryClient)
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
    clearRecipe({ silent: true })
    setStudioMode('prompt')
    setUserPrompt('')
    setSceneNote('')
    setRemixGallerySource(null)
    const r2Key = resultJob.imageUrl.startsWith('/api/files/')
      ? resultJob.imageUrl.slice('/api/files/'.length)
      : undefined
    addExtraImage({
      name: activeShot.summary,
      url: resultJob.imageUrl,
      r2Key,
      silent: true,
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
          'min-w-0 flex-1 rounded-xl border p-1.5 transition-colors',
          isDropOver
            ? 'border-[#E5A918] bg-[#E5A918]/[0.06]'
            : draft
              ? 'border-[#E5A918]/55 bg-card/90'
              : 'border-dashed border-border/85 bg-secondary/25'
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
            {brokenSlotUrls[slot] && brokenSlotUrls[slot] === draft.previewUrl ? (
              <button
                type="button"
                onClick={() => handleRetrySlotImage(slot)}
                title="点击重试加载"
                className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-dashed border-destructive/50 bg-destructive/5 text-destructive hover:bg-destructive/10"
              >
                <RotateCcwIcon className="size-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setZoomUrl({ url: draft.previewUrl, title: draft.label })}
                className="size-9 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-border/80 bg-secondary"
              >
                <img
                  key={`${draft.previewUrl}-${slotRetrySeq[slot] ?? 0}`}
                  src={draft.previewUrl}
                  alt={draft.label}
                  onError={() => handleBrokenSlotImage(slot, draft.previewUrl)}
                  className="size-full object-cover object-top"
                />
              </button>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-foreground">{label}</div>
              <div className="truncate text-xs text-muted-foreground">
                {brokenSlotUrls[slot] && brokenSlotUrls[slot] === draft.previewUrl
                  ? '加载失败，点左侧重试'
                  : draft.label}
              </div>
            </div>
            <button
              type="button"
              disabled={running}
              onClick={() => openPickerForSlot(slot)}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center rounded-full border border-border bg-secondary/60 px-2 text-xs font-medium text-foreground hover:bg-secondary"
            >
              换图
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
  const compareList = activeShot?.castPreviews ?? []

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      {/* 极简编辑部页头：左标题、右实时状态 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          <EditorialTextEffect text="多人合影" stagger={0.04} />
        </h1>
        {!running && resultJob && (
          <span className="ed-oval-stamp bg-card/85 text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[#19857B]" />
            <span>已完成</span>
          </span>
        )}
      </header>

      {/* 主工作区：与其余 4 个工坊统一 12 列和纸玻璃双栏（左 7 列实时取景/成片台 + 右 5 列控台与主按钮） */}
      <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
        {/* 右栏（5 列，桌面端排右侧与其余工坊一致） */}
        <section className="atelier-glass relative flex flex-col gap-5 rounded-[22px] p-4 sm:p-5 lg:order-2 lg:col-span-5">
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px] rounded-t-[22px]"
          />

          {/* 1. 出场角色（2～4 人） */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-foreground">出场角色</span>
                {castCount < 4 && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={handleAddSeat}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:pointer-events-none disabled:opacity-40"
                  >
                    <PlusIcon className="size-3.5 text-muted-foreground" />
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
                    <ArrowLeftRightIcon className="size-3.5 text-muted-foreground" />
                    <span>互换左右</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="hidden sm:inline">支持拖放或 {formatShortcut('V')}</span>
                <span className="font-mono tabular-nums">
                  {loadedCount}/{castCount}
                </span>
              </div>
            </div>

            {user && userCharacters.length > 0 && (
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="shrink-0 text-xs font-medium text-muted-foreground">我的演员卡</span>
                {userCharacters.slice(0, 12).map((char) => {
                  const seatUrl = char.anchorUrl || char.coverUrl
                  const assignedSeat = activeSeats.find((s) => castBySeat[s]?.previewUrl === seatUrl)
                  return (
                    <button
                      key={char.id}
                      type="button"
                      disabled={running}
                      onClick={() => handleQuickSeatCharacter(char)}
                      title={`将 @${char.name} 放入空席位`}
                      className={cn(
                        'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border pr-2.5 pl-1 text-xs font-medium transition-colors disabled:opacity-50',
                        assignedSeat
                          ? 'border-[#E5A918]/70 bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                          : 'border-border/80 bg-card text-foreground hover:border-[#E5A918]/65'
                      )}
                    >
                      <img
                        src={toPrivateThumbUrl(char.coverUrl)}
                        alt={char.name}
                        loading="lazy"
                        decoding="async"
                        className="size-6 rounded-full object-cover object-top"
                      />
                      <span className="max-w-[72px] truncate">{char.name}</span>
                      {assignedSeat && (
                        <span className="rounded-full bg-foreground/10 px-1 font-mono text-xs font-bold">
                          {assignedSeat}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            <DndContext
              sensors={seatSensors}
              collisionDetection={closestCenter}
              onDragEnd={handleSeatDragEnd}
            >
              <SortableContext items={activeSeats as unknown as string[]} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-2 gap-2.5">
                  {activeSeats.map((seat) => (
                    <SortableSeatCard
                      key={seat}
                      seat={seat}
                      castCount={castCount}
                      canRemove={castCount > 2}
                      draft={castBySeat[seat]}
                      isBroken={Boolean(
                        castBySeat[seat] && brokenSlotUrls[seat] === castBySeat[seat]!.previewUrl
                      )}
                      retrySeq={slotRetrySeq[seat] ?? 0}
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
                      onBrokenImage={() => {
                        const url = castBySeat[seat]?.previewUrl
                        if (url) handleBrokenSlotImage(seat, url)
                      }}
                      onRetryImage={() => handleRetrySlotImage(seat)}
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
              className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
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
              className="w-full resize-none rounded-xl border border-border/85 bg-card/85 px-3 py-2.5 text-base text-foreground placeholder:text-muted-foreground transition-colors focus:border-[#E5A918]/70 focus:bg-card focus:outline-none disabled:opacity-55 sm:text-xs"
            />

            {layout === 'single' ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {renderOptionalRefChip(
                  'compRef',
                  compRef,
                  '构图参考',
                  PersonStandingIcon,
                  'text-muted-foreground'
                )}
                {renderOptionalRefChip(
                  'scene',
                  sceneRef,
                  '场景参考',
                  MountainIcon,
                  'text-muted-foreground'
                )}
              </div>
            ) : layout === 'split' || layout === 'triptych' ? (
              <div className="grid grid-cols-1">
                {renderOptionalRefChip(
                  'scene',
                  sceneRef,
                  '场景参考',
                  MountainIcon,
                  'text-muted-foreground'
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
              <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-[#E5A918]/45 bg-[#E5A918]/10 px-3 py-1.5 text-xs text-[#855B00] dark:text-[#F5C443]">
                <span className="min-w-0 flex-1">{refLimitNotice}</span>
                <button
                  type="button"
                  onClick={() => setBrushDrawerOpen(true)}
                  className="shrink-0 cursor-pointer rounded-full border border-[#855B00]/30 bg-card/85 px-2.5 py-0.5 text-xs font-semibold text-[#855B00] transition-colors hover:bg-card dark:border-[#F5C443]/35 dark:text-[#F5C443]"
                >
                  切换画笔
                </button>
              </div>
            )}
            <BrushPickerDock
              providers={dockProviders}
              providersLoaded={providersLoaded}
              hideUnsupported
              refCount={effectiveRefCount}
              autoStitchSupported={true}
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
                    size="lg"
                    foley="none"
                    onClick={() => openAuthModal('login')}
                    className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                  >
                    <LogInIcon className="size-4 shrink-0" />
                    <span>登录后生成</span>
                  </ViewfinderButton>
                ) : (
                  <ViewfinderButton
                    type="button"
                    tone="vermilion"
                    size="lg"
                    foley="none"
                    disabled={running || !activeBrush || exceedsBrushRefCap}
                    onClick={() => void handleGenerate()}
                    className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
                  >
                    {running ? (
                      <>
                        <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
                        <span>生成中…</span>
                      </>
                    ) : !activeBrush ? (
                      <span>{providersLoaded ? '暂无可用画笔' : '加载画笔中…'}</span>
                    ) : exceedsBrushRefCap ? (
                      <span>参考图超出上限</span>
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

        {/* 左栏（7 列，桌面端排左侧与其余工坊一致）：通栏顶条 + 实时取景预览 / 成片台 */}
        <section
          ref={stageSectionRef}
          className="atelier-glass relative flex min-h-[360px] flex-col overflow-hidden rounded-[22px] lg:order-1 lg:sticky lg:top-20 lg:col-span-7 lg:min-h-[600px]"
        >
          <span
            aria-hidden="true"
            className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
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

          <div className="flex flex-1 flex-col p-4 sm:p-5">
            {errorMessage && !running && (
              <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
                <span className="min-w-0 flex-1">{errorMessage}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadedCount < castCount || !activeBrush || exceedsBrushRefCap}
                  onClick={() => void handleGenerate()}
                  className="h-7.5 shrink-0 rounded-full border-destructive/40 px-3 text-xs font-semibold text-destructive hover:bg-destructive/10"
                >
                  <RotateCcwIcon className="size-3.5" />
                  <span>重新生成</span>
                </Button>
              </div>
            )}

            <div className="ed-mat relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl p-4 sm:p-6">
              {!running && resultJob?.imageUrl ? (
              <div className="flex w-full flex-col items-center gap-3">
                {resultImgBroken ? (
                  <div className="flex w-full max-w-md flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-destructive/40 bg-secondary/45 px-6 py-12 text-center">
                    <CircleAlertIcon className="size-7 text-destructive" />
                    <div className="text-sm font-medium text-foreground">成片加载失败</div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setResultImgBroken(false)
                        setResultRetrySeq((s) => s + 1)
                      }}
                      className="h-8 rounded-full px-3.5 text-xs"
                    >
                      <RotateCcwIcon className="size-3.5" />
                      <span>重试加载</span>
                    </Button>
                  </div>
                ) : (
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
                      key={`${resultJob.imageUrl}-${resultRetrySeq}`}
                      src={resultJob.imageUrl}
                      alt={activeShot?.summary || '多人合影'}
                      onError={() => setResultImgBroken(true)}
                      className="max-h-[60dvh] max-w-full rounded-xl border border-border/70 object-contain shadow-lg"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute right-2.5 bottom-2.5 flex size-8 items-center justify-center rounded-full bg-[#161513]/75 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                    >
                      <ZoomInIcon className="size-4" />
                    </span>
                  </button>
                )}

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
              /* 安静的实时取景预览框（生成时叠加光学扫描光带保留布局可见） */
              <div className="flex w-full flex-col items-center justify-center gap-3 py-3">
                <div
                  className={cn(
                    'relative flex w-full items-center justify-center overflow-hidden rounded-2xl border border-foreground/15 bg-card/55 transition-[max-width] duration-200 dark:border-white/12 dark:bg-[#121110]/60',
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
                        className="pointer-events-none absolute inset-0 bg-background/45 dark:bg-[#121110]/60"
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

                  {(() => {
                    const renderSeatToken = (seat: CastSeatId, sizeClass: string) => {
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
                            'flex shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border-2 bg-card font-mono text-xs font-bold text-foreground shadow-xs transition-transform hover:scale-105 disabled:pointer-events-none',
                            sizeClass,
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
                            <span>{seat}</span>
                          )}
                        </button>
                      )
                    }

                    if (layout === 'photobooth') {
                      return (
                        <div className="relative z-10 grid size-full grid-cols-2 grid-rows-2 gap-1.5 bg-secondary/55 p-3 dark:bg-[#161513]/90">
                          {[0, 1, 2, 3].map((cellIdx) => (
                            <div
                              key={cellIdx}
                              className="relative flex items-center justify-center overflow-hidden rounded-lg border border-border/75 bg-card/85 p-1.5 dark:border-white/10 dark:bg-white/6"
                            >
                              <div className="flex items-center -space-x-2">
                                {activeSeats.map((seat) =>
                                  renderSeatToken(seat, castCount >= 4 ? 'size-8' : 'size-10')
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    }

                    if (layout === 'triptych') {
                      return (
                        <div className="relative z-10 grid size-full grid-rows-3 gap-1.5 bg-secondary/55 p-2.5 dark:bg-[#161513]/90">
                          {[0, 1, 2].map((cellIdx) => (
                            <div
                              key={cellIdx}
                              className="relative flex items-center justify-center overflow-hidden rounded-lg border border-border/75 bg-card/85 px-3 dark:border-white/10 dark:bg-white/6"
                            >
                              <div className="flex items-center gap-2">
                                {activeSeats.map((seat) =>
                                  renderSeatToken(seat, castCount >= 4 ? 'size-8' : 'size-9')
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )
                    }

                    if (layout === 'split') {
                      return (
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
                                : effectiveRatio === '9:16'
                                  ? 'grid-rows-4'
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
                                className="relative flex size-full min-h-0 min-w-0 cursor-pointer items-center justify-center overflow-hidden bg-card/85 transition-opacity hover:opacity-95"
                              >
                                {draft?.previewUrl ? (
                                  <>
                                    <img
                                      src={draft.previewUrl}
                                      alt={draft.label}
                                      className="size-full object-cover object-top"
                                    />
                                    <span
                                      aria-hidden="true"
                                      className={cn(
                                        'pointer-events-none absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full border-2 bg-card font-mono text-xs font-bold text-foreground shadow-xs',
                                        style.ring
                                      )}
                                    >
                                      {seat}
                                    </span>
                                  </>
                                ) : (
                                  <span
                                    className={cn(
                                      'flex size-11 items-center justify-center rounded-full border-2 bg-card font-mono text-xs font-bold text-foreground shadow-xs',
                                      style.ring
                                    )}
                                  >
                                    {seat}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )
                    }

                    if (compRef?.previewUrl) {
                      return (
                        <div className="relative z-10 flex size-full flex-col items-center justify-center gap-2.5 p-4 pt-8">
                          <img
                            src={compRef.previewUrl}
                            alt={compRef.label}
                            className="min-h-0 flex-1 rounded-xl border border-border/70 object-contain shadow-sm"
                          />
                          <div className="flex items-center gap-2">
                            {activeSeats.map((seat) => renderSeatToken(seat, 'size-9'))}
                          </div>
                        </div>
                      )
                    }

                    return (
                      <div className="relative z-10 flex w-full items-center justify-center gap-3 px-5 py-8 sm:gap-4">
                        {activeSeats.map((seat) =>
                          renderSeatToken(
                            seat,
                            castCount === 2 ? 'size-16' : castCount === 3 ? 'size-14' : 'size-12'
                          )
                        )}
                      </div>
                    )
                  })()}

                  {sceneRef && layout !== 'photobooth' && (
                    <span className="pointer-events-none absolute bottom-2.5 left-1/2 z-20 max-w-[75%] -translate-x-1/2 truncate rounded-full bg-background/85 px-2.5 py-0.5 text-xs text-muted-foreground backdrop-blur-xs">
                      {sceneRef.label}
                    </span>
                  )}
                  <OpticalScanOverlay active={running} className="z-30 rounded-2xl" />
                </div>

                {running && (
                  <div className="flex w-full max-w-md flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-border/80 bg-card/90 px-3.5 py-2.5 backdrop-blur-xs">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 animate-pulse rounded-full bg-[#E5A918] motion-reduce:animate-none"
                      />
                      <span className="truncate text-xs font-medium text-foreground">
                        {progressMsg || '正在生成多人合影…'}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleCancelGenerate}
                      className="h-7.5 shrink-0 rounded-full px-3 text-xs"
                    >
                      停止等待
                    </Button>
                  </div>
                )}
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
                        src={toPrivateThumbUrl(shot.job.imageUrl)}
                        alt={shot.summary}
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    </button>
                  )
                })}
              </div>
            )}

          {/* 成片底部高频操作 */}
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
                  <span>下载原图</span>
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
                    <BookmarkPlusIcon className="size-3.5 text-muted-foreground" />
                  )}
                  <span>{isSavedCurrentShot ? '已存素材' : '存为素材'}</span>
                </Button>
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
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPublishJob(resultJob)}
                  className="h-8.5 rounded-full px-3 text-xs font-medium"
                >
                  <SendIcon className="size-3.5 text-muted-foreground" />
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
                  <SparklesIcon className="size-3.5" />
                  <span>发创作台</span>
                </Button>
              </div>
            </div>
          )}
          </div>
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

      <SaveToCharacterDialog
        open={saveCharOpen && Boolean(resultJob?.imageUrl)}
        onOpenChange={setSaveCharOpen}
        imageUrl={resultJob?.imageUrl ?? ''}
        defaultTitle={activeShot?.summary || resultJob?.recipeSummary || '多人合影'}
        defaultKind="work"
        sourceJobId={resultJob?.id ?? null}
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
