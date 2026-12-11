import { Hono, type Context } from 'hono'
import {
  handleGalleryCommentNotification,
  handleGalleryLikeNotification,
} from '../communityRewards'
import {
  normalizeCostumeMaterialCategory,
  normalizePoseMaterialCategory,
  prepareCastWorkForGallery,
  resolveGalleryModelBadge,
  resolvePoseMaterialSystem,
  type CostumeItem,
  type GalleryAssetTarget,
  type GalleryCommentDTO,
  type GalleryCreationKind,
  type GalleryItemDTO,
  type GalleryItemSourceType,
  type GallerySortOrder,
  type GenerationSnapshot,
  type PlatformConfig,
  type PoseItem,
  type PublicUser,
  type RawPostBundle,
} from '../../shared/studio'
import { getPlatformConfig, type JobRow } from '../db'
import { lookupCreatorParserRule, parseRawPostWithVisionAi } from '../galleryAiParser'
import {
  buildGalleryCategoryFilterSql,
  buildGalleryKindFilterSql,
  buildSanitizedPublicRecipe,
  cleanTweetTextToPrompt,
  deleteGalleryReferenceImagesFromR2,
  detectGalleryNsfwFromText,
  fetchXTweetPreview,
  findGalleryItemByImageSha256,
  inferAspectRatioFromDims,
  mapGalleryItemRow,
  mapXSyncSourceRow,
  normalizeCategoryForAssetTarget,
  normalizeGalleryAspectRatio,
  normalizeGalleryCategory,
  parseLinuxDoTopicUrl,
  parseXTweetUrl,
  resolveAndCacheAuthorAvatar,
  storeGalleryImageToR2,
  toGalleryMediaUrl,
  toGalleryThumbUrl,
  verifyGalleryIngestKey,
  type GalleryItemRow,
  type StoredGalleryReferenceImage,
  type XSyncSourceRow,
} from '../galleryService'
import { requireAuth } from '../middleware'
import { formatRetryWait, inspectRateLimits, recordRateLimitHit } from '../rateLimit'
import { deleteThumbIfExists, serveThumbnailFromR2 } from '../thumbnail'
import type { AppEnv } from '../types'

/**
 * 无需会话查询的公共只读画廊资源路由（挂载于 withSession 之前，便于边缘缓存）
 */
export const galleryRoutes = new Hono<AppEnv>()

galleryRoutes.get('/media/:filename', async (c) => {
  const filename = c.req.param('filename') || ''
  if (!/^[a-zA-Z0-9._-]+\.(png|jpe?g|webp|gif)$/i.test(filename) || filename.includes('..')) {
    return c.json({ error: { message: '非法的画廊图片路径' } }, 400)
  }

  // 使用去 Cookie 的规范化键命中 Cloudflare 边缘缓存，避免已登录用户携带会话 Cookie 绕过 CDN 重复读 R2
  const edgeCache =
    typeof caches !== 'undefined' ? ((caches as unknown as { default?: Cache }).default ?? null) : null
  const reqUrl = new URL(c.req.url)
  const cacheKey = edgeCache ? new Request(`${reqUrl.origin}${reqUrl.pathname}`, { method: 'GET' }) : null
  if (edgeCache && cacheKey) {
    try {
      const hit = await edgeCache.match(cacheKey)
      if (hit) return hit
    } catch {
      // 本地 dev 或非自定义域名环境忽略边缘缓存异常
    }
  }

  const obj = await c.env.BUCKET.get(`gallery/public/${filename}`)
  if (!obj) {
    return c.json({ error: { message: '画廊图片不存在' } }, 404)
  }

  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  const contentType = (headers.get('Content-Type') || 'image/webp').toLowerCase()
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'image/webp')
  }
  if (contentType.includes('svg')) {
    // 兜底防御：公共画廊介质严禁执行 SVG 同源脚本
    headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
    headers.set('Content-Disposition', 'attachment')
  }
  headers.set('ETag', obj.httpEtag)
  headers.set('Cache-Control', 'public, max-age=31536000, immutable')
  headers.set('X-Content-Type-Options', 'nosniff')
  const response = new Response(obj.body, { headers })
  if (edgeCache && cacheKey) {
    try {
      c.executionCtx.waitUntil(edgeCache.put(cacheKey, response.clone()).catch(() => {}))
    } catch {
      // 忽略无 executionCtx 或缓存写入异常
    }
  }
  return response
})

galleryRoutes.get('/thumb/:filename', async (c) => {
  const filename = c.req.param('filename') || ''
  if (!/^[a-zA-Z0-9._-]+\.(png|jpe?g|webp|gif)$/i.test(filename) || filename.includes('..')) {
    return c.json({ error: { message: '非法的画廊图片路径' } }, 400)
  }

  const edgeCache =
    typeof caches !== 'undefined' ? ((caches as unknown as { default?: Cache }).default ?? null) : null
  const reqUrl = new URL(c.req.url)
  const cacheKey = edgeCache ? new Request(`${reqUrl.origin}${reqUrl.pathname}`, { method: 'GET' }) : null
  const response = await serveThumbnailFromR2(c.env, `gallery/public/${filename}`, {
    cacheControl: 'public, max-age=31536000, immutable',
    fallbackCacheControl: 'public, max-age=300',
    edgeCache,
    edgeCacheKey: cacheKey,
    waitUntil: (p) => c.executionCtx.waitUntil(p),
  })
  if (!response) {
    return c.json({ error: { message: '画廊图片不存在' } }, 404)
  }
  return response
})

/**
 * 灵感画廊业务路由（挂载于 withSession 之后，支持登录态识别、个人投稿与外部采集入库）
 */
export const promptGalleryRoutes = new Hono<AppEnv>()

function shouldFilterSfwForUser(platform: PlatformConfig, user?: PublicUser | null): boolean {
  return platform.sfwMode !== false && !user?.allowNsfw
}

/** 公共社区/创作者同步的姿势卡与服装卡（路由分流至 /poses 与 /costumes，按站点与用户 NSFW 权限过滤） */
promptGalleryRoutes.get('/material-cards', async (c) => {
  const user = c.get('user')
  const platform = await getPlatformConfig(c.env.DB)
  const sfwOnly = shouldFilterSfwForUser(platform, user)
  const res = await c.env.DB.prepare(
    `SELECT * FROM gallery_items
     WHERE status = 'published'
       AND asset_target IN ('pose', 'costume')
       AND image_r2_key != ''
       ${sfwOnly ? 'AND is_nsfw = 0' : ''}
     ORDER BY published_at DESC, created_at DESC
     LIMIT 1000`
  ).all<GalleryItemRow>()

  const poses: PoseItem[] = []
  const costumes: CostumeItem[] = []

  for (const row of res.results || []) {
    const mediaUrl = toGalleryMediaUrl(row.image_r2_key)
    const thumbUrl = toGalleryThumbUrl(row.image_r2_key)
    if (!mediaUrl) continue
    const handle = (row.x_author_handle || '').replace(/^@+/, '').trim()
    const displayName = (row.x_author_name || row.author_name || '').trim()
    const authorLabel =
      row.source_platform === 'linux_do'
        ? `Linux.do · ${displayName || handle || '创作者'}`
        : row.source_platform === 'x' || (!row.source_platform && handle)
          ? handle
            ? `X · @${handle}`
            : `X · ${displayName || '创作者'}`
          : displayName || handle || '公开作品站'
    const postUrl = row.external_url || row.x_tweet_url || undefined
    const sourceHomeUrl =
      row.source_platform === 'x' && handle ? `https://x.com/${handle}` : postUrl
    const title = (row.title || '').trim()

    if (row.asset_target === 'pose') {
      const poseName = title || '姿势参考卡'
      let rawTags: string[] = []
      try {
        const parsedTags = JSON.parse(row.tags_json || '[]')
        if (Array.isArray(parsedTags)) {
          rawTags = parsedTags.filter((t): t is string => typeof t === 'string')
        }
      } catch {
        rawTags = []
      }
      const cat = normalizePoseMaterialCategory(row.category, `${poseName} ${row.prompt_text || ''}`)
      const explicitSystem = rawTags
        .find((t) => t.startsWith('system:'))
        ?.slice('system:'.length)
      const system = resolvePoseMaterialSystem(
        cat,
        explicitSystem,
        `${poseName} ${row.prompt_text || ''}`
      )
      poses.push({
        id: `xpose_${row.id}`,
        source: 'x-community',
        nsfw: row.is_nsfw === 1 ? true : undefined,
        体系: system,
        姿势编号: row.id.slice(0, 8),
        分类: cat,
        姿势名称: poseName,
        角度: '正面',
        缩略图: thumbUrl,
        原图: mediaUrl,
        来源: authorLabel,
        来源地址: sourceHomeUrl,
        原帖地址: postUrl,
        描述:
          row.prompt_source === 'ai_inferred' ? undefined : (row.prompt_text || '').trim() || undefined,
        检索: `${poseName} ${cat} ${system} ${authorLabel} ${row.prompt_text || ''}`.toLowerCase(),
      })
    } else if (row.asset_target === 'costume') {
      const costumeName = title || '服装参考卡'
      const cat = normalizeCostumeMaterialCategory(row.category, `${costumeName} ${row.prompt_text || ''}`)
      let rawTags: string[] = []
      try {
        const parsedTags = JSON.parse(row.tags_json || '[]')
        if (Array.isArray(parsedTags)) {
          rawTags = parsedTags.filter((t): t is string => typeof t === 'string')
        }
      } catch {
        rawTags = []
      }
      const isAnime = rawTags.includes('style:anime')
        ? true
        : rawTags.includes('style:realistic')
          ? false
          : /(?:二次元插画|动漫插画|动漫立绘|角色立绘|角色设计参考卡|漫画风|赛璐璐|手绘插画|anime\s*(?:style|art|illustration|character\s*sheet)|cel[- ]?shaded|2d\s*illustration)/i.test(
              `${costumeName} ${row.prompt_text || ''}`
            )
      const publicTags = [
        cat,
        authorLabel,
        ...rawTags.filter((t) => !/^(?:style|grid):/i.test(t)),
      ].filter(Boolean)
      costumes.push({
        id: `xcostume_${row.id}`,
        source: 'x-community',
        nsfw: row.is_nsfw === 1 ? true : undefined,
        一级分类: isAnime ? '二次元' : '现实',
        分类: cat,
        服装名称: costumeName,
        标签: [...new Set(publicTags)],
        关键词: `${costumeName} ${cat} ${authorLabel}`,
        缩略图: thumbUrl,
        预览图: thumbUrl,
        原图: mediaUrl,
        来源: authorLabel,
        来源地址: sourceHomeUrl,
        原帖地址: postUrl,
        描述:
          row.prompt_source === 'ai_inferred' ? undefined : (row.prompt_text || '').trim() || undefined,
        检索: `${costumeName} ${cat} ${authorLabel} ${row.prompt_text || ''}`.toLowerCase(),
      })
    }
  }

  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  return c.json({ synced: true, poses, costumes })
})

async function attachViewerInteractions(
  db: D1Database,
  items: GalleryItemDTO[],
  viewerUserId?: string | null
): Promise<GalleryItemDTO[]> {
  if (!viewerUserId || items.length === 0) return items
  const ids = items.map((i) => i.id)
  const placeholders = ids.map(() => '?').join(', ')
  const [likesRes, bookmarksRes] = await Promise.all([
    db
      .prepare(`SELECT item_id FROM gallery_likes WHERE user_id = ? AND item_id IN (${placeholders})`)
      .bind(viewerUserId, ...ids)
      .all<{ item_id: string }>(),
    db
      .prepare(
        `SELECT item_id FROM gallery_bookmarks WHERE user_id = ? AND item_id IN (${placeholders})`
      )
      .bind(viewerUserId, ...ids)
      .all<{ item_id: string }>(),
  ])
  const likedSet = new Set((likesRes.results || []).map((r) => r.item_id))
  const bookmarkedSet = new Set((bookmarksRes.results || []).map((r) => r.item_id))
  return items.map((item) => ({
    ...item,
    likedByMe: likedSet.has(item.id),
    bookmarkedByMe: bookmarkedSet.has(item.id),
  }))
}

async function isAuthorizedIngestRequest(c: Context<AppEnv>): Promise<boolean> {
  const adminUser = c.get('adminUser')
  if (adminUser?.role === 'admin') return true
  const authHeader = c.req.header('authorization') || ''
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : ''
  const headerKey = (c.req.header('x-gallery-ingest-key') || '').trim()
  const suppliedKey = bearerToken || headerKey
  if (!suppliedKey) return false
  return verifyGalleryIngestKey(c.env, suppliedKey)
}

promptGalleryRoutes.get('/items', async (c) => {
  const user = c.get('user')
  const adminUser = c.get('adminUser')
  const isAdmin = adminUser?.role === 'admin' || user?.role === 'admin'

  const sort = (c.req.query('sort') || 'featured') as GallerySortOrder
  const source = (c.req.query('source') || 'all').trim()
  const kind = (c.req.query('kind') || 'all').trim()
  const category = (c.req.query('category') || '').trim()
  const aspectRatio = (c.req.query('aspectRatio') || '').trim()
  const q = (c.req.query('q') || '').trim()
  const rawSeed = Number(c.req.query('seed') || '0')
  const homeSafe = c.req.query('homeSafe') === '1'
  const validSeed =
    Number.isFinite(rawSeed) && rawSeed > 0 ? Math.trunc(rawSeed) & 0x7fffffff : 0
  const limit = Math.min(80, Math.max(1, Number(c.req.query('limit') || '36') || 36))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)

  const platformCfg = await getPlatformConfig(c.env.DB)
  const where: string[] = [`status = 'published'`, `asset_target = 'gallery'`]
  // 首页公共展示窗（homeSafe=1）在全站 SFW 开启时始终强制只展示 SFW，不受单用户 allowNsfw 放行影响
  if ((homeSafe && platformCfg.sfwMode !== false) || shouldFilterSfwForUser(platformCfg, user)) {
    where.push(`is_nsfw = 0`)
  }
  const binds: unknown[] = []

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
  if (category && category !== '全部') {
    const catFilter = buildGalleryCategoryFilterSql(category)
    where.push(catFilter.clause)
    binds.push(...catFilter.binds)
  }
  if (aspectRatio && ['3:4', '1:1', '4:3', '9:16', '16:9'].includes(aspectRatio)) {
    where.push(`aspect_ratio = ?`)
    binds.push(aspectRatio)
  }
  if (q) {
    const like = `%${q}%`
    where.push(
      `(title LIKE ? OR author_name LIKE ? OR x_author_handle LIKE ? OR ((source_type = 'x_sync' OR source_platform IN ('x', 'linux_do') OR (source_type = 'user_t2i' AND prompt_public = 1)) AND (prompt_text LIKE ? OR prompt_zh LIKE ?)))`
    )
    binds.push(like, like, like, like, like)
  }

  const whereSql = `WHERE ${where.join(' AND ')}`
  const fetchLimit = limit + 1
  const useIndexedRingShuffle = !homeSafe && sort === 'featured' && validSeed > 0 && !q

  let listPromise: Promise<D1Result<GalleryItemRow>>
  if (useIndexedRingShuffle) {
    // 使用持久化 shuffle_key 索引按 seed 环形起始分段读取，避免全表扫描与临时排序
    const ringStart = (Math.imul(validSeed ^ 0x5bd1e995, 2246822519) >>> 0) & 0x7fffffff
    const branchCap = offset + fetchLimit
    const ringSql = `
      SELECT * FROM (
        SELECT * FROM gallery_items ${whereSql} AND is_featured = 1 AND shuffle_key >= ?
        ORDER BY shuffle_key ASC, id ASC LIMIT ?
      )
      UNION ALL
      SELECT * FROM (
        SELECT * FROM gallery_items ${whereSql} AND is_featured = 1 AND shuffle_key < ?
        ORDER BY shuffle_key ASC, id ASC LIMIT ?
      )
      UNION ALL
      SELECT * FROM (
        SELECT * FROM gallery_items ${whereSql} AND is_featured = 0 AND shuffle_key >= ?
        ORDER BY shuffle_key ASC, id ASC LIMIT ?
      )
      UNION ALL
      SELECT * FROM (
        SELECT * FROM gallery_items ${whereSql} AND is_featured = 0 AND shuffle_key < ?
        ORDER BY shuffle_key ASC, id ASC LIMIT ?
      )
      LIMIT ? OFFSET ?`
    listPromise = c.env.DB.prepare(ringSql)
      .bind(
        ...binds,
        ringStart,
        branchCap,
        ...binds,
        ringStart,
        branchCap,
        ...binds,
        ringStart,
        branchCap,
        ...binds,
        ringStart,
        branchCap,
        fetchLimit,
        offset
      )
      .all<GalleryItemRow>()
  } else {
    let orderSql: string
    if (homeSafe) {
      // 首页展示池安全闸：优先精选作品，其次优先已通过视觉安全扫描的作品，再按热度与发布时间排序
      orderSql = `ORDER BY is_featured DESC, CASE WHEN nsfw_scanned_at IS NOT NULL THEN 0 ELSE 1 END ASC, (like_count * 2 + bookmark_count * 2 + remix_count * 3) DESC, published_at DESC`
    } else if (sort === 'latest') {
      orderSql = `ORDER BY published_at DESC, created_at DESC`
    } else if (sort === 'remixes') {
      orderSql = `ORDER BY remix_count DESC, is_featured DESC, published_at DESC`
    } else if (sort === 'popular') {
      orderSql = `ORDER BY (like_count * 2 + bookmark_count * 2 + remix_count * 3) DESC, published_at DESC`
    } else {
      orderSql = `ORDER BY is_featured DESC, published_at DESC, created_at DESC`
    }
    listPromise = c.env.DB.prepare(
      `SELECT * FROM gallery_items ${whereSql} ${orderSql} LIMIT ? OFFSET ?`
    )
      .bind(...binds, fetchLimit, offset)
      .all<GalleryItemRow>()
  }

  // 仅首屏（offset === 0）统计总数，无限滚动后续翻页用 limit + 1 判断 hasMore，省去重复全表 COUNT
  const countPromise =
    offset === 0
      ? c.env.DB.prepare(`SELECT COUNT(*) AS total FROM gallery_items ${whereSql}`)
          .bind(...binds)
          .first<{ total: number }>()
      : Promise.resolve(null)

  const [listRes, countRes] = await Promise.all([listPromise, countPromise])

  const fetchedRows = listRes.results || []
  const hasMore = fetchedRows.length > limit
  const pageRows = hasMore ? fetchedRows.slice(0, limit) : fetchedRows

  const rawItems = pageRows.map((row) =>
    mapGalleryItemRow(row, { viewerUserId: user?.id, isAdmin })
  )
  const items = await attachViewerInteractions(c.env.DB, rawItems, user?.id)

  c.header('Cache-Control', 'no-store')
  return c.json({
    items,
    total: countRes ? Number(countRes.total ?? 0) : offset + pageRows.length + (hasMore ? 1 : 0),
    hasMore,
  })
})

promptGalleryRoutes.get('/items/:id', async (c) => {
  const user = c.get('user')
  const adminUser = c.get('adminUser')
  const isAdmin = adminUser?.role === 'admin' || user?.role === 'admin'
  const id = c.req.param('id')

  const row = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()

  if (!row) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }

  const isOwner = Boolean(user && row.author_user_id === user.id)
  if (row.status !== 'published' && !isOwner && !isAdmin) {
    return c.json({ error: { message: '该作品暂未公开展示' } }, 404)
  }
  if (row.is_nsfw === 1 && !isOwner && !isAdmin) {
    const platformCfg = await getPlatformConfig(c.env.DB)
    if (shouldFilterSfwForUser(platformCfg, user)) {
      return c.json({ error: { message: '画廊作品不存在' } }, 404)
    }
  }

  const [enriched] = await attachViewerInteractions(
    c.env.DB,
    [mapGalleryItemRow(row, { viewerUserId: user?.id, isAdmin })],
    user?.id
  )

  c.header('Cache-Control', 'no-store')
  return c.json({
    item: enriched,
  })
})

/** 点赞 / 取消点赞（原子写入并校准计数） */
promptGalleryRoutes.post('/items/:id/like', requireAuth, async (c) => {
  const user = c.get('user')!
  const itemId = c.req.param('id')

  const target = await c.env.DB.prepare(
    `SELECT id, status, title, author_user_id FROM gallery_items WHERE id = ?`
  )
    .bind(itemId)
    .first<{ id: string; status: string; title: string; author_user_id: string | null }>()
  if (!target || target.status !== 'published') {
    return c.json({ error: { message: '画廊作品不存在或未公开' } }, 404)
  }

  const existing = await c.env.DB.prepare(
    `SELECT 1 AS hit FROM gallery_likes WHERE item_id = ? AND user_id = ?`
  )
    .bind(itemId, user.id)
    .first<{ hit: number }>()

  const now = Date.now()
  const liked = !existing
  if (liked) {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO gallery_likes (item_id, user_id, created_at) VALUES (?, ?, ?)`
      ).bind(itemId, user.id, now),
      c.env.DB.prepare(
        `UPDATE gallery_items SET like_count = (SELECT COUNT(*) FROM gallery_likes WHERE item_id = ?), updated_at = ? WHERE id = ?`
      ).bind(itemId, now, itemId),
    ])
    await handleGalleryLikeNotification(c.env.DB, {
      itemId,
      title: target.title,
      authorUserId: target.author_user_id,
      actorUserId: user.id,
      actorName: (user.displayName || user.username || '创作者').trim(),
      now,
    })
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM gallery_likes WHERE item_id = ? AND user_id = ?`).bind(
        itemId,
        user.id
      ),
      c.env.DB.prepare(
        `UPDATE gallery_items SET like_count = (SELECT COUNT(*) FROM gallery_likes WHERE item_id = ?), updated_at = ? WHERE id = ?`
      ).bind(itemId, now, itemId),
    ])
  }

  const countRow = await c.env.DB.prepare(`SELECT like_count FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<{ like_count: number }>()

  return c.json({
    ok: true,
    liked,
    likeCount: Number(countRow?.like_count ?? 0),
  })
})

/** 收藏 / 取消收藏（原子写入并校准计数） */
promptGalleryRoutes.post('/items/:id/bookmark', requireAuth, async (c) => {
  const user = c.get('user')!
  const itemId = c.req.param('id')

  const target = await c.env.DB.prepare(
    `SELECT id, status FROM gallery_items WHERE id = ?`
  )
    .bind(itemId)
    .first<{ id: string; status: string }>()
  if (!target || target.status !== 'published') {
    return c.json({ error: { message: '画廊作品不存在或未公开' } }, 404)
  }

  const existing = await c.env.DB.prepare(
    `SELECT 1 AS hit FROM gallery_bookmarks WHERE item_id = ? AND user_id = ?`
  )
    .bind(itemId, user.id)
    .first<{ hit: number }>()

  const now = Date.now()
  const bookmarked = !existing
  if (bookmarked) {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT OR IGNORE INTO gallery_bookmarks (item_id, user_id, created_at) VALUES (?, ?, ?)`
      ).bind(itemId, user.id, now),
      c.env.DB.prepare(
        `UPDATE gallery_items SET bookmark_count = (SELECT COUNT(*) FROM gallery_bookmarks WHERE item_id = ?), updated_at = ? WHERE id = ?`
      ).bind(itemId, now, itemId),
    ])
  } else {
    await c.env.DB.batch([
      c.env.DB.prepare(`DELETE FROM gallery_bookmarks WHERE item_id = ? AND user_id = ?`).bind(
        itemId,
        user.id
      ),
      c.env.DB.prepare(
        `UPDATE gallery_items SET bookmark_count = (SELECT COUNT(*) FROM gallery_bookmarks WHERE item_id = ?), updated_at = ? WHERE id = ?`
      ).bind(itemId, now, itemId),
    ])
  }

  const countRow = await c.env.DB.prepare(`SELECT bookmark_count FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<{ bookmark_count: number }>()

  return c.json({
    ok: true,
    bookmarked,
    bookmarkCount: Number(countRow?.bookmark_count ?? 0),
  })
})

/** 我的收藏列表 */
promptGalleryRoutes.get('/bookmarks', requireAuth, async (c) => {
  const user = c.get('user')!
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || '60') || 60))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)
  const platformCfg = await getPlatformConfig(c.env.DB)
  const sfwClause = shouldFilterSfwForUser(platformCfg, user) ? 'AND gi.is_nsfw = 0' : ''

  const [listRes, countRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT gi.*
       FROM gallery_bookmarks gb
       JOIN gallery_items gi ON gi.id = gb.item_id
       WHERE gb.user_id = ? AND gi.status = 'published' ${sfwClause}
       ORDER BY gb.created_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(user.id, limit, offset)
      .all<GalleryItemRow>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS total
       FROM gallery_bookmarks gb
       JOIN gallery_items gi ON gi.id = gb.item_id
       WHERE gb.user_id = ? AND gi.status = 'published' ${sfwClause}`
    )
      .bind(user.id)
      .first<{ total: number }>(),
  ])

  const mapped = (listRes.results || []).map((row) =>
    mapGalleryItemRow(row, { viewerUserId: user.id, isAdmin: user.role === 'admin' })
  )
  const items = await attachViewerInteractions(c.env.DB, mapped, user.id)

  c.header('Cache-Control', 'no-store')
  return c.json({
    items,
    total: countRes?.total ?? 0,
  })
})

interface CommentQueryRow {
  id: string
  item_id: string
  user_id: string
  reply_to_id: string | null
  content: string
  created_at: number
  author_display_name: string | null
  author_username: string | null
  author_avatar: string | null
  reply_author_display_name: string | null
  reply_author_username: string | null
}

/** 作品评论列表（二级回复） */
promptGalleryRoutes.get('/items/:id/comments', async (c) => {
  const user = c.get('user')
  const adminUser = c.get('adminUser')
  const isAdmin = adminUser?.role === 'admin' || user?.role === 'admin'
  const itemId = c.req.param('id')

  const res = await c.env.DB.prepare(
    `SELECT
      gc.id,
      gc.item_id,
      gc.user_id,
      gc.reply_to_id,
      gc.content,
      gc.created_at,
      u.display_name AS author_display_name,
      u.username AS author_username,
      oa.avatar_url AS author_avatar,
      pu.display_name AS reply_author_display_name,
      pu.username AS reply_author_username
    FROM gallery_comments gc
    LEFT JOIN users u ON u.id = gc.user_id
    LEFT JOIN oauth_accounts oa ON oa.user_id = gc.user_id AND oa.provider = 'wechat_open'
    LEFT JOIN gallery_comments pgc ON pgc.id = gc.reply_to_id
    LEFT JOIN users pu ON pu.id = pgc.user_id
    WHERE gc.item_id = ? AND gc.status = 'visible'
    ORDER BY gc.created_at ASC
    LIMIT 120`
  )
    .bind(itemId)
    .all<CommentQueryRow>()

  const comments: GalleryCommentDTO[] = (res.results || []).map((row) => ({
    id: row.id,
    itemId: row.item_id,
    userId: row.user_id,
    authorName: (row.author_display_name || row.author_username || '创作者').trim(),
    authorAvatar: row.author_avatar || null,
    replyToId: row.reply_to_id || null,
    replyToAuthorName: row.reply_to_id
      ? (row.reply_author_display_name || row.reply_author_username || '创作者').trim()
      : null,
    content: row.content,
    createdAt: row.created_at,
    canDelete: Boolean(isAdmin || (user && user.id === row.user_id)),
  }))

  c.header('Cache-Control', 'no-store')
  return c.json({ items: comments })
})

/** 发表评论 / 回复（带频率限制） */
promptGalleryRoutes.post('/items/:id/comments', requireAuth, async (c) => {
  const user = c.get('user')!
  const itemId = c.req.param('id')

  const target = await c.env.DB.prepare(
    `SELECT id, status, title, author_user_id FROM gallery_items WHERE id = ?`
  )
    .bind(itemId)
    .first<{ id: string; status: string; title: string; author_user_id: string | null }>()
  if (!target || target.status !== 'published') {
    return c.json({ error: { message: '画廊作品不存在或暂未公开' } }, 404)
  }

  const rlDescriptors = [
    {
      scope: 'gallery_comment_user',
      identifier: user.id,
      maxAttempts: 6,
      windowMs: 60_000,
      lockMs: 60_000,
    },
  ]
  const rlCheck = await inspectRateLimits(c.env.DB, rlDescriptors)
  if (rlCheck.blocked) {
    return c.json(
      { error: { message: `发言太频繁了，请 ${formatRetryWait(rlCheck.retryAfterSec)}后再试` } },
      429
    )
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const content =
    typeof body.content === 'string'
      ? body.content.replace(/\r\n?/g, '\n').trim()
      : ''
  if (content.length < 1 || content.length > 300) {
    return c.json({ error: { message: '评论字数需在 1 ~ 300 字之间' } }, 400)
  }

  let replyToId: string | null = null
  let replyToAuthorName: string | null = null
  let replyToUserId: string | null = null
  if (typeof body.replyToId === 'string' && body.replyToId.trim()) {
    const parent = await c.env.DB.prepare(
      `SELECT gc.id, gc.user_id, u.display_name, u.username
       FROM gallery_comments gc
       LEFT JOIN users u ON u.id = gc.user_id
       WHERE gc.id = ? AND gc.item_id = ? AND gc.status = 'visible'`
    )
      .bind(body.replyToId.trim(), itemId)
      .first<{ id: string; user_id: string; display_name: string | null; username: string | null }>()
    if (parent) {
      replyToId = parent.id
      replyToUserId = parent.user_id
      replyToAuthorName = (parent.display_name || parent.username || '创作者').trim()
    }
  }

  const commentId = crypto.randomUUID()
  const now = Date.now()

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO gallery_comments (id, item_id, user_id, reply_to_id, content, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'visible', ?)`
    ).bind(commentId, itemId, user.id, replyToId, content, now),
    c.env.DB.prepare(
      `UPDATE gallery_items SET comment_count = (SELECT COUNT(*) FROM gallery_comments WHERE item_id = ? AND status = 'visible'), updated_at = ? WHERE id = ?`
    ).bind(itemId, now, itemId),
  ])

  await handleGalleryCommentNotification(c.env.DB, {
    itemId,
    title: target.title,
    authorUserId: target.author_user_id,
    replyToUserId,
    actorUserId: user.id,
    actorName: (user.displayName || user.username || '创作者').trim(),
    commentId,
    content,
    now,
  })

  await recordRateLimitHit(c.env.DB, rlDescriptors, rlCheck, now).catch(() => {})

  const countRow = await c.env.DB.prepare(`SELECT comment_count FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<{ comment_count: number }>()

  const comment: GalleryCommentDTO = {
    id: commentId,
    itemId,
    userId: user.id,
    authorName: (user.displayName || user.username || '创作者').trim(),
    authorAvatar: user.avatarUrl || null,
    replyToId,
    replyToAuthorName,
    content,
    createdAt: now,
    canDelete: true,
  }

  return c.json(
    {
      ok: true,
      comment,
      commentCount: Number(countRow?.comment_count ?? 1),
    },
    201
  )
})

/** 删除评论（本人或管理员可删） */
promptGalleryRoutes.delete('/comments/:commentId', requireAuth, async (c) => {
  const user = c.get('user')!
  const adminUser = c.get('adminUser')
  const isAdmin = adminUser?.role === 'admin' || user.role === 'admin'
  const commentId = c.req.param('commentId')

  const row = await c.env.DB.prepare(
    `SELECT id, item_id, user_id, status FROM gallery_comments WHERE id = ?`
  )
    .bind(commentId)
    .first<{ id: string; item_id: string; user_id: string; status: string }>()

  if (!row || row.status !== 'visible') {
    return c.json({ error: { message: '评论不存在或已删除' } }, 404)
  }
  if (row.user_id !== user.id && !isAdmin) {
    return c.json({ error: { message: '无权删除该评论' } }, 403)
  }

  const now = Date.now()
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE gallery_comments SET status = 'deleted' WHERE id = ?`).bind(
      commentId
    ),
    c.env.DB.prepare(
      `UPDATE gallery_items SET comment_count = (SELECT COUNT(*) FROM gallery_comments WHERE item_id = ? AND status = 'visible'), updated_at = ? WHERE id = ?`
    ).bind(row.item_id, now, row.item_id),
  ])

  const countRow = await c.env.DB.prepare(`SELECT comment_count FROM gallery_items WHERE id = ?`)
    .bind(row.item_id)
    .first<{ comment_count: number }>()

  return c.json({
    ok: true,
    commentCount: Number(countRow?.comment_count ?? 0),
  })
})

/** 供 Grok Bot Routine / 定时任务拉取已启用的同步来源列表（支持 ?platform=x|linux_do|static_site、?handle=xxx 与 ?limit=1..100，按从未同步/最久未同步优先排序） */
promptGalleryRoutes.get('/sync-sources', async (c) => {
  if (!(await isAuthorizedIngestRequest(c))) {
    return c.json({ error: { message: '未授权的同步源查询请求' } }, 401)
  }
  const platformParam = (c.req.query('platform') || '').trim()
  const validPlatform =
    platformParam === 'x' || platformParam === 'linux_do' || platformParam === 'static_site'
      ? platformParam
      : null
  const handleParam = (c.req.query('handle') || '').replace(/^@+/, '').trim()
  const rawLimit = Number(c.req.query('limit') || '')
  const limit =
    Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(100, Math.floor(rawLimit)) : null

  const clauses = ['enabled = 1']
  const binds: unknown[] = []
  if (validPlatform) {
    clauses.push(`platform = ?`)
    binds.push(validPlatform)
  }
  if (handleParam) {
    clauses.push(`LOWER(handle) = LOWER(?)`)
    binds.push(handleParam)
  }

  let sql = `SELECT * FROM x_sync_sources WHERE ${clauses.join(' AND ')} ORDER BY COALESCE(last_synced_at, 0) ASC, updated_at ASC`
  if (limit !== null) {
    sql += ` LIMIT ?`
    binds.push(limit)
  }

  const res = await c.env.DB.prepare(sql)
    .bind(...binds)
    .all<XSyncSourceRow>()

  return c.json({
    items: (res.results || []).map(mapXSyncSourceRow),
  })
})

/**
 * 同步游标上报接口（闭环核心）：
 * 外部采集器（如 Grok Bot Routine）每扫描完一位博主后调用，无论本轮是否入库新作品（含全部跳过的水帖），
 * 均单调扩张已扫描区间 [oldest_tweet_id, last_tweet_id]，避免下次重复扫描消耗额度。
 */
promptGalleryRoutes.post('/sync-sources/checkpoint', async (c) => {
  if (!(await isAuthorizedIngestRequest(c))) {
    return c.json({ error: { message: '未授权的游标上报请求' } }, 401)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const platform =
    body.platform === 'linux_do' || body.platform === 'static_site' ? body.platform : 'x'
  const handle = (typeof body.handle === 'string' ? body.handle : '')
    .replace(/^@+/, '')
    .trim()
    .slice(0, 80)
  if (!handle) {
    return c.json({ error: { message: '缺少必填字段 handle' } }, 400)
  }

  const parseTweetIdField = (val: unknown, fieldName: string): string | null => {
    if (val === undefined || val === null || val === '') return null
    const clean = String(val).trim()
    if (!/^\d{10,25}$/.test(clean)) {
      throw new Error(`字段 ${fieldName} 必须为 10~25 位纯数字推文 ID`)
    }
    return clean
  }

  let newestTweetId: string | null = null
  let oldestTweetId: string | null = null
  try {
    newestTweetId = parseTweetIdField(body.newestTweetId ?? body.lastTweetId, 'newestTweetId')
    oldestTweetId = parseTweetIdField(body.oldestTweetId, 'oldestTweetId')
  } catch (err) {
    return c.json({ error: { message: err instanceof Error ? err.message : '游标参数无效' } }, 400)
  }

  const existing = await c.env.DB.prepare(
    `SELECT * FROM x_sync_sources WHERE LOWER(handle) = LOWER(?) AND platform = ? LIMIT 1`
  )
    .bind(handle, platform)
    .first<XSyncSourceRow>()

  if (!existing) {
    return c.json({ error: { message: `未找到来源记录：${platform}/${handle}` } }, 404)
  }

  const now = Date.now()
  const backfillDone =
    typeof body.backfillDone === 'boolean'
      ? body.backfillDone
        ? 1
        : 0
      : existing.backfill_done === 1
        ? 1
        : 0
  const lastError =
    typeof body.error === 'string' && body.error.trim()
      ? body.error.trim().slice(0, 400)
      : null

  await c.env.DB.prepare(
    `UPDATE x_sync_sources
     SET last_synced_at = ?,
         last_tweet_id = CASE
           WHEN ? IS NOT NULL AND (
             last_tweet_id IS NULL OR last_tweet_id = ''
             OR LENGTH(?) > LENGTH(last_tweet_id)
             OR (LENGTH(?) = LENGTH(last_tweet_id) AND ? > last_tweet_id)
           ) THEN ?
           ELSE last_tweet_id
         END,
         oldest_tweet_id = CASE
           WHEN ? IS NOT NULL AND (
             oldest_tweet_id IS NULL OR oldest_tweet_id = ''
             OR LENGTH(?) < LENGTH(oldest_tweet_id)
             OR (LENGTH(?) = LENGTH(oldest_tweet_id) AND ? < oldest_tweet_id)
           ) THEN ?
           ELSE oldest_tweet_id
         END,
         backfill_done = ?,
         last_error = ?,
         updated_at = ?
     WHERE id = ?`
  )
    .bind(
      now,
      newestTweetId,
      newestTweetId,
      newestTweetId,
      newestTweetId,
      newestTweetId,
      oldestTweetId,
      oldestTweetId,
      oldestTweetId,
      oldestTweetId,
      oldestTweetId,
      backfillDone,
      lastError,
      now,
      existing.id
    )
    .run()

  const updated = await c.env.DB.prepare(`SELECT * FROM x_sync_sources WHERE id = ?`)
    .bind(existing.id)
    .first<XSyncSourceRow>()

  return c.json({
    ok: true,
    source: updated ? mapXSyncSourceRow(updated) : mapXSyncSourceRow(existing),
  })
})

promptGalleryRoutes.get('/mine', requireAuth, async (c) => {
  const user = c.get('user')!
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || '60') || 60))
  const offset = Math.max(0, Number(c.req.query('offset') || '0') || 0)

  const [listRes, countRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM gallery_items WHERE author_user_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`
    )
      .bind(user.id, limit, offset)
      .all<GalleryItemRow>(),
    c.env.DB.prepare(`SELECT COUNT(*) AS total FROM gallery_items WHERE author_user_id = ?`)
      .bind(user.id)
      .first<{ total: number }>(),
  ])

  const mapped = (listRes.results || []).map((row) =>
    mapGalleryItemRow(row, { viewerUserId: user.id, isAdmin: user.role === 'admin' })
  )
  const items = await attachViewerInteractions(c.env.DB, mapped, user.id)

  c.header('Cache-Control', 'no-store')
  return c.json({
    items,
    total: countRes?.total ?? 0,
  })
})

promptGalleryRoutes.post('/publish', requireAuth, async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const jobId = typeof body.jobId === 'string' ? body.jobId.trim() : ''
  if (!jobId) {
    return c.json({ error: { message: '缺少要分享的作品任务 ID' } }, 400)
  }

  const job = await c.env.DB.prepare(`SELECT * FROM generation_jobs WHERE id = ?`)
    .bind(jobId)
    .first<JobRow>()

  if (!job) {
    return c.json({ error: { message: '作品记录不存在' } }, 404)
  }
  if (job.user_id !== user.id) {
    return c.json({ error: { message: '只能分享自己创作的作品' } }, 403)
  }
  if (job.status !== 'succeeded' || !job.result_r2_key) {
    return c.json({ error: { message: '仅已成功生成的作品可分享到公共画廊' } }, 400)
  }

  let snapshot: GenerationSnapshot | null = null
  try {
    snapshot = JSON.parse(job.snapshot_json) as GenerationSnapshot
  } catch {
    snapshot = null
  }

  const sourceKind = snapshot?.sourceKind
  const isWorkshopOrEditWork =
    Boolean(snapshot?.localEdit) ||
    (Boolean(sourceKind) && sourceKind !== 'studio')
  const isPromptMode = snapshot?.generationMode === 'prompt' && !isWorkshopOrEditWork
  const castPrep = isPromptMode
    ? prepareCastWorkForGallery(snapshot?.userPrompt, snapshot?.castRefs)
    : null
  const sourceType: GalleryItemSourceType = isPromptMode ? 'user_t2i' : 'user_recipe'
  const rawTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : ''
  const title =
    rawTitle ||
    (isPromptMode && castPrep?.suggestedTitle
      ? castPrep.suggestedTitle
      : isPromptMode && snapshot?.userPrompt
        ? `${snapshot.userPrompt.replace(/\s+/g, ' ').slice(0, 32)}${snapshot.userPrompt.length > 32 ? '…' : ''}`
        : job.recipe_summary || 'AI 灵感作品')

  const category = normalizeGalleryCategory(
    typeof body.category === 'string' ? body.category : ''
  )
  const canSharePrompt = Boolean(
    isPromptMode &&
      (castPrep?.hasCastRefs ? castPrep.hasReusableScenePrompt : (snapshot?.userPrompt || '').trim())
  )
  const promptPublic = canSharePrompt ? body.promptPublic !== false : false

  // 严格边界：仅 user_t2i 存入可复用提示词；带私有 @演员 的作品只存脱敏后的场景词，短词直接置空按纯图参考入库
  const promptText = canSharePrompt
    ? (castPrep?.hasCastRefs ? castPrep.reusablePrompt : (snapshot?.userPrompt || '').trim()).slice(
        0,
        8000
      )
    : ''
  const promptZh =
    canSharePrompt && !castPrep?.hasCastRefs && typeof body.promptZh === 'string'
      ? body.promptZh.trim().slice(0, 8000)
      : ''
  const recipePublicJson =
    !isPromptMode && snapshot
      ? JSON.stringify(buildSanitizedPublicRecipe(snapshot))
      : null

  const existing = await c.env.DB.prepare(
    `SELECT * FROM gallery_items WHERE source_job_id = ? LIMIT 1`
  )
    .bind(job.id)
    .first<GalleryItemRow>()

  if (existing && (existing.status === 'pending' || existing.status === 'published')) {
    return c.json(
      {
        error: {
          message:
            existing.status === 'published'
              ? '该作品已在公共画廊展示，无需重复提交'
              : '该作品正在审核中，请耐心等待管理员审核',
        },
      },
      409
    )
  }

  // 复制成图到公共画廊独立前缀 gallery/public/，与私有目录 generations/<userId>/ 彻底隔离
  const sourceObj = await c.env.BUCKET.get(job.result_r2_key)
  if (!sourceObj || !sourceObj.body) {
    return c.json({ error: { message: '云端原图不存在或已过期，无法分享' } }, 404)
  }
  const rawMime =
    sourceObj.httpMetadata?.contentType ||
    job.result_mime ||
    'image/png'
  const mime = rawMime.split(';')[0]!.trim().toLowerCase()
  if (
    !/^image\/(png|jpeg|jpg|webp|gif)$/.test(mime) ||
    job.result_r2_key.toLowerCase().endsWith('.svg')
  ) {
    return c.json(
      { error: { message: '矢量 SVG 作品暂不支持直接投稿画廊，请先导出 PNG 图片后再分享' } },
      400
    )
  }
  const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime
  const extFromMime =
    normalizedMime === 'image/jpeg'
      ? 'jpg'
      : normalizedMime === 'image/webp'
        ? 'webp'
        : normalizedMime === 'image/gif'
          ? 'gif'
          : 'png'
  const keyExtMatch = job.result_r2_key.match(/\.(png|jpe?g|webp|gif)$/i)
  const ext = keyExtMatch ? keyExtMatch[1].toLowerCase().replace('jpeg', 'jpg') : extFromMime

  const now = Date.now()
  const itemId = existing?.id || crypto.randomUUID()
  const publicR2Key = `gallery/public/${itemId}.${ext}`

  // 直接流式复制 R2 对象，避免把整张 4K 成图全量缓冲进 128MB Worker 内存
  const imageBytes = sourceObj.size || 0
  await c.env.BUCKET.put(publicR2Key, sourceObj.body, {
    httpMetadata: { contentType: normalizedMime },
    customMetadata: {
      galleryItemId: itemId,
      authorUserId: user.id,
      sourceJobId: job.id,
    },
  })

  if (existing && existing.image_r2_key && existing.image_r2_key !== publicR2Key) {
    await c.env.BUCKET.delete(existing.image_r2_key).catch(() => {})
    await deleteThumbIfExists(c.env.BUCKET, existing.image_r2_key)
  }

  const authorName = (user.displayName || user.username || '站内创作者').trim().slice(0, 40)
  const aspectRatio = normalizeGalleryAspectRatio(job.aspect_ratio)
  const creationKind: GalleryCreationKind = sourceType === 'user_recipe' ? 'recipe' : 't2i'

  if (existing) {
    await c.env.DB.prepare(
      `UPDATE gallery_items SET
        status = 'pending',
        creation_kind = ?,
        source_platform = 'community',
        author_name = ?,
        title = ?,
        prompt_text = ?,
        prompt_zh = ?,
        prompt_public = ?,
        recipe_public_json = ?,
        aspect_ratio = ?,
        profile_name = ?,
        style_preset = ?,
        image_r2_key = ?,
        thumb_r2_key = ?,
        image_mime = ?,
        image_bytes = ?,
        tags_json = ?,
        category = ?,
        is_nsfw = ?,
        review_note = '',
        reviewed_by = NULL,
        reviewed_at = NULL,
        updated_at = ?
      WHERE id = ?`
    )
      .bind(
        creationKind,
        authorName,
        title,
        promptText,
        promptZh,
        promptPublic ? 1 : 0,
        recipePublicJson,
        aspectRatio,
        job.profile_name || null,
        job.style_preset || 'none',
        publicR2Key,
        publicR2Key,
        mime,
        imageBytes,
        '[]',
        category,
        detectGalleryNsfwFromText(`${title} ${promptText} ${promptZh}`) ? 1 : 0,
        now,
        itemId
      )
      .run()
  } else {
    await c.env.DB.prepare(
      `INSERT INTO gallery_items (
        id, source_type, creation_kind, source_platform, status, author_user_id, author_name, source_job_id,
        title, prompt_text, prompt_zh, prompt_public, recipe_public_json,
        aspect_ratio, profile_name, style_preset,
        image_r2_key, thumb_r2_key, image_mime, image_bytes,
        tags_json, category, is_nsfw, created_at, updated_at, shuffle_key
      ) VALUES (?, ?, ?, 'community', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
    )
      .bind(
        itemId,
        sourceType,
        creationKind,
        user.id,
        authorName,
        job.id,
        title,
        promptText,
        promptZh,
        promptPublic ? 1 : 0,
        recipePublicJson,
        aspectRatio,
        job.profile_name || null,
        job.style_preset || 'none',
        publicR2Key,
        publicR2Key,
        mime,
        imageBytes,
        '[]',
        category,
        detectGalleryNsfwFromText(`${title} ${promptText} ${promptZh}`) ? 1 : 0,
        now,
        now
      )
      .run()
  }

  const created = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(itemId)
    .first<GalleryItemRow>()

  return c.json(
    {
      ok: true,
      item: created
        ? mapGalleryItemRow(created, { viewerUserId: user.id, isAdmin: user.role === 'admin' })
        : null,
    },
    201
  )
})

promptGalleryRoutes.post('/mine/:id/withdraw', requireAuth, async (c) => {
  const user = c.get('user')!
  const id = c.req.param('id')

  const row = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()

  if (!row) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }
  if (row.author_user_id !== user.id) {
    return c.json({ error: { message: '无权操作该画廊作品' } }, 403)
  }

  const now = Date.now()
  await c.env.DB.prepare(
    `UPDATE gallery_items SET status = 'hidden', updated_at = ? WHERE id = ?`
  )
    .bind(now, id)
    .run()

  const updated = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()

  return c.json({
    ok: true,
    item: updated
      ? mapGalleryItemRow(updated, { viewerUserId: user.id, isAdmin: user.role === 'admin' })
      : null,
  })
})

promptGalleryRoutes.delete('/mine/:id', requireAuth, async (c) => {
  const user = c.get('user')!
  const id = c.req.param('id')

  const row = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
    .bind(id)
    .first<GalleryItemRow>()

  if (!row) {
    return c.json({ error: { message: '画廊作品不存在' } }, 404)
  }
  if (row.author_user_id !== user.id && user.role !== 'admin') {
    return c.json({ error: { message: '无权删除该画廊作品' } }, 403)
  }

  if (row.image_r2_key) {
    await c.env.BUCKET.delete(row.image_r2_key).catch(() => {})
    await deleteThumbIfExists(c.env.BUCKET, row.image_r2_key)
  }
  if (row.thumb_r2_key && row.thumb_r2_key !== row.image_r2_key) {
    await c.env.BUCKET.delete(row.thumb_r2_key).catch(() => {})
  }
  await deleteGalleryReferenceImagesFromR2(row.reference_images_json, c.env.BUCKET)
  await c.env.DB.prepare(`DELETE FROM gallery_items WHERE id = ?`).bind(id).run()
  return c.json({ ok: true })
})

/**
 * 供外部同步脚本 / GCP VPS / 浏览器插件推送 X 与 Linux.do 作品（含文生图与参考图转绘）的自动化入库 Webhook。
 * 鉴权：支持管理员会话，或 Header `Authorization: Bearer <GALLERY_INGEST_KEY>` / `X-Gallery-Ingest-Key`。
 */
promptGalleryRoutes.post('/ingest', async (c) => {
  if (!(await isAuthorizedIngestRequest(c))) {
    return c.json({ error: { message: '未授权的画廊入库请求' } }, 401)
  }

  const contentLength = Number(c.req.header('content-length') || 0)
  if (Number.isFinite(contentLength) && contentLength > 28 * 1024 * 1024) {
    return c.json({ error: { message: '批量入库请求体过大，请分批推送（单次不超过 28MB）' } }, 413)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawItems = Array.isArray(body.items) ? body.items : [body]
  if (rawItems.length === 0 || rawItems.length > 20) {
    return c.json({ error: { message: '单次批量入库需包含 1~20 条作品' } }, 400)
  }

  const results: Array<{
    tweetId?: string
    externalId?: string
    itemId?: string
    status: 'created' | 'skipped_duplicate' | 'failed'
    error?: string
  }> = []

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') {
      results.push({ status: 'failed', error: '条目格式无效' })
      continue
    }
    const rec = raw as Record<string, unknown>
    try {
      const rawUrlInput =
        (typeof rec.postUrl === 'string' && rec.postUrl.trim()) ||
        (typeof rec.tweetUrl === 'string' && rec.tweetUrl.trim()) ||
        ''
      const parsedLinuxDo = parseLinuxDoTopicUrl(rawUrlInput)
      const parsedTweet = parseXTweetUrl(
        rawUrlInput || (typeof rec.tweetId === 'string' ? rec.tweetId.trim() : '')
      )
      const platform: 'x' | 'linux_do' | 'editorial' =
        rec.platform === 'linux_do' || rec.sourceType === 'linux_do' || parsedLinuxDo
          ? 'linux_do'
          : rec.platform === 'editorial' && !parsedTweet
            ? 'editorial'
            : 'x'

      const rawExternalId = typeof rec.externalId === 'string' ? rec.externalId.trim().slice(0, 80) : ''
      const tweetIdInput = typeof rec.tweetId === 'string' ? rec.tweetId.trim().slice(0, 64) : ''
      const tweetId =
        platform === 'x' ? parsedTweet?.tweetId || tweetIdInput || '' : ''
      const externalId =
        rawExternalId ||
        (platform === 'linux_do'
          ? parsedLinuxDo?.externalId ||
            (typeof rec.topicId === 'string' || typeof rec.topicId === 'number'
              ? `linux_do:${String(rec.topicId).trim()}`
              : '')
          : tweetId
            ? `x:${tweetId}`
            : '')

      if (!externalId && !tweetId) {
        results.push({
          status: 'failed',
          error:
            platform === 'linux_do'
              ? '缺少有效的 postUrl / topicId / externalId'
              : '缺少有效的 tweetId 或 tweetUrl',
        })
        continue
      }

      const dup = externalId
        ? await c.env.DB.prepare(
            `SELECT id FROM gallery_items WHERE external_id = ? OR (? != '' AND x_tweet_id = ?) LIMIT 1`
          )
            .bind(externalId, tweetId, tweetId)
            .first<{ id: string }>()
        : await c.env.DB.prepare(`SELECT id FROM gallery_items WHERE x_tweet_id = ? LIMIT 1`)
            .bind(tweetId)
            .first<{ id: string }>()
      if (dup) {
        results.push({
          tweetId: tweetId || undefined,
          externalId: externalId || undefined,
          itemId: dup.id,
          status: 'skipped_duplicate',
        })
        continue
      }

      const authorHandle = (
        typeof rec.authorHandle === 'string' && rec.authorHandle.trim()
          ? rec.authorHandle.trim()
          : parsedTweet?.handle || ''
      )
        .replace(/^@+/, '')
        .slice(0, 60)

      const authorName = (
        typeof rec.authorName === 'string' && rec.authorName.trim()
          ? rec.authorName.trim()
          : authorHandle
            ? `@${authorHandle}`
            : platform === 'linux_do'
              ? 'Linux.do 创作者'
              : 'X 提示词博主'
      ).slice(0, 80)

      const rawAuthorAvatar =
        typeof rec.authorAvatar === 'string' && rec.authorAvatar.trim()
          ? rec.authorAvatar.trim().slice(0, 400)
          : null
      const authorAvatar = await resolveAndCacheAuthorAvatar({
        platform,
        authorHandle,
        avatarUrl: rawAuthorAvatar,
        env: c.env,
      })

      const postUrl =
        (platform === 'linux_do' ? parsedLinuxDo?.canonicalUrl : parsedTweet?.canonicalUrl) ||
        (rawUrlInput.startsWith('https://')
          ? rawUrlInput.slice(0, 400)
          : platform === 'x' && tweetId
            ? authorHandle
              ? `https://x.com/${authorHandle}/status/${tweetId}`
              : `https://x.com/i/status/${tweetId}`
            : null)

      const promptText = cleanTweetTextToPrompt(
        typeof rec.promptText === 'string' ? rec.promptText : ''
      ).slice(0, 8000)
      const promptZh =
        typeof rec.promptZh === 'string' ? rec.promptZh.trim().slice(0, 8000) : ''
      if (!promptText && !promptZh) {
        results.push({
          tweetId: tweetId || undefined,
          externalId: externalId || undefined,
          status: 'failed',
          error: '缺少 promptText 或 promptZh',
        })
        continue
      }

      const title = (
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim()
          : promptZh.split('\n')[0]?.trim() ||
            promptText.split('\n')[0]?.trim() ||
            `${authorName} 作品`
      ).slice(0, 80)

      const itemId = crypto.randomUUID()
      const uploadedR2Keys: string[] = []
      let stored: { r2Key: string; mime: string; bytes: number; sha256: string }
      const storedRefs: StoredGalleryReferenceImage[] = []

      try {
        stored = await storeGalleryImageToR2(
          {
            imageUrl: typeof rec.imageUrl === 'string' ? rec.imageUrl.trim() : undefined,
            imageBase64: typeof rec.imageBase64 === 'string' ? rec.imageBase64.trim() : undefined,
          },
          itemId,
          c.env,
          { galleryItemId: itemId, platform, externalId }
        )
        uploadedR2Keys.push(stored.r2Key)

        const dupByHash = await findGalleryItemByImageSha256(c.env.DB, stored.sha256)
        if (dupByHash) {
          for (const k of uploadedR2Keys) {
            await c.env.BUCKET.delete(k).catch(() => {})
          }
          results.push({
            tweetId: tweetId || undefined,
            externalId: externalId || undefined,
            itemId: dupByHash.id,
            status: 'skipped_duplicate',
          })
          continue
        }

        // 支持 referenceImages 数组（对象含 imageUrl/imageBase64）或简写 referenceImageUrls 字符串数组
        const normalizedRefInputs: Array<{
          imageUrl?: string
          imageBase64?: string
          width?: number
          height?: number
          label?: string
        }> = []
        if (Array.isArray(rec.referenceImages)) {
          for (const item of rec.referenceImages.slice(0, 4)) {
            if (!item || typeof item !== 'object') continue
            const r = item as Record<string, unknown>
            normalizedRefInputs.push({
              imageUrl: typeof r.imageUrl === 'string' ? r.imageUrl.trim() : undefined,
              imageBase64: typeof r.imageBase64 === 'string' ? r.imageBase64.trim() : undefined,
              width: typeof r.width === 'number' ? r.width : undefined,
              height: typeof r.height === 'number' ? r.height : undefined,
              label: typeof r.label === 'string' ? r.label.trim() : undefined,
            })
          }
        } else if (Array.isArray(rec.referenceImageUrls)) {
          for (const url of rec.referenceImageUrls.slice(0, 4)) {
            if (typeof url === 'string' && url.trim()) {
              normalizedRefInputs.push({ imageUrl: url.trim() })
            }
          }
        }

        for (let i = 0; i < normalizedRefInputs.length; i++) {
          const refIn = normalizedRefInputs[i]
          if (!refIn.imageUrl && !refIn.imageBase64) continue
          const savedRef = await storeGalleryImageToR2(
            { imageUrl: refIn.imageUrl, imageBase64: refIn.imageBase64 },
            `${itemId}_ref_${i + 1}`,
            c.env,
            { galleryItemId: itemId, platform, role: 'reference' }
          )
          uploadedR2Keys.push(savedRef.r2Key)
          storedRefs.push({
            r2Key: savedRef.r2Key,
            width:
              typeof refIn.width === 'number' && Number.isFinite(refIn.width) && refIn.width > 0
                ? Math.trunc(refIn.width)
                : null,
            height:
              typeof refIn.height === 'number' && Number.isFinite(refIn.height) && refIn.height > 0
                ? Math.trunc(refIn.height)
                : null,
            label: refIn.label ? refIn.label.slice(0, 40) : `参考图 ${storedRefs.length + 1}`,
          })
        }
      } catch (err) {
        for (const k of uploadedR2Keys) {
          await c.env.BUCKET.delete(k).catch(() => {})
        }
        results.push({
          tweetId: tweetId || undefined,
          externalId: externalId || undefined,
          status: 'failed',
          error: err instanceof Error ? err.message : '转存图片失败',
        })
        continue
      }

      const width =
        typeof rec.width === 'number' && Number.isFinite(rec.width) && rec.width > 0
          ? Math.trunc(rec.width)
          : null
      const height =
        typeof rec.height === 'number' && Number.isFinite(rec.height) && rec.height > 0
          ? Math.trunc(rec.height)
          : null
      const aspectRatio =
        typeof rec.aspectRatio === 'string' && rec.aspectRatio.trim()
          ? normalizeGalleryAspectRatio(rec.aspectRatio)
          : inferAspectRatioFromDims(width ?? undefined, height ?? undefined)

      let sourceAutoPublish = false
      let sourceDefaultNsfw = false
      if (authorHandle && (platform === 'x' || platform === 'linux_do')) {
        const sourceRow = await c.env.DB.prepare(
          `SELECT * FROM x_sync_sources WHERE LOWER(handle) = LOWER(?) AND platform = ? LIMIT 1`
        )
          .bind(authorHandle, platform)
          .first<XSyncSourceRow>()
        if (sourceRow && sourceRow.enabled === 1) {
          if (sourceRow.auto_publish === 1) sourceAutoPublish = true
          if (sourceRow.default_nsfw === 1) sourceDefaultNsfw = true
        }
      }

      const shouldPublish = rec.autoPublish === true || sourceAutoPublish
      const status = shouldPublish ? 'published' : 'pending'
      const now = Date.now()
      const category = normalizeGalleryCategory(
        typeof rec.category === 'string' ? rec.category : ''
      )
      const creationKind: GalleryCreationKind =
        storedRefs.length > 0 || rec.creationKind === 'i2i_redraw' ? 'i2i_redraw' : 't2i'

      const rawProfileName =
        typeof rec.profileName === 'string' ? rec.profileName.trim().slice(0, 60) : ''
      const profileName = rawProfileName
        ? resolveGalleryModelBadge(rawProfileName)?.familyName || rawProfileName
        : null
      const itemIsNsfw =
        rec.isNsfw === true ||
        sourceDefaultNsfw ||
        detectGalleryNsfwFromText(`${title} ${promptText} ${promptZh} ${authorHandle} ${authorName}`)

      await c.env.DB.prepare(
        `INSERT INTO gallery_items (
          id, source_type, creation_kind, source_platform, status, author_name,
          x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
          external_id, external_url, reference_images_json,
          title, prompt_text, prompt_zh, prompt_public,
          aspect_ratio, width, height, profile_name,
          image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
          tags_json, category, is_featured, is_nsfw, created_at, updated_at, published_at, shuffle_key
        ) VALUES (?, 'x_sync', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
      )
        .bind(
          itemId,
          creationKind,
          platform,
          status,
          authorName,
          tweetId || null,
          authorHandle || null,
          authorName,
          authorAvatar,
          postUrl,
          externalId || null,
          postUrl,
          JSON.stringify(storedRefs),
          title,
          promptText || promptZh,
          promptZh,
          aspectRatio,
          width,
          height,
          profileName,
          stored.r2Key,
          stored.r2Key,
          stored.mime,
          stored.bytes,
          stored.sha256,
          '[]',
          category,
          rec.isFeatured === true ? 1 : 0,
          itemIsNsfw ? 1 : 0,
          now,
          now,
          shouldPublish ? now : null
        )
        .run()

      if (platform === 'x' && authorHandle && tweetId) {
        await c.env.DB.prepare(
          `UPDATE x_sync_sources SET last_tweet_id = ?, last_synced_at = ?, last_error = NULL, updated_at = ? WHERE LOWER(handle) = LOWER(?)`
        )
          .bind(tweetId, now, now, authorHandle)
          .run()
          .catch(() => {})
      }

      results.push({
        tweetId: tweetId || undefined,
        externalId: externalId || undefined,
        itemId,
        status: 'created',
      })
    } catch (err) {
      results.push({
        status: 'failed',
        error: err instanceof Error ? err.message : '入库失败',
      })
    }
  }

  return c.json({
    ok: true,
    created: results.filter((r) => r.status === 'created').length,
    skipped: results.filter((r) => r.status === 'skipped_duplicate').length,
    failed: results.filter((r) => r.status === 'failed').length,
    results,
  })
})

/**
 * 批量查重接口：供油猴脚本（Linux.do 整帖增量扫描 / X 网页收录）与同步脚本前置查重，避免重复传图与重复调 LLM。
 */
promptGalleryRoutes.post('/check-existing', async (c) => {
  if (!(await isAuthorizedIngestRequest(c))) {
    return c.json({ error: { message: '未授权的画廊查重请求' } }, 401)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const rawIds = Array.isArray(body.externalIds)
    ? body.externalIds
        .map((x) => String(x || '').trim())
        .filter(Boolean)
        .slice(0, 200)
    : []
  if (rawIds.length === 0) {
    return c.json({ existingIds: [], missingIds: [] })
  }

  const uniqueIds = Array.from(new Set(rawIds))
  const expandedSet = new Set<string>(uniqueIds)
  for (const id of uniqueIds) {
    const imgMatch = id.match(/^(.*):img(\d+)$/)
    if (imgMatch) {
      const [, base, idxStr] = imgMatch
      // 兼容旧版按 :w<N> 或无后缀写入的同楼层作品
      expandedSet.add(`${base}:w${idxStr}`)
      if (idxStr === '0') expandedSet.add(base)
    } else {
      expandedSet.add(`${id}:w0`)
      expandedSet.add(`${id}:img0`)
    }
  }
  const expandedIds = Array.from(expandedSet)
  const placeholders = expandedIds.map(() => '?').join(', ')
  const tweetIds = uniqueIds
    .filter((id) => id.startsWith('x:'))
    .map((id) => id.slice(2).split(':')[0])
    .filter(Boolean)

  const existingSet = new Set<string>()
  const extRows = await c.env.DB.prepare(
    `SELECT external_id FROM gallery_items WHERE external_id IN (${placeholders})`
  )
    .bind(...expandedIds)
    .all<{ external_id: string | null }>()
  const dbIdSet = new Set(
    (extRows.results || []).map((r) => r.external_id).filter((x): x is string => Boolean(x))
  )
  for (const orig of uniqueIds) {
    if (dbIdSet.has(orig)) {
      existingSet.add(orig)
      continue
    }
    const imgMatch = orig.match(/^(.*):img(\d+)$/)
    if (imgMatch) {
      const [, base, idxStr] = imgMatch
      if (dbIdSet.has(`${base}:w${idxStr}`) || (idxStr === '0' && dbIdSet.has(base))) {
        existingSet.add(orig)
      }
    } else if (dbIdSet.has(`${orig}:w0`) || dbIdSet.has(`${orig}:img0`)) {
      existingSet.add(orig)
    }
  }

  if (tweetIds.length > 0) {
    const uniqTweets = Array.from(new Set(tweetIds))
    const tPh = uniqTweets.map(() => '?').join(', ')
    const tRows = await c.env.DB.prepare(
      `SELECT x_tweet_id FROM gallery_items WHERE x_tweet_id IN (${tPh})`
    )
      .bind(...uniqTweets)
      .all<{ x_tweet_id: string | null }>()
    for (const r of tRows.results || []) {
      if (r.x_tweet_id) {
        for (const orig of uniqueIds) {
          if (orig === `x:${r.x_tweet_id}`) existingSet.add(orig)
        }
      }
    }
  }

  const existingIds = Array.from(existingSet)
  const missingIds = uniqueIds.filter((id) => !existingSet.has(id))
  return c.json({
    existingIds,
    missingIds,
  })
})

/**
 * 原始帖子多模态 AI 智能解析并入库接口：
 * 供浏览器油猴脚本（X 单帖含自回评论 + Linux.do 单楼/整帖增量）直接推送原始图文包 RawPostBundle，
 * 后端自动复用「图转文视觉模型」结合博主专属 parser_rule 看图判定范式、拆图拆词、翻译并入库 R2。
 */
promptGalleryRoutes.post('/ingest-raw', async (c) => {
  if (!(await isAuthorizedIngestRequest(c))) {
    return c.json({ error: { message: '未授权的画廊采集请求' } }, 401)
  }

  const contentLength = Number(c.req.header('content-length') || 0)
  if (Number.isFinite(contentLength) && contentLength > 28 * 1024 * 1024) {
    return c.json({ error: { message: '原始帖子数据包过大（请控制在 28MB 以内）' } }, 413)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const dryRun = body.dryRun === true
  const rawPostUrl = typeof body.postUrl === 'string' ? body.postUrl.trim() : ''
  const parsedLinuxDo = parseLinuxDoTopicUrl(rawPostUrl)
  const parsedTweet = parseXTweetUrl(rawPostUrl)
  const isEditorialSource =
    (body.platform === 'editorial' || body.platform === 'static_site') &&
    !parsedLinuxDo &&
    !parsedTweet
  const platform: 'x' | 'linux_do' | 'editorial' =
    body.platform === 'linux_do' || parsedLinuxDo
      ? 'linux_do'
      : isEditorialSource
        ? 'editorial'
        : 'x'
  const parserPlatform: 'x' | 'linux_do' | 'static_site' =
    platform === 'editorial' ? 'static_site' : platform

  const baseExternalId =
    (typeof body.externalId === 'string' && body.externalId.trim().slice(0, 100)) ||
    (platform === 'linux_do'
      ? parsedLinuxDo?.externalId || ''
      : parsedTweet?.tweetId
        ? `x:${parsedTweet.tweetId}`
        : '')

  let rawImages: RawPostBundle['images'] = Array.isArray(body.images)
    ? (body.images as Array<Record<string, unknown>>)
        .filter((x) => x && typeof x === 'object')
        .slice(0, 12)
        .map((x) => ({
          url: typeof x.url === 'string' ? x.url.trim() : undefined,
          base64: typeof x.base64 === 'string' ? x.base64.trim() : undefined,
          width: typeof x.width === 'number' && Number.isFinite(x.width) ? Math.trunc(x.width) : undefined,
          height: typeof x.height === 'number' && Number.isFinite(x.height) ? Math.trunc(x.height) : undefined,
          alt: typeof x.alt === 'string' ? x.alt.trim().slice(0, 400) : undefined,
          externalId:
            typeof x.externalId === 'string' && x.externalId.trim()
              ? x.externalId.trim().slice(0, 120)
              : undefined,
        }))
        .filter((x) => Boolean(x.url || x.base64))
    : []

  const hasPerImageExternalIds = rawImages.some((img) => Boolean(img.externalId))

  if (!dryRun && baseExternalId && !hasPerImageExternalIds) {
    // 拆成等值 + 前缀范围 UNION ALL（覆盖 :w0 / :img0 / 作品站 :1-1600.webp），命中 idx_gallery_items_external_id 避免全表扫描
    const dup = await c.env.DB.prepare(
      `SELECT id FROM gallery_items WHERE external_id = ?
       UNION ALL
       SELECT id FROM gallery_items WHERE external_id IS NOT NULL AND external_id >= ? AND external_id < ?
       LIMIT 1`
    )
      .bind(baseExternalId, `${baseExternalId}:`, `${baseExternalId};`)
      .first<{ id: string }>()
    if (dup) {
      return c.json({
        ok: true,
        status: 'skipped_duplicate',
        externalId: baseExternalId,
        itemId: dup.id,
      })
    }
  }

  // 分批或自选单图入库时：前置剔除已入库的单图，省去重复视觉模型调用
  if (!dryRun && hasPerImageExternalIds && rawImages.length > 0) {
    const candidateIds = new Set<string>()
    for (const img of rawImages) {
      if (!img.externalId) continue
      candidateIds.add(img.externalId)
      const imgMatch = img.externalId.match(/^(.*):img(\d+)$/)
      if (imgMatch) {
        candidateIds.add(`${imgMatch[1]}:w${imgMatch[2]}`)
        if (imgMatch[2] === '0') candidateIds.add(imgMatch[1])
      }
    }
    if (candidateIds.size > 0) {
      const idList = Array.from(candidateIds)
      const ph = idList.map(() => '?').join(', ')
      const dupRows = await c.env.DB.prepare(
        `SELECT external_id FROM gallery_items WHERE external_id IN (${ph})`
      )
        .bind(...idList)
        .all<{ external_id: string | null }>()
      const existingSet = new Set(
        (dupRows.results || []).map((r) => r.external_id).filter((x): x is string => Boolean(x))
      )
      if (existingSet.size > 0) {
        const beforeCount = rawImages.length
        rawImages = rawImages.filter((img) => {
          if (!img.externalId) return true
          if (existingSet.has(img.externalId)) return false
          const imgMatch = img.externalId.match(/^(.*):img(\d+)$/)
          if (
            imgMatch &&
            (existingSet.has(`${imgMatch[1]}:w${imgMatch[2]}`) ||
              (imgMatch[2] === '0' && existingSet.has(imgMatch[1])))
          ) {
            return false
          }
          return true
        })
        if (beforeCount > 0 && rawImages.length === 0) {
          return c.json({
            ok: true,
            status: 'skipped_duplicate',
            externalId: baseExternalId,
          })
        }
      }
    }
  }

  const incomingMainText = typeof body.mainText === 'string' ? body.mainText.trim().slice(0, 8000) : ''
  const incomingPromptBlocks = Array.isArray(body.promptBlocks)
    ? body.promptBlocks
        .map((x) => String(x || '').replace(/\r\n?/g, '\n').trim().slice(0, 8000))
        .filter((x) => x.length >= 12)
        .slice(0, 12)
    : undefined
  const incomingAuthorReplies = Array.isArray(body.authorReplies)
    ? body.authorReplies
        .map((x) => String(x || '').trim().slice(0, 8000))
        .filter(Boolean)
        .slice(0, 6)
    : undefined
  const hasLongAuthorReply = Boolean(
    incomingAuthorReplies && incomingAuthorReplies.some((r) => r.length >= 300)
  )

  // 当 X 采集端未附带图片，或主推正文可能被 X 280 权重字符截断（且自回区未提供完整长提示词）时，通过 fxtwitter 自动补齐
  const shouldEnrichXTweet =
    platform === 'x' &&
    Boolean(parsedTweet) &&
    (rawImages.length === 0 ||
      (!hasLongAuthorReply &&
        (incomingMainText.length < 400 ||
          /(?:…|\.\.\.|https?:\/\/t\.co\/\w+)$/i.test(incomingMainText))))

  let enrichedPreview: Awaited<ReturnType<typeof fetchXTweetPreview>> | null = null
  if (shouldEnrichXTweet && parsedTweet) {
    try {
      enrichedPreview = await fetchXTweetPreview(parsedTweet.canonicalUrl, c.env)
      if (rawImages.length === 0 && enrichedPreview.images.length > 0) {
        rawImages = enrichedPreview.images.slice(0, 10).map((img) => ({
          url: img.url,
          width: img.width,
          height: img.height,
        }))
      }
    } catch {
      // 保留原始入参或下方空图错误提示
    }
  }

  const enrichedMainText = enrichedPreview?.rawText?.trim().slice(0, 8000) || ''
  const resolvedMainText =
    enrichedMainText.length > incomingMainText.length ? enrichedMainText : incomingMainText

  if (rawImages.length === 0 && !resolvedMainText && (!incomingAuthorReplies || incomingAuthorReplies.length === 0)) {
    return c.json({ error: { message: '未检测到可收录的作品图片或提示词正文' } }, 400)
  }

  const authorHandle = (
    typeof body.authorHandle === 'string' && body.authorHandle.trim()
      ? body.authorHandle.trim()
      : enrichedPreview?.authorHandle || parsedTweet?.handle || ''
  )
    .replace(/^@+/, '')
    .slice(0, 60)

  const fallbackSiteName = (() => {
    try {
      return rawPostUrl ? new URL(rawPostUrl).hostname.replace(/^www\./i, '') : ''
    } catch {
      return ''
    }
  })()

  const authorName = (
    typeof body.authorName === 'string' && body.authorName.trim()
      ? body.authorName.trim()
      : enrichedPreview?.authorName ||
        (authorHandle
          ? authorHandle
          : platform === 'linux_do'
            ? 'Linux.do 创作者'
            : platform === 'editorial'
              ? fallbackSiteName || '精选画廊'
              : 'X 创作者')
  ).slice(0, 80)

  const rawAuthorAvatar =
    typeof body.authorAvatar === 'string' && body.authorAvatar.trim()
      ? body.authorAvatar.trim().slice(0, 400)
      : enrichedPreview?.authorAvatar || null
  const authorAvatar = await resolveAndCacheAuthorAvatar({
    platform,
    authorHandle,
    avatarUrl: rawAuthorAvatar,
    env: c.env,
  })

  const bundle: RawPostBundle = {
    platform: parserPlatform,
    postUrl:
      (platform === 'linux_do' ? parsedLinuxDo?.canonicalUrl : parsedTweet?.canonicalUrl) ||
      rawPostUrl,
    externalId: baseExternalId || undefined,
    authorHandle,
    authorName,
    authorAvatar,
    title: typeof body.title === 'string' ? body.title.trim().slice(0, 120) : undefined,
    mainText: resolvedMainText,
    promptBlocks: incomingPromptBlocks && incomingPromptBlocks.length > 0 ? incomingPromptBlocks : undefined,
    authorReplies: incomingAuthorReplies,
    quoteText: typeof body.quoteText === 'string' ? body.quoteText.trim().slice(0, 8000) : undefined,
    images: rawImages,
    parserRule: typeof body.parserRule === 'string' ? body.parserRule.trim().slice(0, 1000) : undefined,
  }

  let parsed
  try {
    parsed = await parseRawPostWithVisionAi(bundle, c.env)
  } catch (err) {
    return c.json(
      { error: { message: err instanceof Error ? err.message : 'AI 多模态解析失败' } },
      502
    )
  }

  if (dryRun) {
    return c.json({
      ok: true,
      status: parsed.isValidArtPost ? 'preview' : 'skipped_non_art',
      parsed,
    })
  }

  if (!parsed.isValidArtPost || parsed.works.length === 0) {
    return c.json({
      ok: true,
      status: 'skipped_non_art',
      skipReason: parsed.skipReason || '该帖不含可用的生图提示词',
      visionModel: parsed.visionModel,
    })
  }

  const creatorRuleMeta = await lookupCreatorParserRule(c.env.DB, parserPlatform, authorHandle)
  const shouldPublish = body.autoPublish !== false || creatorRuleMeta.autoPublish
  const itemStatus = shouldPublish ? 'published' : 'pending'
  const createdItems: GalleryItemDTO[] = []
  const now = Date.now()
  const canonicalUrl = bundle.postUrl.startsWith('https://') ? bundle.postUrl.slice(0, 400) : null

  const seenBatchSha256 = new Set<string>()
  const workResults = await Promise.all(
    parsed.works.map(async (work, wIdx): Promise<{ item: GalleryItemDTO | null; errorMessage?: string }> => {
      const isTextOnly = work.resultImageIndex === null
      const resultInput = isTextOnly ? null : rawImages[work.resultImageIndex!]
      if (!isTextOnly && !resultInput) return { item: null }

      const workExternalId =
        resultInput?.externalId ||
        (baseExternalId
          ? parsed.works.length > 1
            ? `${baseExternalId}:w${wIdx}`
            : baseExternalId
          : null)
      const tweetIdForRow =
        platform === 'x' && parsedTweet?.tweetId && wIdx === 0 ? parsedTweet.tweetId : null

      if (workExternalId) {
        const dup = await c.env.DB.prepare(
          `SELECT id FROM gallery_items WHERE external_id = ? LIMIT 1`
        )
          .bind(workExternalId)
          .first<{ id: string }>()
        if (dup) return { item: null }
      }

      const itemId = crypto.randomUUID()
      const uploadedKeys: string[] = []
      try {
        let storedMain: { r2Key: string; mime: string; bytes: number; sha256: string } | null = null
        let storedRefs: StoredGalleryReferenceImage[] = []

        if (resultInput) {
          const refJobs = work.referenceImageIndices
            .map((rawIdx, rIdx) => ({ refIn: rawImages[rawIdx], rIdx }))
            .filter((x): x is { refIn: NonNullable<RawPostBundle['images'][number]>; rIdx: number } =>
              Boolean(x.refIn)
            )

          ;[storedMain, storedRefs] = await Promise.all([
            storeGalleryImageToR2(
              { imageUrl: resultInput.url, imageBase64: resultInput.base64 },
              itemId,
              c.env,
              { galleryItemId: itemId, platform, role: 'result' }
            ).then((saved) => {
              uploadedKeys.push(saved.r2Key)
              return saved
            }),
            Promise.all(
              refJobs.map(async ({ refIn, rIdx }): Promise<StoredGalleryReferenceImage> => {
                const savedRef = await storeGalleryImageToR2(
                  { imageUrl: refIn.url, imageBase64: refIn.base64 },
                  `${itemId}_ref_${rIdx + 1}`,
                  c.env,
                  { galleryItemId: itemId, platform, role: 'reference' }
                )
                uploadedKeys.push(savedRef.r2Key)
                return {
                  r2Key: savedRef.r2Key,
                  width: refIn.width ?? null,
                  height: refIn.height ?? null,
                  label: rIdx === 0 ? '参考原图' : `参考图 ${rIdx + 1}`,
                }
              })
            ),
          ])

          const dupInBatch = seenBatchSha256.has(storedMain.sha256)
          if (!dupInBatch) {
            seenBatchSha256.add(storedMain.sha256)
          }
          const dupInDb = dupInBatch
            ? null
            : await findGalleryItemByImageSha256(c.env.DB, storedMain.sha256)
          if (dupInBatch || dupInDb) {
            for (const k of uploadedKeys) {
              await c.env.BUCKET.delete(k).catch(() => {})
            }
            return { item: null }
          }
        }

        const assetTarget: GalleryAssetTarget =
          storedMain && (work.assetTarget === 'pose' || work.assetTarget === 'costume')
            ? work.assetTarget
            : 'gallery'
        const effectiveCategory = normalizeCategoryForAssetTarget(
          assetTarget,
          assetTarget !== 'gallery' && work.materialCategory ? work.materialCategory : work.category,
          `${work.title} ${work.promptOriginal}`
        )
        const internalTags: string[] = []
        if (assetTarget === 'costume' && work.materialStyle) {
          internalTags.push(`style:${work.materialStyle}`)
        }
        if (assetTarget === 'pose' && work.poseSystem) {
          internalTags.push(`system:${work.poseSystem}`)
        }
        if ((assetTarget === 'costume' || assetTarget === 'pose') && work.gridLayout) {
          internalTags.push(`grid:${work.gridLayout}`)
        }
        const aspectRatio =
          work.aspectRatio || inferAspectRatioFromDims(resultInput?.width, resultInput?.height)
        const workIsNsfw =
          body.isNsfw === true ||
          creatorRuleMeta.defaultNsfw ||
          work.isNsfw === true ||
          detectGalleryNsfwFromText(`${work.title} ${work.promptOriginal} ${work.promptZh} ${authorHandle} ${authorName}`)

        await c.env.DB.prepare(
          `INSERT INTO gallery_items (
            id, asset_target, source_type, creation_kind, source_platform, status, author_name,
            x_tweet_id, x_author_handle, x_author_name, x_author_avatar, x_tweet_url,
            external_id, external_url, reference_images_json,
            title, prompt_text, prompt_zh, prompt_public, prompt_source,
            aspect_ratio, width, height, profile_name,
            image_r2_key, thumb_r2_key, image_mime, image_bytes, image_sha256,
            tags_json, category, is_featured, is_nsfw, created_at, updated_at, published_at, shuffle_key
          ) VALUES (?, ?, 'x_sync', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (RANDOM() & 2147483647))`
        )
          .bind(
            itemId,
            assetTarget,
            storedRefs.length > 0 ? 'i2i_redraw' : work.creationKind,
            platform,
            itemStatus,
            authorName,
            tweetIdForRow,
            authorHandle || null,
            authorName,
            authorAvatar,
            canonicalUrl,
            workExternalId,
            canonicalUrl,
            JSON.stringify(storedRefs),
            work.title,
            work.promptOriginal,
            work.promptZh,
            work.promptSource === 'ai_inferred' || work.promptSource === 'none'
              ? work.promptSource
              : 'original',
            aspectRatio,
            resultInput?.width ?? null,
            resultInput?.height ?? null,
            work.profileName || null,
            storedMain?.r2Key ?? '',
            storedMain?.r2Key ?? '',
            storedMain?.mime ?? '',
            storedMain?.bytes ?? 0,
            storedMain?.sha256 ?? null,
            JSON.stringify(internalTags),
            effectiveCategory,
            body.isFeatured === true ? 1 : 0,
            workIsNsfw ? 1 : 0,
            now,
            now,
            shouldPublish ? now : null
          )
          .run()

        const row = await c.env.DB.prepare(`SELECT * FROM gallery_items WHERE id = ?`)
          .bind(itemId)
          .first<GalleryItemRow>()
        return { item: row ? mapGalleryItemRow(row, { isAdmin: true }) : null }
      } catch (err) {
        for (const k of uploadedKeys) {
          await c.env.BUCKET.delete(k).catch(() => {})
        }
        return {
          item: null,
          errorMessage:
            parsed.works.length === 1
              ? err instanceof Error
                ? err.message
                : '转存图片入库失败'
              : undefined,
        }
      }
    })
  )

  const singleErrorMsg = workResults.find((r) => r.errorMessage)?.errorMessage
  if (singleErrorMsg) {
    return c.json({ error: { message: singleErrorMsg } }, 400)
  }
  for (const res of workResults) {
    if (res.item) createdItems.push(res.item)
  }

  if (createdItems.length > 0 && authorHandle) {
    const newCursor = platform === 'x' ? parsedTweet?.tweetId || null : null
    await c.env.DB.prepare(
      `UPDATE x_sync_sources
       SET last_synced_at = ?,
           last_tweet_id = CASE
             WHEN ? IS NOT NULL AND (
               last_tweet_id IS NULL OR last_tweet_id = ''
               OR LENGTH(?) > LENGTH(last_tweet_id)
               OR (LENGTH(?) = LENGTH(last_tweet_id) AND ? > last_tweet_id)
             ) THEN ?
             ELSE last_tweet_id
           END,
           oldest_tweet_id = CASE
             WHEN ? IS NOT NULL AND (
               oldest_tweet_id IS NULL OR oldest_tweet_id = ''
               OR LENGTH(?) < LENGTH(oldest_tweet_id)
               OR (LENGTH(?) = LENGTH(oldest_tweet_id) AND ? < oldest_tweet_id)
             ) THEN ?
             ELSE oldest_tweet_id
           END,
           last_error = NULL,
           updated_at = ?
       WHERE LOWER(handle) = LOWER(?) AND platform = ?`
    )
      .bind(
        now,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        newCursor,
        now,
        authorHandle,
        platform
      )
      .run()
      .catch(() => {})
  }

  return c.json(
    {
      ok: true,
      status: createdItems.length > 0 ? 'created' : 'skipped_duplicate',
      created: createdItems.length,
      items: createdItems,
      visionModel: parsed.visionModel,
    },
    createdItems.length > 0 ? 201 : 200
  )
})
