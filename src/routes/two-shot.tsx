import { createFileRoute, redirect } from '@tanstack/react-router'

// 兼容旧链接与外部书签：自动保留查询参数重定向至 /group-shot
export const Route = createFileRoute('/two-shot')({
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
  beforeLoad: ({ search }) => {
    throw redirect({
      to: '/group-shot',
      search,
      replace: true,
    })
  },
  component: () => null,
})
