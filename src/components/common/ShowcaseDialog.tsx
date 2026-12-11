import { useState, type ReactNode } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { CheckIcon, DownloadIcon, ExternalLinkIcon, PlusIcon, XIcon, ZoomInIcon, type LucideIcon } from 'lucide-react'
import { VermilionHankoStamp } from '@/components/motion/SkeuomorphicInstruments'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { CardAccent } from '@/lib/cardAccents'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface ShowcaseStageTabItem<T extends string = string> {
  id: T
  label: string
  icon: LucideIcon
}

export function ShowcaseStageTabs<T extends string>({
  items,
  value,
  onChange,
  layoutId = 'showcase-stage-tab-pill',
}: {
  items: ShowcaseStageTabItem<T>[]
  value: T
  onChange: (id: T) => void
  layoutId?: string
}) {
  const prefersReduced = useReducedMotion()
  return (
    <div className="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-border/80 bg-background/85 p-1 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-black/55">
      {items.map((item) => {
        const active = value === item.id
        const Icon = item.icon
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (!active) {
                playMechanicalSwitch(1.04)
                onChange(item.id)
              }
            }}
            className={cn(
              'relative inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-[scale,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96] sm:gap-1.5 sm:px-3.5 sm:py-1.5',
              active
                ? 'text-background dark:text-[#151412]'
                : 'text-muted-foreground hover:text-foreground dark:text-[#D6CEC0] dark:hover:text-white'
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING_CRISP}
                className="absolute inset-0 rounded-full bg-foreground shadow-sm dark:bg-gradient-to-b dark:from-[#F5C443] dark:to-[#C88E0B]"
              />
            )}
            <Icon className="relative z-10 size-3.5" />
            <span className="relative z-10">{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function ShowcaseArtworkFrame({
  imageUrl,
  alt,
  direction = 1,
  onZoom,
  paperMat = false,
  className,
}: {
  imageUrl: string
  alt: string
  direction?: 1 | -1
  onZoom?: () => void
  paperMat?: boolean
  className?: string
}) {
  const prefersReduced = useReducedMotion()
  return (
    <div className={cn('relative flex items-center justify-center px-10 py-1 sm:px-14', className)}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.button
          key={imageUrl}
          type="button"
          onClick={onZoom}
          disabled={!onZoom}
          aria-label={onZoom ? `放大查看：${alt}` : alt}
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, x: direction * 22, scale: 0.985 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: direction * -18, scale: 0.985 }}
          transition={{ duration: 0.22, ease: MOTION_EASE_OUT }}
          className={cn(
            'group relative overflow-hidden rounded-[20px] border p-2.5 text-left shadow-[0_18px_46px_-18px_rgba(18,16,12,0.22)] transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] sm:p-3 dark:shadow-[0_22px_52px_-16px_rgba(0,0,0,0.68)]',
            paperMat
              ? 'border-border/80 bg-[#FAF8F4] ring-1 ring-inset ring-black/[0.04] dark:border-[#E6E0D4]/30 dark:bg-[#F6F3EC] dark:ring-black/[0.06]'
              : 'border-border/80 bg-background ring-1 ring-inset ring-black/[0.04] dark:border-white/14 dark:bg-white/[0.045] dark:ring-white/[0.06]',
            onZoom && 'cursor-zoom-in hover:border-foreground/30 dark:hover:border-white/28'
          )}
        >
          <div className="relative overflow-hidden rounded-[12px]">
            <img
              src={imageUrl}
              alt={alt}
              draggable={false}
              className="block max-h-[360px] w-auto max-w-[min(72vw,410px)] object-contain select-none sm:max-h-[440px]"
            />
            {onZoom && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-xs font-medium text-white/95 opacity-0 ring-1 ring-white/15 backdrop-blur-md transition-opacity duration-150 group-hover:opacity-100"
              >
                <ZoomInIcon className="size-3" />
                <span>放大</span>
              </span>
            )}
          </div>
        </motion.button>
      </AnimatePresence>
    </div>
  )
}

export interface ShowcaseDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  accent: CardAccent
  categoryLabel: string
  secondaryTag?: string
  title: string
  subtitle?: string
  stageTopLeft?: ReactNode
  stageContent: ReactNode
  stageFooter?: ReactNode
  sidebarBody?: ReactNode
  picked: boolean
  pickLabel: string
  stampLabel?: string
  onTogglePick: () => void
  downloadHref: string
  downloadName?: string
  downloadLabel?: string
  downloadExternal?: boolean
  externalHref: string
  externalLabel?: string
}

export function ShowcaseDialog({
  open,
  onOpenChange,
  accent,
  categoryLabel,
  secondaryTag,
  title,
  subtitle,
  stageTopLeft,
  stageContent,
  stageFooter,
  sidebarBody,
  picked,
  pickLabel,
  stampLabel = '已加入参考组合',
  onTogglePick,
  downloadHref,
  downloadName,
  downloadLabel = '下载高清图',
  downloadExternal = false,
  externalHref,
  externalLabel = '新窗口打开',
}: ShowcaseDialogProps) {
  const [stampTick, setStampTick] = useState(0)

  const handleTogglePick = () => {
    if (!picked) {
      setStampTick((t) => t + 1)
    } else {
      playMechanicalSwitch(0.9)
    }
    onTogglePick()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-[960px] overflow-y-auto rounded-[24px] border border-border bg-card p-0 text-foreground shadow-2xl sm:max-w-[960px]"
      >
        <div className="relative grid md:grid-cols-[1.25fr_340px]">
          <DialogClose asChild>
            <button
              type="button"
              aria-label="关闭弹窗"
              className="absolute top-4 right-4 z-30 flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-muted-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 ease-[var(--ease-out)] before:absolute before:-inset-1.5 before:content-[''] hover:bg-muted hover:text-foreground active:scale-[0.96]"
            >
              <XIcon className="size-4" />
            </button>
          </DialogClose>

          {/* 左侧：双主题暖纸 / 深炭展台 */}
          <div className="relative flex min-h-[300px] flex-col items-center justify-between overflow-hidden bg-[#F2EEE6] px-4 pt-14 pb-4 text-foreground sm:min-h-[520px] sm:px-6 sm:pt-16 sm:pb-6 dark:bg-[#131210] dark:text-[#F5F1E8]">
            <span
              aria-hidden="true"
              className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1px]"
            />
            {/* 光学取景四角微标尺 */}
            <span aria-hidden="true" className="pointer-events-none absolute top-3.5 left-3.5 size-3.5 border-t border-l border-[#C79326]/45 dark:border-[#E5A918]/45" />
            <span aria-hidden="true" className="pointer-events-none absolute top-3.5 right-3.5 size-3.5 border-t border-r border-[#C79326]/45 dark:border-[#E5A918]/45" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-3.5 left-3.5 size-3.5 border-b border-l border-[#C79326]/45 dark:border-[#E5A918]/45" />
            <span aria-hidden="true" className="pointer-events-none absolute right-3.5 bottom-3.5 size-3.5 border-r border-b border-[#C79326]/45 dark:border-[#E5A918]/45" />

            <VermilionHankoStamp
              stampTick={stampTick}
              label={stampLabel}
              sublabel="归档"
              className="right-6 bottom-6"
            />

            {stageTopLeft && <div className="absolute top-3 left-3 z-20 pr-12 sm:top-4 sm:left-4 md:pr-0">{stageTopLeft}</div>}

            <div className="relative z-10 flex w-full flex-1 items-center justify-center">{stageContent}</div>

            {stageFooter && <div className="relative z-20 flex flex-col items-center gap-2.5 pt-2">{stageFooter}</div>}
          </div>

          {/* 右侧：克制编排的信息与行动栏 */}
          <div className="flex flex-col justify-between gap-4 border-t border-border bg-card p-4 sm:gap-6 sm:p-7 md:max-h-[84dvh] md:overflow-y-auto md:overscroll-contain md:border-t-0 md:border-l lg:max-h-[82vh]">
            <div className="space-y-5">
              <DialogHeader className="space-y-3 text-left md:pr-9">
                {(categoryLabel || secondaryTag) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {categoryLabel && (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1',
                          accent.pill
                        )}
                      >
                        <span className={cn('size-1.5 rounded-full', accent.dot)} />
                        {categoryLabel}
                      </span>
                    )}
                    {secondaryTag && (
                      <span className="rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium text-foreground">
                        {secondaryTag}
                      </span>
                    )}
                  </div>
                )}
                <DialogTitle className="text-lg leading-snug font-semibold tracking-tight text-foreground sm:text-xl">
                  {title}
                </DialogTitle>
                {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
              </DialogHeader>

              <div className="h-px bg-border" />

              {sidebarBody}
            </div>

            <div className="sticky bottom-0 z-20 -mx-4 flex items-center gap-2 border-t border-border bg-card/95 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-md sm:-mx-7 sm:px-7 md:static md:mx-0 md:border-t-0 md:bg-transparent md:p-0 md:pt-2 md:backdrop-blur-none">
              <button
                type="button"
                onClick={handleTogglePick}
                className={cn(
                  'group flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-bold transition-[transform,scale,translate,background-color,border-color,color,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                  picked
                    ? 'bg-[#19857B] text-white hover:bg-[#146f66]'
                    : 'skin-accent-btn'
                )}
              >
                <span className="relative inline-flex size-4 shrink-0 items-center justify-center">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={picked ? 'picked' : 'unpicked'}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
                      className="inline-flex items-center justify-center"
                    >
                      {picked ? <CheckIcon className="size-4" /> : <PlusIcon className="size-4" />}
                    </motion.span>
                  </AnimatePresence>
                </span>
                <span>{pickLabel}</span>
              </button>

              {!downloadExternal && (() => {
                const isCrossOrigin =
                  typeof window !== 'undefined' &&
                  /^https?:\/\//i.test(downloadHref) &&
                  !downloadHref.startsWith(window.location.origin)
                return (
                  <Button
                    variant="outline"
                    size="icon"
                    title={downloadLabel}
                    aria-label={downloadLabel}
                    className="size-11 shrink-0 rounded-full"
                    asChild
                  >
                    <a
                      href={downloadHref}
                      download={isCrossOrigin ? undefined : downloadName}
                      target={isCrossOrigin ? '_blank' : undefined}
                      rel="noopener noreferrer"
                    >
                      <DownloadIcon className="size-4" />
                    </a>
                  </Button>
                )
              })()}
              <Button
                variant="outline"
                size="icon"
                title={externalLabel}
                aria-label={externalLabel}
                className="size-11 shrink-0 rounded-full"
                asChild
              >
                <a href={externalHref} target="_blank" rel="noopener noreferrer">
                  <ExternalLinkIcon className="size-4" />
                </a>
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
