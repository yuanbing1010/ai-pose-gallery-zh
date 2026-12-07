import {
  CheckCircle2Icon,
  ClockIcon,
  EyeOffIcon,
  XCircleIcon,
} from 'lucide-react'
import type { GalleryDesktopCols } from '@/lib/galleryDensity'
import type {
  GalleryCreationKind,
  GalleryItemDTO,
  GalleryItemStatus,
  GalleryListResponse,
  GallerySortOrder,
} from '@/types/gallery'

export type GalleryMainTab = 'public' | 'bookmarks' | 'submissions'
export type DetailViewMode = 'result' | 'curtain' | 'side_by_side'

export interface GalleryRemixOptions {
  includeReferenceImages?: boolean
  useArtworkAsReference?: boolean
}

export const GALLERY_PAGE_SIZE = 36
export const MINE_PAGE_SIZE = 48

export const KIND_OPTIONS: Array<{ value: 'all' | GalleryCreationKind; label: string }> = [
  { value: 'all', label: '全部类型' },
  { value: 't2i', label: '文生图' },
  { value: 'i2i_redraw', label: '参考转绘' },
  { value: 'recipe', label: '参考组合' },
  { value: 'visual_ref', label: '纯图参考' },
]

export const SORT_OPTIONS: Array<{ value: GallerySortOrder; label: string }> = [
  { value: 'featured', label: '随机推荐' },
  { value: 'popular', label: '最受欢迎' },
  { value: 'latest', label: '最新发布' },
  { value: 'remixes', label: '最多同款' },
]

export const ASPECT_OPTIONS = ['all', '3:4', '9:16', '1:1', '4:3', '16:9'] as const

export const STATUS_BADGE_META: Record<
  GalleryItemStatus,
  { label: string; cls: string; icon: typeof CheckCircle2Icon }
> = {
  published: {
    label: '已上架',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400',
    icon: CheckCircle2Icon,
  },
  pending: {
    label: '审核中',
    cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: ClockIcon,
  },
  rejected: {
    label: '未通过',
    cls: 'bg-destructive/15 text-destructive',
    icon: XCircleIcon,
  },
  hidden: {
    label: '已撤回',
    cls: 'bg-muted text-muted-foreground',
    icon: EyeOffIcon,
  },
}

export function cleanGalleryTitle(raw?: string | null, fallback = '未命名作品'): string {
  const cleaned = (raw || '').replace(/^▼\s*/, '').trim()
  return cleaned || fallback
}

export function hasPublicRecipeSlots(item: GalleryItemDTO): boolean {
  return Boolean(
    item.sourceType === 'user_recipe' &&
      item.recipePublic &&
      (item.recipePublic.pose || item.recipePublic.costume || item.recipePublic.portrait)
  )
}

export function canPrimaryRemixGalleryItem(item: GalleryItemDTO): boolean {
  return Boolean(item.promptText || item.promptZh || hasPublicRecipeSlots(item))
}

export function resolveGalleryRemixStudioMode(
  item: GalleryItemDTO,
  options?: GalleryRemixOptions
): 'prompt' | 'edit' | 'recipe' {
  if (hasPublicRecipeSlots(item) && !options?.useArtworkAsReference) return 'recipe'
  const isRedraw = item.creationKind === 'i2i_redraw' || (item.referenceImages?.length ?? 0) > 0
  if (options?.useArtworkAsReference || options?.includeReferenceImages || isRedraw) return 'edit'
  if (item.sourceType === 'user_recipe' && !(item.promptText || item.promptZh) && item.imageUrl) {
    return 'edit'
  }
  return 'prompt'
}

export function computeGalleryCols(width: number, density: GalleryDesktopCols): number {
  if (width >= 1024) return density
  if (width >= 768) return 4
  if (width >= 640) return 3
  return 2
}

type MasonrySizable = {
  width?: number | null
  height?: number | null
  aspectRatio?: string | null
}

function estimateCardHeightWeight(item: MasonrySizable): number {
  if (item.width && item.height && item.width > 0) {
    return Math.min(2.4, Math.max(0.5, item.height / item.width)) + 0.18
  }
  const parts = (item.aspectRatio || '3:4').split(':').map(Number)
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
    return Math.min(2.4, Math.max(0.5, parts[1] / parts[0])) + 0.18
  }
  return 1.33 + 0.18
}

export function distributeMasonryCols<T extends MasonrySizable>(
  items: T[],
  colCount: number
): Array<Array<{ item: T; idx: number }>> {
  const cols: Array<Array<{ item: T; idx: number }>> = Array.from(
    { length: colCount },
    () => []
  )
  const heights = new Array<number>(colCount).fill(0)
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx]
    let minCol = 0
    for (let c = 1; c < colCount; c++) {
      if (heights[c] < heights[minCol]) minCol = c
    }
    cols[minCol].push({ item, idx })
    heights[minCol] += estimateCardHeightWeight(item)
  }
  return cols
}

export function flattenGalleryPages(pages?: GalleryListResponse[]): GalleryItemDTO[] {
  if (!pages || pages.length === 0) return []
  const seen = new Set<string>()
  const list: GalleryItemDTO[] = []
  for (const page of pages) {
    for (const item of page.items) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        list.push(item)
      }
    }
  }
  return list
}

export function formatRelativeTime(ts?: number | null): string {
  if (!ts) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}天前`
  return new Date(ts).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}
