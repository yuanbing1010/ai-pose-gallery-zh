import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ActivityIcon,
  BellIcon,
  CheckCheckIcon,
  LoaderCircleIcon,
  MegaphoneIcon,
  MessageSquarePlusIcon,
  PinIcon,
  SendIcon,
  SparklesIcon,
} from 'lucide-react'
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

type NoticeFilter = 'all' | NotificationKind

const FILTER_TABS: Array<{ id: NoticeFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'system_update', label: '系统更新' },
  { id: 'service_notice', label: '服务公告' },
  { id: 'feedback_reply', label: '反馈回复' },
]

function kindMeta(kind: NotificationKind) {
  if (kind === 'service_notice') {
    return {
      label: '服务公告',
      pill: 'border-[#E5A918]/40 bg-[#E5A918]/12 text-[#7A5200] dark:text-[#F5C443]',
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

export function NotificationCenter() {
  const { user, maintenanceMode, maintenanceMessage } = useStudioShallow((s) => ({
    user: s.user,
    maintenanceMode: Boolean(s.platform.maintenanceMode),
    maintenanceMessage: s.platform.maintenanceMessage || '',
  }))
  const { openAuthModal } = useStudioActions()

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [filter, setFilter] = useState<NoticeFilter>('all')
  const [items, setItems] = useState<NotificationItemDTO[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [markingAll, setMarkingAll] = useState(false)

  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackView, setFeedbackView] = useState<'list' | 'form'>('list')
  const [myFeedback, setMyFeedback] = useState<UserFeedbackDTO[]>([])
  const [loadingFeedback, setLoadingFeedback] = useState(false)
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('feature')
  const [fbTitle, setFbTitle] = useState('')
  const [fbContent, setFbContent] = useState('')
  const [submittingFb, setSubmittingFb] = useState(false)

  const loadNotifications = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetchNotificationsApi()
      setItems(res.items || [])
      setUnreadCount(res.unreadCount || 0)
    } catch {
      // keep silent in navbar background fetch
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadNotifications()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadNotifications, user?.id])

  useEffect(() => {
    if (!drawerOpen) return
    const timer = window.setTimeout(() => {
      void loadNotifications()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [drawerOpen, loadNotifications])

  const userId = user?.id ?? null
  const loadMyFeedback = useCallback(async () => {
    if (!userId) return
    setLoadingFeedback(true)
    try {
      const res = await fetchMyFeedbackApi()
      setMyFeedback(res.items || [])
    } catch {
      setMyFeedback([])
    } finally {
      setLoadingFeedback(false)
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
      toast.success('反馈已提交，管理员回复后会推送到通知中心')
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
        aria-label={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知与反馈'}
        title={unreadCount > 0 ? `通知中心（${unreadCount} 条未读）` : '通知与反馈'}
        onClick={() => {
          playBrassDialTick()
          setDrawerOpen(true)
        }}
        className="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent text-muted-foreground transition-[transform,scale,translate,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-border/75 hover:bg-card/75 hover:text-foreground active:scale-[0.97]"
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
          className="flex w-[94vw] flex-col gap-0 border-l border-border bg-background p-0 text-foreground sm:max-w-[440px]"
        >
          <SheetHeader className="shrink-0 border-b border-border/80 px-4 py-3.5 pr-12 text-left">
            <div className="flex items-center justify-between gap-2">
              <SheetTitle className="flex items-center gap-2 text-base font-extrabold tracking-tight">
                <MegaphoneIcon className="size-4 text-[#E5A918]" />
                <span>通知中心</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-[#D9381E]/12 px-2 py-0.5 font-mono text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                    {unreadCount} 未读
                  </span>
                )}
              </SheetTitle>
              <div className="flex items-center gap-1.5">
                {user && unreadCount > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={markingAll}
                    onClick={() => void handleMarkAllRead()}
                    className="h-7 rounded-full px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <CheckCheckIcon className="size-3.5" />
                    <span>全读</span>
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleOpenFeedback('list')}
                  className="h-7 rounded-full px-2.5 text-xs font-semibold"
                >
                  <MessageSquarePlusIcon className="size-3.5" />
                  <span>反馈</span>
                </Button>
              </div>
            </div>
          </SheetHeader>

          {maintenanceMode && (
            <div className="shrink-0 border-b border-[#E5A918]/35 bg-[#E5A918]/12 px-4 py-2.5 text-xs text-[#7A5200] dark:text-[#F5C443]">
              <div className="font-bold">服务维护提醒</div>
              <p className="mt-0.5 leading-relaxed">
                {maintenanceMessage || '当前平台处于维护窗口，部分模型可能出现短暂波动。'}
              </p>
            </div>
          )}

          {/* 分类筛选 */}
          <div className="shrink-0 border-b border-border/80 bg-secondary/35 px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors',
                    filter === tab.id
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-border bg-card text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* 列表 */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
            {loading && items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-14 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-5 animate-spin text-[#E5A918]" />
                <span>正在加载通知…</span>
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
                  return (
                    <article
                      key={item.id}
                      onClick={() => void handleMarkOneRead(item)}
                      className={cn(
                        'rounded-2xl border p-3.5 transition-colors',
                        !item.read
                          ? 'cursor-pointer border-[#E5A918]/50 bg-[#E5A918]/[0.06] hover:border-[#E5A918]/75'
                          : 'border-border/80 bg-card'
                      )}
                    >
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
              <span>查看实时服务状态 →</span>
            </Link>
            <button
              type="button"
              onClick={() => handleOpenFeedback('form')}
              className="cursor-pointer text-xs font-semibold text-[#C42F16] hover:underline dark:text-[#FF7A63]"
            >
              提交意见反馈
            </button>
          </div>
        </SheetContent>
      </Sheet>

      {/* 我的反馈 & 提交反馈弹窗 */}
      <Dialog open={feedbackOpen} onOpenChange={setFeedbackOpen}>
        <DialogContent className="max-h-[88dvh] w-[95vw] max-w-lg overflow-y-auto rounded-2xl p-5">
          <DialogHeader className="space-y-1 text-left">
            <div className="flex items-center justify-between gap-2 pr-7">
              <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
                <MessageSquarePlusIcon className="size-4 text-[#C42F16] dark:text-[#FF7A63]" />
                <span>{feedbackView === 'form' ? '提交反馈' : '我的反馈'}</span>
              </DialogTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFeedbackView(feedbackView === 'form' ? 'list' : 'form')}
                className="h-7 rounded-full px-3 text-xs"
              >
                {feedbackView === 'form' ? '查看记录' : '+ 新建反馈'}
              </Button>
            </div>
            <DialogDescription className="text-xs">
              提交功能建议或问题反馈，管理员回复后会直接推送到你的通知中心。
            </DialogDescription>
          </DialogHeader>

          {feedbackView === 'form' ? (
            <form onSubmit={handleSubmitFeedback} className="mt-2 space-y-3.5">
              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">反馈类型</Label>
                <Select
                  value={fbCategory}
                  onValueChange={(val) => setFbCategory(val === 'bug' ? 'bug' : 'feature')}
                >
                  <SelectTrigger className="h-9 rounded-xl text-xs">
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
                  rows={5}
                  maxLength={5000}
                  value={fbContent}
                  onChange={(e) => setFbContent(e.target.value)}
                  placeholder="请描述具体场景、复现步骤或期望效果…"
                  className="rounded-xl text-base leading-relaxed sm:text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFeedbackView('list')}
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
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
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
                    + 提交第一条反馈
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
                                : 'bg-[#E5A918]/15 text-[#7A5200] dark:text-[#F5C443]'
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
