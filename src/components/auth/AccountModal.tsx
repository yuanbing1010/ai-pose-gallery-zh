import { useEffect, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import {
  ActivityIcon,
  CalendarCheck2Icon,
  CoinsIcon,
  EyeIcon,
  EyeOffIcon,
  FolderCheckIcon,
  FolderDownIcon,
  HistoryIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  LogOutIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  TerminalSquareIcon,
  TicketIcon,
  UserRoundIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  changePasswordApi,
  claimDailyCheckinApi,
  fetchDailyCheckinStatusApi,
  fetchLedgerApi,
} from '@/lib/apiClient'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import {
  clearAutoSaveDirectory,
  getAutoSaveState,
  pickAutoSaveDirectory,
  reauthorizeAutoSaveDirectory,
  setAutoSaveEnabled,
  subscribeAutoSaveChange,
  type AutoSaveState,
} from '@/lib/autoSaveLocal'
import { toast } from '@/lib/notifications'
import { cn } from '@/lib/utils'
import { sanitizeCreditLedgerNote } from '../../../shared/studio'
import { useStudioActions, useStudioShallow, type AccountModalTab } from '@/store/studioStore'
import type { CreditLedgerItem, CreditLedgerType, DailyCheckinStatusDTO } from '@/types/gallery'
import { WechatIcon } from './WechatIcon'
import { WechatQrPanel } from './WechatQrPanel'

const LEDGER_LABELS: Record<CreditLedgerType, string> = {
  register_bonus: '注册赠送',
  daily_checkin: '每日签到',
  gallery_reward: '社区激励',
  redeem_code: '积分兑换',
  admin_adjust: '后台调整',
  generate_deduct: '生图消耗',
  generate_refund: '失败退还',
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function AccountModal() {
  const prefersReduced = useReducedMotion()
  const { user, wechatLogin, platform, accountModalOpen, accountModalTab, totalSucceededCount } =
    useStudioShallow((s) => ({
      user: s.user,
      wechatLogin: s.wechatLogin,
      platform: s.platform,
      accountModalOpen: s.accountModalOpen,
      accountModalTab: s.accountModalTab,
      totalSucceededCount:
        s.accountModalOpen && s.accountModalTab === 'overview'
          ? (s.historyStats?.totalSucceeded ??
            s.history.filter((h) => h.status === 'succeeded').length)
          : 0,
    }))
  const { openAccountModal, closeAccountModal, refreshBootstrap, redeemCode, unbindWechat, logout } =
    useStudioActions()

  const [code, setCode] = useState('')
  const [redeeming, setRedeeming] = useState(false)

  const [ledger, setLedger] = useState<CreditLedgerItem[]>([])
  const [loadingLedger, setLoadingLedger] = useState(false)
  const [ledgerError, setLedgerError] = useState('')
  const [ledgerReloadTick, setLedgerReloadTick] = useState(0)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmNewPassword, setConfirmNewPassword] = useState('')
  const [showCurPwd, setShowCurPwd] = useState(false)
  const [showNewPwd, setShowNewPwd] = useState(false)
  const [showConfirmPwd, setShowConfirmPwd] = useState(false)
  const [savingPwd, setSavingPwd] = useState(false)

  const [bindingWechat, setBindingWechat] = useState(false)
  const [confirmingUnbind, setConfirmingUnbind] = useState(false)
  const [unbindingWechat, setUnbindingWechat] = useState(false)
  const [avatarErrorForUrl, setAvatarErrorForUrl] = useState<string | null>(null)
  const [checkinStatus, setCheckinStatus] = useState<DailyCheckinStatusDTO | null>(null)
  const [loadingCheckin, setLoadingCheckin] = useState(false)
  const [checkinError, setCheckinError] = useState('')
  const [checkinReloadTick, setCheckinReloadTick] = useState(0)
  const [claimingCheckin, setClaimingCheckin] = useState(false)
  const [autoSaveState, setAutoSaveState] = useState<AutoSaveState>({
    supported: false,
    enabled: false,
    directoryName: null,
    permission: 'none',
  })

  const userId = user?.id ?? null
  const [prevCheckinUserId, setPrevCheckinUserId] = useState<string | null>(userId)
  if (userId !== prevCheckinUserId) {
    setPrevCheckinUserId(userId)
    setCheckinStatus(null)
    setCheckinError('')
    setLedger([])
    setLedgerError('')
    setCode('')
  }

  const isDialogOpen = accountModalOpen && Boolean(user)
  useEffect(() => {
    if (isDialogOpen) return
    const timer = window.setTimeout(() => {
      setCode('')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setShowCurPwd(false)
      setShowNewPwd(false)
      setShowConfirmPwd(false)
      setBindingWechat(false)
      setConfirmingUnbind(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [isDialogOpen])

  useEffect(() => {
    if (!accountModalOpen || !userId) return
    let active = true
    const syncAutoSave = () => {
      void getAutoSaveState().then((st) => {
        if (active) setAutoSaveState(st)
      })
    }
    syncAutoSave()
    const unsub = subscribeAutoSaveChange(syncAutoSave)
    return () => {
      active = false
      unsub()
    }
  }, [accountModalOpen, userId])

  useEffect(() => {
    if (!accountModalOpen || !userId || accountModalTab !== 'overview') return
    let active = true
    const timer = window.setTimeout(() => {
      setLoadingCheckin((prev) => (checkinStatus === null ? true : prev))
      setCheckinError('')
      void fetchDailyCheckinStatusApi()
        .then((res) => {
          if (active) setCheckinStatus(res)
        })
        .catch((err) => {
          if (active) {
            setCheckinError(err instanceof Error ? err.message : '签到状态加载失败')
          }
        })
        .finally(() => {
          if (active) setLoadingCheckin(false)
        })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
    // checkinStatus 仅用于首屏判断是否展示初始加载态，不作为依赖避免重复触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountModalOpen, accountModalTab, userId, checkinReloadTick])

  const handleDailyCheckin = async () => {
    if (
      claimingCheckin ||
      !checkinStatus ||
      checkinStatus.checkedInToday ||
      checkinStatus.baseRewardCredits <= 0
    ) {
      return
    }
    setClaimingCheckin(true)
    try {
      const res = await claimDailyCheckinApi()
      setCheckinStatus((prev) => ({
        checkedInToday: true,
        todayDate: res.checkinDate,
        streakDays: res.streakDays,
        totalCheckins: res.totalCheckins,
        rewardCredits: res.credits,
        nextRewardCredits: res.nextRewardCredits,
        baseRewardCredits: prev?.baseRewardCredits ?? res.credits,
        streakBonusCredits: prev?.streakBonusCredits ?? 0,
        streakMaxDays: prev?.streakMaxDays ?? 7,
        recentDates: [res.checkinDate, ...(prev?.recentDates || []).filter((d) => d !== res.checkinDate)],
      }))
      window.dispatchEvent(new CustomEvent('castdeck:checkin-claimed'))
      await refreshBootstrap()
      toast.success(
        `签到成功，获得 +${res.credits.toLocaleString('zh-CN')} 积分（连续 ${res.streakDays} 天）`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '签到失败')
    } finally {
      setClaimingCheckin(false)
    }
  }

  useEffect(() => {
    if (!accountModalOpen || !userId || accountModalTab !== 'ledger') return
    let active = true
    const run = async () => {
      setLoadingLedger(true)
      setLedgerError('')
      try {
        const res = await fetchLedgerApi(50)
        if (active) setLedger(res.items)
      } catch (err) {
        if (active) setLedgerError(err instanceof Error ? err.message : '积分流水加载失败')
      } finally {
        if (active) setLoadingLedger(false)
      }
    }
    const timer = window.setTimeout(() => {
      void run()
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [accountModalOpen, accountModalTab, userId, ledgerReloadTick])

  const hasPassword = user?.hasPassword !== false
  const wechatReady = Boolean(wechatLogin.enabled && wechatLogin.configured)
  const showAvatar = Boolean(user?.avatarUrl && avatarErrorForUrl !== user.avatarUrl)

  const handleRedeem = async (e: FormEvent) => {
    e.preventDefault()
    if (!code.trim()) {
      toast.error('请输入积分兑换码')
      return
    }
    setRedeeming(true)
    try {
      const res = await redeemCode(code.trim())
      setCode('')
      toast.success(
        `兑换成功，获得 ${res.credits.toLocaleString('zh-CN')} 积分，当前余额 ${res.creditBalance.toLocaleString('zh-CN')} 积分`
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '兑换失败')
    } finally {
      setRedeeming(false)
    }
  }

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (hasPassword && !currentPassword) {
      toast.error('请输入当前密码')
      return
    }
    if (newPassword.length < 6) {
      toast.error('新密码长度至少为 6 位')
      return
    }
    if (newPassword !== confirmNewPassword) {
      toast.error('两次输入的新密码不一致')
      return
    }
    setSavingPwd(true)
    try {
      await changePasswordApi({
        ...(hasPassword ? { currentPassword } : {}),
        newPassword,
      })
      setCurrentPassword('')
      setNewPassword('')
      setConfirmNewPassword('')
      setShowCurPwd(false)
      setShowNewPwd(false)
      setShowConfirmPwd(false)
      await refreshBootstrap()
      toast.success(hasPassword ? '密码已修改' : '登录密码已设置')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改失败')
    } finally {
      setSavingPwd(false)
    }
  }

  const handleUnbindWechat = async () => {
    setUnbindingWechat(true)
    try {
      await unbindWechat()
      setConfirmingUnbind(false)
      toast.success('已解除微信账号绑定')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '解绑失败')
    } finally {
      setUnbindingWechat(false)
    }
  }

  const [loggingOut, setLoggingOut] = useState(false)

  const handleLogout = async () => {
    if (loggingOut) return
    setLoggingOut(true)
    try {
      await logout()
      toast.success('已退出登录')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '退出登录失败，请稍后重试')
    } finally {
      setLoggingOut(false)
    }
  }

  const tabs: Array<{ id: AccountModalTab; label: string; icon: typeof UserRoundIcon }> = [
    { id: 'overview', label: '账户概览', icon: UserRoundIcon },
    { id: 'redeem', label: '积分兑换', icon: TicketIcon },
    { id: 'ledger', label: '积分流水', icon: HistoryIcon },
    { id: 'security', label: '安全设置', icon: KeyRoundIcon },
  ]

  return (
    <Dialog
      open={accountModalOpen && Boolean(user)}
      onOpenChange={(open) => {
        if (!open) {
          setCurrentPassword('')
          setNewPassword('')
          setConfirmNewPassword('')
          setShowCurPwd(false)
          setShowNewPwd(false)
          setShowConfirmPwd(false)
          setBindingWechat(false)
          setConfirmingUnbind(false)
          closeAccountModal()
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl overflow-y-auto rounded-2xl p-4 sm:max-w-xl sm:p-5">
        {user ? (
        <>
        <DialogHeader className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-11 sm:pr-10">
            <DialogTitle className="flex min-w-0 items-center gap-2 text-base font-extrabold">
              {showAvatar && user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarErrorForUrl(user.avatarUrl || null)}
                  className="size-7 shrink-0 rounded-full border border-border object-cover"
                />
              ) : null}
              <span className="truncate">{user.displayName}</span>
              {user.role === 'admin' && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-xs font-semibold text-background">
                  <ShieldCheckIcon className="size-3" />
                  管理员
                </span>
              )}
              {user.wechatBound && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#07C160]/12 px-2 py-0.5 text-xs font-semibold text-[#059449] dark:text-[#34D399]">
                  <WechatIcon className="size-3" />
                  <span>微信已绑定</span>
                </span>
              )}
            </DialogTitle>
            <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#E5A918]/40 bg-[#E5A918]/12 px-3 py-1 font-mono text-xs font-bold text-[#855B00] dark:text-[#F5C443]">
              <CoinsIcon className="size-3.5" />
              <span>{user.creditBalance.toLocaleString('zh-CN')} 积分</span>
            </div>
          </div>
          <DialogDescription className="truncate font-mono text-xs text-muted-foreground">
            @{user.username}
            {user.email ? ` · ${user.email}` : ''}
            {user.wechatBound && user.wechatNickname ? ` · 微信：${user.wechatNickname}` : ''}
          </DialogDescription>
        </DialogHeader>

        {/* 选项卡 */}
        <div role="tablist" aria-label="账户管理功能分区" className="ks-recess grid grid-cols-4 gap-1 rounded-xl border border-border p-1">
          {tabs.map((t) => {
            const Icon = t.icon
            const active = accountModalTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setBindingWechat(false)
                  setConfirmingUnbind(false)
                  openAccountModal(t.id)
                }}
                className={cn(
                  'relative flex h-9 cursor-pointer items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold whitespace-nowrap transition-colors sm:h-8 sm:px-2',
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="account-modal-tab-pill"
                    transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                    className="ks-paper-keycap pointer-events-none absolute inset-0 rounded-lg bg-card dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/35"
                  />
                )}
                <Icon className="relative z-10 hidden size-3.5 shrink-0 sm:inline" />
                <span className="relative z-10">{t.label}</span>
              </button>
            )
          })}
        </div>

        {accountModalTab === 'overview' && (() => {
          const checkinUnavailable = Boolean(checkinStatus && checkinStatus.baseRewardCredits <= 0)
          const checkinDisabled =
            (loadingCheckin && !checkinStatus) ||
            claimingCheckin ||
            !checkinStatus ||
            checkinStatus.checkedInToday ||
            checkinUnavailable
          const hasStreakBonus = Boolean(
            checkinStatus &&
              checkinStatus.baseRewardCredits > 0 &&
              checkinStatus.streakBonusCredits > 0 &&
              checkinStatus.streakMaxDays >= 2
          )
          const streakLadderDays =
            hasStreakBonus && checkinStatus && checkinStatus.streakMaxDays <= 7
              ? Array.from({ length: checkinStatus.streakMaxDays }, (_, i) => i + 1)
              : []
          const achievedLadderDays = checkinStatus
            ? Math.min(checkinStatus.streakDays, checkinStatus.streakMaxDays)
            : 0
          const todayLadderDay = checkinStatus
            ? Math.min(
                checkinStatus.checkedInToday ? checkinStatus.streakDays : checkinStatus.streakDays + 1,
                checkinStatus.streakMaxDays
              )
            : 1

          return (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="relative overflow-hidden rounded-xl border border-[#E5A918]/35 bg-gradient-to-br from-[#FAF8F4] via-card to-[#E5A918]/[0.08] p-4 dark:from-[#1B1A16] dark:via-card dark:to-[#E5A918]/[0.09]">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>可用积分余额</span>
                </div>
                <div className="mt-1.5 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                  {user.creditBalance.toLocaleString('zh-CN')}
                </div>
                <button
                  type="button"
                  onClick={() => openAccountModal('redeem')}
                  className="mt-2 cursor-pointer text-xs font-semibold text-[#C42F16] hover:underline dark:text-[#FF7A63]"
                >
                  使用兑换码充值 →
                </button>
              </div>
              <div className="relative overflow-hidden rounded-xl border border-border bg-gradient-to-br from-[#FAF8F4] to-card p-4 dark:from-[#1B1A16] dark:to-card">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>成功成图</span>
                  <span className="hidden text-xs text-[#116E65] sm:inline dark:text-[#4FD1C5]">作品归档</span>
                </div>
                <div className="mt-1.5 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                  {totalSucceededCount.toLocaleString('zh-CN')}
                </div>
                <Link
                  to="/works"
                  onClick={() => closeAccountModal()}
                  className="mt-2 inline-block text-xs font-semibold text-[#116E65] hover:underline dark:text-[#4FD1C5]"
                >
                  前往我的作品 →
                </Link>
              </div>
            </div>

            {/* 每日签到领积分 */}
            <div className="space-y-3 rounded-xl border border-border bg-[#FAF8F4] px-3.5 py-3 dark:bg-muted/30">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-foreground">
                    <CalendarCheck2Icon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
                    <span>每日签到</span>
                    {checkinStatus && checkinStatus.streakDays > 0 && (
                      <span className="rounded-full bg-[#E5A918]/15 px-2 py-0.5 font-mono text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                        连续 {checkinStatus.streakDays} 天
                      </span>
                    )}
                  </div>
                  <p className={cn('text-xs', checkinError && !checkinStatus ? 'text-destructive' : 'text-muted-foreground')}>
                    {loadingCheckin && !checkinStatus
                      ? '正在读取签到状态…'
                      : checkinError && !checkinStatus
                        ? checkinError
                        : checkinUnavailable
                          ? '每日签到领积分暂未开启'
                          : checkinStatus?.checkedInToday
                            ? hasStreakBonus
                              ? `今日已领 ${checkinStatus.rewardCredits.toLocaleString('zh-CN')} 积分 · 明日连签可领 ${checkinStatus.nextRewardCredits.toLocaleString('zh-CN')} 积分`
                              : `今日已完成签到 · 累计签到 ${checkinStatus.totalCheckins} 天`
                            : checkinStatus
                              ? hasStreakBonus
                                ? checkinStatus.nextRewardCredits > checkinStatus.rewardCredits
                                  ? `今日可领 ${checkinStatus.rewardCredits.toLocaleString('zh-CN')} 积分 · 明日连签可领 ${checkinStatus.nextRewardCredits.toLocaleString('zh-CN')} 积分`
                                  : `今日可领 ${checkinStatus.rewardCredits.toLocaleString('zh-CN')} 积分（已达连签上限）`
                                : `每日签到可领 ${checkinStatus.rewardCredits.toLocaleString('zh-CN')} 积分 · 累计签到 ${checkinStatus.totalCheckins} 天`
                              : '正在读取签到状态…'}
                  </p>
                </div>
                {checkinError && !checkinStatus ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCheckinReloadTick((n) => n + 1)}
                    className="h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold"
                  >
                    <RotateCcwIcon className="size-3" />
                    <span>重试</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={checkinDisabled}
                    onClick={() => void handleDailyCheckin()}
                    className={cn(
                      'h-8 min-w-[104px] shrink-0 rounded-full px-3.5 text-xs font-semibold tabular-nums',
                      checkinDisabled
                        ? 'border border-border bg-secondary text-muted-foreground'
                        : 'skin-accent-btn border-0 text-white'
                    )}
                  >
                    {claimingCheckin ? (
                      <LoaderCircleIcon className="size-3.5 animate-spin" />
                    ) : loadingCheckin || !checkinStatus ? (
                      '读取中…'
                    ) : checkinStatus.checkedInToday ? (
                      '今日已签'
                    ) : checkinUnavailable ? (
                      '暂未开启'
                    ) : (
                      `立即签到 +${checkinStatus.rewardCredits}`
                    )}
                  </Button>
                )}
              </div>

              {hasStreakBonus && checkinStatus && (
                streakLadderDays.length > 0 ? (
                  <div className="grid grid-cols-4 gap-1.5 border-t border-border/70 pt-2.5 sm:grid-cols-7">
                    {streakLadderDays.map((day) => {
                      const dayCredits =
                        checkinStatus.baseRewardCredits +
                        (day - 1) * checkinStatus.streakBonusCredits
                      const isDone = day <= achievedLadderDays
                      const isTodayPending =
                        !checkinStatus.checkedInToday && day === todayLadderDay
                      return (
                        <div
                          key={day}
                          className={cn(
                            'flex flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-center transition-colors',
                            isDone
                              ? 'border-[#E5A918]/45 bg-[#E5A918]/12 text-[#855B00] dark:border-[#E5A918]/40 dark:bg-[#E5A918]/15 dark:text-[#F5C443]'
                              : isTodayPending
                                ? 'border-[#C42F16]/50 bg-[#C42F16]/[0.07] text-foreground dark:border-[#FF7A63]/50 dark:bg-[#FF7A63]/10'
                                : 'border-border/70 bg-card/70 text-muted-foreground'
                          )}
                        >
                          <span className="text-xs leading-tight font-medium">D{day}</span>
                          <span className="mt-0.5 font-mono text-xs leading-tight font-bold tabular-nums">
                            +{dayCredits}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <p className="border-t border-border/70 pt-2 font-mono text-xs text-muted-foreground">
                    连续签到每日递增 +{checkinStatus.streakBonusCredits} 积分，第 {checkinStatus.streakMaxDays} 天起封顶 +
                    {(
                      checkinStatus.baseRewardCredits +
                      (checkinStatus.streakMaxDays - 1) * checkinStatus.streakBonusCredits
                    ).toLocaleString('zh-CN')}{' '}
                    积分
                  </p>
                )
              )}
            </div>

            {/* 生成后自动保存到本地文件夹 */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-[#FAF8F4] px-3.5 py-3 dark:bg-muted/30">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                  {autoSaveState.enabled && autoSaveState.permission === 'granted' ? (
                    <FolderCheckIcon className="size-4 text-[#116E65] dark:text-[#4FD1C5]" />
                  ) : (
                    <FolderDownIcon className="size-4 text-muted-foreground" />
                  )}
                  <span>本地自动保存</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {!autoSaveState.supported
                    ? '仅桌面版 Chrome / Edge 支持绑定本地文件夹自动保存'
                    : autoSaveState.directoryName
                      ? autoSaveState.enabled
                        ? autoSaveState.permission === 'granted'
                          ? `已开启 · 自动保存到「${autoSaveState.directoryName}」`
                          : `权限需续期 · 文件夹「${autoSaveState.directoryName}」`
                        : `已暂停 · 文件夹「${autoSaveState.directoryName}」`
                      : '绑定本地文件夹后，作品生成完成即自动写入本地磁盘'}
                </p>
              </div>
              {autoSaveState.supported && (
                <div className="flex shrink-0 items-center gap-1.5">
                  {autoSaveState.directoryName &&
                    autoSaveState.enabled &&
                    autoSaveState.permission !== 'granted' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void reauthorizeAutoSaveDirectory().then(setAutoSaveState)}
                        className="h-8 rounded-full px-3 text-xs"
                      >
                        重新授权
                      </Button>
                    )}
                  {autoSaveState.directoryName && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const nextEnabled = !autoSaveState.enabled
                        void setAutoSaveEnabled(nextEnabled).then((st) => {
                          setAutoSaveState(st)
                          if (nextEnabled && st.enabled) {
                            toast.success('已开启本地自动保存')
                          } else if (!nextEnabled && !st.enabled) {
                            toast.info('已暂停本地自动保存')
                          }
                        })
                      }}
                      className="h-8 rounded-full px-3 text-xs"
                    >
                      {autoSaveState.enabled ? '暂停' : '开启'}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      void pickAutoSaveDirectory().then((st) => {
                        if (st) setAutoSaveState(st)
                      })
                    }
                    className="h-8 rounded-full px-3 text-xs"
                  >
                    {autoSaveState.directoryName ? '更换目录' : '选择文件夹'}
                  </Button>
                  {autoSaveState.directoryName && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void clearAutoSaveDirectory().then(setAutoSaveState)}
                      className="h-8 rounded-full px-2 text-xs text-muted-foreground hover:text-destructive"
                    >
                      解绑
                    </Button>
                  )}
                </div>
              )}
            </div>

            {((wechatReady && !user.wechatBound) || (user.wechatBound && !hasPassword)) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#FAF8F4] px-3.5 py-2.5 text-xs dark:bg-muted/30">
                <div className="flex min-w-0 items-center gap-2">
                  <WechatIcon className="size-4 text-[#07C160]" />
                  <span className="truncate text-muted-foreground">
                    {user.wechatBound
                      ? '尚未设置登录密码，建议补充密码以便账号登录'
                      : '尚未绑定微信，绑定后支持微信扫码快捷登录'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openAccountModal('security')}
                  className="shrink-0 cursor-pointer font-semibold text-[#059449] hover:underline dark:text-[#34D399]"
                >
                  {user.wechatBound ? '设置密码 →' : '立即绑定 →'}
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                {user.role === 'admin' && (
                  <Button variant="outline" size="sm" asChild className="rounded-xl text-xs">
                    <Link to="/admin" onClick={() => closeAccountModal()}>
                      <TerminalSquareIcon className="size-3.5" />
                      管理控制台
                    </Link>
                  </Button>
                )}
                <Button variant="outline" size="sm" asChild className="rounded-xl text-xs">
                  <Link to="/status" onClick={() => closeAccountModal()}>
                    <ActivityIcon className="size-3.5" />
                    服务状态
                  </Link>
                </Button>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="rounded-xl text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <LogOutIcon className="size-3.5" />
                {loggingOut ? '退出中…' : '退出登录'}
              </Button>
            </div>
          </div>
          )
        })()}

        {accountModalTab === 'redeem' && (
          <form onSubmit={handleRedeem} className="space-y-4">
            <div className="rounded-xl border border-border bg-[#FAF8F4] p-4 text-xs leading-relaxed text-muted-foreground dark:bg-muted/30">
              输入管理员发放的积分兑换码（例如 <code className="font-mono font-semibold text-foreground">CAST-XXXX-XXXX</code>），积分将立即充入当前账号。如暂无兑换码，请联系站点管理员或通过社区活动获取。
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="redeem-code-input" className="text-xs font-semibold">
                积分兑换码
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="redeem-code-input"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  enterKeyHint="done"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="CAST-XXXX-XXXX"
                  className="h-10 rounded-xl font-mono text-base uppercase sm:text-xs"
                />
                <Button
                  type="submit"
                  disabled={redeeming}
                  className="skin-accent-btn h-10 shrink-0 rounded-xl border-0 px-5 text-xs font-bold text-white"
                >
                  {redeeming ? (
                    <>
                      <LoaderCircleIcon className="size-4 animate-spin" />
                      <span>兑换中…</span>
                    </>
                  ) : (
                    '立即兑换'
                  )}
                </Button>
              </div>
            </div>

            {/* 免费获取积分引导：避免零积分用户陷入纯兑换码死胡同 */}
            {((platform.dailyCheckinCredits ?? 0) > 0 ||
              (platform.galleryPublishRewardCredits ?? 0) > 0 ||
              (platform.firstCastRewardCredits ?? 0) > 0 ||
              (platform.feedbackRewardCredits ?? 0) > 0) && (
              <div className="space-y-2 rounded-xl border border-[#E5A918]/35 bg-[#E5A918]/8 p-3.5 text-xs">
                <div className="font-semibold text-foreground">免费获取积分途径</div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {(platform.dailyCheckinCredits ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => openAccountModal('overview')}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left transition-colors hover:border-[#855B00]/50"
                    >
                      <span className="font-medium text-foreground">每日签到领积分</span>
                      <span className="font-mono font-bold text-[#855B00] dark:text-[#F5C443]">
                        +{platform.dailyCheckinCredits}
                      </span>
                    </button>
                  )}
                  {(platform.galleryPublishRewardCredits ?? 0) > 0 && (
                    <Link
                      to="/works"
                      onClick={closeAccountModal}
                      className="flex items-center justify-between rounded-lg border border-border/80 bg-card px-2.5 py-2 transition-colors hover:border-[#855B00]/50"
                    >
                      <span className="font-medium text-foreground">投稿画廊过审</span>
                      <span className="font-mono font-bold text-[#855B00] dark:text-[#F5C443]">
                        +{platform.galleryPublishRewardCredits}
                      </span>
                    </Link>
                  )}
                  {(platform.firstCastRewardCredits ?? 0) > 0 && (
                    <Link
                      to="/cast"
                      onClick={closeAccountModal}
                      className="flex items-center justify-between rounded-lg border border-border/80 bg-card px-2.5 py-2 transition-colors hover:border-[#855B00]/50"
                    >
                      <span className="font-medium text-foreground">创建首张演员卡</span>
                      <span className="font-mono font-bold text-[#855B00] dark:text-[#F5C443]">
                        +{platform.firstCastRewardCredits}
                      </span>
                    </Link>
                  )}
                  {(platform.feedbackRewardCredits ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        closeAccountModal()
                        window.dispatchEvent(new CustomEvent('castdeck-open-feedback'))
                      }}
                      className="flex cursor-pointer items-center justify-between rounded-lg border border-border/80 bg-card px-2.5 py-2 text-left transition-colors hover:border-[#855B00]/50"
                    >
                      <span className="font-medium text-foreground">通知中心提反馈</span>
                      <span className="font-mono font-bold text-[#855B00] dark:text-[#F5C443]">
                        +{platform.feedbackRewardCredits}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </form>
        )}

        {accountModalTab === 'ledger' && (
          <div className="space-y-2">
            {loadingLedger ? (
              <div className="flex items-center justify-center py-8 text-xs text-muted-foreground">
                <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
                正在加载流水记录…
              </div>
            ) : ledgerError ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-destructive/35 bg-destructive/10 py-6 text-center text-xs text-destructive">
                <span>{ledgerError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setLedgerReloadTick((n) => n + 1)}
                  className="h-7 rounded-lg text-xs text-foreground"
                >
                  <RotateCcwIcon className="size-3" />
                  <span>重试加载</span>
                </Button>
              </div>
            ) : ledger.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">暂无积分变动记录</div>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border sm:max-h-72 sm:overflow-y-auto">
                {ledger.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-medium text-foreground">
                          {LEDGER_LABELS[item.type]}
                        </span>
                        <span className="truncate text-muted-foreground">
                          {sanitizeCreditLedgerNote(item.note)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {formatTime(item.createdAt)} · 余额 {item.balanceAfter.toLocaleString('zh-CN')}
                      </div>
                    </div>
                    <span
                      className={cn(
                        'shrink-0 font-mono text-sm font-bold tabular-nums',
                        item.delta >= 0
                          ? 'text-[#116E65] dark:text-[#4FD1C5]'
                          : 'text-[#C42F16] dark:text-[#FF7A63]'
                      )}
                    >
                      {item.delta >= 0
                        ? `+${item.delta.toLocaleString('zh-CN')}`
                        : item.delta.toLocaleString('zh-CN')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {accountModalTab === 'security' && (
          bindingWechat && wechatReady ? (
            <WechatQrPanel
              intent="bind"
              title="扫码绑定微信账号"
              subtitle="绑定后可直接使用微信扫码快捷登录当前账号"
              backLabel="返回安全设置"
              onBack={() => setBindingWechat(false)}
            />
          ) : (
            <div className="space-y-4">
              {(wechatReady || user.wechatBound) && (
                <div className="rounded-xl border border-border bg-[#FAF8F4] p-3.5 dark:bg-muted/30">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#07C160]/15 text-[#059449] dark:text-[#34D399]">
                        <WechatIcon className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-foreground">
                          {user.wechatBound ? '已绑定微信账号' : '绑定微信账号'}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          {user.wechatBound
                            ? `微信昵称：${user.wechatNickname || '微信用户'}`
                            : '绑定后可直接使用微信扫码快捷登录'}
                        </div>
                      </div>
                    </div>

                    {user.wechatBound ? (
                      confirmingUnbind ? (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={unbindingWechat || !hasPassword}
                            onClick={() => void handleUnbindWechat()}
                            className="h-7 rounded-lg text-xs"
                          >
                            {unbindingWechat ? (
                              <LoaderCircleIcon className="size-3 animate-spin" />
                            ) : null}
                            <span>确认解绑</span>
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={unbindingWechat}
                            onClick={() => setConfirmingUnbind(false)}
                            className="h-7 rounded-lg text-xs"
                          >
                            取消
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!hasPassword}
                          onClick={() => setConfirmingUnbind(true)}
                          className="h-7 rounded-lg text-xs"
                        >
                          解除绑定
                        </Button>
                      )
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setBindingWechat(true)}
                        className="h-7 rounded-lg bg-[#07C160] text-xs font-semibold text-white hover:bg-[#06AD56]"
                      >
                        <WechatIcon className="size-3.5" />
                        <span>立即扫码绑定</span>
                      </Button>
                    )}
                  </div>

                  {user.wechatBound && !hasPassword && (
                    <div className="mt-2.5 rounded-lg border border-[#E5A918]/40 bg-[#E5A918]/12 px-2.5 py-1.5 text-xs text-[#855B00] dark:text-[#F5C443]">
                      解绑微信前请先在下方设置账号登录密码，以免解绑后无法登录。
                    </div>
                  )}
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-3.5">
                {!hasPassword && (
                  <div className="rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                    当前账号通过微信快捷注册，尚未设置密码。设置后可使用用户名{' '}
                    <code className="font-mono font-semibold text-foreground">@{user.username}</code> + 密码登录。
                  </div>
                )}

                {hasPassword && (
                  <div className="space-y-1.5">
                    <Label htmlFor="acct-cur-pwd" className="text-xs font-semibold">
                      当前密码
                    </Label>
                    <div className="relative">
                      <Input
                        id="acct-cur-pwd"
                        type={showCurPwd ? 'text' : 'password'}
                        autoComplete="current-password"
                        enterKeyHint="next"
                        placeholder="输入当前密码"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                      />
                      <button
                        type="button"
                        aria-label={showCurPwd ? '隐藏当前密码' : '显示当前密码'}
                        onClick={() => setShowCurPwd((v) => !v)}
                        className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                      >
                        {showCurPwd ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="acct-new-pwd" className="text-xs font-semibold">
                      {hasPassword ? '新密码' : '设置登录密码'}
                    </Label>
                    <div className="relative">
                      <Input
                        id="acct-new-pwd"
                        type={showNewPwd ? 'text' : 'password'}
                        autoComplete="new-password"
                        enterKeyHint="next"
                        placeholder="至少 6 位字符"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                      />
                      <button
                        type="button"
                        aria-label={showNewPwd ? '隐藏新密码' : '显示新密码'}
                        onClick={() => setShowNewPwd((v) => !v)}
                        className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                      >
                        {showNewPwd ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acct-confirm-pwd" className="text-xs font-semibold">
                      确认密码
                    </Label>
                    <div className="relative">
                      <Input
                        id="acct-confirm-pwd"
                        type={showConfirmPwd ? 'text' : 'password'}
                        autoComplete="new-password"
                        enterKeyHint="done"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="再次输入密码"
                        className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                      />
                      <button
                        type="button"
                        aria-label={showConfirmPwd ? '隐藏确认密码' : '显示确认密码'}
                        onClick={() => setShowConfirmPwd((v) => !v)}
                        className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                      >
                        {showConfirmPwd ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
                <Button type="submit" disabled={savingPwd} className="h-9 w-full rounded-xl text-xs font-bold">
                  {savingPwd ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
                  <span>{hasPassword ? '保存新密码' : '设置登录密码'}</span>
                </Button>
              </form>
            </div>
          )
        )}
        </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
