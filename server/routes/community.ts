import { Hono } from 'hono'
import type {
  AnnouncementCategory,
  FeedbackCategory,
  FeedbackStatus,
  NotificationItemDTO,
  PublicServiceStatusDTO,
  PublicStatusRange,
  PublicStatusTrendPoint,
  UserFeedbackDTO,
  UserNotificationKind,
} from '../../shared/studio'
import { grantFeedbackSubmitReward } from '../communityRewards'
import { getPlatformConfig } from '../db'
import { requireAuth } from '../middleware'
import {
  formatRetryWait,
  getRequestClientIp,
  inspectRateLimits,
  recordRateLimitHit,
  type RateLimitDescriptor,
} from '../rateLimit'
import type { AppEnv } from '../types'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000

interface AnnouncementRow {
  id: string
  category: AnnouncementCategory
  title: string
  content: string
  pinned: number
  published: number
  created_at: number
  updated_at: number
}

interface FeedbackRow {
  id: string
  user_id: string
  category: FeedbackCategory
  title: string
  content: string
  status: FeedbackStatus
  admin_reply: string | null
  replied_at: number | null
  reply_read_at: number | null
  created_at: number
  updated_at: number
}

interface UserNotificationRow {
  id: string
  user_id: string
  kind: UserNotificationKind
  title: string
  content: string
  link_path: string | null
  read_at: number | null
  created_at: number
}

function mapFeedbackRow(row: FeedbackRow): UserFeedbackDTO {
  return {
    id: row.id,
    userId: row.user_id,
    category: row.category,
    title: row.title,
    content: row.content,
    status: row.status,
    adminReply: row.admin_reply ?? null,
    repliedAt: row.replied_at ?? null,
    replyReadAt: row.reply_read_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function formatBeijingBucketLabel(tsMs: number, range: PublicStatusRange): string {
  const d = new Date(tsMs + BEIJING_OFFSET_MS)
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  if (range === '24h') {
    const hh = String(d.getUTCHours()).padStart(2, '0')
    return `${hh}:00`
  }
  return `${mm}/${dd}`
}

export const communityRoutes = new Hono<AppEnv>()

communityRoutes.get('/notifications', async (c) => {
  const user = c.get('user')
  const announcementsRes = await c.env.DB.prepare(
    `SELECT id, category, title, content, pinned, published, created_at, updated_at
     FROM announcements
     WHERE published = 1
     ORDER BY pinned DESC, created_at DESC
     LIMIT 50`
  ).all<AnnouncementRow>()

  const announcements = announcementsRes.results || []
  const readSet = new Set<string>()
  let repliedFeedback: FeedbackRow[] = []
  let userNotices: UserNotificationRow[] = []

  if (user) {
    const [readsRes, feedbackRes, userNoticesRes] = await Promise.all([
      c.env.DB.prepare(`SELECT announcement_id FROM announcement_reads WHERE user_id = ?`)
        .bind(user.id)
        .all<{ announcement_id: string }>(),
      c.env.DB.prepare(
        `SELECT id, user_id, category, title, content, status, admin_reply, replied_at, reply_read_at, created_at, updated_at
         FROM user_feedback
         WHERE user_id = ? AND admin_reply IS NOT NULL AND TRIM(admin_reply) != ''
         ORDER BY COALESCE(replied_at, updated_at) DESC
         LIMIT 30`
      )
        .bind(user.id)
        .all<FeedbackRow>(),
      c.env.DB.prepare(
        `SELECT id, user_id, kind, title, content, link_path, read_at, created_at
         FROM user_notifications
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
        .bind(user.id)
        .all<UserNotificationRow>()
        .catch(() => ({ results: [] as UserNotificationRow[] })),
    ])
    for (const r of readsRes.results || []) {
      readSet.add(r.announcement_id)
    }
    repliedFeedback = feedbackRes.results || []
    userNotices = userNoticesRes.results || []
  }

  const items: NotificationItemDTO[] = [
    ...announcements.map((a) => ({
      id: a.id,
      kind: a.category,
      title: a.title,
      content: a.content,
      pinned: a.pinned === 1,
      read: user ? readSet.has(a.id) : true,
      createdAt: a.created_at,
    })),
    ...repliedFeedback.map((f) => ({
      id: `feedback:${f.id}`,
      kind: 'feedback_reply' as const,
      title: `反馈回复：${f.title}`,
      content: f.admin_reply || '',
      pinned: false,
      read: Boolean(f.reply_read_at),
      createdAt: f.replied_at ?? f.updated_at,
      feedbackId: f.id,
      feedbackTitle: f.title,
    })),
    ...userNotices.map((n) => ({
      id: `user:${n.id}`,
      kind: n.kind,
      title: n.title,
      content: n.content,
      pinned: false,
      read: Boolean(n.read_at),
      createdAt: n.created_at,
      linkPath: n.link_path,
    })),
  ].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return b.createdAt - a.createdAt
  })

  const unreadCount = user ? items.filter((item) => !item.read).length : 0

  c.header('Cache-Control', 'no-store')
  return c.json({ items, unreadCount })
})

communityRoutes.post('/notifications/read', requireAuth, async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体格式错误' } }, 400)
  }

  const id = typeof body.id === 'string' ? body.id.trim() : ''
  if (!id) {
    return c.json({ error: { message: '缺少通知 ID' } }, 400)
  }

  const now = Date.now()
  if (id.startsWith('user:')) {
    const noticeId = id.slice('user:'.length)
    await c.env.DB.prepare(
      `UPDATE user_notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?`
    )
      .bind(now, noticeId, user.id)
      .run()
  } else if (id.startsWith('feedback:')) {
    const feedbackId = id.slice('feedback:'.length)
    await c.env.DB.prepare(
      `UPDATE user_feedback SET reply_read_at = COALESCE(reply_read_at, ?) WHERE id = ? AND user_id = ?`
    )
      .bind(now, feedbackId, user.id)
      .run()
  } else {
    await c.env.DB.prepare(
      `INSERT INTO announcement_reads (user_id, announcement_id, read_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id, announcement_id) DO NOTHING`
    )
      .bind(user.id, id, now)
      .run()
  }

  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true })
})

communityRoutes.post('/notifications/read-all', requireAuth, async (c) => {
  const user = c.get('user')!
  const now = Date.now()
  const announcementsRes = await c.env.DB.prepare(
    `SELECT id FROM announcements WHERE published = 1`
  ).all<{ id: string }>()

  const statements = [
    c.env.DB.prepare(
      `UPDATE user_notifications
       SET read_at = ?
       WHERE user_id = ? AND read_at IS NULL`
    ).bind(now, user.id),
    c.env.DB.prepare(
      `UPDATE user_feedback
       SET reply_read_at = ?
       WHERE user_id = ? AND admin_reply IS NOT NULL AND reply_read_at IS NULL`
    ).bind(now, user.id),
    ...(announcementsRes.results || []).map((row) =>
      c.env.DB.prepare(
        `INSERT INTO announcement_reads (user_id, announcement_id, read_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, announcement_id) DO NOTHING`
      ).bind(user.id, row.id, now)
    ),
  ]

  if (statements.length > 0) {
    await c.env.DB.batch(statements)
  }

  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true })
})

communityRoutes.get('/feedback', requireAuth, async (c) => {
  const user = c.get('user')!
  const res = await c.env.DB.prepare(
    `SELECT id, user_id, category, title, content, status, admin_reply, replied_at, reply_read_at, created_at, updated_at
     FROM user_feedback
     WHERE user_id = ?
     ORDER BY created_at DESC
     LIMIT 50`
  )
    .bind(user.id)
    .all<FeedbackRow>()

  c.header('Cache-Control', 'no-store')
  return c.json({ items: (res.results || []).map(mapFeedbackRow) })
})

communityRoutes.post('/feedback', requireAuth, async (c) => {
  const user = c.get('user')!
  let body: Record<string, unknown>
  try {
    body = await c.req.json()
  } catch {
    return c.json({ error: { message: '请求体格式错误' } }, 400)
  }

  const now = Date.now()
  const rlDescriptors: RateLimitDescriptor[] = [
    {
      scope: 'feedback_user',
      identifier: user.id,
      maxAttempts: 5,
      windowMs: 15 * 60 * 1000,
      lockMs: 10 * 60 * 1000,
    },
    {
      scope: 'feedback_ip',
      identifier: getRequestClientIp(c),
      maxAttempts: 12,
      windowMs: 15 * 60 * 1000,
      lockMs: 10 * 60 * 1000,
    },
  ]
  const rlState = await inspectRateLimits(c.env.DB, rlDescriptors, now)
  if (rlState.blocked) {
    c.header('Retry-After', String(rlState.retryAfterSec))
    return c.json(
      { error: { message: `提交反馈过于频繁，请 ${formatRetryWait(rlState.retryAfterSec)} 后再试` } },
      429
    )
  }

  const category: FeedbackCategory = body.category === 'bug' ? 'bug' : 'feature'
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const content = typeof body.content === 'string' ? body.content.trim() : ''

  if (title.length < 2 || title.length > 160) {
    return c.json({ error: { message: '标题长度需在 2~160 字之间' } }, 400)
  }
  if (content.length < 5 || content.length > 5000) {
    return c.json({ error: { message: '反馈内容需在 5~5000 字之间' } }, 400)
  }

  const id = crypto.randomUUID()
  await recordRateLimitHit(c.env.DB, rlDescriptors, rlState, now)
  await c.env.DB.prepare(
    `INSERT INTO user_feedback (id, user_id, category, title, content, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`
  )
    .bind(id, user.id, category, title, content, now, now)
    .run()

  const rewardedCredits = await grantFeedbackSubmitReward(c.env.DB, {
    userId: user.id,
    feedbackId: id,
    title,
    now,
  })

  const item: UserFeedbackDTO = {
    id,
    userId: user.id,
    category,
    title,
    content,
    status: 'open',
    adminReply: null,
    repliedAt: null,
    replyReadAt: null,
    createdAt: now,
    updatedAt: now,
  }

  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, item, rewardedCredits }, 201)
})

communityRoutes.get('/status', async (c) => {
  const rawRange = (c.req.query('range') || '24h').trim()
  const range: PublicStatusRange =
    rawRange === '7d' || rawRange === '30d' ? rawRange : '24h'

  const now = Date.now()
  const bucketMs = range === '24h' ? 3_600_000 : 86_400_000
  const bucketCount = range === '24h' ? 24 : range === '7d' ? 7 : 30

  // Align bucket edges to UTC+8 clock hours/days so labels read cleanly
  const shiftedNow = now + BEIJING_OFFSET_MS
  const currentBucketEndShifted = (Math.floor(shiftedNow / bucketMs) + 1) * bucketMs
  const windowStartMs = currentBucketEndShifted - bucketCount * bucketMs - BEIJING_OFFSET_MS

  const [platform, usersRow, totalSucceededRow, activeQueueRow, rangeJobsRes, noticesRes] =
    await Promise.all([
      getPlatformConfig(c.env.DB),
      c.env.DB.prepare(`SELECT COUNT(*) AS total FROM users WHERE status = 'active'`).first<{
        total: number
      }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total FROM generation_jobs WHERE status = 'succeeded'`
      ).first<{ total: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS total FROM generation_jobs WHERE status IN ('queued', 'processing')`
      ).first<{ total: number }>(),
      c.env.DB.prepare(
        `SELECT
           CAST((created_at - ?) / ? AS INTEGER) AS bucket_idx,
           SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS succeeded_cnt,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt,
           SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_cnt,
           SUM(CASE
             WHEN status = 'succeeded'
               AND finished_at IS NOT NULL
               AND finished_at >= COALESCE(started_at, created_at)
               AND (finished_at - COALESCE(started_at, created_at)) > 0
               AND (finished_at - COALESCE(started_at, created_at)) <= 900000
             THEN (finished_at - COALESCE(started_at, created_at))
             ELSE 0
           END) AS dur_sum_ms,
           SUM(CASE
             WHEN status = 'succeeded'
               AND finished_at IS NOT NULL
               AND finished_at >= COALESCE(started_at, created_at)
               AND (finished_at - COALESCE(started_at, created_at)) > 0
               AND (finished_at - COALESCE(started_at, created_at)) <= 900000
             THEN 1
             ELSE 0
           END) AS dur_cnt
         FROM generation_jobs
         WHERE created_at >= ?
         GROUP BY bucket_idx`
      )
        .bind(windowStartMs, bucketMs, windowStartMs)
        .all<{
          bucket_idx: number
          succeeded_cnt: number
          failed_cnt: number
          cancelled_cnt: number
          dur_sum_ms: number
          dur_cnt: number
        }>(),
      c.env.DB.prepare(
        `SELECT id, title, content, pinned, created_at
         FROM announcements
         WHERE published = 1 AND category = 'service_notice'
         ORDER BY pinned DESC, created_at DESC
         LIMIT 5`
      ).all<{ id: string; title: string; content: string; pinned: number; created_at: number }>(),
    ])

  const buckets = Array.from({ length: bucketCount }, (_, i) => ({
    startMs: windowStartMs + i * bucketMs,
    succeeded: 0,
    failed: 0,
    durationSumMs: 0,
    durationCount: 0,
  }))

  let rangeSucceeded = 0
  let rangeFailed = 0
  let rangeCancelled = 0
  let totalDurMs = 0
  let totalDurCount = 0

  for (const agg of rangeJobsRes.results || []) {
    const idx = Number(agg.bucket_idx)
    const succeeded = Number(agg.succeeded_cnt) || 0
    const failed = Number(agg.failed_cnt) || 0
    const cancelled = Number(agg.cancelled_cnt) || 0
    const durSum = Number(agg.dur_sum_ms) || 0
    const durCnt = Number(agg.dur_cnt) || 0
    rangeSucceeded += succeeded
    rangeFailed += failed
    rangeCancelled += cancelled
    totalDurMs += durSum
    totalDurCount += durCnt
    if (idx >= 0 && idx < bucketCount) {
      const bucket = buckets[idx]!
      bucket.succeeded += succeeded
      bucket.failed += failed
      bucket.durationSumMs += durSum
      bucket.durationCount += durCnt
    }
  }

  const finishedOutcomeCount = rangeSucceeded + rangeFailed
  const successRate =
    finishedOutcomeCount > 0 ? Math.round((rangeSucceeded / finishedOutcomeCount) * 1000) / 10 : null
  const avgDurationSec =
    totalDurCount > 0 ? Math.round((totalDurMs / totalDurCount / 1000) * 10) / 10 : null

  const trend: PublicStatusTrendPoint[] = buckets.map((b) => ({
    label: formatBeijingBucketLabel(b.startMs, range),
    succeeded: b.succeeded,
    failed: b.failed,
    avgDurationSec:
      b.durationCount > 0 ? Math.round((b.durationSumMs / b.durationCount / 1000) * 10) / 10 : null,
  }))

  const payload: PublicServiceStatusDTO = {
    range,
    updatedAt: now,
    maintenance: {
      active: Boolean(platform.maintenanceMode),
      message: platform.maintenanceMessage || '',
    },
    kpis: {
      totalUsers: Number(usersRow?.total) || 0,
      totalSucceeded: Number(totalSucceededRow?.total) || 0,
      rangeSucceeded,
      rangeFailed,
      rangeCancelled,
      successRate,
      avgDurationSec,
      activeQueueCount: Number(activeQueueRow?.total) || 0,
    },
    trend,
    notices: (noticesRes.results || []).map((n) => ({
      id: n.id,
      title: n.title,
      content: n.content,
      pinned: n.pinned === 1,
      createdAt: n.created_at,
    })),
  }

  c.header('Cache-Control', 'public, max-age=30')
  return c.json(payload)
})
