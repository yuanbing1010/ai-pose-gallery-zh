import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  CheckIcon,
  ChevronDownIcon,
  ContactRoundIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  PaletteIcon,
  RefreshCwIcon,
  SparklesIcon,
  UploadIcon,
  UsersIcon,
  WandSparklesIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import type { SourcePickerTab } from '@/components/common/ReferenceSourcePickerDialog'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
import { compressReferenceBlob } from '@/services/aiGenerator'

const ReferenceSourcePickerDialog = lazy(() =>
  import('@/components/common/ReferenceSourcePickerDialog').then((m) => ({
    default: m.ReferenceSourcePickerDialog,
  }))
)
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { StyleBrowserPanel } from '@/components/studio/StyleBrowserPanel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ApiError,
  createCharacterApi,
  fetchGenerationByIdApi,
  startGenerationStreamApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { getStyleVisualMeta } from '@/lib/stylePresets'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import {
  resolveActiveProfileResolution,
  useStudioActions,
  useStudioShallow,
} from '@/store/studioStore'
import {
  getEffectiveProfileCreditCost,
  getEffectiveStyleCatalog,
  getProfileModeCompatibility,
  getUserEffectiveCreditCost,
  sanitizeCharacterName,
  type ImageProviderId,
  type ProviderModelPublicInfo,
  type StudioResolution,
  type UserCharacterDTO,
} from '../../../shared/studio'

interface BrushOption {
  providerId: ImageProviderId
  profile: ProviderModelPublicInfo
  resolution: StudioResolution | null
  cost: number
}

interface TextCandidate {
  id: string
  imageUrl: string
  r2Key: string | null
  jobId: string | null
}

export interface CastForgeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialMode?: 'image' | 'text'
  initialProtoUrl?: string
  initialProtoR2Key?: string | null
  initialProtoTitle?: string
  onCreated: (character: UserCharacterDTO) => void
}

async function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function pollQueuedJobUntilDone(jobId: string, signal: AbortSignal) {
  let consecutiveErrors = 0
  for (let i = 0; i < 90; i++) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    await waitAbortable(2500, signal)
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    let job: Awaited<ReturnType<typeof fetchGenerationByIdApi>>['job']
    try {
      const polled = await fetchGenerationByIdApi(jobId)
      job = polled.job
      consecutiveErrors = 0
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err
      }
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        throw err
      }
      consecutiveErrors += 1
      if (consecutiveErrors >= 3) {
        throw err instanceof Error ? err : new Error('网络连接中断，请稍后在「我的作品」查看')
      }
      continue
    }
    if (job.status === 'succeeded' && job.imageUrl) return job
    if (job.status === 'failed' || job.status === 'cancelled') {
      throw new Error(job.errorMessage || '生成未完成，积分已退还')
    }
  }
  throw new Error('生成等待超时，请稍后到「我的作品」查看')
}

function isInsideBrushPickerPanel(target: EventTarget | null): boolean {
  return Boolean(
    target instanceof Element && target.closest('[data-brush-picker-panel="true"]')
  )
}

export const CastForgeDialog = memo(function CastForgeDialog({
  open,
  onOpenChange,
  initialMode = 'image',
  initialProtoUrl = '',
  initialProtoR2Key = null,
  initialProtoTitle = '',
  onCreated,
}: CastForgeDialogProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const {
    user,
    platform,
    providers,
    providersLoaded,
    selectedProvider,
    selectedProfileByProvider,
    selectedResolutionByProfile,
  } = useStudioShallow((s) => ({
    user: s.user,
    platform: s.platform,
    providers: s.providers,
    providersLoaded: s.providersLoaded,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
    selectedResolutionByProfile: s.selectedResolutionByProfile,
  }))
  const {
    setSelectedProvider,
    setSelectedProfileForProvider,
    setSelectedResolutionForProfile,
    openAuthModal,
    openAccountModal,
    refreshBootstrap,
  } = useStudioActions()

  const [mode, setMode] = useState<'image' | 'text'>(initialMode)
  const [name, setName] = useState(() =>
    initialProtoTitle ? sanitizeCharacterName(initialProtoTitle).slice(0, 16) : ''
  )

  // 方式一：从图片创建
  const [protoUrl, setProtoUrl] = useState(() => initialProtoUrl || '')
  const [protoR2Key, setProtoR2Key] = useState<string | null>(
    () =>
      initialProtoR2Key ??
      (initialProtoUrl?.startsWith('/api/files/')
        ? initialProtoUrl.slice('/api/files/'.length)
        : null)
  )

  // 方式二：文字生成（固定标准流程：先出 3:4 全身演员图挑选 → 创建后可直转角色设定页）
  const [textBrief, setTextBrief] = useState('')
  const [stylePreset, setStylePreset] = useState<string>('none')
  const [styleModalOpen, setStyleModalOpen] = useState(false)
  const [brushPickerOpen, setBrushPickerOpen] = useState(false)
  const [candidates, setCandidates] = useState<TextCandidate[]>([])
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMounted, setPickerMounted] = useState(false)
  if (pickerOpen && !pickerMounted) setPickerMounted(true)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('gallery')
  const [uploadingImage, setUploadingImage] = useState(false)
  const [draggingImage, setDraggingImage] = useState(false)
  const [generatingLabel, setGeneratingLabel] = useState('')
  const [creatingCard, setCreatingCard] = useState(false)
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const candidatesSectionRef = useRef<HTMLDivElement | null>(null)
  const lastScrolledCandIdRef = useRef<string | null>(null)

  const styleCatalog = useMemo(() => getEffectiveStyleCatalog(platform), [platform])
  const activeStyleItem = useMemo(
    () => (stylePreset === 'none' ? null : styleCatalog.find((s) => s.id === stylePreset) ?? null),
    [styleCatalog, stylePreset]
  )
  const activeStyleVisual = useMemo(
    () => getStyleVisualMeta(stylePreset, activeStyleItem),
    [stylePreset, activeStyleItem]
  )

  const openSig = `${user?.id || 'anon'}::${open ? '1' : '0'}::${initialMode}::${initialProtoUrl || ''}::${initialProtoR2Key || ''}::${initialProtoTitle || ''}`
  const [prevOpenSig, setPrevOpenSig] = useState(openSig)
  if (openSig !== prevOpenSig) {
    setPrevOpenSig(openSig)
    if (open) {
      setMode(initialMode)
      setName(initialProtoTitle ? sanitizeCharacterName(initialProtoTitle).slice(0, 16) : '')
      setProtoUrl(initialProtoUrl || '')
      setProtoR2Key(
        initialProtoR2Key ??
          (initialProtoUrl?.startsWith('/api/files/')
            ? initialProtoUrl.slice('/api/files/'.length)
            : null)
      )
      setTextBrief('')
      setStylePreset('none')
      setBrushPickerOpen(false)
      setCandidates([])
      setSelectedCandidateId(null)
      setGeneratingLabel('')
      setCreatingCard(false)
      setDraggingImage(false)
      setZoomImage(null)
    } else {
      setBrushPickerOpen(false)
      setDraggingImage(false)
      setZoomImage(null)
    }
  }

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort()
      abortRef.current = null
      return
    }
    return () => {
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [open, user?.id])

  const latestCandidateId = candidates[0]?.id ?? null
  useEffect(() => {
    if (!latestCandidateId) {
      lastScrolledCandIdRef.current = null
      return
    }
    if (lastScrolledCandIdRef.current === latestCandidateId) return
    lastScrolledCandIdRef.current = latestCandidateId
    candidatesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [latestCandidateId])

  const availableBrushes = useMemo<BrushOption[]>(() => {
    const out: BrushOption[] = []
    for (const p of providers) {
      if (!p.enabled || !p.configured) continue
      for (const m of p.models) {
        if (!m.enabled || !m.configured) continue
        const compat = getProfileModeCompatibility(m, 'prompt', { textFallbackEnabled: false })
        if (!compat.compatible) continue
        const resolution = resolveActiveProfileResolution(m, selectedResolutionByProfile[m.profileId])
        out.push({
          providerId: p.providerId,
          profile: m,
          resolution,
          cost: getUserEffectiveCreditCost(getEffectiveProfileCreditCost(m, resolution), user?.role),
        })
      }
    }
    return out
  }, [providers, selectedResolutionByProfile, user?.role])

  const activeBrush = useMemo(() => {
    const preferredProfileId = selectedProfileByProvider[selectedProvider]
    return (
      availableBrushes.find(
        (b) => b.providerId === selectedProvider && b.profile.profileId === preferredProfileId
      ) ??
      availableBrushes.find((b) => b.providerId === selectedProvider) ??
      availableBrushes[0] ??
      null
    )
  }, [availableBrushes, selectedProvider, selectedProfileByProvider])

  const activeResolutionOptions = useMemo(
    () => activeBrush?.profile.resolutions ?? [],
    [activeBrush]
  )

  const cleanName = sanitizeCharacterName(name)
  const selectedCandidate =
    candidates.find((c) => c.id === selectedCandidateId) ?? candidates[0] ?? null
  const isGenerating = Boolean(generatingLabel)
  const isBusy = isGenerating || creatingCard

  const handleUploadLocalFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.info('请选择图片文件')
      return
    }
    setUploadingImage(true)
    try {
      const compressed = await compressReferenceBlob(file, file.name)
      const uploaded = await uploadReferenceFileApi({
        file: compressed.file,
        filename: compressed.filename,
        purpose: 'portrait',
        width: compressed.width,
        height: compressed.height,
      })
      setProtoUrl(uploaded.url)
      setProtoR2Key(uploaded.r2Key)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '图片上传失败')
    } finally {
      setUploadingImage(false)
    }
  }, [])

  // 弹窗打开在「从图片创建」模式时支持直接粘贴图片
  useEffect(() => {
    if (!open || mode !== 'image' || pickerOpen || zoomImage !== null || isBusy) return
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter((f): f is File => Boolean(f))
      if (files.length === 0) return
      e.preventDefault()
      void handleUploadLocalFile(files[0]!)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [open, mode, pickerOpen, zoomImage, isBusy, handleUploadLocalFile])

  const handleImageDrop = (e: DragEvent<HTMLDivElement>) => {
    if (mode !== 'image' || isBusy) return
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    e.preventDefault()
    e.stopPropagation()
    setDraggingImage(false)
    void handleUploadLocalFile(file)
  }

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await handleUploadLocalFile(file)
  }

  const createCardAndFinish = async (params: {
    imageUrl: string
    r2Key: string | null
    sourceJobId?: string | null
    goToSheet: boolean
  }) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!cleanName) {
      toast.info('请输入演员名')
      return
    }
    if (!params.imageUrl) {
      toast.info('请先选择演员图')
      return
    }

    setCreatingCard(true)
    try {
      const created = await createCharacterApi({
        name: cleanName,
        coverUrl: params.imageUrl,
        coverR2Key: params.r2Key,
        initialItemKind: 'portrait',
        initialItemTitle: `${cleanName} · 定妆照`,
        sourceJobId: params.sourceJobId ?? null,
      })
      playInkStamp()
      await queryClient.invalidateQueries({ queryKey: ['user-characters'] })
      const bonus = created.rewardedCredits ?? 0
      if (bonus > 0) void refreshBootstrap()
      const bonusSuffix = bonus > 0 ? `（首次建卡奖励 +${bonus} 积分）` : ''
      onOpenChange(false)

      if (params.goToSheet) {
        toast.success(`已创建 @${created.character.name}，正在前往角色设定${bonusSuffix}`)
        void navigate({
          to: '/character-sheet',
          search: {
            characterId: created.character.id,
            source: created.character.coverUrl,
          },
        })
      } else {
        toast.success(`已创建演员卡 @${created.character.name}${bonusSuffix}`)
        onCreated(created.character)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建失败')
    } finally {
      setCreatingCard(false)
    }
  }

  const handleGenerateTextCandidate = async () => {
    if (!user) {
      openAuthModal('login')
      return
    }
    const brief = textBrief.trim()
    if (brief.length < 4) {
      toast.info('请先描述演员的外貌、发型或穿搭（至少 4 个字）')
      return
    }
    if (!activeBrush) {
      toast.error('当前暂无支持文生图的画笔')
      return
    }
    if (activeBrush.cost > 0 && user.creditBalance < activeBrush.cost) {
      toast.error(`积分不足（需要 ${activeBrush.cost} 积分，当前 ${user.creditBalance} 积分）`)
      openAccountModal('redeem')
      return
    }

    setBrushPickerOpen(false)
    const controller = new AbortController()
    abortRef.current = controller
    setGeneratingLabel('正在绘制演员图…')

    try {
      const streamRes = await startGenerationStreamApi(
        {
          idempotencyKey: crypto.randomUUID(),
          generationMode: 'prompt',
          sourceKind: 'kit',
          kitLabel: '演员定妆照',
          kitPayload: {
            kind: 'cast-portrait',
            brief,
          },
          sceneNote: brief,
          provider: activeBrush.providerId,
          modelProfileId: activeBrush.profile.profileId,
          resolution: activeBrush.resolution ?? undefined,
          stylePreset,
          aspectRatio: '3:4',
          recipe: { portrait: null, costume: null, pose: null, extraImages: [] },
        },
        {
          signal: controller.signal,
          onProgress: (p) => {
            if (p.message) setGeneratingLabel(p.message)
          },
        }
      )

      const doneJob =
        streamRes.kind === 'done'
          ? streamRes.job
          : await pollQueuedJobUntilDone(streamRes.job.id, controller.signal)

      if (!doneJob.imageUrl) {
        throw new Error('未返回成图地址，请重试')
      }

      const nextItem: TextCandidate = {
        id: doneJob.id || crypto.randomUUID(),
        imageUrl: doneJob.imageUrl,
        r2Key: doneJob.imageUrl.startsWith('/api/files/')
          ? doneJob.imageUrl.slice('/api/files/'.length)
          : null,
        jobId: doneJob.id || null,
      }
      setCandidates((prev) => [nextItem, ...prev].slice(0, 3))
      setSelectedCandidateId(nextItem.id)
      playInkStamp()
      void refreshBootstrap()
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return
      }
      toast.error(err instanceof Error ? err.message : '生成失败')
    } finally {
      setGeneratingLabel('')
      abortRef.current = null
    }
  }

  const handleImageFormSubmit = (e: FormEvent) => {
    e.preventDefault()
    void createCardAndFinish({
      imageUrl: protoUrl,
      r2Key: protoR2Key,
      goToSheet: false,
    })
  }

  const handleTextFormSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (!selectedCandidate) {
      void handleGenerateTextCandidate()
      return
    }
    void createCardAndFinish({
      imageUrl: selectedCandidate.imageUrl,
      r2Key: selectedCandidate.r2Key,
      sourceJobId: selectedCandidate.jobId,
      goToSheet: false,
    })
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif"
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && (uploadingImage || creatingCard)) return
          if (!next && isGenerating) {
            abortRef.current?.abort()
            abortRef.current = null
            setGeneratingLabel('')
            toast.info('已转为后台等待，生成完成后可在「我的作品」查看')
          }
          if (!next) setBrushPickerOpen(false)
          onOpenChange(next)
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          onPointerDownOutside={(e) => {
            if (isInsideBrushPickerPanel(e.target)) {
              e.preventDefault()
            }
          }}
          onInteractOutside={(e) => {
            if (isInsideBrushPickerPanel(e.target)) {
              e.preventDefault()
            }
          }}
          onEscapeKeyDown={(e) => {
            if (brushPickerOpen) {
              e.preventDefault()
              setBrushPickerOpen(false)
            }
          }}
          className="flex max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-[24px] border-border/90 p-0 sm:max-w-lg"
        >
          <DialogHeader className="border-b border-border/80 px-5 py-3.5 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
              <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
                <ContactRoundIcon className="size-4 text-[#D9381E]" />
                <span>新建演员卡</span>
              </DialogTitle>

              <SegmentedTabs
                items={[
                  { id: 'image' as const, label: '从图片创建' },
                  { id: 'text' as const, label: '文字生成' },
                ]}
                value={mode}
                onChange={(next) => {
                  if (isBusy) return
                  if (next === 'image') setBrushPickerOpen(false)
                  setMode(next)
                }}
                layoutId="cast-forge-mode-tabs"
                ariaLabel="创建方式"
                className={cn(isBusy && 'pointer-events-none opacity-60')}
              />
            </div>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {mode === 'image' ? (
              <form onSubmit={handleImageFormSubmit} className="space-y-4">
                <div
                  onDragOver={(e) => {
                    if (isBusy || !e.dataTransfer?.types?.includes('Files')) return
                    e.preventDefault()
                    if (!draggingImage) setDraggingImage(true)
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                    setDraggingImage(false)
                  }}
                  onDrop={handleImageDrop}
                  className={cn(
                    'flex items-center gap-3.5 rounded-2xl transition-colors',
                    draggingImage && 'bg-[#E5A918]/10 p-2 ring-2 ring-[#E5A918]'
                  )}
                >
                  <button
                    type="button"
                    disabled={uploadingImage || isBusy}
                    aria-label={protoUrl ? '查看大图' : '点击上传演员图'}
                    onClick={() => {
                      if (protoUrl) {
                        setZoomImage({ url: protoUrl, title: cleanName || '演员图' })
                      } else {
                        fileInputRef.current?.click()
                      }
                    }}
                    className={cn(
                      'group relative flex aspect-[3/4] w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-dashed border-border bg-secondary/40 transition-colors hover:border-[#E5A918]/75 disabled:opacity-50',
                      protoUrl ? 'cursor-zoom-in' : 'cursor-pointer'
                    )}
                  >
                    {protoUrl ? (
                      <>
                        <img
                          src={toPrivateThumbUrl(protoUrl)}
                          alt="演员图"
                          className="size-full object-cover object-top"
                        />
                        <span className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <ZoomInIcon className="size-3" />
                        </span>
                      </>
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-muted-foreground/70">
                        <UploadIcon className="size-5" />
                        <span className="text-xs">选图 / 拖入</span>
                      </div>
                    )}
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <button
                      type="button"
                      disabled={uploadingImage || isBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
                    >
                      {uploadingImage ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <UploadIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      )}
                      <span>{protoUrl ? '更换本地图片' : '本地上传'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setPickerTab('gallery')
                        setPickerOpen(true)
                      }}
                      className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border bg-secondary/50 px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
                    >
                      <ImagePlusIcon className="size-3.5 text-[#19857B]" />
                      <span>从画廊或我的作品挑选</span>
                    </button>
                  </div>
                </div>

                <div className="flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:border-[#E5A918]">
                  <input
                    type="text"
                    value={name}
                    disabled={isBusy}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={32}
                    placeholder="演员名，如：林雾"
                    autoFocus
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
                  />
                  {cleanName && (
                    <span className="max-w-[44%] shrink-0 truncate rounded-full bg-[#E5A918]/15 px-2 py-0.5 font-mono text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
                      @{cleanName}
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="submit"
                    disabled={isBusy || !cleanName || !protoUrl}
                    className="skin-accent-btn h-10 w-full rounded-full border-0 text-xs font-semibold sm:w-auto sm:flex-1"
                  >
                    {creatingCard ? (
                      <>
                        <LoaderCircleIcon className="size-4 animate-spin" />
                        <span>正在创建…</span>
                      </>
                    ) : (
                      <>
                        <SparklesIcon className="size-4" />
                        <span>创建演员卡</span>
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isBusy || !cleanName || !protoUrl}
                    onClick={() =>
                      void createCardAndFinish({
                        imageUrl: protoUrl,
                        r2Key: protoR2Key,
                        goToSheet: true,
                      })
                    }
                    className="h-10 w-full rounded-full px-4 text-xs font-semibold sm:w-auto"
                  >
                    <UsersIcon className="size-3.5 text-[#19857B]" />
                    <span>创建并做设定图</span>
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleTextFormSubmit} className="space-y-4">
                <div className="space-y-2.5">
                  <textarea
                    rows={3}
                    value={textBrief}
                    disabled={isBusy}
                    autoFocus={candidates.length === 0}
                    onChange={(e) => setTextBrief(e.target.value)}
                    maxLength={400}
                    placeholder="描述演员的外貌、发型、五官与穿搭…"
                    className="w-full resize-none rounded-2xl border border-border bg-card px-3.5 py-2.5 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-[#E5A918] focus:outline-none sm:text-xs"
                  />

                  {/* 复用全站公共画笔组件 + 画风图鉴 */}
                  <BrushPickerDock
                    studioMode="prompt"
                    providers={providers}
                    providersLoaded={providersLoaded}
                    activeProviderId={activeBrush?.providerId ?? selectedProvider}
                    activeProfileId={activeBrush?.profile.profileId ?? null}
                    selectedProfileByProvider={selectedProfileByProvider}
                    activeBrushName={activeBrush?.profile.displayName || '选择画笔'}
                    activeResolution={activeBrush?.resolution ?? null}
                    resolutionOptions={activeResolutionOptions}
                    onSelectResolution={(res) => {
                      if (activeBrush) {
                        setSelectedResolutionForProfile(activeBrush.profile.profileId, res)
                      }
                    }}
                    onSelectProvider={setSelectedProvider}
                    onSelectProfile={setSelectedProfileForProvider}
                    disabled={isBusy}
                    open={brushPickerOpen}
                    onOpenChange={setBrushPickerOpen}
                    extraControls={
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          playBrassDialTick()
                          setBrushPickerOpen(false)
                          setStyleModalOpen(true)
                        }}
                        className={cn(
                          'inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors disabled:opacity-50',
                          stylePreset !== 'none'
                            ? 'border-[#E5A918]/65 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F5C443]'
                            : 'border-border/85 bg-secondary/55 text-foreground hover:border-foreground/30 hover:bg-card'
                        )}
                      >
                        <PaletteIcon className="size-3.5 shrink-0" />
                        <span className="max-w-[110px] truncate">
                          {stylePreset !== 'none' ? activeStyleVisual.shortLabel : '画风'}
                        </span>
                        <ChevronDownIcon className="size-3 opacity-70" />
                      </button>
                    }
                    action={
                      selectedCandidate ? (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isBusy || textBrief.trim().length < 4 || !activeBrush}
                          onClick={() => void handleGenerateTextCandidate()}
                          className="h-10 w-full rounded-full px-4 text-xs font-semibold sm:w-auto"
                        >
                          {isGenerating ? (
                            <>
                              <LoaderCircleIcon className="size-3.5 animate-spin" />
                              <span>{generatingLabel}</span>
                            </>
                          ) : (
                            <>
                              <RefreshCwIcon className="size-3.5 text-[#D9381E]" />
                              <span>
                                {activeBrush && activeBrush.cost > 0
                                  ? `换一张 · ${activeBrush.cost} 积分`
                                  : '换一张'}
                              </span>
                            </>
                          )}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          disabled={isBusy || textBrief.trim().length < 4 || !activeBrush}
                          onClick={() => void handleGenerateTextCandidate()}
                          className="skin-accent-btn h-10 w-full rounded-full border-0 px-5 text-xs font-semibold sm:w-auto"
                        >
                          {isGenerating ? (
                            <>
                              <LoaderCircleIcon className="size-4 animate-spin" />
                              <span>{generatingLabel}</span>
                            </>
                          ) : (
                            <>
                              <WandSparklesIcon className="size-4" />
                              <span>
                                {activeBrush && activeBrush.cost > 0
                                  ? `生成演员图 · ${activeBrush.cost} 积分`
                                  : '生成演员图'}
                              </span>
                            </>
                          )}
                        </Button>
                      )
                    }
                  />
                </div>

                {/* 生成结果挑选区（固定标准流程：3:4 演员图，最多保留 3 张对比） */}
                {candidates.length > 0 && (
                  <div
                    ref={candidatesSectionRef}
                    className="space-y-3 border-t border-border/75 pt-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">
                        选择满意的演员图（{candidates.length}/3）
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5">
                      {candidates.map((cand) => {
                        const active = selectedCandidate?.id === cand.id
                        return (
                          <div
                            key={cand.id}
                            className={cn(
                              'group relative aspect-[3/4] overflow-hidden rounded-xl border bg-muted transition-[opacity,border-color,box-shadow]',
                              active
                                ? 'border-[#E5A918] ring-2 ring-[#E5A918]/45'
                                : 'border-border opacity-85 hover:opacity-100'
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                playBrassDialTick()
                                setSelectedCandidateId(cand.id)
                              }}
                              className="size-full cursor-pointer focus:outline-none"
                            >
                              <img
                                src={toPrivateThumbUrl(cand.imageUrl)}
                                alt="生成的演员图"
                                className="size-full object-cover object-top"
                              />
                            </button>
                            {active && (
                              <span className="pointer-events-none absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full bg-[#E5A918] text-[#171512] shadow-xs">
                                <CheckIcon className="size-3 stroke-[3]" />
                              </span>
                            )}
                            <button
                              type="button"
                              aria-label="查看大图"
                              onClick={(e) => {
                                e.stopPropagation()
                                setZoomImage({
                                  url: cand.imageUrl,
                                  title: cleanName || '生成的演员图',
                                })
                              }}
                              className="absolute right-1.5 bottom-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white opacity-100 transition-opacity hover:bg-black/85 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                            >
                              <ZoomInIcon className="size-3" />
                            </button>
                          </div>
                        )
                      })}
                    </div>

                    <div className="flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:border-[#E5A918]">
                      <input
                        type="text"
                        value={name}
                        disabled={isBusy}
                        onChange={(e) => setName(e.target.value)}
                        maxLength={32}
                        placeholder="给这位演员起个名字，如：林雾"
                        className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
                      />
                      {cleanName && (
                        <span className="max-w-[44%] shrink-0 truncate rounded-full bg-[#E5A918]/15 px-2 py-0.5 font-mono text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
                          @{cleanName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Button
                        type="submit"
                        disabled={isBusy || !cleanName}
                        className="skin-accent-btn h-10 w-full rounded-full border-0 text-xs font-semibold sm:w-auto sm:flex-1"
                      >
                        {creatingCard ? (
                          <>
                            <LoaderCircleIcon className="size-4 animate-spin" />
                            <span>正在创建…</span>
                          </>
                        ) : (
                          <>
                            <SparklesIcon className="size-4" />
                            <span>创建演员卡</span>
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={isBusy || !cleanName}
                        onClick={() =>
                          void createCardAndFinish({
                            imageUrl: selectedCandidate!.imageUrl,
                            r2Key: selectedCandidate!.r2Key,
                            sourceJobId: selectedCandidate!.jobId,
                            goToSheet: true,
                          })
                        }
                        className="h-10 w-full rounded-full px-4 text-xs font-semibold sm:w-auto"
                      >
                        <UsersIcon className="size-3.5 text-[#19857B]" />
                        <span>创建并做设定图</span>
                      </Button>
                    </div>
                  </div>
                )}
              </form>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* 复用全站画风图鉴 */}
      <Dialog open={styleModalOpen} onOpenChange={setStyleModalOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="flex h-[min(740px,88dvh)] max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-4xl flex-col gap-0 overflow-hidden rounded-[24px] p-0 sm:max-w-4xl"
        >
          <DialogHeader className="border-b border-border/80 px-5 py-3.5 pr-12 text-left">
            <DialogTitle className="text-base font-bold">选择画风</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            <StyleBrowserPanel
              value={stylePreset}
              onChange={(nextKey) => setStylePreset(nextKey)}
              onSelectComplete={() => setStyleModalOpen(false)}
              gridColsClassName="grid-cols-2 sm:grid-cols-4"
            />
          </div>
        </DialogContent>
      </Dialog>

      {pickerMounted && (
        <Suspense fallback={null}>
          <ReferenceSourcePickerDialog
            open={pickerOpen}
            activeTab={pickerTab}
            isLoggedIn={Boolean(user)}
            title="选择演员图"
            onSelectLocalFile={(file) => {
              void handleUploadLocalFile(file)
            }}
            onTabChange={setPickerTab}
            onOpenChange={setPickerOpen}
            onSelectImage={(picked) => {
              setProtoUrl(picked.imageUrl)
              setProtoR2Key(
                picked.imageUrl.startsWith('/api/files/')
                  ? picked.imageUrl.slice('/api/files/'.length)
                  : null
              )
              if (!name.trim() && picked.title) {
                setName(sanitizeCharacterName(picked.title).slice(0, 16))
              }
            }}
            onRequestLogin={() => openAuthModal('login')}
          />
        </Suspense>
      )}

      <ImageViewer
        open={zoomImage !== null}
        onOpenChange={(next) => {
          if (!next) setZoomImage(null)
        }}
        imageUrl={zoomImage?.url ?? ''}
        title={zoomImage?.title ?? '预览'}
      />
    </>
  )
}, (prev, next) => !prev.open && !next.open)
