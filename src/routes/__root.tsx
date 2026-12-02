import { Suspense, lazy, useState } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, Outlet, useLocation } from '@tanstack/react-router'
import { MotionConfig } from 'motion/react'
import { AppShell } from '@/components/layout/AppShell'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { HOVER_INTENT_RESET_MS, HOVER_INTENT_WARMUP_MS } from '@/lib/motionTokens'
import { useStudioShallow } from '@/store/studioStore'

const CommandPalette = lazy(() =>
  import('@/components/layout/CommandPalette').then((m) => ({ default: m.CommandPalette }))
)
const AuthModal = lazy(() =>
  import('@/components/auth/AuthModal').then((m) => ({ default: m.AuthModal }))
)
const AccountModal = lazy(() =>
  import('@/components/auth/AccountModal').then((m) => ({ default: m.AccountModal }))
)

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
})

function RootLayout() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const isAdmin = pathname.startsWith('/admin')
  const { authModalOpen, accountModalOpen } = useStudioShallow((s) => ({
    authModalOpen: s.authModalOpen,
    accountModalOpen: s.accountModalOpen,
  }))
  // 首次打开后保活懒加载全局弹窗，避免关闭瞬间卸载打断 Radix 130ms 退场动效
  const [authModalMounted, setAuthModalMounted] = useState(false)
  if (authModalOpen && !authModalMounted) setAuthModalMounted(true)
  const [accountModalMounted, setAccountModalMounted] = useState(false)
  if (accountModalOpen && !accountModalMounted) setAccountModalMounted(true)

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider
        delayDuration={HOVER_INTENT_WARMUP_MS}
        skipDelayDuration={HOVER_INTENT_RESET_MS}
      >
        {isAdmin ? (
          <Outlet />
        ) : (
          <>
            <AppShell>
              <Outlet />
            </AppShell>
            <Suspense fallback={null}>
              <CommandPalette />
              {authModalMounted && <AuthModal />}
              {accountModalMounted && <AccountModal />}
            </Suspense>
          </>
        )}
        <Toaster />
      </TooltipProvider>
    </MotionConfig>
  )
}
