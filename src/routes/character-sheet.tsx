import { createFileRoute } from '@tanstack/react-router'
import { CharacterKitWorkshop } from '@/components/kit/CharacterKitWorkshop'

export const Route = createFileRoute('/character-sheet')({
  staticData: { title: '角色设定' },
  validateSearch: (search: Record<string, unknown>): { source?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
  }),
  component: CharacterSheetPage,
})

function CharacterSheetPage() {
  const { source } = Route.useSearch()
  return <CharacterKitWorkshop mode="turnaround" initialSourceUrl={source} />
}
