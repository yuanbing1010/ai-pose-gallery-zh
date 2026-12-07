import { DEFAULT_PLATFORM_CONFIG, type UserNotificationKind } from '../shared/studio'
import { getPlatformConfig } from './db'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export const PUBLISH_APPROVAL_REWARD_CREDITS = DEFAULT_PLATFORM_CONFIG.galleryPublishRewardCredits ?? 2
export const MAX_DAILY_PUBLISH_REWARDS = DEFAULT_PLATFORM_CONFIG.galleryPublishDailyLimit ?? 3
export const REMIX_MILESTONE_STEP = DEFAULT_PLATFORM_CONFIG.galleryRemixMilestoneStep ?? 3
export const REMIX_MILESTONE_REWARD_CREDITS = DEFAULT_PLATFORM_CONFIG.galleryRemixRewardCredits ?? 1
export const MAX_DAILY_REMIX_REWARDS = DEFAULT_PLATFORM_CONFIG.galleryRemixDailyLimit ?? 5

function beijingDayStartMs(now: number): number {
  const shifted = now + BEIJING_OFFSET_MS
  return Math.floor(shifted / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS
}

function shortTitle(raw: string | null | undefined, fallback = '画廊作品'): string {
  const clean = (raw || '').replace(/^▼\s*/, '').trim()
  if (!clean) return fallback
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean
}

export async function createUserNotification(
  db: D1Database,
  params: {
    userId: string
    kind: UserNotificationKind
    title: string
    content: string
    linkPath?: string | null
    refId?: string | null
    actorId?: string | null
    now?: number
  }
): Promise<void> {
  const now = params.now ?? Date.now()
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO user_notifications (
          id, user_id, kind, title, content, link_path, ref_id, actor_id, read_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .bind(
        crypto.randomUUID(),
        params.userId,
        params.kind,
        params.title.slice(0, 120),
        params.content.slice(0, 300),
        params.linkPath ?? null,
        params.refId ?? null,
        params.actorId ?? null,
        now
      )
      .run()
  } catch {
    // 通知写入为非关键路径，失败不阻断主流程
  }
}

async function grantRewardCredits(
  db: D1Database,
  params: {
    userId: string
    delta: number
    refId: string
    refPrefixForDailyCap?: 'publish:' | 'remix:' | 'feedback:'
    dailyCap?: number
    note: string
    now: number
  }
): Promise<boolean> {
  if (params.delta <= 0) return false
  if (params.refPrefixForDailyCap) {
    const cap = params.dailyCap ?? 0
    if (cap <= 0) return false
    const dayStart = beijingDayStartMs(params.now)
    const capRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM credit_ledger
         WHERE user_id = ? AND type = 'gallery_reward' AND ref_id LIKE ? AND created_at >= ?`
      )
      .bind(params.userId, `${params.refPrefixForDailyCap}%`, dayStart)
      .first<{ cnt: number }>()
      .catch(() => null)

    if ((capRow?.cnt ?? 0) >= cap) {
      return false
    }
  }

  try {
    const ledgerId = crypto.randomUUID()
    await db.batch([
      db
        .prepare(
          `UPDATE users
           SET credit_balance = credit_balance + ?, updated_at = ?
           WHERE id = ? AND status = 'active'`
        )
        .bind(params.delta, params.now, params.userId),
      db
        .prepare(
          `INSERT INTO credit_ledger (
             id, user_id, delta, balance_after, type, ref_id, note, operator_id, created_at
           ) VALUES (
             ?, ?, ?,
             (SELECT credit_balance FROM users WHERE id = ? AND status = 'active'),
             'gallery_reward', ?, ?, NULL, ?
           )`
        )
        .bind(
          ledgerId,
          params.userId,
          params.delta,
          params.userId,
          params.refId,
          params.note.slice(0, 160),
          params.now
        ),
    ])
    return true
  } catch {
    // 命中 idx_credit_ledger_unique_gallery_reward 说明该奖励已发过，幂等返回 false
    return false
  }
}

/** 管理员审核用户投稿通过 / 驳回时触发：发审核通知 + 首次过审奖励积分 */
export async function handleGalleryReviewOutcome(
  db: D1Database,
  params: {
    itemId: string
    title: string
    authorUserId: string | null
    sourceType: string
    prevStatus: string
    nextStatus: string
    reviewNote?: string
    now?: number
  }
): Promise<void> {
  const { itemId, title, authorUserId, sourceType, prevStatus, nextStatus, reviewNote } = params
  if (!authorUserId || sourceType === 'x_sync' || prevStatus === nextStatus) return
  const now = params.now ?? Date.now()
  const label = shortTitle(title)

  if (nextStatus === 'published') {
    const platform = await getPlatformConfig(db)
    const publishReward = Math.max(
      0,
      Math.floor(platform.galleryPublishRewardCredits ?? PUBLISH_APPROVAL_REWARD_CREDITS)
    )
    const publishCap = Math.max(
      0,
      Math.floor(platform.galleryPublishDailyLimit ?? MAX_DAILY_PUBLISH_REWARDS)
    )
    const rewarded = await grantRewardCredits(db, {
      userId: authorUserId,
      delta: publishReward,
      refId: `publish:${itemId}`,
      refPrefixForDailyCap: 'publish:',
      dailyCap: publishCap,
      note: `画廊投稿过审奖励：${label}`,
      now,
    })
    await createUserNotification(db, {
      userId: authorUserId,
      kind: 'gallery_approved',
      title: `投稿已上架画廊：${label}`,
      content: rewarded
        ? `你的作品已通过审核并公开展示，已自动发放 +${publishReward} 积分奖励！`
        : '你的作品已通过审核并在灵感画廊公开展示，欢迎分享给更多创作者。',
      linkPath: `/gallery?item=${encodeURIComponent(itemId)}`,
      refId: `approved:${itemId}`,
      actorId: 'system',
      now,
    })
  } else if (nextStatus === 'rejected') {
    const reason = (reviewNote || '').trim()
    await createUserNotification(db, {
      userId: authorUserId,
      kind: 'gallery_rejected',
      title: `投稿未通过审核：${label}`,
      content: reason ? `审核说明：${reason}` : '作品未通过画廊公开审核，你可以在「我的投稿」中调整后重新提交。',
      linkPath: '/gallery?tab=mine',
      refId: `rejected:${itemId}:${now}`,
      actorId: 'system',
      now,
    })
  }
}

/** 画廊作品获赞通知（按 user + item + actor 去重，重复点踩点赞不刷屏） */
export async function handleGalleryLikeNotification(
  db: D1Database,
  params: {
    itemId: string
    title: string
    authorUserId: string | null
    actorUserId: string
    actorName: string
    now?: number
  }
): Promise<void> {
  if (!params.authorUserId || params.authorUserId === params.actorUserId) return
  const label = shortTitle(params.title)
  await createUserNotification(db, {
    userId: params.authorUserId,
    kind: 'gallery_like',
    title: `${params.actorName} 赞了你的作品`,
    content: `作品《${label}》收到一个新点赞。`,
    linkPath: `/gallery?item=${encodeURIComponent(params.itemId)}`,
    refId: `like:${params.itemId}`,
    actorId: params.actorUserId,
    now: params.now,
  })
}

/** 画廊评论 / 回复通知 */
export async function handleGalleryCommentNotification(
  db: D1Database,
  params: {
    itemId: string
    title: string
    authorUserId: string | null
    replyToUserId?: string | null
    actorUserId: string
    actorName: string
    commentId: string
    content: string
    now?: number
  }
): Promise<void> {
  const label = shortTitle(params.title)
  const snippet = params.content.length > 60 ? `${params.content.slice(0, 60)}…` : params.content
  const linkPath = `/gallery?item=${encodeURIComponent(params.itemId)}`

  if (params.authorUserId && params.authorUserId !== params.actorUserId) {
    await createUserNotification(db, {
      userId: params.authorUserId,
      kind: 'gallery_comment',
      title: `${params.actorName} 评论了《${label}》`,
      content: snippet,
      linkPath,
      refId: `comment:${params.commentId}`,
      actorId: params.actorUserId,
      now: params.now,
    })
  }

  if (
    params.replyToUserId &&
    params.replyToUserId !== params.actorUserId &&
    params.replyToUserId !== params.authorUserId
  ) {
    await createUserNotification(db, {
      userId: params.replyToUserId,
      kind: 'gallery_comment',
      title: `${params.actorName} 回复了你的评论`,
      content: `在《${label}》下：${snippet}`,
      linkPath,
      refId: `reply:${params.commentId}`,
      actorId: params.actorUserId,
      now: params.now,
    })
  }
}

/** 画廊作品被其他用户「做同款」成功出图时：发通知 + 每满 N 次自动发 +1 积分激励 */
export async function handleGalleryRemixOutcome(
  db: D1Database,
  params: {
    itemId: string
    actorUserId: string
    actorName: string
    now?: number
  }
): Promise<void> {
  const now = params.now ?? Date.now()
  const row = await db
    .prepare(
      `SELECT id, title, author_user_id, source_type, remix_count
       FROM gallery_items
       WHERE id = ? AND status = 'published'`
    )
    .bind(params.itemId)
    .first<{
      id: string
      title: string
      author_user_id: string | null
      source_type: string
      remix_count: number
    }>()
    .catch(() => null)

  if (!row || !row.author_user_id || row.author_user_id === params.actorUserId) return

  const label = shortTitle(row.title)
  const count = Number(row.remix_count || 0)
  const platform = await getPlatformConfig(db)
  const remixStep = Math.max(
    1,
    Math.floor(platform.galleryRemixMilestoneStep ?? REMIX_MILESTONE_STEP)
  )
  const remixReward = Math.max(
    0,
    Math.floor(platform.galleryRemixRewardCredits ?? REMIX_MILESTONE_REWARD_CREDITS)
  )
  const remixCap = Math.max(
    0,
    Math.floor(platform.galleryRemixDailyLimit ?? MAX_DAILY_REMIX_REWARDS)
  )
  let rewarded = false
  if (
    row.source_type !== 'x_sync' &&
    remixReward > 0 &&
    remixCap > 0 &&
    count > 0 &&
    count % remixStep === 0
  ) {
    rewarded = await grantRewardCredits(db, {
      userId: row.author_user_id,
      delta: remixReward,
      refId: `remix:${row.id}:${count}`,
      refPrefixForDailyCap: 'remix:',
      dailyCap: remixCap,
      note: `作品《${label}》被同款达 ${count} 次激励`,
      now,
    })
  }

  await createUserNotification(db, {
    userId: row.author_user_id,
    kind: 'gallery_remix',
    title: rewarded
      ? `《${label}》被同款达 ${count} 次，获得 +${remixReward} 积分`
      : `${params.actorName} 用你的作品做了同款`,
    content: rewarded
      ? `${params.actorName} 刚使用你的作品完成了同款创作，已自动发放 +${remixReward} 积分激励。`
      : `作品《${label}》已累计被同款 ${count} 次。`,
    linkPath: `/gallery?item=${encodeURIComponent(row.id)}`,
    refId: rewarded ? `remix_milestone:${row.id}:${count}` : `remix:${row.id}:${now}`,
    actorId: params.actorUserId,
    now,
  })
}

/** 提交意见反馈奖励（受每日上限与唯一索引约束防刷） */
export async function grantFeedbackSubmitReward(
  db: D1Database,
  params: { userId: string; feedbackId: string; title: string; now?: number }
): Promise<number> {
  const platform = await getPlatformConfig(db)
  const delta = Math.max(
    0,
    Math.floor(platform.feedbackRewardCredits ?? DEFAULT_PLATFORM_CONFIG.feedbackRewardCredits ?? 2)
  )
  const cap = Math.max(
    0,
    Math.floor(platform.feedbackDailyLimit ?? DEFAULT_PLATFORM_CONFIG.feedbackDailyLimit ?? 1)
  )
  if (delta <= 0 || cap <= 0) return 0
  const ok = await grantRewardCredits(db, {
    userId: params.userId,
    delta,
    refId: `feedback:${params.feedbackId}`,
    refPrefixForDailyCap: 'feedback:',
    dailyCap: cap,
    note: `提交意见反馈奖励：${shortTitle(params.title, '意见反馈')}`,
    now: params.now ?? Date.now(),
  })
  return ok ? delta : 0
}

/** 首次绑定微信奖励（每账号终身唯一，解绑重绑不可重复领取） */
export async function grantWechatBindReward(
  db: D1Database,
  params: { userId: string; now?: number }
): Promise<number> {
  const platform = await getPlatformConfig(db)
  const delta = Math.max(
    0,
    Math.floor(
      platform.wechatBindRewardCredits ?? DEFAULT_PLATFORM_CONFIG.wechatBindRewardCredits ?? 10
    )
  )
  if (delta <= 0) return 0
  const ok = await grantRewardCredits(db, {
    userId: params.userId,
    delta,
    refId: `wechat_bind:${params.userId}`,
    note: '首次绑定微信奖励',
    now: params.now ?? Date.now(),
  })
  return ok ? delta : 0
}

/** 首次创建演员卡奖励（每账号终身唯一，删除重建不可重复领取） */
export async function grantFirstCastReward(
  db: D1Database,
  params: { userId: string; characterName: string; now?: number }
): Promise<number> {
  const platform = await getPlatformConfig(db)
  const delta = Math.max(
    0,
    Math.floor(
      platform.firstCastRewardCredits ?? DEFAULT_PLATFORM_CONFIG.firstCastRewardCredits ?? 5
    )
  )
  if (delta <= 0) return 0
  const ok = await grantRewardCredits(db, {
    userId: params.userId,
    delta,
    refId: `first_cast:${params.userId}`,
    note: `首次创建演员卡奖励：@${shortTitle(params.characterName, '演员')}`,
    now: params.now ?? Date.now(),
  })
  return ok ? delta : 0
}
