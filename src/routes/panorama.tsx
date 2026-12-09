import { createFileRoute } from '@tanstack/react-router'
import { PanoramaStudioWorkshop } from '@/components/panorama/PanoramaStudioWorkshop'

export const Route = createFileRoute('/panorama')({
  staticData: { title: '全景片场' },
  validateSearch: (search: Record<string, unknown>): { source?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
  }),
  component: PanoramaPage,
})

function PanoramaPage() {
  const { source } = Route.useSearch()
  return <PanoramaStudioWorkshop initialSourceUrl={source} />
}
