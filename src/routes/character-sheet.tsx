import { createFileRoute } from '@tanstack/react-router'
import { CharacterKitWorkshop } from '@/components/kit/CharacterKitWorkshop'

export const Route = createFileRoute('/character-sheet')({
  staticData: { title: '角色设定' },
  validateSearch: (
    search: Record<string, unknown>
  ): { source?: string; characterId?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
    characterId:
      typeof search.characterId === 'string' && search.characterId.trim()
        ? search.characterId.trim()
        : undefined,
  }),
  component: CharacterSheetPage,
})

function CharacterSheetPage() {
  const { source, characterId } = Route.useSearch()
  return (
    <CharacterKitWorkshop
      mode="turnaround"
      initialSourceUrl={source}
      initialCharacterId={characterId}
    />
  )
}
