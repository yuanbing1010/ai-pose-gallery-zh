import { createFileRoute } from '@tanstack/react-router'
import { LocalInpaintWorkshop } from '@/components/inpaint/LocalInpaintWorkshop'

export const Route = createFileRoute('/inpaint')({
  staticData: { title: '局部改图' },
  validateSearch: (search: Record<string, unknown>): { source?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
  }),
  component: InpaintPage,
})

function InpaintPage() {
  const { source } = Route.useSearch()
  return <LocalInpaintWorkshop initialSourceUrl={source} />
}
