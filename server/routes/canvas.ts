import { Hono } from 'hono'
import {
  formatUserFacingGenerationError,
  STUDIO_ASPECT_RATIOS,
  type GenerationAspectRatio,
} from '../../shared/studio'
import {
  classifySource,
  runGeminiLayerDecomposition,
  runGeminiLayeredSvg,
  runOpenAiLayeredSvg,
  UpstreamError,
} from '../aiProviders'
import {
  deductCreditsAndCreateJob,
  getPlatformConfig,
  markJobSucceeded,
  refundFailedJob,
  resolveProfileForGeneration,
  selectOrderedRunnableChannels,
  type RunnableChannel,
} from '../db'
import { requireAuth } from '../middleware'
import type { AppEnv } from '../types'

const MAX_PROJECTS_PER_USER = 30
const MAX_PAYLOAD_BYTES = 512 * 1024
const ALLOWED_BG_PATTERNS = new Set(['dots', 'grid', 'blank'])
const PROJECT_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/

interface CanvasProjectRow {
  id: string
  user_id: string
  name: string
  bg_pattern: string
  pan_x: number
  pan_y: number
  zoom: number
  payload_json: string
  node_count: number
  edge_count: number
  created_at: number
  updated_at: number
}

function mapCanvasProjectRow(row: CanvasProjectRow) {
  let nodes: unknown[] = []
  let edges: unknown[] = []
  try {
    const parsed = JSON.parse(row.payload_json) as { nodes?: unknown; edges?: unknown }
    if (Array.isArray(parsed.nodes)) nodes = parsed.nodes
    if (Array.isArray(parsed.edges)) edges = parsed.edges
  } catch {
    // 损坏 JSON 自动降级为空画布，不阻塞加载
  }

  return {
    id: row.id,
    name: row.name,
    updatedAt: row.updated_at,
    bgPattern: ALLOWED_BG_PATTERNS.has(row.bg_pattern) ? row.bg_pattern : 'dots',
    pan: {
      x: Number.isFinite(row.pan_x) ? row.pan_x : 80,
      y: Number.isFinite(row.pan_y) ? row.pan_y : 60,
    },
    zoom: Number.isFinite(row.zoom) ? Math.min(2, Math.max(0.25, row.zoom)) : 0.92,
    nodes,
    edges,
  }
}

export const canvasRoutes = new Hono<AppEnv>()

canvasRoutes.use('*', requireAuth)

canvasRoutes.get('/projects', async (c) => {
  const user = c.get('user')!
  const res = await c.env.DB.prepare(
    `SELECT id, user_id, name, bg_pattern, pan_x, pan_y, zoom, payload_json,
            node_count, edge_count, created_at, updated_at
     FROM canvas_projects
     WHERE user_id = ?
     ORDER BY updated_at DESC
     LIMIT ?`
  )
    .bind(user.id, MAX_PROJECTS_PER_USER)
    .all<CanvasProjectRow>()

  c.header('Cache-Control', 'no-store')
  return c.json({
    projects: (res.results || []).map(mapCanvasProjectRow),
  })
})

canvasRoutes.put('/projects/:id', async (c) => {
  const user = c.get('user')!
  const projectId = (c.req.param('id') || '').trim()
  if (!PROJECT_ID_RE.test(projectId)) {
    return c.json({ error: { message: '画布项目 ID 格式非法' } }, 400)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const rawName = typeof body.name === 'string' ? body.name.trim() : ''
  const name = (rawName || '未命名画布').slice(0, 80)
  const rawBg = typeof body.bgPattern === 'string' ? body.bgPattern : 'dots'
  const bgPattern = ALLOWED_BG_PATTERNS.has(rawBg) ? rawBg : 'dots'

  const panObj =
    body.pan && typeof body.pan === 'object' ? (body.pan as Record<string, unknown>) : {}
  const panX = Number.isFinite(Number(panObj.x)) ? Number(panObj.x) : 80
  const panY = Number.isFinite(Number(panObj.y)) ? Number(panObj.y) : 60
  const zoomRaw = Number(body.zoom)
  const zoom = Number.isFinite(zoomRaw) ? Math.min(2, Math.max(0.25, zoomRaw)) : 0.92

  const nodes = Array.isArray(body.nodes) ? body.nodes : []
  const edges = Array.isArray(body.edges) ? body.edges : []
  if (nodes.length > 200 || edges.length > 500) {
    return c.json({ error: { message: '单个画布最多支持 200 个节点与 500 条连线' } }, 400)
  }

  const payloadJson = JSON.stringify({ nodes, edges })
  if (new TextEncoder().encode(payloadJson).byteLength > MAX_PAYLOAD_BYTES) {
    return c.json({ error: { message: '画布数据体积超出 512KB 上限，请精简后再同步' } }, 413)
  }

  const existing = await c.env.DB.prepare(
    `SELECT created_at FROM canvas_projects WHERE user_id = ? AND id = ?`
  )
    .bind(user.id, projectId)
    .first<{ created_at: number }>()

  if (!existing) {
    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM canvas_projects WHERE user_id = ?`
    )
      .bind(user.id)
      .first<{ cnt: number }>()
    if ((countRow?.cnt ?? 0) >= MAX_PROJECTS_PER_USER) {
      return c.json(
        { error: { message: `云端最多保存 ${MAX_PROJECTS_PER_USER} 个画布项目，请先清理旧项目` } },
        400
      )
    }
  }

  const now = Date.now()
  const rawUpdatedAt = Number(body.updatedAt)
  const updatedAt =
    Number.isFinite(rawUpdatedAt) && rawUpdatedAt > 0 && rawUpdatedAt <= now + 60_000
      ? Math.trunc(rawUpdatedAt)
      : now
  const createdAt = existing?.created_at ?? now

  await c.env.DB.prepare(
    `INSERT INTO canvas_projects (
      id, user_id, name, bg_pattern, pan_x, pan_y, zoom, payload_json,
      node_count, edge_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, id) DO UPDATE SET
      name = excluded.name,
      bg_pattern = excluded.bg_pattern,
      pan_x = excluded.pan_x,
      pan_y = excluded.pan_y,
      zoom = excluded.zoom,
      payload_json = excluded.payload_json,
      node_count = excluded.node_count,
      edge_count = excluded.edge_count,
      updated_at = excluded.updated_at`
  )
    .bind(
      projectId,
      user.id,
      name,
      bgPattern,
      panX,
      panY,
      zoom,
      payloadJson,
      nodes.length,
      edges.length,
      createdAt,
      updatedAt
    )
    .run()

  c.header('Cache-Control', 'no-store')
  return c.json({
    ok: true,
    project: {
      id: projectId,
      name,
      updatedAt,
      bgPattern,
      pan: { x: panX, y: panY },
      zoom,
      nodes,
      edges,
    },
  })
})

canvasRoutes.delete('/projects/:id', async (c) => {
  const user = c.get('user')!
  const projectId = (c.req.param('id') || '').trim()
  if (!PROJECT_ID_RE.test(projectId)) {
    return c.json({ error: { message: '画布项目 ID 格式非法' } }, 400)
  }

  await c.env.DB.prepare(`DELETE FROM canvas_projects WHERE user_id = ? AND id = ?`)
    .bind(user.id, projectId)
    .run()

  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true })
})

async function pickOrderedNanoBanana3Channels(
  env: AppEnv['Bindings'],
  requestedProfileId?: string | null
): Promise<{
  channels: RunnableChannel[]
  profileId: string
  profileName: string
  baseCreditCost: number
} | null> {
  const profileRow = await resolveProfileForGeneration(env.DB, 'gemini', requestedProfileId || null)
  const channels = await selectOrderedRunnableChannels(
    env,
    'gemini',
    requestedProfileId ? profileRow?.id ?? null : null
  )
  const nativeChannels = channels.filter((ch) => {
    try {
      const p = JSON.parse(ch.paramsJson || '{}') as { endpointMode?: string }
      return !p.endpointMode || p.endpointMode === 'native'
    } catch {
      return true
    }
  })
  if (nativeChannels.length === 0) return null
  // Nano Banana 3 通道优先，保留其余原生通道作为 429/5xx 容灾顺序
  const sorted = [
    ...nativeChannels.filter((ch) => /nano-banana-3/i.test(ch.model)),
    ...nativeChannels.filter((ch) => !/nano-banana-3/i.test(ch.model)),
  ]
  return {
    channels: sorted,
    profileId: profileRow?.id ?? 'prof_gemini_default',
    profileName: profileRow?.display_name ?? 'Nano Banana',
    baseCreditCost: Math.max(0, Math.floor(profileRow?.credit_cost ?? 5)),
  }
}

async function pickOrderedLayeredSvgChannels(
  env: AppEnv['Bindings'],
  requestedProvider?: 'gemini' | 'gpt' | null,
  requestedProfileId?: string | null
): Promise<{
  provider: 'gemini' | 'gpt'
  channels: RunnableChannel[]
  profileId: string
  profileName: string
  baseCreditCost: number
} | null> {
  const tryGemini = async (profileId: string | null) => {
    const picked = await pickOrderedNanoBanana3Channels(env, profileId)
    return picked ? { provider: 'gemini' as const, ...picked } : null
  }
  const tryGpt = async (profileId: string | null) => {
    const profileRow = await resolveProfileForGeneration(env.DB, 'gpt', profileId)
    const channels = await selectOrderedRunnableChannels(
      env,
      'gpt',
      profileId ? profileRow?.id ?? null : null
    )
    const compatible = channels.filter((ch) => {
      try {
        const p = JSON.parse(ch.paramsJson || '{}') as { endpointMode?: string }
        return p.endpointMode !== 'wavespeed' && p.endpointMode !== 'dreamina' && p.endpointMode !== 'moark'
      } catch {
        return true
      }
    })
    if (compatible.length === 0) return null
    // GPT Image 2.6 原生 SVG 优先，其次 2.x，再其余 GPT 通道容灾
    const sorted = [
      ...compatible.filter((ch) => /gpt-image-2\.6/i.test(ch.model)),
      ...compatible.filter((ch) => !/gpt-image-2\.6/i.test(ch.model) && /gpt-image-2/i.test(ch.model)),
      ...compatible.filter((ch) => !/gpt-image-2/i.test(ch.model)),
    ]
    return {
      provider: 'gpt' as const,
      channels: sorted,
      profileId: profileRow?.id ?? 'prof_gpt_default',
      profileName: profileRow?.display_name ?? 'GPT Image',
      baseCreditCost: Math.max(0, Math.floor(profileRow?.credit_cost ?? 5)),
    }
  }

  if (requestedProvider === 'gpt') {
    return tryGpt(requestedProfileId || null)
  }
  if (requestedProvider === 'gemini') {
    return tryGemini(requestedProfileId || null)
  }
  return (await tryGemini(requestedProfileId || null)) ?? (await tryGpt(null))
}

async function runWithChannelFailover<T>(
  channels: RunnableChannel[],
  runner: (channel: RunnableChannel) => Promise<T>
): Promise<{ result: T; channel: RunnableChannel }> {
  let lastErr: unknown = new Error('暂无可用上游通道')
  for (let i = 0; i < channels.length; i++) {
    const ch = channels[i]!
    try {
      const result = await runner(ch)
      return { result, channel: ch }
    } catch (err) {
      lastErr = err
      const retryable =
        err instanceof UpstreamError
          ? err.retryable || err.status === 429 || (err.status ?? 0) >= 500
          : /429|resource exhausted|timeout|timed out|abort|503|502|500/i.test(
              err instanceof Error ? err.message : String(err)
            )
      if (!retryable || i === channels.length - 1) throw err
      await new Promise((r) => setTimeout(r, 600))
    }
  }
  throw lastErr
}

/**
 * 长耗时任务（拆分图层 / 活字排版）使用 SSE 10 秒心跳流保活，
 * 避免本地 Vite 代理（120s）或 Cloudflare 线上（100s）空闲断连导致后端成功但前端收不到结果。
 */
function createHeartbeatSseResponse<T>(
  run: () => Promise<T>,
  formatError: (err: unknown) => Promise<string> | string,
  opts?: { jobId?: string; executionCtx?: { waitUntil: (promise: Promise<unknown>) => void } }
): Response {
  const encoder = new TextEncoder()
  let resolveWork!: () => void
  const workDone = new Promise<void>((resolve) => {
    resolveWork = resolve
  })
  try {
    opts?.executionCtx?.waitUntil(workDone)
  } catch {
    // 非 Workers 运行时无 executionCtx，忽略保活注册
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      const safeEnqueue = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          closed = true
        }
      }
      const safeClose = () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // ignore already-closed stream
        }
      }
      safeEnqueue(': started\n\n')
      if (opts?.jobId) {
        safeEnqueue(`event: started\ndata: ${JSON.stringify({ jobId: opts.jobId })}\n\n`)
      }
      const heartbeat = setInterval(() => {
        safeEnqueue(': ping\n\n')
      }, 10_000)

      run()
        .then((payload) => {
          clearInterval(heartbeat)
          safeEnqueue(`event: done\ndata: ${JSON.stringify(payload)}\n\n`)
          safeClose()
        })
        .catch(async (err) => {
          clearInterval(heartbeat)
          const message = await formatError(err)
          safeEnqueue(`event: error\ndata: ${JSON.stringify({ message })}\n\n`)
          safeClose()
        })
        .finally(() => {
          resolveWork()
        })
    },
  })
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  })
}

function resolveUserSourceInput(
  imageUrl: string | undefined,
  r2Key: string | undefined,
  userId: string,
  label: string
) {
  const cleanUrl = typeof imageUrl === 'string' ? imageUrl.trim() : ''
  const derivedKey =
    typeof r2Key === 'string' && r2Key.trim()
      ? r2Key.trim()
      : cleanUrl.startsWith('/api/files/')
        ? cleanUrl.slice('/api/files/'.length).split('?')[0]
        : undefined
  return classifySource(cleanUrl || undefined, derivedKey, userId, {
    slot: 'extra',
    label,
  })
}

canvasRoutes.post('/decompose-layers', async (c) => {
  const user = c.get('user')!
  const platform = await getPlatformConfig(c.env.DB)
  if (platform.maintenanceMode && user.role !== 'admin' && c.get('adminUser')?.role !== 'admin') {
    return c.json(
      { error: { message: platform.maintenanceMessage?.trim() || '系统正在维护中，暂时停止生成服务' } },
      503
    )
  }
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : ''
  const r2Key = typeof body.r2Key === 'string' ? body.r2Key.trim() : ''
  const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : ''
  const layerSpec =
    typeof body.layerSpec === 'string' ? body.layerSpec.replace(/\r\n?/g, ' ').trim().slice(0, 300) : ''
  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 120)
      : crypto.randomUUID()

  let source
  try {
    source = resolveUserSourceInput(imageUrl, r2Key, user.id, '待拆层原图')
  } catch (err) {
    return c.json({ error: { message: err instanceof Error ? err.message : '源图无效' } }, 400)
  }
  if (!source) {
    return c.json({ error: { message: '请提供需要拆层的图片' } }, 400)
  }

  const picked = await pickOrderedNanoBanana3Channels(c.env, profileId || null)
  if (!picked) {
    return c.json({ error: { message: '当前暂未开启可用的拆分图层画笔' } }, 400)
  }
  const primaryChannel = picked.channels[0]!

  // 多图层拆解由上游按输出图层计费，按基础单图 2 倍积分核算（管理员免扣）
  const effectiveCost = user.role === 'admin' ? 0 : Math.max(1, picked.baseCreditCost * 2)
  const jobId = crypto.randomUUID()
  const snapshotJson = JSON.stringify({
    generationMode: 'prompt',
    sourceKind: 'canvas',
    recipe: {
      portrait: null,
      costume: null,
      pose: null,
      extraImages: [
        {
          id: 'decompose_src',
          name: '原图',
          url: imageUrl,
          ...(r2Key ? { r2Key } : {}),
        },
      ],
    },
    prompt: 'layer-decomposition',
    stylePreset: 'none',
    aspectRatio: 'auto',
    provider: 'gemini',
    profileId: picked.profileId,
    profileName: picked.profileName,
    model: primaryChannel.model,
  })

  let creditBalanceAfterDeduct: number
  try {
    const deductRes = await deductCreditsAndCreateJob(c.env.DB, {
      jobId,
      userId: user.id,
      idempotencyKey,
      provider: 'gemini',
      profileId: picked.profileId,
      profileName: picked.profileName,
      resolution: '2K',
      model: primaryChannel.model,
      channelId: primaryChannel.channelId,
      channelName: primaryChannel.channelName,
      supplierId: primaryChannel.supplierId,
      supplierName: primaryChannel.supplierName,
      creditsCost: effectiveCost,
      prompt: layerSpec ? `layer-decomposition: ${layerSpec}` : 'layer-decomposition',
      recipeSummary: layerSpec ? `拆分图层 · ${layerSpec.slice(0, 32)}` : '拆分图层',
      aspectRatio: 'auto',
      stylePreset: 'none',
      snapshotJson,
    })
    if (deductRes.existing) {
      return c.json(
        {
          error: { message: '检测到重复请求，请刷新后查看原有拆层结果' },
          jobId: deductRes.existing.id,
          creditBalance: deductRes.creditBalance,
        },
        409
      )
    }
    creditBalanceAfterDeduct = deductRes.creditBalance
  } catch (err) {
    const msg = err instanceof Error ? err.message : '扣费失败'
    const isInsufficient = /不足|CHECK constraint/i.test(msg)
    return c.json(
      { error: { message: isInsufficient ? `积分不足：画布拆层需 ${effectiveCost} 积分` : msg } },
      isInsufficient ? 402 : 400
    )
  }

  return createHeartbeatSseResponse(
    async () => {
      const {
        result: { layers },
        channel: usedChannel,
      } = await runWithChannelFailover(picked.channels, (channel) =>
        runGeminiLayerDecomposition({
          env: c.env,
          channel,
          source,
          imageSize: '2K',
          ...(layerSpec ? { layerSpec } : {}),
        })
      )

      const savedLayers: Array<{
        index: number
        label: string
        imageUrl: string
        r2Key: string
      }> = []

      for (const layer of layers) {
        const layerKey = `generations/${user.id}/${jobId}_layer_${layer.index}.${layer.ext}`
        await c.env.BUCKET.put(layerKey, layer.bytes, {
          httpMetadata: { contentType: layer.mime },
        })
        savedLayers.push({
          index: layer.index,
          label: layer.label,
          r2Key: layerKey,
          imageUrl: `/api/files/${layerKey}`,
        })
      }

      const primaryLayer = layers[0]!
      const primarySaved = savedLayers[0]!
      const enrichedSnapshotJson = JSON.stringify({
        ...JSON.parse(snapshotJson),
        decomposedLayers: savedLayers,
      })
      await c.env.DB.prepare(
        `UPDATE generation_jobs SET snapshot_json = ? WHERE id = ? AND status = 'processing'`
      )
        .bind(enrichedSnapshotJson, jobId)
        .run()
        .catch(() => {})
      const updated = await markJobSucceeded(c.env.DB, {
        jobId,
        resultR2Key: primarySaved.r2Key,
        resultMime: primaryLayer.mime,
        resultBytes: primaryLayer.bytes.byteLength,
        model: usedChannel.model,
        channelId: usedChannel.channelId,
        channelName: usedChannel.channelName,
        supplierId: usedChannel.supplierId,
        supplierName: usedChannel.supplierName,
      })
      if (!updated) {
        await Promise.all(
          savedLayers.map((l) => c.env.BUCKET.delete(l.r2Key).catch(() => {}))
        )
        throw new Error('任务已超时退积分或状态已变更，请重新发起')
      }

      return {
        jobId,
        layers: savedLayers,
        creditsCost: effectiveCost,
        creditBalance: creditBalanceAfterDeduct,
      }
    },
    async (err) => {
      const rawMsg = err instanceof Error ? err.message : '拆层失败'
      await refundFailedJob(c.env.DB, jobId, rawMsg).catch(() => {})
      return user.role === 'admin'
        ? rawMsg
        : formatUserFacingGenerationError(rawMsg, 'gemini', picked.profileName)
    },
    {
      jobId,
      executionCtx: (() => {
        try {
          return c.executionCtx
        } catch {
          return undefined
        }
      })(),
    }
  )
})

const VALID_SVG_RATIOS = new Set<string>(STUDIO_ASPECT_RATIOS.map((r) => r.id))

canvasRoutes.post('/layered-svg', async (c) => {
  const user = c.get('user')!
  const platform = await getPlatformConfig(c.env.DB)
  if (platform.maintenanceMode && user.role !== 'admin' && c.get('adminUser')?.role !== 'admin') {
    return c.json(
      { error: { message: platform.maintenanceMessage?.trim() || '系统正在维护中，暂时停止生成服务' } },
      503
    )
  }
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式错误' } }, 400)
  }

  const prompt =
    typeof body.prompt === 'string'
      ? body.prompt.replace(/\r\n?/g, '\n').trim().slice(0, 2000)
      : ''
  const rawRatio = typeof body.aspectRatio === 'string' ? body.aspectRatio.trim() : ''
  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : ''
  const r2Key = typeof body.r2Key === 'string' ? body.r2Key.trim() : ''
  const rawProvider = typeof body.provider === 'string' ? body.provider.trim().toLowerCase() : ''
  const requestedProvider: 'gemini' | 'gpt' | null =
    rawProvider === 'gpt' ? 'gpt' : rawProvider === 'gemini' ? 'gemini' : null
  const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : ''
  const idempotencyKey =
    typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 120)
      : crypto.randomUUID()

  let source = null
  if (imageUrl || r2Key) {
    try {
      source = resolveUserSourceInput(imageUrl, r2Key, user.id, 'SVG 视觉参考图')
    } catch (err) {
      return c.json({ error: { message: err instanceof Error ? err.message : '参考图无效' } }, 400)
    }
  }
  if (!prompt && !source) {
    return c.json({ error: { message: '请上传参考图，或填写海报与标题文案描述' } }, 400)
  }
  // 有参考图时默认沿用原图比例（auto），仅纯文字直出海报时才回落默认 3:4
  const aspectRatio: GenerationAspectRatio =
    rawRatio === 'auto'
      ? 'auto'
      : VALID_SVG_RATIOS.has(rawRatio)
        ? (rawRatio as GenerationAspectRatio)
        : source
          ? 'auto'
          : '3:4'

  if (source && requestedProvider === 'gpt') {
    return c.json(
      { error: { message: '当前画笔仅支持无参考图直出活字海报，带参考图提取活字请切换支持图生图的活字画笔' } },
      400
    )
  }

  const effectiveProvider: 'gemini' | 'gpt' | null = source ? 'gemini' : requestedProvider
  const picked = await pickOrderedLayeredSvgChannels(c.env, effectiveProvider, profileId || null)
  if (!picked) {
    return c.json({ error: { message: '当前暂未开启可用的活字排版画笔' } }, 400)
  }
  const primaryChannel = picked.channels[0]!

  const effectiveCost = user.role === 'admin' ? 0 : picked.baseCreditCost
  const jobId = crypto.randomUUID()
  const svgKey = `generations/${user.id}/${jobId}.svg`
  const snapshotJson = JSON.stringify({
    generationMode: 'prompt',
    sourceKind: 'canvas',
    svgUrl: `/api/files/${svgKey}`,
    userPrompt: prompt,
    recipe: {
      portrait: null,
      costume: null,
      pose: null,
      extraImages: source
        ? [{ id: 'svg_ref', name: '参考图', url: imageUrl, ...(r2Key ? { r2Key } : {}) }]
        : [],
    },
    prompt,
    stylePreset: 'none',
    aspectRatio,
    provider: picked.provider,
    profileId: picked.profileId,
    profileName: picked.profileName,
    model: primaryChannel.model,
  })

  let creditBalanceAfterDeduct: number
  try {
    const deductRes = await deductCreditsAndCreateJob(c.env.DB, {
      jobId,
      userId: user.id,
      idempotencyKey,
      provider: picked.provider,
      profileId: picked.profileId,
      profileName: picked.profileName,
      resolution: '1K',
      model: primaryChannel.model,
      channelId: primaryChannel.channelId,
      channelName: primaryChannel.channelName,
      supplierId: primaryChannel.supplierId,
      supplierName: primaryChannel.supplierName,
      creditsCost: effectiveCost,
      prompt: prompt || '提取原图文字为可编辑活字 SVG',
      recipeSummary: prompt
        ? `活字 SVG · ${prompt.replace(/\s+/g, ' ').slice(0, 36)}`
        : '活字 SVG · 提取原图文字',
      aspectRatio,
      stylePreset: 'none',
      snapshotJson,
    })
    if (deductRes.existing) {
      return c.json(
        {
          error: { message: '检测到重复请求，请刷新后查看原有活字排版结果' },
          jobId: deductRes.existing.id,
          creditBalance: deductRes.creditBalance,
        },
        409
      )
    }
    creditBalanceAfterDeduct = deductRes.creditBalance
  } catch (err) {
    const msg = err instanceof Error ? err.message : '扣费失败'
    const isInsufficient = /不足|CHECK constraint/i.test(msg)
    return c.json(
      { error: { message: isInsufficient ? `积分不足：生成活字 SVG 需 ${effectiveCost} 积分` : msg } },
      isInsufficient ? 402 : 400
    )
  }

  return createHeartbeatSseResponse(
    async () => {
      const {
        result: { svgText, preview },
        channel: usedChannel,
      } = await runWithChannelFailover(picked.channels, (channel) =>
        picked.provider === 'gpt'
          ? runOpenAiLayeredSvg({
              env: c.env,
              channel,
              prompt,
              aspectRatio,
              source,
            })
          : runGeminiLayeredSvg({
              env: c.env,
              channel,
              prompt,
              aspectRatio,
              source,
            })
      )

      const svgBytes = new TextEncoder().encode(svgText)
      await c.env.BUCKET.put(svgKey, svgBytes, {
        httpMetadata: { contentType: 'image/svg+xml; charset=utf-8' },
      })

      let previewUrl: string | null = null
      let resultR2Key = svgKey
      let resultMime = 'image/svg+xml'
      let resultBytes = svgBytes.byteLength

      if (preview) {
        const previewKey = `generations/${user.id}/${jobId}.${preview.ext}`
        await c.env.BUCKET.put(previewKey, preview.bytes, {
          httpMetadata: { contentType: preview.mime },
        })
        previewUrl = `/api/files/${previewKey}`
        resultR2Key = previewKey
        resultMime = preview.mime
        resultBytes = preview.bytes.byteLength
      }

      const updated = await markJobSucceeded(c.env.DB, {
        jobId,
        resultR2Key,
        resultMime,
        resultBytes,
        model: usedChannel.model,
        channelId: usedChannel.channelId,
        channelName: usedChannel.channelName,
        supplierId: usedChannel.supplierId,
        supplierName: usedChannel.supplierName,
      })
      if (!updated) {
        await c.env.BUCKET.delete(svgKey).catch(() => {})
        if (resultR2Key !== svgKey) {
          await c.env.BUCKET.delete(resultR2Key).catch(() => {})
        }
        throw new Error('任务已超时退积分或状态已变更，请重新发起')
      }

      return {
        jobId,
        svgUrl: `/api/files/${svgKey}`,
        svgText,
        previewUrl,
        creditsCost: effectiveCost,
        creditBalance: creditBalanceAfterDeduct,
      }
    },
    async (err) => {
      const rawMsg = err instanceof Error ? err.message : '活字 SVG 生成失败'
      await refundFailedJob(c.env.DB, jobId, rawMsg).catch(() => {})
      return user.role === 'admin'
        ? rawMsg
        : formatUserFacingGenerationError(rawMsg, picked.provider, picked.profileName)
    },
    {
      jobId,
      executionCtx: (() => {
        try {
          return c.executionCtx
        } catch {
          return undefined
        }
      })(),
    }
  )
})
