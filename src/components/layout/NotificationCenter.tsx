import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ActivityIcon,
  ArrowUpRightIcon,
  BellIcon,
  CheckCheckIcon,
  LoaderCircleIcon,
  MegaphoneIcon,
  MessageSquarePlusIcon,
  PinIcon,
  RotateCcwIcon,
  SendIcon,
  SparklesIcon,
} from 'lucide-react'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
  fetchMyFeedbackApi,
  fetchNotificationsApi,
  markAllNotificationsReadApi,
  markNotificationReadApi,
  submitFeedbackApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type {
  FeedbackCategory,
  NotificationItemDTO,
  NotificationKind,
  UserFeedbackDTO,
} from '@/types/gallery'

type NoticeFilter = 'all' | 'interaction' | 'system_update' | 'service_notice' | 'feedback_reply'

const INTERACTION_KINDS = new Set<NotificationKind>([
  'gallery_approved',
  'gallery_rejected',
  'gallery_like',
  'gallery_comment',
  'gallery_remix',
])

const FILTER_TABS: Array<{ id: NoticeFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'interaction', label: '画廊互动' },
  { id: 'system_update', label: '系统更新' },
  { id: 'service_notice', label: '服务公告' },
  { id: 'feedback_reply', label: '反馈回复' },
]

function kindMeta(kind: NotificationKind) {
  if (kind === 'gallery_approved') {
    return {
      label: '过审激励',
      pill: 'border-[#116E65]/40 bg-[#116E65]/12 text-[#116E65] dark:text-[#4FD1C5]',
    }
  }
  if (kind === 'gallery_rejected') {
    return {
      label: '审核提醒',
      pill: 'border-destructive/35 bg-destructive/10 text-destructive',
    }
  }
  if (kind === 'gallery_remix') {
    return {
      label: '同款激励',
      pill: 'border-[#E5A918]/45 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F5C443]',
    }
  }
  if (kind === 'gallery_like') {
    return {
      label: '获赞',
      pill: 'border-[#D9381E]/35 bg-[#D9381E]/10 text-[#C42F16] dark:text-[#FF8A75]',
    }
  }
  if (kind === 'gallery_comment') {
    return {
      label: '新评论',
      pill: 'border-border bg-secondary text-foreground',
    }
  }
  if (kind === 'service_notice') {
    return {
      label: '服务公告',
      pill: 'border-[#E5A918]/40 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]',
    }
  }
  if (kind === 'feedback_reply') {
    return {
      label: '反馈回复',
      pill: 'border-[#116E65]/35 bg-[#116E65]/12 text-[#116E65] dark:text-[#4FD1C5]',
    }
  }
  return {
    label: '系统更新',
    pill: 'border-border bg-secondary text-foreground',
  }
}

function formatNoticeTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function NotificationCenter({
  defaultOpen = false,
  defaultOpenFeedback = false,
  initialUnreadCount = 0,
}: {
  defaultOpen?: boolean
  defaultOpenFeedback?: boolean
  initialUnreadCount?: number
} = {}) {
  const navigate = useNavigate()
  const {
    user,
    bootstrapLoaded,
    maintenanceMode,
    maintenanceMessage,
    feedbackRewardCredits,
    feedbackDailyLimit,
  } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
    maintenanceMode: Boolean(s.platform.maintenanceMode),
    maintenanceMessage: s.platform.maintenanceMessage || '',
    feedbackRewardCredits: s.platform.feedbackRewardCredits ?? 20,
    feedbackDailyLimit: s.platform.feedbackDailyLimit ?? 1,
  }))
  const { openAuthModal, refreshBootstrap } = useStudioActions()

  const [drawerOpen, setDrawerOpen] = useState(defaultOpen)
  const [filter, setFilter] = useState<NoticeFilter>('all')
  const [items, setItems] = useState<NotificationItemDTO[]>([])
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [markingAll, setMarkingAll] = useState(false)

  const [feedbackOpen, setFeedbackOpen] = useState(defaultOpenFeedback)
  const [feedbackView, setFeedbackView] = useState<'list' | 'form'>(
    defaultOpenFeedback ? 'form' : 'list'
  )
  const [myFeedback, setMyFeedback] = useState<UserFeedbackDTO[]>([])
  const [loadingFeedback, setLoadingFeedback] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('feature')
  const [fbTitle, setFbTitle] = useState('')
  const [fbContent, setFbContent] = useState('')
  const [submittingFb, setSubmittingFb] = useState(false)

  const activeUserId = user?.id ?? null
  const notifyReqIdRef = useRef(0)
  const feedbackReqIdRef = useRef(0)
  const [prevNotifyUserId, setPrevNotifyUserId] = useState<string | null>(activeUserId)
  if (activeUserId !== prevNotifyUserId) {
    setPrevNotifyUserId(activeUserId)
    setDrawerOpen(false)
    setItems([])
    setUnreadCount(0)
    setLoading(false)
    setLoadError('')
    setFeedbackOpen(false)
    setMyFeedback([])
    setLoadingFeedback(false)
    setFeedbackError('')
    setFbTitle('')
    setFbContent('')
  }

  const lastNotifyFetchAtRef = useRef(0)
  const loadNotifications = useCallback(async (force = true) => {
    const now = Date.now()
    if (!force && now - lastNotifyFetchAtRef.current < 1500) return
    lastNotifyFetchAtRef.current = now
    const reqId = ++notifyReqIdRef.current
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetchNotificationsApi()
      if (reqId !== notifyReqIdRef.current) return
      setItems(res.items || [])
      setUnreadCount(res.unreadCount || 0)
    } catch (err) {
      if (reqId !== notifyReqIdRef.current) return
      setLoadError(err instanceof Error ? err.message : '通知加载失败，请重试')
    } finally {
      if (reqId === notifyReqIdRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    notifyReqIdRef.current += 1
    feedbackReqIdRef.current += 1
    lastNotifyFetchAtRef.current = 0
  }, [activeUserId])

  useEffect(() => {
    if (!bootstrapLoaded || !user?.id) return
    const timer = window.setTimeout(() => {
      void loadNotifications(true)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [bootstrapLoaded, loadNotifications, user?.id])

  useEffect(() => {
    if (!drawerOpen) return
    const timer = window.setTimeout(() => {
      void loadNotifications(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [drawerOpen, loadNotifications, user?.id])

  useEffect(() => {
    if (!bootstrapLoaded || !user?.id) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastNotifyFetchAtRef.current < 60_000) return
      void loadNotifications(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [bootstrapLoaded, loadNotifications, user?.id])

  useEffect(() => {
    const onOpenFeedback = () => {
      if (!user?.id) {
        openAuthModal('login')
        return
      }
      setDrawerOpen(false)
      setFeedbackView('form')
      setFeedbackOpen(true)
    }
    window.addEventListener('castdeck-open-feedback', onOpenFeedback)
    return () => window.removeEventListener('castdeck-open-feedback', onOpenFeedback)
  }, [openAuthModal, user?.id])

  const userId = user?.id ?? null
  const loadMyFeedback = useCallback(async () => {
    if (!userId) return
    const reqId = ++feedbackReqIdRef.current
    setLoadingFeedback(true)
    setFeedbackError('')
    try {
      const res = await fetchMyFeedbackApi()
      if (reqId !== feedbackReqIdRef.current) return
      setMyFeedback(res.items || [])
    } catch (err) {
      if (reqId !== feedbackReqIdRef.current) return
      setMyFeedback([])
      setFeedbackError(err instanceof Error ? err.message : '反馈记录加载失败，请重试')
    } finally {
      if (reqId === feedbackReqIdRef.current) setLoadingFeedback(false)
    }
  }, [userId])

  useEffect(() => {
    if (!feedbackOpen || !userId) return
    const timer = window.setTimeout(() => {
      void loadMyFeedback()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [feedbackOpen, userId, loadMyFeedback])

  const filteredItems = useMemo(() => {
    if (filter === 'all') return items
    if (filter === 'interaction') return items.filter((item) => INTERACTION_KINDS.has(item.kind))
    return items.filter((item) => item.kind === filter)
  }, [items, filter])

  const handleMarkOneRead = async (item: NotificationItemDTO) => {
    if (!user || item.read) return
    setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, read: true } : x)))
    setUnreadCount((c) => Math.max(0, c - 1))
    try {
      await markNotificationReadApi(item.id)
    } catch {
      void loadNotifications()
    }
  }

  const handleMarkAllRead = async () => {
    if (!user || unreadCount === 0 || markingAll) return
    setMarkingAll(true)
    try {
      await markAllNotificationsReadApi()
      setItems((prev) => prev.map((x) => ({ ...x, read: true })))
      setUnreadCount(0)
      toast.success('全部通知已标为已读')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败')
    } finally {
      setMarkingAll(false)
    }
  }

  const handleOpenFeedback = (mode: 'list' | 'form' = 'list') => {
    if (!user) {
      setDrawerOpen(false)
      openAuthModal('login')
      toast.info('请先登录后提交反馈')
      return
    }
    setDrawerOpen(false)
    setFeedbackView(mode)
    setFeedbackOpen(true)
  }

  const handleSubmitFeedback = async (e: FormEvent) => {
    e.preventDefault()
    const title = fbTitle.trim()
    const content = fbContent.trim()
    if (title.length < 2) {
      toast.error('标题至少 2 个字')
      return
    }
    if (content.length < 5) {
      toast.error('请详细描述问题或建议（至少 5 个字）')
      return
    }
    setSubmittingFb(true)
    try {
      const res = await submitFeedbackApi({
        category: fbCategory,
        title,
        content,
      })
      setMyFeedback((prev) => [res.item, ...prev])
      setFbTitle('')
      setFbContent('')
      setFeedbackView('list')
      const bonus = res.rewardedCredits ?? 0
      if (bonus > 0) {
        void refreshBootstrap()
        toast.success(`反馈已提交，已奖励 +${bonus} 积分，管理员回复后会推送到通知中心`)
      } else {
        toast.success('反馈已提交，管理员回复后会推送到通知中心')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交失败')
    } finally {
      setSubmittingFb(false)
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
        title={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知中心'}
        onClick={() => {
          playBrassDialTick()
          setDrawerOpen(true)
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

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent
          side="right"
          className="flex flex-col gap-0 overflow-x-hidden border-l border-border bg-background p-0 text-foreground data-[side=right]:w-[92vw] sm:data-[side=right]:max-w-[440px]"
        >
          <SheetHeader className="shrink-0 border-b border-border/80 px-3.5 py-3.5 pr-12 text-left sm:px-4">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <SheetTitle className="flex min-w-0 items-center gap-1.5 text-sm font-extrabold tracking-tight whitespace-nowrap sm:gap-2 sm:text-base">
                <MegaphoneIcon className="size-4 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
                <span>通知中心</span>
                {unreadCount > 0 && (
                  <span className="shrink-0 rounded-full bg-[#D9381E]/12 px-2 py-0.5 font-mono text-xs font-semibold whitespace-nowrap text-[#C42F16] dark:text-[#FF7A63]">
                    {unreadCount} 未读
                  </span>
                )}
              </SheetTitle>
              <div className="flex shrink-0 items-center gap-1.5">
                {user && unreadCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={markingAll}
                    onClick={() => void handleMarkAllRead()}
                    className="h-7 shrink-0 rounded-full px-2 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground sm:px-2.5"
                  >
                    <CheckCheckIcon className="size-3.5 shrink-0" />
                    <span>全部已读</span>
                  </Button>
                )}
              </div>
            </div>
          </SheetHeader>

          {maintenanceMode && (
            <div className="shrink-0 border-b border-[#E5A918]/35 bg-[#E5A918]/12 px-4 py-2.5 text-xs text-[#855B00] dark:text-[#F5C443]">
              <div className="font-bold">服务维护提醒</div>
              <p className="mt-0.5 leading-relaxed">
                {maintenanceMessage || '当前平台处于维护窗口，部分模型可能出现短暂波动。'}
              </p>
            </div>
          )}

          {/* 分类筛选 */}
          <div className="shrink-0 border-b border-border/80 bg-secondary/35 px-4 py-2.5">
            <SegmentedTabs
              items={FILTER_TABS}
              value={filter}
              onChange={setFilter}
              layoutId="notification-filter-tab"
              ariaLabel="通知分类筛选"
              className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            />
          </div>

          {/* 列表 */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
            {loading && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                <span>正在加载通知…</span>
              </div>
            ) : loadError && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-12 text-center">
                <div className="text-sm font-bold text-destructive">通知加载失败</div>
                <p className="text-xs text-muted-foreground">{loadError}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void loadNotifications()}
                  className="h-8 rounded-full px-4 text-xs"
                >
                  <RotateCcwIcon className="size-3.5" />
                  <span>重试加载</span>
                </Button>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
                <SparklesIcon className="size-6 text-muted-foreground/60" />
                <div className="text-sm font-bold text-foreground">暂无通知</div>
                <p className="text-xs text-muted-foreground">
                  系统更新、服务公告与反馈回复会第一时间推送到这里
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredItems.map((item) => {
                  const meta = kindMeta(item.kind)
                  const canMarkRead = Boolean(user && !item.read)
                  const body = (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!item.read && (
                            <span
                              aria-label="未读"
                              className="size-2 shrink-0 rounded-full bg-[#D9381E]"
                            />
                          )}
                          <span
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-xs font-medium',
                              meta.pill
                            )}
                          >
                            {meta.label}
                          </span>
                          {item.pinned && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">
                              <PinIcon className="size-3" />
                              置顶
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          {formatNoticeTime(item.createdAt)}
                        </span>
                      </div>
                      <h3 className="mt-2 text-sm font-bold text-foreground">{item.title}</h3>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                        {item.content}
                      </p>
                      {item.linkPath && (
                        <div className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                          <span>前往查看</span>
                          <ArrowUpRightIcon className="size-3.5" />
                        </div>
                      )}
                    </>
                  )
                  const handleClickNotice = () => {
                    if (canMarkRead) void handleMarkOneRead(item)
                    if (item.linkPath) {
                      setDrawerOpen(false)
                      void navigate({ href: item.linkPath })
                    }
                  }
                  const clickable = canMarkRead || Boolean(item.linkPath)
                  return (
                    <article
                      key={item.id}
                      className={cn(
                        'rounded-2xl border transition-colors',
                        !item.read
                          ? 'border-[#E5A918]/50 bg-[#E5A918]/[0.06] hover:border-[#E5A918]/75'
                          : 'border-border/80 bg-card hover:border-foreground/25'
                      )}
                    >
                      {clickable ? (
                        <button
                          type="button"
                          onClick={handleClickNotice}
                          aria-label={item.linkPath ? `查看：${item.title}` : `标为已读：${item.title}`}
                          className="block w-full cursor-pointer rounded-2xl p-3.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {body}
                        </button>
                      ) : (
                        <div className="p-3.5">{body}</div>
                      )}
                    </article>
                  )
                })}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center justify-between border-t border-border/80 bg-secondary/30 px-4 py-3">
            <Link
              to="/status"
              onClick={() => setDrawerOpen(false)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground hover:underline"
            >
              <ActivityIcon className="size-3.5 text-[#116E65] dark:text-[#4FD1C5]" />
              <span>服务状态</span>
              <ArrowUpRightIcon className="size-3.5" />
            </Link>
            <button
              type="button"
              onClick={() => handleOpenFeedback('form')}
              className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-[#C42F16] hover:underline dark:text-[#FF7A63]"
            >
              <MessageSquarePlusIcon className="size-3.5" />
              <span>意见反馈</span>
            </button>
          </div>
        </SheetContent>
      </Sheet>

      {/* 我的反馈 & 提交反馈弹窗 */}
      <Dialog open={feedbackOpen} onOpenChange={setFeedbackOpen}>
        <DialogContent className="max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl p-5 sm:max-w-lg">
          <DialogHeader className="space-y-1 text-left">
            <div className="flex items-center justify-between gap-2 pr-10">
              <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
                <MessageSquarePlusIcon className="size-4 text-[#C42F16] dark:text-[#FF7A63]" />
                <span>{feedbackView === 'form' ? '意见反馈' : '我的反馈'}</span>
              </DialogTitle>
              {(feedbackView === 'form' || myFeedback.length > 0 || Boolean(feedbackError)) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFeedbackView(feedbackView === 'form' ? 'list' : 'form')}
                  className="h-7 rounded-full px-3 text-xs"
                >
                  {feedbackView === 'form' ? '查看记录' : '新建反馈'}
                </Button>
              )}
            </div>
            <DialogDescription className="text-xs">
              提交功能建议或问题反馈，管理员回复后会直接推送到你的通知中心
              {feedbackRewardCredits > 0 && feedbackDailyLimit > 0
                ? `；每日提交反馈可获 +${feedbackRewardCredits} 积分（每日限 ${feedbackDailyLimit} 次）。`
                : '。'}
            </DialogDescription>
          </DialogHeader>

          {feedbackView === 'form' ? (
            <form onSubmit={handleSubmitFeedback} className="mt-2 space-y-3.5">
              <div className="space-y-1.5">
                <Label htmlFor="feedback-category" className="text-xs font-semibold">
                  反馈类型
                </Label>
                <Select
                  value={fbCategory}
                  onValueChange={(val) => setFbCategory(val === 'bug' ? 'bug' : 'feature')}
                >
                  <SelectTrigger id="feedback-category" className="h-9 rounded-xl text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="feature">功能建议</SelectItem>
                    <SelectItem value="bug">问题反馈</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="feedback-title" className="text-xs font-semibold">
                    标题
                  </Label>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {fbTitle.length}/160
                  </span>
                </div>
                <Input
                  id="feedback-title"
                  maxLength={160}
                  value={fbTitle}
                  onChange={(e) => setFbTitle(e.target.value)}
                  placeholder="请简要概括你的建议或遇到的问题"
                  className="h-10 rounded-xl text-base sm:h-9 sm:text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="feedback-content" className="text-xs font-semibold">
                    详细描述
                  </Label>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {fbContent.length}/5000
                  </span>
                </div>
                <Textarea
                  id="feedback-content"
                  aria-describedby="feedback-content-hint"
                  rows={5}
                  maxLength={5000}
                  value={fbContent}
                  onChange={(e) => setFbContent(e.target.value)}
                  placeholder="请描述具体场景、复现步骤或期望效果…"
                  className="rounded-xl text-base leading-relaxed sm:text-xs"
                />
                <p id="feedback-content-hint" className="text-xs text-muted-foreground">
                  至少 5 个字，方便管理员快速定位与回复
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFeedbackOpen(false)}
                  className="h-9 rounded-full px-4 text-xs"
                >
                  取消
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={submittingFb}
                  className="skin-accent-btn h-9 rounded-full border-0 px-5 text-xs font-semibold text-white"
                >
                  {submittingFb ? (
                    <>
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                      <span>提交中…</span>
                    </>
                  ) : (
                    <>
                      <SendIcon className="size-3.5" />
                      <span>提交反馈</span>
                    </>
                  )}
                </Button>
              </div>
            </form>
          ) : (
            <div className="mt-2 space-y-2.5">
              {loadingFeedback ? (
                <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
                  <LoaderCircleIcon className="size-4 animate-spin" />
                  <span>正在加载反馈记录…</span>
                </div>
              ) : feedbackError ? (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-destructive/35 bg-destructive/5 px-4 py-10 text-center">
                  <div className="text-sm font-bold text-destructive">反馈记录加载失败</div>
                  <p className="text-xs text-muted-foreground">{feedbackError}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void loadMyFeedback()}
                    className="mt-1 h-8 rounded-full px-4 text-xs"
                  >
                    <RotateCcwIcon className="size-3.5" />
                    <span>重试加载</span>
                  </Button>
                </div>
              ) : myFeedback.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border py-10 text-center">
                  <div className="text-sm font-bold text-foreground">暂无反馈记录</div>
                  <p className="text-xs text-muted-foreground">
                    欢迎随时提出新功能建议或反馈使用中遇到的问题
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setFeedbackView('form')}
                    className="skin-accent-btn mt-1 h-8 rounded-full border-0 px-4 text-xs font-semibold text-white"
                  >
                    新建反馈
                  </Button>
                </div>
              ) : (
                myFeedback.map((fb) => (
                  <article
                    key={fb.id}
                    className="space-y-2 rounded-2xl border border-border/80 bg-card p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">
                          {fb.category === 'bug' ? '问题反馈' : '功能建议'}
                        </span>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium',
                            fb.status === 'replied'
                              ? 'bg-[#116E65]/12 text-[#116E65] dark:text-[#4FD1C5]'
                              : fb.status === 'closed'
                                ? 'bg-muted text-muted-foreground'
                                : 'bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                          )}
                        >
                          {fb.status === 'replied'
                            ? '已回复'
                            : fb.status === 'closed'
                              ? '已关闭'
                              : '待处理'}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {formatNoticeTime(fb.createdAt)}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-foreground">{fb.title}</h4>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                      {fb.content}
                    </p>
                    {fb.adminReply && (
                      <div className="rounded-xl border border-[#116E65]/25 bg-[#116E65]/[0.07] p-3 dark:border-[#4FD1C5]/25">
                        <div className="flex items-center justify-between text-xs font-semibold text-[#116E65] dark:text-[#4FD1C5]">
                          <span>官方回复</span>
                          {fb.repliedAt && (
                            <span className="font-mono text-xs opacity-80">
                              {formatNoticeTime(fb.repliedAt)}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                          {fb.adminReply}
                        </p>
                      </div>
                    )}
                  </article>
                ))
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
