import { createFileRoute } from '@tanstack/react-router'
import { CharacterKitWorkshop } from '@/components/kit/CharacterKitWorkshop'

export const Route = createFileRoute('/stickers')({
  staticData: { title: '表情包' },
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
  component: StickersPage,
})

function StickersPage() {
  const { source, characterId } = Route.useSearch()
  return (
    <CharacterKitWorkshop
      mode="stickers"
      initialSourceUrl={source}
      initialCharacterId={characterId}
    />
  )
}
