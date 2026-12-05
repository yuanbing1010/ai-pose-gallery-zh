import { createFileRoute } from '@tanstack/react-router'
import { GalleryExperience } from '@/components/gallery/GalleryExperience'
import { GALLERY_CATEGORIES } from '../../shared/studio'
import type { GallerySortOrder } from '@/types/gallery'

export interface GallerySearchParams {
  tab?: 'mine'
  sub?: 'bookmarks' | 'submissions'
  kind?: 't2i' | 'i2i_redraw' | 'visual_ref'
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
  staticData: { title: '灵感画廊' },
  validateSearch: (raw: Record<string, unknown>): GallerySearchParams => {
    const out: GallerySearchParams = {}
    if (raw.tab === 'mine') out.tab = 'mine'
    if (raw.sub === 'bookmarks' || raw.sub === 'submissions') out.sub = raw.sub
    if (raw.kind === 't2i' || raw.kind === 'i2i_redraw' || raw.kind === 'visual_ref') {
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
