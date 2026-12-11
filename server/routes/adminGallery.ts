import { Hono } from 'hono'
import { handleGalleryReviewOutcome } from '../communityRewards'
import type {
  AdminGalleryStatsSummary,
  GalleryAssetTarget,
  GalleryCommentDTO,
  GalleryItemStatus,
  GallerySyncSourcePlatform,
  RawPostBundle,
} from '../../shared/studio'
import {
  getGalleryNsfwScanStatus,
  inferPromptFromGalleryImage,
  parseRawPostWithVisionAi,
  scanGalleryBatchForNsfw,
  syncStaticSiteGallerySource,
} from '../galleryAiParser'
import { bytesToBase64, detectImageFormat } from '../crypto'
import {
  buildGalleryKindFilterSql,
  cleanTweetTextToPrompt,
  deleteGalleryReferenceImagesFromR2,
  detectGalleryNsfwFromText,
  downloadExternalImageToGalleryR2,
  fetchExternalPostPreview,
  fetchXTweetPreview,
  getOrCreateGalleryIngestKey,
  inferAspectRatioFromDims,
  mapGalleryItemRow,
  mapXSyncSourceRow,
  normalizeCategoryForAssetTarget,
  normalizeGalleryAspectRatio,
  parseLinuxDoTopicUrl,
  parseXTweetUrl,
  resolveAndCacheAuthorAvatar,
  storeGalleryImageToR2,
  type GalleryItemRow,
  type StoredGalleryReferenceImage,
  type XSyncSourceRow,
} from '../galleryService'
import { deleteThumbIfExists } from '../thumbnail'
import type { AppEnv } from '../types'

export const adminGalleryRoutes = new Hono<AppEnv>()

const VALID_STATUSES = new Set<GalleryItemStatus>(['pending', 'published', 'rejected', 'hidden'])
const VALID_ASSET_TARGETS = new Set<GalleryAssetTarget>(['gallery', 'costume', 'pose'])

adminGalleryRoutes.get('/', async (c) => {
  const status = (c.req.query('status') || 'all').trim()
  const source = (c.req.query('source') || 'all').trim()
  const kind = (c.req.query('kind') || 'all').trim()
  const assetTarget = (c.req.query('assetTarget') || 'all').trim()
  const nsfw = (c.req.query('nsfw') || 'all').trim()
  const q = (c.req.query('q') || '').trim()
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || '50') || 50))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)

  const where: string[] = []
  const binds: unknown[] = []

  if (VALID_STATUSES.has(status as GalleryItemStatus)) {
    where.push(`status = ?`)
    binds.push(status)
  }
  if (VALID_ASSET_TARGETS.has(assetTarget as GalleryAssetTarget)) {
    where.push(`asset_target = ?`)
    binds.push(assetTarget)
  }
  if (nsfw === 'nsfw') {
    where.push(`is_nsfw = 1`)
  } else if (nsfw === 'sfw') {
    where.push(`is_nsfw = 0`)
  }
  if (source === 'linux_do') {
    where.push(`source_platform = 'linux_do'`)
  } else if (source === 'x_sync') {
    where.push(`source_type = 'x_sync' AND source_platform = 'x'`)
  } else if (source === 'user_t2i' || source === 'user_recipe') {
    where.push(`source_type = ?`)
    binds.push(source)
  }
  const kindFilter = buildGalleryKindFilterSql(kind)
  if (kindFilter) {
    where.push(kindFilter.clause)
    binds.push(...kindFilter.binds)
  }
  if (q) {
    const like = `%${q}%`
    where.push(
      `(title LIKE ? OR prompt_text LIKE ? OR prompt_zh LIKE ? OR author_name LIKE ? OR x_author_handle LIKE ?)`
    )
    binds.push(like, like, like, like, like)
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const orderSql =
    status === 'pending'
      ? `ORDER BY created_at ASC`
      : `ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, created_at DESC`

  const hasStatusFilter = VALID_STATUSES.has(status as GalleryItemStatus)
  const hasAssetTargetFilter = VALID_ASSET_TARGETS.has(assetTarget as GalleryAssetTarget)
  const hasSourceFilter =
    source === 'linux_do' ||
    source === 'x_sync' ||
    source === 'user_t2i' ||
    source === 'user_recipe'
  const hasKindFilter = Boolean(kindFilter)
  const hasNsfwFilter = nsfw === 'nsfw' || nsfw === 'sfw'
  const activeFilterCount =
    (hasStatusFilter ? 1 : 0) +
    (hasAssetTargetFilter ? 1 : 0) +
    (hasSourceFilter ? 1 : 0) +
    (hasKindFilter ? 1 : 0) +
    (hasNsfwFilter ? 1 : 0) +
    (q ? 1 : 0)
  const canReuseStatsTotal =
    activeFilterCount === 0 ||
    (activeFilterCount === 1 &&
      !q &&
      (hasStatusFilter || hasAssetTargetFilter || hasSourceFilter || hasNsfwFilter || kind === 'i2i_redraw'))

  const [listRes, countRes, statsRes] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM gallery_items ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .bind(...binds, limit, offset)
      .all<GalleryItemRow>(),
    canReuseStatsTotal
      ? Promise.resolve(null)
      : c.env.DB.prepare(`SELECT COUNT(*) AS total FROM gallery_items ${whereSql}`)
          .bind(...binds)
          .first<{ total: number }>(),
    c.env.DB.prepare(
      `SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END) AS published,
        SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
        SUM(CASE WHEN status = 'hidden' THEN 1 ELSE 0 END) AS hidden,
        SUM(CASE WHEN source_type = 'x_sync' AND source_platform = 'x' THEN 1 ELSE 0 END) AS x_sync,
        SUM(CASE WHEN source_platform = 'linux_do' THEN 1 ELSE 0 END) AS linux_do,
        SUM(CASE WHEN creation_kind = 'i2i_redraw' THEN 1 ELSE 0 END) AS i2i_redraw,
        SUM(CASE WHEN source_type = 'user_t2i' THEN 1 ELSE 0 END) AS user_t2i,
        SUM(CASE WHEN source_type = 'user_recipe' THEN 1 ELSE 0 END) AS user_recipe,
        SUM(CASE WHEN asset_target = 'costume' THEN 1 ELSE 0 END) AS costume,
        SUM(CASE WHEN asset_target = 'pose' THEN 1 ELSE 0 END) AS pose,
        SUM(CASE WHEN is_nsfw = 1 THEN 1 ELSE 0 END) AS nsfw
      FROM gallery_items`
    ).first<{
      total: number
      pending: number | null
      published: number | null
      rejected: number | null
      hidden: number | null
      x_sync: number | null
      linux_do: number | null
      i2i_redraw: number | null
      user_t2i: number | null
      user_recipe: number | null
      costume: number | null
      pose: number | null
      nsfw: number | null
    }>(),
  ])

  const stats: AdminGalleryStatsSummary = {
    total: Number(statsRes?.total ?? 0),
    pending: Number(statsRes?.pending ?? 0),
    published: Number(statsRes?.published ?? 0),
    rejected: Number(statsRes?.rejected ?? 0),
    hidden: Number(statsRes?.hidden ?? 0),
    xSync: Number(statsRes?.x_sync ?? 0),
    linuxDo: Number(statsRes?.linux_do ?? 0),
    i2iRedraw: Number(statsRes?.i2i_redraw ?? 0),
    userT2i: Number(statsRes?.user_t2i ?? 0),
    userRecipe: Number(statsRes?.user_recipe ?? 0),
    costume: Number(statsRes?.costume ?? 0),
    pose: Number(statsRes?.pose ?? 0),
    nsfw: Number(statsRes?.nsfw ?? 0),
  }

  let resolvedTotal = Number(countRes?.total ?? 0)
  if (canReuseStatsTotal) {
    if (activeFilterCount === 0) resolvedTotal = stats.total
    else if (status === 'pending') resolvedTotal = stats.pending
    else if (status === 'published') resolvedTotal = stats.published
    else if (status === 'rejected') resolvedTotal = stats.rejected
    else if (status === 'hidden') resolvedTotal = stats.hidden
    else if (assetTarget === 'costume') resolvedTotal = stats.costume
    else if (assetTarget === 'pose') resolvedTotal = stats.pose
    else if (assetTarget === 'gallery')
      resolvedTotal = Math.max(0, stats.total - stats.costume - stats.pose)
    else if (source === 'x_sync') resolvedTotal = stats.xSync
    else if (source === 'linux_do') resolvedTotal = stats.linuxDo
    else if (source === 'user_t2i') resolvedTotal = stats.userT2i
    else if (source === 'user_recipe') resolvedTotal = stats.userRecipe
    else if (kind === 'i2i_redraw') resolvedTotal = stats.i2iRedraw
    else if (nsfw === 'nsfw') resolvedTotal = stats.nsfw
    else if (nsfw === 'sfw') resolvedTotal = Math.max(0, stats.total - stats.nsfw)
  }

  const keyInfo = await getOrCreateGalleryIngestKey(c.env, { createIfMissing: false })
  return c.json({
    items: (listRes.results || []).map((row) => mapGalleryItemRow(row, { isAdmin: true, exposeInferredPrompt: true })),
    total: resolvedTotal,
    stats,
    ingestKeyConfigured: Boolean(keyInfo.key),
  })
})

/** 获取或自动生成画廊采集密钥（供油猴脚本开箱即用，无需手改 .dev.vars） */
adminGalleryRoutes.get('/collector-key', async (c) => {
  const info = await getOrCreateGalleryIngestKey(c.env, { createIfMissing: true })
  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, key: info.key, source: info.source })
})

/** 轮换 D1 托管的画廊采集密钥 */
adminGalleryRoutes.post('/collector-key/rotate', async (c) => {
  const info = await getOrCreateGalleryIngestKey(c.env, { rotate: true, createIfMissing: true })
  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, key: info.key, source: info.source })
})

/** 查询画廊视觉 NSFW 扫描进度 */
adminGalleryRoutes.get('/nsfw-scan/status', async (c) => {
  const status = await getGalleryNsfwScanStatus(c.env.DB)
  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, status })
})

/** 执行一批视觉模型内容审计（同步判定 NSFW + 自动纠偏误入画廊的服装/姿势参考图；支持按作者定向复核） */
adminGalleryRoutes.post('/nsfw-scan/run', async (c) => {
  let body: Record<string, unknown> = {}
  try {
    body = await c.req.json()
  } catch {
    body = {}
  }
  const batchSize =
    typeof body.batchSize === 'number' && Number.isFinite(body.batchSize)
      ? Math.min(12, Math.max(1, Math.trunc(body.batchSize)))
      : 8
  const authorHandle =
    typeof body.authorHandle === 'string' ? body.authorHandle.trim().slice(0, 60) : ''
  const offset =
    typeof body.offset === 'number' && Number.isFinite(body.offset)
      ? Math.max(0, Math.trunc(body.offset))
      : 0
  try {
    const result = await scanGalleryBatchForNsfw(c.env, {
      batchSize,
      authorHandle: authorHandle || undefined,
      offset,
    })
    c.header('Cache-Control', 'no-store')
    return c.json({ ok: true, result })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '视觉扫描失败' } },
      502
    )
  }
})

adminGalleryRoutes.patch('/:id', async (c) => {
  const admin = c.get('adminUser') || c.get('user')!
  const id = c.req.param('id')

  const existing = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()
  if (!existing) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const now = Date.now()
  const nextStatus: GalleryItemStatus =
    typeof body.status === 'string' && VALID_STATUSES.has(body.status as GalleryItemStatus)
      ? (body.status as GalleryItemStatus)
      : existing.status

  const nextTitle =
    typeof body.title === 'string' ? body.title.trim().slice(0, 80) : existing.title
  const nextPromptText =
    typeof body.promptText === 'string' && existing.source_type !== 'user_recipe'
      ? body.promptText.trim().slice(0, 8000)
      : existing.prompt_text
  const nextPromptZh =
    typeof body.promptZh === 'string' && existing.source_type !== 'user_recipe'
      ? body.promptZh.trim().slice(0, 8000)
      : existing.prompt_zh
  const nextPromptPublic =
    typeof body.promptPublic === 'boolean' && existing.source_type !== 'user_recipe'
      ? body.promptPublic
        ? 1
        : 0
      : existing.prompt_public
  const existingAssetTarget: GalleryAssetTarget =
    existing.asset_target === 'costume' || existing.asset_target === 'pose'
      ? existing.asset_target
      : 'gallery'
  const nextAssetTarget: GalleryAssetTarget =
    typeof body.assetTarget === 'string' && VALID_ASSET_TARGETS.has(body.assetTarget as GalleryAssetTarget)
      ? (body.assetTarget as GalleryAssetTarget)
      : existingAssetTarget
  const nextCategory =
    typeof body.category === 'string'
      ? normalizeCategoryForAssetTarget(nextAssetTarget, body.category, nextTitle)
      : normalizeCategoryForAssetTarget(nextAssetTarget, existing.category, nextTitle)
  const nextAspectRatio =
    typeof body.aspectRatio === 'string'
      ? normalizeGalleryAspectRatio(body.aspectRatio)
      : existing.aspect_ratio
  const nextFeatured =
    typeof body.isFeatured === 'boolean' ? (body.isFeatured ? 1 : 0) : existing.is_featured
  const nextIsNsfw =
    typeof body.isNsfw === 'boolean' ? (body.isNsfw ? 1 : 0) : (existing.is_nsfw ?? 0)
  const nsfwManuallyTouched = typeof body.isNsfw === 'boolean'
  const nextReviewNote =
    typeof body.reviewNote === 'string'
      ? body.reviewNote.trim().slice(0, 300)
      : existing.review_note
  const nextProfileName =
    body.profileName !== undefined
      ? typeof body.profileName === 'string' && body.profileName.trim()
        ? body.profileName.trim().slice(0, 60)
        : null
      : existing.profile_name
  const requestedKind = body.creationKind
  const nextCreationKind: 't2i' | 'i2i_redraw' | 'recipe' =
    existing.source_type === 'user_recipe'
      ? 'recipe'
      : requestedKind === 't2i' || requestedKind === 'i2i_redraw'
        ? requestedKind
        : requestedKind === 'visual_ref'
          ? 't2i'
          : existing.creation_kind === 'i2i_redraw'
            ? 'i2i_redraw'
            : 't2i'

  const hasPromptBody = Boolean((nextPromptText || nextPromptZh).trim())
  const nextPromptSource: 'original' | 'ai_inferred' | 'none' =
    existing.source_type === 'user_recipe'
      ? (existing.prompt_source ?? 'none')
      : !hasPromptBody
        ? 'none'
        : requestedKind === 'visual_ref'
          ? 'ai_inferred'
          : requestedKind === 't2i'
            ? 'original'
            : existing.prompt_source === 'ai_inferred'
              ? 'ai_inferred'
              : 'original'

  const statusChanged = nextStatus !== existing.status
  const nextPublishedAt =
    nextStatus === 'published'
      ? existing.published_at || now
      : existing.published_at
  const nextReviewedBy = statusChanged ? admin.id : existing.reviewed_by
  const nextReviewedAt = statusChanged ? now : existing.reviewed_at

  await c.env.DB.prepare(
    `UPDATE gallery_items SET
      status = ?,
      asset_target = ?,
      creation_kind = ?,
      title = ?,
      prompt_text = ?,
      prompt_zh = ?,
      prompt_public = ?,
      prompt_source = ?,
      category = ?,
      aspect_ratio = ?,
      profile_name = ?,
      is_featured = ?,
      is_nsfw = ?,
      nsfw_scanned_at = CASE WHEN ? = 1 THEN ? ELSE nsfw_scanned_at END,
      review_note = ?,
      reviewed_by = ?,
      reviewed_at = ?,
      published_at = ?,
      updated_at = ?
    WHERE id = ?`
  )
    .bind(
      nextStatus,
      nextAssetTarget,
      nextCreationKind,
      nextTitle,
      nextPromptText,
      nextPromptZh,
      nextPromptPublic,
      nextPromptSource,
      nextCategory,
      nextAspectRatio,
      nextProfileName,
      nextFeatured,
      nextIsNsfw,
      nsfwManuallyTouched ? 1 : 0,
      now,
      nextReviewNote,
      nextReviewedBy,
      nextReviewedAt,
      nextPublishedAt,
      now,
      id
    )
    .run()

  if (statusChanged && (nextStatus === 'published' || nextStatus === 'rejected')) {
    await handleGalleryReviewOutcome(c.env.DB, {
      itemId: existing.id,
      title: nextTitle,
      authorUserId: existing.author_user_id,
      sourceType: existing.source_type,
      prevStatus: existing.status,
      nextStatus,
      reviewNote: nextReviewNote,
      now,
    })
  }

  const updated = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()

  return c.json({
    ok: true,
    item: updated ? mapGalleryItemRow(updated, { isAdmin: true, exposeInferredPrompt: true }) : null,
  })
})

/** 管理端单图 AI 重推提示词（支持纯看图反推或结合当前/原始提示词对照精修） */
adminGalleryRoutes.post('/:id/infer-prompt', async (c) => {
  const id = c.req.param('id')
  const existing = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()
  if (!existing) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }
  if (existing.source_type === 'user_recipe') {
    return c.json({ error: { message: '配方合图作品不支持重推文本提示词' } }, 400)
  }
  if (!existing.image_r2_key) {
    return c.json({ error: { message: '该作品缺少成品图文件，无法看图重推' } }, 400)
  }

  let body: Record<string, unknown> = {}
  try {
    body = await c.req.json()
  } catch {
    body = {}
  }

  const obj = await c.env.BUCKET.get(existing.image_r2_key)
  if (!obj) {
    return c.json({ error: { message: '无法从存储中读取该成品图' } }, 404)
  }
  const bytes = new Uint8Array(await obj.arrayBuffer())
  const detected = detectImageFormat(bytes)
  if (!detected || bytes.byteLength === 0) {
    return c.json({ error: { message: '成品图格式不受支持或已损坏' } }, 400)
  }

  const includeOriginalPrompt = body.includeOriginalPrompt === true
  const currentPrompt =
    typeof body.currentPrompt === 'string' && body.currentPrompt.trim()
      ? body.currentPrompt.trim()
      : existing.prompt_text || existing.prompt_zh || ''

  try {
    const result = await inferPromptFromGalleryImage({
      imageBase64: bytesToBase64(bytes),
      imageMime: detected.mime,
      includeOriginalPrompt,
      originalPrompt: currentPrompt,
      title: existing.title,
      env: c.env,
    })
    return c.json({
      ok: true,
      prompt: result.prompt,
      visionModel: result.visionModel,
    })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : 'AI 看图重推提示词失败' } },
      502
    )
  }
})

adminGalleryRoutes.delete('/:id', async (c) => {
  const id = c.req.param('id')
  const existing = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()
  if (!existing) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }

  if (existing.image_r2_key) {
    await c.env.BUCKET.delete(existing.image_r2_key).catch(() => {})
    await deleteThumbIfExists(c.env.BUCKET, existing.image_r2_key)
  }
  if (existing.thumb_r2_key && existing.thumb_r2_key !== existing.image_r2_key) {
    await c.env.BUCKET.delete(existing.thumb_r2_key).catch(() => {})
  }
  await deleteGalleryReferenceImagesFromR2(existing.reference_images_json, c.env.BUCKET)
  await c.env.DB.prepare(`DELETE FROM gallery_items WHERE id = ?`).bind(id).run()
  return c.json({ ok: true })
})

const BATCH_MAX_IDS = 500
// D1 单条语句最多 100 个绑定参数，按 50 分片保证含多字段 UPDATE 也不会超限
const BATCH_SQL_CHUNK_SIZE = 50

function chunkIds(ids: string[], size = BATCH_SQL_CHUNK_SIZE): string[][] {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size))
  }
  return chunks
}

/** 批量审核与批量管理（通过上架 / 下架 / 驳回 / 精选 / 取消精选 / 删除 / 批量编辑） */
adminGalleryRoutes.post('/batch', async (c) => {
  const admin = c.get('adminUser') || c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawIds = Array.isArray(body.ids)
    ? body.ids
        .map((x) => String(x || '').trim())
        .filter(Boolean)
    : []
  const ids = Array.from(new Set(rawIds))
  if (ids.length === 0) {
    return c.json({ error: { message: '请至少勾选 1 条画廊作品' } }, 400)
  }
  if (ids.length > BATCH_MAX_IDS) {
    return c.json({ error: { message: `单次批量操作最多支持 ${BATCH_MAX_IDS} 条作品` } }, 400)
  }

  const action = typeof body.action === 'string' ? body.action.trim() : ''
  if (
    !['publish', 'hide', 'reject', 'feature', 'unfeature', 'mark_nsfw', 'unmark_nsfw', 'delete', 'edit'].includes(
      action
    )
  ) {
    return c.json({ error: { message: '不支持的批量操作类型' } }, 400)
  }

  const now = Date.now()
  const chunks = chunkIds(ids)

  if (action === 'edit') {
    const rawPatch = body.patch
    if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
      return c.json({ error: { message: '请提供有效的批量编辑字段 patch' } }, 400)
    }
    const patch = rawPatch as Record<string, unknown>
    const setClauses: string[] = []
    const setBinds: unknown[] = []

    if (patch.title !== undefined) {
      if (typeof patch.title !== 'string' || !patch.title.trim()) {
        return c.json({ error: { message: '批量修改的作品标题不能为空' } }, 400)
      }
      setClauses.push('title = ?')
      setBinds.push(patch.title.trim().slice(0, 80))
    }

    if (patch.status !== undefined) {
      if (typeof patch.status !== 'string' || !VALID_STATUSES.has(patch.status as GalleryItemStatus)) {
        return c.json({ error: { message: '无效的审核状态' } }, 400)
      }
      setClauses.push('status = ?', 'reviewed_by = ?', 'reviewed_at = ?')
      setBinds.push(patch.status, admin.id, now)
      if (patch.status === 'published') {
        setClauses.push('published_at = COALESCE(published_at, ?)')
        setBinds.push(now)
      }
    }

    let batchAssetTarget: GalleryAssetTarget | undefined
    if (patch.assetTarget !== undefined) {
      if (
        typeof patch.assetTarget !== 'string' ||
        !VALID_ASSET_TARGETS.has(patch.assetTarget as GalleryAssetTarget)
      ) {
        return c.json({ error: { message: '无效的入库去向（仅支持画廊、服装库或姿势库）' } }, 400)
      }
      batchAssetTarget = patch.assetTarget as GalleryAssetTarget
      setClauses.push('asset_target = ?')
      setBinds.push(batchAssetTarget)
    }

    if (patch.category !== undefined) {
      if (typeof patch.category !== 'string' || !patch.category.trim()) {
        return c.json({ error: { message: '无效的作品分类' } }, 400)
      }
      setClauses.push('category = ?')
      setBinds.push(
        batchAssetTarget
          ? normalizeCategoryForAssetTarget(batchAssetTarget, patch.category)
          : patch.category.trim().slice(0, 24)
      )
    }

    if (patch.aspectRatio !== undefined) {
      if (typeof patch.aspectRatio !== 'string') {
        return c.json({ error: { message: '无效的画面比例' } }, 400)
      }
      setClauses.push('aspect_ratio = ?')
      setBinds.push(normalizeGalleryAspectRatio(patch.aspectRatio))
    }

    if (patch.creationKind !== undefined) {
      if (
        patch.creationKind !== 't2i' &&
        patch.creationKind !== 'i2i_redraw' &&
        patch.creationKind !== 'visual_ref'
      ) {
        return c.json({ error: { message: '创作范式仅支持文生图、参考图转绘或纯图参考' } }, 400)
      }
      if (patch.creationKind === 'visual_ref') {
        setClauses.push(
          `creation_kind = CASE WHEN source_type != 'user_recipe' THEN 't2i' ELSE creation_kind END`
        )
        setClauses.push(
          `prompt_source = CASE WHEN source_type != 'user_recipe' THEN (CASE WHEN TRIM(COALESCE(prompt_text, '')) != '' OR TRIM(COALESCE(prompt_zh, '')) != '' THEN 'ai_inferred' ELSE 'none' END) ELSE prompt_source END`
        )
      } else {
        setClauses.push(
          `creation_kind = CASE WHEN source_type != 'user_recipe' THEN ? ELSE creation_kind END`
        )
        setBinds.push(patch.creationKind)
        if (patch.creationKind === 't2i') {
          setClauses.push(
            `prompt_source = CASE WHEN source_type != 'user_recipe' AND (TRIM(COALESCE(prompt_text, '')) != '' OR TRIM(COALESCE(prompt_zh, '')) != '') THEN 'original' ELSE prompt_source END`
          )
        }
      }
    }

    if (patch.profileName !== undefined) {
      if (patch.profileName !== null && typeof patch.profileName !== 'string') {
        return c.json({ error: { message: '无效的来源生图模型' } }, 400)
      }
      const cleanProfile =
        typeof patch.profileName === 'string' && patch.profileName.trim()
          ? patch.profileName.trim().slice(0, 60)
          : null
      setClauses.push('profile_name = ?')
      setBinds.push(cleanProfile)
    }

    if (patch.promptText !== undefined) {
      if (typeof patch.promptText !== 'string' || !patch.promptText.trim()) {
        return c.json({ error: { message: '批量修改的提示词不能为空，如无需修改请取消勾选提示词' } }, 400)
      }
      setClauses.push(
        `prompt_text = CASE WHEN source_type != 'user_recipe' THEN ? ELSE prompt_text END`
      )
      setBinds.push(patch.promptText.trim().slice(0, 8000))
    }

    if (patch.isFeatured !== undefined) {
      if (typeof patch.isFeatured !== 'boolean') {
        return c.json({ error: { message: '无效的精选状态' } }, 400)
      }
      setClauses.push('is_featured = ?')
      setBinds.push(patch.isFeatured ? 1 : 0)
    }

    if (patch.isNsfw !== undefined) {
      if (typeof patch.isNsfw !== 'boolean') {
        return c.json({ error: { message: '无效的 NSFW 标记状态' } }, 400)
      }
      setClauses.push('is_nsfw = ?', 'nsfw_scanned_at = ?')
      setBinds.push(patch.isNsfw ? 1 : 0, now)
    }

    if (patch.reviewNote !== undefined) {
      if (typeof patch.reviewNote !== 'string') {
        return c.json({ error: { message: '无效的审核备注' } }, 400)
      }
      setClauses.push('review_note = ?')
      setBinds.push(patch.reviewNote.trim().slice(0, 300))
    }

    if (setClauses.length === 0) {
      return c.json({ error: { message: '请至少选择一项要批量修改的字段' } }, 400)
    }

    setClauses.push('updated_at = ?')
    setBinds.push(now)

    const setSql = setClauses.join(', ')
    const stmts = chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return c.env.DB.prepare(
        `UPDATE gallery_items SET ${setSql} WHERE id IN (${placeholders})`
      ).bind(...setBinds, ...chunk)
    })
    const results = await c.env.DB.batch(stmts)
    const affected = results.reduce((sum, r) => sum + Number(r.meta?.changes ?? 0), 0)
    return c.json({ ok: true, affected })
  }

  const reviewNote =
    typeof body.reviewNote === 'string' ? body.reviewNote.trim().slice(0, 300) : ''

  if (action === 'delete') {
    let deletedCount = 0
    for (const chunk of chunks) {
      const placeholders = chunk.map(() => '?').join(', ')
      const rowsRes = await c.env.DB.prepare(
        `SELECT id, image_r2_key, thumb_r2_key, reference_images_json FROM gallery_items WHERE id IN (${placeholders})`
      )
        .bind(...chunk)
        .all<Pick<GalleryItemRow, 'id' | 'image_r2_key' | 'thumb_r2_key' | 'reference_images_json'>>()

      for (const row of rowsRes.results || []) {
        if (row.image_r2_key) {
          await c.env.BUCKET.delete(row.image_r2_key).catch(() => {})
          await deleteThumbIfExists(c.env.BUCKET, row.image_r2_key)
        }
        if (row.thumb_r2_key && row.thumb_r2_key !== row.image_r2_key) {
          await c.env.BUCKET.delete(row.thumb_r2_key).catch(() => {})
        }
        await deleteGalleryReferenceImagesFromR2(row.reference_images_json, c.env.BUCKET)
      }
      deletedCount += (rowsRes.results || []).length
    }
    const delStmts = chunks.map((chunk) => {
      const placeholders = chunk.map(() => '?').join(', ')
      return c.env.DB.prepare(`DELETE FROM gallery_items WHERE id IN (${placeholders})`).bind(
        ...chunk
      )
    })
    await c.env.DB.batch(delStmts)
    return c.json({ ok: true, affected: deletedCount })
  }

  const reviewTargetStatus =
    action === 'publish'
      ? 'published'
      : action === 'reject'
        ? 'rejected'
        : null

  const preReviewItems: Array<{
    id: string
    title: string
    author_user_id: string | null
    source_type: string
    status: string
  }> = []
  if (reviewTargetStatus) {
    for (const chunk of chunks) {
      const placeholders = chunk.map(() => '?').join(', ')
      const rowsRes = await c.env.DB.prepare(
        `SELECT id, title, author_user_id, source_type, status
         FROM gallery_items
         WHERE id IN (${placeholders}) AND author_user_id IS NOT NULL AND source_type != 'x_sync'`
      )
        .bind(...chunk)
        .all<{
          id: string
          title: string
          author_user_id: string | null
          source_type: string
          status: string
        }>()
      preReviewItems.push(...(rowsRes.results || []))
    }
  }

  const stmts = chunks.map((chunk) => {
    const placeholders = chunk.map(() => '?').join(', ')
    if (action === 'publish') {
      return c.env.DB.prepare(
        `UPDATE gallery_items SET
          status = 'published',
          review_note = '',
          reviewed_by = ?,
          reviewed_at = ?,
          published_at = COALESCE(published_at, ?),
          updated_at = ?
        WHERE id IN (${placeholders})`
      ).bind(admin.id, now, now, now, ...chunk)
    }
    if (action === 'hide') {
      return c.env.DB.prepare(
        `UPDATE gallery_items SET status = 'hidden', reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id IN (${placeholders})`
      ).bind(admin.id, now, now, ...chunk)
    }
    if (action === 'reject') {
      return c.env.DB.prepare(
        `UPDATE gallery_items SET status = 'rejected', review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id IN (${placeholders})`
      ).bind(reviewNote || '批量驳回', admin.id, now, now, ...chunk)
    }
    if (action === 'mark_nsfw' || action === 'unmark_nsfw') {
      return c.env.DB.prepare(
        `UPDATE gallery_items SET is_nsfw = ?, nsfw_scanned_at = ?, updated_at = ? WHERE id IN (${placeholders})`
      ).bind(action === 'mark_nsfw' ? 1 : 0, now, now, ...chunk)
    }
    return c.env.DB.prepare(
      `UPDATE gallery_items SET is_featured = ?, updated_at = ? WHERE id IN (${placeholders})`
    ).bind(action === 'feature' ? 1 : 0, now, ...chunk)
  })

  const results = await c.env.DB.batch(stmts)
  const affected = results.reduce((sum, r) => sum + Number(r.meta?.changes ?? 0), 0)

  if (reviewTargetStatus && preReviewItems.length > 0) {
    for (const item of preReviewItems) {
      await handleGalleryReviewOutcome(c.env.DB, {
        itemId: item.id,
        title: item.title,
        authorUserId: item.author_user_id,
        sourceType: item.source_type,
        prevStatus: item.status,
        nextStatus: reviewTargetStatus,
        reviewNote: reviewTargetStatus === 'rejected' ? reviewNote || '批量驳回' : '',
        now,
      })
    }
  }

  return c.json({ ok: true, affected })
})

/** 统一预览解析 X 推文或 Linux.do 帖子 */
adminGalleryRoutes.post('/parse-post', async (c) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (!url) {
    return c.json({ error: { message: '请粘贴 X 推文或 Linux.do 帖子链接' } }, 400)
  }

  try {
    const preview = await fetchExternalPostPreview(url, c.env)
    return c.json({ preview })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '解析帖子失败' } },
      400
    )
  }
})

/** 统一导入外部作品（支持文生图 & 参考图转绘，支持外链拉取或本地上传 base64） */
adminGalleryRoutes.post('/import-post', async (c) => {
  const admin = c.get('adminUser') || c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawPostUrl =
    (typeof body.postUrl === 'string' && body.postUrl.trim()) ||
    (typeof body.tweetUrl === 'string' && body.tweetUrl.trim()) ||
    ''
  const parsedLinuxDo = parseLinuxDoTopicUrl(rawPostUrl)
  const parsedTweet = parseXTweetUrl(rawPostUrl)

  const platform: 'x' | 'linux_do' | 'editorial' =
    body.platform === 'linux_do' || parsedLinuxDo
      ? 'linux_do'
      : body.platform === 'editorial'
        ? 'editorial'
        : body.platform === 'x' || parsedTweet
          ? 'x'
          : 'editorial'

  const rawExternalId = typeof body.externalId === 'string' ? body.externalId.trim() : ''
  const tweetId =
    platform === 'x'
      ? (typeof body.tweetId === 'string' && body.tweetId.trim()) ||
        parsedTweet?.tweetId ||
        (rawExternalId.startsWith('x:') ? rawExternalId.slice(2) : '') ||
        null
      : null

  const externalId =
    rawExternalId ||
    (platform === 'linux_do'
      ? parsedLinuxDo?.externalId || null
      : platform === 'x' && tweetId
        ? `x:${tweetId}`
        : null)

  if (externalId) {
    const dup = await c.env.DB.prepare(
      `SELECT id FROM gallery_items WHERE external_id = ? LIMIT 1`
    )
      .bind(externalId)
      .first<{ id: string }>()
    if (dup) {
      return c.json({ error: { message: '该条原帖已在画廊中，请勿重复导入' } }, 409)
    }
  } else if (tweetId) {
    const dup = await c.env.DB.prepare(
      `SELECT id FROM gallery_items WHERE x_tweet_id = ? LIMIT 1`
    )
      .bind(tweetId)
      .first<{ id: string }>()
    if (dup) {
      return c.json({ error: { message: '该条推文已在画廊中，请勿重复导入' } }, 409)
    }
  }

  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : ''
  const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : ''
  if (!imageUrl && !imageBase64) {
    return c.json({ error: { message: '请选择作品成品图链接或上传本地成品图' } }, 400)
  }

  const promptText = cleanTweetTextToPrompt(
    typeof body.promptText === 'string' ? body.promptText : ''
  ).slice(0, 8000)
  const promptZh = typeof body.promptZh === 'string' ? body.promptZh.trim().slice(0, 8000) : ''
  const isVisualRefImport = body.creationKind === 'visual_ref'
  if (!isVisualRefImport && !promptText && !promptZh) {
    return c.json({ error: { message: '请至少填写原始提示词或中文提示词（无词请切换为「纯图参考」）' } }, 400)
  }

  const authorHandle = (
    typeof body.authorHandle === 'string' && body.authorHandle.trim()
      ? body.authorHandle.trim()
      : parsedTweet?.handle || ''
  )
    .replace(/^@+/, '')
    .slice(0, 60)

  const defaultAuthorLabel =
    platform === 'linux_do'
      ? 'Linux.do 创作者'
      : platform === 'x'
        ? 'X 创作者'
        : '外部创作者'
  const authorName = (
    typeof body.authorName === 'string' && body.authorName.trim()
      ? body.authorName.trim()
      : authorHandle || defaultAuthorLabel
  ).slice(0, 80)

  const rawAuthorAvatar =
    typeof body.authorAvatar === 'string' && body.authorAvatar.trim()
      ? body.authorAvatar.trim().slice(0, 400)
      : null
  const authorAvatar = await resolveAndCacheAuthorAvatar({
    platform,
    authorHandle,
    avatarUrl: rawAuthorAvatar,
    env: c.env,
  })

  const canonicalUrl =
    (platform === 'linux_do' ? parsedLinuxDo?.canonicalUrl : parsedTweet?.canonicalUrl) ||
    (rawPostUrl.startsWith('https://') ? rawPostUrl.slice(0, 400) : null)

  const title = (
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim()
      : promptZh.split('\n')[0]?.trim() ||
        promptText.split('\n')[0]?.trim() ||
        `${authorName} 创作分享`
  ).slice(0, 80)

  const width =
    typeof body.width === 'number' && Number.isFinite(body.width) && body.width > 0
      ? Math.trunc(body.width)
      : null
  const height =
    typeof body.height === 'number' && Number.isFinite(body.height) && body.height > 0
      ? Math.trunc(body.height)
      : null
  const aspectRatio =
    typeof body.aspectRatio === 'string' && body.aspectRatio.trim()
      ? normalizeGalleryAspectRatio(body.aspectRatio)
      : inferAspectRatioFromDims(width ?? undefined, height ?? undefined)

  const assetTarget: GalleryAssetTarget =
    typeof body.assetTarget === 'string' && VALID_ASSET_TARGETS.has(body.assetTarget as GalleryAssetTarget)
      ? (body.assetTarget as GalleryAssetTarget)
      : 'gallery'
  const category = normalizeCategoryForAssetTarget(
    assetTarget,
    typeof body.category === 'string' ? body.category : ''
  )
  const publishNow = body.publishNow !== false
  const isFeatured = body.isFeatured === true

  const rawRefInputs = Array.isArray(body.referenceImages)
    ? (body.referenceImages as Array<Record<string, unknown>>).slice(0, 4)
    : []

  const itemId = crypto.randomUUID()
  const uploadedR2Keys: string[] = []
  let storedMain: { r2Key: string; mime: string; bytes: number; sha256: string }
  const storedRefs: StoredGalleryReferenceImage[] = []

  try {
    storedMain = await storeGalleryImageToR2(
      { imageUrl, imageBase64 },
      itemId,
      c.env,
      { galleryItemId: itemId, platform, role: 'result' }
    )
    uploadedR2Keys.push(storedMain.r2Key)

    for (let i = 0; i < rawRefInputs.length; i++) {
      const refRec = rawRefInputs[i]
      if (!refRec || typeof refRec !== 'object') continue
      const rUrl = typeof refRec.imageUrl === 'string' ? refRec.imageUrl.trim() : ''
      const rB64 = typeof refRec.imageBase64 === 'string' ? refRec.imageBase64.trim() : ''
      if (!rUrl && !rB64) continue
      const savedRef = await storeGalleryImageToR2(
        { imageUrl: rUrl, imageBase64: rB64 },
        `${itemId}_ref_${i + 1}`,
        c.env,
        { galleryItemId: itemId, platform, role: 'reference' }
      )
      uploadedR2Keys.push(savedRef.r2Key)
      storedRefs.push({
        r2Key: savedRef.r2Key,
        width:
          typeof refRec.width === 'number' && Number.isFinite(refRec.width) && refRec.width > 0
            ? Math.trunc(refRec.width)
            : null,
        height:
          typeof refRec.height === 'number' && Number.isFinite(refRec.height) && refRec.height > 0
            ? Math.trunc(refRec.height)
            : null,
        label:
          typeof refRec.label === 'string' && refRec.label.trim()
            ? refRec.label.trim().slice(0, 40)
            : `参考图 ${storedRefs.length + 1}`,
      })
    }
  } catch (err) {
    for (const k of uploadedR2Keys) {
      await c.env.BUCKET.delete(k).catch(() => {})
    }
    return c.json(
      { error: { message: err instanceof Error ? err.message : '保存作品图片失败' } },
      400
    )
  }

  const creationKind: 't2i' | 'i2i_redraw' =
    storedRefs.length > 0 || body.creationKind === 'i2i_redraw' ? 'i2i_redraw' : 't2i'
  const promptSource: 'original' | 'ai_inferred' | 'none' =
    isVisualRefImport && storedRefs.length === 0
      ? promptText || promptZh
        ? 'ai_inferred'
        : 'none'
      : promptText || promptZh
        ? 'original'
        : 'none'

  const now = Date.now()
  const status: GalleryItemStatus = publishNow ? 'published' : 'pending'
  const itemIsNsfw =
    body.isNsfw === true ||
    (body.isNsfw !== false &&
      detectGalleryNsfwFromText(`${title} ${promptText} ${promptZh} ${authorHandle} ${authorName}`))

  await c.env.DB.prepare(
    `INSERT INTO gallery_items (
      id, asset_target, source_type, creation_kind, source_platform, status, author_name,
      x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
      external_id, external_url, reference_images_json,
      title, prompt_text, prompt_zh, prompt_public, prompt_source,
      aspect_ratio, width, height,
      image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
      tags_json, category, is_featured, is_nsfw,
      reviewed_by, reviewed_at, created_at, updated_at, published_at, shuffle_key
    ) VALUES (?, ?, 'x_sync', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
  )
    .bind(
      itemId,
      assetTarget,
      creationKind,
      platform,
      status,
      authorName,
      tweetId,
      authorHandle || null,
      authorName,
      authorAvatar,
      canonicalUrl,
      externalId,
      canonicalUrl,
      JSON.stringify(storedRefs),
      title,
      promptText || promptZh,
      promptZh,
      promptSource,
      aspectRatio,
      width,
      height,
      storedMain.r2Key,
      storedMain.r2Key,
      storedMain.mime,
      storedMain.bytes,
      storedMain.sha256,
      '[]',
      category,
      isFeatured ? 1 : 0,
      itemIsNsfw ? 1 : 0,
      publishNow ? admin.id : null,
      publishNow ? now : null,
      now,
      now,
      publishNow ? now : null
    )
    .run()

  const created = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<GalleryItemRow>()

  return c.json(
    {
      ok: true,
      item: created ? mapGalleryItemRow(created, { isAdmin: true, exposeInferredPrompt: true }) : null,
    },
    201
  )
})

/** 预览解析 X 推文（返回文本与图片列表供管理员确认、挑图、润色） */
adminGalleryRoutes.post('/parse-x', async (c) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (!url) {
    return c.json({ error: { message: '请粘贴 X / Twitter 推文链接' } }, 400)
  }

  try {
    const preview = await fetchXTweetPreview(url, c.env)
    return c.json({ preview })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '解析推文失败' } },
      400
    )
  }
})

/** 管理员确认后一键导入 X 推文作品到公共画廊（自动下载图片转存 R2） */
adminGalleryRoutes.post('/import-x', async (c) => {
  const admin = c.get('adminUser') || c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawTweetUrl = typeof body.tweetUrl === 'string' ? body.tweetUrl.trim() : ''
  const parsedTweet = parseXTweetUrl(rawTweetUrl)
  const tweetId =
    (typeof body.tweetId === 'string' && body.tweetId.trim()) ||
    parsedTweet?.tweetId ||
    `manual_${crypto.randomUUID().slice(0, 12)}`

  if (parsedTweet?.tweetId || (typeof body.tweetId === 'string' && body.tweetId.trim())) {
    const dup = await c.env.DB.prepare(
      `SELECT id FROM gallery_items WHERE x_tweet_id = ? LIMIT 1`
    )
      .bind(tweetId)
      .first<{ id: string }>()
    if (dup) {
      return c.json({ error: { message: '该条推文已在画廊中，请勿重复导入' } }, 409)
    }
  }

  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : ''
  if (!imageUrl) {
    return c.json({ error: { message: '请选择或填写有效的作品图片 HTTPS 地址' } }, 400)
  }

  const promptText = cleanTweetTextToPrompt(
    typeof body.promptText === 'string' ? body.promptText : ''
  ).slice(0, 8000)
  if (!promptText) {
    return c.json({ error: { message: '请填写作品提示词' } }, 400)
  }

  const promptZh = typeof body.promptZh === 'string' ? body.promptZh.trim().slice(0, 8000) : ''
  const authorHandle = (
    typeof body.authorHandle === 'string' && body.authorHandle.trim()
      ? body.authorHandle.trim()
      : parsedTweet?.handle || ''
  )
    .replace(/^@+/, '')
    .slice(0, 60)
  const authorName = (
    typeof body.authorName === 'string' && body.authorName.trim()
      ? body.authorName.trim()
      : authorHandle
        ? `@${authorHandle}`
        : 'X 提示词博主'
  ).slice(0, 80)
  const rawAuthorAvatar =
    typeof body.authorAvatar === 'string' && body.authorAvatar.trim()
      ? body.authorAvatar.trim().slice(0, 400)
      : null
  const authorAvatar = await resolveAndCacheAuthorAvatar({
    platform: 'x',
    authorHandle,
    avatarUrl: rawAuthorAvatar,
    env: c.env,
  })
  const tweetUrl =
    parsedTweet?.canonicalUrl ||
    (rawTweetUrl.startsWith('https://') ? rawTweetUrl.slice(0, 400) : null)

  const title = (
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim()
      : promptZh.split('\n')[0]?.trim() || promptText.split('\n')[0]?.trim() || `${authorName} 提示词作品`
  ).slice(0, 80)

  const width =
    typeof body.width === 'number' && Number.isFinite(body.width) && body.width > 0
      ? Math.trunc(body.width)
      : null
  const height =
    typeof body.height === 'number' && Number.isFinite(body.height) && body.height > 0
      ? Math.trunc(body.height)
      : null
  const aspectRatio =
    typeof body.aspectRatio === 'string' && body.aspectRatio.trim()
      ? normalizeGalleryAspectRatio(body.aspectRatio)
      : inferAspectRatioFromDims(width ?? undefined, height ?? undefined)

  const assetTarget: GalleryAssetTarget =
    typeof body.assetTarget === 'string' && VALID_ASSET_TARGETS.has(body.assetTarget as GalleryAssetTarget)
      ? (body.assetTarget as GalleryAssetTarget)
      : 'gallery'
  const category = normalizeCategoryForAssetTarget(
    assetTarget,
    typeof body.category === 'string' ? body.category : ''
  )
  const publishNow = body.publishNow !== false
  const isFeatured = body.isFeatured === true

  const itemId = crypto.randomUUID()
  let stored: { r2Key: string; mime: string; bytes: number; sha256: string }
  try {
    stored = await downloadExternalImageToGalleryR2(imageUrl, itemId, c.env)
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '下载并转存图片失败' } },
      400
    )
  }

  const now = Date.now()
  const status: GalleryItemStatus = publishNow ? 'published' : 'pending'
  const itemIsNsfw =
    body.isNsfw === true ||
    (body.isNsfw !== false &&
      detectGalleryNsfwFromText(`${title} ${promptText} ${promptZh} ${authorHandle} ${authorName}`))

  await c.env.DB.prepare(
    `INSERT INTO gallery_items (
      id, source_type, status, author_name,
      x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
      title, prompt_text, prompt_zh, prompt_public,
      aspect_ratio, width, height,
      image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
      tags_json, category, is_featured, is_nsfw,
      reviewed_by, reviewed_at, created_at, updated_at, published_at, shuffle_key
    ) VALUES (?, 'x_sync', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
  )
    .bind(
      itemId,
      status,
      authorName,
      tweetId,
      authorHandle || null,
      authorName,
      authorAvatar,
      tweetUrl,
      title,
      promptText,
      promptZh,
      aspectRatio,
      width,
      height,
      stored.r2Key,
      stored.r2Key,
      stored.mime,
      stored.bytes,
      stored.sha256,
      '[]',
      category,
      isFeatured ? 1 : 0,
      itemIsNsfw ? 1 : 0,
      publishNow ? admin.id : null,
      publishNow ? now : null,
      now,
      now,
      publishNow ? now : null
    )
    .run()

  const created = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<GalleryItemRow>()

  return c.json(
    {
      ok: true,
      item: created ? mapGalleryItemRow(created, { isAdmin: true, exposeInferredPrompt: true }) : null,
    },
    201
  )
})

/** 多模态 AI 看图智能拆解（复用后台 visionFallback 模型 + 博主专属 parserRule） */
adminGalleryRoutes.post('/ai-parse', async (c) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawImages = Array.isArray(body.images)
    ? (body.images as Array<Record<string, unknown>>)
        .filter((x) => x && typeof x === 'object')
        .slice(0, 6)
        .map((x) => ({
          url: typeof x.url === 'string' ? x.url.trim() : undefined,
          base64: typeof x.base64 === 'string' ? x.base64.trim() : undefined,
          width: typeof x.width === 'number' ? x.width : undefined,
          height: typeof x.height === 'number' ? x.height : undefined,
          alt: typeof x.alt === 'string' ? x.alt.trim() : undefined,
        }))
        .filter((x) => Boolean(x.url || x.base64))
    : []

  const bundle: RawPostBundle = {
    platform: body.platform === 'linux_do' ? 'linux_do' : 'x',
    postUrl: typeof body.postUrl === 'string' ? body.postUrl.trim() : '',
    authorHandle: typeof body.authorHandle === 'string' ? body.authorHandle.trim() : '',
    authorName: typeof body.authorName === 'string' ? body.authorName.trim() : '',
    title: typeof body.title === 'string' ? body.title.trim() : undefined,
    mainText: typeof body.mainText === 'string' ? body.mainText.trim() : '',
    promptBlocks: Array.isArray(body.promptBlocks)
      ? body.promptBlocks
          .map((x) => String(x || '').replace(/\r\n?/g, '\n').trim().slice(0, 8000))
          .filter((x) => x.length >= 12)
          .slice(0, 12)
      : undefined,
    authorReplies: Array.isArray(body.authorReplies)
      ? body.authorReplies.map((x) => String(x || '').trim()).filter(Boolean)
      : undefined,
    quoteText: typeof body.quoteText === 'string' ? body.quoteText.trim() : undefined,
    images: rawImages,
    parserRule: typeof body.parserRule === 'string' ? body.parserRule.trim() : undefined,
  }

  try {
    const result = await parseRawPostWithVisionAi(bundle, c.env)
    return c.json({ ok: true, result })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : 'AI 智能拆解失败' } },
      502
    )
  }
})

/** 公开作品站增量同步（支持标准 JSON 数据源或含作品数组的静态画廊页，无词作品自动 AI 反推提示词） */
adminGalleryRoutes.post('/sync-static-site', async (c) => {
  const admin = c.get('adminUser') || c.get('user')!
  let body: Record<string, unknown> = {}
  try {
    body = await c.req.json()
  } catch {
    body = {}
  }

  const siteUrl = typeof body.siteUrl === 'string' ? body.siteUrl.trim() : ''
  if (!siteUrl) {
    return c.json({ error: { message: '请输入公开作品站或 JSON 数据源地址' } }, 400)
  }
  const limit = Math.min(50, Math.max(1, Number(body.limit || 20) || 20))
  // 静态站同步默认直接上架免审核，且支持无词作品 AI 反推
  const publishNow = body.publishNow !== false
  const isFeatured = body.isFeatured === true
  const allowEmptyPrompt = body.allowEmptyPrompt !== false
  const excludeExternalIds = Array.isArray(body.excludeExternalIds)
    ? body.excludeExternalIds
        .filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200)
        .slice(0, 2000)
    : undefined

  const matchedSource = await c.env.DB.prepare(
    `SELECT id, display_name, default_nsfw FROM x_sync_sources WHERE platform = 'static_site' AND source_url = ? LIMIT 1`
  )
    .bind(siteUrl)
    .first<{ id: string; display_name: string; default_nsfw?: number | null }>()
    .catch(() => null)

  try {
    const result = await syncStaticSiteGallerySource(c.env, {
      siteUrl,
      sourceId: matchedSource?.id || null,
      limit,
      publishNow,
      isFeatured,
      defaultNsfw: matchedSource?.default_nsfw === 1,
      reviewedBy: admin.id,
      allowEmptyPrompt,
      defaultAuthorName: matchedSource?.display_name || undefined,
      excludeExternalIds,
    })
    return c.json({ ok: true, result })
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '拉取公开作品站失败' } },
      400
    )
  }
})

/** 创作者与站点白名单管理（含博主专属自然语言 parserRule） */
adminGalleryRoutes.get('/x-sources', async (c) => {
  const res = await c.env.DB.prepare(
    `SELECT * FROM x_sync_sources ORDER BY enabled DESC, created_at DESC`
  ).all<XSyncSourceRow>()
  return c.json({
    items: (res.results || []).map(mapXSyncSourceRow),
  })
})

adminGalleryRoutes.post('/x-sources', async (c) => {
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const platform: GallerySyncSourcePlatform =
    body.platform === 'linux_do' || body.platform === 'static_site' ? body.platform : 'x'

  const rawHandle = typeof body.handle === 'string' ? body.handle.trim() : ''
  const handle =
    platform === 'static_site'
      ? rawHandle.replace(/^https?:\/\//i, '').replace(/\/+$/, '').slice(0, 80).toLowerCase()
      : rawHandle
          .replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i, '')
          .replace(/^https?:\/\/(?:www\.)?linux\.do\/u\//i, '')
          .replace(/^@+/, '')
          .split(/[/?#]/)[0]
          ?.trim()
          .toLowerCase()

  if (!handle || (platform !== 'static_site' && !/^[a-z0-9_.-]{1,60}$/i.test(handle))) {
    return c.json({ error: { message: '请输入有效的博主用户名或站点标识' } }, 400)
  }

  const existing = await c.env.DB.prepare(
    `SELECT id FROM x_sync_sources WHERE LOWER(handle) = LOWER(?) LIMIT 1`
  )
    .bind(handle)
    .first<{ id: string }>()
  if (existing) {
    return c.json({ error: { message: `来源「${handle}」已在配置列表中` } }, 409)
  }

  const id = crypto.randomUUID()
  const now = Date.now()
  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim().slice(0, 60)
      : platform === 'x'
        ? `@${handle}`
        : handle
  const sourceUrl =
    typeof body.sourceUrl === 'string' && body.sourceUrl.trim().startsWith('https://')
      ? body.sourceUrl.trim().slice(0, 400)
      : ''
  const parserRule =
    typeof body.parserRule === 'string' ? body.parserRule.trim().slice(0, 1000) : ''
  const autoPublish = body.autoPublish === true ? 1 : 0
  const defaultNsfw = body.defaultNsfw === true ? 1 : 0
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : ''

  await c.env.DB.prepare(
    `INSERT INTO x_sync_sources (
      id, platform, handle, display_name, source_url, parser_rule, auto_publish, default_nsfw, enabled, note, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  )
    .bind(id, platform, handle, displayName, sourceUrl, parserRule, autoPublish, defaultNsfw, note, now, now)
    .run()

  const created = await c.env.DB.prepare(`SELECT * FROM x_sync_sources WHERE id = ?`)
    .bind(id)
    .first<XSyncSourceRow>()

  return c.json({ ok: true, source: created ? mapXSyncSourceRow(created) : null }, 201)
})

adminGalleryRoutes.patch('/x-sources/:id', async (c) => {
  const id = c.req.param('id')
  const existing = await c.env.DB.prepare(`SELECT * FROM x_sync_sources WHERE id = ?`)
    .bind(id)
    .first<XSyncSourceRow>()
  if (!existing) {
    return c.json({ error: { message: '来源记录不存在' } }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const platform: GallerySyncSourcePlatform =
    body.platform === 'x' || body.platform === 'linux_do' || body.platform === 'static_site'
      ? body.platform
      : existing.platform === 'linux_do' || existing.platform === 'static_site'
        ? existing.platform
        : 'x'
  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim()
      ? body.displayName.trim().slice(0, 60)
      : existing.display_name
  const sourceUrl =
    typeof body.sourceUrl === 'string'
      ? body.sourceUrl.trim().slice(0, 400)
      : existing.source_url || ''
  const parserRule =
    typeof body.parserRule === 'string'
      ? body.parserRule.trim().slice(0, 1000)
      : existing.parser_rule || ''
  const autoPublish =
    typeof body.autoPublish === 'boolean' ? (body.autoPublish ? 1 : 0) : existing.auto_publish
  const defaultNsfw =
    typeof body.defaultNsfw === 'boolean'
      ? body.defaultNsfw
        ? 1
        : 0
      : (existing.default_nsfw ?? 0)
  const enabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : existing.note

  await c.env.DB.prepare(
    `UPDATE x_sync_sources SET platform = ?, display_name = ?, source_url = ?, parser_rule = ?, auto_publish = ?, default_nsfw = ?, enabled = ?, note = ?, updated_at = ? WHERE id = ?`
  )
    .bind(platform, displayName, sourceUrl, parserRule, autoPublish, defaultNsfw, enabled, note, Date.now(), id)
    .run()

  const updated = await c.env.DB.prepare(`SELECT * FROM x_sync_sources WHERE id = ?`)
    .bind(id)
    .first<XSyncSourceRow>()

  return c.json({ ok: true, source: updated ? mapXSyncSourceRow(updated) : null })
})

adminGalleryRoutes.delete('/x-sources/:id', async (c) => {
  const id = c.req.param('id')
  await c.env.DB.prepare(`DELETE FROM x_sync_sources WHERE id = ?`).bind(id).run()
  return c.json({ ok: true })
})

/** 管理端评论列表与删评治理 */
adminGalleryRoutes.get('/comments', async (c) => {
  const q = (c.req.query('q') || '').trim()
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || '50') || 50))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)
  const where = [`gc.status = 'visible'`]
  const binds: unknown[] = []
  if (q) {
    const like = `%${q}%`
    where.push(`(gc.content LIKE ? OR u.display_name LIKE ? OR u.username LIKE ? OR gi.title LIKE ?)`)
    binds.push(like, like, like, like)
  }
  const whereSql = where.join(' AND ')

  const [res, countRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT
        gc.id,
        gc.item_id,
        gc.user_id,
        gc.reply_to_id,
        gc.content,
        gc.created_at,
        gi.title AS item_title,
        u.display_name AS author_display_name,
        u.username AS author_username,
        oa.avatar_url AS author_avatar
      FROM gallery_comments gc
      LEFT JOIN gallery_items gi ON gi.id = gc.item_id
      LEFT JOIN users u ON u.id = gc.user_id
      LEFT JOIN oauth_accounts oa ON oa.user_id = gc.user_id AND oa.provider = 'wechat_open'
      WHERE ${whereSql}
      ORDER BY gc.created_at DESC
      LIMIT ? OFFSET ?`
    )
      .bind(...binds, limit, offset)
      .all<{
        id: string
        item_id: string
        user_id: string
        reply_to_id: string | null
        content: string
        created_at: number
        item_title: string | null
        author_display_name: string | null
        author_username: string | null
        author_avatar: string | null
      }>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total
      FROM gallery_comments gc
      LEFT JOIN gallery_items gi ON gi.id = gc.item_id
      LEFT JOIN users u ON u.id = gc.user_id
      WHERE ${whereSql}`
    )
      .bind(...binds)
      .first<{ total: number }>(),
  ])

  const items: GalleryCommentDTO[] = (res.results || []).map((row) => ({
    id: row.id,
    itemId: row.item_id,
    itemTitle: row.item_title || '已删除作品',
    userId: row.user_id,
    authorName: (row.author_display_name || row.author_username || '用户').trim(),
    authorAvatar: row.author_avatar || null,
    replyToId: row.reply_to_id,
    content: row.content,
    createdAt: row.created_at,
    canDelete: true,
  }))

  return c.json({ items, total: Number(countRes?.total ?? 0) })
})

adminGalleryRoutes.delete('/comments/:id', async (c) => {
  const id = c.req.param('id')
  const row = await c.env.DB.prepare(
    `SELECT id, item_id FROM gallery_comments WHERE id = ?`
  )
    .bind(id)
    .first<{ id: string; item_id: string }>()
  if (!row) {
    return c.json({ error: { message: '评论不存在' } }, 404)
  }
  const now = Date.now()
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE gallery_comments SET status = 'hidden' WHERE id = ?`).bind(id),
    c.env.DB.prepare(
      `UPDATE gallery_items SET comment_count = (SELECT COUNT(*) FROM gallery_comments WHERE item_id = ? AND status = 'visible'), updated_at = ? WHERE id = ?`
    ).bind(row.item_id, now, row.item_id),
  ])
  return c.json({ ok: true })
})
