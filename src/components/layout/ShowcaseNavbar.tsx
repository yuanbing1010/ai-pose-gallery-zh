import { Link, useLocation } from '@tanstack/react-router'
import {
  ActivityIcon,
  ChevronDownIcon,
  CoinsIcon,
  HomeIcon,
  ImagesIcon,
  LogInIcon,
  MenuIcon,
  SparklesIcon,
  TerminalSquareIcon,
  UserRoundIcon,
} from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react'
import { LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { useTheme } from '@/components/theme/ThemeProvider'
import { BrandMark } from '@/components/common/BrandMark'
import {
  AnimatedMoonIcon,
  AnimatedSearchIcon,
  AnimatedSunIcon,
  type AnimatedIconHandle,
} from '@/components/motion/AnimatedLucideIcons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { fetchDailyCheckinStatusApi } from '@/lib/apiClient'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { NAV_ITEM_BY_PATH, openGlobalCommandPalette } from './nav'
import { NotificationBell } from './NotificationBell'

const WORKSHOP_ITEMS = [
  { to: '/extract' as const, dividerBefore: false },
  { to: '/inpaint' as const, dividerBefore: false },
  { to: '/character-sheet' as const, dividerBefore: true },
  { to: '/stickers' as const, dividerBefore: false },
  { to: '/group-shot' as const, dividerBefore: false },
  { to: '/panorama' as const, dividerBefore: true },
  { to: '/canvas' as const, dividerBefore: false },
].map(({ to, dividerBefore }) => ({
  to,
  dividerBefore,
  title: NAV_ITEM_BY_PATH[to].title,
  desc: NAV_ITEM_BY_PATH[to].description,
  icon: NAV_ITEM_BY_PATH[to].icon,
}))

const ASSET_LIBRARY_ITEMS = [
  { to: '/poses' as const, dividerBefore: false },
  { to: '/costumes' as const, dividerBefore: false },
  { to: '/portraits' as const, dividerBefore: false },
  { to: '/blindbox' as const, dividerBefore: true },
].map(({ to, dividerBefore }) => ({
  to,
  dividerBefore,
  title: NAV_ITEM_BY_PATH[to].title,
  desc: NAV_ITEM_BY_PATH[to].description,
  icon: NAV_ITEM_BY_PATH[to].icon,
}))

const MY_SPACE_ITEMS = [
  { to: '/works' as const, dividerBefore: false },
  { to: '/cast' as const, dividerBefore: false },
  { to: '/vault' as const, dividerBefore: false },
].map(({ to, dividerBefore }) => ({
  to,
  dividerBefore,
  title: NAV_ITEM_BY_PATH[to].title,
  desc: NAV_ITEM_BY_PATH[to].description,
  icon: NAV_ITEM_BY_PATH[to].icon,
}))

export function ShowcaseNavbar() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const { user, bootstrapLoaded, allowRegistration, dailyCheckinCredits, hasRunningJob } =
    useStudioShallow((s) => ({
      user: s.user,
      bootstrapLoaded: s.bootstrapLoaded,
      allowRegistration: s.platform.allowRegistration,
      dailyCheckinCredits: s.platform.dailyCheckinCredits ?? 0,
      hasRunningJob:
        s.isSubmitting ||
        s.history.some((item) => item.status === 'processing' || item.status === 'queued'),
    }))
  const [checkinUnclaimed, setCheckinUnclaimed] = useState(false)
  const lastCheckinFetchAtRef = useRef(0)
  useEffect(() => {
    if (!bootstrapLoaded || !user?.id || dailyCheckinCredits <= 0) {
      setCheckinUnclaimed(false)
      return
    }
    let active = true
    const pullCheckin = (force = false) => {
      const now = Date.now()
      if (!force && now - lastCheckinFetchAtRef.current < 300_000) return
      lastCheckinFetchAtRef.current = now
      void fetchDailyCheckinStatusApi()
        .then((res) => {
          if (active) {
            setCheckinUnclaimed(Boolean(!res.checkedInToday && res.baseRewardCredits > 0))
          }
        })
        .catch(() => {})
    }
    pullCheckin(true)
    const onClaimed = () => setCheckinUnclaimed(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') pullCheckin(false)
    }
    window.addEventListener('castdeck:checkin-claimed', onClaimed)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.removeEventListener('castdeck:checkin-claimed', onClaimed)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [bootstrapLoaded, user?.id, dailyCheckinCredits])
  const { openAuthModal, openAccountModal } = useStudioActions()
  const { resolvedTheme, setTheme } = useTheme()
  const prefersReduced = useReducedMotion()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [avatarErrorUrl, setAvatarErrorUrl] = useState<string | null>(null)
  const searchIconRef = useRef<AnimatedIconHandle | null>(null)
  const themeIconRef = useRef<AnimatedIconHandle | null>(null)
  const showAvatar = Boolean(user?.avatarUrl && avatarErrorUrl !== user.avatarUrl)

  const isStudio = pathname.startsWith('/studio')
  const isGallery = pathname.startsWith('/gallery')
  const isCanvas = pathname.startsWith('/canvas')
  const isStatus = pathname.startsWith('/status')
  const isAdminRoute = pathname.startsWith('/admin')
  const isDark = resolvedTheme === 'dark'
  const activeWorkshop = WORKSHOP_ITEMS.find((item) => pathname.startsWith(item.to))
  const isWorkshopGroupActive = Boolean(activeWorkshop)
  const activeLibrary = ASSET_LIBRARY_ITEMS.find((item) => pathname.startsWith(item.to))
  const isLibraryGroupActive = Boolean(activeLibrary)
  const activeMySpace = MY_SPACE_ITEMS.find((item) => pathname.startsWith(item.to))
  const isMySpaceGroupActive = Boolean(activeMySpace)

  const handleToggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setTheme(isDark ? 'light' : 'dark', {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
  }

  return (
    <header className="sticky top-0 z-40 w-full bg-gradient-to-b from-background/92 via-background/60 to-transparent px-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-1 sm:px-5 lg:px-7">
      <div
        data-frosted-surface
        className={cn(
          'atelier-nav-pill mx-auto grid h-13 w-full grid-cols-[auto_1fr] items-center gap-2 rounded-full px-3 sm:h-14 sm:gap-3 sm:px-5 lg:grid-cols-[auto_1fr_auto] lg:gap-2 lg:px-4 xl:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] xl:gap-3 xl:px-6',
          isCanvas ? 'max-w-none' : 'max-w-[1420px]'
        )}
      >
        {/* 左区：汉堡抽屉 + 品牌字标（<640px 仅留图标避免 390px 碰撞） */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                aria-label="打开导航菜单"
                className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-black/[0.05] active:scale-[0.95] lg:hidden dark:hover:bg-white/[0.08]"
              >
                <MenuIcon className="size-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="flex flex-col border-r border-border bg-background pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground data-[side=left]:w-72 data-[side=left]:max-w-[85vw]">
              <SheetHeader className="shrink-0">
                <SheetTitle className="flex items-center gap-2.5 text-left">
                  <BrandMark />
                  <span className="flex flex-col gap-0.5 leading-none">
                    <span className="text-sm font-bold tracking-tight">
                      CASTDECK<span className="text-[#D9381E]">.</span>
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">
                      AI 视觉创作平台
                    </span>
                  </span>
                </SheetTitle>
              </SheetHeader>
              <nav className="mt-5 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2">
                <Link
                  to="/"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    pathname === '/' ? 'bg-foreground text-background' : 'text-foreground hover:bg-muted/70'
                  )}
                >
                  <HomeIcon className="size-4" />
                  <span>首页</span>
                </Link>
                <Link
                  to="/gallery"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    isGallery ? 'bg-foreground text-background' : 'text-foreground hover:bg-muted/70'
                  )}
                >
                  <ImagesIcon className="size-4" />
                  <span>画廊</span>
                </Link>
                <Link
                  to="/studio"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    isStudio ? 'bg-foreground text-background' : 'text-foreground hover:bg-muted/70'
                  )}
                >
                  <SparklesIcon className="size-4" />
                  <span>创作台</span>
                </Link>
                <div className="my-1.5 border-t border-border/80" />
                <div className="px-3.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                  工坊
                </div>
                {WORKSHOP_ITEMS.map((item) => {
                  const Icon = item.icon
                  const isAct = pathname.startsWith(item.to)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                        isAct ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                      )}
                    >
                      <Icon className="size-4" />
                      <span>{item.title}</span>
                    </Link>
                  )
                })}
                <div className="my-1.5 border-t border-border/80" />
                <div className="px-3.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                  素材库
                </div>
                {ASSET_LIBRARY_ITEMS.map((item) => {
                  const Icon = item.icon
                  const isAct = pathname.startsWith(item.to)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                        isAct ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                      )}
                    >
                      <Icon className="size-4" />
                      <span>{item.title}</span>
                    </Link>
                  )
                })}
                <div className="my-1.5 border-t border-border/80" />
                <div className="px-3.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                  我的
                </div>
                {MY_SPACE_ITEMS.map((item) => {
                  const Icon = item.icon
                  const isAct = pathname.startsWith(item.to)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                        isAct ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                      )}
                    >
                      <Icon className="size-4" />
                      <span>{item.title}</span>
                    </Link>
                  )
                })}
              </nav>

              <div className="mt-4 shrink-0 space-y-2.5 border-t border-border px-2 pt-4">
                <Link
                  to="/status"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 w-full items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                    isStatus
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-foreground hover:bg-muted'
                  )}
                >
                  <ActivityIcon
                    className={cn(
                      'size-4',
                      isStatus ? 'text-background' : 'text-[#116E65] dark:text-[#4FD1C5]'
                    )}
                  />
                  <span>服务状态</span>
                </Link>
                {user ? (
                  <>
                    <button
                      type="button"
                      aria-label={`${user.displayName}，当前积分 ${user.creditBalance.toLocaleString('zh-CN')}`}
                      onClick={() => {
                        setMobileOpen(false)
                        openAccountModal('overview')
                      }}
                      className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-semibold transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <span className="truncate">{user.displayName}</span>
                        {checkinUnclaimed && (
                          <span className="rounded-full bg-[#D9381E]/12 px-1.5 py-0.5 text-xs font-semibold text-[#C42F16] dark:bg-[#FF7A63]/18 dark:text-[#FF7A63]">
                            可签到
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-[#855B00] dark:text-[#F5C443]">
                        {user.creditBalance.toLocaleString('zh-CN')} 积分
                      </span>
                    </button>
                    {user.role === 'admin' && (
                      <Link
                        to="/admin"
                        onClick={() => setMobileOpen(false)}
                        className={cn(
                          'flex min-h-11 w-full items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                          isAdminRoute
                            ? 'border-foreground bg-foreground text-background'
                            : 'border-border bg-card text-foreground hover:bg-muted'
                        )}
                      >
                        <TerminalSquareIcon className="size-4" />
                        <span>管理控制台</span>
                      </Link>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false)
                      openAuthModal('login')
                    }}
                    className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-3.5 py-2.5 text-xs font-semibold text-primary-foreground transition-[transform,scale,translate,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                  >
                    <LogInIcon className="size-3.5" />
                    <span>{allowRegistration ? '登录 / 注册' : '登录'}</span>
                  </button>
                )}
              </div>
            </SheetContent>
          </Sheet>

          <Link
            to="/"
            aria-label="CASTDECK 首页"
            className="group flex size-11 shrink-0 items-center justify-center gap-2.5 rounded-full sm:h-9 sm:w-auto sm:justify-start"
          >
            <BrandMark className="transition-transform duration-200 ease-[var(--ease-out)] group-hover:scale-105 group-active:scale-95 motion-reduce:transform-none" />
            <span className="hidden items-baseline gap-0.5 text-sm font-bold tracking-[0.06em] whitespace-nowrap text-foreground sm:flex">
              <span>CASTDECK</span>
              <span aria-hidden="true" className="text-base leading-none text-[#D9381E]">
                .
              </span>
            </span>
          </Link>
        </div>

        {/* 中区：凹槽导航轨 + 暖白/金箔键帽指示器（独立 LayoutGroup 隔离防偏移） */}
        <LayoutGroup id="main-navbar">
        <nav
          aria-label="主导航"
          className="hidden items-center justify-center gap-0.5 rounded-full bg-black/[0.045] p-1 ring-1 ring-black/[0.06] lg:flex lg:justify-self-center dark:bg-white/[0.05] dark:ring-white/[0.08]"
        >
          <Link
            to="/gallery"
            className={cn(
              'relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap transition-colors xl:px-4',
              isGallery ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {isGallery && (
              <motion.span
                layoutId="navbar-active-keycap"
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
              />
            )}
            {isGallery && (
              <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
            )}
            <span className="relative z-10">画廊</span>
          </Link>

          <Link
            to="/studio"
            className={cn(
              'relative inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm whitespace-nowrap transition-colors xl:px-4',
              isStudio ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {isStudio && (
              <motion.span
                layoutId="navbar-active-keycap"
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
              />
            )}
            {(isStudio || hasRunningJob) && (
              <span
                aria-hidden="true"
                className={cn(
                  'relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]',
                  hasRunningJob && 'animate-pulse motion-reduce:animate-none dark:bg-[#F5C443]'
                )}
              />
            )}
            <span className="relative z-10">创作台</span>
          </Link>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={activeWorkshop ? `工坊：${activeWorkshop.title}` : '工坊菜单'}
                className={cn(
                  'relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring xl:px-3.5',
                  isWorkshopGroupActive ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {isWorkshopGroupActive && (
                  <motion.span
                    layoutId="navbar-active-keycap"
                    transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
                  />
                )}
                {isWorkshopGroupActive && (
                  <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                )}
                <span className="relative z-10">工坊</span>
                <ChevronDownIcon className="relative z-10 size-3.5 opacity-60" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="center"
              sideOffset={8}
              className="w-64 rounded-2xl border border-border/90 bg-popover/96 p-1.5 shadow-xl backdrop-blur-xl"
            >
              {WORKSHOP_ITEMS.map((item) => {
                const Icon = item.icon
                const isCurrent = pathname.startsWith(item.to)
                return (
                  <Fragment key={item.to}>
                    {item.dividerBefore && <DropdownMenuSeparator className="my-1" />}
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl p-0">
                      <Link
                        to={item.to}
                        className={cn(
                          'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors',
                          isCurrent ? 'bg-muted text-foreground' : 'text-foreground'
                        )}
                      >
                        <Icon
                          className={cn(
                            'mt-0.5 size-4 shrink-0',
                            isCurrent ? 'text-[#D9381E]' : 'text-muted-foreground'
                          )}
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold">{item.title}</div>
                          <div className="text-xs text-muted-foreground">{item.desc}</div>
                        </div>
                      </Link>
                    </DropdownMenuItem>
                  </Fragment>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={activeLibrary ? `素材库：${activeLibrary.title}` : '素材库菜单'}
                className={cn(
                  'relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring xl:px-3.5',
                  isLibraryGroupActive ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {isLibraryGroupActive && (
                  <motion.span
                    layoutId="navbar-active-keycap"
                    transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
                  />
                )}
                {isLibraryGroupActive && (
                  <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                )}
                <span className="relative z-10">素材库</span>
                <ChevronDownIcon className="relative z-10 size-3.5 opacity-60" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="center"
              sideOffset={8}
              className="w-64 rounded-2xl border border-border/90 bg-popover/96 p-1.5 shadow-xl backdrop-blur-xl"
            >
              {ASSET_LIBRARY_ITEMS.map((item) => {
                const Icon = item.icon
                const isCurrent = pathname.startsWith(item.to)
                return (
                  <Fragment key={item.to}>
                    {item.dividerBefore && <DropdownMenuSeparator className="my-1" />}
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl p-0">
                      <Link
                        to={item.to}
                        className={cn(
                          'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors',
                          isCurrent ? 'bg-muted text-foreground' : 'text-foreground'
                        )}
                      >
                        <Icon
                          className={cn(
                            'mt-0.5 size-4 shrink-0',
                            isCurrent ? 'text-[#D9381E]' : 'text-muted-foreground'
                          )}
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold">{item.title}</div>
                          <div className="text-xs text-muted-foreground">{item.desc}</div>
                        </div>
                      </Link>
                    </DropdownMenuItem>
                  </Fragment>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={activeMySpace ? `我的：${activeMySpace.title}` : '我的菜单'}
                className={cn(
                  'relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring xl:px-3.5',
                  isMySpaceGroupActive ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {isMySpaceGroupActive && (
                  <motion.span
                    layoutId="navbar-active-keycap"
                    transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
                  />
                )}
                {isMySpaceGroupActive && (
                  <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                )}
                <span className="relative z-10">我的</span>
                <ChevronDownIcon className="relative z-10 size-3.5 opacity-60" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="center"
              sideOffset={8}
              className="w-64 rounded-2xl border border-border/90 bg-popover/96 p-1.5 shadow-xl backdrop-blur-xl"
            >
              {MY_SPACE_ITEMS.map((item) => {
                const Icon = item.icon
                const isCurrent = pathname.startsWith(item.to)
                return (
                  <Fragment key={item.to}>
                    {item.dividerBefore && <DropdownMenuSeparator className="my-1" />}
                    <DropdownMenuItem asChild className="cursor-pointer rounded-xl p-0">
                      <Link
                        to={item.to}
                        className={cn(
                          'flex w-full items-start gap-2.5 rounded-xl px-3 py-2.5 transition-colors',
                          isCurrent ? 'bg-muted text-foreground' : 'text-foreground'
                        )}
                      >
                        <Icon
                          className={cn(
                            'mt-0.5 size-4 shrink-0',
                            isCurrent ? 'text-[#D9381E]' : 'text-muted-foreground'
                          )}
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold">{item.title}</div>
                          <div className="text-xs text-muted-foreground">{item.desc}</div>
                        </div>
                      </Link>
                    </DropdownMenuItem>
                  </Fragment>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
        </LayoutGroup>

        {/* 右区：快捷搜索 + 昼夜切换 + 账户（固定宽度结构，杜绝切页挤压中区导航） */}
        <div className="flex min-w-0 shrink-0 items-center justify-end gap-0.5 sm:gap-2 lg:gap-1 xl:gap-2">
          <button
            type="button"
            onClick={openGlobalCommandPalette}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') searchIconRef.current?.startAnimation()
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') searchIconRef.current?.stopAnimation()
            }}
            aria-label={`全局快捷搜索 (${formatShortcut('K')})`}
            title={`全局快捷搜索 (${formatShortcut('K')})`}
            className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/75 bg-card/85 text-xs text-foreground/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-[scale,border-color,color,background-color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1 before:content-[''] hover:border-foreground/30 hover:text-foreground active:scale-95 sm:w-auto sm:px-2.5 sm:before:hidden dark:shadow-none"
          >
            <AnimatedSearchIcon ref={searchIconRef} className="size-4 sm:size-3.5" size={14} />
            <kbd className="hidden font-mono text-xs text-foreground/80 xl:inline">
              {formatShortcut('K')}
            </kbd>
          </button>

          <NotificationBell />

          <button
            type="button"
            aria-label={isDark ? '切换到浅色模式' : '切换到深色模式'}
            title={isDark ? '切换到浅色模式' : '切换到深色模式'}
            onClick={handleToggleTheme}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') themeIconRef.current?.startAnimation()
            }}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse') themeIconRef.current?.stopAnimation()
            }}
            className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1 before:content-[''] hover:border-border/75 hover:bg-card/75 hover:text-foreground active:scale-95 sm:before:hidden"
          >
            {isDark ? (
              <AnimatedSunIcon ref={themeIconRef} className="size-4 text-[#E5A918]" size={16} />
            ) : (
              <AnimatedMoonIcon ref={themeIconRef} className="size-4" size={16} />
            )}
          </button>

          {user?.role === 'admin' && (
            <Link
              to="/admin"
              title="管理控制台"
              aria-label="管理控制台"
              className="hidden size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card/75 hover:text-foreground lg:inline-flex"
            >
              <TerminalSquareIcon className="size-4" />
            </Link>
          )}

          {user ? (
            <button
              type="button"
              onClick={() => openAccountModal('overview')}
              aria-label={`${user.displayName}，当前积分 ${user.creditBalance.toLocaleString('zh-CN')}${checkinUnclaimed ? '，今日签到可领积分' : ''}`}
              title={checkinUnclaimed ? '今日签到可领积分 · 点击打开账户' : '个人账户与积分'}
              className="relative inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/90 pr-2.5 pl-1.5 text-xs font-medium text-foreground transition-[transform,scale,translate,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 active:scale-[0.97] sm:h-9 sm:gap-2 sm:pr-3"
            >
              {checkinUnclaimed && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-[#D9381E] ring-2 ring-background xl:hidden"
                />
              )}
              {showAvatar && user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarErrorUrl(user.avatarUrl || null)}
                  className="size-6 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <UserRoundIcon className="size-3.5" />
                </span>
              )}
              <span className="hidden max-w-[78px] truncate font-semibold xl:inline">
                {user.displayName}
              </span>
              <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums text-[#855B00] dark:text-[#F5C443]">
                <CoinsIcon className="size-3.5" />
                <span>{user.creditBalance.toLocaleString('zh-CN')}</span>
              </span>
              {checkinUnclaimed && (
                <span className="hidden rounded-full bg-[#D9381E]/12 px-1.5 py-0.5 text-xs font-semibold text-[#C42F16] xl:inline dark:bg-[#FF7A63]/18 dark:text-[#FF7A63]">
                  可签到
                </span>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-full border border-border/80 bg-card/90 px-3.5 text-xs font-semibold whitespace-nowrap text-foreground transition-[transform,scale,translate,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 active:scale-[0.97] sm:h-9"
            >
              <span>{allowRegistration ? '登录 / 注册' : '登录'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
