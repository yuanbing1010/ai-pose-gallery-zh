import { Hono } from 'hono'
import {
  sanitizeCharacterName,
  type CharacterItemKind,
  type UserCharacterDTO,
  type UserCharacterItemDTO,
} from '../../shared/studio'
import { grantFirstCastReward } from '../communityRewards'
import { requireAuth } from '../middleware'
import type { AppEnv } from '../types'
import { validateExternalImageUrl } from '../validation'

const MAX_CHARACTERS_PER_USER = 60
const MAX_ITEMS_PER_CHARACTER = 40
const ALLOWED_ITEM_KINDS = new Set<CharacterItemKind>([
  'portrait',
  'sheet',
  'costume',
  'sticker',
  'work',
  'other',
])

interface CharacterRow {
  id: string
  user_id: string
  name: string
  tagline: string
  identity_prompt: string
  cover_r2_key: string | null
  cover_url: string
  anchor_item_id: string | null
  anchor_url: string | null
  anchor_r2_key: string | null
  tags_json: string
  created_at: number
  updated_at: number
}

interface CharacterItemRow {
  id: string
  character_id: string
  user_id: string
  kind: CharacterItemKind
  title: string
  image_url: string
  r2_key: string | null
  source_job_id: string | null
  source_asset_id: string | null
  created_at: number
}

const CHARACTER_SELECT_COLS = `id, user_id, name, tagline, identity_prompt, cover_r2_key, cover_url, anchor_item_id, anchor_url, anchor_r2_key, tags_json, created_at, updated_at`

function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((x) => (typeof x === 'string' ? x.trim().slice(0, 18) : ''))
      .filter(Boolean)
      .slice(0, 6)
  } catch {
    return []
  }
}

function sanitizeTagsInput(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const clean = item.trim().slice(0, 18)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= 6) break
  }
  return out
}

function sanitizeCharacterImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return null
  if (
    trimmed.startsWith('/api/files/') ||
    trimmed.startsWith('/api/gallery/media/') ||
    trimmed.startsWith('/img/') ||
    trimmed.startsWith('/thumbs/')
  ) {
    if (trimmed.includes('..')) return null
    return trimmed
  }
  const external = validateExternalImageUrl(trimmed)
  return external ? external.toString() : null
}

function extractOwnedR2Key(rawKey: unknown, imageUrl: string, userId: string): string | null {
  const candidate =
    typeof rawKey === 'string' && rawKey.trim()
      ? rawKey.trim()
      : imageUrl.startsWith('/api/files/')
        ? imageUrl.slice('/api/files/'.length)
        : ''
  if (!candidate) return null
  if (
    candidate.startsWith(`uploads/${userId}/`) ||
    candidate.startsWith(`generations/${userId}/`)
  ) {
    return candidate
  }
  return null
}

function mapItemRow(row: CharacterItemRow): UserCharacterItemDTO {
  return {
    id: row.id,
    characterId: row.character_id,
    kind: ALLOWED_ITEM_KINDS.has(row.kind) ? row.kind : 'work',
    title: row.title || '',
    imageUrl: row.image_url,
    r2Key: row.r2_key ?? null,
    sourceJobId: row.source_job_id ?? null,
    sourceAssetId: row.source_asset_id ?? null,
    createdAt: row.created_at,
  }
}

function resolveAnchorMeta(
  row: CharacterRow,
  items: UserCharacterItemDTO[]
): {
  anchorItemId: string | null
  anchorUrl: string
  anchorR2Key: string | null
  anchorKind: CharacterItemKind
  hasSheetAnchor: boolean
} {
  const explicitItem = row.anchor_item_id
    ? items.find((it) => it.id === row.anchor_item_id) ?? null
    : null
  if (explicitItem) {
    return {
      anchorItemId: explicitItem.id,
      anchorUrl: explicitItem.imageUrl,
      anchorR2Key: explicitItem.r2Key ?? null,
      anchorKind: explicitItem.kind,
      hasSheetAnchor: explicitItem.kind === 'sheet',
    }
  }
  const firstSheet = items.find((it) => it.kind === 'sheet') ?? null
  if (firstSheet) {
    return {
      anchorItemId: firstSheet.id,
      anchorUrl: firstSheet.imageUrl,
      anchorR2Key: firstSheet.r2Key ?? null,
      anchorKind: 'sheet',
      hasSheetAnchor: true,
    }
  }
  if (row.anchor_url) {
    const matched = items.find((it) => it.imageUrl === row.anchor_url) ?? null
    return {
      anchorItemId: matched?.id ?? row.anchor_item_id ?? null,
      anchorUrl: row.anchor_url,
      anchorR2Key: row.anchor_r2_key ?? matched?.r2Key ?? null,
      anchorKind: matched?.kind ?? 'portrait',
      hasSheetAnchor: matched?.kind === 'sheet',
    }
  }
  const coverMatch = items.find((it) => it.imageUrl === row.cover_url) ?? items[0] ?? null
  return {
    anchorItemId: coverMatch?.id ?? null,
    anchorUrl: row.cover_url,
    anchorR2Key: row.cover_r2_key ?? null,
    anchorKind: coverMatch?.kind ?? 'portrait',
    hasSheetAnchor: coverMatch?.kind === 'sheet',
  }
}

function mapCharacterRow(
  row: CharacterRow,
  items: UserCharacterItemDTO[]
): UserCharacterDTO {
  const anchor = resolveAnchorMeta(row, items)
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline || '',
    identityPrompt: row.identity_prompt || '',
    coverUrl: row.cover_url,
    coverR2Key: row.cover_r2_key ?? null,
    anchorItemId: anchor.anchorItemId,
    anchorUrl: anchor.anchorUrl,
    anchorR2Key: anchor.anchorR2Key,
    anchorKind: anchor.anchorKind,
    hasSheetAnchor: anchor.hasSheetAnchor,
    tags: parseTags(row.tags_json),
    itemCount: items.length,
    previewItems: items.slice(0, MAX_ITEMS_PER_CHARACTER),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function hasDuplicateName(
  db: D1Database,
  userId: string,
  name: string,
  excludeCharId?: string
): Promise<boolean> {
  const rows = await db
    .prepare(`SELECT id, name FROM user_characters WHERE user_id = ?`)
    .bind(userId)
    .all<{ id: string; name: string }>()
  const normalizedTarget = name.toLowerCase()
  return (rows.results || []).some(
    (r) => r.id !== excludeCharId && r.name.trim().toLowerCase() === normalizedTarget
  )
}

export const characterRoutes = new Hono<AppEnv>()

characterRoutes.use('*', requireAuth)

characterRoutes.get('/', async (c) => {
  const user = c.get('user')!
  const [charsRes, itemsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT ${CHARACTER_SELECT_COLS}
       FROM user_characters
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
      .bind(user.id, MAX_CHARACTERS_PER_USER)
      .all<CharacterRow>(),
    c.env.DB.prepare(
      `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       FROM user_character_items
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
      .bind(user.id)
      .all<CharacterItemRow>(),
  ])

  const itemsByChar = new Map<string, UserCharacterItemDTO[]>()
  for (const row of itemsRes.results || []) {
    const mapped = mapItemRow(row)
    const list = itemsByChar.get(row.character_id)
    if (list) list.push(mapped)
    else itemsByChar.set(row.character_id, [mapped])
  }

  const characters = (charsRes.results || []).map((row) =>
    mapCharacterRow(row, itemsByChar.get(row.id) || [])
  )

  c.header('Cache-Control', 'no-store')
  return c.json({ characters })
})

characterRoutes.get('/:id', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')

  const [charRow, itemsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT ${CHARACTER_SELECT_COLS}
       FROM user_characters
       WHERE id = ? AND user_id = ?`
    )
      .bind(charId, user.id)
      .first<CharacterRow>(),
    c.env.DB.prepare(
      `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       FROM user_character_items
       WHERE character_id = ? AND user_id = ?
       ORDER BY created_at DESC`
    )
      .bind(charId, user.id)
      .all<CharacterItemRow>(),
  ])

  if (!charRow) {
    return c.json({ error: { message: '演员卡不存在' } }, 404)
  }

  const items = (itemsRes.results || []).map(mapItemRow)
  c.header('Cache-Control', 'no-store')
  return c.json({
    character: mapCharacterRow(charRow, items),
    items,
  })
})

characterRoutes.post('/', async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const name = typeof body.name === 'string' ? sanitizeCharacterName(body.name) : ''
  if (!name) {
    return c.json({ error: { message: '请输入有效的角色名称（不能只含 @ 或 /）' } }, 400)
  }

  const coverUrl = sanitizeCharacterImageUrl(body.coverUrl)
  if (!coverUrl) {
    return c.json({ error: { message: '请提供有效的角色图片' } }, 400)
  }

  if (await hasDuplicateName(c.env.DB, user.id, name)) {
    return c.json(
      { error: { message: `已有同名演员「${name}」，换个称呼可避免 @ 引用撞名` } },
      409
    )
  }

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM user_characters WHERE user_id = ?`
  )
    .bind(user.id)
    .first<{ cnt: number }>()
  if ((countRow?.cnt ?? 0) >= MAX_CHARACTERS_PER_USER) {
    return c.json(
      { error: { message: `最多可创建 ${MAX_CHARACTERS_PER_USER} 张演员卡，请先删除不需要的演员卡` } },
      400
    )
  }

  const tagline = typeof body.tagline === 'string' ? body.tagline.trim().slice(0, 80) : ''
  const identityPrompt =
    typeof body.identityPrompt === 'string' ? body.identityPrompt.trim().slice(0, 160) : ''
  const tags = sanitizeTagsInput(body.tags)
  const coverR2Key = extractOwnedR2Key(body.coverR2Key, coverUrl, user.id)
  const initialKindRaw = typeof body.initialItemKind === 'string' ? body.initialItemKind : 'portrait'
  const initialKind: CharacterItemKind = ALLOWED_ITEM_KINDS.has(initialKindRaw as CharacterItemKind)
    ? (initialKindRaw as CharacterItemKind)
    : 'portrait'
  const initialTitle =
    typeof body.initialItemTitle === 'string' && body.initialItemTitle.trim()
      ? body.initialItemTitle.trim().slice(0, 48)
      : initialKind === 'sheet'
        ? `${name} · 设定图`
        : `${name} · 定妆照`
  const sourceJobId =
    typeof body.sourceJobId === 'string' && body.sourceJobId.trim()
      ? body.sourceJobId.trim().slice(0, 80)
      : null

  const now = Date.now()
  const charId = crypto.randomUUID()
  const itemId = crypto.randomUUID()

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO user_characters (
         id, user_id, name, tagline, identity_prompt, cover_r2_key, cover_url, anchor_item_id, anchor_url, anchor_r2_key, tags_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      charId,
      user.id,
      name,
      tagline,
      identityPrompt,
      coverR2Key,
      coverUrl,
      itemId,
      coverUrl,
      coverR2Key,
      JSON.stringify(tags),
      now,
      now
    ),
    c.env.DB.prepare(
      `INSERT INTO user_character_items (
         id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    ).bind(itemId, charId, user.id, initialKind, initialTitle, coverUrl, coverR2Key, sourceJobId, now),
  ])

  const initialItem: UserCharacterItemDTO = {
    id: itemId,
    characterId: charId,
    kind: initialKind,
    title: initialTitle,
    imageUrl: coverUrl,
    r2Key: coverR2Key,
    sourceJobId,
    sourceAssetId: null,
    createdAt: now,
  }

  const rewardedCredits = await grantFirstCastReward(c.env.DB, {
    userId: user.id,
    characterName: name,
    now,
  })

  return c.json(
    {
      character: {
        id: charId,
        name,
        tagline,
        identityPrompt,
        coverUrl,
        coverR2Key,
        anchorItemId: itemId,
        anchorUrl: coverUrl,
        anchorR2Key: coverR2Key,
        anchorKind: initialKind,
        hasSheetAnchor: initialKind === 'sheet',
        tags,
        itemCount: 1,
        previewItems: [initialItem],
        createdAt: now,
        updatedAt: now,
      } satisfies UserCharacterDTO,
      rewardedCredits,
    },
    201
  )
})

characterRoutes.patch('/:id', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')
  const existing = await c.env.DB.prepare(
    `SELECT ${CHARACTER_SELECT_COLS}
     FROM user_characters WHERE id = ? AND user_id = ?`
  )
    .bind(charId, user.id)
    .first<CharacterRow>()
  if (!existing) {
    return c.json({ error: { message: '演员卡不存在' } }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const nextName =
    body.name !== undefined
      ? typeof body.name === 'string'
        ? sanitizeCharacterName(body.name)
        : ''
      : existing.name
  if (!nextName) {
    return c.json({ error: { message: '角色名称不能为空' } }, 400)
  }
  if (
    nextName.toLowerCase() !== existing.name.trim().toLowerCase() &&
    (await hasDuplicateName(c.env.DB, user.id, nextName, charId))
  ) {
    return c.json(
      { error: { message: `已有同名演员「${nextName}」，换个称呼可避免 @ 引用撞名` } },
      409
    )
  }

  const nextTagline =
    body.tagline !== undefined
      ? typeof body.tagline === 'string'
        ? body.tagline.trim().slice(0, 80)
        : ''
      : existing.tagline

  const nextIdentityPrompt =
    body.identityPrompt !== undefined
      ? typeof body.identityPrompt === 'string'
        ? body.identityPrompt.trim().slice(0, 160)
        : ''
      : existing.identity_prompt || ''

  const nextTags =
    body.tags !== undefined ? sanitizeTagsInput(body.tags) : parseTags(existing.tags_json)

  let nextCoverUrl = existing.cover_url
  let nextCoverR2Key = existing.cover_r2_key
  if (body.coverUrl !== undefined) {
    const safe = sanitizeCharacterImageUrl(body.coverUrl)
    if (!safe) {
      return c.json({ error: { message: '无效的封面图地址' } }, 400)
    }
    nextCoverUrl = safe
    nextCoverR2Key = extractOwnedR2Key(body.coverR2Key, safe, user.id)
  }

  let nextAnchorItemId = existing.anchor_item_id
  let nextAnchorUrl = existing.anchor_url
  let nextAnchorR2Key = existing.anchor_r2_key
  if (body.anchorItemId !== undefined) {
    if (body.anchorItemId === null || body.anchorItemId === '') {
      nextAnchorItemId = null
      nextAnchorUrl = null
      nextAnchorR2Key = null
    } else if (typeof body.anchorItemId === 'string') {
      const target = await c.env.DB.prepare(
        `SELECT id, image_url, r2_key FROM user_character_items
         WHERE id = ? AND character_id = ? AND user_id = ?`
      )
        .bind(body.anchorItemId.trim(), charId, user.id)
        .first<{ id: string; image_url: string; r2_key: string | null }>()
      if (!target) {
        return c.json({ error: { message: '指定的参考图不存在' } }, 404)
      }
      nextAnchorItemId = target.id
      nextAnchorUrl = target.image_url
      nextAnchorR2Key = target.r2_key ?? null
    }
  }

  const now = Date.now()
  await c.env.DB.prepare(
    `UPDATE user_characters
     SET name = ?, tagline = ?, identity_prompt = ?, cover_url = ?, cover_r2_key = ?,
         anchor_item_id = ?, anchor_url = ?, anchor_r2_key = ?, tags_json = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  )
    .bind(
      nextName,
      nextTagline,
      nextIdentityPrompt,
      nextCoverUrl,
      nextCoverR2Key,
      nextAnchorItemId,
      nextAnchorUrl,
      nextAnchorR2Key,
      JSON.stringify(nextTags),
      now,
      charId,
      user.id
    )
    .run()

  const itemsRes = await c.env.DB.prepare(
    `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
     FROM user_character_items
     WHERE character_id = ? AND user_id = ?
     ORDER BY created_at DESC`
  )
    .bind(charId, user.id)
    .all<CharacterItemRow>()
  const items = (itemsRes.results || []).map(mapItemRow)

  const updatedRow: CharacterRow = {
    ...existing,
    name: nextName,
    tagline: nextTagline,
    identity_prompt: nextIdentityPrompt,
    cover_url: nextCoverUrl,
    cover_r2_key: nextCoverR2Key,
    anchor_item_id: nextAnchorItemId,
    anchor_url: nextAnchorUrl,
    anchor_r2_key: nextAnchorR2Key,
    tags_json: JSON.stringify(nextTags),
    updated_at: now,
  }

  return c.json({
    character: mapCharacterRow(updatedRow, items),
  })
})

characterRoutes.delete('/:id', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')
  const res = await c.env.DB.prepare(
    `DELETE FROM user_characters WHERE id = ? AND user_id = ?`
  )
    .bind(charId, user.id)
    .run()
  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: { message: '演员卡不存在' } }, 404)
  }
  return c.json({ ok: true })
})

characterRoutes.post('/:id/items', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')
  const charRow = await c.env.DB.prepare(
    `SELECT ${CHARACTER_SELECT_COLS} FROM user_characters WHERE id = ? AND user_id = ?`
  )
    .bind(charId, user.id)
    .first<CharacterRow>()
  if (!charRow) {
    return c.json({ error: { message: '演员卡不存在' } }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const imageUrl = sanitizeCharacterImageUrl(body.imageUrl)
  if (!imageUrl) {
    return c.json({ error: { message: '请提供有效的图片地址' } }, 400)
  }

  const kindRaw = typeof body.kind === 'string' ? body.kind : 'work'
  const kind: CharacterItemKind = ALLOWED_ITEM_KINDS.has(kindRaw as CharacterItemKind)
    ? (kindRaw as CharacterItemKind)
    : 'work'
  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 48)
      : charRow.name
  const r2Key = extractOwnedR2Key(body.r2Key, imageUrl, user.id)
  const sourceJobId =
    typeof body.sourceJobId === 'string' && body.sourceJobId.trim()
      ? body.sourceJobId.trim().slice(0, 80)
      : null
  const sourceAssetId =
    typeof body.sourceAssetId === 'string' && body.sourceAssetId.trim()
      ? body.sourceAssetId.trim().slice(0, 80)
      : null
  const explicitSetAsAnchor = body.setAsAnchor === true

  const existingItem = await c.env.DB.prepare(
    `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
     FROM user_character_items
     WHERE character_id = ? AND image_url = ?`
  )
    .bind(charId, imageUrl)
    .first<CharacterItemRow>()
  if (existingItem) {
    if (explicitSetAsAnchor) {
      const now = Date.now()
      await c.env.DB.prepare(
        `UPDATE user_characters
         SET anchor_item_id = ?, anchor_url = ?, anchor_r2_key = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      )
        .bind(existingItem.id, existingItem.image_url, existingItem.r2_key ?? null, now, charId, user.id)
        .run()
    }
    return c.json({ item: mapItemRow(existingItem), alreadyExists: true })
  }

  const [countRow, existingAnchorItem] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS cnt FROM user_character_items WHERE character_id = ?`)
      .bind(charId)
      .first<{ cnt: number }>(),
    charRow.anchor_item_id
      ? c.env.DB.prepare(
          `SELECT kind FROM user_character_items WHERE id = ? AND character_id = ?`
        )
          .bind(charRow.anchor_item_id, charId)
          .first<{ kind: CharacterItemKind }>()
      : Promise.resolve(null),
  ])

  if ((countRow?.cnt ?? 0) >= MAX_ITEMS_PER_CHARACTER) {
    return c.json(
      { error: { message: `单张演员卡最多收纳 ${MAX_ITEMS_PER_CHARACTER} 张图` } },
      400
    )
  }

  // 若用户显式指定为主锚点，或新收入「设定图」且当前锚点还不是设定图，自动晋升为主锚点
  const shouldPromoteAnchor =
    explicitSetAsAnchor || (kind === 'sheet' && existingAnchorItem?.kind !== 'sheet')

  const now = Date.now()
  const itemId = crypto.randomUUID()
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `INSERT INTO user_character_items (
         id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      itemId,
      charId,
      user.id,
      kind,
      title,
      imageUrl,
      r2Key,
      sourceJobId,
      sourceAssetId,
      now
    ),
  ]

  if (shouldPromoteAnchor) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE user_characters
         SET anchor_item_id = ?, anchor_url = ?, anchor_r2_key = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).bind(itemId, imageUrl, r2Key, now, charId, user.id)
    )
  } else {
    statements.push(
      c.env.DB.prepare(
        `UPDATE user_characters SET updated_at = ? WHERE id = ? AND user_id = ?`
      ).bind(now, charId, user.id)
    )
  }

  await c.env.DB.batch(statements)

  return c.json(
    {
      item: {
        id: itemId,
        characterId: charId,
        kind,
        title,
        imageUrl,
        r2Key,
        sourceJobId,
        sourceAssetId,
        createdAt: now,
      } satisfies UserCharacterItemDTO,
      alreadyExists: false,
      promotedToAnchor: shouldPromoteAnchor,
    },
    201
  )
})

characterRoutes.patch('/:id/items/:itemId', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')
  const itemId = c.req.param('itemId')
  const [charRow, existing] = await Promise.all([
    c.env.DB.prepare(
      `SELECT ${CHARACTER_SELECT_COLS} FROM user_characters WHERE id = ? AND user_id = ?`
    )
      .bind(charId, user.id)
      .first<CharacterRow>(),
    c.env.DB.prepare(
      `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       FROM user_character_items
       WHERE id = ? AND character_id = ? AND user_id = ?`
    )
      .bind(itemId, charId, user.id)
      .first<CharacterItemRow>(),
  ])
  if (!charRow || !existing) {
    return c.json({ error: { message: '图片记录不存在' } }, 404)
  }

  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体 JSON 格式无效' } }, 400)
  }

  const nextKind: CharacterItemKind =
    typeof body.kind === 'string' && ALLOWED_ITEM_KINDS.has(body.kind as CharacterItemKind)
      ? (body.kind as CharacterItemKind)
      : existing.kind
  const nextTitle =
    typeof body.title === 'string'
      ? body.title.trim().slice(0, 48)
      : existing.title

  const existingAnchorKind = charRow.anchor_item_id
    ? (
        await c.env.DB.prepare(
          `SELECT kind FROM user_character_items WHERE id = ? AND character_id = ?`
        )
          .bind(charRow.anchor_item_id, charId)
          .first<{ kind: CharacterItemKind }>()
      )?.kind
    : null
  const autoPromoteSheet = nextKind === 'sheet' && existingAnchorKind !== 'sheet'

  const now = Date.now()
  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE user_character_items SET kind = ?, title = ? WHERE id = ? AND character_id = ? AND user_id = ?`
    ).bind(nextKind, nextTitle, itemId, charId, user.id),
  ]

  if (autoPromoteSheet) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE user_characters
         SET anchor_item_id = ?, anchor_url = ?, anchor_r2_key = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).bind(existing.id, existing.image_url, existing.r2_key ?? null, now, charId, user.id)
    )
  } else {
    statements.push(
      c.env.DB.prepare(
        `UPDATE user_characters SET updated_at = ? WHERE id = ? AND user_id = ?`
      ).bind(now, charId, user.id)
    )
  }

  await c.env.DB.batch(statements)

  return c.json({
    item: mapItemRow({ ...existing, kind: nextKind, title: nextTitle }),
    promotedToAnchor: autoPromoteSheet,
  })
})

characterRoutes.delete('/:id/items/:itemId', async (c) => {
  const user = c.get('user')!
  const charId = c.req.param('id')
  const itemId = c.req.param('itemId')

  const [charRow, allItemsRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT ${CHARACTER_SELECT_COLS} FROM user_characters WHERE id = ? AND user_id = ?`
    )
      .bind(charId, user.id)
      .first<CharacterRow>(),
    c.env.DB.prepare(
      `SELECT id, character_id, user_id, kind, title, image_url, r2_key, source_job_id, source_asset_id, created_at
       FROM user_character_items
       WHERE character_id = ? AND user_id = ?
       ORDER BY created_at DESC`
    )
      .bind(charId, user.id)
      .all<CharacterItemRow>(),
  ])

  const allItems = allItemsRes.results || []
  const targetItem = allItems.find((it) => it.id === itemId)
  if (!charRow || !targetItem) {
    return c.json({ error: { message: '记录不存在' } }, 404)
  }

  // 修复幽灵封面 Bug：禁止删空最后一张图，引导用户直接删除演员卡
  if (allItems.length <= 1) {
    return c.json(
      { error: { message: '演员卡至少需保留 1 张参考图，如需移除请删除整张演员卡' } },
      400
    )
  }

  const remaining = allItems.filter((it) => it.id !== itemId)
  const now = Date.now()

  let nextCoverUrl = charRow.cover_url
  let nextCoverR2Key = charRow.cover_r2_key
  if (charRow.cover_url === targetItem.image_url) {
    const fallbackCover = remaining.find((it) => it.kind === 'portrait') ?? remaining[0]!
    nextCoverUrl = fallbackCover.image_url
    nextCoverR2Key = fallbackCover.r2_key ?? null
  }

  let nextAnchorItemId = charRow.anchor_item_id
  let nextAnchorUrl = charRow.anchor_url
  let nextAnchorR2Key = charRow.anchor_r2_key
  if (
    charRow.anchor_item_id === targetItem.id ||
    charRow.anchor_url === targetItem.image_url
  ) {
    const fallbackAnchor = remaining.find((it) => it.kind === 'sheet') ?? remaining[0]!
    nextAnchorItemId = fallbackAnchor.id
    nextAnchorUrl = fallbackAnchor.image_url
    nextAnchorR2Key = fallbackAnchor.r2_key ?? null
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `DELETE FROM user_character_items WHERE id = ? AND character_id = ? AND user_id = ?`
    ).bind(itemId, charId, user.id),
    c.env.DB.prepare(
      `UPDATE user_characters
       SET cover_url = ?, cover_r2_key = ?, anchor_item_id = ?, anchor_url = ?, anchor_r2_key = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).bind(
      nextCoverUrl,
      nextCoverR2Key,
      nextAnchorItemId,
      nextAnchorUrl,
      nextAnchorR2Key,
      now,
      charId,
      user.id
    ),
  ])

  return c.json({ ok: true, coverUrl: nextCoverUrl, anchorUrl: nextAnchorUrl })
})
