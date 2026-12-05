import {
  ArrowRightIcon,
  CopyIcon,
  DownloadIcon,
  LoaderCircleIcon,
  PaletteIcon,
  SmileIcon,
  UsersRoundIcon,
  WandSparklesIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  onSendToStudio: () => void
  onUseForTwoShot: () => void
  onUseForStickers: () => void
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
  onSendToStudio,
  onUseForTwoShot,
  onUseForStickers,
}: SheetResultWorkbenchProps) {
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
                  src={ver.imageUrl}
                  alt={ver.title}
                  className="h-full w-14 rounded-lg bg-white object-cover"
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
        <button
          type="button"
          onClick={() => onZoomImage(imageUrl, title)}
          className="block w-full cursor-zoom-in overflow-hidden rounded-xl focus-visible:ring-2 focus-visible:ring-[#E5A918] focus-visible:outline-none"
        >
          <img
            src={imageUrl}
            alt={title}
            className="mx-auto max-h-[58dvh] w-full object-contain"
          />
        </button>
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
              placeholder="角色名称（可选）"
              className="h-9 max-w-xs min-w-[140px] rounded-full border-border/90 bg-card px-3.5 text-base sm:text-xs dark:border-white/15 dark:bg-[#161513]/90"
            />
            <Button
              type="button"
              size="sm"
              disabled={exportingSpecCard}
              onClick={onExportSpecCard}
              className="h-9 shrink-0 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:bg-foreground/90 dark:bg-[#E5A918] dark:text-[#121110]"
            >
              {exportingSpecCard ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" />
              ) : (
                <DownloadIcon className="size-3.5" />
              )}
              <span>导出设定卡</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">继续创作</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onSendToStudio}
              className="h-9 rounded-full px-3.5 text-xs font-medium"
            >
              <WandSparklesIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
              <span>发创作台</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onUseForTwoShot}
              className="h-9 rounded-full px-3.5 text-xs font-medium"
            >
              <UsersRoundIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
              <span>多人合影</span>
            </Button>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onUseForStickers}
              className="h-9 rounded-full border-[#D9381E]/40 px-3.5 text-xs font-medium text-[#C42F16] hover:bg-[#D9381E]/10 dark:border-[#E5A918]/45 dark:text-[#F5C443] dark:hover:bg-[#E5A918]/12"
            >
              <SmileIcon className="size-3.5" />
              <span>做表情包</span>
              <ArrowRightIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
