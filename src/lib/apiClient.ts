import type { ExtractPresetId, KitGenerationPayload } from '../../shared/characterKit'
import type {
  BootstrapPayload,
  CharacterItemKind,
  CreditLedgerItem,
  GalleryCommentDTO,
  GalleryCreationKind,
  GalleryItemDTO,
  GalleryItemSourceType,
  GalleryListResponse,
  GallerySortOrder,
  GenerationHistoryItem,
  GenerationAspectRatio,
  GenerationLiveStage,
  GenerationQueueInfo,
  ImageProviderId,
  LocalEditPayload,
  ProviderPublicInfo,
  PublicUser,
  RecipeState,
  StudioGenerationMode,
  StudioResolution,
  UserAssetDimension,
  UserAssetDTO,
  UserCharacterDTO,
  UserCharacterItemDTO,
  UserAssetFormat,
  PrototypeAnalysisResult,
  DailyCheckinStatusDTO,
  FeedbackCategory,
  GenerationStatsSummary,
  NotificationItemDTO,
  PublicServiceStatusDTO,
  PublicStatusRange,
  UserFeedbackDTO,
} from '@/types/gallery'

export class ApiError extends Error {
  status: number
  code?: string
  jobId?: string
  refunded?: boolean

  constructor(
    message: string,
    status: number,
    code?: string,
    extra?: { jobId?: string; refunded?: boolean }
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.jobId = extra?.jobId
    this.refunded = extra?.refunded
  }
}

export async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })
  const text = await res.text()
  let data: any = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = {}
  }
  if (!res.ok) {
    if (
      typeof window !== 'undefined' &&
      url.startsWith('/api/admin/') &&
      !url.startsWith('/api/admin/login') &&
      !url.startsWith('/api/admin/me') &&
      !url.startsWith('/api/admin/bootstrap') &&
      (res.status === 401 || (res.status === 403 && data?.error?.message === '需要管理员权限'))
    ) {
      window.dispatchEvent(new CustomEvent('castdeck-admin-unauthorized'))
    }
    const fallbackMsg =
      res.status === 502 || res.status === 504
        ? '服务连接超时，请稍后重试'
        : `请求失败 (HTTP ${res.status})`
    throw new ApiError(
      data?.error?.message || fallbackMsg,
      res.status,
      data?.error?.code
    )
  }
  return data as T
}

export function fetchBootstrap(): Promise<BootstrapPayload> {
  return requestJson('/api/bootstrap')
}

export function fetchMe(): Promise<{ user: PublicUser | null }> {
  return requestJson('/api/auth/me')
}

export function loginApi(payload: {
  account: string
  password: string
}): Promise<{ user: PublicUser }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function registerApi(payload: {
  username: string
  email?: string
  displayName?: string
  password: string
  inviteCode?: string
}): Promise<{ user: PublicUser }> {
  return requestJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function logoutApi(): Promise<{ ok: boolean }> {
  return requestJson('/api/auth/logout', { method: 'POST' })
}

export function changePasswordApi(payload: {
  currentPassword?: string
  newPassword: string
}): Promise<{ ok: boolean; hasPassword?: boolean }> {
  return requestJson('/api/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function startWechatAuthApi(payload: {
  intent: 'login' | 'bind'
  returnTo?: string
}): Promise<{ authorizeUrl: string; iframeUrl: string; expiresAt: number }> {
  return requestJson('/api/auth/wechat/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function unbindWechatApi(): Promise<{ ok: boolean; user: PublicUser | null }> {
  return requestJson('/api/account/wechat/unbind', { method: 'POST' })
}

export function fetchLedgerApi(limit = 50): Promise<{
  items: CreditLedgerItem[]
  creditBalance: number
}> {
  return requestJson(`/api/account/ledger?limit=${limit}`)
}

export function redeemCodeApi(code: string): Promise<{
  credits: number
  creditBalance: number
}> {
  return requestJson('/api/account/redeem', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
}

export function uploadReferenceFileApi(params: {
  file: Blob
  filename: string
  purpose: 'portrait' | 'costume' | 'pose' | 'extra' | 'stitched'
  width?: number
  height?: number
}): Promise<{
  id: string
  r2Key: string
  url: string
  mimeType: string
  bytes: number
}> {
  const form = new FormData()
  form.append('file', params.file, params.filename)
  form.append('purpose', params.purpose)
  if (params.width) form.append('width', String(params.width))
  if (params.height) form.append('height', String(params.height))
  return requestJson('/api/uploads', {
    method: 'POST',
    body: form,
  })
}

export function fetchGenerationsApi(
  limit = 60,
  offset = 0,
  options?: { sourceKind?: 'extract' | 'all' }
): Promise<{
  items: GenerationHistoryItem[]
  total: number
  creditBalance: number
  stats?: GenerationStatsSummary
}> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (options?.sourceKind) qs.set('sourceKind', options.sourceKind)
  return requestJson(`/api/generations?${qs.toString()}`)
}

export function fetchGenerationByIdApi(id: string): Promise<{ job: GenerationHistoryItem }> {
  return requestJson(`/api/generations/${encodeURIComponent(id)}`)
}

export function deleteGenerationApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/generations/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function cancelQueuedGenerationApi(id: string): Promise<{
  ok: boolean
  job: GenerationHistoryItem | null
  refunded: number
  creditBalance: number
}> {
  return requestJson(`/api/generations/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
}

export interface StreamGenerationProgress {
  stage: GenerationLiveStage
  message: string
  attempt?: number
  totalAttempts?: number
  startedAt?: number
  stageStartedAt?: number
  percent?: number
  jobId?: string
  creditBalance?: number
  partialImageUrl?: string
}

export type StartGenerationStreamResult =
  | { kind: 'done'; job: GenerationHistoryItem; creditBalance: number }
  | {
      kind: 'queued'
      job: GenerationHistoryItem
      creditBalance: number
      queueInfo: GenerationQueueInfo
    }

let clientProvidersSnapshot: ProviderPublicInfo[] = []

export function setClientProvidersSnapshot(providers: ProviderPublicInfo[]): void {
  clientProvidersSnapshot = providers
}

function resolveClientProfileMaxInputSize(
  providerId: ImageProviderId,
  profileId?: string
): { width: number; height: number } | null {
  const prov = clientProvidersSnapshot.find((p) => p.providerId === providerId)
  if (!prov) {
    if (providerId !== 'open') return null
    const pid = (profileId || '').toLowerCase()
    if (pid.includes('longcat_edit')) return { width: 1024, height: 1024 }
    if (pid.includes('flux2') || !pid) return { width: 1536, height: 1024 }
    return null
  }
  const prof =
    (profileId ? prov.models.find((m) => m.profileId === profileId) : null) ??
    prov.models.find((m) => m.isDefault && m.enabled) ??
    prov.models[0]
  return prof?.maxInputSize ?? null
}

export async function startGenerationStreamApi(
  payload: {
    idempotencyKey: string
    generationMode?: StudioGenerationMode
    sourceKind?: 'studio' | 'canvas' | 'extract' | 'kit' | 'upscale' | 'cutout' | 'translate' | 'expand' | 'panorama'
    transparentBackground?: boolean
    targetLanguage?: 'en' | 'ja' | 'fr' | 'ko' | 'zh'
    extractLabel?: string
    extractPresetId?: ExtractPresetId
    kitLabel?: string
    kitPayload?: KitGenerationPayload
    localEdit?: LocalEditPayload
    userPrompt?: string
    remixGalleryItemId?: string
    provider: ImageProviderId
    modelProfileId?: string
    resolution?: StudioResolution
    stylePreset: string
    allowFaceStyleShift?: boolean
    allowPoseStyleShift?: boolean
    aspectRatio: GenerationAspectRatio
    sceneNote?: string
    cameraDirective?: string
    customStyleDirective?: string
    directorDirectives?: string
    recipe: RecipeState
    castRefs?: Array<{
      characterId: string
      itemId?: string | null
      fitR2Key?: string
      imageUrl?: string
    }>
    stitchedR2Key?: string
    textFallbackOnly?: boolean
  },
  handlers: {
    onProgress: (p: StreamGenerationProgress) => void
    signal?: AbortSignal
  }
): Promise<StartGenerationStreamResult> {
  let finalPayload = payload
  const maxInputSize = !payload.textFallbackOnly
    ? resolveClientProfileMaxInputSize(payload.provider, payload.modelProfileId)
    : null
  const hasAnyRecipeRef = Boolean(
    payload.recipe?.pose ||
      payload.recipe?.costume ||
      payload.recipe?.portrait ||
      (payload.recipe?.extraImages && payload.recipe.extraImages.length > 0)
  )
  const hasStitchedRef = Boolean(payload.stitchedR2Key)
  const hasLocalEditRef = Boolean(payload.localEdit)
  const hasCastRefs = Boolean(payload.castRefs && payload.castRefs.length > 0)

  if (maxInputSize && (hasAnyRecipeRef || hasStitchedRef || hasLocalEditRef || hasCastRefs)) {
    const {
      fitImageUrlToMaxSize,
      fitLocalEditImagesToMaxSize,
      fitRecipeImagesToMaxSize,
    } = await import('@/services/aiGenerator')

    const [fittedRecipe, fittedStitched, fittedLocalEdit, fittedCastRefs] = await Promise.all([
      hasAnyRecipeRef
        ? fitRecipeImagesToMaxSize(payload.recipe, maxInputSize, uploadReferenceFileApi)
        : Promise.resolve(payload.recipe),
      hasStitchedRef && payload.stitchedR2Key
        ? fitImageUrlToMaxSize(`/api/files/${payload.stitchedR2Key}`, maxInputSize, uploadReferenceFileApi, {
            filename: 'stitched-fit.jpg',
            purpose: 'stitched',
          })
        : Promise.resolve(null),
      hasLocalEditRef && payload.localEdit
        ? fitLocalEditImagesToMaxSize(payload.localEdit, maxInputSize, uploadReferenceFileApi)
        : Promise.resolve(payload.localEdit),
      hasCastRefs && payload.castRefs
        ? Promise.all(
            payload.castRefs.map(async (ref, idx) => {
              const fitted = ref.imageUrl
                ? await fitImageUrlToMaxSize(ref.imageUrl, maxInputSize, uploadReferenceFileApi, {
                    filename: `cast-fit-${idx + 1}.jpg`,
                    purpose: 'extra',
                  })
                : null
              return {
                characterId: ref.characterId,
                ...(ref.itemId ? { itemId: ref.itemId } : {}),
                ...(fitted?.r2Key ? { fitR2Key: fitted.r2Key } : ref.fitR2Key ? { fitR2Key: ref.fitR2Key } : {}),
              }
            })
          )
        : Promise.resolve(payload.castRefs),
    ])

    finalPayload = {
      ...payload,
      recipe: fittedRecipe,
      ...(fittedStitched ? { stitchedR2Key: fittedStitched.r2Key } : {}),
      ...(fittedLocalEdit ? { localEdit: fittedLocalEdit } : {}),
      ...(fittedCastRefs ? { castRefs: fittedCastRefs } : {}),
    }
  } else if (hasCastRefs && payload.castRefs) {
    // 清理仅前端使用的 imageUrl，不污染服务端请求体
    finalPayload = {
      ...payload,
      castRefs: payload.castRefs.map((ref) => ({
        characterId: ref.characterId,
        ...(ref.itemId ? { itemId: ref.itemId } : {}),
        ...(ref.fitR2Key ? { fitR2Key: ref.fitR2Key } : {}),
      })),
    }
  }

  const res = await fetch('/api/generations', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(finalPayload),
    signal: handlers.signal,
  })

  if (!res.ok) {
    const text = await res.text()
    let data: any = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = {}
    }
    throw new ApiError(
      data?.error?.message || `生成请求失败 (HTTP ${res.status})`,
      res.status,
      data?.error?.code
    )
  }

  if (!res.body) {
    throw new ApiError('服务器未返回流式响应', 502)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finalResult: { job: GenerationHistoryItem; creditBalance: number } | null = null
  let queuedResult: {
    job: GenerationHistoryItem
    creditBalance: number
    queueInfo: GenerationQueueInfo
  } | null = null
  let streamError: {
    message: string
    jobId?: string
    refunded?: boolean
    creditBalance?: number
  } | null = null

  const processBlock = (block: string) => {
    const lines = block.split(/\r?\n/)
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (!dataLines.length) return
    let parsed: any = {}
    try {
      parsed = JSON.parse(dataLines.join('\n'))
    } catch {
      return
    }
    if (eventName === 'progress') {
      handlers.onProgress(parsed as StreamGenerationProgress)
    } else if (eventName === 'queued') {
      queuedResult = parsed as {
        job: GenerationHistoryItem
        creditBalance: number
        queueInfo: GenerationQueueInfo
      }
    } else if (eventName === 'done') {
      finalResult = parsed as { job: GenerationHistoryItem; creditBalance: number }
    } else if (eventName === 'error') {
      const msg = typeof parsed?.message === 'string' && parsed.message ? parsed.message : '生成失败'
      streamError = {
        message: msg,
        jobId: typeof parsed?.jobId === 'string' ? parsed.jobId : undefined,
        refunded: typeof parsed?.refunded === 'boolean' ? parsed.refunded : undefined,
        creditBalance: typeof parsed?.creditBalance === 'number' ? parsed.creditBalance : undefined,
      }
      if (typeof parsed?.creditBalance === 'number') {
        handlers.onProgress({
          stage: 'saving',
          message: msg,
          creditBalance: parsed.creditBalance,
        })
      }
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx: number
      while ((idx = buffer.search(/\r?\n\r?\n/)) !== -1) {
        const sepMatch = buffer.slice(idx).match(/^\r?\n\r?\n/)
        const sepLen = sepMatch ? sepMatch[0].length : 2
        const block = buffer.slice(0, idx)
        buffer = buffer.slice(idx + sepLen)
        processBlock(block)
      }
    }

    if (buffer.trim()) {
      processBlock(buffer)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {}
  }

  if (streamError) {
    const errInfo = streamError as {
      message: string
      jobId?: string
      refunded?: boolean
    }
    throw new ApiError(errInfo.message, 500, undefined, {
      jobId: errInfo.jobId,
      refunded: errInfo.refunded,
    })
  }
  if (queuedResult) {
    const q = queuedResult as {
      job: GenerationHistoryItem
      creditBalance: number
      queueInfo: GenerationQueueInfo
    }
    return { kind: 'queued', ...q }
  }
  if (finalResult) {
    const d = finalResult as { job: GenerationHistoryItem; creditBalance: number }
    return { kind: 'done', ...d }
  }
  throw new ApiError('连接提前断开，请在「我的作品」中确认生成结果或自动退还状态', 502)
}

/** 判断 SSE 异常是否属于可转后台轮询恢复的传输层中断（服务端显式终态错误 / 4xx / 已退款 / 主动取消均不误判为断网） */
export function isRecoverableStreamDisconnect(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return false
  if (err instanceof ApiError) {
    if (err.refunded) return false
    return err.status === 502 || err.status === 503 || err.status === 504
  }
  return true
}

// ---------------------------------------------------------------------------
// 灵感画廊 API（公共画廊 / 个人画廊投稿 / 管理端审核与 X 推文导入）
// ---------------------------------------------------------------------------

export function fetchPublicGalleryItemsApi(params?: {
  sort?: GallerySortOrder
  source?: 'all' | GalleryItemSourceType
  kind?: 'all' | GalleryCreationKind
  category?: string
  aspectRatio?: string
  q?: string
  seed?: number
  homeSafe?: boolean
  limit?: number
  offset?: number
}): Promise<GalleryListResponse> {
  const sp = new URLSearchParams()
  if (params?.sort) sp.set('sort', params.sort)
  if (params?.source && params.source !== 'all') sp.set('source', params.source)
  if (params?.kind && params.kind !== 'all') sp.set('kind', params.kind)
  if (params?.category && params.category !== '全部') sp.set('category', params.category)
  if (params?.aspectRatio && params.aspectRatio !== 'all') sp.set('aspectRatio', params.aspectRatio)
  if (params?.q) sp.set('q', params.q)
  if (params?.seed) sp.set('seed', String(params.seed))
  if (params?.homeSafe) sp.set('homeSafe', '1')
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return requestJson(`/api/gallery/items${qs ? `?${qs}` : ''}`)
}

export function fetchGalleryItemDetailApi(id: string): Promise<{ item: GalleryItemDTO }> {
  return requestJson(`/api/gallery/items/${encodeURIComponent(id)}`)
}

export function fetchMyGalleryItemsApi(limit = 60, offset = 0): Promise<GalleryListResponse> {
  return requestJson(`/api/gallery/mine?limit=${limit}&offset=${offset}`)
}

export function publishToGalleryApi(payload: {
  jobId: string
  title?: string
  category?: string
  tags?: string[] | string
  promptPublic?: boolean
  promptZh?: string
}): Promise<{ ok: boolean; item: GalleryItemDTO | null }> {
  return requestJson('/api/gallery/publish', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function withdrawMyGalleryItemApi(
  id: string
): Promise<{ ok: boolean; item: GalleryItemDTO | null }> {
  return requestJson(`/api/gallery/mine/${encodeURIComponent(id)}/withdraw`, {
    method: 'POST',
  })
}

export function deleteMyGalleryItemApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/gallery/mine/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function toggleGalleryLikeApi(
  itemId: string
): Promise<{ ok: boolean; liked: boolean; likeCount: number }> {
  return requestJson(`/api/gallery/items/${encodeURIComponent(itemId)}/like`, {
    method: 'POST',
  })
}

export function toggleGalleryBookmarkApi(
  itemId: string
): Promise<{ ok: boolean; bookmarked: boolean; bookmarkCount: number }> {
  return requestJson(`/api/gallery/items/${encodeURIComponent(itemId)}/bookmark`, {
    method: 'POST',
  })
}

export function fetchMyGalleryBookmarksApi(limit = 60, offset = 0): Promise<GalleryListResponse> {
  return requestJson(`/api/gallery/bookmarks?limit=${limit}&offset=${offset}`)
}

export function fetchGalleryCommentsApi(
  itemId: string
): Promise<{ items: GalleryCommentDTO[] }> {
  return requestJson(`/api/gallery/items/${encodeURIComponent(itemId)}/comments`)
}

export function createGalleryCommentApi(
  itemId: string,
  payload: { content: string; replyToId?: string | null }
): Promise<{ ok: boolean; comment: GalleryCommentDTO; commentCount: number }> {
  return requestJson(`/api/gallery/items/${encodeURIComponent(itemId)}/comments`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function deleteGalleryCommentApi(
  commentId: string
): Promise<{ ok: boolean; commentCount: number }> {
  return requestJson(`/api/gallery/comments/${encodeURIComponent(commentId)}`, {
    method: 'DELETE',
  })
}


export interface CanvasProjectPayload {
  id: string
  name: string
  updatedAt: number
  bgPattern: 'dots' | 'grid' | 'blank'
  pan: { x: number; y: number }
  zoom: number
  nodes: unknown[]
  edges: unknown[]
}

export function fetchCloudCanvasProjectsApi(): Promise<{ projects: CanvasProjectPayload[] }> {
  return requestJson('/api/canvas/projects')
}

export function saveCloudCanvasProjectApi(
  project: CanvasProjectPayload
): Promise<{ ok: boolean; project: CanvasProjectPayload }> {
  return requestJson(`/api/canvas/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    body: JSON.stringify(project),
  })
}

export function deleteCloudCanvasProjectApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/canvas/projects/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchUserAssetsApi(
  dimension?: UserAssetDimension
): Promise<{ assets: UserAssetDTO[] }> {
  const qs = dimension ? `?dimension=${encodeURIComponent(dimension)}` : ''
  return requestJson(`/api/assets${qs}`)
}

export function createUserAssetApi(payload: {
  dimension: UserAssetDimension
  assetFormat?: UserAssetFormat
  subType?: string
  title: string
  r2Key?: string | null
  imageUrl?: string | null
  promptPayload?: string
  tags?: string[]
  palette?: string[]
  sourceJobId?: string | null
}): Promise<{ asset: UserAssetDTO }> {
  return requestJson('/api/assets', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateUserAssetApi(
  id: string,
  payload: { title?: string; dimension?: UserAssetDimension }
): Promise<{ asset: UserAssetDTO | null }> {
  return requestJson(`/api/assets/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteUserAssetApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/assets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function analyzePrototypeAssetApi(
  r2Key: string
): Promise<{ analysis: PrototypeAnalysisResult }> {
  return requestJson('/api/assets/analyze', {
    method: 'POST',
    body: JSON.stringify({ r2Key }),
  })
}

export function nameExtractedAssetsApi(
  r2Key: string
): Promise<{
  titles: Partial<Record<'pose' | 'costume' | 'portrait' | 'scene', string>>
  cached?: boolean
  fallback?: boolean
}> {
  return requestJson('/api/assets/name-extracts', {
    method: 'POST',
    body: JSON.stringify({ r2Key }),
  })
}

export function fetchDailyCheckinStatusApi(): Promise<DailyCheckinStatusDTO> {
  return requestJson('/api/account/checkin-status')
}

export function claimDailyCheckinApi(): Promise<{
  ok: boolean
  credits: number
  nextRewardCredits: number
  streakDays: number
  totalCheckins: number
  creditBalance: number
  checkinDate: string
}> {
  return requestJson('/api/account/checkin', { method: 'POST' })
}

export function fetchNotificationsApi(): Promise<{
  items: NotificationItemDTO[]
  unreadCount: number
}> {
  return requestJson('/api/notifications')
}

export function markNotificationReadApi(id: string): Promise<{ ok: boolean }> {
  return requestJson('/api/notifications/read', {
    method: 'POST',
    body: JSON.stringify({ id }),
  })
}

export function markAllNotificationsReadApi(): Promise<{ ok: boolean }> {
  return requestJson('/api/notifications/read-all', { method: 'POST' })
}

export function fetchMyFeedbackApi(): Promise<{ items: UserFeedbackDTO[] }> {
  return requestJson('/api/feedback')
}

export function submitFeedbackApi(payload: {
  category: FeedbackCategory
  title: string
  content: string
}): Promise<{ ok: boolean; item: UserFeedbackDTO; rewardedCredits?: number }> {
  return requestJson('/api/feedback', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchPublicStatusApi(
  range: PublicStatusRange = '24h'
): Promise<PublicServiceStatusDTO> {
  return requestJson(`/api/status?range=${encodeURIComponent(range)}`)
}


/* ========================= 我的演员卡（Cast Deck） ========================= */

export function fetchCharactersApi(): Promise<{ characters: UserCharacterDTO[] }> {
  return requestJson('/api/characters')
}

export function fetchCharacterDetailApi(
  id: string
): Promise<{ character: UserCharacterDTO; items: UserCharacterItemDTO[] }> {
  return requestJson(`/api/characters/${encodeURIComponent(id)}`)
}

export function createCharacterApi(payload: {
  name: string
  tagline?: string
  identityPrompt?: string
  coverUrl: string
  coverR2Key?: string | null
  tags?: string[]
  initialItemKind?: CharacterItemKind
  initialItemTitle?: string
  sourceJobId?: string | null
}): Promise<{ character: UserCharacterDTO; rewardedCredits?: number }> {
  return requestJson('/api/characters', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateCharacterApi(
  id: string,
  payload: Partial<{
    name: string
    tagline: string
    identityPrompt: string
    coverUrl: string
    coverR2Key: string | null
    anchorItemId: string | null
    tags: string[]
  }>
): Promise<{ character: UserCharacterDTO }> {
  return requestJson(`/api/characters/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteCharacterApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/characters/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function addCharacterItemApi(
  characterId: string,
  payload: {
    kind: CharacterItemKind
    title?: string
    imageUrl: string
    r2Key?: string | null
    sourceJobId?: string | null
    sourceAssetId?: string | null
    setAsAnchor?: boolean
  }
): Promise<{ item: UserCharacterItemDTO; alreadyExists: boolean; promotedToAnchor?: boolean }> {
  return requestJson(`/api/characters/${encodeURIComponent(characterId)}/items`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateCharacterItemApi(
  characterId: string,
  itemId: string,
  payload: Partial<{ kind: CharacterItemKind; title: string }>
): Promise<{ item: UserCharacterItemDTO; promotedToAnchor?: boolean }> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/items/${encodeURIComponent(itemId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  )
}

export function removeCharacterItemApi(
  characterId: string,
  itemId: string
): Promise<{ ok: boolean; coverUrl?: string }> {
  return requestJson(
    `/api/characters/${encodeURIComponent(characterId)}/items/${encodeURIComponent(itemId)}`,
    { method: 'DELETE' }
  )
}

export interface DecomposedCanvasLayerDTO {
  index: number
  label: string
  imageUrl: string
  r2Key: string
}

async function requestJsonOrSse<T>(
  url: string,
  init?: RequestInit,
  handlers?: { onStarted?: (info: { jobId: string }) => void; signal?: AbortSignal }
): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    signal: handlers?.signal ?? init?.signal,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })
  const contentType = res.headers.get('content-type') || ''
  if (!contentType.includes('text/event-stream')) {
    const text = await res.text()
    let data: any = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = {}
    }
    if (!res.ok) {
      const fallbackMsg =
        res.status === 502 || res.status === 504
          ? '服务连接超时，请稍后重试'
          : `请求失败 (HTTP ${res.status})`
      throw new ApiError(data?.error?.message || fallbackMsg, res.status, data?.error?.code)
    }
    return data as T
  }

  const reader = res.body?.getReader()
  if (!reader) throw new ApiError('流式响应不可用，请重试', 502)
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let doneData: T | null = null
  let streamErr: string | null = null

  const consumeBlock = (block: string) => {
    const lines = block.split(/\r?\n/)
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (dataLines.length === 0) return
    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData)
      if (eventName === 'started' && typeof parsed?.jobId === 'string' && parsed.jobId) {
        handlers?.onStarted?.({ jobId: parsed.jobId })
      } else if (eventName === 'done') doneData = parsed as T
      else if (eventName === 'error') streamErr = parsed?.message || '任务执行失败'
    } catch {
      if (eventName === 'error') streamErr = rawData || '任务执行失败'
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (value) buffer += decoder.decode(value, { stream: !done })
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const block of parts) consumeBlock(block)
    if (done) {
      if (buffer.trim()) consumeBlock(buffer)
      break
    }
  }

  if (streamErr) throw new ApiError(streamErr, 500)
  if (doneData !== null) return doneData
  throw new ApiError('连接提前断开，请稍后在「我的作品」中查看结果', 502)
}

export function decomposeCanvasLayersApi(
  payload: {
    idempotencyKey?: string
    imageUrl: string
    r2Key?: string
    profileId?: string
    layerSpec?: string
  },
  handlers?: { onStarted?: (info: { jobId: string }) => void; signal?: AbortSignal }
): Promise<{
  jobId: string
  layers: DecomposedCanvasLayerDTO[]
  creditsCost: number
  creditBalance: number
}> {
  return requestJsonOrSse(
    '/api/canvas/decompose-layers',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    handlers
  )
}

export function generateLayeredSvgApi(
  payload: {
    idempotencyKey?: string
    prompt: string
    aspectRatio?: GenerationAspectRatio
    imageUrl?: string
    r2Key?: string
    provider?: 'gemini' | 'gpt'
    profileId?: string
  },
  handlers?: { onStarted?: (info: { jobId: string }) => void; signal?: AbortSignal }
): Promise<{
  jobId: string
  svgUrl: string
  svgText: string
  previewUrl: string | null
  creditsCost: number
  creditBalance: number
}> {
  return requestJsonOrSse(
    '/api/canvas/layered-svg',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    handlers
  )
}
