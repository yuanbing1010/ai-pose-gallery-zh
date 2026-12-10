import { Hono } from 'hono'
import {
  compileKitGenerationPayload,
  isExtractPresetId,
  resolveExtractPresetPrompt,
  type KitGenerationPayload,
} from '../../shared/characterKit'
import {
  PROVIDER_ORDER,
  buildTextToImagePrompt,
  compileCastGroundedPrompt,
  compileLocalEditPrompts,
  doesChannelSupportImageToImage,
  doesChannelSupportTextToImage,
  formatUserFacingGenerationError,
  getEffectiveProfileCreditCost,
  getEffectiveStyleCatalog,
  isChannelStitchedSingleMode,
  isChannelTextFallbackCapable,
  IMAGE_TRANSLATE_LANGUAGES,
  mergeGenerationQueueConfig,
  mergeNegativePrompts,
  mergeVisionFallbackConfig,
  normalizeStudioResolution,
  resolveStyleInfo,
  type CastReferenceInput,
  type CharacterItemKind,
  type GenerationAuditTrace,
  type GenerationAspectRatio,
  type GenerationSnapshot,
  type ImageProviderId,
  type ImageTranslateTargetLang,
  type LocalEditArrowPayload,
  type LocalEditPayload,
  type LocalEditPinPayload,
  type RecipeState,
  type ResolvedCastReference,
  type StudioGenerationMode,
  type StudioResolution,
} from '../../shared/studio'
import {
  extractRecipeSources,
  resolveLocalEditSources,
  type ResolvedSource,
} from '../aiProviders'
import {
  computeQueuePositions,
  getBeijingDayStartMs,
  getBeijingMonthStartMs,
  getPlatformConfig,
  listActiveQueueRows,
  mapJobRow,
  parseProfileRow,
  reapStaleProcessingJobs,
  refundFailedJob,
  resolveProfileForGeneration,
  selectOrderedRunnableChannels,
  type JobRow,
  type ProviderRow,
} from '../db'
import {
  buildExecutionPlan,
  buildGenerationPromptVariants,
  executeGenerationJob,
  type QueuedJobPayload,
} from '../generationExecutor'
import {
  admitOrEnqueueViaCoordinator,
  cancelQueuedJobViaCoordinator,
  dispatchJobToRunner,
  notifyJobFinished,
  reconcileQueueViaCoordinator,
} from '../generationQueue'
import { logError } from '../logger'
import { requireAuth } from '../middleware'
import { deleteThumbIfExists } from '../thumbnail'
import type { AppEnv } from '../types'

const VALID_RATIOS = new Set<GenerationAspectRatio>(['3:4', '1:1', '4:3', '9:16', '16:9', 'auto'])
const MAX_CAST_REFS_PER_GEN = 4

async function resolveCastReferencesFromDb(
  db: D1Database,
  userId: string,
  rawInput: unknown
): Promise<ResolvedCastReference[]> {
  if (!Array.isArray(rawInput) || rawInput.length === 0) return []
  const inputs: CastReferenceInput[] = []
  const seenChar = new Set<string>()
  for (const item of rawInput) {
    if (!item || typeof item !== 'object') continue
    const cid =
      typeof (item as { characterId?: unknown }).characterId === 'string'
        ? (item as { characterId: string }).characterId.trim()
        : ''
    if (!cid || seenChar.has(cid)) continue
    seenChar.add(cid)
    const itemId =
      typeof (item as { itemId?: unknown }).itemId === 'string' &&
      (item as { itemId: string }).itemId.trim()
        ? (item as { itemId: string }).itemId.trim()
        : null
    const rawFitR2Key =
      typeof (item as { fitR2Key?: unknown }).fitR2Key === 'string'
        ? (item as { fitR2Key: string }).fitR2Key.trim().replace(/^\/+/, '')
        : ''
    const fitR2Key =
      rawFitR2Key &&
      rawFitR2Key.startsWith(`uploads/${userId}/`) &&
      !rawFitR2Key.includes('..')
        ? rawFitR2Key
        : undefined
    inputs.push({ characterId: cid, itemId, ...(fitR2Key ? { fitR2Key } : {}) })
    if (inputs.length >= MAX_CAST_REFS_PER_GEN) break
  }
  if (inputs.length === 0) return []

  const resolved: ResolvedCastReference[] = []
  for (const input of inputs) {
    const charRow = await db
      .prepare(
        `SELECT id, name, identity_prompt, cover_url, cover_r2_key, anchor_item_id, anchor_url, anchor_r2_key
         FROM user_characters
         WHERE id = ? AND user_id = ?`
      )
      .bind(input.characterId, userId)
      .first<{
        id: string
        name: string
        identity_prompt: string
        cover_url: string
        cover_r2_key: string | null
        anchor_item_id: string | null
        anchor_url: string | null
        anchor_r2_key: string | null
      }>()
    if (!charRow) {
      throw new Error('引用的演员卡不存在或已被删除，请刷新重试')
    }

    let chosenItem: {
      id: string
      kind: CharacterItemKind
      title: string
      image_url: string
      r2_key: string | null
    } | null = null

    if (input.itemId) {
      chosenItem = await db
        .prepare(
          `SELECT id, kind, title, image_url, r2_key
           FROM user_character_items
           WHERE id = ? AND character_id = ? AND user_id = ?`
        )
        .bind(input.itemId, charRow.id, userId)
        .first<{
          id: string
          kind: CharacterItemKind
          title: string
          image_url: string
          r2_key: string | null
        }>()
    }

    if (!chosenItem && charRow.anchor_item_id) {
      chosenItem = await db
        .prepare(
          `SELECT id, kind, title, image_url, r2_key
           FROM user_character_items
           WHERE id = ? AND character_id = ? AND user_id = ?`
        )
        .bind(charRow.anchor_item_id, charRow.id, userId)
        .first<{
          id: string
          kind: CharacterItemKind
          title: string
          image_url: string
          r2_key: string | null
        }>()
    }

    if (!chosenItem) {
      chosenItem = await db
        .prepare(
          `SELECT id, kind, title, image_url, r2_key
           FROM user_character_items
           WHERE character_id = ? AND user_id = ? AND kind = 'sheet'
           ORDER BY created_at DESC LIMIT 1`
        )
        .bind(charRow.id, userId)
        .first<{
          id: string
          kind: CharacterItemKind
          title: string
          image_url: string
          r2_key: string | null
        }>()
    }

    const imageUrl = input.fitR2Key
      ? `/api/files/${input.fitR2Key}`
      : chosenItem?.image_url || charRow.anchor_url || charRow.cover_url
    const r2Key =
      input.fitR2Key ?? chosenItem?.r2_key ?? charRow.anchor_r2_key ?? charRow.cover_r2_key ?? null
    const anchorKind: CharacterItemKind = chosenItem?.kind ?? 'portrait'
    const lookTitle = input.itemId && chosenItem ? chosenItem.title || null : null

    resolved.push({
      characterId: charRow.id,
      itemId: chosenItem?.id ?? null,
      name: charRow.name,
      imageUrl,
      r2Key,
      anchorKind,
      lookTitle,
      ...(charRow.identity_prompt?.trim()
        ? { identityPrompt: charRow.identity_prompt.trim() }
        : {}),
    })
  }

  return resolved
}

export const generationRoutes = new Hono<AppEnv>()

generationRoutes.use('*', requireAuth)

generationRoutes.get('/', async (c) => {
  const user = c.get('user')!
  const reapRes = await reapStaleProcessingJobs(c.env.DB, user.id)
  if (reapRes.reapedProcessing > 0 || reapRes.reapedQueued > 0) {
    try {
      c.executionCtx.waitUntil(reconcileQueueViaCoordinator(c.env))
    } catch {
      // non-worker environment
    }
  }

  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || '60') || 60))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)
  const sourceKindFilter = c.req.query('sourceKind') || ''
  const sourceWhereClause =
    sourceKindFilter === 'extract'
      ? `AND COALESCE(json_extract(snapshot_json, '$.sourceKind'), '') IN ('extract', 'cutout')`
      : ''

  const nowMs = Date.now()
  const todayStartMs = getBeijingDayStartMs(nowMs)
  const monthStartMs = getBeijingMonthStartMs(nowMs)

  const [listRes, countRes, userRes, statsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM generation_jobs
       WHERE user_id = ?
         ${sourceWhereClause}
       ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
      .bind(user.id, limit, offset)
      .all<JobRow>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM generation_jobs
       WHERE user_id = ?
         ${sourceWhereClause}`
    )
      .bind(user.id)
      .first<{ total: number }>(),
    c.env.DB.prepare(`SELECT credit_balance FROM users WHERE id = ?`)
      .bind(user.id)
      .first<{ credit_balance: number }>(),
    c.env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END), 0) AS total_succeeded,
         COALESCE(SUM(CASE WHEN status = 'succeeded' AND created_at >= ? THEN 1 ELSE 0 END), 0) AS month_succeeded,
         COALESCE(SUM(CASE WHEN status = 'succeeded' AND created_at >= ? THEN 1 ELSE 0 END), 0) AS today_succeeded,
         COALESCE(SUM(CASE WHEN credits_cost > credits_refunded THEN credits_cost - credits_refunded ELSE 0 END), 0) AS total_credits_spent
       FROM generation_jobs
       WHERE user_id = ?`
    )
      .bind(monthStartMs, todayStartMs, user.id)
      .first<{
        total_succeeded: number
        month_succeeded: number
        today_succeeded: number
        total_credits_spent: number
      }>(),
  ])

  const rows = listRes.results || []
  const hasQueued = rows.some((r) => r.status === 'queued')
  let queueMap = new Map<string, ReturnType<typeof computeQueuePositions> extends Map<string, infer V> ? V : never>()
  if (hasQueued) {
    const [activeRows, platform] = await Promise.all([
      listActiveQueueRows(c.env.DB),
      getPlatformConfig(c.env.DB),
    ])
    queueMap = computeQueuePositions(activeRows, mergeGenerationQueueConfig(platform.queueConfig))
  }

  c.header('Cache-Control', 'no-store')
  return c.json({
    items: rows.map((row) =>
      mapJobRow(row, {
        queueInfo: row.status === 'queued' ? queueMap.get(row.id) ?? null : null,
      })
    ),
    total: countRes?.total ?? 0,
    creditBalance: userRes?.credit_balance ?? user.creditBalance,
    stats: {
      totalSucceeded: Number(statsRes?.total_succeeded) || 0,
      monthSucceeded: Number(statsRes?.month_succeeded) || 0,
      todaySucceeded: Number(statsRes?.today_succeeded) || 0,
      totalCreditsSpent: Number(statsRes?.total_credits_spent) || 0,
    },
  })
})

generationRoutes.get('/:id', async (c) => {
  const user = c.get('user')!
  const id = c.req.param('id')
  const row = await c.env.DB.prepare(`SELECT * FROM generation_jobs WHERE id = ?`)
    .bind(id)
    .first<JobRow>()
  if (!row) {
    return c.json({ error: { message: '生成记录不存在' } }, 404)
  }
  if (row.user_id !== user.id && c.get('adminUser')?.role !== 'admin') {
    return c.json({ error: { message: '无权查看该记录' } }, 403)
  }

  let queueInfo = null
  if (row.status === 'queued') {
    const [activeRows, platform] = await Promise.all([
      listActiveQueueRows(c.env.DB),
      getPlatformConfig(c.env.DB),
    ])
    queueInfo =
      computeQueuePositions(activeRows, mergeGenerationQueueConfig(platform.queueConfig)).get(row.id) ??
      null
  }

  c.header('Cache-Control', 'no-store')
  return c.json({ job: mapJobRow(row, { queueInfo }) })
})

generationRoutes.post('/:id/cancel', async (c) => {
  const user = c.get('user')!
  const id = c.req.param('id')
  const res = await cancelQueuedJobViaCoordinator(c.env, {
    jobId: id,
    expectedUserId: c.get('adminUser')?.role === 'admin' ? undefined : user.id,
    reason: '用户已取消排队，积分已全额退还',
    ledgerNote: '用户取消排队退还',
  })

  if (res.notFound) {
    return c.json({ error: { message: '生成记录不存在' } }, 404)
  }
  if (res.forbidden) {
    return c.json({ error: { message: '无权操作该排队任务' } }, 403)
  }
  if (!res.cancelled) {
    const message =
      res.alreadyStatus === 'processing'
        ? '该任务已轮到并开始绘制，无法取消排队'
        : res.alreadyStatus === 'cancelled'
          ? '该任务已经取消排队'
          : '该任务已完结，无法取消排队'
    return c.json({ error: { message } }, 409)
  }

  c.header('Cache-Control', 'no-store')
  return c.json({
    ok: true,
    job: res.job ? mapJobRow(res.job) : null,
    refunded: res.refunded,
    creditBalance: res.creditBalance ?? user.creditBalance,
  })
})

generationRoutes.delete('/:id', async (c) => {
  const user = c.get('user')!
  const id = c.req.param('id')
  const row = await c.env.DB.prepare(`SELECT * FROM generation_jobs WHERE id = ?`)
    .bind(id)
    .first<JobRow>()
  if (!row) {
    return c.json({ error: { message: '生成记录不存在' } }, 404)
  }
  if (row.user_id !== user.id && c.get('adminUser')?.role !== 'admin') {
    return c.json({ error: { message: '无权删除该记录' } }, 403)
  }
  if (row.status === 'processing' || row.status === 'queued') {
    return c.json({ error: { message: '排队或绘制中的任务无法删除，请先取消排队或等待完成' } }, 409)
  }

  if (row.result_r2_key) {
    try {
      await c.env.BUCKET.delete(row.result_r2_key)
    } catch {
      // ignore R2 cleanup error
    }
    await deleteThumbIfExists(c.env.BUCKET, row.result_r2_key)
  }
  await c.env.DB.prepare(`DELETE FROM generation_jobs WHERE id = ?`).bind(id).run()
  return c.json({ ok: true })
})

generationRoutes.post('/', async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim().length > 0
      ? body.idempotencyKey.trim().slice(0, 100)
      : crypto.randomUUID()
  const generationMode: StudioGenerationMode =
    body.generationMode === 'prompt' ? 'prompt' : 'recipe'
  let userPrompt =
    typeof body.userPrompt === 'string'
      ? body.userPrompt.replace(/\r\n?/g, '\n').trim().slice(0, 8000)
      : ''
  const remixGalleryItemId =
    typeof body.remixGalleryItemId === 'string' && body.remixGalleryItemId.trim().length > 0
      ? body.remixGalleryItemId.trim().slice(0, 100)
      : undefined
  let textFallbackOnly = generationMode === 'recipe' && body.textFallbackOnly === true

  const provider = body.provider as ImageProviderId
  if (!PROVIDER_ORDER.includes(provider)) {
    return c.json({ error: { message: '不支持的生图模型' } }, 400)
  }

  const platform = await getPlatformConfig(c.env.DB)
  if (platform.maintenanceMode && user.role !== 'admin' && c.get('adminUser')?.role !== 'admin') {
    return c.json(
      { error: { message: platform.maintenanceMessage?.trim() || '系统正在维护中，暂时停止生成服务' } },
      503
    )
  }

  // 服务端实时编译角色设定 / 表情包 / 灵感拆图 / 4K 超分 / 透明抠图 / 图内翻译模板，前端不暴露内部提示词
  const rawKitPayload = body.kitPayload
  let transparentBackground = body.transparentBackground === true
  let translateLang: ImageTranslateTargetLang | undefined
  if (
    body.sourceKind === 'kit' &&
    rawKitPayload &&
    typeof rawKitPayload === 'object' &&
    typeof (rawKitPayload as { kind?: unknown }).kind === 'string'
  ) {
    const typedKit = rawKitPayload as KitGenerationPayload
    if (typedKit.kind === 'sticker-grid') {
      transparentBackground = true
    }
    userPrompt = compileKitGenerationPayload(
      typedKit,
      platform.toolPrompts
    ).slice(0, 8000)
  } else if (body.sourceKind === 'extract' && isExtractPresetId(body.extractPresetId)) {
    userPrompt = resolveExtractPresetPrompt(body.extractPresetId, platform.toolPrompts).slice(
      0,
      8000
    )
  } else if (body.sourceKind === 'upscale') {
    const targetTier = normalizeStudioResolution(body.resolution) === '8K' ? '8K' : '4K'
    userPrompt =
      `Upscale Reference Image 1 to crisp ${targetTier} resolution. Strictly preserve 100% of original composition, subject identity, facial features, fine textures, typography, colors, and lighting with zero generative alterations. Change nothing else.`
  } else if (body.sourceKind === 'cutout') {
    transparentBackground = true
    const cutoutTarget =
      typeof body.sceneNote === 'string' ? body.sceneNote.trim().slice(0, 240) : ''
    userPrompt = cutoutTarget
      ? `Cleanly isolate and extract ONLY the requested target object/subject from Reference Image 1 ("${cutoutTarget}") onto a true transparent RGBA PNG background (alpha = 0, completely removing all other people, objects, and background scenery). Strictly preserve 100% of the target's exact identity, pose, textures, details, lighting, and crisp anti-aliased edges without cropping or altering it.`
      : 'Cleanly isolate and extract ONLY the main foreground subject(s) from Reference Image 1 onto a true transparent RGBA PNG background (alpha = 0, completely removing all original background scenery, floor, and backdrop). Strictly preserve 100% of the subject identity, pose, outfit, hair strands, lighting, and crisp anti-aliased edges without cropping or altering the subject.'
  } else if (body.sourceKind === 'translate') {
    const rawLang = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim().toLowerCase() : ''
    const langMeta =
      IMAGE_TRANSLATE_LANGUAGES.find((item) => item.id === rawLang) ?? IMAGE_TRANSLATE_LANGUAGES[0]!
    translateLang = langMeta.id
    userPrompt = `Translate ALL visible text, titles, subtitles, labels, signage, and captions in Reference Image 1 naturally into ${langMeta.englishName}. STRICTLY preserve 100% of the original composition, subject identity, facial expressions, lighting, reflections, surface textures, color grading, typography hierarchy, perspective curvature, and artistic style — replace ONLY the text copy with idiomatic ${langMeta.englishName} typography matching the original aesthetic.`
  } else if (body.sourceKind === 'expand') {
    const targetRatioLabel =
      typeof body.aspectRatio === 'string' && body.aspectRatio !== 'auto'
        ? body.aspectRatio.trim()
        : '16:9'
    const extraExpandNote =
      typeof body.sceneNote === 'string' ? body.sceneNote.trim().slice(0, 400) : ''
    userPrompt = [
      `Outpaint and seamlessly expand Reference Image 1 to fill a ${targetRatioLabel} canvas without cropping, squashing, or altering the original subject(s).`,
      'Preserve 100% of the original subject identity, pose, outfit, facial features, lighting, color grading, and existing central content intact while naturally extending the surrounding environment, background architecture/scenery, depth of field, and atmosphere beyond the original edges with zero visible border seams.',
      ...(extraExpandNote ? [`Additional expansion guidance: ${extraExpandNote}`] : []),
    ].join('\n')
  } else if (body.sourceKind === 'panorama') {
    const rawPanoramaNote =
      typeof body.sceneNote === 'string' ? body.sceneNote.replace(/\r\n?/g, '\n').trim().slice(0, 600) : ''
    const extraList = Array.isArray((body.recipe as RecipeState | undefined)?.extraImages)
      ? ((body.recipe as RecipeState).extraImages ?? [])
      : []
    const hasTemplate = extraList.some((img) => img?.id === 'panorama_2x1_template')
    const hasSceneRef = extraList.some((img) => img?.id && img.id !== 'panorama_2x1_template')
    if (!rawPanoramaNote && !hasSceneRef) {
      return c.json({ error: { message: '请输入 360° 场景描述或上传 1 张参考场景图' } }, 400)
    }
    const panoRules = [
      'Requirements: true 360-degree horizontal by 180-degree vertical equirectangular spherical panorama projection,',
      'perfectly level straight horizon centered vertically at 50% height,',
      'seamless 360-degree left-to-right horizontal wrap with matching lighting, architecture, and sky continuity across the left and right borders,',
      'rich spatial depth in all directions (front, left, right, behind camera, ceiling/sky, and floor/ground),',
      'consistent natural lighting and photographic realism, empty usable film set with no people unless explicitly requested,',
      'no text, no watermarks, no borders, no visible camera tripod or black polar caps.',
    ].join(' ')
    if (hasTemplate && hasSceneRef) {
      userPrompt = [
        'Using the exact 2:1 aspect ratio of Reference Image 1 (treat Reference Image 1 strictly as a blank 2:1 aspect-ratio template and ignore its neutral gray pixels), expand and reimagine the exact space, architecture, materials, color palette, and lighting shown in Reference Image 2 into an ultra-crisp 360-degree equirectangular panorama.',
        ...(rawPanoramaNote ? [`Scene direction & atmosphere: ${rawPanoramaNote}.`] : []),
        panoRules,
      ].join('\n')
    } else if (hasTemplate) {
      userPrompt = [
        `Using the exact 2:1 aspect ratio of Reference Image 1 (treat Reference Image 1 strictly as a blank 2:1 aspect-ratio template and ignore its neutral gray pixels), generate an ultra-crisp 360-degree equirectangular panorama of: ${rawPanoramaNote}.`,
        panoRules,
      ].join('\n')
    } else if (hasSceneRef) {
      userPrompt = [
        'Expand and reimagine the exact space, architecture, materials, color palette, and lighting shown in Reference Image 1 into an ultra-crisp 2:1 360-degree equirectangular panorama.',
        ...(rawPanoramaNote ? [`Scene direction & atmosphere: ${rawPanoramaNote}.`] : []),
        panoRules,
      ].join('\n')
    } else {
      userPrompt = [
        `Generate an ultra-crisp 2:1 360-degree equirectangular panorama of: ${rawPanoramaNote}.`,
        panoRules,
      ].join('\n')
    }
  }

  // 局部精修专用通道：前端提交干净原图 + 位置引导图/原生透明蒙版 + 自然语言修改说明，
  // 服务端独立编译防红印残留与像素锁定指令，历史与对比只展示干净原图与自然语言摘要。
  let localEditPayload: LocalEditPayload | undefined
  if (body.localEdit && typeof body.localEdit === 'object') {
    const raw = body.localEdit as Record<string, unknown>
    const sourceUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : ''
    const sourceR2Key =
      typeof raw.sourceR2Key === 'string' && raw.sourceR2Key.trim()
        ? raw.sourceR2Key.trim()
        : undefined
    const guideUrl =
      typeof raw.guideUrl === 'string' && raw.guideUrl.trim() ? raw.guideUrl.trim() : undefined
    const guideR2Key =
      typeof raw.guideR2Key === 'string' && raw.guideR2Key.trim()
        ? raw.guideR2Key.trim()
        : undefined
    const alphaMaskR2Key =
      typeof raw.alphaMaskR2Key === 'string' && raw.alphaMaskR2Key.trim()
        ? raw.alphaMaskR2Key.trim()
        : undefined
    const instruction =
      typeof raw.instruction === 'string'
        ? raw.instruction.replace(/\r\n?/g, '\n').trim().slice(0, 2000)
        : ''
    const pins: LocalEditPinPayload[] = Array.isArray(raw.pins)
      ? raw.pins
          .slice(0, 6)
          .map((item, idx) => {
            if (!item || typeof item !== 'object') return null
            const p = item as Record<string, unknown>
            const note = typeof p.note === 'string' ? p.note.trim().slice(0, 300) : ''
            if (!note) return null
            const nx = typeof p.nx === 'number' && Number.isFinite(p.nx) ? Math.min(1, Math.max(0, p.nx)) : 0.5
            const ny = typeof p.ny === 'number' && Number.isFinite(p.ny) ? Math.min(1, Math.max(0, p.ny)) : 0.5
            return { index: idx + 1, nx, ny, note }
          })
          .filter((x): x is LocalEditPinPayload => x !== null)
      : []

    const arrows: LocalEditArrowPayload[] = Array.isArray(raw.arrows)
      ? raw.arrows
          .slice(0, 4)
          .map((item, idx) => {
            if (!item || typeof item !== 'object') return null
            const a = item as Record<string, unknown>
            const clamp = (v: unknown) =>
              typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null
            const fromNx = clamp(a.fromNx)
            const fromNy = clamp(a.fromNy)
            const toNx = clamp(a.toNx)
            const toNy = clamp(a.toNy)
            if (fromNx === null || fromNy === null || toNx === null || toNy === null) return null
            if (Math.hypot(toNx - fromNx, toNy - fromNy) < 0.02) return null
            return { index: idx + 1, fromNx, fromNy, toNx, toNy }
          })
          .filter((x): x is LocalEditArrowPayload => x !== null)
      : []

    if (!sourceUrl && !sourceR2Key) {
      return c.json({ error: { message: '缺少待修改原图' } }, 400)
    }
    if (!instruction && pins.length === 0 && arrows.length === 0) {
      return c.json({ error: { message: '请输入局部修改说明、填写图钉内容或绘制移位箭头' } }, 400)
    }
    localEditPayload = {
      sourceUrl,
      ...(sourceR2Key ? { sourceR2Key } : {}),
      ...(guideUrl ? { guideUrl } : {}),
      ...(guideR2Key ? { guideR2Key } : {}),
      ...(alphaMaskR2Key ? { alphaMaskR2Key } : {}),
      instruction,
      ...(pins.length > 0 ? { pins } : {}),
      ...(arrows.length > 0 ? { arrows } : {}),
      hasMaskStrokes: raw.hasMaskStrokes === true,
    }
  }

  const localEditCompiled = localEditPayload ? compileLocalEditPrompts(localEditPayload) : null
  if (localEditCompiled) {
    userPrompt = localEditCompiled.summary
  }

  if (!localEditPayload && generationMode === 'prompt' && userPrompt.length < 2) {
    return c.json({ error: { message: '请输入文生图提示词（至少 2 个字符）' } }, 400)
  }
  const visionCfg = mergeVisionFallbackConfig(platform.visionFallback)
  const styleCatalog = getEffectiveStyleCatalog(platform)
  const rawStyle = typeof body.stylePreset === 'string' ? body.stylePreset : platform.defaultStylePreset
  const stylePreset =
    rawStyle === 'none' || styleCatalog.some((s) => s.id === rawStyle) ? rawStyle : 'none'
  const resolvedStyleInfo = resolveStyleInfo(stylePreset, platform)
  const mergedNegativePrompt = mergeNegativePrompts(
    platform.defaultNegativePrompt,
    resolvedStyleInfo.negativePrompt
  )

  const defaultRatio: GenerationAspectRatio = generationMode === 'prompt' ? 'auto' : '3:4'
  const rawRatio = typeof body.aspectRatio === 'string' ? (body.aspectRatio as GenerationAspectRatio) : defaultRatio
  const aspectRatio: GenerationAspectRatio =
    body.sourceKind === 'panorama'
      ? provider === 'gemini'
        ? 'auto'
        : '16:9'
      : VALID_RATIOS.has(rawRatio)
        ? rawRatio
        : defaultRatio
  const sceneNote =
    typeof body.sceneNote === 'string'
      ? body.sceneNote.replace(/\r\n?/g, '\n').trim().slice(0, 500)
      : ''
  const cameraDirective =
    typeof body.cameraDirective === 'string'
      ? body.cameraDirective.replace(/\r\n?/g, '\n').trim().slice(0, 800)
      : ''
  const customStyleDirective =
    typeof body.customStyleDirective === 'string'
      ? body.customStyleDirective.replace(/\r\n?/g, '\n').trim().slice(0, 900)
      : ''
  const directorDirectives =
    !cameraDirective && !customStyleDirective && typeof body.directorDirectives === 'string'
      ? body.directorDirectives.replace(/\r\n?/g, '\n').trim().slice(0, 1600)
      : ''
  const allowFaceStyleShift = body.allowFaceStyleShift === true
  const allowPoseStyleShift =
    typeof body.allowPoseStyleShift === 'boolean'
      ? body.allowPoseStyleShift
      : resolvedStyleInfo.poseMode === 'adaptive'
  const stitchedR2Key = typeof body.stitchedR2Key === 'string' ? body.stitchedR2Key.trim() : undefined

  const recipe: RecipeState = localEditPayload
    ? {
        portrait: null,
        costume: null,
        pose: null,
        extraImages: [
          {
            id: 'local_edit_source',
            name: '原图',
            url: localEditPayload.sourceUrl,
            ...(localEditPayload.sourceR2Key ? { r2Key: localEditPayload.sourceR2Key } : {}),
          },
        ],
      }
    : generationMode === 'prompt'
      ? {
          portrait: (body.recipe as RecipeState | undefined)?.portrait ?? null,
          costume: (body.recipe as RecipeState | undefined)?.costume ?? null,
          pose: (body.recipe as RecipeState | undefined)?.pose ?? null,
          extraImages: Array.isArray((body.recipe as RecipeState | undefined)?.extraImages)
            ? (body.recipe as RecipeState).extraImages
            : [],
        }
      : ((body.recipe || {}) as RecipeState)
  if (!recipe || typeof recipe !== 'object') {
    return c.json({ error: { message: '缺少角色配方信息' } }, 400)
  }

  let resolvedCastRefs: ResolvedCastReference[] = []
  if (!localEditPayload) {
    try {
      resolvedCastRefs = await resolveCastReferencesFromDb(c.env.DB, user.id, body.castRefs)
    } catch (err) {
      return c.json(
        { error: { message: err instanceof Error ? err.message : '引用的演员卡无效' } },
        400
      )
    }
  }

  let extractedSources: {
    refs: ResolvedSource[]
    stitched?: ResolvedSource
    castImageIndices: number[]
  }
  let nativeInpaint: { mask: ResolvedSource; prompt: string } | undefined
  try {
    if (localEditPayload && localEditCompiled) {
      const resolvedLocal = resolveLocalEditSources(localEditPayload, user.id)
      extractedSources = {
        refs: resolvedLocal.guide
          ? [resolvedLocal.source, resolvedLocal.guide]
          : [resolvedLocal.source],
        castImageIndices: [],
      }
      const hasPins = Boolean(localEditPayload.pins && localEditPayload.pins.length > 0)
      const hasArrows = Boolean(localEditPayload.arrows && localEditPayload.arrows.length > 0)
      if (resolvedLocal.alphaMask && !hasPins && !hasArrows) {
        nativeInpaint = {
          mask: resolvedLocal.alphaMask,
          prompt: localEditCompiled.nativeMaskPrompt,
        }
      }
    } else {
      extractedSources = extractRecipeSources(recipe, user.id, stitchedR2Key, resolvedCastRefs)
      const needsSourceRef =
        generationMode === 'recipe' ||
        body.sourceKind === 'upscale' ||
        body.sourceKind === 'cutout' ||
        body.sourceKind === 'translate' ||
        body.sourceKind === 'expand'
      if (needsSourceRef && extractedSources.refs.length === 0) {
        return c.json(
          {
            error: {
              message:
                body.sourceKind === 'upscale'
                  ? '超分放大需要提供 1 张源图'
                  : body.sourceKind === 'cutout'
                    ? '透明抠图需要提供 1 张源图'
                    : body.sourceKind === 'translate'
                      ? '图内翻译需要提供 1 张源图'
                      : body.sourceKind === 'expand'
                        ? '智能扩图需要提供 1 张源图'
                        : '请至少选择或上传 1 张参考图',
            },
          },
          400
        )
      }
    }
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : '参考图配置无效' } },
      400
    )
  }

  const indexedCastRefs = resolvedCastRefs
    .map((ref, i) => ({ ...ref, imageIndex: extractedSources.castImageIndices[i] ?? -1 }))
    .filter((ref) => ref.imageIndex > 0)

  const providerRow = await c.env.DB.prepare(
    `SELECT * FROM provider_configs WHERE provider_id = ?`
  )
    .bind(provider)
    .first<ProviderRow>()

  if (!providerRow || providerRow.enabled !== 1) {
    return c.json({ error: { message: '当前模型暂未开放，请切换其他模型重试' } }, 400)
  }

  const requestedProfileId =
    typeof body.modelProfileId === 'string' ? body.modelProfileId.trim() : ''
  const profileRow = await resolveProfileForGeneration(
    c.env.DB,
    provider,
    requestedProfileId || null
  )
  if (!profileRow) {
    return c.json({ error: { message: '当前模型暂无可用画笔，请切换其他模型重试' } }, 400)
  }
  if (profileRow.enabled !== 1) {
    return c.json(
      { error: { message: '这支画笔正在闭关磨尖中，请切换其他画笔试试！' } },
      400
    )
  }

  const parsedProfile = parseProfileRow(profileRow)
  const enabledResolutions = parsedProfile.resolutions.filter((r) => r.enabled)
  const rawResolution =
    typeof body.resolution === 'string' ? body.resolution.trim().toUpperCase() : ''

  let selectedResolution: StudioResolution | null = null
  const allow8kForRequest = body.sourceKind === 'upscale' || body.sourceKind === 'panorama'
  if (enabledResolutions.length > 0) {
    if (rawResolution) {
      if (rawResolution === '8K' && !allow8kForRequest) {
        return c.json(
          { error: { message: '8K 超清分辨率仅支持高清超分与全景片场，请切换其他清晰度' } },
          400
        )
      }
      const matched = enabledResolutions.find((r) => r.resolution === rawResolution)
      if (!matched) {
        return c.json(
          { error: { message: `当前画笔暂未开启 ${rawResolution} 分辨率，请换个清晰度` } },
          400
        )
      }
      selectedResolution = matched.resolution
    } else {
      const candidateResolutions = allow8kForRequest
        ? enabledResolutions
        : enabledResolutions.filter((r) => r.resolution !== '8K')
      const fallbackPool = candidateResolutions.length > 0 ? candidateResolutions : enabledResolutions
      const defaultAllowed =
        parsedProfile.defaultResolution &&
        fallbackPool.some((r) => r.resolution === parsedProfile.defaultResolution)
          ? parsedProfile.defaultResolution
          : null
      selectedResolution = defaultAllowed ?? fallbackPool[0].resolution
    }
  }

  const effectiveCreditCost = getEffectiveProfileCreditCost(
    { creditCost: profileRow.credit_cost, resolutions: parsedProfile.resolutions },
    selectedResolution
  )

  const channels = await selectOrderedRunnableChannels(c.env, provider, profileRow.id)
  if (channels.length === 0) {
    return c.json(
      { error: { message: '当前画笔暂不可用，请更换画笔或切换其他模型重试' } },
      503
    )
  }

  const hasInputRefs = extractedSources.refs.length > 0
  let effectiveChannels = channels
  if (!hasInputRefs) {
    const t2iChannels = channels.filter((ch) => doesChannelSupportTextToImage(ch))
    if (t2iChannels.length === 0) {
      return c.json(
        { error: { message: '当前画笔仅支持图生图，请切至「配方合图」或更换支持文生图的画笔' } },
        400
      )
    }
    effectiveChannels = t2iChannels
  } else if (textFallbackOnly) {
    if (!visionCfg.enabled) {
      return c.json({ error: { message: '当前暂未开启图转文生图功能' } }, 400)
    }
    const textCapableChannels = channels.filter((ch) => isChannelTextFallbackCapable(ch))
    if (textCapableChannels.length === 0) {
      return c.json(
        { error: { message: '当前画笔暂不支持图转文纯文生图模式，请更换画笔或切换其他模型重试' } },
        400
      )
    }
    effectiveChannels = textCapableChannels
  } else {
    const i2iChannels = channels.filter((ch) => doesChannelSupportImageToImage(ch))
    if (i2iChannels.length > 0) {
      effectiveChannels = i2iChannels
    } else {
      const textCapableChannels = channels.filter((ch) => isChannelTextFallbackCapable(ch))
      if (
        generationMode === 'recipe' &&
        visionCfg.enabled &&
        platform.textFallbackEnabled !== false &&
        textCapableChannels.length > 0
      ) {
        textFallbackOnly = true
        effectiveChannels = textCapableChannels
      } else {
        return c.json(
          { error: { message: '当前画笔仅支持纯文生图，请切至「自由文生图」或更换支持图生图的画笔' } },
          400
        )
      }
    }
  }

  const primaryChannel = effectiveChannels[0]
  const executionPlan = buildExecutionPlan(effectiveChannels)
  const primaryUsesStitchedSingle =
    generationMode === 'recipe' &&
    !textFallbackOnly &&
    extractedSources.castImageIndices.length === 0 &&
    Boolean(extractedSources.stitched) &&
    isChannelStitchedSingleMode(primaryChannel, extractedSources.refs.length)

  const appendDirectorDirectives = (base: string) =>
    directorDirectives ? `${base}\n\n${directorDirectives}` : base
  const applyCastGrounding = (base: string) =>
    indexedCastRefs.length > 0 ? compileCastGroundedPrompt(base, indexedCastRefs) : base

  const { promptBuildOptions, finalPrompt, multiPrompt, stitchedSinglePrompt } =
    localEditCompiled
      ? {
          promptBuildOptions: {
            prefix: '',
            suffix: '',
            negativePrompt: '',
            promptTemplate: platform.promptTemplate,
            poseSanitize: platform.poseSanitize,
            sceneNote: '',
            allowFaceStyleShift: false,
            allowPoseStyleShift: false,
            stylePresets: platform.stylePresets,
            styleCategories: platform.styleCategories,
            styleSubcategories: platform.styleSubcategories,
          },
          finalPrompt: localEditCompiled.visualGuidePrompt,
          multiPrompt: localEditCompiled.visualGuidePrompt,
          stitchedSinglePrompt: localEditCompiled.visualGuidePrompt,
        }
      : generationMode === 'prompt'
      ? (() => {
          const t2iPrompt = applyCastGrounding(
            appendDirectorDirectives(
              buildTextToImagePrompt(userPrompt, stylePreset, {
                stylePresets: platform.stylePresets,
                styleCategories: platform.styleCategories,
                styleSubcategories: platform.styleSubcategories,
                hasReferenceImages: extractedSources.refs.length > 0,
                cameraDirective,
                customStyleDirective,
              })
            )
          )
          return {
            promptBuildOptions: {
              prefix: '',
              suffix: '',
              negativePrompt: '',
              promptTemplate: platform.promptTemplate,
              poseSanitize: platform.poseSanitize,
              sceneNote: '',
              ...(cameraDirective ? { cameraDirective } : {}),
              ...(customStyleDirective ? { customStyleDirective } : {}),
              allowFaceStyleShift: false,
              allowPoseStyleShift: false,
              stylePresets: platform.stylePresets,
              styleCategories: platform.styleCategories,
              styleSubcategories: platform.styleSubcategories,
            },
            finalPrompt: t2iPrompt,
            multiPrompt: t2iPrompt,
            stitchedSinglePrompt: t2iPrompt,
          }
        })()
      : (() => {
          const built = buildGenerationPromptVariants({
            platform,
            recipe,
            stylePreset,
            sceneNote,
            cameraDirective,
            customStyleDirective,
            allowFaceStyleShift,
            allowPoseStyleShift,
            primaryUsesStitchedSingle,
            hasStitchedSheet: Boolean(extractedSources.stitched),
            refCount: extractedSources.refs.length,
          })
          return {
            promptBuildOptions: built.promptBuildOptions,
            finalPrompt: applyCastGrounding(appendDirectorDirectives(built.finalPrompt)),
            multiPrompt: applyCastGrounding(appendDirectorDirectives(built.multiPrompt)),
            stitchedSinglePrompt: applyCastGrounding(
              appendDirectorDirectives(built.stitchedSinglePrompt)
            ),
          }
        })()

  const sourceKind:
    | 'studio'
    | 'canvas'
    | 'extract'
    | 'kit'
    | 'upscale'
    | 'cutout'
    | 'translate'
    | 'expand'
    | 'panorama'
    | undefined =
    body.sourceKind === 'extract'
      ? 'extract'
      : body.sourceKind === 'kit'
        ? 'kit'
        : body.sourceKind === 'upscale'
          ? 'upscale'
          : body.sourceKind === 'cutout'
            ? 'cutout'
            : body.sourceKind === 'translate'
              ? 'translate'
              : body.sourceKind === 'expand'
                ? 'expand'
                : body.sourceKind === 'panorama'
                  ? 'panorama'
                  : body.sourceKind === 'canvas'
                    ? 'canvas'
                    : body.sourceKind === 'studio'
                      ? 'studio'
                      : undefined
  const extractLabel =
    typeof body.extractLabel === 'string' ? body.extractLabel.trim().slice(0, 48) : ''
  const kitLabel =
    typeof body.kitLabel === 'string' ? body.kitLabel.trim().slice(0, 48) : ''

  const castTagPrefix =
    resolvedCastRefs.length > 0
      ? resolvedCastRefs.map((c) => `@${c.name}`).join(' ')
      : ''

  const translateLangLabel = translateLang
    ? IMAGE_TRANSLATE_LANGUAGES.find((l) => l.id === translateLang)?.label || translateLang
    : ''

  const recipeSummary = localEditCompiled
    ? `局部重绘 · ${localEditCompiled.summary.replace(/\s+/g, ' ').slice(0, 48)}${localEditCompiled.summary.length > 48 ? '…' : ''}`
    : sourceKind === 'upscale'
      ? kitLabel
        ? `4K 超分 · ${kitLabel}`
        : '4K 高清超分'
      : sourceKind === 'cutout'
        ? sceneNote
          ? `透明抠图 · ${sceneNote.replace(/\s+/g, ' ').slice(0, 32)}`
          : kitLabel
            ? `透明抠图 · ${kitLabel}`
            : '透明底抠图'
        : sourceKind === 'translate'
          ? `图内翻译（${translateLangLabel}）${kitLabel ? ` · ${kitLabel}` : ''}`
          : sourceKind === 'expand'
            ? `智能扩图（${aspectRatio === 'auto' ? '16:9' : aspectRatio}）${kitLabel ? ` · ${kitLabel}` : ''}`
            : sourceKind === 'panorama'
              ? sceneNote
                ? `全景片场 · ${sceneNote.replace(/\s+/g, ' ').slice(0, 38)}${sceneNote.length > 38 ? '…' : ''}`
                : '360° 全景片场'
              : sourceKind === 'extract'
      ? extractLabel
        ? `拆图 · ${extractLabel}`
        : '拆图资产'
      : sourceKind === 'kit'
        ? kitLabel
          ? kitLabel.includes('合影')
            ? kitLabel
            : `角色衍生 · ${kitLabel}`
          : '角色衍生'
        : generationMode === 'prompt'
          ? `${resolvedCastRefs.length > 0 ? '演员出场' : extractedSources.refs.length > 0 ? '参考转绘' : '文生图'} · ${userPrompt.replace(/\s+/g, ' ').slice(0, 48)}${userPrompt.length > 48 ? '…' : ''}`
          : [
              castTagPrefix,
              recipe.pose?.姿势名称,
              recipe.costume?.服装名称,
              recipe.portrait?.发型名称,
            ]
              .filter(Boolean)
              .join(' + ') || '自定义合成'

  const snapshot: GenerationSnapshot = {
    generationMode: localEditPayload ? 'prompt' : generationMode,
    ...(sourceKind ? { sourceKind } : {}),
    ...(transparentBackground ? { transparentBackground: true } : {}),
    ...(translateLang ? { translateLang } : {}),
    ...(localEditCompiled
      ? {
          userPrompt: localEditCompiled.summary,
          localEdit: {
            summary: localEditCompiled.summary,
            ...(localEditPayload?.pins?.length ? { pinCount: localEditPayload.pins.length } : {}),
            ...(localEditPayload?.arrows?.length ? { arrowCount: localEditPayload.arrows.length } : {}),
            ...(localEditPayload?.hasMaskStrokes ? { hasMaskStrokes: true } : {}),
          },
        }
      : generationMode === 'prompt' &&
          sourceKind !== 'extract' &&
          sourceKind !== 'kit' &&
          sourceKind !== 'upscale' &&
          sourceKind !== 'cutout' &&
          sourceKind !== 'translate' &&
          sourceKind !== 'expand' &&
          sourceKind !== 'panorama'
        ? { userPrompt }
        : {}),
    ...(remixGalleryItemId ? { remixGalleryItemId } : {}),
    recipe:
      sourceKind === 'panorama' && Array.isArray(recipe.extraImages)
        ? {
            ...recipe,
            extraImages: recipe.extraImages.filter((img) => img.id !== 'panorama_2x1_template'),
          }
        : recipe,
    ...(resolvedCastRefs.length > 0 ? { castRefs: resolvedCastRefs } : {}),
    prompt: finalPrompt,
    stylePreset,
    allowFaceStyleShift,
    allowPoseStyleShift,
    aspectRatio,
    ...(selectedResolution ? { resolution: selectedResolution } : {}),
    sceneNote: sceneNote || undefined,
    ...(cameraDirective ? { cameraDirective } : {}),
    ...(customStyleDirective ? { customStyleDirective } : {}),
    ...(directorDirectives ? { directorDirectives } : {}),
    ...(textFallbackOnly ? { textFallbackOnly: true } : {}),
    provider,
    profileId: profileRow.id,
    profileName: profileRow.display_name,
    model: primaryChannel.model,
  }

  const initialSources = textFallbackOnly
    ? extractedSources.refs
    : primaryUsesStitchedSingle && extractedSources.stitched
      ? [extractedSources.stitched]
      : platform.sendStitchedSheet &&
          extractedSources.castImageIndices.length === 0 &&
          extractedSources.stitched
        ? [...extractedSources.refs, extractedSources.stitched]
        : extractedSources.refs

  const createdAt = Date.now()
  const traceChannels = effectiveChannels
  const auditTrace: GenerationAuditTrace = {
    version: 1,
    startedAt: createdAt,
    finishedAt: null,
    totalDurationMs: null,
    creditsCost: effectiveCreditCost,
    creditsRefunded: 0,
    profileId: profileRow.id,
    profileName: profileRow.display_name,
    requestedResolution: selectedResolution,
    imagePassMode: platform.imagePassMode,
    sendStitchedSheet: textFallbackOnly
      ? false
      : platform.sendStitchedSheet || primaryUsesStitchedSingle,
    ...(textFallbackOnly
      ? {
          textFallbackInfo: {
            triggered: true,
          },
        }
      : {}),
    liveState: {
      stage: 'deducted',
      message: '准备中…',
      attempt: 0,
      totalAttempts: executionPlan.length,
      startedAt: createdAt,
      stageStartedAt: createdAt,
      heartbeatAt: createdAt,
      percent: 12,
    },
    promptBreakdown: {
      prefix: platform.defaultPromptPrefix,
      suffix: platform.defaultPromptSuffix,
      negativePrompt: mergedNegativePrompt,
      sceneNote,
      stylePreset,
      styleLabel: resolvedStyleInfo.label || stylePreset,
      allowFaceStyleShift,
      allowPoseStyleShift,
      finalPrompt,
    },
    references: initialSources.map((src, idx) => ({
      index: idx + 1,
      slot: src.slot,
      label: src.label,
      sourceKind: src.kind,
      rawPath: src.rawPath,
    })),
    candidateChannels: traceChannels.map((ch, idx) => ({
      order: idx + 1,
      channelId: ch.channelId,
      channelName: ch.channelName,
      supplierName: ch.supplierName,
      ...(ch.supplierKeyHint ? { supplierKeyHint: ch.supplierKeyHint } : {}),
      ...(ch.supplierKeyLabel ? { supplierKeyLabel: ch.supplierKeyLabel } : {}),
      model: ch.model,
      priority: ch.priority,
    })),
    attempts: [],
    result: null,
    finalError: null,
  }

  const jobId = crypto.randomUUID()
  const requestOrigin = new URL(c.req.url).origin
  const queuePayload: QueuedJobPayload = {
    requestOrigin,
    ...(stitchedR2Key ? { stitchedR2Key } : {}),
    ...(textFallbackOnly ? { textFallbackOnly: true } : {}),
    ...(transparentBackground ? { transparentBackground: true } : {}),
    ...(localEditPayload
      ? { generationMode: 'prompt' as const, userPrompt: localEditCompiled?.summary || userPrompt, localEdit: localEditPayload }
      : generationMode === 'prompt'
        ? { generationMode: 'prompt' as const, userPrompt }
        : {}),
    ...(remixGalleryItemId ? { remixGalleryItemId } : {}),
  }

  const admitRes = await admitOrEnqueueViaCoordinator(c.env, {
    jobId,
    userId: user.id,
    idempotencyKey,
    provider,
    profileId: profileRow.id,
    profileName: profileRow.display_name,
    resolution: selectedResolution,
    model: primaryChannel.model,
    channelId: primaryChannel.channelId,
    channelName: primaryChannel.channelName,
    supplierId: primaryChannel.supplierId,
    supplierName: primaryChannel.supplierName,
    creditsCost: effectiveCreditCost,
    prompt: finalPrompt,
    recipeSummary,
    aspectRatio,
    stylePreset,
    snapshotJson: JSON.stringify(snapshot),
    traceJson: JSON.stringify(auditTrace),
    queuePayloadJson: JSON.stringify(queuePayload),
  })

  if (admitRes.kind === 'error') {
    return c.json(
      { error: { message: admitRes.message, code: admitRes.code } },
      admitRes.status
    )
  }

  if (admitRes.kind === 'existing') {
    const ex = admitRes.existing
    if (ex.status === 'queued') {
      return c.json({ error: { message: '相同请求已在排队队列中，请稍候查看作品集' } }, 409)
    }
    if (ex.status === 'processing') {
      return c.json({ error: { message: '相同请求正在生成中，请稍候查看作品集' } }, 409)
    }
    if (ex.status === 'failed' || ex.status === 'cancelled') {
      return c.json(
        {
          error: {
            message:
              ex.status === 'cancelled'
                ? ex.error_message || '该任务已取消排队'
                : formatUserFacingGenerationError(ex.error_message, ex.provider, ex.profile_name),
          },
        },
        409
      )
    }
    const job = mapJobRow(ex)
    const encoder = new TextEncoder()
    const quick = `event: done\ndata: ${JSON.stringify({ job, creditBalance: admitRes.creditBalance })}\n\n`
    return new Response(encoder.encode(quick), {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    })
  }

  const encoder = new TextEncoder()

  if (admitRes.kind === 'queued') {
    const queuedEvent = `event: queued\ndata: ${JSON.stringify({
      job: admitRes.job,
      creditBalance: admitRes.creditBalance,
      queueInfo: admitRes.queueInfo,
    })}\n\n`
    return new Response(encoder.encode(queuedEvent), {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    })
  }

  // 优先派发给独立的 GenerationJobRunner Durable Object 后台执行，
  // 使生图生命周期彻底解耦于客户端 SSE 连接（刷新/切页/网络抖动均不会中断执行），
  // 本接口的 SSE 流仅作为只读进度观察者实时转发状态与最终结果。
  if (c.env.GENERATION_RUNNER) {
    try {
      await dispatchJobToRunner(c.env, jobId)
    } catch (err) {
      logError('generations.dispatch_runner_failed', { jobId, userId: user.id }, err)
      await refundFailedJob(
        c.env.DB,
        jobId,
        '后台绘制任务派发失败，系统已自动退还积分'
      ).catch(() => {})
      await notifyJobFinished(c.env, jobId).catch(() => {})
      return c.json(
        { error: { message: '后台绘制任务派发失败，积分已全额退还，请重试' } },
        503
      )
    }

    let streamClosed = false
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined
    let pollSleepTimer: ReturnType<typeof setTimeout> | undefined
    let wakePollSleep: (() => void) | undefined

    const observerStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          if (streamClosed) return
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
          } catch {
            streamClosed = true
          }
        }

        const sendComment = (text: string) => {
          if (streamClosed) return
          try {
            controller.enqueue(encoder.encode(`: ${text}\n\n`))
          } catch {
            streamClosed = true
          }
        }

        const stopTimers = () => {
          if (heartbeatTimer) {
            clearInterval(heartbeatTimer)
            heartbeatTimer = undefined
          }
          if (pollSleepTimer) {
            clearTimeout(pollSleepTimer)
            pollSleepTimer = undefined
          }
          if (wakePollSleep) {
            const wake = wakePollSleep
            wakePollSleep = undefined
            wake()
          }
        }

        const closeStream = () => {
          stopTimers()
          if (!streamClosed) {
            streamClosed = true
            try {
              controller.close()
            } catch {
              // ignore already closed
            }
          }
        }

        heartbeatTimer = setInterval(() => sendComment('keepalive'), 4000)

        sendEvent('progress', {
          stage: 'deducted',
          message: '准备中…',
          attempt: 0,
          totalAttempts: executionPlan.length,
          startedAt: createdAt,
          stageStartedAt: createdAt,
          percent: 14,
          jobId,
          creditBalance: admitRes.creditBalance,
        })

        let lastProgressSig = ''
        let lastReapAt = Date.now()

        const pollLoop = async () => {
          try {
            while (!streamClosed) {
              await new Promise<void>((resolve) => {
                wakePollSleep = resolve
                pollSleepTimer = setTimeout(() => {
                  pollSleepTimer = undefined
                  wakePollSleep = undefined
                  resolve()
                }, 1200)
              })
              if (streamClosed) break

              const now = Date.now()
              if (now - lastReapAt >= 15_000) {
                lastReapAt = now
                const reapRes = await reapStaleProcessingJobs(c.env.DB, user.id).catch(() => ({
                  reapedProcessing: 0,
                  reapedQueued: 0,
                }))
                if (reapRes.reapedProcessing > 0 || reapRes.reapedQueued > 0) {
                  void reconcileQueueViaCoordinator(c.env).catch(() => {})
                }
              }

              const row = await c.env.DB.prepare(`SELECT * FROM generation_jobs WHERE id = ?`)
                .bind(jobId)
                .first<JobRow>()
              if (!row) {
                sendEvent('error', {
                  message: '生成任务记录异常，请刷新作品集确认状态',
                  refunded: false,
                  creditBalance: admitRes.creditBalance,
                  jobId,
                })
                break
              }

              if (row.status === 'succeeded') {
                const userRow = await c.env.DB.prepare(
                  `SELECT credit_balance FROM users WHERE id = ?`
                )
                  .bind(user.id)
                  .first<{ credit_balance: number }>()
                sendEvent('done', {
                  job: mapJobRow(row),
                  creditBalance: userRow?.credit_balance ?? admitRes.creditBalance,
                })
                break
              }

              if (row.status === 'failed' || row.status === 'cancelled') {
                const userRow = await c.env.DB.prepare(
                  `SELECT credit_balance FROM users WHERE id = ?`
                )
                  .bind(user.id)
                  .first<{ credit_balance: number }>()
                sendEvent('error', {
                  message:
                    row.status === 'cancelled'
                      ? row.error_message || '任务已取消'
                      : formatUserFacingGenerationError(
                          row.error_message,
                          row.provider,
                          row.profile_name
                        ),
                  refunded: row.credits_refunded > 0,
                  creditBalance: userRow?.credit_balance ?? admitRes.creditBalance,
                  jobId,
                })
                break
              }

              if (row.trace_json) {
                try {
                  const parsedTrace = JSON.parse(row.trace_json) as GenerationAuditTrace
                  const live = parsedTrace.liveState
                  if (live) {
                    const sig = `${live.stage}|${live.message}|${live.percent ?? ''}|${live.attempt ?? ''}`
                    if (sig !== lastProgressSig) {
                      lastProgressSig = sig
                      sendEvent('progress', {
                        ...live,
                        jobId,
                      })
                    }
                  }
                } catch {
                  // ignore malformed trace json
                }
              }
            }
          } catch (err) {
            logError('generations.sse_observer_error', { jobId }, err)
          } finally {
            closeStream()
          }
        }

        void pollLoop()
      },
      cancel() {
        streamClosed = true
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer)
          heartbeatTimer = undefined
        }
        if (pollSleepTimer) {
          clearTimeout(pollSleepTimer)
          pollSleepTimer = undefined
        }
        if (wakePollSleep) {
          const wake = wakePollSleep
          wakePollSleep = undefined
          wake()
        }
      },
    })

    return new Response(observerStream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
      },
    })
  }

  let streamClosed = false
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        if (streamClosed) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          streamClosed = true
        }
      }

      const sendComment = (text: string) => {
        if (streamClosed) return
        try {
          controller.enqueue(encoder.encode(`: ${text}\n\n`))
        } catch {
          streamClosed = true
        }
      }

      const closeStream = () => {
        if (heartbeatTimer) clearInterval(heartbeatTimer)
        if (!streamClosed) {
          streamClosed = true
          try {
            controller.close()
          } catch {
            // ignore already closed
          }
        }
      }

      heartbeatTimer = setInterval(() => sendComment('keepalive'), 4000)

      const workPromise = (async () => {
        try {
          await executeGenerationJob({
            env: c.env,
            jobId,
            userId: user.id,
            provider,
            profileRow,
            selectedResolution,
            effectiveCreditCost,
            creditBalanceAfterDeduct: admitRes.creditBalance,
            channels: effectiveChannels,
            executionPlan,
            textFallbackOnly,
            generationMode,
            remixGalleryItemId,
            recipe,
            extractedSources,
            nativeInpaint,
            transparentBackground,
            isUpscale: sourceKind === 'upscale',
            highThinking: sourceKind === 'translate' || Boolean(nativeInpaint),
            stylePreset,
            aspectRatio,
            stitchedR2Key,
            requestOrigin,
            platform,
            promptBuildOptions,
            multiPrompt,
            stitchedSinglePrompt,
            auditTrace,
            startedAt: Date.now(),
            onEvent: sendEvent,
          })
        } finally {
          try {
            await notifyJobFinished(c.env, jobId)
          } finally {
            closeStream()
          }
        }
      })()

      try {
        c.executionCtx.waitUntil(workPromise)
      } catch {
        // non-worker test environment
      }
    },
    cancel() {
      streamClosed = true
      if (heartbeatTimer) clearInterval(heartbeatTimer)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  })
})
