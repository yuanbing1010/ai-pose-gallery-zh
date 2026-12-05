import { createFileRoute } from '@tanstack/react-router'
import { EditorialHome } from '@/components/home/EditorialHome'

export const Route = createFileRoute('/')({
  staticData: { title: 'AI 视觉创作平台' },
  component: HomePage,
})

function HomePage() {
  return <EditorialHome />
}
