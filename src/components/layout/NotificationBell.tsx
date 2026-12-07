import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { BellIcon } from 'lucide-react'
import { fetchNotificationsApi } from '@/lib/apiClient'
import { useStudioShallow } from '@/store/studioStore'

const NotificationCenterDrawer = lazy(() =>
  import('./NotificationCenter').then((m) => ({ default: m.NotificationCenter }))
)

/**
 * 顶栏轻量通知铃铛触发器：
 * - 首屏不静态引入 744 行 NotificationCenter（含 Sheet/Dialog/Select/tactileFoley）
 * - 等待 bootstrapLoaded 后再拉取未读角标，避免冷启动重复请求 /api/notifications
 * - 首次点击时懒加载并保活完整通知中心抽屉
 */
export function NotificationBell() {
  const { userId, bootstrapLoaded } = useStudioShallow((s) => ({
    userId: s.user?.id ?? null,
    bootstrapLoaded: s.bootstrapLoaded,
  }))
  const [mounted, setMounted] = useState(false)
  const [openOnMount, setOpenOnMount] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const reqIdRef = useRef(0)

  const [prevUserId, setPrevUserId] = useState<string | null>(userId)
  if (userId !== prevUserId) {
    setPrevUserId(userId)
    setUnreadCount(0)
  }

  useEffect(() => {
    if (!bootstrapLoaded || mounted) return
    const reqId = ++reqIdRef.current
    void fetchNotificationsApi()
      .then((res) => {
        if (reqId === reqIdRef.current) {
          setUnreadCount(res.unreadCount || 0)
        }
      })
      .catch(() => {
        // ignore silent badge fetch failure
      })
  }, [bootstrapLoaded, mounted, userId])

  if (mounted) {
    return (
      <Suspense
        fallback={
          <button
            type="button"
            aria-label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
            className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground"
          >
            <BellIcon className="size-4" />
            {unreadCount > 0 && (
              <span className="pointer-events-none absolute top-0.5 right-0.5 flex min-w-4.5 items-center justify-center rounded-full bg-[#D9381E] px-1 font-mono text-xs leading-4.5 font-bold text-white shadow-xs">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>
        }
      >
        <NotificationCenterDrawer defaultOpen={openOnMount} initialUnreadCount={unreadCount} />
      </Suspense>
    )
  }

  return (
    <button
      type="button"
      aria-label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
      title={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
      onClick={() => {
        setOpenOnMount(true)
        setMounted(true)
      }}
      className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[transform,scale,translate,background-color,border-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1 before:content-[''] hover:border-border/75 hover:bg-card/75 hover:text-foreground active:scale-[0.97] sm:before:hidden"
    >
      <BellIcon className="size-4" />
      {unreadCount > 0 && (
        <span className="pointer-events-none absolute top-0.5 right-0.5 flex min-w-4.5 items-center justify-center rounded-full bg-[#D9381E] px-1 font-mono text-xs leading-4.5 font-bold text-white shadow-xs">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  )
}
