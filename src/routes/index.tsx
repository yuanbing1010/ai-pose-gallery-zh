import { createFileRoute } from '@tanstack/react-router'
import { EditorialHome } from '@/components/home/EditorialHome'

export const Route = createFileRoute('/')({
  staticData: { title: 'AI 视觉创作与角色参考工作台' },
  component: HomePage,
})

function HomePage() {
  return <EditorialHome />
}
