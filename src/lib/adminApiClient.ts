import { requestJson } from '@/lib/apiClient'
import type {
  AiParsePostResult,
  AdminGalleryNsfwScanBatchResult,
  AdminGalleryNsfwScanStatus,
  AdminGalleryStatsSummary,
  AdminJobsStatsSummary,
  AdminOverviewPayload,
  AdminProviderSlotDTO,
  AdminQueueSnapshotDTO,
  AdminR2CleanupReport,
  AdminR2CleanupResult,
  AdminUserItem,
  AdminWechatConfigDTO,
  CreditLedgerItem,
  GalleryAssetTarget,
  GalleryCommentDTO,
  GalleryCreationKind,
  GalleryItemDTO,
  GalleryItemSourceType,
  GalleryItemStatus,
  GallerySyncSourcePlatform,
  GenerationHistoryItem,
  ImageProviderId,
  InviteCodeItem,
  ParsedExternalPostPreview,
  ParsedXTweetPreview,
  PlatformConfig,
  ProfileResolutionOption,
  PublicUser,
  RawPostBundle,
  RedeemCodeItem,
  ReferenceDescriptionDTO,
  ReferenceDescriptionKind,
  StaticSiteSyncResult,
  StudioAspectRatio,
  StudioResolution,
  SupplierAuthMode,
  SupplierDTO,
  SupplierQueriedModel,
  UserRole,
  UserStatus,
  XSyncSourceDTO,
  AnnouncementCategory,
  AnnouncementDTO,
  FeedbackStatus,
  UserFeedbackDTO,
} from '@/types/gallery'

// ---------------------------------------------------------------------------
// 管理端接口
// ---------------------------------------------------------------------------

export function fetchAdminMeApi(): Promise<{
  user: PublicUser | null
  frontendUser: PublicUser | null
}> {
  return requestJson('/api/admin/me')
}

export function adminLoginApi(payload: {
  account: string
  password: string
}): Promise<{ user: PublicUser }> {
  return requestJson('/api/admin/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function adminLogoutApi(): Promise<{ ok: boolean }> {
  return requestJson('/api/admin/logout', {
    method: 'POST',
  })
}

export function fetchAdminBootstrapStatusApi(): Promise<{
  needsSetup: boolean
  requiresSetupToken: boolean
  remoteBlocked: boolean
}> {
  return requestJson('/api/admin/bootstrap-status')
}

export function bootstrapAdminApi(payload: {
  username: string
  password: string
  setupToken?: string
}): Promise<{ user: PublicUser }> {
  return requestJson('/api/admin/bootstrap', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminOverviewApi(): Promise<AdminOverviewPayload> {
  return requestJson('/api/admin/overview')
}

export function fetchAdminR2CleanupApi(): Promise<AdminR2CleanupReport> {
  return requestJson('/api/admin/r2-cleanup')
}

export function runAdminR2CleanupApi(): Promise<AdminR2CleanupResult> {
  return requestJson('/api/admin/r2-cleanup', {
    method: 'POST',
  })
}

export function fetchAdminSuppliersApi(): Promise<{ suppliers: SupplierDTO[] }> {
  return requestJson('/api/admin/suppliers')
}

export function createAdminSupplierApi(payload: {
  name: string
  authMode?: SupplierAuthMode
  baseUrl: string
  apiKey?: string
  keyLabel?: string
  rawKeysText?: string
  oauthSessionIds?: string[]
  models?: string[]
  enabled?: boolean
  note?: string
}): Promise<{
  suppliers: SupplierDTO[]
  createdSupplierId?: string
  addedCount?: number
  skippedCount?: number
}> {
  return requestJson('/api/admin/suppliers', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminSupplierApi(
  id: string,
  payload: {
    name?: string
    authMode?: SupplierAuthMode
    baseUrl?: string
    apiKey?: string
    keys?: Array<{ label?: string; apiKey: string }>
    rawKeysText?: string
    models?: string[]
    clearApiKey?: boolean
    enabled?: boolean
    note?: string
  }
): Promise<{ suppliers: SupplierDTO[] }> {
  return requestJson(`/api/admin/suppliers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export interface SupplierModelsQueryResult {
  ok: boolean
  status: number | null
  latencyMs: number
  endpointUrl: string
  models: SupplierQueriedModel[]
  message: string
}

export function queryAdminSupplierModelsApi(payload: {
  supplierId?: string
  authMode?: SupplierAuthMode
  baseUrl: string
  apiKey?: string
  rawKeysText?: string
  oauthSessionIds?: string[]
}): Promise<SupplierModelsQueryResult> {
  return requestJson('/api/admin/suppliers/query-models', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function addAdminSupplierKeysApi(
  supplierId: string,
  payload: {
    rawKeysText?: string
    apiKey?: string
    label?: string
    keys?: Array<{ label?: string; apiKey: string }>
  }
): Promise<{ suppliers: SupplierDTO[]; addedCount: number; skippedCount: number }> {
  return requestJson(`/api/admin/suppliers/${encodeURIComponent(supplierId)}/keys`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminSupplierKeyApi(
  supplierId: string,
  keyId: string,
  payload: {
    label?: string
    enabled?: boolean
    apiKey?: string
    clearCooldown?: boolean
  }
): Promise<{ suppliers: SupplierDTO[] }> {
  return requestJson(
    `/api/admin/suppliers/${encodeURIComponent(supplierId)}/keys/${encodeURIComponent(keyId)}`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  )
}

export function deleteAdminSupplierKeyApi(
  supplierId: string,
  keyId: string
): Promise<{ suppliers: SupplierDTO[] }> {
  return requestJson(
    `/api/admin/suppliers/${encodeURIComponent(supplierId)}/keys/${encodeURIComponent(keyId)}`,
    {
      method: 'DELETE',
    }
  )
}

export function deleteAdminSupplierApi(id: string): Promise<{ suppliers: SupplierDTO[] }> {
  return requestJson(`/api/admin/suppliers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export interface SupplierKeyTestResult {
  keyId: string
  label: string
  apiKeyHint: string
  ok: boolean
  status: number | null
  latencyMs: number
  message: string
}

export function testAdminSupplierApi(
  id: string,
  keyId?: string
): Promise<{
  ok: boolean
  status: number | null
  latencyMs: number
  message: string
  results?: SupplierKeyTestResult[]
}> {
  return requestJson(`/api/admin/suppliers/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    ...(keyId ? { body: JSON.stringify({ keyId }) } : {}),
  })
}

export interface DraftOAuthAccountSummary {
  sessionId: string
  label: string
  accountHint: string
  accountId: string
  expiresAt: number
}

export interface SupplierOAuthDeviceStartResult {
  sessionId: string
  flowType: 'device_code'
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  intervalSec: number
  expiresAt: number
}

export interface SupplierOAuthDevicePollResult {
  status: 'pending' | 'completed' | 'expired' | 'failed'
  intervalSec?: number
  error?: string
  keyId?: string
  updatedExisting?: boolean
  draftAccount?: DraftOAuthAccountSummary
  suppliers?: SupplierDTO[]
}

export interface SupplierOAuthPkceStartResult {
  sessionId: string
  flowType: 'pkce'
  authorizeUrl: string
  redirectUri: string
  expiresAt: number
}

export interface SupplierOAuthCompleteResult {
  keyId?: string
  updatedExisting?: boolean
  draftAccount?: DraftOAuthAccountSummary
  suppliers?: SupplierDTO[]
}

export function startAdminSupplierOAuthDeviceApi(payload: {
  supplierId?: string
  authMode?: SupplierAuthMode
  label?: string
}): Promise<SupplierOAuthDeviceStartResult> {
  return requestJson('/api/admin/suppliers/oauth/device/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function pollAdminSupplierOAuthDeviceApi(payload: {
  supplierId?: string
  sessionId: string
}): Promise<SupplierOAuthDevicePollResult> {
  return requestJson('/api/admin/suppliers/oauth/device/poll', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function startAdminSupplierOAuthPkceApi(payload: {
  supplierId?: string
  authMode?: SupplierAuthMode
  label?: string
}): Promise<SupplierOAuthPkceStartResult> {
  return requestJson('/api/admin/suppliers/oauth/pkce/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function completeAdminSupplierOAuthPkceApi(payload: {
  supplierId?: string
  sessionId: string
  callbackInput: string
}): Promise<SupplierOAuthCompleteResult> {
  return requestJson('/api/admin/suppliers/oauth/pkce/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function importAdminSupplierOAuthJsonApi(payload: {
  supplierId?: string
  authMode?: SupplierAuthMode
  rawJson: string
  label?: string
}): Promise<SupplierOAuthCompleteResult> {
  return requestJson('/api/admin/suppliers/oauth/import', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function refreshAdminSupplierKeyTokenApi(
  supplierId: string,
  keyId: string
): Promise<{ ok: boolean; expiresAt: number; message: string; suppliers: SupplierDTO[] }> {
  return requestJson(
    `/api/admin/suppliers/${encodeURIComponent(supplierId)}/keys/${encodeURIComponent(keyId)}/refresh`,
    { method: 'POST' }
  )
}

export function fetchAdminProvidersApi(): Promise<{
  slots: AdminProviderSlotDTO[]
  suppliers: SupplierDTO[]
}> {
  return requestJson('/api/admin/providers')
}

export function updateAdminProviderSlotApi(
  id: ImageProviderId,
  patch: { enabled?: boolean; creditCost?: number }
): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(id)}/slot`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  })
}

export interface AdminProfilePayload {
  displayName?: string
  badge?: string
  tagline?: string
  defaultModel?: string
  defaultCustomModel?: string
  enabled?: boolean
  isDefault?: boolean
  creditCost?: number
  defaultResolution?: StudioResolution | null
  resolutions?: ProfileResolutionOption[]
  sortOrder?: number
}

export function createAdminProfileApi(
  providerId: ImageProviderId,
  payload: AdminProfilePayload
): Promise<{ slots: AdminProviderSlotDTO[]; createdProfileId?: string }> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(providerId)}/profiles`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminProfileApi(
  profileId: string,
  payload: AdminProfilePayload
): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/profiles/${encodeURIComponent(profileId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminProfileApi(
  profileId: string
): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  })
}

export function createAdminChannelApi(
  providerId: ImageProviderId,
  payload: {
    profileId?: string
    supplierId: string
    keyIds?: string[]
    name: string
    enabled: boolean
    model: string
    customModel: string
    priority: number
    params: Record<string, unknown>
  }
): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/providers/${encodeURIComponent(providerId)}/channels`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminChannelApi(
  channelId: string,
  payload: {
    profileId?: string
    supplierId?: string
    keyIds?: string[]
    name?: string
    enabled?: boolean
    model?: string
    customModel?: string
    priority?: number
    params?: Record<string, unknown>
  }
): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/channels/${encodeURIComponent(channelId)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminChannelApi(channelId: string): Promise<{ slots: AdminProviderSlotDTO[] }> {
  return requestJson(`/api/admin/channels/${encodeURIComponent(channelId)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminSettingsApi(): Promise<{ platform: PlatformConfig }> {
  return requestJson('/api/admin/settings')
}

export function updateAdminSettingsApi(patch: Partial<PlatformConfig>): Promise<{ platform: PlatformConfig }> {
  return requestJson('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  })
}

export function fetchAdminWechatApi(): Promise<{ wechat: AdminWechatConfigDTO }> {
  return requestJson('/api/admin/wechat')
}

export function updateAdminWechatApi(payload: {
  enabled?: boolean
  appId?: string
  appSecret?: string
  clearAppSecret?: boolean
  callbackBaseUrl?: string
}): Promise<{ wechat: AdminWechatConfigDTO }> {
  return requestJson('/api/admin/wechat', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function uploadAdminStylePreviewApi(params: {
  file: Blob
  filename: string
}): Promise<{
  r2Key: string
  url: string
  mimeType: string
  bytes: number
}> {
  const form = new FormData()
  form.append('file', params.file, params.filename)
  return requestJson('/api/admin/style-preview', {
    method: 'POST',
    body: form,
  })
}

export function fetchAdminUsersApi(
  q = '',
  limit = 50,
  offset = 0,
  filter: 'all' | 'active' | 'disabled' | 'admin' | 'nsfw' = 'all'
): Promise<{
  users: AdminUserItem[]
  total: number
}> {
  const qs = new URLSearchParams({
    q,
    limit: String(limit),
    offset: String(offset),
    filter,
  })
  return requestJson(`/api/admin/users?${qs.toString()}`)
}

export function createAdminUserApi(payload: {
  username: string
  password: string
  displayName?: string
  adminNote?: string
  email?: string
  initialCredits?: number
  role?: UserRole
  allowNsfw?: boolean
}): Promise<{ user: AdminUserItem }> {
  return requestJson('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminUserApi(
  userId: string,
  patch: {
    displayName?: string
    adminNote?: string
    newPassword?: string
    status?: UserStatus
    role?: UserRole
    allowNsfw?: boolean
  }
): Promise<{ user: AdminUserItem | null }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export function adjustUserCreditsApi(
  userId: string,
  delta: number,
  note: string
): Promise<{ creditBalance: number }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(userId)}/credits`, {
    method: 'POST',
    body: JSON.stringify({ delta, note }),
  })
}

export function updateUserStatusApi(
  userId: string,
  patch: { status?: UserStatus; role?: UserRole }
): Promise<{ user: PublicUser | null }> {
  return requestJson(`/api/admin/users/${encodeURIComponent(userId)}/status`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export function fetchAdminLedgerApi(params?: {
  limit?: number
  offset?: number
  q?: string
  type?: string
}): Promise<{ items: CreditLedgerItem[]; total: number }> {
  const qs = new URLSearchParams()
  if (params?.limit !== undefined) qs.set('limit', String(params.limit))
  if (params?.offset !== undefined) qs.set('offset', String(params.offset))
  if (params?.q) qs.set('q', params.q)
  if (params?.type && params.type !== 'all') qs.set('type', params.type)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return requestJson(`/api/admin/ledger${suffix}`)
}

export function fetchAdminRedeemCodesApi(params?: {
  limit?: number
  offset?: number
  filter?: 'all' | 'active' | 'exhausted' | 'disabled' | 'expired'
  q?: string
}): Promise<{
  codes: RedeemCodeItem[]
  total: number
  counts: {
    all: number
    active: number
    exhausted: number
    disabled: number
    expired: number
  }
}> {
  const qs = new URLSearchParams()
  if (params?.limit !== undefined) qs.set('limit', String(params.limit))
  if (params?.offset !== undefined) qs.set('offset', String(params.offset))
  if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter)
  if (params?.q) qs.set('q', params.q)
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return requestJson(`/api/admin/redeem-codes${suffix}`)
}

export function createAdminRedeemCodesApi(payload: {
  count: number
  credits: number
  maxUses: number
  expiresDays?: number | null
  prefix?: string
  note?: string
}): Promise<{ codes: RedeemCodeItem[] }> {
  return requestJson('/api/admin/redeem-codes', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function toggleAdminRedeemCodeApi(
  id: string,
  status: 'active' | 'disabled'
): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/redeem-codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export function deleteAdminRedeemCodeApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/redeem-codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminInviteCodesApi(params?: {
  limit?: number
  offset?: number
  filter?: 'all' | 'active' | 'exhausted' | 'disabled' | 'expired'
  q?: string
}): Promise<{
  codes: InviteCodeItem[]
  total: number
  counts: {
    all: number
    active: number
    exhausted: number
    disabled: number
    expired: number
  }
}> {
  const qs = new URLSearchParams()
  if (params?.limit) qs.set('limit', String(params.limit))
  if (params?.offset) qs.set('offset', String(params.offset))
  if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter)
  if (params?.q) qs.set('q', params.q)
  return requestJson(`/api/admin/invite-codes${qs.toString() ? `?${qs.toString()}` : ''}`)
}

export function createAdminInviteCodesApi(payload: {
  count: number
  maxUses: number
  expiresDays?: number | null
  prefix?: string
  note?: string
}): Promise<{ codes: InviteCodeItem[] }> {
  return requestJson('/api/admin/invite-codes', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function toggleAdminInviteCodeApi(
  id: string,
  status: 'active' | 'disabled'
): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/invite-codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export function deleteAdminInviteCodeApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/invite-codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminGenerationsApi(params?: {
  status?: string
  provider?: string
  q?: string
  limit?: number
  offset?: number
}): Promise<{ items: GenerationHistoryItem[]; total: number; stats: AdminJobsStatsSummary }> {
  const qs = new URLSearchParams()
  if (params?.status) qs.set('status', params.status)
  if (params?.provider) qs.set('provider', params.provider)
  if (params?.q) qs.set('q', params.q)
  if (params?.limit !== undefined) qs.set('limit', String(params.limit))
  if (params?.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return requestJson(`/api/admin/generations${suffix}`)
}

export function fetchAdminGenerationByIdApi(id: string): Promise<{ job: GenerationHistoryItem }> {
  return requestJson(`/api/admin/generations/${encodeURIComponent(id)}`)
}

export function fetchAdminQueueApi(): Promise<AdminQueueSnapshotDTO> {
  return requestJson('/api/admin/queue')
}

export function reconcileAdminQueueApi(): Promise<{
  ok: boolean
  reapedProcessing: number
  reapedQueued: number
  promotedCount: number
}> {
  return requestJson('/api/admin/queue/reconcile', {
    method: 'POST',
  })
}

export function cancelAdminQueueJobApi(
  id: string,
  opts?: { forceProcessing?: boolean; reason?: string }
): Promise<{ ok: boolean; refunded: number | boolean; mode: string }> {
  return requestJson(`/api/admin/queue/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(opts ?? {}),
  })
}

export function fetchAdminReferenceDescriptionsApi(params?: {
  kind?: 'all' | ReferenceDescriptionKind
  q?: string
  limit?: number
  offset?: number
}): Promise<{
  items: ReferenceDescriptionDTO[]
  total: number
  poseCount: number
  costumeCount: number
  portraitCount: number
  extraCount: number
}> {
  const qs = new URLSearchParams()
  if (params?.kind && params.kind !== 'all') qs.set('kind', params.kind)
  if (params?.q) qs.set('q', params.q)
  if (params?.limit !== undefined) qs.set('limit', String(params.limit))
  if (params?.offset !== undefined) qs.set('offset', String(params.offset))
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return requestJson(`/api/admin/reference-descriptions${suffix}`)
}

export function transcribeAdminReferenceDescriptionApi(payload: {
  kind: ReferenceDescriptionKind
  previewPath: string
  sourceLabel?: string
  description?: string
}): Promise<{
  item: ReferenceDescriptionDTO | null
  description?: string
  cacheHit?: boolean
  visionModel?: string
}> {
  return requestJson('/api/admin/reference-descriptions/transcribe', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminReferenceDescriptionApi(
  id: string,
  payload: { description: string; sourceLabel?: string }
): Promise<{ item: ReferenceDescriptionDTO }> {
  return requestJson(`/api/admin/reference-descriptions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function regenerateAdminReferenceDescriptionApi(
  id: string
): Promise<{ item: ReferenceDescriptionDTO }> {
  return requestJson(
    `/api/admin/reference-descriptions/${encodeURIComponent(id)}/regenerate`,
    { method: 'POST' }
  )
}

export function deleteAdminReferenceDescriptionApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/reference-descriptions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminGalleryApi(params?: {
  status?: 'all' | GalleryItemStatus
  assetTarget?: 'all' | GalleryAssetTarget
  source?: 'all' | GalleryItemSourceType
  kind?: 'all' | GalleryCreationKind
  nsfw?: 'all' | 'sfw' | 'nsfw'
  q?: string
  limit?: number
  offset?: number
}): Promise<{
  items: GalleryItemDTO[]
  total: number
  stats: AdminGalleryStatsSummary
  ingestKeyConfigured: boolean
}> {
  const sp = new URLSearchParams()
  if (params?.status && params.status !== 'all') sp.set('status', params.status)
  if (params?.assetTarget && params.assetTarget !== 'all') sp.set('assetTarget', params.assetTarget)
  if (params?.source && params.source !== 'all') sp.set('source', params.source)
  if (params?.kind && params.kind !== 'all') sp.set('kind', params.kind)
  if (params?.nsfw && params.nsfw !== 'all') sp.set('nsfw', params.nsfw)
  if (params?.q) sp.set('q', params.q)
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return requestJson(`/api/admin/gallery${qs ? `?${qs}` : ''}`)
}

export function updateAdminGalleryItemApi(
  id: string,
  payload: {
    status?: GalleryItemStatus
    assetTarget?: GalleryAssetTarget
    creationKind?: GalleryCreationKind
    title?: string
    promptText?: string
    promptZh?: string
    promptPublic?: boolean
    category?: string
    tags?: string[] | string
    aspectRatio?: StudioAspectRatio
    profileName?: string | null
    isFeatured?: boolean
    isNsfw?: boolean
    reviewNote?: string
  }
): Promise<{ ok: boolean; item: GalleryItemDTO | null }> {
  return requestJson(`/api/admin/gallery/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminGalleryItemApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/gallery/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function inferAdminGalleryPromptApi(
  id: string,
  payload: { includeOriginalPrompt: boolean; currentPrompt?: string }
): Promise<{ ok: boolean; prompt: string; visionModel?: string }> {
  return requestJson(`/api/admin/gallery/${encodeURIComponent(id)}/infer-prompt`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export interface AdminGalleryBatchEditPatch {
  title?: string
  status?: GalleryItemStatus
  assetTarget?: GalleryAssetTarget
  creationKind?: 't2i' | 'i2i_redraw' | 'visual_ref'
  category?: string
  aspectRatio?: StudioAspectRatio
  profileName?: string | null
  promptText?: string
  isFeatured?: boolean
  isNsfw?: boolean
  reviewNote?: string
}

export function batchAdminGalleryItemsApi(payload: {
  ids: string[]
  action: 'publish' | 'hide' | 'reject' | 'feature' | 'unfeature' | 'mark_nsfw' | 'unmark_nsfw' | 'delete' | 'edit'
  reviewNote?: string
  patch?: AdminGalleryBatchEditPatch
}): Promise<{ ok: boolean; affected: number }> {
  return requestJson('/api/admin/gallery/batch', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function parseAdminXTweetApi(url: string): Promise<{ preview: ParsedXTweetPreview }> {
  return requestJson('/api/admin/gallery/parse-x', {
    method: 'POST',
    body: JSON.stringify({ url }),
  })
}

export function parseAdminExternalPostApi(
  url: string
): Promise<{ preview: ParsedExternalPostPreview }> {
  return requestJson('/api/admin/gallery/parse-post', {
    method: 'POST',
    body: JSON.stringify({ url }),
  })
}

export function importAdminExternalPostApi(payload: {
  platform: 'x' | 'linux_do' | 'editorial'
  creationKind?: 't2i' | 'i2i_redraw' | 'visual_ref'
  postUrl?: string
  externalId?: string
  tweetId?: string
  authorHandle?: string
  authorName?: string
  authorAvatar?: string | null
  title?: string
  promptText?: string
  promptZh?: string
  imageUrl?: string
  imageBase64?: string
  width?: number
  height?: number
  referenceImages?: Array<{
    imageUrl?: string
    imageBase64?: string
    width?: number
    height?: number
    label?: string
  }>
  aspectRatio?: StudioAspectRatio
  category?: string
  tags?: string[] | string
  publishNow?: boolean
  isFeatured?: boolean
}): Promise<{ ok: boolean; item: GalleryItemDTO | null }> {
  return requestJson('/api/admin/gallery/import-post', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function importAdminXTweetApi(payload: {
  tweetUrl?: string
  tweetId?: string
  authorHandle?: string
  authorName?: string
  authorAvatar?: string | null
  title?: string
  promptText: string
  promptZh?: string
  imageUrl: string
  width?: number
  height?: number
  aspectRatio?: StudioAspectRatio
  category?: string
  tags?: string[] | string
  publishNow?: boolean
  isFeatured?: boolean
}): Promise<{ ok: boolean; item: GalleryItemDTO | null }> {
  return requestJson('/api/admin/gallery/import-x', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function aiParseAdminGalleryPostApi(
  bundle: Partial<RawPostBundle>
): Promise<{ ok: boolean; result: AiParsePostResult }> {
  return requestJson('/api/admin/gallery/ai-parse', {
    method: 'POST',
    body: JSON.stringify(bundle),
  })
}

export function syncAdminStaticGallerySiteApi(payload: {
  siteUrl: string
  limit?: number
  publishNow?: boolean
  isFeatured?: boolean
  excludeExternalIds?: string[]
}): Promise<{ ok: boolean; result: StaticSiteSyncResult }> {
  return requestJson('/api/admin/gallery/sync-static-site', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminCollectorKeyApi(): Promise<{
  ok: boolean
  key: string
  source: 'env' | 'db' | 'none'
}> {
  return requestJson('/api/admin/gallery/collector-key')
}

export function rotateAdminCollectorKeyApi(): Promise<{
  ok: boolean
  key: string
  source: 'env' | 'db' | 'none'
}> {
  return requestJson('/api/admin/gallery/collector-key/rotate', {
    method: 'POST',
  })
}

export function fetchAdminGalleryNsfwScanStatusApi(): Promise<{
  ok: boolean
  status: AdminGalleryNsfwScanStatus
}> {
  return requestJson('/api/admin/gallery/nsfw-scan/status')
}

export function runAdminGalleryNsfwScanBatchApi(
  options: number | { batchSize?: number; authorHandle?: string; offset?: number } = 8
): Promise<{
  ok: boolean
  result: AdminGalleryNsfwScanBatchResult
}> {
  const payload = typeof options === 'number' ? { batchSize: options } : options
  return requestJson('/api/admin/gallery/nsfw-scan/run', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminXSyncSourcesApi(): Promise<{ items: XSyncSourceDTO[] }> {
  return requestJson('/api/admin/gallery/x-sources')
}

export function createAdminXSyncSourceApi(payload: {
  platform?: GallerySyncSourcePlatform
  handle: string
  displayName?: string
  sourceUrl?: string
  parserRule?: string
  autoPublish?: boolean
  defaultNsfw?: boolean
  note?: string
}): Promise<{ ok: boolean; source: XSyncSourceDTO | null }> {
  return requestJson('/api/admin/gallery/x-sources', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminXSyncSourceApi(
  id: string,
  payload: {
    platform?: GallerySyncSourcePlatform
    displayName?: string
    sourceUrl?: string
    parserRule?: string
    autoPublish?: boolean
    defaultNsfw?: boolean
    enabled?: boolean
    note?: string
  }
): Promise<{ ok: boolean; source: XSyncSourceDTO | null }> {
  return requestJson(`/api/admin/gallery/x-sources/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminXSyncSourceApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/gallery/x-sources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminGalleryCommentsApi(params?: {
  q?: string
  limit?: number
  offset?: number
}): Promise<{ items: GalleryCommentDTO[]; total: number }> {
  const sp = new URLSearchParams()
  if (params?.q?.trim()) sp.set('q', params.q.trim())
  if (params?.limit) sp.set('limit', String(params.limit))
  if (params?.offset) sp.set('offset', String(params.offset))
  const qs = sp.toString()
  return requestJson(`/api/admin/gallery/comments${qs ? `?${qs}` : ''}`)
}

export function deleteAdminGalleryCommentApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/gallery/comments/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
export function fetchAdminAnnouncementsApi(): Promise<{ items: AnnouncementDTO[] }> {
  return requestJson('/api/admin/announcements')
}

export function createAdminAnnouncementApi(payload: {
  category: AnnouncementCategory
  title: string
  content: string
  pinned?: boolean
  published?: boolean
}): Promise<{ item: AnnouncementDTO }> {
  return requestJson('/api/admin/announcements', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminAnnouncementApi(
  id: string,
  payload: Partial<{
    category: AnnouncementCategory
    title: string
    content: string
    pinned: boolean
    published: boolean
  }>
): Promise<{ item: AnnouncementDTO }> {
  return requestJson(`/api/admin/announcements/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function deleteAdminAnnouncementApi(id: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/announcements/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminFeedbackApi(
  status: 'all' | FeedbackStatus = 'all'
): Promise<{ items: UserFeedbackDTO[] }> {
  const qs = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : ''
  return requestJson(`/api/admin/feedback${qs}`)
}

export function replyAdminFeedbackApi(
  id: string,
  reply: string
): Promise<{ ok: boolean; repliedAt: number }> {
  return requestJson(`/api/admin/feedback/${encodeURIComponent(id)}/reply`, {
    method: 'POST',
    body: JSON.stringify({ reply }),
  })
}

export function updateAdminFeedbackStatusApi(
  id: string,
  status: FeedbackStatus
): Promise<{ ok: boolean }> {
  return requestJson(`/api/admin/feedback/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}
