import { useCallback, useEffect, useState } from 'react'
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
} from 'lucide-react'
import { WechatIcon } from '@/components/auth/WechatIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  fetchAdminSettingsApi,
  fetchAdminWechatApi,
  updateAdminSettingsApi,
  updateAdminWechatApi,
} from '@/lib/adminApiClient'
import { toast } from '@/lib/notifications'
import type {
  AdminWechatConfigDTO,
  PlatformConfig,
} from '@/types/gallery'
import {
  AdminBadge,
  AdminField,
  AdminPageHeader,
  AdminPanel,
} from '../AdminPrimitives'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_INPUT_CLS,
  ADMIN_TEXT_INPUT_CLS,
  type AdminConfirmAction,
} from '../auditHelpers'
import { InviteCodesPanel } from './InviteCodesPanel'

interface AdminAccessTabProps {
  reloadTick: number
  onLoadingChange: (loading: boolean) => void
  onConfirm: (action: AdminConfirmAction) => void
  onRefreshBootstrap: () => Promise<void>
  onDirtyChange?: (dirty: boolean) => void
}

export function AdminAccessTab({
  reloadTick,
  onLoadingChange,
  onConfirm,
  onRefreshBootstrap,
  onDirtyChange,
}: AdminAccessTabProps) {
  const [platformCfg, setPlatformCfg] = useState<PlatformConfig | null>(null)
  const [savedPlatformJson, setSavedPlatformJson] = useState('')
  const [savingPlatform, setSavingPlatform] = useState(false)

  const [wechatCfg, setWechatCfg] = useState<AdminWechatConfigDTO | null>(null)
  const [wechatExpanded, setWechatExpanded] = useState(false)
  const [wechatAppIdInput, setWechatAppIdInput] = useState('')
  const [wechatAppSecretInput, setWechatAppSecretInput] = useState('')
  const [wechatCallbackBaseInput, setWechatCallbackBaseInput] = useState('')
  const [wechatEnabledInput, setWechatEnabledInput] = useState(false)
  const [showWechatSecret, setShowWechatSecret] = useState(false)
  const [savingWechat, setSavingWechat] = useState(false)
  const [loadError, setLoadError] = useState('')

  const loadData = useCallback(async () => {
    onLoadingChange(true)
    setLoadError('')
    try {
      const [sRes, wRes] = await Promise.all([
        fetchAdminSettingsApi(),
        fetchAdminWechatApi(),
      ])
      setPlatformCfg(sRes.platform)
      setSavedPlatformJson(JSON.stringify(sRes.platform))
      setWechatCfg(wRes.wechat)
      setWechatEnabledInput(wRes.wechat.enabled)
      setWechatAppIdInput(wRes.wechat.appId)
      setWechatAppSecretInput('')
      setWechatCallbackBaseInput(wRes.wechat.callbackBaseUrl)
      setShowWechatSecret(false)
      if (wRes.wechat.enabled || wRes.wechat.appId || wRes.wechat.hasAppSecret) {
        setWechatExpanded(true)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加载准入与生图策略失败'
      setLoadError(msg)
      toast.error(msg)
    } finally {
      onLoadingChange(false)
    }
  }, [onLoadingChange])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadData, reloadTick])

  const platformDirty = Boolean(
    platformCfg && savedPlatformJson && JSON.stringify(platformCfg) !== savedPlatformJson
  )
  const wechatDirty = Boolean(
    wechatCfg &&
      (wechatEnabledInput !== wechatCfg.enabled ||
        wechatAppIdInput.trim() !== wechatCfg.appId ||
        wechatCallbackBaseInput.trim() !== wechatCfg.callbackBaseUrl ||
        wechatAppSecretInput.trim() !== '')
  )

  useEffect(() => {
    onDirtyChange?.(platformDirty || wechatDirty)
    return () => onDirtyChange?.(false)
  }, [platformDirty, wechatDirty, onDirtyChange])

  if (!platformCfg) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          eyebrow="SECTION 08 // ACCESS & REWARDS POLICY"
          title="准入与全局配置"
          description={loadError ? '加载平台准入与微信登录配置失败。' : '正在加载平台准入与微信登录配置…'}
        />
        {loadError && (
          <div className="flex items-center justify-between gap-3 border border-red-500/50 bg-red-500/5 px-4 py-3 text-xs text-red-700 dark:text-red-300">
            <span>{loadError}</span>
            <Button type="button" size="sm" variant="outline" className={ADMIN_BTN_CLS} onClick={() => void loadData()}>
              重试加载
            </Button>
          </div>
        )}
      </div>
    )
  }

  const handleSavePlatform = async () => {
    setSavingPlatform(true)
    try {
      const res = await updateAdminSettingsApi({
        allowRegistration: platformCfg.allowRegistration,
        requireInviteCode: Boolean(platformCfg.requireInviteCode),
        inviteCodeHint: platformCfg.inviteCodeHint ?? '',
        registerBonusCredits: platformCfg.registerBonusCredits,
        dailyCheckinCredits: platformCfg.dailyCheckinCredits ?? 100,
        dailyCheckinStreakBonus: platformCfg.dailyCheckinStreakBonus ?? 20,
        dailyCheckinStreakMaxDays: platformCfg.dailyCheckinStreakMaxDays ?? 7,
        galleryPublishRewardCredits: platformCfg.galleryPublishRewardCredits ?? 20,
        galleryPublishDailyLimit: platformCfg.galleryPublishDailyLimit ?? 3,
        galleryRemixMilestoneStep: platformCfg.galleryRemixMilestoneStep ?? 3,
        galleryRemixRewardCredits: platformCfg.galleryRemixRewardCredits ?? 10,
        galleryRemixDailyLimit: platformCfg.galleryRemixDailyLimit ?? 5,
        feedbackRewardCredits: platformCfg.feedbackRewardCredits ?? 20,
        feedbackDailyLimit: platformCfg.feedbackDailyLimit ?? 1,
        wechatBindRewardCredits: platformCfg.wechatBindRewardCredits ?? 0,
        firstCastRewardCredits: platformCfg.firstCastRewardCredits ?? 50,
        maintenanceMode: Boolean(platformCfg.maintenanceMode),
        maintenanceMessage: platformCfg.maintenanceMessage ?? '',
        sfwMode: platformCfg.sfwMode !== false,
      })
      setPlatformCfg(res.platform)
      setSavedPlatformJson(JSON.stringify(res.platform))
      await onRefreshBootstrap()
      toast.success('准入与积分奖励配置已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSavingPlatform(false)
    }
  }

  const handleSaveWechat = async () => {
    setSavingWechat(true)
    try {
      const res = await updateAdminWechatApi({
        enabled: wechatEnabledInput,
        appId: wechatAppIdInput.trim(),
        ...(wechatAppSecretInput.trim() ? { appSecret: wechatAppSecretInput.trim() } : {}),
        callbackBaseUrl: wechatCallbackBaseInput.trim(),
      })
      setWechatCfg(res.wechat)
      setWechatEnabledInput(res.wechat.enabled)
      setWechatAppIdInput(res.wechat.appId)
      setWechatAppSecretInput('')
      setWechatCallbackBaseInput(res.wechat.callbackBaseUrl)
      await onRefreshBootstrap()
      toast.success('微信扫码登录配置已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存微信配置失败')
    } finally {
      setSavingWechat(false)
    }
  }

  const handleClearWechatSecret = () => {
    onConfirm({
      title: '清除微信开放平台 AppSecret？',
      description: '清除后数据库中不再保留 AppSecret；除非同时配置了环境变量兜底，否则微信扫码登录将不可用。',
      confirmLabel: '确认清除密钥',
      destructive: true,
      run: async () => {
        setSavingWechat(true)
        try {
          const res = await updateAdminWechatApi({ clearAppSecret: true })
          setWechatCfg(res.wechat)
          setWechatAppSecretInput('')
          await onRefreshBootstrap()
          toast.success('已清除数据库中保存的 AppSecret')
        } finally {
          setSavingWechat(false)
        }
      },
    })
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="SECTION 08 // ACCESS & REWARDS POLICY"
        title="准入与积分奖励配置"
        description="统一管理访客自助注册、全站所有积分奖励数额与日上限、服务维护横幅及可选微信开放平台扫码登录。"
      />

      <AdminPanel
        title="成员准入与服务维护"
        subtitle="关闭自助注册后，前端仅显示登录入口，由管理员在「01. 成员与积分」创建并分发账号。"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <AdminField label="开放访客自助注册">
            <div className="flex h-8 items-center justify-between border border-zinc-200 px-3 dark:border-zinc-800">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                {platformCfg.allowRegistration
                  ? '允许访客自主注册'
                  : '已关闭（仅管理员可后台建号）'}
              </span>
              <Switch
                className="rounded-none"
                checked={platformCfg.allowRegistration}
                onCheckedChange={(v) =>
                  setPlatformCfg({ ...platformCfg, allowRegistration: v })
                }
              />
            </div>
          </AdminField>

          <AdminField label="注册必填邀请码（防刷注册）">
            <div className="flex h-8 items-center justify-between border border-zinc-200 px-3 dark:border-zinc-800">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                {platformCfg.requireInviteCode
                  ? '已开启（注册时须填写有效邀请码）'
                  : '已关闭（自由注册）'}
              </span>
              <Switch
                className="rounded-none"
                checked={Boolean(platformCfg.requireInviteCode)}
                onCheckedChange={(v) =>
                  setPlatformCfg({ ...platformCfg, requireInviteCode: v })
                }
              />
            </div>
          </AdminField>

          <AdminField label="邀请码获取说明（可选，展示于注册框下方）">
            <Input
              value={platformCfg.inviteCodeHint ?? ''}
              maxLength={200}
              placeholder="例如：请前往官方社群或联系管理员领取邀请码"
              onChange={(e) =>
                setPlatformCfg({
                  ...platformCfg,
                  inviteCodeHint: e.target.value,
                })
              }
              className={ADMIN_TEXT_INPUT_CLS}
            />
          </AdminField>

          <AdminField label="服务维护横幅开关（展示于通知中心与 /status）">
            <div className="flex h-8 items-center justify-between border border-zinc-200 px-3 dark:border-zinc-800">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                {platformCfg.maintenanceMode ? '已开启维护提示横幅' : '正常运行（无维护提示）'}
              </span>
              <Switch
                className="rounded-none"
                checked={Boolean(platformCfg.maintenanceMode)}
                onCheckedChange={(v) =>
                  setPlatformCfg({ ...platformCfg, maintenanceMode: v })
                }
              />
            </div>
          </AdminField>

          <AdminField label="全站安全模式（SFW，默认隐藏 NSFW 内容且不对前端开放开关）">
            <div className="flex h-8 items-center justify-between border border-zinc-200 px-3 dark:border-zinc-800">
              <span className="text-xs text-zinc-600 dark:text-zinc-400">
                {platformCfg.sfwMode !== false
                  ? '已开启（画廊 / 姿势库 / 服装库隐藏 NSFW 标记图）'
                  : '已关闭（前台展示含 NSFW 完整图库）'}
              </span>
              <Switch
                className="rounded-none"
                checked={platformCfg.sfwMode !== false}
                onCheckedChange={(v) =>
                  setPlatformCfg({ ...platformCfg, sfwMode: v })
                }
              />
            </div>
          </AdminField>

          <div className="sm:col-span-2">
            <AdminField label="维护提示说明（仅在维护开关开启时展示）">
              <Input
                value={platformCfg.maintenanceMessage ?? ''}
                maxLength={500}
                placeholder="例如：上游模型通道正在维护，如遇生图失败积分将自动全额退还。"
                onChange={(e) =>
                  setPlatformCfg({
                    ...platformCfg,
                    maintenanceMessage: e.target.value,
                  })
                }
                className={ADMIN_INPUT_CLS}
              />
            </AdminField>
          </div>
        </div>
      </AdminPanel>

      <AdminPanel
        title="全站积分奖励策略"
        subtitle="任意奖励积分设为 0 即关闭对应项；首次绑定微信与首次创建演员卡均为每账号终身仅 1 次，数据库唯一索引防重复领取。"
      >
        <div className="space-y-5">
          <div>
            <div className="mb-2.5 font-mono text-xs font-semibold tracking-wider text-zinc-500 uppercase">
              01 · 注册、签到与新手引导
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <AdminField label="新用户注册赠送积分">
                <Input
                  type="number"
                  min={0}
                  max={100000}
                  value={platformCfg.registerBonusCredits}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      registerBonusCredits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="每日签到基础积分（0 关闭）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.dailyCheckinCredits ?? 100}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      dailyCheckinCredits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="连签每日递增积分（0 关闭递增）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.dailyCheckinStreakBonus ?? 20}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      dailyCheckinStreakBonus: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="连签加成封顶天数（1~30 天）">
                <Input
                  type="number"
                  min={1}
                  max={30}
                  value={platformCfg.dailyCheckinStreakMaxDays ?? 7}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      dailyCheckinStreakMaxDays: Math.min(
                        30,
                        Math.max(1, Math.trunc(Number(e.target.value) || 1))
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="首次绑定微信奖励（终身 1 次）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.wechatBindRewardCredits ?? 0}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      wechatBindRewardCredits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="首次创建演员卡奖励（终身 1 次）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.firstCastRewardCredits ?? 50}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      firstCastRewardCredits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>
            </div>
            {(platformCfg.dailyCheckinCredits ?? 100) > 0 &&
              (platformCfg.dailyCheckinStreakBonus ?? 20) > 0 && (
                <p className="mt-2 font-mono text-xs text-zinc-500">
                  连签梯度预览：第 1 天 {platformCfg.dailyCheckinCredits ?? 100} → 第 2 天{' '}
                  {(platformCfg.dailyCheckinCredits ?? 100) +
                    (platformCfg.dailyCheckinStreakBonus ?? 20)}{' '}
                  → 第 {platformCfg.dailyCheckinStreakMaxDays ?? 7} 天起封顶{' '}
                  {(platformCfg.dailyCheckinCredits ?? 100) +
                    (Math.max(1, platformCfg.dailyCheckinStreakMaxDays ?? 7) - 1) *
                      (platformCfg.dailyCheckinStreakBonus ?? 20)}{' '}
                  积分（断签次日重置）
                </p>
              )}
          </div>

          <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="mb-2.5 font-mono text-xs font-semibold tracking-wider text-zinc-500 uppercase">
              02 · 画廊社区激励
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <AdminField label="投稿过审奖励积分（0 关闭）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.galleryPublishRewardCredits ?? 20}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      galleryPublishRewardCredits: Math.max(
                        0,
                        Math.trunc(Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="投稿过审每日上限（次）">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={platformCfg.galleryPublishDailyLimit ?? 3}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      galleryPublishDailyLimit: Math.max(
                        0,
                        Math.trunc(Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="被做同款触发阈值（每满 N 次）">
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={platformCfg.galleryRemixMilestoneStep ?? 3}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      galleryRemixMilestoneStep: Math.max(
                        1,
                        Math.trunc(Number(e.target.value) || 1)
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="每次同款里程碑奖励（0 关闭）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.galleryRemixRewardCredits ?? 10}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      galleryRemixRewardCredits: Math.max(
                        0,
                        Math.trunc(Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="同款激励每日上限（次）">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={platformCfg.galleryRemixDailyLimit ?? 5}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      galleryRemixDailyLimit: Math.max(
                        0,
                        Math.trunc(Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>
            </div>
          </div>

          <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <div className="mb-2.5 font-mono text-xs font-semibold tracking-wider text-zinc-500 uppercase">
              03 · 意见反馈激励
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <AdminField label="提交意见反馈奖励积分（0 关闭）">
                <Input
                  type="number"
                  min={0}
                  max={10000}
                  value={platformCfg.feedbackRewardCredits ?? 20}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      feedbackRewardCredits: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>

              <AdminField label="意见反馈每日奖励上限（次）">
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={platformCfg.feedbackDailyLimit ?? 1}
                  onChange={(e) =>
                    setPlatformCfg({
                      ...platformCfg,
                      feedbackDailyLimit: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className={ADMIN_INPUT_CLS}
                />
              </AdminField>
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          {platformDirty && <AdminBadge tone="warning">有未保存的配置更改</AdminBadge>}
          <Button
            size="sm"
            className={ADMIN_BTN_CLS}
            disabled={savingPlatform}
            onClick={() => void handleSavePlatform()}
          >
            {savingPlatform ? (
              <LoaderCircleIcon className="size-3.5 animate-spin" />
            ) : (
              <CheckIcon className="size-3.5" />
            )}
            保存准入与奖励配置
          </Button>
        </div>
      </AdminPanel>

      <InviteCodesPanel reloadTick={reloadTick} onConfirm={onConfirm} />

      {wechatCfg && (
        <AdminPanel
          title={
            <span className="inline-flex items-center gap-2">
              <WechatIcon className="size-4 text-[#07C160]" />
              <span>微信开放平台（网站应用）扫码登录（可选）</span>
            </span>
          }
          subtitle="仅拥有已认证企业/个体户微信开放平台网站应用时需要配置；关闭后仅保留账号密码登录与后台建号。"
          headerRight={
            <div className="flex items-center gap-2">
              <AdminBadge tone={wechatEnabledInput ? 'success' : 'neutral'}>
                {wechatEnabledInput ? '已启用' : '未启用'}
              </AdminBadge>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={ADMIN_BTN_SM_CLS}
                onClick={() => setWechatExpanded((v) => !v)}
              >
                {wechatExpanded ? (
                  <>
                    <ChevronUpIcon className="size-3.5" />
                    收起配置
                  </>
                ) : (
                  <>
                    <ChevronDownIcon className="size-3.5" />
                    展开配置
                  </>
                )}
              </Button>
            </div>
          }
          padded={wechatExpanded}
        >
          {wechatExpanded && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <AdminField label="开启微信扫码登录">
                  <div className="flex h-8 items-center justify-between border border-zinc-200 px-3 dark:border-zinc-800">
                    <span className="text-xs text-zinc-500">
                      {wechatEnabledInput
                        ? '前端登录弹窗展示微信扫码入口'
                        : '隐藏微信登录入口'}
                    </span>
                    <Switch
                      className="rounded-none"
                      checked={wechatEnabledInput}
                      onCheckedChange={setWechatEnabledInput}
                    />
                  </div>
                </AdminField>

                <AdminField label="微信开放平台 AppID">
                  <Input
                    value={wechatAppIdInput}
                    onChange={(e) => setWechatAppIdInput(e.target.value)}
                    placeholder={
                      wechatCfg.hasEnvFallback
                        ? `留空使用环境变量兜底 (${wechatCfg.envAppIdHint})`
                        : '例如：wx1234567890abcdef'
                    }
                    className={ADMIN_INPUT_CLS}
                  />
                </AdminField>

                <AdminField
                  label={
                    <>
                      AppSecret{' '}
                      {wechatCfg.hasAppSecret && (
                        <span className="font-mono font-normal text-emerald-600 dark:text-emerald-400">
                          （已保存：{wechatCfg.appSecretHint}）
                        </span>
                      )}
                    </>
                  }
                  rightSlot={
                    wechatCfg.hasAppSecret ? (
                      <button
                        type="button"
                        disabled={savingWechat}
                        onClick={handleClearWechatSecret}
                        className="font-mono text-xs text-red-600 hover:underline dark:text-red-400"
                      >
                        清除库内密钥
                      </button>
                    ) : null
                  }
                >
                  <div className="relative">
                    <Input
                      type={showWechatSecret ? 'text' : 'password'}
                      value={wechatAppSecretInput}
                      onChange={(e) => setWechatAppSecretInput(e.target.value)}
                      placeholder={
                        wechatCfg.hasAppSecret
                          ? '留空则保持当前已加密密钥不变'
                          : '填入网站应用的 AppSecret'
                      }
                      className={`${ADMIN_INPUT_CLS} pr-9`}
                    />
                    <button
                      type="button"
                      aria-label={showWechatSecret ? '隐藏 AppSecret' : '显示 AppSecret'}
                      onClick={() => setShowWechatSecret((v) => !v)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-500"
                    >
                      {showWechatSecret ? (
                        <EyeOffIcon className="size-3.5" />
                      ) : (
                        <EyeIcon className="size-3.5" />
                      )}
                    </button>
                  </div>
                </AdminField>

                <AdminField label="自定义回调基础地址（可选）">
                  <Input
                    value={wechatCallbackBaseInput}
                    onChange={(e) => setWechatCallbackBaseInput(e.target.value)}
                    placeholder={
                      typeof window !== 'undefined'
                        ? `留空默认当前域名：${window.location.origin}`
                        : 'https://your-domain.com'
                    }
                    className={ADMIN_INPUT_CLS}
                  />
                </AdminField>
              </div>

              {typeof window !== 'undefined' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 font-mono text-xs dark:border-zinc-800 dark:bg-zinc-900">
                  <div className="space-y-0.5 text-zinc-600 dark:text-zinc-400">
                    <div>
                      开放平台「授权回调域」请填：
                      <span className="font-bold text-zinc-950 dark:text-zinc-100">
                        {wechatCallbackBaseInput.trim()
                          ? (() => {
                              try {
                                return new URL(wechatCallbackBaseInput.trim()).host
                              } catch {
                                return window.location.host
                              }
                            })()
                          : window.location.host}
                      </span>
                    </div>
                    <div className="truncate">
                      完整回调 URL：
                      {(wechatCallbackBaseInput.trim().replace(/\/+$/, '') ||
                        window.location.origin)}
                      /api/auth/wechat/callback
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={async () => {
                      const domain = (() => {
                        if (wechatCallbackBaseInput.trim()) {
                          try {
                            return new URL(wechatCallbackBaseInput.trim()).host
                          } catch {
                            return window.location.host
                          }
                        }
                        return window.location.host
                      })()
                      try {
                        await navigator.clipboard.writeText(domain)
                        toast.success(`已复制回调域名：${domain}`)
                      } catch {
                        toast.error('剪贴板复制失败')
                      }
                    }}
                  >
                    <CopyIcon className="size-3" />
                    <span>复制回调域</span>
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                {wechatDirty && <AdminBadge tone="warning">有未保存的微信登录更改</AdminBadge>}
                <Button
                  type="button"
                  size="sm"
                  className={ADMIN_BTN_CLS}
                  disabled={savingWechat}
                  onClick={() => void handleSaveWechat()}
                >
                  {savingWechat ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <CheckIcon className="size-3.5" />
                  )}
                  保存微信登录配置
                </Button>
              </div>
            </div>
          )}
        </AdminPanel>
      )}
    </div>
  )
}
