import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  CheckIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  MegaphoneIcon,
  MessageSquareIcon,
  PinIcon,
  PlusIcon,
  SendIcon,
  Trash2Icon,
} from 'lucide-react'
import {
  AdminBadge,
  AdminField,
  AdminPageHeader,
  AdminPanel,
} from '@/components/admin/AdminPrimitives'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_SELECT_CLS,
  ADMIN_TEXT_INPUT_CLS,
  formatAdminDateTime,
  type AdminConfirmAction,
} from '@/components/admin/auditHelpers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  createAdminAnnouncementApi,
  deleteAdminAnnouncementApi,
  fetchAdminAnnouncementsApi,
  fetchAdminFeedbackApi,
  replyAdminFeedbackApi,
  updateAdminAnnouncementApi,
  updateAdminFeedbackStatusApi,
} from '@/lib/adminApiClient'
import { toast } from '@/lib/notifications'
import type {
  AnnouncementCategory,
  AnnouncementDTO,
  FeedbackStatus,
  UserFeedbackDTO,
} from '@/types/gallery'

export interface AdminCommunityTabProps {
  reloadTick: number
  onLoadingChange: (loading: boolean) => void
  onConfirm: (action: AdminConfirmAction) => void
}

export function AdminCommunityTab({
  reloadTick,
  onLoadingChange,
  onConfirm,
}: AdminCommunityTabProps) {
  const [subTab, setSubTab] = useState<'announcements' | 'feedback'>('announcements')

  const [announcements, setAnnouncements] = useState<AnnouncementDTO[]>([])
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [category, setCategory] = useState<AnnouncementCategory>('system_update')
  const [pinned, setPinned] = useState(false)
  const [creatingNotice, setCreatingNotice] = useState(false)

  const [feedbackList, setFeedbackList] = useState<UserFeedbackDTO[]>([])
  const [openFeedbackCount, setOpenFeedbackCount] = useState(0)
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackStatus>('all')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [replyingId, setReplyingId] = useState<string | null>(null)

  const loadAnnouncements = useCallback(async () => {
    onLoadingChange(true)
    try {
      const annRes = await fetchAdminAnnouncementsApi()
      setAnnouncements(annRes.items || [])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载公告数据失败')
    } finally {
      onLoadingChange(false)
    }
  }, [onLoadingChange])

  const loadFeedback = useCallback(async () => {
    onLoadingChange(true)
    try {
      const [fbRes, openRes] = await Promise.all([
        fetchAdminFeedbackApi(feedbackFilter),
        feedbackFilter === 'all' || feedbackFilter === 'open'
          ? Promise.resolve(null)
          : fetchAdminFeedbackApi('open'),
      ])
      const list = fbRes.items || []
      setFeedbackList(list)
      if (feedbackFilter === 'all' || feedbackFilter === 'open') {
        setOpenFeedbackCount(list.filter((f) => f.status === 'open').length)
      } else if (openRes) {
        setOpenFeedbackCount((openRes.items || []).length)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '加载用户反馈数据失败')
    } finally {
      onLoadingChange(false)
    }
  }, [feedbackFilter, onLoadingChange])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAnnouncements()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadAnnouncements, reloadTick])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadFeedback()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadFeedback, reloadTick])

  const handleCreateAnnouncement = async (e: FormEvent) => {
    e.preventDefault()
    if (title.trim().length < 2 || content.trim().length < 2) {
      toast.error('请填写完整的公告标题与正文')
      return
    }
    setCreatingNotice(true)
    try {
      const res = await createAdminAnnouncementApi({
        category,
        title: title.trim(),
        content: content.trim(),
        pinned,
        published: true,
      })
      setAnnouncements((prev) => [res.item, ...prev])
      setTitle('')
      setContent('')
      setPinned(false)
      toast.success('公告已发布，用户打开通知中心即可看到')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '发布失败')
    } finally {
      setCreatingNotice(false)
    }
  }

  const handleToggleNoticeFlag = async (
    item: AnnouncementDTO,
    patch: Partial<{ pinned: boolean; published: boolean }>
  ) => {
    try {
      const res = await updateAdminAnnouncementApi(item.id, patch)
      setAnnouncements((prev) => prev.map((x) => (x.id === item.id ? res.item : x)))
      toast.success('公告状态已更新')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新失败')
    }
  }

  const handleDeleteNotice = (item: AnnouncementDTO) => {
    onConfirm({
      title: `删除公告「${item.title}」？`,
      description: '删除后前台通知中心与服务状态页将不再展示该条公告。',
      confirmLabel: '确认删除',
      destructive: true,
      run: async () => {
        await deleteAdminAnnouncementApi(item.id)
        setAnnouncements((prev) => prev.filter((x) => x.id !== item.id))
        toast.success('公告已删除')
      },
    })
  }

  const handleSendReply = async (fb: UserFeedbackDTO) => {
    const text = (replyDrafts[fb.id] ?? fb.adminReply ?? '').trim()
    if (!text) {
      toast.error('请输入回复内容')
      return
    }
    setReplyingId(fb.id)
    try {
      const res = await replyAdminFeedbackApi(fb.id, text)
      const wasOpen = fb.status === 'open'
      setFeedbackList((prev) =>
        prev.map((x) =>
          x.id === fb.id
            ? { ...x, adminReply: text, status: 'replied', repliedAt: res.repliedAt }
            : x
        )
      )
      if (wasOpen) setOpenFeedbackCount((c) => Math.max(0, c - 1))
      toast.success('已回复用户，通知红点已推送')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '回复失败')
    } finally {
      setReplyingId(null)
    }
  }

  const handleChangeFeedbackStatus = async (fb: UserFeedbackDTO, status: FeedbackStatus) => {
    try {
      await updateAdminFeedbackStatusApi(fb.id, status)
      const prevStatus = fb.status
      setFeedbackList((prev) => prev.map((x) => (x.id === fb.id ? { ...x, status } : x)))
      if (prevStatus === 'open' && status !== 'open') {
        setOpenFeedbackCount((c) => Math.max(0, c - 1))
      } else if (prevStatus !== 'open' && status === 'open') {
        setOpenFeedbackCount((c) => c + 1)
      }
      toast.success('反馈状态已更新')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新失败')
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="SECTION 04 // ANNOUNCEMENTS & FEEDBACK"
        title="公告与用户反馈"
        description="发布前台系统更新与服务公告（服务公告将同步展示于 /status），并集中回复用户提交的建议与问题反馈。"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
              <button
                type="button"
                onClick={() => setSubTab('announcements')}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 border-r border-zinc-200 px-3 text-xs transition-colors dark:border-zinc-800 ${
                  subTab === 'announcements'
                    ? 'bg-zinc-950 font-bold text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900/50 dark:hover:text-zinc-100'
                }`}
              >
                <MegaphoneIcon className="size-3.5" />
                <span>公告管理 ({announcements.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('feedback')}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 px-3 text-xs transition-colors ${
                  subTab === 'feedback'
                    ? 'bg-zinc-950 font-bold text-white dark:bg-zinc-100 dark:text-zinc-950'
                    : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900/50 dark:hover:text-zinc-100'
                }`}
              >
                <MessageSquareIcon className="size-3.5" />
                <span>
                  用户反馈 ({feedbackList.length}
                  {openFeedbackCount > 0 ? ` · ${openFeedbackCount} 待处理` : ''})
                </span>
              </button>
            </div>
            <Button type="button" variant="outline" size="sm" asChild className={ADMIN_BTN_CLS}>
              <a href="/status" target="_blank" rel="noreferrer">
                <ExternalLinkIcon className="size-3.5" />
                <span>查看服务状态</span>
              </a>
            </Button>
          </div>
        }
      />

      {subTab === 'announcements' ? (
        <>
          <AdminPanel
            title="发布新公告"
            subtitle="「系统更新」展示在通知中心；「服务公告」会同时出现在通知中心和公开 /status 页面。"
            headerRight={
              <a
                href="/status"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-zinc-600 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100"
              >
                <span>查看服务状态</span>
                <ExternalLinkIcon className="size-3" />
              </a>
            }
          >
            <form onSubmit={handleCreateAnnouncement} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <AdminField label="公告分类">
                  <Select
                    value={category}
                    onValueChange={(v) =>
                      setCategory(v === 'service_notice' ? 'service_notice' : 'system_update')
                    }
                  >
                    <SelectTrigger className={ADMIN_SELECT_CLS}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-none">
                      <SelectItem value="system_update">系统更新</SelectItem>
                      <SelectItem value="service_notice">服务公告</SelectItem>
                    </SelectContent>
                  </Select>
                </AdminField>

                <div className="sm:col-span-2">
                  <AdminField label="公告标题">
                    <Input
                      value={title}
                      maxLength={160}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如：创作台新增灵感词库抽屉与本地自动保存"
                      className={ADMIN_TEXT_INPUT_CLS}
                    />
                  </AdminField>
                </div>
              </div>

              <AdminField label="公告正文">
                <Textarea
                  rows={4}
                  maxLength={5000}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="支持换行排版，简要说明更新内容或服务波动详情…"
                  className="rounded-none text-xs"
                />
              </AdminField>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
                  <Switch className="rounded-none" checked={pinned} onCheckedChange={setPinned} />
                  <span>置顶显示</span>
                </label>
                <Button
                  type="submit"
                  size="sm"
                  disabled={creatingNotice}
                  className={ADMIN_BTN_CLS}
                >
                  {creatingNotice ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <PlusIcon className="size-3.5" />
                  )}
                  发布公告
                </Button>
              </div>
            </form>
          </AdminPanel>

          <AdminPanel title={`已发布公告列表 (${announcements.length})`}>
            {announcements.length === 0 ? (
              <div className="py-10 text-center text-xs text-zinc-500">
                暂无公告记录，可在上方发布第一条系统更新或服务公告。
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {announcements.map((item) => (
                  <div key={item.id} className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <AdminBadge
                          tone={item.category === 'service_notice' ? 'warning' : 'neutral'}
                        >
                          {item.category === 'service_notice' ? '服务公告' : '系统更新'}
                        </AdminBadge>
                        {item.pinned && <AdminBadge tone="success">置顶</AdminBadge>}
                        {!item.published && <AdminBadge tone="danger">已隐藏</AdminBadge>}
                        <span className="font-mono text-xs text-zinc-500">
                          {formatAdminDateTime(item.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleToggleNoticeFlag(item, { pinned: !item.pinned })
                          }
                          className={ADMIN_BTN_SM_CLS}
                        >
                          <PinIcon className="size-3" />
                          {item.pinned ? '取消置顶' : '置顶'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleToggleNoticeFlag(item, { published: !item.published })
                          }
                          className={ADMIN_BTN_SM_CLS}
                        >
                          <CheckIcon className="size-3" />
                          {item.published ? '下线隐藏' : '重新发布'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleDeleteNotice(item)}
                          className={`${ADMIN_BTN_SM_CLS} text-red-600 hover:text-red-700`}
                        >
                          <Trash2Icon className="size-3" />
                          删除
                        </Button>
                      </div>
                    </div>
                    <div className="text-sm font-bold text-zinc-950 dark:text-zinc-100">
                      {item.title}
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {item.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </AdminPanel>
        </>
      ) : (
        <AdminPanel
          title="用户反馈工单"
          subtitle="回复后将自动推送未读提醒至该用户顶栏通知中心「反馈回复」分类。"
          headerRight={
            <Select
              value={feedbackFilter}
              onValueChange={(v) =>
                setFeedbackFilter(
                  v === 'open' || v === 'replied' || v === 'closed' ? v : 'all'
                )
              }
            >
              <SelectTrigger className={`w-32 ${ADMIN_SELECT_CLS}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-none">
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="open">待处理</SelectItem>
                <SelectItem value="replied">已回复</SelectItem>
                <SelectItem value="closed">已关闭</SelectItem>
              </SelectContent>
            </Select>
          }
        >
          {feedbackList.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">当前筛选下暂无用户反馈</div>
          ) : (
            <div className="divide-y divide-zinc-200 border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {feedbackList.map((fb) => {
                const draft = replyDrafts[fb.id] ?? fb.adminReply ?? ''
                return (
                  <div key={fb.id} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <AdminBadge tone={fb.category === 'bug' ? 'danger' : 'neutral'}>
                          {fb.category === 'bug' ? '问题反馈' : '功能建议'}
                        </AdminBadge>
                        <AdminBadge
                          tone={
                            fb.status === 'replied'
                              ? 'success'
                              : fb.status === 'closed'
                                ? 'neutral'
                                : 'warning'
                          }
                        >
                          {fb.status === 'replied'
                            ? '已回复'
                            : fb.status === 'closed'
                              ? '已关闭'
                              : '待处理'}
                        </AdminBadge>
                        <span className="font-mono text-xs text-zinc-600 dark:text-zinc-400">
                          {fb.displayName || fb.username || fb.userId}
                          {fb.username ? ` (@${fb.username})` : ''}
                        </span>
                        <span className="font-mono text-xs text-zinc-500">
                          · {formatAdminDateTime(fb.createdAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {fb.status !== 'closed' ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleChangeFeedbackStatus(fb, 'closed')}
                            className={ADMIN_BTN_SM_CLS}
                          >
                            关闭工单
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleChangeFeedbackStatus(fb, 'open')}
                            className={ADMIN_BTN_SM_CLS}
                          >
                            重新打开
                          </Button>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-sm font-bold text-zinc-950 dark:text-zinc-100">
                        {fb.title}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                        {fb.content}
                      </p>
                    </div>

                    <div className="space-y-2 border-t border-zinc-200/80 pt-3 dark:border-zinc-800/80">
                      <Textarea
                        rows={2}
                        value={draft}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))
                        }
                        placeholder="输入官方回复内容，发送后将推送到用户通知中心…"
                        className="rounded-none text-xs"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs text-zinc-500">
                          {fb.repliedAt ? `上次回复：${formatAdminDateTime(fb.repliedAt)}` : '尚未回复'}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          disabled={replyingId === fb.id}
                          onClick={() => void handleSendReply(fb)}
                          className={ADMIN_BTN_SM_CLS}
                        >
                          {replyingId === fb.id ? (
                            <LoaderCircleIcon className="size-3 animate-spin" />
                          ) : (
                            <SendIcon className="size-3" />
                          )}
                          {fb.adminReply ? '更新回复' : '发送回复'}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </AdminPanel>
      )}
    </div>
  )
}
