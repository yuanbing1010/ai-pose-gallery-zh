import { Link, useLocation } from '@tanstack/react-router'
import {
  ChevronDownIcon,
  CoinsIcon,
  DicesIcon,
  HelpCircleIcon,
  ImagesIcon,
  LayersIcon,
  LayoutGridIcon,
  LogInIcon,
  MenuIcon,
  PersonStandingIcon,
  ScissorsIcon,
  ShirtIcon,
  TerminalSquareIcon,
  UserRoundIcon,
  WandSparklesIcon,
} from 'lucide-react'
import { useRef, useState, type MouseEvent } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { useTheme } from '@/components/theme/ThemeProvider'
import { BrandMark } from '@/components/common/BrandMark'
import {
  AnimatedArrowUpRightIcon,
  AnimatedMoonIcon,
  AnimatedSearchIcon,
  AnimatedSunIcon,
  type AnimatedIconHandle,
} from '@/components/motion/AnimatedLucideIcons'
import { KineticRollText, ViewfinderCorners } from '@/components/motion/SignatureBlocks'
import { MagneticControl } from '@/components/motion/TactileMotion'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { openGlobalCommandPalette } from './nav'

const REFERENCE_ATLAS_ITEMS = [
  { to: '/poses' as const, title: '姿势库', desc: '1,600+ 多角度姿势与深度参考', icon: PersonStandingIcon },
  { to: '/costumes' as const, title: '服装库', desc: '写实、二次元与历代服装参考', icon: ShirtIcon },
  { to: '/portraits' as const, title: '人像库', desc: '多风格发型与人像光影参考', icon: UserRoundIcon },
  { to: '/extract' as const, title: '灵感拆图', desc: '从本地、画廊或作品集选图，拆出姿势、服装、人像与场景', icon: ScissorsIcon },
  { to: '/blindbox' as const, title: '盲盒抽卡', desc: '手撕烫金箔袋随机开出整套参考', icon: DicesIcon },
]

export function ShowcaseNavbar() {
  const pathname = useLocation({ select: (l) => l.pathname })
  const { user, allowRegistration, selectedCount, hasRunningJob } = useStudioShallow((s) => ({
    user: s.user,
    allowRegistration: s.platform.allowRegistration,
    selectedCount:
      (s.recipe.portrait ? 1 : 0) + (s.recipe.costume ? 1 : 0) + (s.recipe.pose ? 1 : 0),
    hasRunningJob:
      s.isSubmitting ||
      s.history.some((item) => item.status === 'processing' || item.status === 'queued'),
  }))
  const { openAuthModal, openAccountModal } = useStudioActions()
  const { resolvedTheme, setTheme } = useTheme()
  const prefersReduced = useReducedMotion()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [avatarErrorUrl, setAvatarErrorUrl] = useState<string | null>(null)
  const searchIconRef = useRef<AnimatedIconHandle | null>(null)
  const themeIconRef = useRef<AnimatedIconHandle | null>(null)
  const ctaArrowRef = useRef<AnimatedIconHandle | null>(null)
  const showAvatar = Boolean(user?.avatarUrl && avatarErrorUrl !== user.avatarUrl)

  const isStudio = pathname.startsWith('/studio')
  const isGallery = pathname.startsWith('/gallery')
  const isCanvas = pathname.startsWith('/canvas')
  // 页面本身已有主创作 CTA（首页、三大图库配方坞、盲盒、画廊、画布）时，顶栏主按钮降级为次级轮廓胶囊，严守单屏唯一朱砂红铁律
  const hasPagePrimaryCta =
    pathname === '/' ||
    pathname.startsWith('/poses') ||
    pathname.startsWith('/costumes') ||
    pathname.startsWith('/portraits') ||
    isGallery ||
    pathname.startsWith('/blindbox') ||
    pathname.startsWith('/extract') ||
    isCanvas
  const isDark = resolvedTheme === 'dark'
  const activeReference = REFERENCE_ATLAS_ITEMS.find((item) => pathname.startsWith(item.to))
  const isReferenceGroupActive = Boolean(activeReference)

  const handleToggleTheme = (e: MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    setTheme(isDark ? 'light' : 'dark', {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
  }

  return (
    <header className="sticky top-0 z-40 w-full px-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-1 sm:px-5 lg:px-7">
      <div
        data-frosted-surface
        className="atelier-nav-pill mx-auto grid h-13 w-full max-w-[1420px] grid-cols-[auto_1fr] items-center gap-2 rounded-full px-3 sm:h-14 sm:gap-3 sm:px-5 lg:grid-cols-[1fr_auto_1fr] lg:px-6"
      >
        {/* 左区：汉堡抽屉 + 品牌字标（<640px 仅留图标避免 390px 碰撞） */}
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <button
                type="button"
                aria-label="打开导航菜单"
                className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-black/[0.05] active:scale-[0.95] lg:hidden dark:hover:bg-white/[0.08]"
              >
                <MenuIcon className="size-5" />
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-72 flex-col border-r border-border bg-background pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground">
              <SheetHeader className="shrink-0">
                <SheetTitle className="flex items-center gap-2.5 text-left">
                  <BrandMark />
                  <span className="flex flex-col gap-0.5 leading-none">
                    <span className="font-mono text-sm font-bold tracking-tight">
                      CASTDECK<span className="text-[#D9381E]">.</span>
                    </span>
                    <span className="text-xs font-medium text-muted-foreground">
                      AI 视觉创作与参考工作台
                    </span>
                  </span>
                </SheetTitle>
              </SheetHeader>
              <nav className="mt-5 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-2">
                <Link
                  to="/"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                    pathname === '/' ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                  )}
                >
                  <WandSparklesIcon className="size-4" />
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
                  <span>灵感画廊</span>
                </Link>
                <Link
                  to="/studio"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    isStudio ? 'bg-[#C42F16] text-white' : 'text-foreground hover:bg-muted/70'
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <LayersIcon className="size-4" />
                    <span>创作台</span>
                  </span>
                  {selectedCount > 0 && (
                    <span className="rounded-full bg-[#C42F16] px-2 py-0.5 font-mono text-xs font-semibold text-white">
                      {selectedCount}/3
                    </span>
                  )}
                </Link>
                <Link
                  to="/canvas"
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
                    isCanvas ? 'bg-foreground text-background' : 'text-foreground hover:bg-muted/70'
                  )}
                >
                  <LayoutGridIcon className="size-4" />
                  <span>无限画布</span>
                </Link>
                <div className="my-1.5 border-t border-border/80" />
                <div className="px-3.5 pt-1 pb-0.5 text-xs font-medium text-muted-foreground">
                  实体参考图鉴
                </div>
                {REFERENCE_ATLAS_ITEMS.map((item) => {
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
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false)
                    setGuideOpen(true)
                  }}
                  className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                >
                  <HelpCircleIcon className="size-4 text-muted-foreground" />
                  <span>使用指南与积分规则</span>
                </button>
                {user ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileOpen(false)
                        openAccountModal('overview')
                      }}
                      className="flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-semibold transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
                    >
                      <span className="truncate">{user.displayName}</span>
                      <span className="font-mono tabular-nums text-[#7A5200] dark:text-[#E5A918]">
                        {user.creditBalance} 积分
                      </span>
                    </button>
                    {user.role === 'admin' && (
                      <Link
                        to="/admin"
                        onClick={() => setMobileOpen(false)}
                        className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs font-semibold text-foreground transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-muted active:scale-[0.97]"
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
                    className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-3.5 py-2.5 text-xs font-semibold text-primary-foreground transition-[transform,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]"
                  >
                    <LogInIcon className="size-3.5" />
                    <span>{allowRegistration ? '登录 / 注册' : '登录账号'}</span>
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
            <span className="hidden items-baseline gap-0.5 font-mono text-sm font-bold tracking-[0.06em] whitespace-nowrap text-foreground sm:flex">
              <span>CASTDECK</span>
              <span aria-hidden="true" className="text-base leading-none text-[#D9381E]">
                .
              </span>
            </span>
          </Link>
        </div>

        {/* 中区：纯粹暗房凹槽导航轨 + 暖白/金箔键帽指示器 */}
        <nav
          aria-label="主导航"
          className="hidden items-center justify-center gap-0.5 rounded-full bg-black/[0.045] p-1 ring-1 ring-black/[0.06] lg:flex dark:bg-white/[0.05] dark:ring-white/[0.08]"
        >
          <Link
            to="/gallery"
            onClick={() => playBrassDialTick()}
            className={cn(
              'relative inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-sm whitespace-nowrap transition-colors',
              isGallery ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {isGallery && (
              <motion.span
                layoutId="navbar-active-keycap"
                transition={MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
              />
            )}
            {isGallery && (
              <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
            )}
            <span className="relative z-10">灵感画廊</span>
          </Link>

          <Link
            to="/studio"
            onClick={() => playBrassDialTick()}
            className={cn(
              'relative inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-sm whitespace-nowrap transition-colors',
              isStudio ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {isStudio && (
              <motion.span
                layoutId="navbar-active-keycap"
                transition={MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
              />
            )}
            {isStudio && (
              <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
            )}
            <span className="relative z-10">创作台</span>
            {selectedCount > 0 && (
              <span className="relative z-10 font-mono text-xs font-bold text-[#C42F16] dark:text-[#F5C443]">
                ({selectedCount})
              </span>
            )}
          </Link>

          <Link
            to="/canvas"
            onClick={() => playBrassDialTick()}
            className={cn(
              'relative inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-sm whitespace-nowrap transition-colors',
              isCanvas ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
            )}
          >
            {isCanvas && (
              <motion.span
                layoutId="navbar-active-keycap"
                transition={MOTION_SPRING_CRISP}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
              />
            )}
            {isCanvas && (
              <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
            )}
            <span className="relative z-10">无限画布</span>
          </Link>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                onClick={() => playBrassDialTick()}
                className={cn(
                  'relative inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-4 text-sm whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isReferenceGroupActive ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {isReferenceGroupActive && (
                  <motion.span
                    layoutId="navbar-active-keycap"
                    transition={MOTION_SPRING_CRISP}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-full bg-white shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-[#E5A918]/25"
                  />
                )}
                {isReferenceGroupActive && (
                  <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                )}
                <span className="relative z-10">{activeReference ? activeReference.title : '参考图鉴'}</span>
                <ChevronDownIcon className="relative z-10 size-3.5 opacity-60" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="center"
              sideOffset={8}
              className="w-64 rounded-2xl border border-border/90 bg-popover/96 p-1.5 shadow-xl backdrop-blur-xl"
            >
              {REFERENCE_ATLAS_ITEMS.map((item) => {
                const Icon = item.icon
                const isCurrent = pathname.startsWith(item.to)
                return (
                  <DropdownMenuItem key={item.to} asChild className="cursor-pointer rounded-xl p-0">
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
                        <div className="text-xs font-semibold">{item.title}</div>
                        <div className="text-xs text-muted-foreground">{item.desc}</div>
                      </div>
                    </Link>
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>

        {/* 右区：磁吸快捷搜索 + 弹簧昼夜切换 + 账户 + 唯一主行动按钮 */}
        <div className="flex shrink-0 items-center justify-end gap-1 sm:gap-2">
          <MagneticControl foley="tick" maxOffset={3.5}>
            <button
              type="button"
              onClick={openGlobalCommandPalette}
              onPointerEnter={() => searchIconRef.current?.startAnimation()}
              onPointerLeave={() => searchIconRef.current?.stopAnimation()}
              aria-label="全局快捷搜索 (⌘K)"
              title="全局快捷搜索 (⌘K / Ctrl+K)"
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/75 bg-card/85 text-xs text-foreground/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] transition-[border-color,color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:text-foreground sm:h-9 sm:w-auto sm:px-2.5 dark:shadow-none"
            >
              <AnimatedSearchIcon ref={searchIconRef} className="size-4 sm:size-3.5" size={14} />
              <kbd className="hidden font-mono text-xs text-foreground/80 xl:inline">⌘K</kbd>
            </button>
          </MagneticControl>

          <button
            type="button"
            aria-label="使用指南与积分规则"
            title="使用指南与积分规则"
            onClick={() => setGuideOpen(true)}
            className="hidden size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-border/75 hover:bg-card/75 hover:text-foreground active:scale-[0.97] sm:inline-flex"
          >
            <HelpCircleIcon className="size-4" />
          </button>

          <MagneticControl foley="tick" maxOffset={3.5}>
            <button
              type="button"
              aria-label={isDark ? '切换到和纸日间模式' : '切换到暖黑暗房模式'}
              title={isDark ? '切换到和纸日间模式' : '切换到暖黑暗房模式'}
              onClick={handleToggleTheme}
              onPointerEnter={() => themeIconRef.current?.startAnimation()}
              onPointerLeave={() => themeIconRef.current?.stopAnimation()}
              className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-border/75 hover:bg-card/75 hover:text-foreground sm:size-9"
            >
              {isDark ? (
                <AnimatedSunIcon ref={themeIconRef} className="size-4 text-[#E5A918]" size={16} />
              ) : (
                <AnimatedMoonIcon ref={themeIconRef} className="size-4" size={16} />
              )}
            </button>
          </MagneticControl>

          {user?.role === 'admin' && (
            <Link
              to="/admin"
              title="管理控制台"
              aria-label="管理控制台"
              className="hidden size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-card/75 hover:text-foreground sm:inline-flex"
            >
              <TerminalSquareIcon className="size-4" />
            </Link>
          )}

          {user ? (
            <button
              type="button"
              onClick={() => openAccountModal('overview')}
              title="个人账户与积分"
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/90 pr-2.5 pl-1.5 text-xs font-medium text-foreground transition-[transform,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 active:scale-[0.97] sm:h-9 sm:gap-2 sm:pr-3"
            >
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
              <span className="hidden max-w-[78px] truncate font-semibold md:inline">
                {user.displayName}
              </span>
              <span className="inline-flex items-center gap-1 font-mono font-bold tabular-nums text-[#7A5200] dark:text-[#E5A918]">
                <CoinsIcon className="size-3.5" />
                <span>{user.creditBalance}</span>
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center rounded-full border border-border/80 bg-card/90 px-3.5 text-xs font-semibold whitespace-nowrap text-foreground transition-[transform,border-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 active:scale-[0.97] sm:h-9"
            >
              <span>登录</span>
            </button>
          )}

          {/* 主行动按钮：暗房取景器精密切角行动键 + 磁吸跟手 + 双层滚字与弹簧箭标 */}
          {!isStudio && (
            <MagneticControl foley="switch" maxOffset={4}>
              <motion.div
                whileHover={prefersReduced ? undefined : 'hover'}
                whileTap={prefersReduced ? undefined : 'tap'}
                initial="rest"
                className="inline-flex"
              >
                <Link
                  to="/studio"
                  onPointerEnter={() => ctaArrowRef.current?.startAnimation()}
                  onPointerLeave={() => ctaArrowRef.current?.stopAnimation()}
                  className={cn(
                    'ed-viewfinder-clip group relative inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap select-none [-webkit-touch-callout:none] transition-[opacity,background-color] duration-150 ease-[var(--ease-out)] sm:h-9 sm:gap-2 sm:px-4.5',
                    hasPagePrimaryCta && !hasRunningJob
                      ? 'bg-[#efece5] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.75),inset_0_0_0_1px_rgba(20,18,14,0.12)] hover:bg-[#e6e1d6] dark:bg-[#22211e] dark:text-[#fafafa] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_0_0_1px_rgba(255,255,255,0.14)] dark:hover:bg-[#2c2a26]'
                      : 'skin-accent-btn'
                  )}
                >
                  <ViewfinderCorners
                    tone={hasPagePrimaryCta && !hasRunningJob ? 'paper' : 'vermilion'}
                  />
                  {hasRunningJob ? (
                    <>
                      <span aria-hidden="true" className="relative z-10 size-1.5 shrink-0 animate-pulse rounded-full bg-[#FDE68A] motion-reduce:animate-none" />
                      <span className="relative z-10">绘制中</span>
                    </>
                  ) : (
                    <>
                      <span className="relative z-10 sm:hidden">去创作</span>
                      <KineticRollText
                        text={selectedCount > 0 ? `去合成 (${selectedCount})` : '立即创作'}
                        className="relative z-10 hidden sm:inline-flex"
                      />
                    </>
                  )}
                  <AnimatedArrowUpRightIcon
                    ref={ctaArrowRef}
                    className="relative z-10 size-3.5 shrink-0"
                    size={14}
                  />
                </Link>
              </motion.div>
            </MagneticControl>
          )}
        </div>
      </div>

      <Dialog open={guideOpen} onOpenChange={setGuideOpen}>
        <DialogContent className="max-w-lg rounded-[22px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <HelpCircleIcon className="size-4 text-[#C42F16] dark:text-[#FF7A63]" />
              <span>CASTDECK 快速使用指南</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              3 分钟上手自由创作、灵感画廊同款、参考控图、无限画布与积分保障机制。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[65dvh] space-y-3 overflow-y-auto overscroll-contain pr-1 text-xs leading-relaxed">
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
              <div className="font-bold text-foreground">1. 自由创作与参考转绘</div>
              <p className="mt-1 text-muted-foreground">
                进入「创作台」即可直接输入中/英文描述文生图，拖入或 <kbd className="rounded border border-border bg-card px-1 font-mono">Ctrl+V</kbd> 粘贴图片自动切入参考转绘，还可从「灵感画廊」一键复用提示词或带原图做同款。
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
              <div className="font-bold text-foreground">2. 精准控图：实体参考图鉴与参考合图</div>
              <p className="mt-1 text-muted-foreground">
                需要稳定控制肢体、穿搭或人物氛围时，可在「参考图鉴」任选 1–3 张动作（含 3D 白模与深度骨骼图）、服装、人像素材，或去「盲盒抽卡」手撕随机组合，在创作台切至「参考合图」生成。
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
              <div className="font-bold text-foreground">3. 无限画布与画风控制</div>
              <p className="mt-1 text-muted-foreground">
                在「无限画布」中可自由拖拽参考节点连线编排并同屏对比多组变体；选用画风后可独立控制是否锁定外貌与姿势，遇构图限制可开启「图转文」兜底。
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
              <div className="font-bold text-foreground">4. 积分扣费与失败自动全额退还</div>
              <p className="mt-1 text-muted-foreground">
                单次生图消耗明确标注在主生成按钮上；排队中可随时点击「取消排队」退还积分，生成失败或超时系统会自动全额退回账户（可在右上角账户 → 积分流水中核查）。
              </p>
            </div>
            <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
              <div className="font-bold text-foreground">5. 全站快捷键</div>
              <p className="mt-1 text-muted-foreground">
                全站按 <kbd className="rounded border border-border bg-card px-1 font-mono">⌘K</kbd>（Windows 为 <kbd className="rounded border border-border bg-card px-1 font-mono">Ctrl+K</kbd>）随时跨库检索跳转；图库与画廊页按 <kbd className="rounded border border-border bg-card px-1 font-mono">/</kbd> 聚焦搜索、<kbd className="rounded border border-border bg-card px-1 font-mono">F</kbd> 打开筛选。
              </p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  )
}
