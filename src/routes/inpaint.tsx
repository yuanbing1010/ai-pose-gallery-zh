import { createFileRoute } from '@tanstack/react-router'
import { LocalInpaintWorkshop } from '@/components/inpaint/LocalInpaintWorkshop'

export const Route = createFileRoute('/inpaint')({
  staticData: { title: '图片精修' },
  validateSearch: (
    search: Record<string, unknown>
  ): { source?: string; mode?: 'inpaint' | 'expand' | 'translate' | 'upscale' | 'svg' } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
    mode:
      search.mode === 'upscale' ||
      search.mode === 'translate' ||
      search.mode === 'expand' ||
      search.mode === 'svg' ||
      search.mode === 'inpaint'
        ? search.mode
        : undefined,
  }),
  component: InpaintPage,
})

function InpaintPage() {
  const { source, mode } = Route.useSearch()
  return <LocalInpaintWorkshop initialSourceUrl={source} initialMode={mode} />
}
