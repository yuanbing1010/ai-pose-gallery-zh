import { createFileRoute } from '@tanstack/react-router'
import { ReverseRecipeWorkshop } from '@/components/extract/ReverseRecipeWorkshop'

export const Route = createFileRoute('/extract')({
  staticData: { title: '逆向拆图' },
  validateSearch: (search: Record<string, unknown>): { source?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
  }),
  component: ExtractPage,
})

function ExtractPage() {
  const { source } = Route.useSearch()
  return <ReverseRecipeWorkshop initialSourceUrl={source} />
}
