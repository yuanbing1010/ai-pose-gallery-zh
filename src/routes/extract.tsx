import { createFileRoute } from '@tanstack/react-router'
import { ReverseRecipeWorkshop } from '@/components/extract/ReverseRecipeWorkshop'

export const Route = createFileRoute('/extract')({
  staticData: { title: '逆向拆图' },
  validateSearch: (
    search: Record<string, unknown>
  ): { source?: string; mode?: 'dimensions' | 'layers' | 'cutout' } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
    mode:
      search.mode === 'layers' || search.mode === 'cutout' || search.mode === 'dimensions'
        ? search.mode
        : undefined,
  }),
  component: ExtractPage,
})

function ExtractPage() {
  const { source, mode } = Route.useSearch()
  return <ReverseRecipeWorkshop initialSourceUrl={source} initialMode={mode} />
}
