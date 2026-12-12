import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeftRightIcon,
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  GlobeIcon,
  ImagePlusIcon,
  ImportIcon,
  LoaderCircleIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
  XCircleIcon,
  XIcon,
} from 'lucide-react'
import { AdminPageHeader, AdminPagination } from '@/components/admin/AdminPrimitives'
import { prefersReducedMotionNow } from '@/lib/motionTokens'
import { SourcePlatformLogo } from '@/components/gallery/SourcePlatformIcon'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_DIALOG_CLS,
  ADMIN_INPUT_CLS,
  ADMIN_SELECT_CLS,
  ADMIN_TEXT_INPUT_CLS,
  formatAdminBytes,
  formatAdminDateTime,
  type AdminConfirmAction,
} from '@/components/admin/auditHelpers'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  aiParseAdminGalleryPostApi,
  batchAdminGalleryItemsApi,
  createAdminXSyncSourceApi,
  deleteAdminGalleryCommentApi,
  deleteAdminGalleryItemApi,
  deleteAdminXSyncSourceApi,
  fetchAdminCollectorKeyApi,
  fetchAdminGalleryApi,
  fetchAdminGalleryCommentsApi,
  fetchAdminGalleryNsfwScanStatusApi,
  fetchAdminXSyncSourcesApi,
  importAdminExternalPostApi,
  inferAdminGalleryPromptApi,
  parseAdminExternalPostApi,
  rotateAdminCollectorKeyApi,
  runAdminGalleryNsfwScanBatchApi,
  syncAdminStaticGallerySiteApi,
  updateAdminGalleryItemApi,
  updateAdminXSyncSourceApi,
  type AdminGalleryBatchEditPatch,
} from '@/lib/adminApiClient'
import { invalidateExternalGalleryCaches } from '@/api/gallery'
import { toast } from '@/lib/notifications'
import { cn } from '@/lib/utils'
import {
  COSTUME_MATERIAL_CATEGORIES,
  GALLERY_CATEGORIES,
  POSE_MATERIAL_CATEGORIES,
} from '../../../../shared/studio'
import type {
  AdminGalleryNsfwScanItemResult,
  AdminGalleryNsfwScanStatus,
  AdminGalleryStatsSummary,
  GalleryAssetTarget,
  GalleryCommentDTO,
  GalleryCreationKind,
  GalleryItemDTO,
  GalleryItemSourceType,
  GalleryItemStatus,
  GallerySyncSourcePlatform,
  ParsedExternalPostPreview,
  StaticSiteSyncResult,
  StudioAspectRatio,
  XSyncSourceDTO,
} from '@/types/gallery'

export interface AdminGalleryTabProps {
  reloadTick: number
  onLoadingChange: (loading: boolean) => void
  onConfirm: (action: AdminConfirmAction | null) => void
}

type GalleryAdminSection = 'moderation' | 'import_x' | 'x_sources' | 'comments'

interface DraftReferenceImage {
  id: string
  previewUrl: string
  imageUrl?: string
  imageBase64?: string
  width?: number
  height?: number
  label: string
}

const STATUS_LABELS: Record<GalleryItemStatus, string> = {
  pending: '待审核',
  published: '已上架',
  rejected: '已驳回',
  hidden: '已下架',
}

const SOURCE_LABELS: Record<GalleryItemSourceType, string> = {
  x_sync: 'X 精选',
  linux_do: 'Linux.do',
  user_t2i: '站内自由创作',
  user_recipe: '站内配方',
}

const GALLERY_PAGE_LIMIT = 50
const COMMENTS_PAGE_LIMIT = 50

const KIND_LABELS: Record<GalleryCreationKind, string> = {
  t2i: '文生图',
  i2i_redraw: '参考图转绘',
  visual_ref: '纯图参考',
  recipe: '角色配方',
}

const ASSET_TARGET_LABELS: Record<GalleryAssetTarget, string> = {
  gallery: '公共画廊',
  costume: '服装库',
  pose: '姿势库',
}

function getCategoryOptionsForTarget(
  target: GalleryAssetTarget,
  currentValue?: string
): string[] {
  const base: readonly string[] =
    target === 'costume'
      ? COSTUME_MATERIAL_CATEGORIES
      : target === 'pose'
        ? POSE_MATERIAL_CATEGORIES
        : GALLERY_CATEGORIES
  const clean = (currentValue || '').trim()
  if (clean && !base.includes(clean)) {
    return [clean, ...base]
  }
  return [...base]
}

function getDefaultCategoryForTarget(target: GalleryAssetTarget): string {
  if (target === 'costume') return '秋季穿搭'
  if (target === 'pose') return '站姿'
  return '时尚写真'
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('读取本地图片失败'))
    reader.readAsDataURL(file)
  })
}

function formatAuthorMeta(authorName?: string | null, authorHandle?: string | null) {
  const cleanHandle = (authorHandle || '').replace(/^@+/, '').trim()
  const rawName = (authorName || '').trim()
  const normalizedName = rawName.replace(/^@+/, '').trim()
  const isDuplicate =
    Boolean(cleanHandle) && normalizedName.toLowerCase() === cleanHandle.toLowerCase()
  const primary = rawName && !isDuplicate ? rawName : cleanHandle ? `@${cleanHandle}` : '匿名创作者'
  const secondary = cleanHandle && !isDuplicate ? `@${cleanHandle}` : null
  const initial = (normalizedName || cleanHandle || '?').slice(0, 1).toUpperCase()
  return { primary, secondary, initial }
}

export function AdminGalleryTab({
  reloadTick,
  onLoadingChange,
  onConfirm,
}: AdminGalleryTabProps) {
  const [section, setSection] = useState<GalleryAdminSection>('moderation')

  // 审核列表状态
  const [statusFilter, setStatusFilter] = useState<'all' | GalleryItemStatus>('all')
  const [assetTargetFilter, setAssetTargetFilter] = useState<'all' | GalleryAssetTarget>('all')
  const [sourceFilter, setSourceFilter] = useState<'all' | GalleryItemSourceType>('all')
  const [kindFilter, setKindFilter] = useState<'all' | GalleryCreationKind>('all')
  const [nsfwFilter, setNsfwFilter] = useState<'all' | 'sfw' | 'nsfw'>('all')
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [loadingGallery, setLoadingGallery] = useState(false)
  const [items, setItems] = useState<GalleryItemDTO[]>([])
  const [total, setTotal] = useState(0)
  const [stats, setStats] = useState<AdminGalleryStatsSummary | null>(null)
  const [ingestKeyConfigured, setIngestKeyConfigured] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [selectedItemsById, setSelectedItemsById] = useState<Record<string, GalleryItemDTO>>({})
  const [batchBusy, setBatchBusy] = useState(false)
  const [nsfwScanStatus, setNsfwScanStatus] = useState<AdminGalleryNsfwScanStatus | null>(null)
  const [nsfwScanning, setNsfwScanning] = useState(false)
  const [scanAuthorInput, setScanAuthorInput] = useState('')
  const [nsfwScanSummary, setNsfwScanSummary] = useState<{
    scanned: number
    markedNsfw: number
    movedToCostume: number
    movedToPose: number
    flagged: AdminGalleryNsfwScanItemResult[]
    moved: AdminGalleryNsfwScanItemResult[]
    visionModel?: string
  } | null>(null)
  const nsfwScanAbortRef = useRef(false)
  const moderationTopRef = useRef<HTMLDivElement | null>(null)

  // 批量编辑弹窗
  const [batchEditOpen, setBatchEditOpen] = useState(false)
  const [batchEditSaving, setBatchEditSaving] = useState(false)
  const [batchStatus, setBatchStatus] = useState<'__keep__' | GalleryItemStatus>('__keep__')
  const [batchAssetTarget, setBatchAssetTarget] = useState<'__keep__' | GalleryAssetTarget>('__keep__')
  const [batchCategory, setBatchCategory] = useState<string>('__keep__')
  const [batchAspectRatio, setBatchAspectRatio] = useState<'__keep__' | StudioAspectRatio>('__keep__')
  const [batchCreationKind, setBatchCreationKind] = useState<'__keep__' | 't2i' | 'i2i_redraw' | 'visual_ref'>('__keep__')
  const [batchFeatured, setBatchFeatured] = useState<'__keep__' | 'true' | 'false'>('__keep__')
  const [batchNsfw, setBatchNsfw] = useState<'__keep__' | 'true' | 'false'>('__keep__')
  const [batchEditTitleEnabled, setBatchEditTitleEnabled] = useState(false)
  const [batchTitle, setBatchTitle] = useState('')
  const [batchEditProfileEnabled, setBatchEditProfileEnabled] = useState(false)
  const [batchProfileName, setBatchProfileName] = useState('')
  const [batchEditPromptEnabled, setBatchEditPromptEnabled] = useState(false)
  const [batchPromptText, setBatchPromptText] = useState('')
  const [batchEditReviewNoteEnabled, setBatchEditReviewNoteEnabled] = useState(false)
  const [batchReviewNote, setBatchReviewNote] = useState('')

  // 驳回弹窗
  const [rejectTarget, setRejectTarget] = useState<GalleryItemDTO | null>(null)
  const [rejectReason, setRejectReason] = useState('')

  // 编辑弹窗
  const [editTarget, setEditTarget] = useState<GalleryItemDTO | null>(null)
  const [editAssetTarget, setEditAssetTarget] = useState<GalleryAssetTarget>('gallery')
  const [editTitle, setEditTitle] = useState('')
  const [editPromptText, setEditPromptText] = useState('')
  const [editCreationKind, setEditCreationKind] = useState<GalleryCreationKind>('t2i')
  const [editCategory, setEditCategory] = useState<string>('时尚写真')
  const [editProfileName, setEditProfileName] = useState('')
  const [editAspectRatio, setEditAspectRatio] = useState<StudioAspectRatio>('3:4')
  const [editFeatured, setEditFeatured] = useState(false)
  const [editNsfw, setEditNsfw] = useState(false)
  const [editStatus, setEditStatus] = useState<GalleryItemStatus>('published')
  const [editSaving, setEditSaving] = useState(false)
  const [editInferWithOriginal, setEditInferWithOriginal] = useState(true)
  const [editInferring, setEditInferring] = useState(false)

  // 外部作品导入表单（支持文生图 / 参考图转绘 / 纯图参考，支持链接解析 + 本地上传兜底）
  const [xUrlInput, setXUrlInput] = useState('')
  const [parsingX, setParsingX] = useState(false)
  const [parsedPreview, setParsedPreview] = useState<ParsedExternalPostPreview | null>(null)
  const [importPlatform, setImportPlatform] = useState<'x' | 'linux_do' | 'editorial'>('x')
  const [importCreationKind, setImportCreationKind] = useState<'t2i' | 'i2i_redraw' | 'visual_ref'>('t2i')
  const [importImageUrl, setImportImageUrl] = useState('')
  const [importImageBase64, setImportImageBase64] = useState('')
  const [importWidth, setImportWidth] = useState<number | undefined>(undefined)
  const [importHeight, setImportHeight] = useState<number | undefined>(undefined)
  const [importRefImages, setImportRefImages] = useState<DraftReferenceImage[]>([])
  const [refUrlInput, setRefUrlInput] = useState('')
  const [importAuthorHandle, setImportAuthorHandle] = useState('')
  const [importAuthorName, setImportAuthorName] = useState('')
  const [importAuthorAvatar, setImportAuthorAvatar] = useState<string | null>(null)
  const [importTitle, setImportTitle] = useState('')
  const [importPromptText, setImportPromptText] = useState('')
  const [importCategory, setImportCategory] = useState<string>('时尚写真')
  const [importAspectRatio, setImportAspectRatio] = useState<StudioAspectRatio>('3:4')
  const [importPublishNow, setImportPublishNow] = useState(true)
  const [importFeatured, setImportFeatured] = useState(false)
  const [importingX, setImportingX] = useState(false)
  const [aiParsing, setAiParsing] = useState(false)
  const [importReplyText, setImportReplyText] = useState('')
  const [importParserRuleOverride, setImportParserRuleOverride] = useState('')
  const [importReplyPromptNotice, setImportReplyPromptNotice] = useState(false)
  const resultFileInputRef = useRef<HTMLInputElement | null>(null)
  const refFileInputRef = useRef<HTMLInputElement | null>(null)

  // 来源列表 & 可选自定义 AI 解析规则状态
  const [xSources, setXSources] = useState<XSyncSourceDTO[]>([])
  const [newSourcePlatform, setNewSourcePlatform] = useState<GallerySyncSourcePlatform>('x')
  const [newSourceHandle, setNewSourceHandle] = useState('')
  const [newSourceDisplayName, setNewSourceDisplayName] = useState('')
  const [newSourceUrl, setNewSourceUrl] = useState('')
  const [newSourceParserRule, setNewSourceParserRule] = useState('')
  const [newSourceAutoPublish, setNewSourceAutoPublish] = useState(true)
  const [newSourceDefaultNsfw, setNewSourceDefaultNsfw] = useState(false)
  const [newSourceNote, setNewSourceNote] = useState('')
  const [creatingSource, setCreatingSource] = useState(false)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [editingRuleText, setEditingRuleText] = useState('')

  // 公开作品站增量同步状态
  const [staticSiteUrl, setStaticSiteUrl] = useState('')
  const [staticSiteLimit, setStaticSiteLimit] = useState('50')
  const [staticSitePublishNow, setStaticSitePublishNow] = useState(true)
  const [syncingStaticSite, setSyncingStaticSite] = useState(false)
  const [staticSyncReport, setStaticSyncReport] = useState<StaticSiteSyncResult | null>(null)
  const [staticBatchProgress, setStaticBatchProgress] = useState<{
    siteIndex: number
    siteTotal: number
    siteName: string
    created: number
    skipped: number
    failed: number
    remaining: number
  } | null>(null)
  const staticSyncAbortRef = useRef(false)
  useEffect(() => () => {
    staticSyncAbortRef.current = true
  }, [])

  // Grok Bot 云端定时同步（Routine）目标站点地址（需公网 HTTPS 域名）
  const [grokRoutineOrigin, setGrokRoutineOrigin] = useState(() => {
    if (typeof window === 'undefined') return ''
    const origin = window.location.origin
    return /^https:\/\//i.test(origin) && !/localhost|127\.0\.0\.1/i.test(origin) ? origin : ''
  })

  // 评论治理状态
  const [adminComments, setAdminComments] = useState<GalleryCommentDTO[]>([])
  const [commentsTotal, setCommentsTotal] = useState(0)
  const [commentsOffset, setCommentsOffset] = useState(0)
  const [loadingComments, setLoadingComments] = useState(false)
  const [commentSearch, setCommentSearch] = useState('')
  const [commentsRefreshTick, setCommentsRefreshTick] = useState(0)
  const commentsTopRef = useRef<HTMLDivElement | null>(null)

  const queryClient = useQueryClient()
  const [localRefreshTick, setLocalRefreshTick] = useState(0)
  const triggerRefreshGallery = useCallback(() => {
    setLocalRefreshTick((n) => n + 1)
    void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
    void queryClient.invalidateQueries({ queryKey: ['gallery-mine'] })
    void queryClient.invalidateQueries({ queryKey: ['gallery-item-detail'] })
    void queryClient.invalidateQueries({ queryKey: ['gallery-comments'] })
    void queryClient.invalidateQueries({ queryKey: ['gallery', 'poses'] })
    void queryClient.invalidateQueries({ queryKey: ['gallery', 'costumes'] })
  }, [queryClient])

  const [xSourcesRefreshTick, setXSourcesRefreshTick] = useState(0)
  const triggerRefreshXSources = useCallback(() => {
    setXSourcesRefreshTick((n) => n + 1)
  }, [])

  useEffect(() => {
    if (section !== 'moderation') return
    let active = true
    const timer = window.setTimeout(() => {
      if (!active) return
      setLoadingGallery(true)
      onLoadingChange(true)
      void fetchAdminGalleryApi({
        status: statusFilter,
        assetTarget: assetTargetFilter,
        source: sourceFilter,
        kind: kindFilter,
        nsfw: nsfwFilter,
        q: searchQuery,
        limit: GALLERY_PAGE_LIMIT,
        offset,
      })
        .then((res) => {
          if (!active) return
          // 若删光/审完当前页导致越界，自动回退到最后一个有效页
          if (res.items.length === 0 && offset > 0) {
            const lastPageOffset =
              res.total > 0
                ? Math.floor((res.total - 1) / GALLERY_PAGE_LIMIT) * GALLERY_PAGE_LIMIT
                : 0
            if (lastPageOffset !== offset) {
              setOffset(lastPageOffset)
              return
            }
          }
          setItems(res.items)
          setTotal(res.total)
          setStats(res.stats)
          setIngestKeyConfigured(res.ingestKeyConfigured)
          setSelectedItemsById((prev) => {
            if (Object.keys(prev).length === 0) return prev
            let changed = false
            const next = { ...prev }
            for (const it of res.items) {
              if (next[it.id]) {
                next[it.id] = it
                changed = true
              }
            }
            return changed ? next : prev
          })
        })
        .catch((err) => {
          if (!active) return
          toast.error(err instanceof Error ? err.message : '加载画廊管理列表失败')
        })
        .finally(() => {
          if (active) {
            setLoadingGallery(false)
            onLoadingChange(false)
          }
        })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [section, onLoadingChange, searchQuery, assetTargetFilter, sourceFilter, kindFilter, nsfwFilter, statusFilter, offset, reloadTick, localRefreshTick])

  useEffect(() => {
    if (section !== 'x_sources' && section !== 'import_x') return
    let active = true
    void fetchAdminXSyncSourcesApi()
      .then((res) => {
        if (active) setXSources(res.items)
      })
      .catch((err) => {
        if (active) toast.error(err instanceof Error ? err.message : '加载外部来源列表失败')
      })
    return () => {
      active = false
    }
  }, [section, reloadTick, xSourcesRefreshTick])

  useEffect(() => {
    if (section !== 'comments') return
    let active = true
    const timer = window.setTimeout(() => {
      if (!active) return
      setLoadingComments(true)
      void fetchAdminGalleryCommentsApi({
        q: commentSearch,
        limit: COMMENTS_PAGE_LIMIT,
        offset: commentsOffset,
      })
        .then((res) => {
          if (!active) return
          if (res.items.length === 0 && commentsOffset > 0) {
            const lastPageOffset =
              res.total > 0
                ? Math.floor((res.total - 1) / COMMENTS_PAGE_LIMIT) * COMMENTS_PAGE_LIMIT
                : 0
            if (lastPageOffset !== commentsOffset) {
              setCommentsOffset(lastPageOffset)
              return
            }
          }
          setAdminComments(res.items)
          setCommentsTotal(res.total)
        })
        .catch((err) => {
          if (active) toast.error(err instanceof Error ? err.message : '加载评论列表失败')
        })
        .finally(() => {
          if (active) setLoadingComments(false)
        })
    }, commentSearch ? 280 : 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [section, commentSearch, commentsOffset, reloadTick, commentsRefreshTick])

  const loadGallery = triggerRefreshGallery
  const loadXSources = triggerRefreshXSources

  useEffect(() => {
    if (section !== 'moderation') return
    let active = true
    void fetchAdminGalleryNsfwScanStatusApi()
      .then((res) => {
        if (active && res.status) setNsfwScanStatus(res.status)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [section, reloadTick, localRefreshTick])

  useEffect(() => {
    return () => {
      nsfwScanAbortRef.current = true
    }
  }, [])

  const sleepWhileScanning = async (ms: number) => {
    const deadline = Date.now() + ms
    while (!nsfwScanAbortRef.current && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, Math.min(250, Math.max(20, deadline - Date.now()))))
    }
  }

  const parseRateLimitRetryMs = (msg: string): { isRateLimit: boolean; retryMs: number | null } => {
    const isRateLimit = /429|rate limit|tokens per min|requests per min|\bTPM\b|\bRPM\b|too many requests|限流/i.test(
      msg
    )
    if (!isRateLimit) return { isRateLimit: false, retryMs: null }
    const tryAgain = msg.match(/try again in\s+([0-9.a-z\s]+)/i)?.[1]
    if (!tryAgain) return { isRateLimit: true, retryMs: 15_000 }
    let totalMs = 0
    for (const m of tryAgain.matchAll(/(\d+(?:\.\d+)?)\s*(ms|d|h|m|s)(?=\d|\s|$|[^a-z])/gi)) {
      const val = Number(m[1])
      const unit = m[2].toLowerCase()
      if (!Number.isFinite(val)) continue
      if (unit === 'd') totalMs += val * 86_400_000
      else if (unit === 'h') totalMs += val * 3_600_000
      else if (unit === 'm') totalMs += val * 60_000
      else if (unit === 's') totalMs += val * 1000
      else if (unit === 'ms') totalMs += val
    }
    return { isRateLimit: true, retryMs: totalMs > 0 ? Math.ceil(totalMs) : 15_000 }
  }

  const handleRunNsfwVisionScan = async (maxBatches: number, authorOverride?: string) => {
    if (nsfwScanning) return
    nsfwScanAbortRef.current = false
    setNsfwScanning(true)
    const authorHandle = (authorOverride ?? '').replace(/^@+/, '').trim()
    const batchSize = 6
    const minBatchGapMs = 4000
    let totalScanned = 0
    let totalMarked = 0
    let totalMovedCostume = 0
    let totalMovedPose = 0
    let nextOffset = 0
    const flagged: AdminGalleryNsfwScanItemResult[] = []
    const moved: AdminGalleryNsfwScanItemResult[] = []
    let lastModel: string | undefined
    let consecutiveErrors = 0
    let rateLimitRetries = 0

    try {
      for (let round = 0; round < maxBatches; round += 1) {
        if (nsfwScanAbortRef.current) break
        if (round > 0) {
          await sleepWhileScanning(minBatchGapMs)
          if (nsfwScanAbortRef.current) break
        }
        try {
          const res = await runAdminGalleryNsfwScanBatchApi({
            batchSize,
            ...(authorHandle ? { authorHandle, offset: nextOffset } : {}),
          })
          consecutiveErrors = 0
          rateLimitRetries = 0
          const r = res.result
          setNsfwScanStatus(r.status)
          totalScanned += r.scanned
          totalMarked += r.markedNsfw
          totalMovedCostume += r.movedToCostume ?? 0
          totalMovedPose += r.movedToPose ?? 0
          if (typeof r.nextOffset === 'number') nextOffset = r.nextOffset
          if (r.visionModel) lastModel = r.visionModel
          for (const it of r.items) {
            if (it.isNsfw) flagged.push(it)
            if (it.movedTo) moved.push(it)
          }
          setNsfwScanSummary({
            scanned: totalScanned,
            markedNsfw: totalMarked,
            movedToCostume: totalMovedCostume,
            movedToPose: totalMovedPose,
            flagged: flagged.slice(0, 10),
            moved: moved.slice(0, 10),
            visionModel: lastModel,
          })
          if (r.remaining <= 0 || r.scanned === 0) break
        } catch (err) {
          consecutiveErrors += 1
          const msg = err instanceof Error ? err.message : '视觉扫描单批失败'
          const rl = parseRateLimitRetryMs(msg)
          if (rl.isRateLimit) {
            if (rl.retryMs !== null && rl.retryMs <= 90_000 && rateLimitRetries < 2) {
              rateLimitRetries += 1
              const waitMs = Math.max(5_000, rl.retryMs + 1_500)
              toast.info(`触发上游限流，暂停 ${Math.ceil(waitMs / 1000)} 秒后自动继续…`)
              await sleepWhileScanning(waitMs)
              round -= 1
              continue
            }
            toast.error(`触发上游限流，已自动停止扫描：${msg}`)
            break
          }
          toast.error(msg)
          if (
            consecutiveErrors >= 2 ||
            /尚未在管理后台|401|403|400|unsupported parameter|invalid_request/i.test(msg)
          ) {
            break
          }
        }
      }
      if (totalScanned > 0) {
        const movePart =
          totalMovedCostume + totalMovedPose > 0
            ? `，移入服装库 ${totalMovedCostume} 张 / 姿势库 ${totalMovedPose} 张`
            : ''
        toast.success(
          `视觉审计结束：共扫 ${totalScanned} 张，新标 NSFW ${totalMarked} 张${movePart}${nsfwScanAbortRef.current ? '（已手动停止）' : ''}`
        )
        invalidateExternalGalleryCaches()
        void queryClient.invalidateQueries({ queryKey: ['gallery'] })
        void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
        loadGallery()
      } else if (authorHandle) {
        toast.info(`未在公共画廊找到作者「${authorHandle}」的待复核作品`)
      }
    } finally {
      setNsfwScanning(false)
    }
  }

  const clearSelection = useCallback(() => {
    setSelectedIds([])
    setSelectedItemsById({})
  }, [])

  const handleBatchAction = async (
    action: 'publish' | 'hide' | 'reject' | 'feature' | 'unfeature' | 'mark_nsfw' | 'unmark_nsfw' | 'delete',
    successMsg: string
  ) => {
    if (selectedIds.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      const res = await batchAdminGalleryItemsApi({ ids: selectedIds, action })
      toast.success(`${successMsg}（共 ${res.affected} 条）`)
      invalidateExternalGalleryCaches()
      void queryClient.invalidateQueries({ queryKey: ['gallery'] })
      void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
      clearSelection()
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批量操作失败')
    } finally {
      setBatchBusy(false)
    }
  }

  const allVisibleSelected = items.length > 0 && items.every((it) => selectedIds.includes(it.id))
  const toggleSelectAllVisible = () => {
    const visibleIds = items.map((it) => it.id)
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds)
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)))
      setSelectedItemsById((prev) => {
        const next = { ...prev }
        for (const id of visibleIds) delete next[id]
        return next
      })
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
      setSelectedItemsById((prev) => {
        const next = { ...prev }
        for (const it of items) next[it.id] = it
        return next
      })
    }
  }

  const toggleSelectOne = (item: GalleryItemDTO) => {
    setSelectedIds((prev) =>
      prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
    )
    setSelectedItemsById((prev) => {
      if (prev[item.id]) {
        const next = { ...prev }
        delete next[item.id]
        return next
      }
      return { ...prev, [item.id]: item }
    })
  }

  const openBatchEditDialog = () => {
    if (selectedIds.length === 0 || batchBusy) return
    setBatchStatus('__keep__')
    setBatchAssetTarget('__keep__')
    setBatchCategory('__keep__')
    setBatchAspectRatio('__keep__')
    setBatchCreationKind('__keep__')
    setBatchFeatured('__keep__')
    setBatchNsfw('__keep__')
    setBatchEditTitleEnabled(false)
    setBatchTitle('')
    setBatchEditProfileEnabled(false)
    setBatchProfileName('')
    setBatchEditPromptEnabled(false)
    setBatchPromptText('')
    setBatchEditReviewNoteEnabled(false)
    setBatchReviewNote('')
    setBatchEditOpen(true)
  }

  const selectedItems = selectedIds
    .map((id) => selectedItemsById[id])
    .filter((it): it is GalleryItemDTO => Boolean(it))
  const selectedRecipeCount = selectedItems.filter((it) => it.sourceType === 'user_recipe').length
  const firstPromptItem = selectedItems.find(
    (it) => it.sourceType !== 'user_recipe' && Boolean(it.promptText?.trim())
  )
  const batchChangedFieldCount =
    Number(batchStatus !== '__keep__') +
    Number(batchAssetTarget !== '__keep__') +
    Number(batchCategory !== '__keep__') +
    Number(batchAspectRatio !== '__keep__') +
    Number(batchCreationKind !== '__keep__') +
    Number(batchFeatured !== '__keep__') +
    Number(batchNsfw !== '__keep__') +
    Number(batchEditTitleEnabled) +
    Number(batchEditProfileEnabled) +
    Number(batchEditPromptEnabled) +
    Number(batchEditReviewNoteEnabled)

  const handleSaveBatchEdit = async () => {
    if (selectedIds.length === 0 || batchEditSaving) return

    const patch: AdminGalleryBatchEditPatch = {}
    if (batchEditTitleEnabled) {
      if (!batchTitle.trim()) {
        toast.error('已勾选修改「作品标题」，请填写标题内容或取消勾选')
        return
      }
      patch.title = batchTitle.trim()
    }
    if (batchStatus !== '__keep__') patch.status = batchStatus
    if (batchAssetTarget !== '__keep__') patch.assetTarget = batchAssetTarget
    if (batchCategory !== '__keep__') patch.category = batchCategory
    if (batchAspectRatio !== '__keep__') patch.aspectRatio = batchAspectRatio
    if (batchCreationKind !== '__keep__') patch.creationKind = batchCreationKind
    if (batchFeatured !== '__keep__') patch.isFeatured = batchFeatured === 'true'
    if (batchNsfw !== '__keep__') patch.isNsfw = batchNsfw === 'true'
    if (batchEditProfileEnabled) {
      patch.profileName = batchProfileName.trim() || null
    }
    if (batchEditPromptEnabled) {
      if (!batchPromptText.trim()) {
        toast.error('已勾选修改「提示词」，请填写提示词内容或取消勾选')
        return
      }
      patch.promptText = batchPromptText.trim()
    }
    if (batchEditReviewNoteEnabled) {
      patch.reviewNote = batchReviewNote.trim()
    }

    if (Object.keys(patch).length === 0) {
      toast.error('请至少选择一项要批量修改的字段')
      return
    }

    setBatchEditSaving(true)
    try {
      const res = await batchAdminGalleryItemsApi({
        ids: selectedIds,
        action: 'edit',
        patch,
      })
      toast.success(`已批量编辑并保存 ${res.affected} 条画廊作品`)
      invalidateExternalGalleryCaches()
      void queryClient.invalidateQueries({ queryKey: ['gallery'] })
      void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
      setBatchEditOpen(false)
      clearSelection()
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '批量编辑保存失败')
    } finally {
      setBatchEditSaving(false)
    }
  }

  const handleQuickPatch = async (
    item: GalleryItemDTO,
    patch: Parameters<typeof updateAdminGalleryItemApi>[1],
    successMsg: string
  ) => {
    setBusyId(item.id)
    try {
      await updateAdminGalleryItemApi(item.id, patch)
      invalidateExternalGalleryCaches()
      void queryClient.invalidateQueries({ queryKey: ['gallery'] })
      void queryClient.invalidateQueries({ queryKey: ['gallery-public'] })
      toast.success(successMsg)
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新失败')
    } finally {
      setBusyId(null)
    }
  }

  const handleConfirmReject = async () => {
    if (!rejectTarget) return
    setBusyId(rejectTarget.id)
    try {
      await updateAdminGalleryItemApi(rejectTarget.id, {
        status: 'rejected',
        reviewNote: rejectReason.trim() || '暂不符合公共画廊展示规范',
      })
      toast.success('已驳回该投稿')
      setRejectTarget(null)
      setRejectReason('')
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '驳回失败')
    } finally {
      setBusyId(null)
    }
  }

  const openEditDialog = (item: GalleryItemDTO) => {
    const resolvedTarget: GalleryAssetTarget =
      item.assetTarget === 'costume' || item.assetTarget === 'pose' ? item.assetTarget : 'gallery'
    setEditTarget(item)
    setEditAssetTarget(resolvedTarget)
    setEditTitle(item.title)
    setEditPromptText(item.promptText)
    setEditCreationKind(item.creationKind)
    const fallbackCat = getDefaultCategoryForTarget(resolvedTarget)
    const resolvedCat =
      resolvedTarget === 'gallery'
        ? (GALLERY_CATEGORIES as readonly string[]).includes(item.category)
          ? item.category
          : fallbackCat
        : (item.category || '').trim() || fallbackCat
    setEditCategory(resolvedCat)
    setEditProfileName(item.profileName || '')
    setEditAspectRatio(item.aspectRatio)
    setEditFeatured(item.isFeatured)
    setEditNsfw(Boolean(item.isNsfw))
    setEditStatus(item.status)
    setEditInferWithOriginal(Boolean(item.promptText?.trim()))
    setEditInferring(false)
  }

  const handleInferEditPrompt = async () => {
    if (!editTarget || editInferring) return
    setEditInferring(true)
    try {
      const res = await inferAdminGalleryPromptApi(editTarget.id, {
        includeOriginalPrompt: editInferWithOriginal,
        currentPrompt: editPromptText,
      })
      setEditPromptText(res.prompt)
      toast.success(
        `AI 已${editInferWithOriginal && editPromptText.trim() ? '结合原提示词' : '纯看图'}生成新提示词${res.visionModel ? `（${res.visionModel}）` : ''}，确认无误后点击保存`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI 看图重推提示词失败')
    } finally {
      setEditInferring(false)
    }
  }

  const handleSaveEdit = async () => {
    if (!editTarget || editSaving) return
    setEditSaving(true)
    try {
      await updateAdminGalleryItemApi(editTarget.id, {
        title: editTitle.trim(),
        assetTarget: editAssetTarget,
        ...(editTarget.sourceType !== 'user_recipe'
          ? {
              creationKind: editCreationKind,
              promptText: editPromptText.trim(),
            }
          : {}),
        category: editCategory,
        profileName: editProfileName.trim() || null,
        aspectRatio: editAspectRatio,
        isFeatured: editFeatured,
        isNsfw: editNsfw,
        status: editStatus,
      })
      invalidateExternalGalleryCaches()
      toast.success('作品信息已保存')
      setEditTarget(null)
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setEditSaving(false)
    }
  }

  const handleParsePost = async () => {
    const clean = xUrlInput.trim()
    if (!clean) {
      toast.error('请先粘贴 X 推文或 Linux.do 帖子链接')
      return
    }
    if (/linux\.do/i.test(clean)) {
      setImportPlatform('linux_do')
    } else if (/x\.com|twitter\.com/i.test(clean)) {
      setImportPlatform('x')
    }
    setParsingX(true)
    try {
      const { preview } = await parseAdminExternalPostApi(clean)
      setParsedPreview(preview)
      setImportPlatform(preview.platform)
      setImportAuthorHandle(preview.authorHandle)
      setImportAuthorName(preview.authorName)
      setImportAuthorAvatar(preview.authorAvatar ?? null)
      setImportTitle(preview.suggestedTitle)
      setImportAspectRatio(preview.suggestedAspectRatio)
      setImportImageBase64('')
      setImportRefImages([])
      setImportCreationKind('t2i')

      // 检测是否属于「提示词在评论区回复中」的帖子：不要把引导正文误当成提示词填进去
      const promptInReplyHint =
        /see\s+reply|in\s+(?:the\s+)?repl(?:y|ies)|prompt\s*[↓⬇👇]|提示词见?(?:评论|回复|一楼|楼下)/iu.test(
          preview.rawText || ''
        )
      setImportReplyPromptNotice(promptInReplyHint)
      setImportPromptText(promptInReplyHint ? '' : preview.suggestedPrompt)

      // 绝不盲目把多图当参考图转绘：默认选第 1 张作候选成品图（若需转绘可手动点「设参考」或点「AI 智能看图拆解」）
      if (preview.images.length > 0) {
        setImportImageUrl(preview.images[0].url)
        setImportWidth(preview.images[0].width)
        setImportHeight(preview.images[0].height)
      } else {
        setImportImageUrl('')
        setImportWidth(undefined)
        setImportHeight(undefined)
      }
      if (preview.alreadyExists) {
        toast.warning('该条原帖已在画廊中，请确认是否重复')
      } else if (promptInReplyHint) {
        toast.warning('检测到提示词在作者评论区中：请把评论区提示词粘贴到下方，或直接用油猴脚本在 X 网页一键收录')
      } else {
        toast.success(`解析成功：检测到 ${preview.images.length} 张配图，可点击「AI 智能看图拆解」自动挑图提词`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '解析链接失败，请使用下方手动填写或本地上传')
    } finally {
      setParsingX(false)
    }
  }

  const handleToggleParsedRefImage = (img: { url: string; width?: number; height?: number }) => {
    const exists = importRefImages.some((r) => r.imageUrl === img.url)
    if (exists) {
      const next = importRefImages.filter((r) => r.imageUrl !== img.url)
      setImportRefImages(next)
      if (next.length === 0) setImportCreationKind('t2i')
      return
    }
    if (importRefImages.length >= 4) {
      toast.warning('单条作品最多添加 4 张参考原图')
      return
    }
    setImportRefImages([
      ...importRefImages,
      {
        id: `ref-${Date.now()}-${importRefImages.length}`,
        previewUrl: img.url,
        imageUrl: img.url,
        width: img.width,
        height: img.height,
        label: importRefImages.length === 0 ? '参考原图' : `参考图 ${importRefImages.length + 1}`,
      },
    ])
    setImportCreationKind('i2i_redraw')
  }

  const handleSwapResultAndFirstRef = () => {
    if (importRefImages.length === 0 || (!importImageUrl && !importImageBase64)) return
    const firstRef = importRefImages[0]
    const prevResultUrl = importImageUrl
    const prevResultB64 = importImageBase64
    const prevResultWidth = importWidth
    const prevResultHeight = importHeight

    setImportImageUrl(firstRef.imageUrl || '')
    setImportImageBase64(firstRef.imageBase64 || '')
    setImportWidth(firstRef.width)
    setImportHeight(firstRef.height)

    setImportRefImages((prev) => [
      {
        ...prev[0],
        previewUrl: prevResultB64 || prevResultUrl,
        imageUrl: prevResultB64 ? undefined : prevResultUrl,
        imageBase64: prevResultB64 || undefined,
        width: prevResultWidth,
        height: prevResultHeight,
      },
      ...prev.slice(1),
    ])
  }

  const handleResultLocalFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const dataUrl = await readFileAsDataUrl(file)
      setImportImageBase64(dataUrl)
      setImportImageUrl('')
      toast.success(`已选择本地成品图：${file.name}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取成品图失败')
    }
  }

  const handleRefLocalFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    const remaining = Math.max(0, 4 - importRefImages.length)
    if (remaining === 0) {
      toast.warning('最多添加 4 张参考原图')
      return
    }
    try {
      const added: DraftReferenceImage[] = []
      for (const file of files.slice(0, remaining)) {
        const dataUrl = await readFileAsDataUrl(file)
        added.push({
          id: `ref-local-${Date.now()}-${added.length}`,
          previewUrl: dataUrl,
          imageBase64: dataUrl,
          label: importRefImages.length + added.length === 0 ? '参考原图' : `参考图 ${importRefImages.length + added.length + 1}`,
        })
      }
      setImportRefImages((prev) => [...prev, ...added])
      setImportCreationKind('i2i_redraw')
      toast.success(`已添加 ${added.length} 张本地参考图`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '读取参考图失败')
    }
  }

  const handleAddRefUrl = () => {
    const url = refUrlInput.trim()
    if (!url.startsWith('https://')) {
      toast.error('请输入有效的 HTTPS 图片链接')
      return
    }
    if (importRefImages.length >= 4) {
      toast.warning('最多添加 4 张参考原图')
      return
    }
    setImportRefImages((prev) => [
      ...prev,
      {
        id: `ref-url-${Date.now()}`,
        previewUrl: url,
        imageUrl: url,
        label: prev.length === 0 ? '参考原图' : `参考图 ${prev.length + 1}`,
      },
    ])
    setRefUrlInput('')
    setImportCreationKind('i2i_redraw')
  }

  const handleImportPost = async () => {
    if (importingX) return
    if (!importImageUrl.trim() && !importImageBase64.trim()) {
      toast.error('请先选择成品图 HTTPS 地址或上传本地成品图')
      return
    }
    if (importCreationKind !== 'visual_ref' && !importPromptText.trim()) {
      toast.error('请填写作品提示词（无提示词请切换为「纯图参考」）')
      return
    }
    setImportingX(true)
    try {
      await importAdminExternalPostApi({
        platform: importPlatform,
        creationKind: importRefImages.length > 0 ? 'i2i_redraw' : importCreationKind,
        postUrl: parsedPreview?.postUrl || xUrlInput.trim() || undefined,
        externalId: parsedPreview?.externalId,
        authorHandle: importAuthorHandle.trim(),
        authorName: importAuthorName.trim(),
        authorAvatar: importAuthorAvatar,
        title: importTitle.trim(),
        promptText: importPromptText.trim(),
        imageUrl: importImageUrl.trim() || undefined,
        imageBase64: importImageBase64.trim() || undefined,
        width: importWidth,
        height: importHeight,
        referenceImages: importRefImages.map((r) => ({
          imageUrl: r.imageUrl,
          imageBase64: r.imageBase64,
          width: r.width,
          height: r.height,
          label: r.label.trim() || '参考原图',
        })),
        aspectRatio: importAspectRatio,
        category: importCategory,
        publishNow: importPublishNow,
        isFeatured: importFeatured,
      })
      toast.success(
        importPublishNow ? '已转存 R2 并直接上架至公共画廊' : '已转存 R2 并加入待审核队列'
      )
      setXUrlInput('')
      setParsedPreview(null)
      setImportImageUrl('')
      setImportImageBase64('')
      setImportRefImages([])
      setImportCreationKind('t2i')
      setImportTitle('')
      setImportPromptText('')
      await loadGallery()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败')
    } finally {
      setImportingX(false)
    }
  }

  const handleAiParseCurrentDraft = async () => {
    if (aiParsing) return
    const images: Array<{ url?: string; base64?: string; width?: number; height?: number; alt?: string }> = []
    if (parsedPreview && parsedPreview.images.length > 0) {
      for (const img of parsedPreview.images.slice(0, 6)) {
        images.push({ url: img.url, width: img.width, height: img.height, alt: img.alt })
      }
    } else {
      if (importImageBase64 || importImageUrl) {
        images.push({
          url: importImageBase64 ? undefined : importImageUrl,
          base64: importImageBase64 || undefined,
          width: importWidth,
          height: importHeight,
        })
      }
      for (const r of importRefImages) {
        images.push({
          url: r.imageUrl,
          base64: r.imageBase64,
          width: r.width,
          height: r.height,
        })
      }
    }

    if (images.length === 0) {
      toast.error('请先解析链接或添加至少一张图片，再使用 AI 智能拆解')
      return
    }

    setAiParsing(true)
    try {
      const { result } = await aiParseAdminGalleryPostApi({
        platform: importPlatform === 'linux_do' ? 'linux_do' : 'x',
        postUrl: parsedPreview?.postUrl || xUrlInput.trim(),
        authorHandle: importAuthorHandle.trim(),
        authorName: importAuthorName.trim(),
        title: importTitle.trim() || undefined,
        mainText: parsedPreview?.rawText || importPromptText.trim(),
        authorReplies: importReplyText.trim() ? [importReplyText.trim()] : undefined,
        parserRule: importParserRuleOverride.trim() || undefined,
        images,
      })
      if (!result.isValidArtPost || result.works.length === 0) {
        toast.warning(result.skipReason || 'AI 判定该帖不含可用提示词（若提示词在评论区，请粘贴到评论区文本框后再试）')
        return
      }
      const w = result.works[0]
      const resolvedKind: 't2i' | 'i2i_redraw' | 'visual_ref' =
        w.creationKind === 'i2i_redraw'
          ? 'i2i_redraw'
          : w.promptSource === 'ai_inferred' || w.promptSource === 'none' || !w.promptOriginal.trim()
            ? 'visual_ref'
            : 't2i'
      setImportCreationKind(resolvedKind)
      setImportTitle(w.title)
      setImportPromptText(w.promptOriginal)
      setImportCategory(w.category)
      if (w.aspectRatio) setImportAspectRatio(w.aspectRatio)

      const chosenResult = w.resultImageIndex !== null ? images[w.resultImageIndex] : undefined
      if (chosenResult) {
        setImportImageUrl(chosenResult.url || '')
        setImportImageBase64(chosenResult.base64 || '')
        setImportWidth(chosenResult.width)
        setImportHeight(chosenResult.height)
      }
      const nextRefs: DraftReferenceImage[] = []
      w.referenceImageIndices.forEach((idx, i) => {
        const item = images[idx]
        if (!item) return
        nextRefs.push({
          id: `ai-ref-${Date.now()}-${i}`,
          previewUrl: item.base64 || item.url || '',
          imageUrl: item.url,
          imageBase64: item.base64,
          width: item.width,
          height: item.height,
          label: i === 0 ? '参考原图' : `参考图 ${i + 1}`,
        })
      })
      setImportRefImages(nextRefs)
      toast.success(
        `AI 智能拆解完成（${
          resolvedKind === 'i2i_redraw'
            ? `参考图转绘 · ${nextRefs.length} 张原图`
            : resolvedKind === 'visual_ref'
              ? '纯图参考'
              : '文生图'
        }）`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'AI 智能拆解失败')
    } finally {
      setAiParsing(false)
    }
  }

  const handleSyncStaticSite = async (overrideUrl?: string) => {
    if (syncingStaticSite) return
    const url = (overrideUrl ?? staticSiteUrl).trim()
    if (!url.startsWith('https://')) {
      toast.error('请输入有效的公网 HTTPS 公开作品站或 JSON 数据源地址')
      return
    }
    if (overrideUrl) setStaticSiteUrl(url)
    setSyncingStaticSite(true)
    try {
      const { result } = await syncAdminStaticGallerySiteApi({
        siteUrl: url,
        limit: Number(staticSiteLimit) || 50,
        publishNow: staticSitePublishNow,
      })
      setStaticSyncReport(result)
      toast.success(
        `同步完成：共发现 ${result.totalFound} 条，本轮新增 ${result.created} 条，剩余 ${result.remaining} 条待同步`
      )
      await loadGallery()
      if (section === 'x_sources') await loadXSources()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '同步公开作品站失败')
    } finally {
      setSyncingStaticSite(false)
    }
  }

  const handleDrainStaticSites = async (sites: Array<{ url: string; name: string }>) => {
    if (syncingStaticSite || sites.length === 0) return
    staticSyncAbortRef.current = false
    setSyncingStaticSite(true)
    const batchLimit = Math.min(50, Math.max(10, Number(staticSiteLimit) || 50))
    let totalCreated = 0
    let totalSkipped = 0
    let totalFailed = 0
    try {
      for (let sIdx = 0; sIdx < sites.length; sIdx += 1) {
        if (staticSyncAbortRef.current) break
        const site = sites[sIdx]
        setStaticSiteUrl(site.url)
        const excludeIds = new Set<string>()
        let guard = 0
        while (!staticSyncAbortRef.current && guard < 120) {
          guard += 1
          setStaticBatchProgress({
            siteIndex: sIdx + 1,
            siteTotal: sites.length,
            siteName: site.name,
            created: totalCreated,
            skipped: totalSkipped,
            failed: totalFailed,
            remaining: -1,
          })
          try {
            const { result } = await syncAdminStaticGallerySiteApi({
              siteUrl: site.url,
              limit: batchLimit,
              publishNow: staticSitePublishNow,
              excludeExternalIds: excludeIds.size > 0 ? Array.from(excludeIds) : undefined,
            })
            setStaticSyncReport(result)
            totalCreated += result.created
            totalFailed += result.failed
            let batchSkipped = 0
            for (const it of result.items) {
              if (it.status === 'skipped_duplicate') {
                batchSkipped += 1
                excludeIds.add(it.externalId)
              } else if (it.status === 'failed') {
                excludeIds.add(it.externalId)
              }
            }
            totalSkipped += batchSkipped
            setStaticBatchProgress({
              siteIndex: sIdx + 1,
              siteTotal: sites.length,
              siteName: site.name,
              created: totalCreated,
              skipped: totalSkipped,
              failed: totalFailed,
              remaining: result.remaining,
            })
            if (result.remaining <= 0 || result.items.length === 0) break
          } catch (err) {
            toast.error(
              `${site.name} 同步中断：${err instanceof Error ? err.message : '请求失败'}`
            )
            break
          }
        }
      }
      toast.success(
        `${staticSyncAbortRef.current ? '已手动停止' : '全量同步完成'}：累计新增 ${totalCreated} 条，重复跳过 ${totalSkipped} 条，失败 ${totalFailed} 条`
      )
      await loadGallery()
      if (section === 'x_sources') await loadXSources()
    } finally {
      staticSyncAbortRef.current = false
      setStaticBatchProgress(null)
      setSyncingStaticSite(false)
    }
  }

  const buildPersonalizedCollectorScript = async () => {
    const currentOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const [{ default: collectorScriptTemplate }, keyRes] = await Promise.all([
      import('../../../../scripts/castdeck-gallery-collector.user.js?raw'),
      fetchAdminCollectorKeyApi(),
    ])
    const version = collectorScriptTemplate.match(/@version\s+([^\s]+)/)?.[1] || '1.5.0'
    return {
      code: collectorScriptTemplate
        .replace(/__CASTDECK_ORIGIN__/g, currentOrigin)
        .replace(/__CASTDECK_INGEST_KEY__/g, keyRes.key || ''),
      key: keyRes.key || '',
      version,
    }
  }

  const handleDownloadCollectorScript = async () => {
    try {
      const { code, version } = await buildPersonalizedCollectorScript()
      const blob = new Blob([code], { type: 'application/javascript;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'castdeck-gallery-collector.user.js'
      a.click()
      URL.revokeObjectURL(url)
      setIngestKeyConfigured(true)
      toast.success(
        `已下载油猴脚本 v${version}（已自动内置当前站点地址与采集密钥，安装即用）`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '生成脚本失败')
    }
  }

  const handleCopyCollectorScript = async () => {
    try {
      const { code, version } = await buildPersonalizedCollectorScript()
      await navigator.clipboard.writeText(code)
      setIngestKeyConfigured(true)
      toast.success(
        `已复制油猴脚本 v${version} 源码（已内置站点地址与采集密钥）`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '复制脚本失败')
    }
  }

  const handleCopyCollectorKey = async () => {
    try {
      const { key } = await fetchAdminCollectorKeyApi()
      await navigator.clipboard.writeText(key)
      setIngestKeyConfigured(true)
      toast.success('已复制采集密钥（粘贴到油猴右下角 ⚙ CASTDECK 即可）')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '获取采集密钥失败')
    }
  }

  const handleRotateCollectorKey = async () => {
    try {
      const { key } = await rotateAdminCollectorKeyApi()
      await navigator.clipboard.writeText(key).catch(() => {})
      setIngestKeyConfigured(true)
      toast.success('已重置并复制新采集密钥（旧密钥已立即失效）')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重置采集密钥失败')
    }
  }

  const handleAddXSource = async () => {
    if (!newSourceHandle.trim() || creatingSource) return
    setCreatingSource(true)
    try {
      await createAdminXSyncSourceApi({
        platform: newSourcePlatform,
        handle: newSourceHandle.trim(),
        displayName: newSourceDisplayName.trim() || undefined,
        sourceUrl: newSourceUrl.trim() || undefined,
        parserRule: newSourceParserRule.trim() || undefined,
        autoPublish: newSourceAutoPublish,
        defaultNsfw: newSourceDefaultNsfw,
        note: newSourceNote.trim() || undefined,
      })
      toast.success('已添加创作者/来源规则')
      setNewSourceHandle('')
      setNewSourceDisplayName('')
      setNewSourceUrl('')
      setNewSourceParserRule('')
      setNewSourceAutoPublish(true)
      setNewSourceDefaultNsfw(false)
      setNewSourceNote('')
      await loadXSources()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '添加失败')
    } finally {
      setCreatingSource(false)
    }
  }

  const handleCopyGrokRoutinePrompt = async (includeSecret: boolean) => {
    const cleanOrigin = grokRoutineOrigin.trim().replace(/\/+$/, '') || 'https://你的公网域名'
    let authToken = '<你的_GALLERY_INGEST_KEY>'
    if (includeSecret) {
      try {
        const keyRes = await fetchAdminCollectorKeyApi()
        if (keyRes.key) {
          authToken = keyRes.key
          setIngestKeyConfigured(true)
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '获取采集密钥失败')
        return
      }
    }

    const promptDoc = [
      '# CASTDECK X 画廊自动采集与游标同步规范（Grok Bot Routine）',
      '',
      '你是一个对接 CASTDECK 公共画廊的定时采集 Agent。每次执行时严格按以下 5 步闭环完成采集与游标上报。',
      '',
      '## 1. 接口配置（所有请求均需携带此 Header）',
      `- \`SITE_ORIGIN\`: \`${cleanOrigin}\``,
      `- Header: \`Authorization: Bearer ${authToken}\``,
      '- Content-Type（POST 请求）: `application/json`',
      '',
      '## 2. 执行流程',
      '',
      '### Step 1：拉取启用中的 X 博主名单与双游标（严禁硬编码博主）',
      `- 请求：\`GET ${cleanOrigin}/api/gallery/sync-sources?platform=x&limit=15\``,
      '  （服务端已按「从未同步 / 最久未同步优先」排序；每次拉取 15 个来源，建议早晚各跑一轮自动轮转全部来源且避免单轮超时；单测某博主可改用 `?platform=x&handle=<username>`）',
      '- 响应字段说明（`items[]` 每项）：',
      '  - `handle`: 博主 X 用户名（不含 @）',
      '  - `lastTweetId`: **上界游标（since_id）**，已扫描过的最新推文 ID（可能为 null）',
      '  - `oldestTweetId`: **下界游标（until_id）**，已扫描过的最旧推文 ID（可能为 null）',
      '  - `backfillDone`: 是否已完成历史回填（boolean）',
      '  - `autoPublish`: 是否自动上架（boolean）',
      '',
      '### Step 2：按双游标规则检索推文（避免重复抓取浪费 X 额度）',
      '遍历 `items` 中的每位博主：',
      '- **日常追新模式（默认）**：',
      '  - 若 `lastTweetId` 不为空：仅抓 **`tweet_id > lastTweetId`** 的原创推文（即 `since_id = lastTweetId`）；',
      '  - 若 `lastTweetId` 为空（首次同步）：抓取最近 7 天内最多 15 条原创推文。',
      '- **历史回填模式（仅当用户明确要求“补历史/回填旧帖”且 `backfillDone !== true` 时）**：',
      '  - 仅抓 **`tweet_id < oldestTweetId`** 的更早原创推文（即 `until_id = oldestTweetId`）；若再无更早帖子，在 Step 5 上报 `backfillDone: true`。',
      '- **抓取时务必记录本轮实际扫描到的最大 ID（`scannedNewestId`）与最小 ID（`scannedOldestId`）**（包含被跳过的纯聊天/无提示词推文，以便推进游标不再重扫）。',
      '- **数据整理规则**：',
      '  - 跳过纯转发（retweet）以及明显的软件/聊天/报错截图。',
      '  - **不要跳过「只发高质量成品图、未附文字提示词」的帖子**——服务端视觉模型会自动识别真作品并按「纯图参考」收录（仅生成简短检索词供搜索，前台不展示反推词，也不做额外尺度/SFW 审查过滤）。',
      '  - **不要跳过「无图但包含完整可复用 AI 生图提示词」的纯文字帖子**——可将 `images` 设为 `[]`、`mainText` 放入完整提示词直接推送，服务端会自动校验并生成纯文字提示词卡（纯闲聊/转评/无完整提示词的水帖仍跳过）。',
      '  - **媒体**：仅保留 `type === "photo"` 的图片，按原帖附件顺序保留全部 `{ url, width, height }`（最多 10 张）；不要在采集端按模型筛图，由服务端按当前启用模型自动拆分。',
      '  - **优先补齐完整长推文，且不要丢弃补全文失败的带图帖**：无论主推 `mainText` 还是作者自回 `authorReplies`，凡是从列表/搜索拿到的文本接近 240–280 权重字符（中文约 120–140 字）或结尾断句/带 `…`，必须先按 `tweet_id` 单独拉取完整详情（`note_tweet`）；若补全文后仍为短预览，**只要帖子带有有效作品图（`images.length > 0`），仍应正常推送**（服务端会二次通过 fxtwitter 补全文，无词时自动按「纯图参考」收录并建检索词）；仅当无图且正文仍被截断残缺时才跳过。',
      '  - **提示词分字段传出（严禁把同一段提示词重复拼两遍）**：',
      '    - `mainText`：仅放主推正文完整原文（去掉末尾 `https://t.co/...` 短链）；',
      '    - `authorReplies`：作者在推文下方自回评论里的完整提示词原文数组（无则传 `[]`）；',
      '    - `quoteText`：仅当主推明确指向引用原帖作为提示词来源、且 `mainText` 与 `authorReplies` 均不含完整提示词时，才填入被引用原帖正文；否则传 `""`。',
      '',
      '### Step 3：批量前置查重',
      `- 请求：\`POST ${cleanOrigin}/api/gallery/check-existing\``,
      '- 请求体：`{ "externalIds": ["x:<tweetId1>", "x:<tweetId2>"] }`（单次最多 200 个）',
      '- 响应：`{ "existingIds": [...], "missingIds": [...] }` — 仅对 `missingIds` 中的推文执行 Step 4。',
      '',
      '### Step 4：推送精简 8 字段原始包入库（超时 90 秒，支持 2–3 条并发）',
      `- 请求：\`POST ${cleanOrigin}/api/gallery/ingest-raw\`（单帖请求超时请设为 **90 秒**，多图帖需视觉解析并转存 R2，耗时常为 30–60 秒；建议按 2–3 条并发推送，避免对同一推文重复并发）`,
      '- 请求体（严格遵循以下字段，不要附带 `mapping_notes / missing / gpt_image_urls / public_metrics` 等冗余字段）：',
      '```json',
      '{',
      '  "platform": "x",',
      '  "postUrl": "https://x.com/<handle>/status/<tweetId>",',
      '  "authorHandle": "<handle>",',
      '  "authorName": "<作者显示名>",',
      '  "mainText": "<主推正文完整原文>",',
      '  "authorReplies": ["<作者自回提示词完整原文，无则空数组>"],',
      '  "quoteText": "<仅当提示词在引用原帖且正文无完整词时填写，否则空字符串>",',
      '  "images": [',
      '    { "url": "https://pbs.twimg.com/media/...", "width": 1024, "height": 1536 }',
      '  ]',
      '}',
      '```',
      '- 响应与重试说明：',
      '  - `201` `status: "created"`：成功入库（`created` 为拆出的作品条数）；',
      '  - `200` `status: "skipped_duplicate"`：已存在跳过；',
      '  - `200` `status: "skipped_non_art"`：服务端判定无可用提示词跳过；',
      '  - `502 / 503 / 504` 或网络超时：间隔 3 秒重试 1 次（接口按 `externalId` 幂等去重，重试不会重复入库）；其他 `4xx / 5xx` 或重试仍失败则记录错误信息并继续处理下一条。',
      '',
      '### Step 5：必须上报游标 Checkpoint（形成闭环！）',
      '每处理完一位博主（**无论本轮入库 0 条还是多条，也无论是否遇到报错**），必须调用一次：',
      `- 请求：\`POST ${cleanOrigin}/api/gallery/sync-sources/checkpoint\``,
      '- 请求体：',
      '```json',
      '{',
      '  "platform": "x",',
      '  "handle": "<handle>",',
      '  "newestTweetId": "<本轮扫描到的最大纯数字 tweetId，未扫到新帖可省略>",',
      '  "oldestTweetId": "<本轮扫描到的最小纯数字 tweetId，未扫到可省略>",',
      '  "backfillDone": false,',
      '  "error": ""',
      '}',
      '```',
      '- 服务端会自动按 `max(lastTweetId, newestTweetId)` 与 `min(oldestTweetId, oldestTweetId)` 单调扩张已覆盖区间，绝不会回退游标，并返回更新后的 `source`。',
      '',
      '## 3. 执行完毕汇报格式',
      '按博主逐行简洁汇报：博主 `@handle`、扫描区间 `[oldest, newest]`、新增入库数、重复跳过数、无提示词跳过数、Checkpoint 新游标以及任何报错。',
    ].join('\n')

    try {
      await navigator.clipboard.writeText(promptDoc)
      toast.success(
        includeSecret
          ? '已复制 Grok Bot 定时指令（含采集密钥），直接粘进 Grok Bot 创建每日 Routine 即可'
          : '已复制 Grok Bot 定时指令模板（不含密钥）'
      )
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限')
    }
  }

  const webhookExample = JSON.stringify(
    {
      platform: 'x',
      postUrl: 'https://x.com/example_creator/status/1900000000000000000',
      authorHandle: 'example_creator',
      authorName: 'Example Creator',
      mainText: '主推正文原文（或留空由服务端自动补全）',
      authorReplies: ['作者评论区一楼自回的完整提示词（可选）'],
      images: [{ url: 'https://pbs.twimg.com/media/EXAMPLE.jpg' }],
    },
    null,
    2
  )

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="SECTION 03 // GALLERY MODERATION & IMPORT"
        title="画廊审核与导入"
        description="审核用户投稿、管理已上架作品、导入外部精选内容并治理画廊评论。"
      />

      {/* 二级分区切换 */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <Button
          type="button"
          variant={section === 'moderation' ? 'default' : 'outline'}
          className={ADMIN_BTN_CLS}
          onClick={() => setSection('moderation')}
        >
          <span>作品审核与管理</span>
          {stats && stats.pending > 0 && (
            <span className="ml-1.5 bg-red-600 px-1.5 py-0.5 font-mono text-xs font-bold text-white">
              {stats.pending}
            </span>
          )}
        </Button>
        <Button
          type="button"
          variant={section === 'import_x' ? 'default' : 'outline'}
          className={ADMIN_BTN_CLS}
          onClick={() => setSection('import_x')}
        >
          <ImportIcon className="size-3.5" />
          <span>外部作品导入</span>
        </Button>
        <Button
          type="button"
          variant={section === 'x_sources' ? 'default' : 'outline'}
          className={ADMIN_BTN_CLS}
          onClick={() => setSection('x_sources')}
        >
          <span>采集工具 & 来源管理</span>
        </Button>
        <Button
          type="button"
          variant={section === 'comments' ? 'default' : 'outline'}
          className={ADMIN_BTN_CLS}
          onClick={() => setSection('comments')}
        >
          <MessageSquareIcon className="size-3.5" />
          <span>评论治理</span>
        </Button>
      </div>

      {/* KPI 总览条 */}
      {stats && (
        <div className="grid grid-cols-2 border-t border-l border-zinc-200 dark:border-zinc-800 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: '画廊总数', value: stats.total },
            { label: '待审核', value: stats.pending, highlight: stats.pending > 0 },
            { label: '已上架公开', value: stats.published },
            { label: 'X 精选', value: stats.xSync },
            { label: 'Linux.do', value: stats.linuxDo ?? 0 },
            { label: '参考图转绘', value: stats.i2iRedraw ?? 0 },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="border-r border-b border-zinc-200 p-3 dark:border-zinc-800"
            >
              <div className="text-xs text-zinc-500 dark:text-zinc-400">{kpi.label}</div>
              <div
                className={cn(
                  'mt-1 font-mono text-xl font-bold tabular-nums',
                  kpi.highlight && 'text-red-600 dark:text-red-400'
                )}
              >
                {kpi.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ==================== 子区 1：审核与作品管理 ==================== */}
      {section === 'moderation' && (
        <div ref={moderationTopRef} className="space-y-4">
          {nsfwScanStatus && (
            <div className="space-y-2 border border-border bg-muted/25 px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <ShieldAlertIcon className="size-3.5 text-rose-600 dark:text-rose-400" />
                    <span>AI 视觉审计（NSFW + 服装/姿势分流）</span>
                  </span>
                  <span className="font-mono text-muted-foreground tabular-nums">
                    已审 {nsfwScanStatus.scannedCount} / {nsfwScanStatus.totalPublished}（
                    {nsfwScanStatus.totalPublished > 0
                      ? Math.round((nsfwScanStatus.scannedCount / nsfwScanStatus.totalPublished) * 100)
                      : 100}
                    %）· 待扫 {nsfwScanStatus.pendingCount} · NSFW {nsfwScanStatus.nsfwCount}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input
                    value={scanAuthorInput}
                    onChange={(e) => setScanAuthorInput(e.target.value)}
                    disabled={nsfwScanning}
                    placeholder="定向作者如 rexxarbpk"
                    className={cn(ADMIN_TEXT_INPUT_CLS, 'h-7 w-40 text-xs')}
                  />
                  {nsfwScanning ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={cn(ADMIN_BTN_SM_CLS, 'border-rose-500/50 text-rose-700 dark:text-rose-300')}
                      onClick={() => {
                        nsfwScanAbortRef.current = true
                      }}
                    >
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                      <span>停止扫描</span>
                    </Button>
                  ) : scanAuthorInput.trim() ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={ADMIN_BTN_SM_CLS}
                      onClick={() => void handleRunNsfwVisionScan(100, scanAuthorInput.trim())}
                    >
                      <SparklesIcon className="size-3.5" />
                      <span>复核该作者画廊</span>
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={nsfwScanStatus.pendingCount === 0}
                        className={ADMIN_BTN_SM_CLS}
                        onClick={() => void handleRunNsfwVisionScan(5)}
                      >
                        <SparklesIcon className="size-3.5" />
                        <span>快扫热门 30 张</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={nsfwScanStatus.pendingCount === 0}
                        className={ADMIN_BTN_SM_CLS}
                        onClick={() => void handleRunNsfwVisionScan(500)}
                      >
                        <span>持续自动扫描</span>
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {nsfwScanSummary && (
                <div className="space-y-1 border-t border-border/70 pt-1.5 text-xs text-muted-foreground">
                  <div className="font-mono">
                    本轮已扫 {nsfwScanSummary.scanned} 张 · 新标 NSFW {nsfwScanSummary.markedNsfw} 张 · 移入服装库{' '}
                    {nsfwScanSummary.movedToCostume} 张 · 移入姿势库 {nsfwScanSummary.movedToPose} 张
                    {nsfwScanSummary.visionModel ? `（${nsfwScanSummary.visionModel}）` : ''}
                  </div>
                  {nsfwScanSummary.moved.length > 0 && (
                    <div className="text-emerald-700 dark:text-emerald-300">
                      已迁入素材库：
                      {nsfwScanSummary.moved
                        .map(
                          (m) =>
                            `${m.title} → ${m.movedTo === 'costume' ? '服装库' : '姿势库'}${m.movedCategory ? `(${m.movedCategory})` : ''}`
                        )
                        .join('、')}
                    </div>
                  )}
                  {nsfwScanSummary.flagged.length > 0 && (
                    <div className="text-rose-700 dark:text-rose-300">
                      标为 NSFW：
                      {nsfwScanSummary.flagged
                        .map((f) => `${f.title}${f.reason ? `(${f.reason})` : ''}`)
                        .join('、')}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', '全部'],
                  ['pending', `待审核 (${stats?.pending ?? 0})`],
                  ['published', '已上架'],
                  ['rejected', '已驳回'],
                  ['hidden', '已下架'],
                ] as const
              ).map(([val, label]) => (
                <Button
                  key={val}
                  type="button"
                  variant={statusFilter === val ? 'default' : 'outline'}
                  className={ADMIN_BTN_SM_CLS}
                  onClick={() => {
                    setStatusFilter(val)
                    setOffset(0)
                    clearSelection()
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={assetTargetFilter}
                onValueChange={(v) => {
                  setAssetTargetFilter(v as 'all' | GalleryAssetTarget)
                  setOffset(0)
                  clearSelection()
                }}
              >
                <SelectTrigger className={cn(ADMIN_SELECT_CLS, 'w-32')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="all" className="text-xs">
                    全部去向
                  </SelectItem>
                  <SelectItem value="gallery" className="text-xs">
                    公共画廊
                  </SelectItem>
                  <SelectItem value="costume" className="text-xs">
                    服装库 ({stats?.costume ?? 0})
                  </SelectItem>
                  <SelectItem value="pose" className="text-xs">
                    姿势库 ({stats?.pose ?? 0})
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={sourceFilter}
                onValueChange={(v) => {
                  setSourceFilter(v as 'all' | GalleryItemSourceType)
                  setOffset(0)
                  clearSelection()
                }}
              >
                <SelectTrigger className={cn(ADMIN_SELECT_CLS, 'w-32')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="all" className="text-xs">
                    全部来源
                  </SelectItem>
                  <SelectItem value="x_sync" className="text-xs">
                    X 精选
                  </SelectItem>
                  <SelectItem value="linux_do" className="text-xs">
                    Linux.do
                  </SelectItem>
                  <SelectItem value="user_t2i" className="text-xs">
                    站内自由创作
                  </SelectItem>
                  <SelectItem value="user_recipe" className="text-xs">
                    站内配方
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={kindFilter}
                onValueChange={(v) => {
                  setKindFilter(v as 'all' | GalleryCreationKind)
                  setOffset(0)
                  clearSelection()
                }}
              >
                <SelectTrigger className={cn(ADMIN_SELECT_CLS, 'w-32')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="all" className="text-xs">
                    全部范式
                  </SelectItem>
                  <SelectItem value="t2i" className="text-xs">
                    文生图
                  </SelectItem>
                  <SelectItem value="i2i_redraw" className="text-xs">
                    参考图转绘
                  </SelectItem>
                  <SelectItem value="visual_ref" className="text-xs">
                    纯图参考
                  </SelectItem>
                  <SelectItem value="recipe" className="text-xs">
                    角色配方
                  </SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={nsfwFilter}
                onValueChange={(v) => {
                  setNsfwFilter(v as 'all' | 'sfw' | 'nsfw')
                  setOffset(0)
                  clearSelection()
                }}
              >
                <SelectTrigger className={cn(ADMIN_SELECT_CLS, 'w-32')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="all" className="text-xs">
                    全部尺度
                  </SelectItem>
                  <SelectItem value="sfw" className="text-xs">
                    仅 SFW
                  </SelectItem>
                  <SelectItem value="nsfw" className="text-xs">
                    仅 NSFW ({stats?.nsfw ?? 0})
                  </SelectItem>
                </SelectContent>
              </Select>

              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  setSearchQuery(searchInput.trim())
                  setOffset(0)
                  clearSelection()
                }}
                className="flex items-center gap-1"
              >
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-zinc-500 dark:text-zinc-400" />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="搜索标题 / 提示词 / 作者…"
                    className={cn(ADMIN_TEXT_INPUT_CLS, 'w-52 pl-8')}
                  />
                </div>
                <Button type="submit" variant="outline" className={ADMIN_BTN_CLS}>
                  查询
                </Button>
              </form>
            </div>
          </div>

          {(items.length > 0 || selectedIds.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex cursor-pointer items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    className="size-3.5 accent-zinc-950 dark:accent-white"
                  />
                  <span>
                    全选当前页（{items.length} 条 / 共 {total} 条）
                  </span>
                </label>
                {selectedIds.length > 0 && (
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-zinc-950 dark:text-zinc-50">
                      已选 {selectedIds.length} 条
                    </span>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="cursor-pointer text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
                    >
                      清空已选
                    </button>
                  </div>
                )}
              </div>

              {selectedIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    disabled={batchBusy}
                    className={ADMIN_BTN_SM_CLS}
                    onClick={openBatchEditDialog}
                  >
                    <PencilIcon className="size-3.5" />
                    <span>批量编辑</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={batchBusy}
                    className={cn(ADMIN_BTN_SM_CLS, 'bg-emerald-700 text-white hover:bg-emerald-800')}
                    onClick={() =>
                      onConfirm({
                        title: `确认批量通过上架 ${selectedIds.length} 条作品？`,
                        description: `即将把已勾选的 ${selectedIds.length} 条作品全部设为公开发布状态并立即展示在前台画廊。`,
                        confirmLabel: '确认批量上架',
                        run: () => handleBatchAction('publish', '已批量通过上架'),
                      })
                    }
                  >
                    <CheckCircle2Icon className="size-3.5" />
                    <span>批量通过上架</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={batchBusy}
                    className={ADMIN_BTN_SM_CLS}
                    onClick={() =>
                      onConfirm({
                        title: `确认批量下架 ${selectedIds.length} 条作品？`,
                        description: `即将把已勾选的 ${selectedIds.length} 条作品从前台画廊隐藏，后续可随时重新上架。`,
                        confirmLabel: '确认批量下架',
                        destructive: true,
                        run: () => handleBatchAction('hide', '已批量下架'),
                      })
                    }
                  >
                    <EyeOffIcon className="size-3.5" />
                    <span>批量下架</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={batchBusy}
                    className={ADMIN_BTN_SM_CLS}
                    onClick={() => void handleBatchAction('feature', '已批量设为精选')}
                  >
                    <StarIcon className="size-3.5" />
                    <span>批量精选</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={batchBusy}
                    className={cn(ADMIN_BTN_SM_CLS, 'border-rose-500/40 text-rose-700 hover:bg-rose-500/10 dark:text-rose-300')}
                    onClick={() => void handleBatchAction('mark_nsfw', '已批量标记 NSFW')}
                  >
                    <ShieldAlertIcon className="size-3.5" />
                    <span>标为 NSFW</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={batchBusy}
                    className={ADMIN_BTN_SM_CLS}
                    onClick={() => void handleBatchAction('unmark_nsfw', '已批量取消 NSFW 标记')}
                  >
                    <span>取消 NSFW</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={batchBusy}
                    className={cn(ADMIN_BTN_SM_CLS, 'text-red-600 hover:bg-red-600/10 dark:text-red-400')}
                    onClick={() =>
                      onConfirm({
                        title: '批量删除画廊作品',
                        description: `确定永久删除已勾选的 ${selectedIds.length} 条作品及其 R2 图片吗？此操作不可恢复。`,
                        confirmLabel: '确认批量删除',
                        destructive: true,
                        run: async () => {
                          await handleBatchAction('delete', '已批量删除')
                        },
                      })
                    }
                  >
                    <Trash2Icon className="size-3.5" />
                    <span>批量删除</span>
                  </Button>
                </div>
              )}
            </div>
          )}

          {items.length === 0 ? (
            <div className="border border-zinc-200 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
              当前筛选条件下暂无画廊记录（共 {total} 条）
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800">
              {items.map((item) => {
                const busy = busyId === item.id
                const checked = selectedIds.includes(item.id)
                return (
                  <div
                    key={item.id}
                    className={cn(
                      'flex flex-col gap-3 p-3 sm:flex-row sm:items-start',
                      checked && 'bg-zinc-50 dark:bg-zinc-900/60'
                    )}
                  >
                    <div className="flex shrink-0 items-start gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={`选择作品 ${item.title || item.id}`}
                        checked={checked}
                        onChange={() => toggleSelectOne(item)}
                        className="mt-1 size-4 cursor-pointer accent-zinc-950 dark:accent-white"
                      />
                      <a
                        href={item.imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block h-28 w-24 shrink-0 overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900"
                      >
                        <img
                          src={item.thumbUrl || item.imageUrl}
                          alt={item.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </a>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'border px-1.5 py-0.5 font-mono text-xs font-bold',
                            item.status === 'pending'
                              ? 'border-amber-600 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                              : item.status === 'published'
                                ? 'border-emerald-700 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                : item.status === 'rejected'
                                  ? 'border-red-600 bg-red-500/10 text-red-700 dark:text-red-400'
                                  : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400'
                          )}
                        >
                          {STATUS_LABELS[item.status]}
                        </span>
                        {item.assetTarget === 'costume' || item.assetTarget === 'pose' ? (
                          <span className="border border-sky-700 bg-sky-500/10 px-1.5 py-0.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
                            {ASSET_TARGET_LABELS[item.assetTarget]}
                          </span>
                        ) : null}
                        {item.sourcePlatform === 'x' || item.sourcePlatform === 'linux_do' ? (
                          <span className="inline-flex items-center justify-center border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5">
                            <SourcePlatformLogo platform={item.sourcePlatform} />
                          </span>
                        ) : (
                          <span className="border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 font-mono text-xs">
                            {SOURCE_LABELS[item.sourceType] ?? item.sourceType}
                          </span>
                        )}
                        <span className="border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {KIND_LABELS[item.creationKind] ?? '文生图'}
                          {item.referenceImages?.length > 0 ? ` · ${item.referenceImages.length}图` : ''}
                        </span>
                        <span className="border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                          {item.category || '时尚写真'}
                        </span>
                        <span className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {item.aspectRatio} · {formatAdminBytes(item.imageBytes)}
                        </span>
                        {item.isFeatured && (
                          <span className="bg-amber-400 px-1.5 py-0.5 text-xs font-bold text-zinc-950">
                            精选
                          </span>
                        )}
                        {item.isNsfw && (
                          <span className="bg-rose-600 px-1.5 py-0.5 font-mono text-xs font-bold text-white">
                            NSFW
                          </span>
                        )}
                      </div>

                      <div className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
                        {item.title || '未命名作品'}
                      </div>

                      {(() => {
                        const author = formatAuthorMeta(item.authorName, item.xAuthorHandle)
                        const sourceUrl = item.externalUrl || item.xTweetUrl
                        return (
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="inline-flex items-center gap-1.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 py-0.5 pr-2 pl-1 text-zinc-950 dark:text-zinc-50">
                              {item.xAuthorAvatar ? (
                                <img
                                  src={item.xAuthorAvatar}
                                  alt={author.primary}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  className="size-4 object-cover"
                                />
                              ) : (
                                <span className="flex size-4 items-center justify-center bg-zinc-900 font-mono text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
                                  {author.initial}
                                </span>
                              )}
                              <span className="font-semibold">{author.primary}</span>
                              {author.secondary && (
                                <span className="font-mono text-zinc-500 dark:text-zinc-400">
                                  {author.secondary}
                                </span>
                              )}
                            </span>
                            {sourceUrl && (
                              <a
                                href={sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-zinc-800 dark:text-zinc-200 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
                              >
                                <span>查看原帖</span>
                                <ExternalLinkIcon className="size-3" />
                              </a>
                            )}
                            <span className="font-mono">同款 {item.remixCount}</span>
                            <span className="font-mono">{formatAdminDateTime(item.createdAt)}</span>
                          </div>
                        )
                      })()}

                      {item.promptText && (
                        <p className="line-clamp-2 border-l-2 border-zinc-200 dark:border-zinc-800 pl-2 font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {item.promptSource === 'ai_inferred' && (
                            <span className="mr-1.5 inline-block border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-1 py-0.5 text-xs font-sans font-semibold text-zinc-800 dark:text-zinc-200">
                              仅搜索索引
                            </span>
                          )}
                          {item.promptText}
                        </p>
                      )}

                      {item.reviewNote && (
                        <p className="text-xs text-red-600 dark:text-red-400">
                          审核备注：{item.reviewNote}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:flex-col sm:items-end">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.status !== 'published' && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            className={cn(ADMIN_BTN_SM_CLS, 'bg-emerald-700 text-white hover:bg-emerald-800')}
                            onClick={() =>
                              void handleQuickPatch(
                                item,
                                { status: 'published', reviewNote: '' },
                                '已审核通过并上架公共画廊'
                              )
                            }
                          >
                            <CheckCircle2Icon className="size-3.5" />
                            <span>通过上架</span>
                          </Button>
                        )}
                        {item.status === 'pending' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            className={cn(ADMIN_BTN_SM_CLS, 'border-red-600/50 text-red-600')}
                            onClick={() => {
                              setRejectTarget(item)
                              setRejectReason('')
                            }}
                          >
                            <XCircleIcon className="size-3.5" />
                            <span>驳回</span>
                          </Button>
                        )}
                        {item.status === 'published' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            className={ADMIN_BTN_SM_CLS}
                            onClick={() =>
                              void handleQuickPatch(item, { status: 'hidden' }, '已下架该作品')
                            }
                          >
                            <EyeOffIcon className="size-3.5" />
                            <span>下架</span>
                          </Button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() =>
                            void handleQuickPatch(
                              item,
                              { isFeatured: !item.isFeatured },
                              item.isFeatured ? '已取消精选' : '已设为精选推荐'
                            )
                          }
                        >
                          <StarIcon
                            className={cn('size-3.5', item.isFeatured && 'fill-amber-400 text-amber-500')}
                          />
                          <span>{item.isFeatured ? '取消精选' : '精选'}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          className={cn(
                            ADMIN_BTN_SM_CLS,
                            item.isNsfw && 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          )}
                          onClick={() =>
                            void handleQuickPatch(
                              item,
                              { isNsfw: !item.isNsfw },
                              item.isNsfw ? '已取消 NSFW 标记' : '已标记为 NSFW（SFW 模式下隐藏）'
                            )
                          }
                        >
                          <ShieldAlertIcon className="size-3.5" />
                          <span>{item.isNsfw ? '取消 NSFW' : '标 NSFW'}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() => openEditDialog(item)}
                        >
                          <PencilIcon className="size-3.5" />
                          <span>编辑</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          aria-label={`删除画廊作品「${item.title || item.id}」`}
                          title="删除画廊作品"
                          className={cn(ADMIN_BTN_SM_CLS, 'text-red-600 hover:bg-red-600/10 dark:text-red-400')}
                          onClick={() =>
                            onConfirm({
                              title: '删除画廊作品',
                              description: `确定永久删除「${item.title || item.id}」及其公共画廊图片吗？此操作不可恢复。`,
                              confirmLabel: '确认删除',
                              destructive: true,
                              run: async () => {
                                await deleteAdminGalleryItemApi(item.id)
                                setSelectedIds((prev) => prev.filter((id) => id !== item.id))
                                setSelectedItemsById((prev) => {
                                  if (!prev[item.id]) return prev
                                  const next = { ...prev }
                                  delete next[item.id]
                                  return next
                                })
                                toast.success('已删除画廊作品')
                                await loadGallery()
                              },
                            })
                          }
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          <AdminPagination
            offset={offset}
            limit={GALLERY_PAGE_LIMIT}
            total={total}
            loading={loadingGallery}
            unitLabel="条"
            alwaysShowSummary
            onPageChange={(nextOffset) => {
              setOffset(nextOffset)
              moderationTopRef.current?.scrollIntoView({
                behavior: prefersReducedMotionNow() ? 'auto' : 'smooth',
                block: 'start',
              })
            }}
          />
        </div>
      )}

      {/* ==================== 子区 2：外部作品导入（文生图 & 参考图转绘） ==================== */}
      {section === 'import_x' && (
        <div className="space-y-4 border border-zinc-200 dark:border-zinc-800 p-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold">外部作品导入（支持文生图 / 参考图转绘 / 纯图参考）</h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              支持粘贴常见外部社区链接自动提取正文与配图，或直接通过「上传本地图片 / 外链图片」录入任意外部站点的优秀作品；所有成品图与参考原图均自动转存至本站 R2。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={xUrlInput}
              onChange={(e) => {
                const next = e.target.value
                setXUrlInput(next)
                if (/linux\.do/i.test(next)) setImportPlatform('linux_do')
                else if (/x\.com|twitter\.com/i.test(next)) setImportPlatform('x')
                else if (/^https?:\/\//i.test(next)) setImportPlatform('editorial')
              }}
              placeholder="粘贴外部原帖/作品链接（可选，支持自动识别常见站点）"
              className={cn(ADMIN_INPUT_CLS, 'min-w-[260px] flex-1')}
            />
            <Button
              type="button"
              disabled={parsingX}
              className={ADMIN_BTN_CLS}
              onClick={() => void handleParsePost()}
            >
              {parsingX ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <ImportIcon className="size-3.5" />
              )}
              <span>尝试解析链接</span>
            </Button>
          </div>

          {/* 来源平台 & 范式切换 */}
          <div className="flex flex-wrap items-center gap-4 border-t border-zinc-200 dark:border-zinc-800 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">来源平台：</span>
              {(
                [
                  ['x', 'X'],
                  ['linux_do', 'Linux.do'],
                  ['editorial', '其他外部站点'],
                ] as const
              ).map(([plat, label]) => (
                <Button
                  key={plat}
                  type="button"
                  variant={importPlatform === plat ? 'default' : 'outline'}
                  className={ADMIN_BTN_SM_CLS}
                  onClick={() => setImportPlatform(plat)}
                >
                  {label}
                </Button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">创作范式：</span>
              {(
                [
                  ['t2i', '纯文生图'],
                  ['i2i_redraw', '参考图 + 转绘提示词'],
                  ['visual_ref', '纯图参考'],
                ] as const
              ).map(([kind, label]) => (
                <Button
                  key={kind}
                  type="button"
                  variant={importCreationKind === kind ? 'default' : 'outline'}
                  className={ADMIN_BTN_SM_CLS}
                  onClick={() => setImportCreationKind(kind)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          {parsedPreview && parsedPreview.images.length > 0 && (
            <div className="space-y-2 border-t border-zinc-200 dark:border-zinc-800 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold">
                  检测到 {parsedPreview.images.length} 张配图：请点选「成品图」及可选的「参考原图」
                </div>
                {importRefImages.length > 0 && (importImageUrl || importImageBase64) && (
                  <Button
                    type="button"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={handleSwapResultAndFirstRef}
                  >
                    <ArrowLeftRightIcon className="size-3" />
                    <span>互换参考原图与成品图</span>
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-2.5">
                {parsedPreview.images.map((img, idx) => {
                  const isResult = !importImageBase64 && importImageUrl === img.url
                  const isRef = importRefImages.some((r) => r.imageUrl === img.url)
                  return (
                    <div
                      key={`${img.url}-${idx}`}
                      className={cn(
                        'flex w-32 flex-col border bg-zinc-50 dark:bg-zinc-900/70 p-1.5',
                        isResult
                          ? 'border-zinc-950 ring-1 ring-zinc-950 dark:border-white dark:ring-white'
                          : isRef
                            ? 'border-emerald-600 ring-1 ring-emerald-600'
                            : 'border-zinc-200 dark:border-zinc-800'
                      )}
                    >
                      <div className="relative h-28 w-full overflow-hidden bg-zinc-100 dark:bg-zinc-900">
                        <img
                          src={img.url}
                          alt={img.alt || `配图 ${idx + 1}`}
                          className="h-full w-full object-cover"
                        />
                        {isResult && (
                          <span className="absolute top-1 left-1 bg-zinc-950 px-1.5 py-0.5 font-mono text-xs font-bold text-white">
                            成品图
                          </span>
                        )}
                        {isRef && (
                          <span className="absolute right-1 bottom-1 bg-emerald-700 px-1.5 py-0.5 font-mono text-xs font-bold text-white">
                            参考原图
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setImportImageBase64('')
                            setImportImageUrl(img.url)
                            setImportWidth(img.width)
                            setImportHeight(img.height)
                          }}
                          className={cn(
                            'cursor-pointer border py-1 text-xs font-medium',
                            isResult
                              ? 'border-zinc-950 bg-zinc-950 text-white dark:border-white dark:bg-white dark:text-zinc-950'
                              : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          )}
                        >
                          设成品
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleParsedRefImage(img)}
                          className={cn(
                            'cursor-pointer border py-1 text-xs font-medium',
                            isRef
                              ? 'border-emerald-700 bg-emerald-700 text-white'
                              : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                          )}
                        >
                          {isRef ? '取消参考' : '设参考'}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* 成品图 & 参考原图区（支持 HTTPS URL 或本地上传） */}
          <div className="grid gap-4 border-t border-zinc-200 dark:border-zinc-800 pt-4 lg:grid-cols-2">
            <div className="space-y-2 border border-zinc-200 dark:border-zinc-800 p-3">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-bold">成品图（必填 · 支持外链或本地上传）</Label>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={resultFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => void handleResultLocalFile(e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={() => resultFileInputRef.current?.click()}
                  >
                    <UploadIcon className="size-3" />
                    <span>上传本地成品图</span>
                  </Button>
                </div>
              </div>

              <Input
                value={importImageUrl}
                onChange={(e) => {
                  setImportImageUrl(e.target.value)
                  if (e.target.value.trim()) setImportImageBase64('')
                }}
                placeholder="https://... （或点击右上角上传本地图片）"
                className={ADMIN_INPUT_CLS}
              />

              {(importImageBase64 || importImageUrl) && (
                <div className="flex items-center gap-3 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-2">
                  <img
                    src={importImageBase64 || importImageUrl}
                    alt="成品图预览"
                    className="h-20 w-16 shrink-0 border border-zinc-200 dark:border-zinc-800 object-cover"
                  />
                  <div className="min-w-0 flex-1 space-y-1 text-xs">
                    <div className="font-semibold">
                      {importImageBase64 ? '已选本地成品图（Base64 待转存 R2）' : '已填外链成品图（入库时转存 R2）'}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setImportImageUrl('')
                        setImportImageBase64('')
                      }}
                      className="cursor-pointer text-xs text-red-600 underline dark:text-red-400"
                    >
                      清空成品图
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 border border-zinc-200 dark:border-zinc-800 p-3">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-bold">
                  参考原图（参考图转绘时添加，0~4 张）
                </Label>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={refFileInputRef}
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => void handleRefLocalFiles(e)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={() => refFileInputRef.current?.click()}
                  >
                    <ImagePlusIcon className="size-3" />
                    <span>上传参考图</span>
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <Input
                  value={refUrlInput}
                  onChange={(e) => setRefUrlInput(e.target.value)}
                  placeholder="粘贴参考原图 HTTPS 链接后点添加…"
                  className={cn(ADMIN_INPUT_CLS, 'flex-1')}
                />
                <Button
                  type="button"
                  variant="outline"
                  className={ADMIN_BTN_CLS}
                  onClick={handleAddRefUrl}
                >
                  添加
                </Button>
              </div>

              {importRefImages.length === 0 ? (
                <div className="border border-dashed border-zinc-200 dark:border-zinc-800 p-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
                  未添加参考原图（留空即作为「纯文生图」入库；添加参考原图后自动启用「参考图转绘」与画廊光学拉帘对比）
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {importRefImages.map((ref, idx) => (
                    <div
                      key={ref.id}
                      className="flex items-center gap-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-1.5"
                    >
                      <img
                        src={ref.previewUrl}
                        alt={ref.label}
                        className="h-14 w-12 shrink-0 border border-zinc-200 dark:border-zinc-800 object-cover"
                      />
                      <div className="space-y-1">
                        <Input
                          value={ref.label}
                          onChange={(e) =>
                            setImportRefImages((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, label: e.target.value } : item
                              )
                            )
                          }
                          className="h-7 w-24 rounded-none px-1.5 text-xs"
                        />
                        <div className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                          {ref.imageBase64 ? '本地上传' : '外链转存'}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="移除参考原图"
                        onClick={() =>
                          setImportRefImages((prev) => {
                            const next = prev.filter((_, i) => i !== idx)
                            if (next.length === 0) setImportCreationKind('t2i')
                            return next
                          })
                        }
                        className="cursor-pointer p-1 text-zinc-500 hover:text-red-600 dark:text-zinc-400 dark:hover:text-red-400"
                      >
                        <XIcon className="size-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="grid gap-3 border-t border-zinc-200 dark:border-zinc-800 pt-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">作品标题</Label>
              <Input
                value={importTitle}
                onChange={(e) => setImportTitle(e.target.value)}
                placeholder="简短醒目的中文标题"
                className={ADMIN_TEXT_INPUT_CLS}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                {importPlatform === 'linux_do' ? '原作者论坛用户名' : '原作者 @handle'}
              </Label>
              <Input
                value={importAuthorHandle}
                onChange={(e) => setImportAuthorHandle(e.target.value)}
                placeholder={importPlatform === 'linux_do' ? '例如：creator_id' : '例如：prompt_master'}
                className={ADMIN_INPUT_CLS}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">原作者昵称（前台署名展示）</Label>
              <Input
                value={importAuthorName}
                onChange={(e) => setImportAuthorName(e.target.value)}
                placeholder="展示署名"
                className={ADMIN_TEXT_INPUT_CLS}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-semibold">画廊分类</Label>
              <Select value={importCategory} onValueChange={setImportCategory}>
                <SelectTrigger className={ADMIN_SELECT_CLS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  {GALLERY_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat} className="text-xs">
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:col-span-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">推荐比例</Label>
                <Select
                  value={importAspectRatio}
                  onValueChange={(v) => setImportAspectRatio(v as StudioAspectRatio)}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    {(['3:4', '9:16', '1:1', '4:3', '16:9'] as const).map((r) => (
                      <SelectItem key={r} value={r} className="font-mono text-xs">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {importReplyPromptNotice && (
            <div className="border border-amber-600/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              检测到该帖提示词在<strong>作者评论区一楼回复</strong>中（X 公开接口仅返回主推，拿不到评论区）。请把作者一楼回复里的<strong>实际英文/中文提示词</strong>贴到下方，再点「AI 智能看图拆解」；或直接在 X 推文详情页点击油猴脚本的<strong>「收录」</strong>按钮（油猴会自动抓评论区）。
            </div>
          )}

          <div className="grid gap-3 border-t border-zinc-200 dark:border-zinc-800 pt-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs font-semibold">
                作者评论区实际提示词（仅当原帖提示词写在评论区一楼时粘贴此处）
              </Label>
              <Textarea
                rows={3}
                value={importReplyText}
                onChange={(e) => setImportReplyText(e.target.value)}
                placeholder="请粘贴博主一楼回复里的实际提示词正文（不是解析规则）…"
                className="rounded-none text-xs"
              />
            </div>
            <div className="flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">
                  临时 AI 解析补充说明（可选 · 留空按来源规则 / 通用拆解执行）
                </Label>
                <Input
                  value={importParserRuleOverride}
                  onChange={(e) => setImportParserRuleOverride(e.target.value)}
                  placeholder="一般留空即可；仅当该帖有特殊格式需求时补充自然语言说明…"
                  className={ADMIN_TEXT_INPUT_CLS}
                />
                {(() => {
                  const cleanAuthor = importAuthorHandle.replace(/^@+/, '').trim().toLowerCase()
                  const matched = cleanAuthor
                    ? xSources.find(
                        (s) =>
                          s.enabled &&
                          s.parserRule &&
                          s.handle.toLowerCase() === cleanAuthor &&
                          (s.platform === importPlatform || (importPlatform === 'editorial' && s.platform === 'x'))
                      )
                    : undefined
                  if (!matched) return null
                  return (
                    <div className="border-l-2 border-zinc-950/40 dark:border-zinc-100/40 bg-zinc-50 dark:bg-zinc-900/60 px-2 py-1 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-semibold text-zinc-950 dark:text-zinc-50">已自动命中来源规则（@{matched.handle}）：</span>
                      {matched.parserRule}
                    </div>
                  )
                })()}
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={aiParsing}
                className={cn(ADMIN_BTN_CLS, 'w-full border-zinc-950 font-bold dark:border-white')}
                onClick={() => void handleAiParseCurrentDraft()}
              >
                {aiParsing ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin" />
                ) : (
                  <SparklesIcon className="size-3.5" />
                )}
                <span>AI 智能看图拆解（自动挑图 + 提词打标）</span>
              </Button>
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs font-semibold">
              {importCreationKind === 'i2i_redraw' || importRefImages.length > 0
                ? '转绘提示词（用于做同款）'
                : importCreationKind === 'visual_ref'
                  ? '搜索关键词（选填，前台不展示，仅用于站内搜索）'
                  : '提示词（用于做同款）'}
            </Label>
            <Textarea
              rows={5}
              value={importPromptText}
              onChange={(e) => setImportPromptText(e.target.value)}
              placeholder={
                importCreationKind === 'visual_ref'
                  ? '可留空，或填 20~45 字画面检索词…'
                  : '清理后的纯提示词…'
              }
              className="rounded-none font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 dark:border-zinc-800 pt-3">
            <div className="flex flex-wrap items-center gap-5">
              <label className="flex items-center gap-2 text-xs">
                <Switch className="rounded-none" checked={importPublishNow} onCheckedChange={setImportPublishNow} />
                <span>导入后直接上架公共画廊</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Switch className="rounded-none" checked={importFeatured} onCheckedChange={setImportFeatured} />
                <span>设为精选推荐</span>
              </label>
            </div>

            <Button
              type="button"
              disabled={importingX}
              className={ADMIN_BTN_CLS}
              onClick={() => void handleImportPost()}
            >
              {importingX ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <CheckCircle2Icon className="size-3.5" />
              )}
              <span>转存 R2 并导入画廊</span>
            </Button>
          </div>
        </div>
      )}

      {/* ==================== 子区 3：采集工具、公开站同步 & 来源管理 ==================== */}
      {section === 'x_sources' && (
        <div className="space-y-6">
          {/* 卡片 A：公开作品站增量同步 */}
          <div className="space-y-3 border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="flex items-center gap-1.5 text-sm font-bold">
                  <GlobeIcon className="size-4" />
                  <span>公开作品站增量同步</span>
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  支持从任意公开静态画廊页（含作品数组）或标准 JSON 数据源按原帖自动去重并分批转存高清图至 R2；也可在下方来源列表中登记多个公开站点随时一键同步。
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={staticSiteUrl}
                onChange={(e) => setStaticSiteUrl(e.target.value)}
                placeholder="输入公开作品站或 JSON 数据源地址（https://...）"
                className={cn(ADMIN_INPUT_CLS, 'min-w-[240px] flex-1')}
              />
              <Select value={staticSiteLimit} onValueChange={setStaticSiteLimit}>
                <SelectTrigger className={cn(ADMIN_SELECT_CLS, 'w-28')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="10" className="font-mono text-xs">每次 10 条</SelectItem>
                  <SelectItem value="20" className="font-mono text-xs">每次 20 条</SelectItem>
                  <SelectItem value="30" className="font-mono text-xs">每次 30 条</SelectItem>
                  <SelectItem value="50" className="font-mono text-xs">每次 50 条</SelectItem>
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5 text-xs">
                <Switch className="rounded-none" checked={staticSitePublishNow} onCheckedChange={setStaticSitePublishNow} />
                <span>直接上架</span>
              </label>
              <Button
                type="button"
                disabled={syncingStaticSite}
                className={ADMIN_BTN_CLS}
                onClick={() => void handleSyncStaticSite()}
              >
                {syncingStaticSite ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCwIcon className="size-3.5" />
                )}
                <span>增量同步一批</span>
              </Button>
            </div>

            {(() => {
              const savedStaticSites = xSources.filter(
                (s) => s.platform === 'static_site' && s.enabled && s.sourceUrl
              )
              if (savedStaticSites.length === 0) return null
              return (
                <div className="space-y-2 border-t border-zinc-200 dark:border-zinc-800 pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                      已登记公开作品站（{savedStaticSites.length} 个，可在下方来源管理中增删改）
                    </div>
                    {staticBatchProgress ? (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className={ADMIN_BTN_SM_CLS}
                        onClick={() => {
                          staticSyncAbortRef.current = true
                        }}
                      >
                        <XCircleIcon className="size-3" />
                        <span>停止同步</span>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={syncingStaticSite}
                        className={ADMIN_BTN_SM_CLS}
                        onClick={() =>
                          void handleDrainStaticSites(
                            savedStaticSites.map((s) => ({
                              url: s.sourceUrl,
                              name: s.displayName || s.handle,
                            }))
                          )
                        }
                      >
                        <RefreshCwIcon className="size-3" />
                        <span>一键全量同步全部</span>
                      </Button>
                    )}
                  </div>
                  {staticBatchProgress && (
                    <div className="flex flex-wrap items-center gap-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-2.5 py-1.5 font-mono text-xs">
                      <LoaderCircleIcon className="size-3.5 animate-spin text-zinc-950 dark:text-zinc-50" />
                      <span>
                        正在同步 [{staticBatchProgress.siteIndex}/{staticBatchProgress.siteTotal}]{' '}
                        <strong>{staticBatchProgress.siteName}</strong> · 累计新增{' '}
                        <strong className="text-emerald-700 dark:text-emerald-400">
                          {staticBatchProgress.created}
                        </strong>{' '}
                        · 重复跳过 <strong>{staticBatchProgress.skipped}</strong> · 失败{' '}
                        <strong>{staticBatchProgress.failed}</strong>
                        {staticBatchProgress.remaining >= 0
                          ? ` · 本站剩余 ${staticBatchProgress.remaining}`
                          : ' · 拉取中...'}
                      </span>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {savedStaticSites.map((site) => (
                      <div
                        key={site.id}
                        className="flex flex-wrap items-center gap-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                          {site.displayName || site.handle}
                        </span>
                        <a
                          href={site.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-zinc-500 dark:text-zinc-400 hover:underline"
                        >
                          <span>{site.sourceUrl}</span>
                          <ExternalLinkIcon className="size-3" />
                        </a>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={syncingStaticSite}
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() => void handleSyncStaticSite(site.sourceUrl)}
                        >
                          <RefreshCwIcon className="size-3" />
                          <span>同步</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={syncingStaticSite}
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() =>
                            void handleDrainStaticSites([
                              { url: site.sourceUrl, name: site.displayName || site.handle },
                            ])
                          }
                        >
                          <span>全量</span>
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })()}

            {staticSyncReport && (
              <div className="space-y-1.5 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-3 font-mono text-xs">
                <div>
                  共发现 <strong>{staticSyncReport.totalFound}</strong> 条 · 已入库跳过{' '}
                  <strong>{staticSyncReport.alreadyExists}</strong> · 本轮新增{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {staticSyncReport.created}
                  </strong>{' '}
                  · 失败 <strong>{staticSyncReport.failed}</strong> · 剩余待同步{' '}
                  <strong>{staticSyncReport.remaining}</strong>
                </div>
                {staticSyncReport.items.length > 0 && (
                  <div className="max-h-32 space-y-0.5 overflow-y-auto text-zinc-500 dark:text-zinc-400">
                    {staticSyncReport.items.map((it) => (
                      <div key={it.externalId}>
                        [{it.status === 'created' ? 'OK' : it.status === 'skipped_duplicate' ? 'SKIP' : 'ERR'}] {it.title}
                        {it.error ? ` — ${it.error}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 卡片 B：浏览器油猴采集脚本（通吃 X 自回评论 + Linux.do 单楼/楼主合集增量） */}
          <div className="space-y-3 border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="text-sm font-bold">浏览器油猴一键采集脚本（X 推文含评论区 + Linux.do 整帖增量）</h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  安装到 Tampermonkey 后：在 <strong>X 推文页</strong>自动附带作者评论区自回并交由后台多模态 AI 解析；在{' '}
                  <strong>Linux.do 帖子页</strong>支持「收录本楼」及右下角「扫描楼主新楼层」（自动前置查重、直接走你的已登录浏览器会话传图，无惧 403 / 登录板块）。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  className={ADMIN_BTN_CLS}
                  onClick={() => void handleDownloadCollectorScript()}
                >
                  <DownloadIcon className="size-3.5" />
                  <span>下载 .user.js（已内置密钥）</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={ADMIN_BTN_CLS}
                  onClick={() => void handleCopyCollectorScript()}
                >
                  <CopyIcon className="size-3.5" />
                  <span>复制源码</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={ADMIN_BTN_CLS}
                  onClick={() => void handleCopyCollectorKey()}
                >
                  <span>复制采集密钥</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className={ADMIN_BTN_CLS}
                  onClick={() =>
                    onConfirm({
                      title: '重置画廊采集密钥',
                      description: '重置后旧采集密钥将立即失效，油猴脚本需更新为新密钥。确定重置吗？',
                      confirmLabel: '确认重置',
                      destructive: true,
                      run: handleRotateCollectorKey,
                    })
                  }
                >
                  <span>重置密钥</span>
                </Button>
              </div>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-xs text-zinc-500 dark:text-zinc-400">
              <li>点击上方「下载 .user.js」或「复制源码」安装到 Tampermonkey，<strong>已自动预填本站地址与采集密钥，安装即用无需手动配环境变量</strong>。</li>
              <li>若之前安装过旧版脚本，也可直接点「复制采集密钥」粘贴到网页右下角 <code className="font-mono">⚙ CASTDECK</code> 中。</li>
              <li>采集入库默认直接上架公开，且多模型对比帖会自动匹配本站已启用的全部模型（如 GPT / Grok / Gemini 等）。</li>
            </ol>
          </div>

          {/* 卡片 C：来源管理与可选自定义 AI 解析规则 */}
          <div className="space-y-3 border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold">来源管理 & 可选自定义 AI 解析规则</h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                通用多模态 AI 已自动处理多模型对比、作者评论区自回、多变体挑图、参考图转绘与水印清理；此处用于长期跟踪常驻创作者或公开作品站，仅在个别来源有特殊排版习惯时补充自定义自然语言规则（可选）。
              </p>
            </div>

            <div className="grid gap-2 sm:grid-cols-4">
              <Select
                value={newSourcePlatform}
                onValueChange={(v) => setNewSourcePlatform(v as GallerySyncSourcePlatform)}
              >
                <SelectTrigger className={ADMIN_SELECT_CLS}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-none">
                  <SelectItem value="x" className="text-xs">X 创作者</SelectItem>
                  <SelectItem value="linux_do" className="text-xs">Linux.do 创作者</SelectItem>
                  <SelectItem value="static_site" className="text-xs">公开作品站 / JSON</SelectItem>
                </SelectContent>
              </Select>
              <Input
                value={newSourceHandle}
                onChange={(e) => setNewSourceHandle(e.target.value)}
                placeholder={newSourcePlatform === 'static_site' ? '站点标识（如 my-gallery）' : '@handle 或用户名'}
                className={ADMIN_INPUT_CLS}
              />
              <Input
                value={newSourceDisplayName}
                onChange={(e) => setNewSourceDisplayName(e.target.value)}
                placeholder="显示名称（可选）"
                className={ADMIN_TEXT_INPUT_CLS}
              />
              <Input
                value={newSourceNote}
                onChange={(e) => setNewSourceNote(e.target.value)}
                placeholder="备注（如 擅长古风/转绘）"
                className={ADMIN_TEXT_INPUT_CLS}
              />
            </div>

            {newSourcePlatform === 'static_site' && (
              <Input
                value={newSourceUrl}
                onChange={(e) => setNewSourceUrl(e.target.value)}
                placeholder="公开作品站或 JSON 数据源地址（https://...，保存后可在列表一键同步）"
                className={ADMIN_INPUT_CLS}
              />
            )}

            <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
              <Textarea
                rows={2}
                value={newSourceParserRule}
                onChange={(e) => setNewSourceParserRule(e.target.value)}
                placeholder="可选自定义 AI 解析规则（留空使用通用多模态拆解；仅在有特殊格式习惯时补充）"
                className="rounded-none text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 text-xs">
                    <Switch
                      className="rounded-none"
                      checked={newSourceAutoPublish}
                      onCheckedChange={setNewSourceAutoPublish}
                    />
                    <span>自动上架</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs">
                    <Switch
                      className="rounded-none"
                      checked={newSourceDefaultNsfw}
                      onCheckedChange={setNewSourceDefaultNsfw}
                    />
                    <span>默认标记 NSFW</span>
                  </label>
                </div>
                <Button
                  type="button"
                  disabled={creatingSource}
                  className={ADMIN_BTN_CLS}
                  onClick={() => void handleAddXSource()}
                >
                  <PlusIcon className="size-3.5" />
                  <span>添加来源</span>
                </Button>
              </div>
            </div>

            {xSources.length === 0 ? (
              <div className="border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
                暂无已登记的外部来源或自定义解析规则，可按需在上方添加。
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800">
                {xSources.map((src) => {
                  const srcAuthor = formatAuthorMeta(src.displayName, src.handle)
                  return (
                  <div
                    key={src.id}
                    className="space-y-2 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-1.5 py-0.5 font-mono text-xs">
                            {src.platform === 'linux_do'
                              ? 'Linux.do'
                              : src.platform === 'static_site'
                                ? '公开作品站'
                                : 'X'}
                          </span>
                          <span className="font-semibold text-zinc-950 dark:text-zinc-50">
                            {src.platform === 'static_site' ? src.displayName || src.handle : srcAuthor.primary}
                          </span>
                          {src.platform !== 'static_site' && srcAuthor.secondary && (
                            <span className="font-mono text-zinc-500 dark:text-zinc-400">{srcAuthor.secondary}</span>
                          )}
                          {src.platform === 'static_site' && src.sourceUrl && (
                            <a
                              href={src.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-zinc-500 dark:text-zinc-400 underline"
                            >
                              <span>{src.sourceUrl}</span>
                              <ExternalLinkIcon className="size-3" />
                            </a>
                          )}
                          {src.note && (
                            <span className="border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-zinc-500 dark:text-zinc-400">
                              {src.note}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-zinc-500 dark:text-zinc-400">
                          <span>
                            上次同步：
                            {src.lastSyncedAt ? formatAdminDateTime(src.lastSyncedAt) : '尚未同步'}
                          </span>
                          {src.lastTweetId && <span>· 追新游标 {src.lastTweetId}</span>}
                          {src.oldestTweetId && <span>· 补旧游标 {src.oldestTweetId}</span>}
                          {src.backfillDone && (
                            <span className="border border-emerald-700/50 bg-emerald-500/10 px-1 text-emerald-700 dark:text-emerald-300">
                              历史已扫完
                            </span>
                          )}
                          {src.lastError && (
                            <span className="text-red-600 dark:text-red-400">
                              · 错误：{src.lastError}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {src.platform === 'static_site' && src.sourceUrl && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={syncingStaticSite}
                            className={ADMIN_BTN_SM_CLS}
                            onClick={() => void handleSyncStaticSite(src.sourceUrl)}
                          >
                            <RefreshCwIcon className="size-3" />
                            <span>同步</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() => {
                            if (editingRuleId === src.id) {
                              setEditingRuleId(null)
                            } else {
                              setEditingRuleId(src.id)
                              setEditingRuleText(src.parserRule || '')
                            }
                          }}
                        >
                          <PencilIcon className="size-3" />
                          <span>{src.parserRule ? '编辑规则' : '加解析规则'}</span>
                        </Button>
                        <label className="flex items-center gap-1.5">
                          <Switch
                            className="rounded-none"
                            checked={src.enabled}
                            onCheckedChange={(checked) => {
                              void updateAdminXSyncSourceApi(src.id, { enabled: checked })
                                .then(() => loadXSources())
                                .catch((err) => {
                                  toast.error(err instanceof Error ? err.message : '更新启用状态失败')
                                })
                            }}
                          />
                          <span>启用</span>
                        </label>
                        <label className="flex items-center gap-1.5">
                          <Switch
                            className="rounded-none"
                            checked={src.autoPublish}
                            onCheckedChange={(checked) => {
                              void updateAdminXSyncSourceApi(src.id, { autoPublish: checked })
                                .then(() => loadXSources())
                                .catch((err) => {
                                  toast.error(err instanceof Error ? err.message : '更新自动上架状态失败')
                                })
                            }}
                          />
                          <span>自动上架</span>
                        </label>
                        <label className="flex items-center gap-1.5">
                          <Switch
                            className="rounded-none"
                            checked={Boolean(src.defaultNsfw)}
                            onCheckedChange={(checked) => {
                              void updateAdminXSyncSourceApi(src.id, { defaultNsfw: checked })
                                .then(() => loadXSources())
                                .catch((err) => {
                                  toast.error(err instanceof Error ? err.message : '更新默认 NSFW 状态失败')
                                })
                            }}
                          />
                          <span className={cn(src.defaultNsfw && 'font-semibold text-rose-700 dark:text-rose-300')}>
                            默认 NSFW
                          </span>
                        </label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`移除来源 ${src.handle}`}
                          title={`移除 ${src.handle}`}
                          className={cn(ADMIN_BTN_SM_CLS, 'text-red-600 hover:bg-red-600/10 dark:text-red-400')}
                          onClick={() =>
                            onConfirm({
                              title: '移除来源规则',
                              description: `确认将 ${src.handle} 从列表移除吗？（已导入的画廊作品不会删除）`,
                              confirmLabel: '确认移除',
                              destructive: true,
                              run: async () => {
                                await deleteAdminXSyncSourceApi(src.id)
                                toast.success('已移除')
                                await loadXSources()
                              },
                            })
                          }
                        >
                          <Trash2Icon className="size-3.5" />
                        </Button>
                      </div>
                    </div>

                    {src.parserRule && editingRuleId !== src.id && (
                      <div className="border-l-2 border-zinc-950/40 dark:border-zinc-100/40 bg-zinc-50 dark:bg-zinc-900/60 px-2.5 py-1.5 text-xs text-zinc-800 dark:text-zinc-200">
                        <span className="font-semibold">AI 解析规则：</span>
                        {src.parserRule}
                      </div>
                    )}

                    {editingRuleId === src.id && (
                      <div className="flex flex-col gap-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/40 p-2 sm:flex-row sm:items-end">
                        <Textarea
                          rows={2}
                          value={editingRuleText}
                          onChange={(e) => setEditingRuleText(e.target.value)}
                          placeholder="输入针对该来源的自然语言 AI 解析规则…"
                          className="flex-1 rounded-none text-xs"
                        />
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            className={ADMIN_BTN_SM_CLS}
                            onClick={() => {
                              void updateAdminXSyncSourceApi(src.id, {
                                parserRule: editingRuleText.trim(),
                              })
                                .then(() => {
                                  toast.success('已保存自定义解析规则')
                                  setEditingRuleId(null)
                                  void loadXSources()
                                })
                                .catch((err) => {
                                  toast.error(err instanceof Error ? err.message : '保存失败')
                                })
                            }}
                          >
                            保存规则
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className={ADMIN_BTN_SM_CLS}
                            onClick={() => setEditingRuleId(null)}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="space-y-3 border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <h3 className="text-sm font-bold">
                  Grok Bot 每日定时同步（Routine / Skill）与开放采集接口
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  将下方指令复制到桌面版 <strong>Grok Bot</strong> 创建每日 Routine（定时任务），即可在云端自动消耗每日 X 额度拉取上方已启用的 X 创作者新帖（含评论区自回）并推送入库，电脑关机也能定时运行。
                </p>
              </div>
              <span
                className={cn(
                  'border px-2 py-0.5 font-mono text-xs font-bold',
                  ingestKeyConfigured
                    ? 'border-emerald-700 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-600 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                )}
              >
                {ingestKeyConfigured ? '采集密钥已就绪' : '点击复制时自动生成密钥'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={grokRoutineOrigin}
                onChange={(e) => setGrokRoutineOrigin(e.target.value)}
                placeholder="填写线上公网 HTTPS 站点地址（Grok Bot 运行在云端，无法直连 127.0.0.1）"
                className={cn(ADMIN_INPUT_CLS, 'min-w-[260px] flex-1')}
              />
              <Button
                type="button"
                className={ADMIN_BTN_CLS}
                onClick={() => void handleCopyGrokRoutinePrompt(true)}
              >
                <CopyIcon className="size-3.5" />
                <span>复制 Grok Bot 定时指令（含密钥）</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                className={ADMIN_BTN_CLS}
                onClick={() => void handleCopyGrokRoutinePrompt(false)}
              >
                <span>仅复制模板（不含密钥）</span>
              </Button>
            </div>

            <div className="relative">
              <pre className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-3 font-mono text-xs leading-relaxed">
                {`# 1. 拉取启用中的 X 创作者及双游标（按最久未同步优先；可加 &limit=15 分批或 &handle=xxx 单测）\nGET /api/gallery/sync-sources?platform=x&limit=15\nAuthorization: Bearer <GALLERY_INGEST_KEY>\n\n# 2. 批量前置查重（返回 existingIds 与 missingIds）\nPOST /api/gallery/check-existing\nBody: { "externalIds": ["x:<tweetId>"] }\n\n# 3. 推送单帖精简 8 字段原始包（超时建议 90s，遇 502/503/504 重试 1 次；自动多模态拆图 + 转存 R2）\nPOST /api/gallery/ingest-raw\n\n${webhookExample}\n\n# 4. 每扫完一位博主上报双游标（含跳过的非画作帖，单调扩张不回退）\nPOST /api/gallery/sync-sources/checkpoint\nBody: { "platform": "x", "handle": "<handle>", "newestTweetId": "...", "oldestTweetId": "...", "backfillDone": false }`}
              </pre>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(ADMIN_BTN_SM_CLS, 'absolute top-2 right-2')}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(webhookExample)
                    toast.success('已复制请求体示例')
                  } catch {
                    toast.error('复制失败，请手动选中复制')
                  }
                }}
              >
                <CopyIcon className="size-3" />
                <span>复制 JSON</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 子区 4：评论治理 ==================== */}
      {section === 'comments' && (
        <div ref={commentsTopRef} className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              公开评论列表（共 {commentsTotal} 条），支持关键词筛选与一键屏蔽删除。
            </div>
            <div className="relative flex items-center">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-zinc-500 dark:text-zinc-400" />
              <Input
                value={commentSearch}
                onChange={(e) => {
                  setCommentSearch(e.target.value)
                  setCommentsOffset(0)
                }}
                placeholder="搜索评论内容、用户或作品名…"
                className={cn(ADMIN_TEXT_INPUT_CLS, 'w-60 pl-8 pr-7')}
              />
              {commentSearch && (
                <button
                  type="button"
                  aria-label="清空评论搜索"
                  onClick={() => {
                    setCommentSearch('')
                    setCommentsOffset(0)
                  }}
                  className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center text-zinc-500 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-50"
                >
                  <XIcon className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          {adminComments.length === 0 ? (
            <div className="border border-zinc-200 dark:border-zinc-800 p-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
              暂无匹配的公开评论
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800">
              {adminComments.map((cmt) => (
                <div
                  key={cmt.id}
                  className="flex flex-wrap items-start justify-between gap-3 p-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-zinc-950 dark:text-zinc-50">{cmt.authorName}</span>
                      <span className="border border-zinc-200 dark:border-zinc-800 px-1.5 py-0.5 text-zinc-500 dark:text-zinc-400">
                        作品：{cmt.itemTitle}
                      </span>
                      <span className="font-mono text-zinc-500 dark:text-zinc-400">
                        {formatAdminDateTime(cmt.createdAt)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-zinc-900 dark:text-zinc-100">
                      {cmt.content}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={cn(ADMIN_BTN_SM_CLS, 'text-red-600 hover:bg-red-600/10 dark:text-red-400')}
                    onClick={() =>
                      onConfirm({
                        title: '删除画廊评论',
                        description: `确定屏蔽并删除「${cmt.authorName}」的这条评论吗？`,
                        confirmLabel: '确认删除',
                        destructive: true,
                        run: async () => {
                          await deleteAdminGalleryCommentApi(cmt.id)
                          toast.success('已删除该评论')
                          setCommentsRefreshTick((n) => n + 1)
                          void queryClient.invalidateQueries({ queryKey: ['gallery-comments'] })
                        },
                      })
                    }
                  >
                    <Trash2Icon className="size-3.5" />
                    <span>删除</span>
                  </Button>
                </div>
              ))}
            </div>
          )}

          <AdminPagination
            offset={commentsOffset}
            limit={COMMENTS_PAGE_LIMIT}
            total={commentsTotal}
            loading={loadingComments}
            unitLabel="条"
            alwaysShowSummary
            onPageChange={(nextOffset) => {
              setCommentsOffset(nextOffset)
              commentsTopRef.current?.scrollIntoView({
                behavior: prefersReducedMotionNow() ? 'auto' : 'smooth',
                block: 'start',
              })
            }}
          />
        </div>
      )}

      {/* 驳回弹窗 */}
      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open && !(rejectTarget && busyId === rejectTarget.id)) setRejectTarget(null)
        }}
      >
        <DialogContent className={cn(ADMIN_DIALOG_CLS, 'w-[95vw] max-w-md sm:max-w-md')}>
          <DialogHeader className="pr-8">
            <DialogTitle className="text-sm font-bold">驳回画廊投稿</DialogTitle>
            <DialogDescription className="text-xs">
              驳回后用户可在「画廊 → 投稿」看到驳回原因并修改重提。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs font-semibold">驳回原因</Label>
            <Textarea
              rows={3}
              value={rejectReason}
              disabled={Boolean(rejectTarget && busyId === rejectTarget.id)}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="例如：画面包含敏感元素 / 提示词不完整…"
              className="rounded-none text-xs"
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(rejectTarget && busyId === rejectTarget.id)}
              className={ADMIN_BTN_CLS}
              onClick={() => setRejectTarget(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={Boolean(rejectTarget && busyId === rejectTarget.id)}
              className={ADMIN_BTN_CLS}
              onClick={() => void handleConfirmReject()}
            >
              {rejectTarget && busyId === rejectTarget.id ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : null}
              <span>确认驳回</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 编辑作品弹窗 */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open && !editSaving && !editInferring) setEditTarget(null)
        }}
      >
        <DialogContent className={cn(ADMIN_DIALOG_CLS, 'max-h-[90dvh] w-[95vw] max-w-xl overflow-y-auto sm:max-w-xl')}>
          <DialogHeader className="pr-8">
            <DialogTitle className="text-sm font-bold">编辑画廊作品</DialogTitle>
          </DialogHeader>
          {editTarget && (
            <div className="space-y-3 py-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">作品标题</Label>
                  <Input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className={ADMIN_TEXT_INPUT_CLS}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">审核状态</Label>
                  <Select
                    value={editStatus}
                    onValueChange={(v) => setEditStatus(v as GalleryItemStatus)}
                  >
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {(['pending', 'published', 'rejected', 'hidden'] as const).map((st) => (
                        <SelectItem key={st} value={st} className="text-xs">
                          {STATUS_LABELS[st]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">入库去向</Label>
                  <Select
                    value={editAssetTarget}
                    onValueChange={(v) => {
                      const next = v as GalleryAssetTarget
                      setEditAssetTarget(next)
                      const opts = getCategoryOptionsForTarget(next)
                      if (!opts.includes(editCategory)) {
                        setEditCategory(getDefaultCategoryForTarget(next))
                      }
                    }}
                  >
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {(['gallery', 'costume', 'pose'] as const).map((t) => (
                        <SelectItem key={t} value={t} className="text-xs">
                          {ASSET_TARGET_LABELS[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">分类</Label>
                  <Select value={editCategory} onValueChange={setEditCategory}>
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {getCategoryOptionsForTarget(editAssetTarget, editCategory).map((cat) => (
                        <SelectItem key={cat} value={cat} className="text-xs">
                          {cat}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">比例</Label>
                  <Select
                    value={editAspectRatio}
                    onValueChange={(v) => setEditAspectRatio(v as StudioAspectRatio)}
                  >
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      {(['3:4', '9:16', '1:1', '4:3', '16:9'] as const).map((r) => (
                        <SelectItem key={r} value={r} className="font-mono text-xs">
                          {r}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">来源生图模型（留空则不指定）</Label>
                <Input
                  value={editProfileName}
                  onChange={(e) => setEditProfileName(e.target.value)}
                  placeholder="例如 GPT Image / Grok Imagine / Nano Banana / Seedream"
                  className={ADMIN_TEXT_INPUT_CLS}
                />
              </div>

              {editTarget.sourceType !== 'user_recipe' && (
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">创作范式</Label>
                  <Select
                    value={editCreationKind}
                    onValueChange={(v) => setEditCreationKind(v as GalleryCreationKind)}
                  >
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      <SelectItem value="t2i" className="text-xs">
                        {KIND_LABELS.t2i}（公开原始提示词）
                      </SelectItem>
                      <SelectItem value="i2i_redraw" className="text-xs">
                        {KIND_LABELS.i2i_redraw}
                      </SelectItem>
                      <SelectItem value="visual_ref" className="text-xs">
                        {KIND_LABELS.visual_ref}（前台隐藏提示词）
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {editTarget.sourceType !== 'user_recipe' && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="text-xs font-semibold">
                      {editCreationKind === 'visual_ref'
                        ? '检索关键词（前台隐藏，仅用于搜索）'
                        : '提示词'}
                    </Label>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 select-none">
                        <input
                          type="checkbox"
                          checked={editInferWithOriginal}
                          onChange={(e) => setEditInferWithOriginal(e.target.checked)}
                          disabled={editInferring}
                          className="size-3.5 accent-zinc-950 dark:accent-white"
                        />
                        <span>参考当前提示词</span>
                      </label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={editInferring || editSaving}
                        onClick={() => void handleInferEditPrompt()}
                        className={ADMIN_BTN_SM_CLS}
                      >
                        {editInferring ? (
                          <LoaderCircleIcon className="size-3 animate-spin" />
                        ) : (
                          <SparklesIcon className="size-3" />
                        )}
                        <span>{editInferring ? '看图推断中…' : 'AI 看图重推'}</span>
                      </Button>
                    </div>
                  </div>
                  <Textarea
                    rows={5}
                    value={editPromptText}
                    onChange={(e) => setEditPromptText(e.target.value)}
                    disabled={editInferring}
                    className="rounded-none font-mono text-xs"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-5">
                <label className="flex items-center gap-2 text-xs">
                  <Switch className="rounded-none" checked={editFeatured} onCheckedChange={setEditFeatured} />
                  <span>设为精选推荐</span>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <Switch className="rounded-none" checked={editNsfw} onCheckedChange={setEditNsfw} />
                  <span className={cn(editNsfw && 'font-semibold text-rose-700 dark:text-rose-300')}>
                    标记为 NSFW（SFW 模式下隐藏）
                  </span>
                </label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={editSaving || editInferring}
              className={ADMIN_BTN_CLS}
              onClick={() => setEditTarget(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={editSaving || editInferring}
              className={ADMIN_BTN_CLS}
              onClick={() => void handleSaveEdit()}
            >
              {editSaving ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : null}
              <span>保存修改</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量编辑作品弹窗 */}
      <Dialog
        open={batchEditOpen}
        onOpenChange={(open) => {
          if (!open && !batchEditSaving) setBatchEditOpen(false)
        }}
      >
        <DialogContent className={cn(ADMIN_DIALOG_CLS, 'max-h-[90dvh] w-[95vw] max-w-2xl overflow-y-auto sm:max-w-2xl')}>
          <DialogHeader className="pr-8">
            <DialogTitle className="text-sm font-bold">
              批量编辑画廊作品（已选 {selectedIds.length} 条）
            </DialogTitle>
            <DialogDescription className="text-xs">
              仅写入已选择或已勾选的字段；未勾选或「保持原样」的字段将保留各作品原有内容。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* 已选作品缩略图预览条 */}
            {selectedItems.length > 0 && (
              <div className="space-y-2 border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedItems.slice(0, 10).map((it) => (
                    <img
                      key={it.id}
                      src={it.thumbUrl || it.imageUrl}
                      alt={it.title || it.id}
                      title={it.title || it.id}
                      className="h-11 w-9 border border-zinc-200 dark:border-zinc-800 object-cover"
                    />
                  ))}
                  {selectedIds.length > 10 && (
                    <span className="flex h-11 min-w-9 items-center justify-center border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-1.5 font-mono text-xs font-semibold text-zinc-500 dark:text-zinc-400">
                      +{selectedIds.length - 10}
                    </span>
                  )}
                </div>
                {selectedRecipeCount > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    已选作品包含 {selectedRecipeCount} 条站内配方作品：批量修改「提示词」或「创作范式」时将自动跳过配方作品。
                  </p>
                )}
              </div>
            )}

            {/* 下拉选择类字段 */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">审核状态</Label>
                <Select
                  value={batchStatus}
                  onValueChange={(v) => setBatchStatus(v as '__keep__' | GalleryItemStatus)}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    {(['pending', 'published', 'rejected', 'hidden'] as const).map((st) => (
                      <SelectItem key={st} value={st} className="text-xs">
                        {STATUS_LABELS[st]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">入库去向</Label>
                <Select
                  value={batchAssetTarget}
                  onValueChange={(v) => {
                    const next = v as '__keep__' | GalleryAssetTarget
                    setBatchAssetTarget(next)
                    if (next !== '__keep__' && batchCategory !== '__keep__') {
                      const opts = getCategoryOptionsForTarget(next)
                      if (!opts.includes(batchCategory)) {
                        setBatchCategory('__keep__')
                      }
                    }
                  }}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    {(['gallery', 'costume', 'pose'] as const).map((t) => (
                      <SelectItem key={t} value={t} className="text-xs">
                        {ASSET_TARGET_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">分类</Label>
                <Select value={batchCategory} onValueChange={setBatchCategory}>
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    {getCategoryOptionsForTarget(
                      batchAssetTarget !== '__keep__'
                        ? batchAssetTarget
                        : assetTargetFilter !== 'all'
                          ? assetTargetFilter
                          : 'gallery'
                    ).map((cat) => (
                      <SelectItem key={cat} value={cat} className="text-xs">
                        {cat}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">比例</Label>
                <Select
                  value={batchAspectRatio}
                  onValueChange={(v) => setBatchAspectRatio(v as '__keep__' | StudioAspectRatio)}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    {(['3:4', '9:16', '1:1', '4:3', '16:9'] as const).map((r) => (
                      <SelectItem key={r} value={r} className="font-mono text-xs">
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">创作范式</Label>
                <Select
                  value={batchCreationKind}
                  onValueChange={(v) =>
                    setBatchCreationKind(v as '__keep__' | 't2i' | 'i2i_redraw' | 'visual_ref')
                  }
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    <SelectItem value="t2i" className="text-xs">
                      {KIND_LABELS.t2i}
                    </SelectItem>
                    <SelectItem value="i2i_redraw" className="text-xs">
                      {KIND_LABELS.i2i_redraw}
                    </SelectItem>
                    <SelectItem value="visual_ref" className="text-xs">
                      {KIND_LABELS.visual_ref}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">精选推荐</Label>
                <Select
                  value={batchFeatured}
                  onValueChange={(v) => setBatchFeatured(v as '__keep__' | 'true' | 'false')}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    <SelectItem value="true" className="text-xs">
                      设为精选推荐
                    </SelectItem>
                    <SelectItem value="false" className="text-xs">
                      取消精选
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">NSFW 标记</Label>
                <Select
                  value={batchNsfw}
                  onValueChange={(v) => setBatchNsfw(v as '__keep__' | 'true' | 'false')}
                >
                  <SelectTrigger className={ADMIN_SELECT_CLS}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-none">
                    <SelectItem value="__keep__" className="text-xs text-zinc-500 dark:text-zinc-400">
                      保持原样
                    </SelectItem>
                    <SelectItem value="true" className="text-xs">
                      标记为 NSFW（SFW 隐藏）
                    </SelectItem>
                    <SelectItem value="false" className="text-xs">
                      取消 NSFW（恢复正常）
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* 勾选覆写类文本字段 */}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold select-none">
                    <input
                      type="checkbox"
                      checked={batchEditTitleEnabled}
                      onChange={(e) => setBatchEditTitleEnabled(e.target.checked)}
                      className="size-3.5 accent-zinc-950 dark:accent-white"
                    />
                    <span>作品标题</span>
                  </label>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {batchEditTitleEnabled ? '将统一覆盖' : '保持原样'}
                  </span>
                </div>
                <Input
                  value={batchTitle}
                  onChange={(e) => {
                    setBatchTitle(e.target.value)
                    if (!batchEditTitleEnabled) setBatchEditTitleEnabled(true)
                  }}
                  placeholder={
                    batchEditTitleEnabled
                      ? '输入新的统一标题'
                      : '保持各作品原样（勾选或直接输入以覆盖）'
                  }
                  className={cn(ADMIN_TEXT_INPUT_CLS, !batchEditTitleEnabled && 'opacity-70')}
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold select-none">
                    <input
                      type="checkbox"
                      checked={batchEditProfileEnabled}
                      onChange={(e) => setBatchEditProfileEnabled(e.target.checked)}
                      className="size-3.5 accent-zinc-950 dark:accent-white"
                    />
                    <span>来源生图模型</span>
                  </label>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400">
                    {batchEditProfileEnabled ? '留空将清空' : '保持原样'}
                  </span>
                </div>
                <Input
                  value={batchProfileName}
                  onChange={(e) => {
                    setBatchProfileName(e.target.value)
                    if (!batchEditProfileEnabled) setBatchEditProfileEnabled(true)
                  }}
                  placeholder={
                    batchEditProfileEnabled
                      ? '例如 GPT Image / Grok Imagine（留空则清空）'
                      : '保持各作品原样（勾选或直接输入以覆盖）'
                  }
                  className={cn(ADMIN_TEXT_INPUT_CLS, !batchEditProfileEnabled && 'opacity-70')}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold select-none">
                    <input
                      type="checkbox"
                      checked={batchEditPromptEnabled}
                      onChange={(e) => setBatchEditPromptEnabled(e.target.checked)}
                      className="size-3.5 accent-zinc-950 dark:accent-white"
                    />
                    <span>提示词</span>
                  </label>
                  {firstPromptItem && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={ADMIN_BTN_SM_CLS}
                      onClick={() => {
                        setBatchPromptText(firstPromptItem.promptText)
                        setBatchEditPromptEnabled(true)
                      }}
                    >
                      载入首条提示词
                    </Button>
                  )}
                </div>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {batchEditPromptEnabled ? '将统一覆盖所选非配方作品' : '保持原样'}
                </span>
              </div>
              <Textarea
                rows={5}
                value={batchPromptText}
                onChange={(e) => {
                  setBatchPromptText(e.target.value)
                  if (!batchEditPromptEnabled) setBatchEditPromptEnabled(true)
                }}
                placeholder={
                  batchEditPromptEnabled
                    ? '输入要同步应用到所选成品图的提示词…'
                    : '保持各作品原提示词（勾选或直接输入以批量覆盖）'
                }
                className={cn(
                  'rounded-none font-mono text-xs',
                  !batchEditPromptEnabled && 'opacity-70'
                )}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold select-none">
                  <input
                    type="checkbox"
                    checked={batchEditReviewNoteEnabled}
                    onChange={(e) => setBatchEditReviewNoteEnabled(e.target.checked)}
                    className="size-3.5 accent-zinc-950 dark:accent-white"
                  />
                  <span>审核备注</span>
                </label>
                <span className="text-xs text-zinc-500 dark:text-zinc-400">
                  {batchEditReviewNoteEnabled ? '留空将清空' : '保持原样'}
                </span>
              </div>
              <Input
                value={batchReviewNote}
                onChange={(e) => {
                  setBatchReviewNote(e.target.value)
                  if (!batchEditReviewNoteEnabled) setBatchEditReviewNoteEnabled(true)
                }}
                placeholder={
                  batchEditReviewNoteEnabled
                    ? '输入审核备注（留空则清空原备注）'
                    : '保持各作品原样（勾选或直接输入以覆盖）'
                }
                className={cn(ADMIN_TEXT_INPUT_CLS, !batchEditReviewNoteEnabled && 'opacity-70')}
              />
            </div>
          </div>

          <DialogFooter className="flex-wrap items-center justify-between gap-2 sm:justify-between">
            <div className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
              {batchChangedFieldCount > 0
                ? `将修改 ${batchChangedFieldCount} 项字段 · 应用于 ${selectedIds.length} 条作品`
                : '请至少选择或勾选 1 项要修改的字段'}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={batchEditSaving}
                className={ADMIN_BTN_CLS}
                onClick={() => setBatchEditOpen(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                disabled={batchEditSaving || batchChangedFieldCount === 0}
                className={ADMIN_BTN_CLS}
                onClick={() => void handleSaveBatchEdit()}
              >
                {batchEditSaving ? <LoaderCircleIcon className="size-3.5 animate-spin" /> : null}
                <span>确认批量保存</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
