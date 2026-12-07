import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from '@tanstack/react-router'
import {
  ArrowRightIcon,
  CheckIcon,
  CoinsIcon,
  CornerDownLeftIcon,
  DicesIcon,
  ImagesIcon,
  LayersIcon,
  LogInIcon,
  MoonIcon,
  PersonStandingIcon,
  PlusIcon,
  SearchIcon,
  ShirtIcon,
  SparklesIcon,
  SunIcon,
  TerminalSquareIcon,
  Trash2Icon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { useTheme } from '@/components/theme/ThemeProvider'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playMechanicalSwitch, playTypewriterKey } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { CostumeItem, PortraitItem, PoseGroup } from '@/types/gallery'
import { COMMAND_PALETTE_OPEN_EVENT, NAV_ITEMS } from './nav'

interface PaletteCommand {
  id: string
  group: 'nav' | 'action' | 'pose' | 'costume' | 'portrait'
  label: string
  subtitle?: string
  keywords: string
  thumbUrl?: string
  thumbContain?: boolean
  badge?: string
  picked?: boolean
  icon?: ReactNode
  onSelect: () => void
}

const GROUP_LABELS: Record<PaletteCommand['group'], string> = {
  nav: '页面导航',
  action: '快捷指令',
  pose: '姿势库匹配',
  costume: '服装库匹配',
  portrait: '人像库匹配',
}

export function CommandPalette({ defaultOpen = false }: { defaultOpen?: boolean } = {}) {
  const [open, setOpen] = useState(defaultOpen)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [catalogLoaded, setCatalogLoaded] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const navigate = useNavigate()
  const pathname = useLocation({ select: (l) => l.pathname })
  const qc = useQueryClient()
  const { resolvedTheme, setTheme } = useTheme()

  const { user, recipe, poseDepthMode, allowRegistration } = useStudioShallow((s) => ({
    user: s.user,
    recipe: s.recipe,
    poseDepthMode: s.poseDepthMode,
    allowRegistration: s.platform.allowRegistration,
  }))
  const {
    openAuthModal,
    openAccountModal,
    clearRecipe,
    randomizeRecipe,
    setPoseDepthMode,
    togglePose,
    toggleCostume,
    togglePortrait,
  } = useStudioActions()

  const openRef = useRef(open)
  useEffect(() => {
    openRef.current = open
  }, [open])

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    openRef.current = nextOpen
    setOpen(nextOpen)
    setQuery('')
    setActiveIndex(0)
  }, [])

  // 监听全局快捷键 Cmd/Ctrl + K 与自定义打开事件
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        handleOpenChange(!openRef.current)
      }
    }
    const onOpen = () => {
      handleOpenChange(true)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, onOpen)
    }
  }, [handleOpenChange])

  // 打开时聚焦输入框；仅当用户实际输入搜索词时才按需加载三库约 4MB 静态数据，避免单纯按 Cmd+K 切路由触发大流量下载
  useEffect(() => {
    if (!open) return
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open])

  const hasSearchQuery = query.trim().length > 0
  useEffect(() => {
    if (!open || !hasSearchQuery) return
    void Promise.all([
      qc.ensureQueryData(posesQuery),
      qc.ensureQueryData(costumesQuery),
      qc.ensureQueryData(portraitsQuery),
    ])
      .then(() => setCatalogLoaded((n) => n + 1))
      .catch(() => {})
  }, [open, hasSearchQuery, qc])

  const closeAndRun = useCallback((fn: () => void) => {
    playMechanicalSwitch(1.06)
    setOpen(false)
    fn()
  }, [])

  const handleRandomRecipe = useCallback(async () => {
    setOpen(false)
    try {
      const [posesRes, costumes, portraits] = await Promise.all([
        qc.ensureQueryData(posesQuery),
        qc.ensureQueryData(costumesQuery),
        qc.ensureQueryData(portraitsQuery),
      ])
      randomizeRecipe({ poses: posesRes.items, costumes, portraits })
    } catch {
      toast.error('素材库加载失败，请稍后重试')
    }
  }, [qc, randomizeRecipe])

  const hasAnyRecipe = Boolean(
    recipe.pose || recipe.costume || recipe.portrait || (recipe.extraImages?.length ?? 0) > 0
  )

  const commands = useMemo<PaletteCommand[]>(() => {
    void catalogLoaded
    const q = query.trim().toLowerCase()
    const list: PaletteCommand[] = []

    // 1. 页面导航
    for (const item of NAV_ITEMS) {
      const isCurrent = item.to === '/' ? pathname === '/' : pathname.startsWith(item.to)
      list.push({
        id: `nav:${item.to}`,
        group: 'nav',
        label: item.title,
        subtitle: isCurrent ? '当前所在页面' : item.description,
        keywords: `${item.title} ${item.description} ${item.to} 导航 页面`,
        icon: <item.icon className="size-4" />,
        badge: isCurrent ? '当前' : undefined,
        onSelect: () => closeAndRun(() => void navigate({ to: item.to })),
      })
    }

    if (user?.role === 'admin') {
      list.push({
        id: 'nav:/admin',
        group: 'nav',
        label: '管理控制台',
        subtitle: '前往管理后台',
        keywords: 'admin 管理后台 控制台 运维',
        icon: <TerminalSquareIcon className="size-4" />,
        onSelect: () => closeAndRun(() => void navigate({ to: '/admin' })),
      })
    }

    // 2. 快捷指令
    list.push({
      id: 'action:toggle-theme',
      group: 'action',
      label: resolvedTheme === 'dark' ? '切换至浅色模式' : '切换至深色模式',
      subtitle: '切换浅色或深色界面外观',
      keywords: 'theme dark light 主题 浅色 深色 昼夜',
      icon:
        resolvedTheme === 'dark' ? (
          <SunIcon className="size-4 text-[#E5A918]" />
        ) : (
          <MoonIcon className="size-4" />
        ),
      onSelect: () =>
        closeAndRun(() => {
          setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
        }),
    })

    list.push({
      id: 'action:random-recipe',
      group: 'action',
      label: '随机抽取参考素材',
      subtitle: '随机挑选姿势、服装与人像参考',
      keywords: 'random 随机 抽卡 盲盒 参考 素材',
      icon: <DicesIcon className="size-4 text-[#E5A918]" />,
      onSelect: () => void handleRandomRecipe(),
    })

    if (hasAnyRecipe) {
      list.push({
        id: 'action:clear-recipe',
        group: 'action',
        label: '清空已选参考',
        subtitle: '移除已选的姿势、服装、人像与附图',
        keywords: 'clear 清空 重置 参考',
        icon: <Trash2Icon className="size-4 text-destructive" />,
        onSelect: () =>
          closeAndRun(() => {
            clearRecipe()
          }),
      })
    }

    list.push({
      id: 'action:toggle-depth',
      group: 'action',
      label: poseDepthMode ? '姿势默认显示原图' : '姿势默认显示深度图',
      subtitle: `当前姿势预览：${poseDepthMode ? '深度图' : '原图'}`,
      keywords: 'depth 深度图 姿势 原图',
      icon: <LayersIcon className="size-4 text-[#D9381E]" />,
      onSelect: () =>
        closeAndRun(() => {
          setPoseDepthMode(!poseDepthMode)
          toast.success(`已切换为${!poseDepthMode ? '深度图' : '原图'}预览`)
        }),
    })

    if (user) {
      list.push({
        id: 'action:account',
        group: 'action',
        label: '打开个人账户与积分流水',
        subtitle: `${user.displayName} · 当前余额 ${user.creditBalance.toLocaleString('zh-CN')} 积分`,
        keywords: 'account profile user 账户 积分 流水 密码',
        icon: <UserRoundIcon className="size-4" />,
        badge: `${user.creditBalance.toLocaleString('zh-CN')} 积分`,
        onSelect: () => closeAndRun(() => openAccountModal('overview')),
      })
      list.push({
        id: 'action:redeem',
        group: 'action',
        label: '积分兑换',
        subtitle: '输入兑换码为当前账号充值创作积分',
        keywords: 'redeem code credits 卡密 兑换 兑换码 充值 积分',
        icon: <CoinsIcon className="size-4 text-[#E5A918]" />,
        onSelect: () => closeAndRun(() => openAccountModal('redeem')),
      })
    } else {
      list.push({
        id: 'action:login',
        group: 'action',
        label: allowRegistration ? '登录 / 注册' : '登录',
        subtitle: '登录后解锁云端 AI 合成与跨设备作品存档',
        keywords: 'login register auth 登录 注册 账号',
        icon: <LogInIcon className="size-4" />,
        onSelect: () => closeAndRun(() => openAuthModal('login')),
      })
    }

    const baseFiltered = q
      ? list.filter(
          (cmd) =>
            cmd.label.toLowerCase().includes(q) ||
            (cmd.subtitle?.toLowerCase().includes(q) ?? false) ||
            cmd.keywords.toLowerCase().includes(q)
        )
      : list

    // 3. 当用户输入关键词时，突出画廊搜图并实时跨库检索姿势、服装与人像
    if (q.length >= 1) {
      const trimmedQuery = query.trim()
      baseFiltered.unshift({
        id: 'action:search-gallery',
        group: 'action',
        label: `在画廊搜索「${trimmedQuery}」`,
        subtitle: '前往画廊查看匹配作品与同款画面描述',
        keywords: `gallery 画廊 搜索 ${q}`,
        icon: <ImagesIcon className="size-4 text-[#D9381E]" />,
        badge: '搜画廊',
        onSelect: () =>
          closeAndRun(() => void navigate({ to: '/gallery', search: { q: trimmedQuery } })),
      })

      const posesData = qc.getQueryData(posesQuery.queryKey) as
        | { groups: PoseGroup[] }
        | undefined
      const costumesData = qc.getQueryData(costumesQuery.queryKey) as CostumeItem[] | undefined
      const portraitsData = qc.getQueryData(portraitsQuery.queryKey) as PortraitItem[] | undefined

      if (posesData?.groups) {
        const poseMatches: PoseGroup[] = []
        for (const g of posesData.groups) {
          const item = g.order[0]
          if (!item) continue
          const hay = (item.检索 || `${g.name} ${g.category} ${g.system} ${item.id}`).toLowerCase()
          if (hay.includes(q)) {
            poseMatches.push(g)
            if (poseMatches.length >= 4) break
          }
        }
        for (const g of poseMatches) {
          const item = g.order[0]
          const useDepth = hasPoseDepthMap(item) ? poseDepthMode : false
          const picked = recipe.pose?.id === item.id
          baseFiltered.push({
            id: `pose:${g.key}`,
            group: 'pose',
            label: g.name,
            subtitle: `${g.category} · ${item.角度 || g.system}`,
            keywords: g.name,
            thumbUrl: referenceImageUrl(poseThumbPath(item, useDepth)),
            thumbContain: true,
            picked,
            badge: picked ? '已选入' : '选用参考',
            icon: <PersonStandingIcon className="size-4 text-[#D9381E]" />,
            onSelect: () => {
              togglePose({ ...item, useDepth })
              setOpen(false)
            },
          })
        }
      }

      if (costumesData) {
        const costumeMatches: CostumeItem[] = []
        for (const c of costumesData) {
          const hay = (c.检索 || `${c.服装名称} ${c.分类} ${c.一级分类} ${(c.标签 || []).join(' ')}`).toLowerCase()
          if (hay.includes(q)) {
            costumeMatches.push(c)
            if (costumeMatches.length >= 4) break
          }
        }
        for (const c of costumeMatches) {
          const picked = recipe.costume?.id === c.id
          baseFiltered.push({
            id: `costume:${c.id}`,
            group: 'costume',
            label: c.服装名称,
            subtitle: `${c.一级分类} · ${c.分类}`,
            keywords: c.服装名称,
            thumbUrl: referenceImageUrl(c.缩略图),
            thumbContain: isContainCostumeSource(c.source),
            picked,
            badge: picked ? '已选入' : '选用参考',
            icon: <ShirtIcon className="size-4 text-[#19857B]" />,
            onSelect: () => {
              toggleCostume(c)
              setOpen(false)
            },
          })
        }
      }

      if (portraitsData) {
        const portraitMatches: PortraitItem[] = []
        for (const p of portraitsData) {
          const hay = (p.检索 || `${p.发型名称} ${p.标题} ${p.分区} ${p.发长}`).toLowerCase()
          if (hay.includes(q)) {
            portraitMatches.push(p)
            if (portraitMatches.length >= 4) break
          }
        }
        for (const p of portraitMatches) {
          const picked = recipe.portrait?.id === p.id
          baseFiltered.push({
            id: `portrait:${p.id}`,
            group: 'portrait',
            label: p.标题 || p.发型名称,
            subtitle: `${p.分区} · ${p.发长}`,
            keywords: p.标题 || p.发型名称,
            thumbUrl: referenceImageUrl(p.缩略图),
            picked,
            badge: picked ? '已选入' : '选用参考',
            icon: <UserRoundIcon className="size-4 text-[#E5A918]" />,
            onSelect: () => {
              togglePortrait(p)
              setOpen(false)
            },
          })
        }
      }
    }

    return baseFiltered
  }, [
    allowRegistration,
    catalogLoaded,
    clearRecipe,
    closeAndRun,
    handleRandomRecipe,
    hasAnyRecipe,
    navigate,
    openAccountModal,
    openAuthModal,
    pathname,
    poseDepthMode,
    qc,
    query,
    recipe.costume?.id,
    recipe.pose?.id,
    recipe.portrait?.id,
    resolvedTheme,
    setPoseDepthMode,
    setTheme,
    toggleCostume,
    togglePortrait,
    togglePose,
    user,
  ])

  const safeActiveIndex = commands.length > 0 ? Math.min(activeIndex, commands.length - 1) : 0

  useEffect(() => {
    const container = listRef.current
    if (!container) return
    const activeEl = container.querySelector<HTMLElement>(`[data-cmd-idx="${safeActiveIndex}"]`)
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [safeActiveIndex])

  const { grouped, flatCommands } = useMemo(() => {
    const groups: Array<{ group: PaletteCommand['group']; items: Array<{ cmd: PaletteCommand; index: number }> }> = []
    const map = new Map<PaletteCommand['group'], PaletteCommand[]>()
    for (const cmd of commands) {
      let arr = map.get(cmd.group)
      if (!arr) {
        arr = []
        map.set(cmd.group, arr)
      }
      arr.push(cmd)
    }
    const flat: PaletteCommand[] = []
    for (const [group, list] of map.entries()) {
      const items = list.map((cmd) => {
        const index = flat.length
        flat.push(cmd)
        return { cmd, index }
      })
      groups.push({ group, items })
    }
    return { grouped: groups, flatCommands: flat }
  }, [commands])

  const isSearchFilterRoute =
    pathname.startsWith('/gallery') ||
    pathname.startsWith('/poses') ||
    pathname.startsWith('/costumes') ||
    pathname.startsWith('/portraits')
  const isStudioRoute = pathname.startsWith('/studio')
  const trimmedQuery = query.trim()
  const galleryExploreSections = grouped.filter(
    (s) => s.group === 'pose' || s.group === 'costume' || s.group === 'portrait'
  )

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        instant
        showCloseButton={false}
        aria-describedby={undefined}
        overlayClassName="bg-black/45"
        className="atelier-glass top-[13%] max-w-[620px] translate-y-0 gap-0 overflow-hidden rounded-[22px] border border-border bg-popover p-0 text-popover-foreground shadow-2xl"
      >
        <span
          aria-hidden="true"
          className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
        />
        <DialogTitle className="sr-only">全局快捷指令与跨库检索面板</DialogTitle>

        {/* 顶部检索输入槽 */}
        <div className="flex items-center gap-3 border-b border-border/80 px-4 py-3.5">
          <SearchIcon className="size-4 shrink-0 text-[#B88300] dark:text-[#E5A918]" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="检索页面、指令或姿势/服装/人像参考"
            aria-expanded={open}
            aria-autocomplete="list"
            aria-controls="global-command-listbox"
            aria-activedescendant={commands.length > 0 ? `cmd-opt-${safeActiveIndex}` : undefined}
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                if (commands.length > 0) {
                  playTypewriterKey()
                  setActiveIndex((prev) => (prev + 1) % commands.length)
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                if (commands.length > 0) {
                  playTypewriterKey()
                  setActiveIndex((prev) => (prev - 1 + commands.length) % commands.length)
                }
              } else if (e.key === 'Enter') {
                e.preventDefault()
                flatCommands[safeActiveIndex]?.onSelect()
              }
            }}
            placeholder="输入页面、指令，或直接搜索画廊、姿势 / 服装 / 人像…"
            className="w-full bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
          />
          {query && (
            <button
              type="button"
              aria-label="清空输入"
              onClick={() => {
                playMechanicalSwitch(0.92)
                setQuery('')
                setActiveIndex(0)
                inputRef.current?.focus()
              }}
              className="relative inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground before:absolute before:-inset-2 before:content-[''] hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
          <kbd className="hidden shrink-0 rounded-md border border-border bg-secondary px-2 py-0.5 font-mono text-xs text-muted-foreground sm:inline-block">
            ESC
          </kbd>
          <button
            type="button"
            onClick={() => handleOpenChange(false)}
            className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground sm:hidden"
          >
            关闭
          </button>
        </div>

        {/* 指令与跨库匹配列表 */}
        <div
          id="global-command-listbox"
          role="listbox"
          aria-label="指令与跨库检索结果"
          ref={listRef}
          className="max-h-[min(62dvh,460px)] overscroll-contain overflow-y-auto p-2"
        >
          {commands.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <SparklesIcon className="size-5 text-[#B88300]/75 dark:text-[#E5A918]/75" />
              <div className="text-xs font-medium text-foreground">未找到与「{query}」匹配的页面或参考图</div>
              <div className="text-xs text-muted-foreground">试试换个动作、服装品类或发型关键词</div>
            </div>
          ) : (
            <div className="space-y-2">
              {grouped.map((section) => (
                <div
                  key={section.group}
                  role="group"
                  aria-labelledby={`cmd-group-${section.group}`}
                >
                  <div
                    id={`cmd-group-${section.group}`}
                    role="presentation"
                    className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground"
                  >
                    {GROUP_LABELS[section.group]}
                  </div>
                  <div className="space-y-0.5">
                    {section.items.map(({ cmd, index }) => {
                      const active = index === safeActiveIndex
                      return (
                        <button
                          key={cmd.id}
                          id={`cmd-opt-${index}`}
                          role="option"
                          aria-selected={active}
                          type="button"
                          data-cmd-idx={index}
                          onMouseEnter={() => setActiveIndex(index)}
                          onClick={cmd.onSelect}
                          className={cn(
                            'relative flex w-full cursor-pointer items-center gap-3 overflow-hidden rounded-xl px-3 py-2 text-left transition-colors',
                            active ? 'text-foreground' : 'text-foreground/80 hover:text-foreground'
                          )}
                        >
                          {active && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 rounded-xl border border-[#E5A918]/40 bg-secondary/85"
                            />
                          )}

                          <div className="relative z-10 flex shrink-0 items-center justify-center">
                            {cmd.thumbUrl ? (
                              <img
                                src={cmd.thumbUrl}
                                alt={cmd.label}
                                className={cn(
                                  'h-10 w-8 rounded-lg border border-border bg-secondary',
                                  cmd.thumbContain ? 'bg-white object-contain p-0.5' : 'object-cover object-top'
                                )}
                              />
                            ) : (
                              <div className={cn(
                                'flex size-8 items-center justify-center rounded-lg border',
                                active
                                  ? 'border-[#E5A918]/45 bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                                  : 'border-border/80 bg-secondary/60 text-muted-foreground'
                              )}>
                                {cmd.icon}
                              </div>
                            )}
                          </div>

                          <div className="relative z-10 min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold sm:text-sm">
                                {cmd.label}
                              </span>
                            </div>
                            {cmd.subtitle && (
                              <div className="truncate text-xs text-muted-foreground">
                                {cmd.subtitle}
                              </div>
                            )}
                          </div>

                          <div className="relative z-10 flex shrink-0 items-center gap-1.5">
                            {cmd.badge && (
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
                                  cmd.picked
                                    ? 'border-[#19857B]/45 bg-[#19857B]/15 text-[#116E65] dark:text-[#5EEAD4]'
                                    : 'border-border bg-secondary text-muted-foreground'
                                )}
                              >
                                {cmd.thumbUrl &&
                                  (cmd.picked ? (
                                    <CheckIcon className="size-3" />
                                  ) : (
                                    <PlusIcon className="size-3" />
                                  ))}
                                <span>{cmd.badge}</span>
                              </span>
                            )}
                            {active && (
                              <CornerDownLeftIcon className="size-3.5 text-[#855B00] dark:text-[#E5A918]" />
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 在图库查看全部（置于 listbox 之外保证 ARIA 语义合法；灵感画廊已置顶在列表首项不重复） */}
        {trimmedQuery.length >= 1 && galleryExploreSections.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border/75 bg-secondary/30 px-4 py-2 text-xs">
            <span className="text-muted-foreground">在图库查看全部：</span>
            {galleryExploreSections.map((section) => {
              const to =
                section.group === 'pose'
                  ? '/poses'
                  : section.group === 'costume'
                    ? '/costumes'
                    : '/portraits'
              const label =
                section.group === 'pose'
                  ? '姿势库'
                  : section.group === 'costume'
                    ? '服装库'
                    : '人像库'
              return (
                <button
                  key={section.group}
                  type="button"
                  onClick={() =>
                    closeAndRun(() => void navigate({ to, search: { q: trimmedQuery } }))
                  }
                  className="inline-flex cursor-pointer items-center gap-0.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-semibold text-[#855B00] transition-colors hover:border-[#E5A918]/50 hover:underline dark:text-[#F5C443]"
                >
                  <span>{label}</span>
                  <ArrowRightIcon className="size-3" />
                </button>
              )
            })}
          </div>
        )}

        {/* 底部快捷键图例 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 bg-secondary/45 px-4 py-2.5 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">↑↓</kbd>
              <span>选择</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">↵</kbd>
              <span>执行</span>
            </span>
            {isSearchFilterRoute && (
              <>
                <span className="hidden items-center gap-1.5 sm:inline-flex">
                  <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">/</kbd>
                  <span>搜图</span>
                </span>
                <span className="hidden items-center gap-1.5 sm:inline-flex">
                  <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">F</kbd>
                  <span>筛选</span>
                </span>
              </>
            )}
            {isStudioRoute && (
              <span className="hidden items-center gap-1.5 md:inline-flex">
                <kbd className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-xs text-foreground">
                  {formatShortcut('↵')}
                </kbd>
                <span>创作台生图</span>
              </span>
            )}
          </div>
          <span className="font-mono text-[#855B00] dark:text-[#F5C443]">
            CASTDECK · {formatShortcut('K')}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
