import { useRef, type ReactNode } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { DownloadIcon, ExternalLinkIcon, XIcon } from 'lucide-react'
import { downloadFileName } from '@/lib/recipeImages'
import { ZoomViewport, type ZoomViewportProps } from './ZoomViewport'

interface ImageViewerProps extends ZoomViewportProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: string
  downloadName?: string
  children?: ReactNode
}

export function ImageViewer({ open, onOpenChange, title = '图片大图预览', downloadName, ...viewportProps }: ImageViewerProps) {
  const returnFocus = useRef<HTMLElement | null>(null)
  const resolvedDownloadName =
    downloadName || downloadFileName(title, viewportProps.imageUrl || '')
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-slot="dialog-overlay"
          data-frosted-surface="true"
          className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-[8px] ease-[var(--ease-out)] data-open:duration-180 data-closed:duration-130 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            const target =
              event.currentTarget instanceof HTMLElement
                ? event.currentTarget.querySelector<HTMLElement>('[data-zoom-viewport]')
                : null
            if (target) {
              event.preventDefault()
              target.focus()
            }
          }}
          onCloseAutoFocus={(event) => {
            if (returnFocus.current?.isConnected) {
              event.preventDefault()
              returnFocus.current.focus()
            }
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onOpenChange(false)
          }}
          className="fixed top-1/2 left-1/2 z-[101] flex h-[92dvh] w-[calc(100%-1.5rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-hidden overscroll-contain rounded-[24px] border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl outline-none duration-180 ease-[var(--ease-out)] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 data-closed:duration-130 sm:max-w-6xl sm:p-5"
        >
          <div className="flex shrink-0 items-center justify-between gap-2">
            <DialogPrimitive.Title className="truncate text-base font-semibold tracking-tight">
              {title}
            </DialogPrimitive.Title>
            <div className="flex shrink-0 items-center gap-2">
              {viewportProps.imageUrl && !viewportProps.children && (() => {
                const isCrossOrigin =
                  typeof window !== 'undefined' &&
                  /^https?:\/\//i.test(viewportProps.imageUrl) &&
                  !viewportProps.imageUrl.startsWith(window.location.origin)
                return (
                  <a
                    href={viewportProps.imageUrl}
                    download={isCrossOrigin ? undefined : resolvedDownloadName}
                    target={isCrossOrigin ? '_blank' : undefined}
                    rel={isCrossOrigin ? 'noopener noreferrer' : undefined}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background/90 px-3.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/35 hover:bg-secondary/70"
                  >
                    {isCrossOrigin ? (
                      <>
                        <ExternalLinkIcon className="size-3.5" />
                        <span>新窗口打开原图</span>
                      </>
                    ) : (
                      <>
                        <DownloadIcon className="size-3.5" />
                        <span>下载原图</span>
                      </>
                    )}
                  </a>
                )
              })()}
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="关闭图片预览"
                  className="flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              </DialogPrimitive.Close>
            </div>
          </div>
          <ZoomViewport
            {...viewportProps}
            className="min-h-0 flex-1 rounded-2xl border border-border/75 bg-[#F2EEE6] p-2 dark:bg-[#131210]"
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
