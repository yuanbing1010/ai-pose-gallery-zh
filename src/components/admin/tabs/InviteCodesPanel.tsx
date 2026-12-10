import { useCallback, useEffect, useState } from 'react'
import {
  CopyIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  createAdminInviteCodesApi,
  deleteAdminInviteCodeApi,
  fetchAdminInviteCodesApi,
  toggleAdminInviteCodeApi,
} from '@/lib/adminApiClient'
import { toast } from '@/lib/notifications'
import type { InviteCodeItem } from '@/types/gallery'
import {
  AdminBadge,
  AdminField,
  AdminFilterBar,
  AdminPagination,
  AdminPanel,
} from '../AdminPrimitives'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_INPUT_CLS,
  ADMIN_TEXT_INPUT_CLS,
  formatAdminDateTime,
  type AdminConfirmAction,
} from '../auditHelpers'

type InviteFilter = 'all' | 'active' | 'exhausted' | 'disabled' | 'expired'

interface InviteCodesPanelProps {
  reloadTick: number
  onConfirm: (action: AdminConfirmAction) => void
}

const PAGE_LIMIT = 20

export function InviteCodesPanel({ reloadTick, onConfirm }: InviteCodesPanelProps) {
  const [codes, setCodes] = useState<InviteCodeItem[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState({
    all: 0,
    active: 0,
    exhausted: 0,
    disabled: 0,
    expired: 0,
  })
  const [codeFilter, setCodeFilter] = useState<InviteFilter>('all')
  const [queryInput, setQueryInput] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(false)

  const [newCount, setNewCount] = useState('10')
  const [newMaxUses, setNewMaxUses] = useState('1')
  const [newDays, setNewDays] = useState('30')
  const [newPrefix, setNewPrefix] = useState('INV')
  const [newNote, setNewNote] = useState('')
  const [creating, setCreating] = useState(false)
  const [renderedAt, setRenderedAt] = useState(() => Date.now())

  const loadData = useCallback(
    async (offsetOverride?: number) => {
      setLoading(true)
      try {
        const res = await fetchAdminInviteCodesApi({
          limit: PAGE_LIMIT,
          offset: offsetOverride ?? offset,
          filter: codeFilter,
          q: appliedQuery.trim() || undefined,
        })
        setCodes(res.codes)
        setTotal(res.total)
        setCounts(res.counts)
        setRenderedAt(Date.now())
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '加载邀请码失败')
      } finally {
        setLoading(false)
      }
    },
    [appliedQuery, codeFilter, offset]
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedQuery(queryInput)
      setOffset(0)
    }, 280)
    return () => window.clearTimeout(timer)
  }, [queryInput])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadData, reloadTick])

  const handleCreate = async () => {
    const count = Number(newCount)
    const maxUses = Number(newMaxUses)
    const expiresDaysRaw = newDays.trim()
    const expiresDays = expiresDaysRaw ? Number(expiresDaysRaw) : null

    if (!Number.isInteger(count) || count < 1 || count > 50) {
      toast.error('生成数量需为 1~50 的整数')
      return
    }
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100_000) {
      toast.error('可用人数需为 1~100000 的整数')
      return
    }
    if (
      expiresDays !== null &&
      (!Number.isInteger(expiresDays) || expiresDays < 1 || expiresDays > 3650)
    ) {
      toast.error('有效天数需为 1~3650 的整数，留空表示永久')
      return
    }

    setCreating(true)
    try {
      const res = await createAdminInviteCodesApi({
        count,
        maxUses,
        expiresDays,
        prefix: newPrefix.trim() || 'INV',
        note: newNote.trim(),
      })
      setNewNote('')
      toast.success(`已生成 ${res.codes.length} 个注册邀请码`)
      try {
        await navigator.clipboard.writeText(res.codes.map((c) => c.code).join('\n'))
        toast.info('已自动复制新生成的邀请码到剪贴板')
      } catch {
        // Ignore clipboard fallback
      }
      setOffset(0)
      await loadData(0)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '生成邀请码失败')
    } finally {
      setCreating(false)
    }
  }

  const handleToggleStatus = async (item: InviteCodeItem) => {
    const next = item.status === 'active' ? 'disabled' : 'active'
    const exec = async () => {
      await toggleAdminInviteCodeApi(item.id, next)
      toast.success(next === 'active' ? '已启用邀请码' : '已停用邀请码')
      await loadData()
    }
    if (next === 'disabled') {
      onConfirm({
        title: `停用邀请码 ${item.code}`,
        description: '停用后新访客将无法使用该邀请码注册，可随时重新启用。',
        confirmLabel: '确认停用',
        destructive: true,
        run: exec,
      })
      return
    }
    try {
      await exec()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '操作失败')
    }
  }

  const handleDelete = (item: InviteCodeItem) => {
    onConfirm({
      title: `删除邀请码 ${item.code}`,
      description: '仅未使用的邀请码支持永久删除，删除后无法恢复。',
      confirmLabel: '确认删除',
      destructive: true,
      run: async () => {
        await deleteAdminInviteCodeApi(item.id)
        toast.success(`已删除邀请码 ${item.code}`)
        await loadData()
      },
    })
  }

  const downloadBlobFile = (filename: string, mime: string, content: string) => {
    const blob = new Blob([content], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleExportTxt = () => {
    if (codes.length === 0) return
    downloadBlobFile(
      `invite-codes-${codeFilter}.txt`,
      'text/plain;charset=utf-8',
      codes.map((c) => c.code).join('\n')
    )
    toast.success(`已导出本页 ${codes.length} 条邀请码（TXT）`)
  }

  const handleExportCsv = () => {
    if (codes.length === 0) return
    const esc = (v: string | number | null) => {
      const s = v === null ? '' : String(v)
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const header = 'code,usedCount,maxUses,status,expiresAt,note'
    const lines = codes.map((c) =>
      [
        c.code,
        c.usedCount,
        c.maxUses,
        c.status,
        c.expiresAt ? new Date(c.expiresAt).toISOString() : '',
        c.note || '',
      ]
        .map(esc)
        .join(',')
    )
    downloadBlobFile(
      `invite-codes-${codeFilter}.csv`,
      'text/csv;charset=utf-8',
      '\uFEFF' + [header, ...lines].join('\r\n')
    )
    toast.success(`已导出本页 ${codes.length} 条邀请码（CSV）`)
  }

  const activeAvailableOnPage = codes.filter(
    (c) =>
      c.status === 'active' &&
      c.usedCount < c.maxUses &&
      (c.expiresAt === null || c.expiresAt > renderedAt)
  )

  return (
    <AdminPanel
      title={`注册邀请码管理 (${counts.all})`}
      subtitle="支持一码一人或限次限时批次码；开启上方「注册必填邀请码」后，访客须凭有效码完成注册。"
      headerRight={
        loading ? <LoaderCircleIcon className="size-3.5 animate-spin text-zinc-400" /> : null
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <AdminField label="生成数量 (1~50)">
            <Input
              type="number"
              min={1}
              max={50}
              value={newCount}
              onChange={(e) => setNewCount(e.target.value)}
              className={ADMIN_INPUT_CLS}
            />
          </AdminField>
          <AdminField label="单码可用人数">
            <Input
              type="number"
              min={1}
              value={newMaxUses}
              onChange={(e) => setNewMaxUses(e.target.value)}
              className={ADMIN_INPUT_CLS}
            />
          </AdminField>
          <AdminField label="有效天数（留空永久）">
            <Input
              type="number"
              min={1}
              value={newDays}
              onChange={(e) => setNewDays(e.target.value)}
              className={ADMIN_INPUT_CLS}
            />
          </AdminField>
          <AdminField label="前缀">
            <Input
              value={newPrefix}
              onChange={(e) => setNewPrefix(e.target.value.toUpperCase())}
              className={ADMIN_INPUT_CLS}
            />
          </AdminField>
          <AdminField label="批次备注">
            <Input
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="内测群 / 活动名额等"
              className={ADMIN_TEXT_INPUT_CLS}
            />
          </AdminField>
        </div>

        <div className="flex justify-end border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <Button
            size="sm"
            className={ADMIN_BTN_CLS}
            disabled={creating}
            onClick={() => void handleCreate()}
          >
            {creating ? (
              <LoaderCircleIcon className="size-3.5 animate-spin" />
            ) : (
              <PlusIcon className="size-3.5" />
            )}
            批量生成邀请码
          </Button>
        </div>

        <AdminFilterBar
          options={[
            { id: 'all', label: `全部 (${counts.all})` },
            { id: 'active', label: `可用 (${counts.active})` },
            { id: 'exhausted', label: `已用完 (${counts.exhausted})` },
            { id: 'expired', label: `已过期 (${counts.expired})` },
            { id: 'disabled', label: `已停用 (${counts.disabled})` },
          ]}
          value={codeFilter}
          onChange={(f) => {
            setCodeFilter(f)
            setOffset(0)
          }}
          rightSlot={
            <div className="flex flex-wrap items-center gap-2">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  setOffset(0)
                  if (appliedQuery === queryInput && offset === 0) {
                    void loadData()
                  } else {
                    setAppliedQuery(queryInput)
                  }
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-zinc-400" />
                  <Input
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    placeholder="搜邀请码 / 备注…"
                    className="h-8 w-44 rounded-none pl-8 font-mono text-xs sm:w-52"
                  />
                </div>
                <Button type="submit" size="sm" variant="outline" className={ADMIN_BTN_CLS}>
                  查询
                </Button>
              </form>
              {codes.length > 0 && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={handleExportTxt}
                  >
                    <DownloadIcon className="size-3" />
                    导出 TXT
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className={ADMIN_BTN_SM_CLS}
                    onClick={handleExportCsv}
                  >
                    <DownloadIcon className="size-3" />
                    导出 CSV
                  </Button>
                </>
              )}
              {activeAvailableOnPage.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className={ADMIN_BTN_SM_CLS}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        activeAvailableOnPage.map((c) => c.code).join('\n')
                      )
                      toast.success(`已复制本页 ${activeAvailableOnPage.length} 个可用邀请码`)
                    } catch {
                      toast.error('剪贴板复制失败')
                    }
                  }}
                >
                  <CopyIcon className="size-3" />
                  复制本页可用 ({activeAvailableOnPage.length})
                </Button>
              )}
            </div>
          }
        />

        <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900">
              <tr>
                <th className="px-4 py-2.5">邀请码</th>
                <th className="px-4 py-2.5">已用 / 上限</th>
                <th className="px-4 py-2.5">过期时间</th>
                <th className="px-4 py-2.5">备注</th>
                <th className="px-4 py-2.5">状态</th>
                <th className="px-4 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {codes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center font-sans text-xs text-zinc-500">
                    {counts.all === 0
                      ? '暂无邀请码，可在上方批量生成。'
                      : '当前筛选条件下无邀请码记录。'}
                  </td>
                </tr>
              ) : (
                codes.map((c) => {
                  const isExpired = c.expiresAt !== null && c.expiresAt <= renderedAt
                  return (
                    <tr key={c.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/50">
                      <td className="px-4 py-2.5 font-bold">
                        <div className="inline-flex items-center gap-2">
                          <span>{c.code}</span>
                          <button
                            type="button"
                            aria-label="复制邀请码"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(c.code)
                                toast.success(`已复制 ${c.code}`)
                              } catch {
                                toast.error('复制失败，请手动复制')
                              }
                            }}
                            className="text-zinc-400 transition-colors hover:text-zinc-950 dark:hover:text-white"
                          >
                            <CopyIcon className="size-3" />
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        {c.usedCount} / {c.maxUses}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-500">
                        {c.expiresAt ? formatAdminDateTime(c.expiresAt) : '永久'}
                      </td>
                      <td className="px-4 py-2.5 font-sans text-zinc-500">{c.note || '—'}</td>
                      <td className="px-4 py-2.5">
                        <AdminBadge
                          tone={
                            c.status !== 'active'
                              ? 'danger'
                              : c.usedCount >= c.maxUses || isExpired
                                ? 'neutral'
                                : 'success'
                          }
                        >
                          {c.status !== 'active'
                            ? '已停用'
                            : isExpired
                              ? '已过期'
                              : c.usedCount >= c.maxUses
                                ? '已用完'
                                : '可用'}
                        </AdminBadge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className={ADMIN_BTN_SM_CLS}
                            onClick={() => void handleToggleStatus(c)}
                          >
                            {c.status === 'active' ? '停用' : '启用'}
                          </Button>
                          {c.usedCount === 0 && (
                            <Button
                              size="sm"
                              variant="outline"
                              title="删除未使用的邀请码"
                              aria-label={`删除邀请码 ${c.code}`}
                              className={`${ADMIN_BTN_SM_CLS} text-red-600 hover:bg-red-500/10`}
                              onClick={() => handleDelete(c)}
                            >
                              <Trash2Icon className="size-3" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <AdminPagination
          offset={offset}
          limit={PAGE_LIMIT}
          total={total}
          unitLabel="条"
          onPageChange={setOffset}
        />
      </div>
    </AdminPanel>
  )
}
