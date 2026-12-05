import { type ClassValue, clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const IS_MAC_PLATFORM =
  typeof navigator !== 'undefined' &&
  /mac|iphone|ipad|ipod/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      ''
  )

export function formatShortcut(key: string, opts?: { shift?: boolean }): string {
  if (IS_MAC_PLATFORM) return opts?.shift ? `⌘⇧${key}` : `⌘${key}`
  return opts?.shift ? `Ctrl+Shift+${key}` : `Ctrl+${key}`
}
