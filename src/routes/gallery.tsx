import { createFileRoute } from '@tanstack/react-router'
import { GalleryExperience } from '@/components/gallery/GalleryExperience'
import { GALLERY_CATEGORIES } from '../../shared/studio'
import type { GalleryCreationKind, GallerySortOrder } from '@/types/gallery'

export interface GallerySearchParams {
  tab?: 'bookmarks' | 'submissions'
  kind?: GalleryCreationKind
  category?: string
  sort?: Exclude<GallerySortOrder, 'featured'>
  aspect?: '3:4' | '9:16' | '1:1' | '4:3' | '16:9'
  q?: string
  item?: string
}

const VALID_CATEGORIES = new Set<string>(GALLERY_CATEGORIES)
const VALID_ASPECTS = new Set(['3:4', '9:16', '1:1', '4:3', '16:9'])
const VALID_NON_DEFAULT_SORTS = new Set(['popular', 'latest', 'remixes'])

export const Route = createFileRoute('/gallery')({
  staticData: { title: '画廊' },
  validateSearch: (raw: Record<string, unknown>): GallerySearchParams => {
    const out: GallerySearchParams = {}
    if (raw.tab === 'bookmarks' || raw.tab === 'submissions') {
      out.tab = raw.tab
    } else if (raw.tab === 'mine') {
      // 兼容旧链接 ?tab=mine&sub=bookmarks|submissions
      out.tab = raw.sub === 'submissions' ? 'submissions' : 'bookmarks'
    }
    if (
      raw.kind === 't2i' ||
      raw.kind === 'i2i_redraw' ||
      raw.kind === 'recipe' ||
      raw.kind === 'visual_ref'
    ) {
      out.kind = raw.kind
    }
    if (typeof raw.category === 'string' && VALID_CATEGORIES.has(raw.category.trim())) {
      out.category = raw.category.trim()
    }
    if (typeof raw.sort === 'string' && VALID_NON_DEFAULT_SORTS.has(raw.sort)) {
      out.sort = raw.sort as GallerySearchParams['sort']
    }
    if (typeof raw.aspect === 'string' && VALID_ASPECTS.has(raw.aspect)) {
      out.aspect = raw.aspect as GallerySearchParams['aspect']
    }
    if (typeof raw.q === 'string' && raw.q.trim()) {
      out.q = raw.q.trim()
    }
    if (typeof raw.item === 'string' && raw.item.trim()) {
      out.item = raw.item.trim()
    }
    return out
  },
  component: GalleryExperience,
})
