import { cn } from '@/lib/utils'
import type { GallerySourcePlatform } from '../../../shared/studio'

/**
 * 作品来源站点图标（X / Linux.do），无文字展示，附带无障碍标签与悬停提示。
 */
export function SourcePlatformLogo({
  platform,
  className,
}: {
  platform?: GallerySourcePlatform | null
  className?: string
}) {
  if (platform === 'x') {
    return (
      <span
        role="img"
        aria-label="来源：X"
        title="来源：X"
        className={cn('inline-flex shrink-0 items-center justify-center text-foreground/85', className)}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-3.5">
          <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
        </svg>
      </span>
    )
  }

  if (platform === 'linux_do') {
    return (
      <span
        role="img"
        aria-label="来源：Linux.do"
        title="来源：Linux.do"
        className={cn('inline-flex shrink-0 items-center justify-center', className)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5">
          <circle cx="12" cy="12" r="10" fill="#FFFFFF" />
          <path d="M2.63 8.5 A10 10 0 0 1 21.37 8.5 Z" fill="#1C1C1E" />
          <path d="M21.37 15.5 A10 10 0 0 1 2.63 15.5 Z" fill="#FFB003" />
          <circle
            cx="12"
            cy="12"
            r="10"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.22"
            strokeWidth="1.2"
          />
        </svg>
      </span>
    )
  }

  return null
}
