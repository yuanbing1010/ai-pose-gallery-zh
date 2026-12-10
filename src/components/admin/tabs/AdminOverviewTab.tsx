import { useCallback, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  HardDriveIcon,
  LoaderCircleIcon,
  LockIcon,
  ShieldAlertIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TicketIcon,
  Trash2Icon,
  UserPlusIcon,
  UsersIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  fetchAdminOverviewApi,
  fetchAdminR2CleanupApi,
  runAdminR2CleanupApi,
} from '@/lib/adminApiClient'
import { toast } from '@/lib/notifications'
import type {
  AdminOverviewPayload,
  AdminR2CleanupReport,
} from '@/types/gallery'
import { PROVIDER_META } from '../../../../shared/studio'
import {
  AdminBadge,
  AdminMetricGrid,
  AdminPageHeader,
  AdminPanel,
} from '../AdminPrimitives'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  formatAdminBytes,
  formatAdminDateTime,
  type AdminConfirmAction,
  type AdminTab,
} from '../auditHelpers'

interface AdminOverviewTabProps {
  reloadTick: number
  onLoadingChange: (loading: boolean) => void
  onConfirm: (action: AdminConfirmAction) => void
  onSelectTab: (tab: AdminTab) => void
  onQuickCreateUser: () => void
}

/** 瑞士极简轻量 SVG 7 日趋势面积图（替代 340KB Recharts 依赖，首屏毫秒级渲染） */
function AdminTrendSvgChart({
  data,
}: {
  data: Array<{ label: string; jobsSucceeded: number; jobsFailed: number }>
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const W = 640
  const H = 216
  const padL = 36
  const padR = 14
  const padT = 14
  const padB = 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxVal = Math.max(
    4,
    ...data.map((d) => Math.max(d.jobsSucceeded || 0, d.jobsFailed || 0))
  )
  const yTicks = [0, Math.round(maxVal / 2), maxVal]
  const stepX = data.length > 1 ? plotW / (data.length - 1) : 0
  const xAt = (i: number) => (data.length > 1 ? padL + i * stepX : padL + plotW / 2)
  const yAt = (v: number) => padT + plotH - (Math.max(0, v) / maxVal) * plotH

  const buildPaths = (values: number[]) => {
    if (values.length === 0) return { line: '', area: '' }
    const pts = values.map((v, i) => [xAt(i), yAt(v)] as const)
    const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
    const lastX = pts[pts.length - 1]![0].toFixed(1)
    const firstX = pts[0]![0].toFixed(1)
    const baseY = (padT + plotH).toFixed(1)
    const area = `${line} L${lastX},${baseY} L${firstX},${baseY} Z`
    return { line, area }
  }

  const okPaths = buildPaths(data.map((d) => d.jobsSucceeded || 0))
  const failPaths = buildPaths(data.map((d) => d.jobsFailed || 0))
  const hovered = hoveredIdx !== null ? data[hoveredIdx] ?? null : null

  return (
    <div className="relative w-full select-none">
      <div className="mb-2 flex items-center justify-between font-mono text-xs text-zinc-500 dark:text-zinc-400">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 bg-emerald-600" />
            <span>成功出图</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block size-2 bg-red-600" />
            <span>失败任务</span>
          </span>
        </div>
        {hovered && (
          <span className="text-zinc-900 dark:text-zinc-100">
            {hovered.label} · 成功 {hovered.jobsSucceeded} / 失败 {hovered.jobsFailed}
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-[212px] w-full overflow-visible"
        role="img"
        aria-label="近 7 日生成任务趋势图"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <linearGradient id="adminTrendSuccessFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#059669" stopOpacity={0.28} />
            <stop offset="95%" stopColor="#059669" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id="adminTrendFailFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#dc2626" stopOpacity={0.22} />
            <stop offset="95%" stopColor="#dc2626" stopOpacity={0.02} />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const y = yAt(tick)
          return (
            <g key={tick}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.12}
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-zinc-500 font-mono text-[11px] dark:fill-zinc-400"
              >
                {tick}
              </text>
            </g>
          )
        })}

        <path d={okPaths.area} fill="url(#adminTrendSuccessFill)" />
        <path d={okPaths.line} fill="none" stroke="#059669" strokeWidth={2} />
        <path d={failPaths.area} fill="url(#adminTrendFailFill)" />
        <path d={failPaths.line} fill="none" stroke="#dc2626" strokeWidth={1.75} />

        {data.map((d, i) => {
          const x = xAt(i)
          const active = hoveredIdx === i
          return (
            <g key={d.label} onMouseEnter={() => setHoveredIdx(i)}>
              <rect
                x={x - Math.max(16, stepX / 2)}
                y={padT}
                width={Math.max(32, stepX)}
                height={plotH + padB}
                fill="transparent"
              />
              {active && (
                <line
                  x1={x}
                  x2={x}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="currentColor"
                  strokeOpacity={0.25}
                />
              )}
              <circle
                cx={x}
                cy={yAt(d.jobsSucceeded || 0)}
                r={active ? 4 : 2.5}
                fill="#059669"
              />
              {(d.jobsFailed || 0) > 0 && (
                <circle
                  cx={x}
                  cy={yAt(d.jobsFailed || 0)}
                  r={active ? 3.5 : 2}
                  fill="#dc2626"
                />
              )}
              <text
                x={x}
                y={H - 6}
                textAnchor="middle"
                className="fill-zinc-500 font-mono text-[11px] dark:fill-zinc-400"
              >
                {d.label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function AdminOverviewTab({
  reloadTick,
  onLoadingChange,
  onConfirm,
  onSelectTab,
  onQuickCreateUser,
}: AdminOverviewTabProps) {
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null)
  const [loadError, setLoadError] = useState('')
  const [r2Report, setR2Report] = useState<AdminR2CleanupReport | null>(null)
  const [loadingCleanup, setLoadingCleanup] = useState(false)
  const [runningCleanup, setRunningCleanup] = useState(false)

  const loadData = useCallback(async () => {
    onLoadingChange(true)
    setLoadError('')
    try {
      const ov = await fetchAdminOverviewApi()
      setOverview(ov)
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加载总览数据失败'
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

  const handleScanR2 = async () => {
    setLoadingCleanup(true)
    try {
      const report = await fetchAdminR2CleanupApi()
      setR2Report(report)
      toast.success('已完成存储空间扫描')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '扫描 R2 失败')
    } finally {
      setLoadingCleanup(false)
    }
  }

  const executeRunCleanup = async () => {
    setRunningCleanup(true)
    try {
      const res = await runAdminR2CleanupApi()
      toast.success(
        `已清理 ${res.deletedStylesCount} 张孤儿画风图与 ${res.deletedStitchedCount} 张过期拼图（释放 ${formatAdminBytes(res.freedBytes)}）`
      )
      setR2Report(null)
      await loadData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '清理失败')
    } finally {
      setRunningCleanup(false)
    }
  }

  const handleRunCleanup = () => {
    const count = (r2Report?.orphanStyleKeysCount ?? 0) + (r2Report?.expiredStitchedCount ?? 0)
    if (!r2Report || count === 0) return
    const freableBytes = (r2Report.orphanStyleBytes ?? 0) + (r2Report.expiredStitchedBytes ?? 0)
    onConfirm({
      title: '确认清理 R2 冗余对象？',
      description: `即将永久删除 ${r2Report.orphanStyleKeysCount} 张孤儿画风图与 ${r2Report.expiredStitchedCount} 张超过 24 小时的临时拼图（预计释放 ${formatAdminBytes(freableBytes)}）。操作不可恢复，不会影响用户参考原图与已生成历史作品。`,
      confirmLabel: `确认清理 (${count})`,
      destructive: true,
      run: executeRunCleanup,
    })
  }

  const registrationClosed = overview?.allowRegistration === false
  const trend7d = overview?.trend7d ?? []
  const recentFailures = overview?.recentFailures ?? []
  const staleCount = overview?.staleProcessingCount ?? 0
  const cleanableCount =
    (r2Report?.orphanStyleKeysCount ?? 0) + (r2Report?.expiredStitchedCount ?? 0)
  const trend7dTotal = trend7d.reduce((acc, d) => acc + d.jobsTotal, 0)
  const trend7dSucceeded = trend7d.reduce((acc, d) => acc + d.jobsSucceeded, 0)
  const trend7dCredits = trend7d.reduce((acc, d) => acc + d.creditsConsumed, 0)
  const trend7dSuccessRate =
    trend7dTotal > 0 ? `${((trend7dSucceeded / trend7dTotal) * 100).toFixed(1)}%` : '—'

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="SECTION 00 // SYSTEM TELEMETRY"
        title="系统运营与资源总览"
        description="成员准入控制、积分账本、近 7 日生成趋势、画笔路由与 R2 存储运维总览。"
        actions={
          <>
            <Button
              type="button"
              size="sm"
              className={ADMIN_BTN_CLS}
              onClick={onQuickCreateUser}
            >
              <UserPlusIcon className="size-3.5" />
              新建成员账号
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={ADMIN_BTN_CLS}
              onClick={() => onSelectTab('access')}
            >
              <SlidersHorizontalIcon className="size-3.5" />
              准入与生图链路
            </Button>
          </>
        }
      />

      {/* 瑞士建筑格栅系统遥测状态带 */}
      {!overview && loadError && (
        <div className="flex items-center justify-between gap-3 border border-red-500/50 bg-red-500/5 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          <span>加载总览数据失败：{loadError}</span>
          <Button type="button" size="sm" variant="outline" className={ADMIN_BTN_CLS} onClick={() => void loadData()}>
            重试加载
          </Button>
        </div>
      )}
      {overview && (
        <div className="grid divide-y divide-zinc-200 border border-zinc-200 bg-zinc-50/70 text-xs sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/40">
          <button
            type="button"
            onClick={() => onSelectTab('access')}
            className="group flex items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-900"
          >
            <div className="flex min-w-0 items-center gap-2">
              <LockIcon className="size-3.5 shrink-0 text-zinc-500" />
              <span className="shrink-0 text-zinc-500">准入策略</span>
              {registrationClosed ? (
                <AdminBadge tone="dark">仅管理员建号</AdminBadge>
              ) : (
                <AdminBadge tone="warning">开放自助注册</AdminBadge>
              )}
            </div>
            <ArrowRightIcon className="size-3.5 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-950 dark:group-hover:text-zinc-100" />
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('queue')}
            className="group flex items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-900"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`size-2 shrink-0 ${
                  (overview.jobsProcessing ?? 0) > 0 || (overview.jobsQueued ?? 0) > 0
                    ? 'animate-pulse bg-sky-500'
                    : 'bg-emerald-500'
                }`}
              />
              <span className="shrink-0 text-zinc-500">实时队列</span>
              <span className="truncate font-mono font-bold tabular-nums text-zinc-900 dark:text-zinc-100">
                执行 {overview.jobsProcessing ?? 0} · 排队 {overview.jobsQueued ?? 0}
              </span>
            </div>
            <ArrowRightIcon className="size-3.5 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-950 dark:group-hover:text-zinc-100" />
          </button>

          <div className="flex items-center justify-between gap-2 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`size-2 shrink-0 ${
                  overview.encryptionConfigured ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <span className="shrink-0 text-zinc-500">密钥加密</span>
              <span className="truncate font-mono font-bold text-zinc-900 dark:text-zinc-100">
                {overview.encryptionConfigured ? 'AES-GCM 已配置' : '开发降级密钥'}
              </span>
            </div>
            {!overview.encryptionConfigured && <AdminBadge tone="warning">需配置</AdminBadge>}
          </div>
        </div>
      )}

      {overview && !overview.encryptionConfigured && (
        <div className="flex items-center gap-3 border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          <ShieldAlertIcon className="size-4 shrink-0" />
          <span>
            未检测到环境变量 <code className="font-mono">APP_ENCRYPTION_KEY</code>
            （当前使用开发降级密钥）。生产部署前请务必运行{' '}
            <code className="font-mono">npx wrangler secret put APP_ENCRYPTION_KEY</code>。
          </span>
        </div>
      )}

      {staleCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-500/60 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2.5">
            <AlertTriangleIcon className="size-4 shrink-0" />
            <span>
              检测到 <span className="font-mono font-bold">{staleCount}</span> 笔生图任务处于处理中已超过 2 分钟（超时任务超过 5 分钟将由后台自动回收并全额退还积分）。
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelectTab('jobs')}
            className="inline-flex items-center gap-1 font-mono text-xs font-bold underline underline-offset-2"
          >
            前往审计日志
            <ArrowRightIcon className="size-3" />
          </button>
        </div>
      )}

      <AdminMetricGrid
        items={[
          {
            code: '01.',
            label: '成员账号总数',
            value: overview?.usersTotal ?? '—',
            hint: `正常活跃：${overview?.activeUsersTotal ?? 0}`,
            onClick: () => onSelectTab('users'),
          },
          {
            code: '02.',
            label: '积分累计消耗',
            value: overview?.creditsConsumedTotal ?? '—',
            hint: `累计发放：${overview?.creditsIssuedTotal ?? 0} · 卡密 ${overview?.redeemCodesTotal ?? 0}`,
            onClick: () => onSelectTab('redeem'),
          },
          {
            code: '03.',
            label: '供应商 / 档位 / 渠道',
            value: overview
              ? `${overview.suppliersTotal} / ${overview.profilesTotal ?? 0} / ${overview.channelsTotal}`
              : '—',
            hint: '管理画笔档位、分辨率定价与容灾路由',
            onClick: () => onSelectTab('api'),
          },
          {
            code: '04.',
            label: '云端存储 / 生图审计',
            value: overview ? formatAdminBytes(overview.r2TotalBytes) : '—',
            hint: `成功 ${overview?.jobsSucceeded ?? 0} · 失败 ${overview?.jobsFailed ?? 0} · ${overview?.r2AssetsTotal ?? 0} 对象`,
            onClick: () => onSelectTab('jobs'),
          },
        ]}
      />

      {/* 近 7 日趋势与异常告警 */}
      <div className="grid gap-6 lg:grid-cols-12">
        <AdminPanel
          title="近 7 日生成任务趋势（北京时间）"
          subtitle="统计每日成功出图与失败重试任务量。"
          className="lg:col-span-7"
          headerRight={
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-zinc-500">
              <span>总计 {trend7dTotal} 次</span>
              <span>·</span>
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                成功率 {trend7dSuccessRate}
              </span>
              <span>·</span>
              <span>消耗 {trend7dCredits} 积分</span>
            </div>
          }
        >
          {trend7d.length === 0 ? (
            <div className="py-12 text-center font-mono text-xs text-zinc-500">
              NO DATA // 暂无趋势数据
            </div>
          ) : (
            <AdminTrendSvgChart data={trend7d} />
          )}
        </AdminPanel>

        <AdminPanel
          title={`最近失败任务告警 (${recentFailures.length})`}
          subtitle="近期失败且已自动退还积分的任务，点击可直达全链路排障页。"
          className="lg:col-span-5"
          padded={false}
          headerRight={
            <button
              type="button"
              onClick={() => onSelectTab('jobs')}
              className="font-mono text-xs font-semibold text-zinc-600 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
            >
              全部日志
            </button>
          }
        >
          {recentFailures.length === 0 ? (
            <div className="p-8 text-center text-xs text-zinc-500">
              近期无失败生成任务，各供应商链路运行稳定。
            </div>
          ) : (
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {recentFailures.map((f) => (
                <Link
                  key={f.id}
                  to="/admin/jobs/$jobId"
                  params={{ jobId: f.id }}
                  className="block px-4 py-3 text-xs transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold">
                      @{f.username || f.id.slice(0, 8)} ·{' '}
                      {PROVIDER_META[f.provider]?.shortName || f.provider}
                      {f.profileName ? ` (${f.profileName})` : ''}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-zinc-500">
                      {formatAdminDateTime(f.createdAt)}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-1 text-xs text-red-600 dark:text-red-400">
                    {f.errorMessage || '上游请求失败'}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </AdminPanel>
      </div>

      {/* R2 存储维护 */}
      <AdminPanel
        title="R2 对象存储巡检与冗余清理"
        subtitle="清理画风预设编辑留下的孤儿示意图（styles/），以及超过 24 小时的临时拼图（stitched）；不会触碰用户原图与生成作品。"
        icon={<HardDriveIcon className="size-3.5" />}
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={ADMIN_BTN_SM_CLS}
              disabled={loadingCleanup || runningCleanup}
              onClick={() => void handleScanR2()}
            >
              {loadingCleanup ? <LoaderCircleIcon className="size-3 animate-spin" /> : null}
              重新扫描
            </Button>
            <Button
              type="button"
              size="sm"
              className={ADMIN_BTN_SM_CLS}
              disabled={runningCleanup || cleanableCount === 0}
              onClick={() => void handleRunCleanup()}
            >
              {runningCleanup ? (
                <LoaderCircleIcon className="size-3 animate-spin" />
              ) : (
                <Trash2Icon className="size-3" />
              )}
              清理冗余对象 ({cleanableCount})
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 text-xs sm:grid-cols-3">
          <div className="border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="text-zinc-500">孤儿画风示意图 (styles/)</div>
            <div className="mt-1 font-mono text-sm font-bold">
              {r2Report ? `${r2Report.orphanStyleKeysCount} 个` : '—'}
              {r2Report ? (
                <span className="ml-2 text-xs font-normal text-zinc-500">
                  ({formatAdminBytes(r2Report.orphanStyleBytes)})
                </span>
              ) : null}
            </div>
          </div>
          <div className="border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="text-zinc-500">过期合成拼图 (&gt; 24 小时)</div>
            <div className="mt-1 font-mono text-sm font-bold">
              {r2Report ? `${r2Report.expiredStitchedCount} 个` : '—'}
              {r2Report ? (
                <span className="ml-2 text-xs font-normal text-zinc-500">
                  ({formatAdminBytes(r2Report.expiredStitchedBytes)})
                </span>
              ) : null}
            </div>
          </div>
          <div className="border border-zinc-200 p-3 dark:border-zinc-800">
            <div className="text-zinc-500">累计临时拼图总量</div>
            <div className="mt-1 font-mono text-sm font-bold">
              {r2Report ? `${r2Report.totalStitchedCount} 个` : '—'}
              {r2Report ? (
                <span className="ml-2 text-xs font-normal text-zinc-500">
                  ({formatAdminBytes(r2Report.totalStitchedBytes)})
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </AdminPanel>

      <AdminPanel title="快捷操作入口" subtitle="常用运维动作一键直达，亦可在任意页面按 ⌘K 呼出全局管理指令面板。">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={onQuickCreateUser}
            className="group relative flex items-start gap-3 border border-zinc-200 p-4 text-left transition-colors hover:border-zinc-950 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-200 dark:hover:bg-zinc-900/50"
          >
            <UserPlusIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">新建成员账号</span>
                <span className="font-mono text-xs text-zinc-400">A1</span>
              </div>
              <div className="mt-1 text-xs leading-relaxed text-zinc-500">
                配置初始密码、内部备注与初始积分并复制登录凭证
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('users')}
            className="group relative flex items-start gap-3 border border-zinc-200 p-4 text-left transition-colors hover:border-zinc-950 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-200 dark:hover:bg-zinc-900/50"
          >
            <UsersIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">成员备注与账本流水</span>
                <span className="font-mono text-xs text-zinc-400">A2</span>
              </div>
              <div className="mt-1 text-xs leading-relaxed text-zinc-500">
                按备注搜人、调积分、重置密码或检索积分账本
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('redeem')}
            className="group relative flex items-start gap-3 border border-zinc-200 p-4 text-left transition-colors hover:border-zinc-950 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-200 dark:hover:bg-zinc-900/50"
          >
            <TicketIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">生成积分兑换码</span>
                <span className="font-mono text-xs text-zinc-400">A3</span>
              </div>
              <div className="mt-1 text-xs leading-relaxed text-zinc-500">
                批量发放充值卡密，成员前端自助核销
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('api')}
            className="group relative flex items-start gap-3 border border-zinc-200 p-4 text-left transition-colors hover:border-zinc-950 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:border-zinc-200 dark:hover:bg-zinc-900/50"
          >
            <SparklesIcon className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold">画笔档位与路由调度</span>
                <span className="font-mono text-xs text-zinc-400">A4</span>
              </div>
              <div className="mt-1 text-xs leading-relaxed text-zinc-500">
                查看并调整画师档位定价与多渠道容灾
              </div>
            </div>
          </button>
        </div>
      </AdminPanel>
    </div>
  )
}
