import { useEffect, useState, type FormEvent } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { EyeIcon, EyeOffIcon, KeyRoundIcon, LoaderCircleIcon, SparklesIcon, UserPlusIcon } from 'lucide-react'
import { BrandMark } from '@/components/common/BrandMark'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { WechatIcon } from './WechatIcon'
import { WechatQrPanel } from './WechatQrPanel'

export function AuthModal() {
  const { authModalOpen, authModalTab, bootstrapLoaded, platform, wechatLogin } = useStudioShallow(
    (s) => ({
      authModalOpen: s.authModalOpen,
      authModalTab: s.authModalTab,
      bootstrapLoaded: s.bootstrapLoaded,
      platform: s.platform,
      wechatLogin: s.wechatLogin,
    })
  )
  const { openAuthModal, closeAuthModal, login, register } = useStudioActions()
  const prefersReduced = useReducedMotion()

  const [account, setAccount] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [inviteCode, setInviteCode] = useState(() => {
    if (typeof window === 'undefined') return ''
    return (new URLSearchParams(window.location.search).get('invite') || '').trim().toUpperCase()
  })
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [wechatMode, setWechatMode] = useState(false)

  const wechatReady = Boolean(wechatLogin.enabled && wechatLogin.configured)
  const requireInviteCode = Boolean(platform.requireInviteCode)
  const effectiveTab =
    bootstrapLoaded && !platform.allowRegistration ? 'login' : authModalTab

  useEffect(() => {
    if (authModalOpen) {
      if (typeof window !== 'undefined') {
        const urlInvite = (
          new URLSearchParams(window.location.search).get('invite') || ''
        )
          .trim()
          .toUpperCase()
        if (urlInvite) {
          const timer = window.setTimeout(() => {
            setInviteCode((prev) => prev || urlInvite)
          }, 0)
          return () => window.clearTimeout(timer)
        }
      }
      return
    }
    const timer = window.setTimeout(() => {
      setError('')
      setPassword('')
      setConfirmPassword('')
      setShowPassword(false)
      setShowConfirmPassword(false)
      setWechatMode(false)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [authModalOpen])

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      closeAuthModal()
    }
  }

  const switchTab = (tab: 'login' | 'register') => {
    setError('')
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setShowConfirmPassword(false)
    setWechatMode(false)
    openAuthModal(tab)
  }

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    if (!account.trim() || !password) {
      setError('请输入账号与密码')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const user = await login(account.trim(), password)
      setPassword('')
      toast.success(`欢迎回来，${user.displayName}（剩余 ${user.creditBalance.toLocaleString('zh-CN')} 积分）`)
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault()
    if (requireInviteCode && !inviteCode.trim()) {
      setError('请输入注册邀请码')
      return
    }
    if (!username.trim() || !password) {
      setError('请填写用户名和密码')
      return
    }
    if (password.length < 6) {
      setError('密码长度至少为 6 位')
      return
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const user = await register({
        username: username.trim(),
        email: email.trim() || undefined,
        displayName: displayName.trim() || undefined,
        password,
        ...(requireInviteCode ? { inviteCode: inviteCode.trim().toUpperCase() } : {}),
      })
      setPassword('')
      setConfirmPassword('')
      setInviteCode('')
      toast.success(
        user.creditBalance > 0
          ? `注册成功，已赠送 ${user.creditBalance.toLocaleString('zh-CN')} 积分`
          : '注册成功'
      )
      if (user.role === 'admin') {
        toast.info('您拥有管理员权限')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '注册失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={authModalOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto rounded-2xl p-5 sm:max-w-md sm:p-6">
        <DialogHeader className="space-y-1.5 pr-8">
          <div className="flex items-center gap-2.5">
            <BrandMark />
            <DialogTitle className="text-lg font-extrabold tracking-tight">
              {effectiveTab === 'login' ? '登录 CASTDECK 创作账号' : '注册 CASTDECK 创作账号'}
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            登录后即可使用云端生图并在多设备同步我的作品，本地已选的参考草稿会自动保留。
          </DialogDescription>
        </DialogHeader>

        {/* 登录 / 注册切换（关闭自助注册时仅保留登录视图） */}
        {(!bootstrapLoaded || platform.allowRegistration) && (
          <div role="tablist" aria-label="账号认证方式" className="ks-recess grid grid-cols-2 gap-1.5 rounded-xl border border-border p-1">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'login'}
              onClick={() => switchTab('login')}
              className={cn(
                'relative flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors sm:h-8',
                effectiveTab === 'login'
                  ? 'text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {effectiveTab === 'login' && (
                <motion.span
                  layoutId="auth-modal-tab-pill"
                  transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                  className="ks-paper-keycap pointer-events-none absolute inset-0 rounded-lg bg-card dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/35"
                />
              )}
              <KeyRoundIcon className="relative z-10 size-3.5" />
              <span className="relative z-10">登录账号</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === 'register'}
              onClick={() => switchTab('register')}
              className={cn(
                'relative flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors sm:h-8',
                effectiveTab === 'register'
                  ? 'text-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {effectiveTab === 'register' && (
                <motion.span
                  layoutId="auth-modal-tab-pill"
                  transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                  className="ks-paper-keycap pointer-events-none absolute inset-0 rounded-lg bg-card dark:bg-[#2A2722] dark:ring-1 dark:ring-[#E5A918]/35"
                />
              )}
              <UserPlusIcon className="relative z-10 size-3.5" />
              <span className="relative z-10">注册账号</span>
            </button>
          </div>
        )}

        {bootstrapLoaded && platform.allowRegistration && platform.registerBonusCredits > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5A918]/40 bg-[#E5A918]/10 px-3 py-2 text-xs font-medium text-foreground">
            <span className="flex items-center gap-2">
              <SparklesIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#E5A918]" />
              <span>新用户注册即赠 {platform.registerBonusCredits} 积分，立即可用</span>
            </span>
            {effectiveTab === 'login' && !wechatMode && (
              <button
                type="button"
                onClick={() => switchTab('register')}
                className="shrink-0 cursor-pointer font-semibold text-[#855B00] underline underline-offset-2 hover:opacity-80 dark:text-[#F5C443]"
              >
                去注册
              </button>
            )}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        {wechatMode && wechatReady ? (
          <WechatQrPanel
            intent="login"
            subtitle={
              effectiveTab === 'register'
                ? '使用微信扫一扫即可完成注册并登录'
                : platform.allowRegistration
                  ? '请使用微信扫一扫登录（首次扫码将自动注册账号）'
                  : '请使用微信扫一扫登录（当前仅限已绑定微信账号登录）'
            }
            backLabel={effectiveTab === 'login' ? '返回账号密码登录' : '返回账号密码注册'}
            onBack={() => setWechatMode(false)}
          />
        ) : effectiveTab === 'login' ? (
          <div className="space-y-4">
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="auth-account" className="text-xs font-semibold">
                  用户名或邮箱
                </Label>
                <Input
                  id="auth-account"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  enterKeyHint="next"
                  value={account}
                  onChange={(e) => {
                    setAccount(e.target.value)
                    if (error) setError('')
                  }}
                  placeholder="输入用户名或邮箱"
                  className="h-10 rounded-xl text-base sm:h-9 sm:text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="auth-login-password" className="text-xs font-semibold">
                  密码
                </Label>
                <div className="relative">
                  <Input
                    id="auth-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    enterKeyHint="done"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      if (error) setError('')
                    }}
                    placeholder="输入密码"
                    className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                  >
                    {showPassword ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                disabled={submitting}
                className="skin-accent-btn ks-keycap h-10 w-full rounded-xl border-0 text-xs font-bold text-white"
              >
                {submitting ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
                <span>{submitting ? '正在登录…' : '立即登录'}</span>
              </Button>
            </form>

            {wechatReady && (
              <>
                <div className="relative flex items-center py-0.5">
                  <div className="flex-1 border-t border-border" />
                  <span className="px-2.5 text-xs text-muted-foreground">或使用快捷登录</span>
                  <div className="flex-1 border-t border-border" />
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setError('')
                    setWechatMode(true)
                  }}
                  className="h-10 w-full rounded-xl border-[#07C160]/40 bg-[#07C160]/10 text-xs font-bold text-[#059449] hover:bg-[#07C160]/18 hover:text-[#047A3C] dark:border-[#07C160]/35 dark:text-[#34D399] dark:hover:bg-[#07C160]/20"
                >
                  <WechatIcon className="size-4" />
                  <span>微信扫码登录</span>
                </Button>
              </>
            )}

            {bootstrapLoaded && !platform.allowRegistration && (
              <p className="pt-1 text-center text-xs text-muted-foreground">
                本站当前仅限受邀成员使用，如需账号请联系管理员开通。
              </p>
            )}
          </div>
        ) : bootstrapLoaded && !platform.allowRegistration ? (
          <div className="rounded-xl border border-border bg-muted/40 p-4 text-center text-xs text-muted-foreground">
            管理员当前已关闭自助注册，请联系管理员为您开通账号。
          </div>
        ) : (
          <div className="space-y-3.5">
            {wechatReady && !requireInviteCode && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setError('')
                    setWechatMode(true)
                  }}
                  className="h-10 w-full rounded-xl border-[#07C160]/40 bg-[#07C160]/10 text-xs font-bold text-[#059449] hover:bg-[#07C160]/18 hover:text-[#047A3C] dark:border-[#07C160]/35 dark:text-[#34D399] dark:hover:bg-[#07C160]/20"
                >
                  <WechatIcon className="size-4" />
                  <span>微信扫码一键注册并登录</span>
                </Button>

                <div className="relative flex items-center">
                  <div className="flex-1 border-t border-border" />
                  <span className="px-2.5 text-xs text-muted-foreground">或填写账号信息注册</span>
                  <div className="flex-1 border-t border-border" />
                </div>
              </>
            )}

            <form onSubmit={handleRegister} className="space-y-3.5">
              {requireInviteCode && (
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-invite" className="text-xs font-semibold">
                    邀请码 <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="auth-reg-invite"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    enterKeyHint="next"
                    value={inviteCode}
                    onChange={(e) => {
                      setInviteCode(e.target.value.toUpperCase())
                      if (error) setError('')
                    }}
                    placeholder="输入注册邀请码，例如 INV-XXXX-XXXX"
                    className="h-10 rounded-xl font-mono text-base uppercase sm:h-9 sm:text-xs"
                  />
                  {platform.inviteCodeHint ? (
                    <p className="text-xs text-muted-foreground">{platform.inviteCodeHint}</p>
                  ) : null}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="auth-reg-username" className="text-xs font-semibold">
                  用户名 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="auth-reg-username"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  enterKeyHint="next"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value)
                    if (error) setError('')
                  }}
                  placeholder="3~32 位字母、数字、下划线"
                  className="h-10 rounded-xl font-mono text-base sm:h-9 sm:text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-display" className="text-xs font-semibold">
                    昵称（可选）
                  </Label>
                  <Input
                    id="auth-reg-display"
                    enterKeyHint="next"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="展示名称"
                    className="h-10 rounded-xl text-base sm:h-9 sm:text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-email" className="text-xs font-semibold">
                    邮箱（可选）
                  </Label>
                  <Input
                    id="auth-reg-email"
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    enterKeyHint="next"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="可用于登录"
                    className="h-10 rounded-xl text-base sm:h-9 sm:text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-password" className="text-xs font-semibold">
                    密码 <span className="text-destructive">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="auth-reg-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      enterKeyHint="next"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value)
                        if (error) setError('')
                      }}
                      placeholder="至少 6 位字符"
                      className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                    />
                    <button
                      type="button"
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                    >
                      {showPassword ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="auth-reg-confirm" className="text-xs font-semibold">
                    确认密码 <span className="text-destructive">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="auth-reg-confirm"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      enterKeyHint="done"
                      value={confirmPassword}
                      onChange={(e) => {
                        setConfirmPassword(e.target.value)
                        if (error) setError('')
                      }}
                      placeholder="再次输入密码"
                      className="h-10 rounded-xl pr-9 text-base sm:h-9 sm:text-xs"
                    />
                    <button
                      type="button"
                      aria-label={showConfirmPassword ? '隐藏确认密码' : '显示确认密码'}
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                    >
                      {showConfirmPassword ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <Button
                type="submit"
                disabled={submitting}
                className="skin-accent-btn ks-keycap h-10 w-full rounded-xl border-0 text-xs font-bold text-white"
              >
                {submitting ? <LoaderCircleIcon className="size-4 animate-spin" /> : null}
                <span>{submitting ? '正在创建账号…' : '完成注册并登录'}</span>
              </Button>
            </form>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
