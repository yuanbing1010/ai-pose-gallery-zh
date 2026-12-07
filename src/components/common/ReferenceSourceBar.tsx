import type { ReactNode } from 'react'
import { ImagePlusIcon, ImagesIcon, UploadIcon, XIcon, type LucideIcon } from 'lucide-react'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'

interface ReferenceSourceBarProps {
  title?: string
  hasSource: boolean
  sourceBadge?: string | null
  disabled?: boolean
  clearTitle?: string
  extraRight?: ReactNode
  onPickLocal: () => void
  onOpenPicker: () => void
  onClearSource: () => void
}

/** 统一单图 AI 工具的参考图顶栏：中性双入口（本地上传 / 站内选图）+ 来源与清空 */
export function ReferenceSourceBar({
  title = '参考图',
  hasSource,
  sourceBadge,
  disabled = false,
  clearTitle = '清空',
  extraRight,
  onPickLocal,
  onOpenPicker,
  onClearSource,
}: ReferenceSourceBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-sm font-semibold text-foreground">{title}</span>
        {hasSource && (
          <>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                playBrassDialTick()
                onPickLocal()
              }}
              className="group inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-secondary/55 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
            >
              <UploadIcon className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
              <span>本地上传</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                playBrassDialTick()
                onOpenPicker()
              }}
              className="group inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-secondary/55 px-3 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ImagesIcon className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
              <span>站内选图</span>
            </button>
          </>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        {extraRight}
        {hasSource ? (
          <>
            {sourceBadge && (
              <span className="hidden rounded-full bg-secondary/75 px-2.5 py-0.5 text-xs text-muted-foreground sm:inline">
                {sourceBadge}
              </span>
            )}
            <button
              type="button"
              disabled={disabled}
              aria-label="清空当前参考图"
              title={clearTitle}
              onClick={onClearSource}
              className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/50 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
            >
              <XIcon className="size-3.5" />
            </button>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">待选图</span>
        )}
      </div>
    </div>
  )
}

interface ReferenceEmptyDropzoneProps {
  title: string
  hint?: string
  icon?: LucideIcon
  disabled?: boolean
  onPickLocal: () => void
  onOpenPicker: () => void
  className?: string
}

/** 统一单图 AI 工具的空态上传取景框：中性双按钮 + 拖拽与粘贴提示 */
export function ReferenceEmptyDropzone({
  title,
  hint,
  icon: Icon = ImagePlusIcon,
  disabled = false,
  onPickLocal,
  onOpenPicker,
  className,
}: ReferenceEmptyDropzoneProps) {
  return (
    <div
      className={cn(
        'flex h-full w-full flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-foreground/18 bg-card/50 px-5 py-8 text-center transition-colors hover:border-[#E5A918]/65 hover:bg-card/70 dark:border-white/15 dark:bg-white/[0.025] dark:hover:bg-white/[0.04]',
        className
      )}
    >
      <div className="flex size-14 items-center justify-center rounded-full border border-[#E5A918]/40 bg-gradient-to-br from-white via-[#F4F0E6] to-[#E8E2D5] shadow-[0_10px_24px_rgba(20,18,14,0.10)] dark:from-[#282622] dark:via-[#1E1C19] dark:to-[#161513]">
        <Icon className="size-5 text-[#855B00] dark:text-[#F5C443]" />
      </div>

      <div className="space-y-1">
        <div className="text-base font-semibold text-foreground">{title}</div>
        <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
          {hint ?? `拖入图片到此处或 ${formatShortcut('V')} 粘贴，也可点击下方选图`}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            playBrassDialTick()
            onPickLocal()
          }}
          className="group inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-4 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
        >
          <UploadIcon className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
          <span>本地上传</span>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            playBrassDialTick()
            onOpenPicker()
          }}
          className="group inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-4 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ImagesIcon className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
          <span>站内选图</span>
        </button>
      </div>
    </div>
  )
}
