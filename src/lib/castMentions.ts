import type {
  CastReferenceInput,
  CharacterItemKind,
  UserCharacterDTO,
  UserCharacterItemDTO,
} from '@/types/gallery'

export const MAX_MENTIONED_CAST = 4
const RECENT_CAST_STORAGE_KEY = 'castdeck_recent_cast_v1'

export interface ActiveMentionRange {
  start: number
  end: number
  rawQuery: string
  actorQuery: string
  hasLookSlash: boolean
  lookQuery: string
}

export interface ActiveCastMention {
  character: UserCharacterDTO
  itemId: string | null
  imageUrl: string
  anchorKind: CharacterItemKind
  lookLabel: string | null
  isDefaultAnchor: boolean
  startIndex: number
}

const STOP_CHAR_RE = /[\s@，。！？、；：,.!?;:()（）[\]【】「」"'`]/

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function sanitizeLookSlug(raw: string): string {
  return raw.replace(/[\s@/\\，。！？、；：,.!?;:]+/g, '').slice(0, 18)
}

/**
 * 检测光标前是否处于正在输入 @演员名 或 @演员名/造型 的触发态。
 * 避开 email（如 a@b）场景：要求 @ 位于句首、空白或标点之后。
 */
export function detectActiveMention(text: string, cursor: number): ActiveMentionRange | null {
  if (cursor < 1 || cursor > text.length) return null
  const slice = text.slice(Math.max(0, cursor - 40), cursor)
  const atOffset = slice.lastIndexOf('@')
  if (atOffset === -1) return null

  const absAt = Math.max(0, cursor - 40) + atOffset
  if (absAt > 0) {
    const prev = text[absAt - 1]!
    if (/[A-Za-z0-9._-]/.test(prev)) return null
  }

  const afterAt = text.slice(absAt + 1, cursor)
  if (afterAt.length > 36) return null
  if (/[\s\r\n@，。！？、；：,.!?;:]/.test(afterAt)) return null

  const slashIdx = afterAt.indexOf('/')
  if (slashIdx >= 0) {
    return {
      start: absAt,
      end: cursor,
      rawQuery: afterAt,
      actorQuery: afterAt.slice(0, slashIdx),
      hasLookSlash: true,
      lookQuery: afterAt.slice(slashIdx + 1),
    }
  }
  return {
    start: absAt,
    end: cursor,
    rawQuery: afterAt,
    actorQuery: afterAt,
    hasLookSlash: false,
    lookQuery: '',
  }
}

const COMPILED_ACTOR_PATTERNS = new WeakMap<
  readonly UserCharacterDTO[],
  Array<{ char: UserCharacterDTO; pattern: string }>
>()

function getCompiledActorPatterns(characters: readonly UserCharacterDTO[]) {
  let cached = COMPILED_ACTOR_PATTERNS.get(characters)
  if (!cached) {
    cached = [...characters]
      .filter((c) => Boolean(c.name.trim()))
      .sort((a, b) => b.name.length - a.name.length)
      .map((char) => ({
        char,
        pattern: `@${escapeRegExp(char.name)}(?:/([^\\s@，。！？、；：,.!?;:()（）\\[\\]【】]+))?`,
      }))
    COMPILED_ACTOR_PATTERNS.set(characters, cached)
  }
  return cached
}

/**
 * 从文本中按出现顺序提取去重后的 @演员 引用（最长名字优先，避免 @林雾 与 @林雾_古风 互相截断）。
 */
export function extractMentionedActors(
  text: string,
  characters: readonly UserCharacterDTO[],
  lookOverrides?: Readonly<Record<string, string | null | undefined>>,
  itemsByCharId?: Readonly<Record<string, readonly UserCharacterItemDTO[]>>
): ActiveCastMention[] {
  if (!text || !text.includes('@') || characters.length === 0) return []

  const compiledActors = getCompiledActorPatterns(characters)

  const hits: Array<{
    start: number
    end: number
    character: UserCharacterDTO
    inlineLookSlug: string | null
  }> = []

  const occupiedRanges: Array<[number, number]> = []
  const isOccupied = (start: number, end: number) =>
    occupiedRanges.some(([s, e]) => start < e && end > s)

  for (const { char, pattern } of compiledActors) {
    if (!text.includes(char.name)) continue
    const re = new RegExp(pattern, 'g')
    let match: RegExpExecArray | null
    while ((match = re.exec(text)) !== null) {
      const start = match.index
      const end = start + match[0].length
      if (start > 0 && /[A-Za-z0-9._-]/.test(text[start - 1]!)) continue
      const nextChar = text[end]
      // 若紧跟着非停顿的字母数字下划线且没有 /，说明匹配到了更长名字的前缀（或非完整词）
      if (nextChar && !match[1] && /[A-Za-z0-9_-]/.test(nextChar) && !STOP_CHAR_RE.test(nextChar)) {
        continue
      }
      if (isOccupied(start, end)) continue
      occupiedRanges.push([start, end])
      hits.push({
        start,
        end,
        character: char,
        inlineLookSlug: match[1] ? match[1].trim() : null,
      })
    }
  }

  hits.sort((a, b) => a.start - b.start)

  const result: ActiveCastMention[] = []
  const seenCharIds = new Set<string>()

  for (const hit of hits) {
    if (seenCharIds.has(hit.character.id)) continue
    seenCharIds.add(hit.character.id)

    const char = hit.character
    const allLooks = itemsByCharId?.[char.id] ?? char.previewItems ?? []
    const overrideItemId = lookOverrides?.[char.id] ?? null

    let chosenItem: UserCharacterItemDTO | null = null
    if (overrideItemId) {
      chosenItem = allLooks.find((it) => it.id === overrideItemId) ?? null
    }
    if (!chosenItem && hit.inlineLookSlug) {
      const q = hit.inlineLookSlug.toLowerCase()
      chosenItem =
        allLooks.find((it) => sanitizeLookSlug(it.title).toLowerCase() === q) ??
        allLooks.find((it) => it.title.toLowerCase().includes(q)) ??
        null
    }

    if (chosenItem) {
      const isDefaultAnchor = chosenItem.id === char.anchorItemId
      result.push({
        character: char,
        itemId: chosenItem.id,
        imageUrl: chosenItem.imageUrl,
        anchorKind: chosenItem.kind,
        lookLabel: isDefaultAnchor ? null : chosenItem.title || null,
        isDefaultAnchor,
        startIndex: hit.start,
      })
    } else {
      result.push({
        character: char,
        itemId: char.anchorItemId ?? null,
        imageUrl: char.anchorUrl || char.coverUrl,
        anchorKind: char.anchorKind || 'portrait',
        lookLabel: null,
        isDefaultAnchor: true,
        startIndex: hit.start,
      })
    }

    if (result.length >= MAX_MENTIONED_CAST) break
  }

  return result
}

export function toCastReferenceInputs(
  mentions: readonly ActiveCastMention[]
): CastReferenceInput[] {
  return mentions.map((m) => ({
    characterId: m.character.id,
    ...(m.isDefaultAnchor ? {} : m.itemId ? { itemId: m.itemId } : {}),
    ...(m.imageUrl ? { imageUrl: m.imageUrl } : {}),
  }))
}

export function insertActorMention(
  text: string,
  range: { start: number; end: number },
  actorName: string,
  lookTitle?: string | null
): { nextText: string; nextCursor: number } {
  const slug = lookTitle ? sanitizeLookSlug(lookTitle) : ''
  const token = slug ? `@${actorName}/${slug}` : `@${actorName}`
  const before = text.slice(0, range.start)
  const after = text.slice(range.end)
  const suffix = after.startsWith(' ') ? '' : ' '
  const nextText = `${before}${token}${suffix}${after}`
  const nextCursor = before.length + token.length + suffix.length
  return { nextText, nextCursor }
}

export function removeActorMention(text: string, actorName: string): string {
  const escaped = escapeRegExp(actorName)
  const re = new RegExp(
    `(^|[^A-Za-z0-9._-])@${escaped}(?:/[^\\s@，。！？、；：,.!?;:()（）\\[\\]【】]+|(?![A-Za-z0-9_\\-\u4e00-\u9fff]))[ \\t]?`,
    'g'
  )
  return text
    .replace(re, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+/gm, (m, offset) => (offset === 0 ? '' : m))
}

let cachedRecentMap: Record<string, number> | null = null

function readRecentMap(): Record<string, number> {
  if (typeof window === 'undefined') return {}
  if (cachedRecentMap !== null) return cachedRecentMap
  try {
    const raw = window.localStorage.getItem(RECENT_CAST_STORAGE_KEY)
    if (!raw) {
      cachedRecentMap = {}
      return cachedRecentMap
    }
    const parsed = JSON.parse(raw)
    cachedRecentMap = parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {}
    return cachedRecentMap
  } catch {
    cachedRecentMap = {}
    return cachedRecentMap
  }
}

export function recordRecentActorUse(characterId: string): void {
  if (typeof window === 'undefined' || !characterId) return
  try {
    const map = { ...readRecentMap(), [characterId]: Date.now() }
    const entries = Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
    const pruned = Object.fromEntries(entries)
    cachedRecentMap = pruned
    window.localStorage.setItem(RECENT_CAST_STORAGE_KEY, JSON.stringify(pruned))
  } catch {
    // ignore storage errors
  }
}

export function sortCharactersForMention(
  characters: readonly UserCharacterDTO[]
): UserCharacterDTO[] {
  const recent = readRecentMap()
  return [...characters].sort((a, b) => {
    const ra = recent[a.id] ?? 0
    const rb = recent[b.id] ?? 0
    if (ra !== rb) return rb - ra
    if (a.hasSheetAnchor !== b.hasSheetAnchor) return a.hasSheetAnchor ? -1 : 1
    return b.updatedAt - a.updatedAt
  })
}

const MENTION_KIND_SHORT: Record<CharacterItemKind, string> = {
  portrait: '定妆照',
  sheet: '设定图',
  costume: '服装',
  sticker: '表情包',
  work: '作品',
  other: '其他',
}

export function filterMentionCandidates(
  mention: ActiveMentionRange | null,
  characters: readonly UserCharacterDTO[],
  expandedCharId: string | null
) {
  const sorted = sortCharactersForMention(characters)
  if (!mention) {
    return {
      mode: 'actors' as const,
      actors: sorted,
      targetActor: null as UserCharacterDTO | null,
      looks: [] as UserCharacterItemDTO[],
    }
  }

  const actorQ = mention.actorQuery.trim().toLowerCase()
  const slashTarget =
    mention.hasLookSlash && actorQ
      ? sorted.find((c) => c.name.toLowerCase() === actorQ) ??
        sorted.find((c) => c.name.toLowerCase().includes(actorQ)) ??
        null
      : null

  const expandedTarget =
    slashTarget ??
    (expandedCharId ? sorted.find((c) => c.id === expandedCharId) ?? null : null)

  if (expandedTarget) {
    const q = mention.lookQuery.trim().toLowerCase()
    const looks = (expandedTarget.previewItems || []).filter((it) => {
      if (!q) return true
      return (
        it.title.toLowerCase().includes(q) ||
        sanitizeLookSlug(it.title).toLowerCase().includes(q) ||
        MENTION_KIND_SHORT[it.kind].includes(q)
      )
    })
    return {
      mode: 'looks' as const,
      actors: sorted,
      targetActor: expandedTarget,
      looks,
    }
  }

  const q = mention.actorQuery.trim().toLowerCase()
  const actors = q
    ? sorted.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.tagline.toLowerCase().includes(q) ||
          c.tags.some((t) => t.toLowerCase().includes(q))
      )
    : sorted

  return {
    mode: 'actors' as const,
    actors,
    targetActor: null as UserCharacterDTO | null,
    looks: [] as UserCharacterItemDTO[],
  }
}
