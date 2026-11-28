import { createFileRoute } from '@tanstack/react-router'
import { EditorialHome } from '@/components/home/EditorialHome'

export const Route = createFileRoute('/')({
  staticData: { title: '角色参考图鉴与合成工作台' },
  component: HomePage,
})

function HomePage() {
  return <EditorialHome />
}
