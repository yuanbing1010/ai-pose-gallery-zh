import { createFileRoute } from '@tanstack/react-router'
import { TwoShotWorkshop } from '@/components/kit/TwoShotWorkshop'

export const Route = createFileRoute('/group-shot')({
  staticData: { title: '多人合影' },
  validateSearch: (
    search: Record<string, unknown>
  ): {
    source?: string
    characterId?: string
    characterIds?: string
    compRef?: string
    compLabel?: string
  } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
    characterId:
      typeof search.characterId === 'string' && search.characterId.trim()
        ? search.characterId.trim()
        : undefined,
    characterIds:
      typeof search.characterIds === 'string' && search.characterIds.trim()
        ? search.characterIds.trim()
        : undefined,
    compRef:
      typeof search.compRef === 'string' && search.compRef.trim()
        ? search.compRef.trim()
        : undefined,
    compLabel:
      typeof search.compLabel === 'string' && search.compLabel.trim()
        ? search.compLabel.trim()
        : undefined,
  }),
  component: GroupShotPage,
})

function GroupShotPage() {
  const { source, characterId, characterIds, compRef, compLabel } = Route.useSearch()
  return (
    <TwoShotWorkshop
      initialSourceUrl={source}
      initialCharacterId={characterId}
      initialCharacterIds={characterIds}
      initialCompRefUrl={compRef}
      initialCompRefLabel={compLabel}
    />
  )
}
