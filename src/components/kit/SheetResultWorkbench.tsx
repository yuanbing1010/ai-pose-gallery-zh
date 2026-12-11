import { useState } from 'react'
import {
  CircleAlertIcon,
  CopyIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PaletteIcon,
  RotateCcwIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface SheetVersionThumb {
  imageUrl: string
  title: string
}

interface SheetResultWorkbenchProps {
  imageUrl: string
  title: string
  versions: readonly SheetVersionThumb[]
  palette: readonly string[]
  copiedHex: string | null
  specCardName: string
  exportingSpecCard: boolean
  onSelectVersion: (imageUrl: string) => void
  onZoomImage: (url: string, title: string) => void
  onCopyHex: (hex: string) => void
  onChangeSpecCardName: (name: string) => void
  onExportSpecCard: () => void
}

export function SheetResultWorkbench({
  imageUrl,
  title,
  versions,
  palette,
  copiedHex,
  specCardName,
  exportingSpecCard,
  onSelectVersion,
  onZoomImage,
  onCopyHex,
  onChangeSpecCardName,
  onExportSpecCard,
}: SheetResultWorkbenchProps) {
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null)
  const [retrySeq, setRetrySeq] = useState(0)
  const imageBroken = brokenUrl === imageUrl

  return (
    <div className="space-y-4">
      {versions.length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">本轮版本</span>
          {versions.map((ver, idx) => {
            const activeVer = ver.imageUrl === imageUrl
            return (
              <button
                key={ver.imageUrl}
                type="button"
                aria-pressed={activeVer}
                title={ver.title}
                onClick={() => {
                  playBrassDialTick()
                  onSelectVersion(ver.imageUrl)
                }}
                className={cn(
                  'relative flex h-12 shrink-0 cursor-pointer items-center gap-2 overflow-hidden rounded-xl border p-1 pr-2.5 transition-colors',
                  activeVer
                    ? 'border-[#E5A918]/85 bg-card text-foreground shadow-2xs dark:bg-[#22211e]'
                    : 'border-border/80 bg-secondary/45 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                )}
              >
                <img
                  src={toPrivateThumbUrl(ver.imageUrl)}
                  alt={ver.title}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-14 rounded-lg bg-secondary/75 object-cover dark:bg-[#161513]"
                />
                <span className="font-mono text-xs font-medium tabular-nums">
                  #{versions.length - idx}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div className="ed-mat overflow-hidden rounded-2xl p-2">
        {imageBroken ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-destructive/40 bg-card/70 px-5 py-16 text-center">
            <CircleAlertIcon className="size-7 text-destructive" />
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground">设定图加载失败</div>
              <p className="text-xs text-muted-foreground">网络波动或图片缓存已过期，请点击重试加载</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setBrokenUrl(null)
                setRetrySeq((n) => n + 1)
              }}
              className="h-8 rounded-full px-3.5 text-xs"
            >
              <RotateCcwIcon className="size-3.5" />
              <span>重试加载</span>
            </Button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onZoomImage(imageUrl, title)}
            className="block w-full cursor-zoom-in overflow-hidden rounded-xl focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none"
          >
            <img
              key={`${imageUrl}-${retrySeq}`}
              src={imageUrl}
              alt={title}
              onLoad={() => setBrokenUrl((cur) => (cur === imageUrl ? null : cur))}
              onError={() => setBrokenUrl(imageUrl)}
              className="mx-auto max-h-[58dvh] w-full object-contain"
            />
          </button>
        )}
      </div>

      <div className="space-y-3 rounded-2xl bg-secondary/40 p-4">
        {palette.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <PaletteIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
              <span>色卡</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {palette.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => onCopyHex(hex)}
                  title={`复制 ${hex}`}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card pr-2.5 pl-1.5 font-mono text-xs text-foreground transition-colors hover:border-foreground/35"
                >
                  <span
                    className="size-5 rounded-full border border-black/15"
                    style={{ backgroundColor: hex }}
                  />
                  <span>{copiedHex === hex ? '已复制' : hex}</span>
                  {copiedHex !== hex && <CopyIcon className="size-3 text-muted-foreground" />}
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-3',
            palette.length > 0 && 'border-t border-border/70 pt-3'
          )}
        >
          <div className="flex min-w-[220px] flex-1 items-center gap-2">
            <Input
              value={specCardName}
              onChange={(e) => onChangeSpecCardName(e.target.value)}
              maxLength={28}
              aria-label="演员或角色名称"
              placeholder="输入名称（可选）"
              className="h-9 max-w-xs min-w-[140px] rounded-full border-border/90 bg-card px-3.5 text-base sm:text-xs dark:border-white/15 dark:bg-[#161513]/90"
            />
            <Button
              type="button"
              size="sm"
              disabled={exportingSpecCard}
              onClick={onExportSpecCard}
              className="h-9 shrink-0 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:bg-foreground/90 dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#E5A918]/90"
            >
              {exportingSpecCard ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <DownloadIcon className="size-3.5" />
              )}
              <span>导出设定卡</span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
