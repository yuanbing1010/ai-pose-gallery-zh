import { MIO_ARCHIVE_ORIGIN, MIO_COPYRIGHT_NOTICE, MIO_SOURCE_LABEL } from '../../shared/mioArchive'
import {
  OUTFIT_DB_COPYRIGHT_NOTICE,
  OUTFIT_DB_ORIGIN,
  OUTFIT_DB_SOURCE_LABEL,
} from '../../shared/outfitDbArchive'
import type { CostumeItem, PoseGroup, PoseItem } from '@/types/gallery'

const SHISEI_REPOSITORY = 'https://github.com/wquguru/shisei'
const SHISEI_REVISION = '8f61ceab10e45f8d3afd254900903733a0ba76ee'
export const SHISEI_SOURCE_URLS = {
  repository: SHISEI_REPOSITORY,
  catalog: `${SHISEI_REPOSITORY}/blob/${SHISEI_REVISION}/data/costumes.json`,
  license: `${SHISEI_REPOSITORY}/blob/${SHISEI_REVISION}/LICENSE-images`,
}

export interface MaterialSourceMeta {
  id: string
  label: string
  url?: string
  notice?: string
  order?: number
}

const BUILTIN_POSE_SOURCES: Record<string, MaterialSourceMeta> = {
  gia: {
    id: 'gia',
    label: 'ギア · 素体白模与深度图',
    url: 'https://ai-pose-gallery.pages.dev/',
    notice: 'ギア（@giaaibusi）基础人体动态与 5 视角深度图参考，源自原作者公开图集并作中文本地化整理。',
    order: 1,
  },
  'x:Mio_2am': {
    id: 'x:Mio_2am',
    label: MIO_SOURCE_LABEL,
    url: MIO_ARCHIVE_ORIGIN,
    notice: MIO_COPYRIGHT_NOTICE,
    order: 10,
  },
}

const BUILTIN_COSTUME_SOURCES: Record<string, MaterialSourceMeta> = {
  gia: {
    id: 'gia',
    label: 'ギア · 写实',
    url: 'https://ai-costume-gallery.pages.dev/',
    notice: 'ギア（@giaaibusi）服装穿搭参考。',
    order: 1,
  },
  'gia-anime': {
    id: 'gia-anime',
    label: 'ギア · 动漫',
    url: 'https://ai-costume-anime-gallery.pages.dev/',
    notice: '图片由ギア原站提供，使用请遵守原站说明。',
    order: 2,
  },
  charadb: {
    id: 'charadb',
    label: 'たき AI · CharaDB',
    url: 'https://github.com/taki-ttt/charadb/blob/main/LICENSE',
    notice: '仅供参考，须遵守原作者限制，详见来源条款。',
    order: 3,
  },
  shisei: {
    id: 'shisei',
    label: 'Shisei · 中国历代',
    url: 'https://github.com/wquguru/shisei',
    notice: 'wquguru 历代服饰参考（并非专业历史服饰复原），使用请标注来源。',
    order: 4,
  },
  'x:Mio_2am': {
    id: 'x:Mio_2am',
    label: MIO_SOURCE_LABEL,
    url: MIO_ARCHIVE_ORIGIN,
    notice: MIO_COPYRIGHT_NOTICE,
    order: 10,
  },
  'x:chihal_ai0509': {
    id: 'x:chihal_ai0509',
    label: OUTFIT_DB_SOURCE_LABEL,
    url: OUTFIT_DB_ORIGIN,
    notice: OUTFIT_DB_COPYRIGHT_NOTICE,
    order: 11,
  },
}

export const COSTUME_SOURCES = Object.values(BUILTIN_COSTUME_SOURCES)

/** 兼容旧版 URL 参数（?source=mio / ?source=outfit-db） */
export function normalizeMaterialSourceParam(raw?: string | null): string | undefined {
  const clean = (raw || '').trim()
  if (!clean || clean === 'all') return undefined
  if (clean === 'mio') return 'x:Mio_2am'
  if (clean === 'outfit-db') return 'x:chihal_ai0509'
  return clean
}

function buildDynamicCreatorSource(item: {
  来源?: string
  来源地址?: string
  原帖地址?: string
}): MaterialSourceMeta {
  const label = (item.来源 || '').trim() || '外部创作者'
  return {
    id: `src:${label}`,
    label,
    url: item.来源地址 || item.原帖地址,
    notice: '社区与创作者公开分享素材，点击来源链接可查看原作者主页或原帖。',
    order: 50,
  }
}

export function resolvePoseSource(item: PoseItem): MaterialSourceMeta {
  if (item.source === 'mio') return BUILTIN_POSE_SOURCES['x:Mio_2am']
  if (!item.source) return BUILTIN_POSE_SOURCES.gia
  return buildDynamicCreatorSource(item)
}

export function resolvePoseGroupSource(group: PoseGroup): MaterialSourceMeta {
  const first = group.items[0]
  return first ? resolvePoseSource(first) : BUILTIN_POSE_SOURCES.gia
}

export function resolveCostumeSource(item: CostumeItem): MaterialSourceMeta {
  if (item.source === 'mio') return BUILTIN_COSTUME_SOURCES['x:Mio_2am']
  if (item.source === 'outfit-db') return BUILTIN_COSTUME_SOURCES['x:chihal_ai0509']
  const key = item.source || 'gia'
  if (BUILTIN_COSTUME_SOURCES[key]) return BUILTIN_COSTUME_SOURCES[key]
  return buildDynamicCreatorSource(item)
}

export function costumeSourceId(item: CostumeItem): string {
  return resolveCostumeSource(item).id
}

export function aggregateMaterialSources(
  metas: MaterialSourceMeta[],
  totalCount: number
): Array<{ id: string; label: string; count: number; url?: string; notice?: string }> {
  const map = new Map<string, MaterialSourceMeta & { count: number }>()
  for (const meta of metas) {
    const existing = map.get(meta.id)
    if (existing) {
      existing.count += 1
    } else {
      map.set(meta.id, { ...meta, count: 1 })
    }
  }
  const sorted = [...map.values()].sort(
    (a, b) =>
      (a.order ?? 50) - (b.order ?? 50) ||
      b.count - a.count ||
      a.label.localeCompare(b.label, 'zh-CN')
  )
  return [{ id: 'all', label: '全部来源', count: totalCount }, ...sorted]
}

/** 是否使用 object-contain 完整呈现（避免裁切三视图、设计规格板与九宫格信息图）。 */
export function isContainCostumeSource(source?: CostumeItem['source']): boolean {
  return source === 'mio' || source === 'shisei' || source === 'outfit-db' || source === 'x-community'
}

export function selectCostumeView(item: CostumeItem, id = item.selectedView || 'front'): CostumeItem {
  const view = item.views?.find((view) => view.id === id) || item.views?.find((view) => view.id === 'front') || item.views?.[0]
  return view ? { ...item, selectedView: view.id, 缩略图: view.缩略图, 预览图: view.预览图, 原图: view.原图 } : item
}
