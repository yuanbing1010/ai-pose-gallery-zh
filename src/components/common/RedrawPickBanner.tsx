import { Link } from '@tanstack/react-router'
import { AccessibilityIcon, ArrowLeftIcon, ShirtIcon, UserRoundIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { LibrarySwapKind } from '@/lib/studioPromptChips'

const BANNER_META: Record<LibrarySwapKind, { label: string; desc: string }> = {
  portrait: {
    label: '换人',
    desc: '点选任意人像卡片（或详情页确认）即可作为转绘换人素材带回创作台，不影响配方合图。',
  },
  costume: {
    label: '换装',
    desc: '点选任意服装卡片（或详情页确认）即可作为转绘换装素材带回创作台，不影响配方合图。',
  },
  pose: {
    label: '换姿',
    desc: '点选任意姿势卡片（或详情页确认）即可作为转绘换姿素材带回创作台，不影响配方合图。',
  },
}

export function RedrawPickBanner({ kind }: { kind: LibrarySwapKind }) {
  const meta = BANNER_META[kind]
  const Icon =
    kind === 'portrait' ? UserRoundIcon : kind === 'costume' ? ShirtIcon : AccessibilityIcon

  return (
    <div className="sticky top-16 z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#19857B]/45 bg-card/95 px-4 py-2.5 shadow-sm backdrop-blur-md">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#19857B]/40 bg-[#19857B]/12 px-2.5 py-0.5 text-xs font-bold text-[#116E65] dark:text-[#4FD1C5]">
          <Icon className="size-3.5" />
          <span>参考转绘选图 · {meta.label}</span>
        </span>
        <span className="text-xs font-medium text-foreground">{meta.desc}</span>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        asChild
        className="h-8 shrink-0 rounded-full text-xs font-semibold"
      >
        <Link to="/studio">
          <ArrowLeftIcon className="size-3.5" />
          <span>返回创作台</span>
        </Link>
      </Button>
    </div>
  )
}
