import { Suspense, lazy, useCallback, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { resolveGalleryModelBadge, type ImageProviderId } from '../../../shared/studio'
import { cn } from '@/lib/utils'

const LazyArtistMesh3D = lazy(() =>
  import('@/components/studio/ArtistMesh3D').then((m) => ({ default: m.ArtistMesh3D }))
)

function MiniProviderMascot({
  providerId,
  hovered,
}: {
  providerId: ImageProviderId
  hovered: boolean
}) {
  const prefersReducedMotion = Boolean(useReducedMotion())
  const getTargetPose = useCallback(
    () => ({
      yawDeg: hovered ? 16 : -10,
      pitchDeg: hovered ? -6 : 4,
      rollDeg: 0,
      lookX: hovered ? 0.25 : 0,
      lookY: hovered ? -0.1 : 0,
      liftY: hovered ? -1.5 : 0,
    }),
    [hovered]
  )

  return (
    <span
      aria-hidden="true"
      className="relative flex size-6 shrink-0 items-center justify-center overflow-visible"
    >
      <Suspense
        fallback={
          <span className="size-3 rounded-full bg-foreground/20" />
        }
      >
        <LazyArtistMesh3D
          providerId={providerId}
          mood={hovered ? 'happy' : 'idle'}
          isBlinking={false}
          selected={true}
          hovered={hovered}
          disabled={false}
          generating={false}
          isWiping={false}
          cheering={false}
          reactionTick={0}
          prefersReducedMotion={prefersReducedMotion}
          sizePx={20}
          getTargetPose={getTargetPose}
          className="pointer-events-none"
        />
      </Suspense>
    </span>
  )
}

/**
 * 画廊详情页的来源模型归属徽章：
 * - 将具体画笔名泛化为厂商系列文案（Made by GPT Image / Grok Imagine / Nano Banana / Seedream / Muse）
 * - 站内支持的厂商附带对应的迷你 3D 形象（不展示任何画师名称）
 */
export function GalleryModelBadge({
  profileName,
  className,
}: {
  profileName?: string | null
  className?: string
}) {
  const [hovered, setHovered] = useState(false)
  const badge = resolveGalleryModelBadge(profileName)
  if (!badge) return null

  return (
    <span
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setHovered(true)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === 'mouse') setHovered(false)
      }}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-border/90 bg-secondary/75 py-0.5 pr-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30',
        badge.providerId ? 'pl-1' : 'pl-2.5',
        className
      )}
    >
      {badge.providerId && (
        <MiniProviderMascot providerId={badge.providerId} hovered={hovered} />
      )}
      <span>{badge.badgeText}</span>
    </span>
  )
}
