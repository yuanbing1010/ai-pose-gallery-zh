import { Suspense, lazy, useEffect, useState } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useLocation,
  useMatches,
  useRouter,
  type ErrorComponentProps,
} from '@tanstack/react-router'
import { MotionConfig } from 'motion/react'
import { AppShell } from '@/components/layout/AppShell'
import { COMMAND_PALETTE_OPEN_EVENT } from '@/components/layout/nav'
import { Button } from '@/components/ui/button'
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

function RootNotFound() {
  return (
    <div className="flex min-h-[62dvh] w-full flex-1 items-center justify-center px-4 py-12">
      <div className="atelier-glass relative flex w-full max-w-lg flex-col items-center gap-4 overflow-hidden rounded-[24px] border border-border bg-card p-8 text-center shadow-sm">
        <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]" />
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          页面不存在
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
          当前访问的地址可能已调整或不存在，你可以返回首页继续浏览或前往画廊探索。
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <Button
            asChild
            className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold text-white"
          >
            <Link to="/">返回首页</Link>
          </Button>
          <Button asChild variant="outline" className="h-10 rounded-full px-5 text-xs font-semibold">
            <Link to="/gallery">浏览画廊</Link>
          </Button>
        </div>
      </div>
    </div>
  )
}

function RootError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  if (error) {
    console.error('[RootError]', error)
  }
  const detail = '页面加载遇到意外状况，请刷新重试或返回首页。'

  const handleRetry = () => {
    reset()
    void router.invalidate()
  }

  return (
    <div className="flex min-h-[62dvh] w-full flex-1 items-center justify-center bg-background px-4 py-12 text-foreground">
      <div className="atelier-glass relative flex w-full max-w-lg flex-col items-center gap-4 overflow-hidden rounded-[24px] border border-border bg-card p-8 text-center shadow-sm">
        <span aria-hidden="true" className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]" />
        <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
          页面加载出现异常
        </h1>
        <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{detail}</p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <Button
            type="button"
            onClick={handleRetry}
            className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold text-white"
          >
            刷新重试
          </Button>
          <Button asChild variant="outline" className="h-10 rounded-full px-5 text-xs font-semibold">
            <Link to="/">返回首页</Link>
          </Button>
        </div>
      </div>
    </div>
  )
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
  notFoundComponent: RootNotFound,
  errorComponent: RootError,
})

function RootLayout() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const matches = useMatches()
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
  // 命令面板按需挂载：仅在首次按下 Cmd/Ctrl+K 或点击唤起按钮后才加载其分包，减少首屏 JS
  const [commandPaletteMounted, setCommandPaletteMounted] = useState(false)
  const [commandPaletteOpenOnMount, setCommandPaletteOpenOnMount] = useState(false)

  useEffect(() => {
    if (isAdmin && commandPaletteOpenOnMount) {
      setCommandPaletteOpenOnMount(false)
    }
  }, [isAdmin, commandPaletteOpenOnMount])

  useEffect(() => {
    if (isAdmin || commandPaletteMounted) return
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpenOnMount(true)
        setCommandPaletteMounted(true)
      }
    }
    const onOpen = () => {
      setCommandPaletteOpenOnMount(true)
      setCommandPaletteMounted(true)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen)
    }
  }, [isAdmin, commandPaletteMounted])

  useEffect(() => {
    const titledMatch = [...matches]
      .reverse()
      .find((m) => typeof m.staticData?.title === 'string' && m.staticData.title.trim().length > 0)
    const title = titledMatch?.staticData?.title?.trim()
    if (!title || pathname === '/') {
      document.title = 'CASTDECK · AI 视觉创作平台'
    } else {
      document.title = `${title} · CASTDECK`
    }
  }, [matches, pathname])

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
              {commandPaletteMounted && <CommandPalette defaultOpen={commandPaletteOpenOnMount} />}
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
