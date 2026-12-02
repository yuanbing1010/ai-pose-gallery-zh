import { createFileRoute } from '@tanstack/react-router'
import { ReverseRecipeWorkshop } from '@/components/extract/ReverseRecipeWorkshop'

export const Route = createFileRoute('/extract')({
  staticData: { title: '灵感拆图台' },
  component: ExtractPage,
})

function ExtractPage() {
  return <ReverseRecipeWorkshop />
}
