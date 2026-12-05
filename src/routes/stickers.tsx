import { createFileRoute } from '@tanstack/react-router'
import { CharacterKitWorkshop } from '@/components/kit/CharacterKitWorkshop'

export const Route = createFileRoute('/stickers')({
  staticData: { title: '表情包' },
  validateSearch: (search: Record<string, unknown>): { source?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim() ? search.source.trim() : undefined,
  }),
  component: StickersPage,
})

function StickersPage() {
  const { source } = Route.useSearch()
  return <CharacterKitWorkshop mode="stickers" initialSourceUrl={source} />
}
