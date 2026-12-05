import { useCallback, useEffect, useMemo, useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  ImagesIcon,
  LayersIcon,
  LoaderCircleIcon,
  MegaphoneIcon,
  RefreshCwIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fetchPublicStatusApi } from '@/lib/apiClient'
import { cn } from '@/lib/utils'
import type {
  PublicServiceStatusDTO,
  PublicStatusRange,
  PublicStatusTrendPoint,
} from '@/types/gallery'

export const Route = createFileRoute('/status')({
  staticData: { title: '服务状态' },
  component: PublicStatusPage,
})

const RANGE_OPTIONS: Array<{ id: PublicStatusRange; label: string }> = [
  { id: '24h', label: '24 小时' },
  { id: '7d', label: '7 天' },
  { id: '30d', label: '30 天' },
]

function formatTimeStamp(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function StatusTrendChart({
  trend,
  mode,
}: {
  trend: PublicStatusTrendPoint[]
  mode: 'volume' | 'latency'
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const width = 820
  const height = 220
  const padL = 48
  const padR = 16
  const padT = 18
  const padB = 32
  const plotW = width - padL - padR
  const plotH = height - padT - padB

  const maxY = useMemo(() => {
    if (mode === 'volume') {
      const peak = Math.max(1, ...trend.map((p) => p.succeeded + p.failed))
      return Math.ceil(peak * 1.15)
    }
    const peak = Math.max(10, ...trend.map((p) => p.avgDurationSec ?? 0))
    return Math.ceil(peak * 1.15)
  }, [trend, mode])

  const hovered = hoverIndex !== null ? trend[hoverIndex] ?? null : null
  const stepX = trend.length > 0 ? plotW / trend.length : plotW
  const labelStride = trend.length <= 8 ? 1 : trend.length <= 16 ? 2 : 4

  const latencyPath = useMemo(() => {
    if (mode !== 'latency') return ''
    const pts: string[] = []
    trend.forEach((p, idx) => {
      if (p.avgDurationSec === null) return
      const x = padL + idx * stepX + stepX / 2
      const y = padT + plotH - (p.avgDurationSec / maxY) * plotH
      pts.push(`${pts.length === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
    })
    return pts.join(' ')
  }, [trend, mode, stepX, maxY, plotH])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-3">
          {mode === 'volume' ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-[#116E65] dark:bg-[#4FD1C5]" />
                成功
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-[#D9381E]/80" />
                失败
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3.5 rounded-full bg-[#E5A918]" />
              平均耗时（秒）
            </span>
          )}
        </div>
        <div className="min-h-4 font-mono tabular-nums text-foreground">
          {hovered ? (
            mode === 'volume' ? (
              <span>
                {hovered.label} · 成功 {hovered.succeeded} / 失败 {hovered.failed}
              </span>
            ) : (
              <span>
                {hovered.label} ·{' '}
                {hovered.avgDurationSec !== null ? `${hovered.avgDurationSec} 秒` : '无样本'}
              </span>
            )
          ) : (
            <span className="text-muted-foreground">悬停图表查看各时段明细</span>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-[220px] w-full min-w-[540px] select-none"
          role="img"
          aria-label={mode === 'volume' ? '生成调用结果趋势图' : '平均出图耗时趋势图'}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padT + plotH * (1 - ratio)
            const val = Math.round(maxY * ratio)
            return (
              <g key={ratio}>
                <line
                  x1={padL}
                  y1={y}
                  x2={width - padR}
                  y2={y}
                  className="stroke-border/70"
                  strokeDasharray={ratio === 0 ? undefined : '3 3'}
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-muted-foreground font-mono text-xs"
                >
                  {mode === 'latency' ? `${val}s` : val}
                </text>
              </g>
            )
          })}

          {mode === 'volume' &&
            trend.map((p, idx) => {
              const barW = Math.max(4, Math.min(26, stepX * 0.58))
              const x = padL + idx * stepX + (stepX - barW) / 2
              const okH = (p.succeeded / maxY) * plotH
              const failH = (p.failed / maxY) * plotH
              const okY = padT + plotH - okH
              const failY = okY - failH
              const isHot = hoverIndex === idx
              return (
                <g
                  key={`${p.label}-${idx}`}
                  onMouseEnter={() => setHoverIndex(idx)}
                  onMouseLeave={() => setHoverIndex(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={padL + idx * stepX}
                    y={padT}
                    width={stepX}
                    height={plotH}
                    fill={isHot ? 'currentColor' : 'transparent'}
                    className="text-foreground/[0.04]"
                  />
                  {okH > 0 && (
                    <rect
                      x={x}
                      y={okY}
                      width={barW}
                      height={okH}
                      rx={2}
                      className="fill-[#116E65] dark:fill-[#4FD1C5]"
                    />
                  )}
                  {failH > 0 && (
                    <rect
                      x={x}
                      y={failY}
                      width={barW}
                      height={failH}
                      rx={2}
                      className="fill-[#D9381E]/85"
                    />
                  )}
                </g>
              )
            })}

          {mode === 'latency' && (
            <>
              {latencyPath && (
                <path
                  d={latencyPath}
                  fill="none"
                  stroke="#E5A918"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {trend.map((p, idx) => {
                const cx = padL + idx * stepX + stepX / 2
                const cy =
                  p.avgDurationSec !== null
                    ? padT + plotH - (p.avgDurationSec / maxY) * plotH
                    : null
                const isHot = hoverIndex === idx
                return (
                  <g
                    key={`${p.label}-${idx}`}
                    onMouseEnter={() => setHoverIndex(idx)}
                    onMouseLeave={() => setHoverIndex(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={padL + idx * stepX}
                      y={padT}
                      width={stepX}
                      height={plotH}
                      fill={isHot ? 'currentColor' : 'transparent'}
                      className="text-foreground/[0.04]"
                    />
                    {cy !== null && (
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isHot ? 5 : 3.2}
                        className="fill-[#E5A918] stroke-card"
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                )
              })}
            </>
          )}

          {trend.map((p, idx) => {
            if (idx % labelStride !== 0 && idx !== trend.length - 1) return null
            const cx = padL + idx * stepX + stepX / 2
            return (
              <text
                key={`lbl-${idx}`}
                x={cx}
                y={height - 8}
                textAnchor="middle"
                className="fill-muted-foreground font-mono text-xs"
              >
                {p.label}
              </text>
            )
          })}
        </svg>
      </div>
    </div>
  )
}

function PublicStatusPage() {
  const [range, setRange] = useState<PublicStatusRange>('24h')
  const [chartMode, setChartMode] = useState<'volume' | 'latency'>('volume')
  const [data, setData] = useState<PublicServiceStatusDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (targetRange: PublicStatusRange) => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchPublicStatusApi(targetRange)
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : '服务状态加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(range)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [range, load])

  const kpis = data?.kpis
  const rangeLabel = RANGE_OPTIONS.find((r) => r.id === range)?.label || '24 小时'

  return (
    <div className="flex w-full flex-col gap-6 pb-8">
      {/* 页头 */}
      <section className="atelier-glass ks-foil-hairline rounded-[24px] border border-border/85 p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-2">
            <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-border/80 bg-card/80 px-3 py-1.5 text-xs font-medium sm:rounded-full sm:py-1">
              {data?.maintenance.active ? (
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  <span className="size-2 shrink-0 rounded-full bg-[#E5A918]" />
                  <span className="text-[#7A5200] dark:text-[#F5C443]">服务维护中</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                  <span className="size-2 shrink-0 rounded-full bg-[#116E65] dark:bg-[#4FD1C5]" />
                  <span className="text-[#116E65] dark:text-[#4FD1C5]">核心生图服务正常运行</span>
                </span>
              )}
              {data?.updatedAt && (
                <span className="font-mono whitespace-nowrap text-muted-foreground tabular-nums">
                  · 更新于 {formatTimeStamp(data.updatedAt)}
                </span>
              )}
            </div>
            <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
              服务状态
            </h1>
            <p className="text-xs text-muted-foreground sm:text-sm">
              实时公开生图任务成功率、平均出图耗时与当前队列负载，服务波动一目了然。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="radiogroup"
              aria-label="统计时间范围"
              className="inline-flex items-center gap-0.5 rounded-full border border-border bg-secondary/70 p-0.5"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={range === opt.id}
                  onClick={() => setRange(opt.id)}
                  className={cn(
                    'h-7.5 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors',
                    range === opt.id
                      ? 'bg-foreground font-semibold text-background'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => void load(range)}
              className="h-8.5 rounded-full px-3 text-xs"
            >
              <RefreshCwIcon className={cn('size-3.5', loading && 'animate-spin')} />
              <span>刷新</span>
            </Button>
            <Button
              asChild
              size="sm"
              className="skin-accent-btn h-8.5 rounded-full border-0 px-4 text-xs font-semibold text-white"
            >
              <Link to="/studio">
                <span>开始创作</span>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </Button>
          </div>
        </div>

        {data?.maintenance.active && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#E5A918]/45 bg-[#E5A918]/12 p-3.5 text-xs text-[#7A5200] dark:text-[#F5C443]">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-bold">服务维护提示</div>
              <p className="leading-relaxed">
                {data.maintenance.message || '当前正在进行例行维护，若任务失败积分会自动全额退还。'}
              </p>
            </div>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-2xl border border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          {error}
        </div>
      )}

      {/* 4 项核心指标 */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          {
            label: `${rangeLabel}成功率`,
            value:
              kpis?.successRate !== null && kpis?.successRate !== undefined
                ? `${kpis.successRate.toFixed(1)}%`
                : '—',
            sub: kpis
              ? `成功 ${kpis.rangeSucceeded} · 失败 ${kpis.rangeFailed}`
              : '统计中',
            icon: CheckCircle2Icon,
            accent: 'text-[#116E65] dark:text-[#4FD1C5]',
          },
          {
            label: `${rangeLabel}平均耗时`,
            value:
              kpis?.avgDurationSec !== null && kpis?.avgDurationSec !== undefined
                ? `${kpis.avgDurationSec.toFixed(1)}s`
                : '—',
            sub: '从开始绘制至出图完成',
            icon: ClockIcon,
            accent: 'text-[#B88300] dark:text-[#E5A918]',
          },
          {
            label: '累计完成作品',
            value: kpis ? kpis.totalSucceeded.toLocaleString('zh-CN') : '—',
            sub: kpis ? `服务 ${kpis.totalUsers.toLocaleString('zh-CN')} 位创作者` : '统计中',
            icon: ImagesIcon,
            accent: 'text-foreground',
          },
          {
            label: '当前活跃队列',
            value: kpis ? String(kpis.activeQueueCount) : '—',
            sub: kpis && kpis.activeQueueCount === 0 ? '通道空闲，即刻响应' : '正在顺序处理中',
            icon: LayersIcon,
            accent: 'text-[#C42F16] dark:text-[#FF7A63]',
          },
        ].map((card) => {
          const Icon = card.icon
          return (
            <div
              key={card.label}
              className="rounded-2xl border border-border/85 bg-card p-4"
            >
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{card.label}</span>
                <Icon className={cn('size-4', card.accent)} />
              </div>
              <div className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-foreground">
                {card.value}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{card.sub}</div>
            </div>
          )
        })}
      </section>

      {/* 趋势图表 */}
      <section className="rounded-[22px] border border-border/85 bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ActivityIcon className="size-4 text-[#E5A918]" />
            <h2 className="text-sm font-extrabold text-foreground">核心趋势</h2>
          </div>
          <div
            role="radiogroup"
            aria-label="趋势图表切换"
            className="inline-flex items-center gap-0.5 rounded-full border border-border bg-secondary/65 p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={chartMode === 'volume'}
              onClick={() => setChartMode('volume')}
              className={cn(
                'h-7 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors',
                chartMode === 'volume'
                  ? 'bg-foreground font-semibold text-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              调用结果趋势
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={chartMode === 'latency'}
              onClick={() => setChartMode('latency')}
              className={cn(
                'h-7 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors',
                chartMode === 'latency'
                  ? 'bg-foreground font-semibold text-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              成功耗时趋势
            </button>
          </div>
        </div>

        {loading && !data ? (
          <div className="flex h-[220px] items-center justify-center gap-2 text-xs text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin text-[#E5A918]" />
            <span>正在聚合服务趋势数据…</span>
          </div>
        ) : data ? (
          <StatusTrendChart trend={data.trend} mode={chartMode} />
        ) : null}
      </section>

      {/* 服务公告 */}
      <section className="rounded-[22px] border border-border/85 bg-card p-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MegaphoneIcon className="size-4 text-[#E5A918]" />
            <h2 className="text-sm font-extrabold text-foreground">近期服务公告</h2>
          </div>
          <span className="text-xs text-muted-foreground">
            {data?.notices.length ? `共 ${data.notices.length} 条` : '当前无异常通告'}
          </span>
        </div>

        {data?.notices && data.notices.length > 0 ? (
          <div className="space-y-2.5">
            {data.notices.map((notice) => (
              <article
                key={notice.id}
                className="rounded-xl border border-border/80 bg-secondary/35 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-foreground">{notice.title}</h3>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatTimeStamp(notice.createdAt)}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                  {notice.content}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border py-8 text-center text-xs text-muted-foreground">
            各项服务运行稳定，暂无特别公告。
          </div>
        )}
      </section>
    </div>
  )
}
