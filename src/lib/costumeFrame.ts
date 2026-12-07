import type { CostumeItem } from '@/types/gallery'

export type CostumeStyleTab = 'all' | 'realistic' | 'anime' | 'historical'

export const COSTUME_STYLE_TABS = [
  { id: 'all' as const, label: '全部' },
  { id: 'realistic' as const, label: '现实写真' },
  { id: 'anime' as const, label: '动漫次元' },
  { id: 'historical' as const, label: '中国历代' },
] as const

const COSTUME_CATEGORY_ALIASES: Record<string, string> = {
  礼服与派对: '派对・礼服',
  礼服裙装: '派对・礼服',
  泳装: '泳装・度假',
  居家与睡衣: '内衣・睡衣',
  私房内衣: '内衣・睡衣',
  运动休闲: '运动',
  丝袜搭配: '性感穿搭',
  国风汉服: '汉服・旗袍',
  古风国潮: '汉服・旗袍',
}

/** 统一不同数据源中近义重复的分类名（仅前端归并展示与筛选，不改写原始 JSON 契约） */
export function normalizeCostumeCategory(category?: string | null): string {
  const clean = (category || '').trim()
  if (!clean) return ''
  return COSTUME_CATEGORY_ALIASES[clean] ?? clean
}

export function resolveCostumeStyleLabel(item: CostumeItem): string {
  if (matchCostumeStyle(item, 'historical')) return '中国历代'
  if (matchCostumeStyle(item, 'anime')) return '动漫次元'
  return '现实写真'
}

export interface CostumeColorPreset {
  id: 'black' | 'white' | 'beige' | 'gray' | 'red' | 'pink' | 'blue' | 'green' | 'yellow'
  label: string
  swatch: string
  border?: string
  tags: readonly string[]
  nameTerms: readonly string[]
  shiseiTerms: readonly string[]
}

export const COSTUME_COLOR_PRESETS: readonly CostumeColorPreset[] = [
  {
    id: 'black',
    label: '黑色',
    swatch: '#1F1E1C',
    tags: ['黑色'],
    nameTerms: ['黑色', '黑丝', '墨黑', '纯黑', '炭黑'],
    shiseiTerms: ['黑', '玄', '墨', '皂'],
  },
  {
    id: 'white',
    label: '白/米白',
    swatch: '#F7F5EE',
    border: '#CFC9BC',
    tags: ['白色', '象牙白', '奶油色'],
    nameTerms: ['白色', '象牙白', '奶油色', '米白', '纯白', '雪白', '白衬衫', '白T'],
    shiseiTerms: ['白', '素', '月白', '霜'],
  },
  {
    id: 'beige',
    label: '米/棕',
    swatch: '#C5A27E',
    tags: ['棕色', '米色', '卡其色'],
    nameTerms: ['棕色', '米色', '卡其色', '驼色', '焦糖', '咖啡色', '茶色'],
    shiseiTerms: ['褐', '棕', '赭', '茶', '驼', '米'],
  },
  {
    id: 'gray',
    label: '灰/银',
    swatch: '#9A9FA6',
    tags: ['灰色', '银色'],
    nameTerms: ['灰色', '银色', '深灰', '浅灰', '烟灰'],
    shiseiTerms: ['灰', '银'],
  },
  {
    id: 'red',
    label: '红色',
    swatch: '#C42F16',
    tags: ['红色'],
    nameTerms: ['红色', '酒红', '暗红', '绯红', '枣红', '勃艮第', '大红'],
    shiseiTerms: ['红', '绯', '朱', '茜', '绛', '丹'],
  },
  {
    id: 'pink',
    label: '粉色',
    swatch: '#E59CB0',
    tags: ['粉色'],
    nameTerms: ['粉色', '淡粉', '浅粉', '桃粉', '樱花粉', '玫红'],
    shiseiTerms: ['粉', '桃', '藕'],
  },
  {
    id: 'blue',
    label: '蓝/藏青',
    swatch: '#3B6EA5',
    tags: ['蓝色'],
    nameTerms: ['蓝色', '藏青', '深蓝', '浅蓝', '天蓝', '宝蓝', '海军蓝', '牛仔蓝', '水蓝'],
    shiseiTerms: ['蓝', '青', '靛', '缥'],
  },
  {
    id: 'green',
    label: '绿色',
    swatch: '#3D7A58',
    tags: ['绿色'],
    nameTerms: ['绿色', '墨绿', '军绿', '薄荷绿', '浅绿', '橄榄绿', '翠绿'],
    shiseiTerms: ['绿', '碧', '翠', '松石'],
  },
  {
    id: 'yellow',
    label: '黄/金',
    swatch: '#DFA92D',
    tags: ['黄色', '金色'],
    nameTerms: ['黄色', '金色', '浅黄', '明黄', '鹅黄', '姜黄', '香槟金'],
    shiseiTerms: ['黄', '金', '杏', '姜'],
  },
] as const

export type CostumeColorId = CostumeColorPreset['id']

const COSTUME_COLOR_INDEX = new Map<
  CostumeColorId,
  { preset: CostumeColorPreset; tagSet: Set<string> }
>(
  COSTUME_COLOR_PRESETS.map((preset) => [
    preset.id,
    { preset, tagSet: new Set(preset.tags) },
  ])
)

export function isCostumeColorId(val: unknown): val is CostumeColorId {
  return typeof val === 'string' && COSTUME_COLOR_INDEX.has(val as CostumeColorId)
}

function matchIndexedColor(
  item: CostumeItem,
  entry: { preset: CostumeColorPreset; tagSet: Set<string> }
): boolean {
  const tags = item.标签
  if (tags && tags.length > 0) {
    for (let i = 0; i < tags.length; i++) {
      if (entry.tagSet.has(tags[i]!)) return true
    }
  }
  const name = item.服装名称 || ''
  if (!name) return false
  const { nameTerms, shiseiTerms } = entry.preset
  for (let i = 0; i < nameTerms.length; i++) {
    if (name.includes(nameTerms[i]!)) return true
  }
  if (item.source === 'shisei') {
    for (let i = 0; i < shiseiTerms.length; i++) {
      if (name.includes(shiseiTerms[i]!)) return true
    }
  }
  return false
}

export function matchCostumeColor(item: CostumeItem, colorId?: CostumeColorId | null): boolean {
  if (!colorId) return true
  const entry = COSTUME_COLOR_INDEX.get(colorId)
  if (!entry) return true
  return matchIndexedColor(item, entry)
}

/** 单趟零临时数组统计全部 9 色系命中数（替代 9 轮 .filter() 全表扫描） */
export function countCostumeColors(
  items: readonly CostumeItem[]
): Array<CostumeColorPreset & { count: number }> {
  const entries = COSTUME_COLOR_PRESETS.map((preset) => ({
    preset,
    indexed: COSTUME_COLOR_INDEX.get(preset.id)!,
    count: 0,
  }))
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    for (let j = 0; j < entries.length; j++) {
      const e = entries[j]!
      if (matchIndexedColor(item, e.indexed)) {
        e.count += 1
      }
    }
  }
  return entries.map((e) => ({ ...e.preset, count: e.count }))
}

/**
 * 按「风格 + 分类」确定性轮询交错排布，避免默认全部/板块视图前几屏连续堆叠同一季节或同色调款式。
 */
export function interleaveCostumes(items: readonly CostumeItem[]): CostumeItem[] {
  if (items.length <= 2) return items.slice()
  const buckets = new Map<string, CostumeItem[]>()
  for (const item of items) {
    const key = `${resolveCostumeStyleLabel(item)}|${normalizeCostumeCategory(item.分类)}`
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }
  if (buckets.size <= 1) return items.slice()
  const queues = [...buckets.values()]
  const out: CostumeItem[] = []
  let round = 0
  while (out.length < items.length) {
    let added = false
    for (const q of queues) {
      if (round < q.length) {
        out.push(q[round]!)
        added = true
      }
    }
    if (!added) break
    round += 1
  }
  return out
}

/** 基于同分类、同风格与标签重合度实时计算相近款式，返回在 pool 中的下标与条目 */
export function findSimilarCostumes(
  target: CostumeItem,
  pool: readonly CostumeItem[],
  limit = 4
): Array<{ item: CostumeItem; index: number }> {
  if (pool.length <= 1) return []
  const targetCat = normalizeCostumeCategory(target.分类)
  const targetStyle = resolveCostumeStyleLabel(target)
  const targetTags = new Set(target.标签 || [])
  const scored: Array<{ item: CostumeItem; index: number; score: number }> = []

  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[i]!
    if (candidate.id === target.id) continue
    let score = 0
    if (normalizeCostumeCategory(candidate.分类) === targetCat) score += 3
    if (resolveCostumeStyleLabel(candidate) === targetStyle) score += 2
    if (targetTags.size > 0 && candidate.标签?.length) {
      for (const t of candidate.标签) {
        if (targetTags.has(t)) score += 2
      }
    }
    if (score > 0) {
      scored.push({ item: candidate, index: i, score })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map(({ item, index }) => ({ item, index }))
}

/**
 * 判断服装所属的四大风格板块，避免来源与分类冲突混淆：
 * - 现实写真：Gia 现代时尚穿搭 + 社区穿搭参考
 * - 动漫次元：Gia 动漫服装 + CharaDB
 * - 中国历代：Shisei 4 视角历代服饰
 */
export function matchCostumeStyle(item: CostumeItem, tab: CostumeStyleTab): boolean {
  if (tab === 'all') return true
  if (tab === 'historical') return item.source === 'shisei'
  if (tab === 'anime') {
    return item.source === 'charadb' || item.source === 'gia-anime' || item.一级分类 === '二次元'
  }
  if (tab === 'realistic') {
    return (!item.source || item.source === 'x-community') && item.一级分类 !== '二次元'
  }
  return true
}
