import { createFileRoute } from '@tanstack/react-router'
import { InfiniteCanvasWorkbench } from '@/components/canvas/InfiniteCanvasWorkbench'

export const Route = createFileRoute('/canvas')({
  staticData: { title: '无限画布' },
  validateSearch: (
    search: Record<string, unknown>
  ): { source?: string; label?: string } => ({
    source:
      typeof search.source === 'string' && search.source.trim()
        ? search.source.trim()
        : undefined,
    label:
      typeof search.label === 'string' && search.label.trim()
        ? search.label.trim()
        : undefined,
  }),
  component: CanvasPage,
})

function CanvasPage() {
  const { source, label } = Route.useSearch()
  return <InfiniteCanvasWorkbench initialSourceUrl={source} initialSourceLabel={label} />
}
