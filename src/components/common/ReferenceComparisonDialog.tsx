import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from 'react'
import { MinusIcon, MoveHorizontalIcon, PlusIcon, RotateCcwIcon, XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { cn } from '@/lib/utils'
import type { GenerationHistoryItem } from '@/types/gallery'

interface Props { result: GenerationHistoryItem | null; open: boolean; onOpenChange: (open: boolean) => void }
interface View { zoom: number; x: number; y: number }
interface Dimensions { width: number; height: number }
const initialView: View = { zoom: 1, x: 0, y: 0 }

export function ReferenceComparisonDialog({ result, open, onOpenChange }: Props) {
  const returnFocus = useRef<HTMLElement | null>(null)
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          data-slot="dialog-overlay"
          className="fixed inset-0 z-[100] bg-black/65 backdrop-blur-md ease-[var(--ease-out)] data-open:duration-180 data-closed:duration-130 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
        />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => {
            event.stopPropagation()
          }}
          onOpenAutoFocus={() => {
            returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            if (returnFocus.current?.isConnected) {
              event.preventDefault()
              returnFocus.current.focus()
            }
          }}
          className="fixed top-1/2 left-1/2 z-[101] flex h-[92dvh] w-[calc(100%-1.5rem)] max-w-6xl -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-hidden overscroll-contain rounded-[24px] border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl outline-none ease-[var(--ease-out)] data-open:duration-180 data-closed:duration-130 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 sm:max-w-6xl sm:p-5"
        >
          {result ? (
            <ComparisonContent key={result.id} result={result} />
          ) : (
            <div className="flex shrink-0 items-center justify-between gap-2">
              <DialogPrimitive.Title className="text-base font-semibold">对比参考</DialogPrimitive.Title>
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="关闭参考对比"
                  className="flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              </DialogPrimitive.Close>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

function ComparisonContent({ result }: { result: GenerationHistoryItem }) {
  const refs = comparisonReferences(result)
  const [selected, setSelected] = useState(refs[0]?.id || '')
  const [mode, setMode] = useState<'side' | 'slider'>('side')
  const [split, setSplit] = useState(50)
  const clipLayerRef = useRef<HTMLDivElement | null>(null)
  const dividerTrackRef = useRef<HTMLDivElement | null>(null)
  const liveSplitRef = useRef(50)
  const [requestedView, setView] = useState<View>(initialView)
  const [natural, setNatural] = useState<Record<string, Dimensions>>({})
  const [panes, setPanes] = useState<Record<string, Dimensions>>({})
  const current = useRef(initialView)
  const reference = refs.find((item) => item.id === selected) || refs[0]
  const clampView = (next: View) => {
    const zoom = Math.max(1, Math.min(8, next.zoom))
    const bounds = [[result.imageUrl, 'result'], ...(reference ? [[reference.url, 'reference']] : [])].flatMap(([url, paneId]) => {
      const image = natural[url], pane = panes[mode === 'slider' && reference ? 'slider' : paneId]
      if (!image || !pane || !pane.width || !pane.height) return []
      const fit = Math.min(pane.width / image.width, pane.height / image.height)
      return [{ x: Math.max(0, (image.width * fit * zoom / pane.width - 1) / 2), y: Math.max(0, (image.height * fit * zoom / pane.height - 1) / 2) }]
    })
    const maxX = bounds.length ? Math.min(...bounds.map((bound) => bound.x)) : 0
    const maxY = bounds.length ? Math.min(...bounds.map((bound) => bound.y)) : 0
    return { zoom, x: Math.max(-maxX, Math.min(maxX, next.x)), y: Math.max(-maxY, Math.min(maxY, next.y)) }
  }
  const view = clampView(requestedView)
  useEffect(() => {
    current.current = view
  }, [view])
  const update = (next: View) => {
    current.current = clampView(next)
    setView(current.current)
  }
  const imageSize = (url: string, size: Dimensions) =>
    setNatural((previous) => (previous[url]?.width === size.width && previous[url]?.height === size.height ? previous : { ...previous, [url]: size }))
  const paneSize = (id: string, size: Dimensions) =>
    setPanes((previous) => (previous[id]?.width === size.width && previous[id]?.height === size.height ? previous : { ...previous, [id]: size }))
  const zoomAt = (zoom: number, x = 0, y = 0) => {
    const old = clampView(current.current), nextZoom = Math.max(1, Math.min(8, zoom)), ratio = nextZoom / old.zoom
    update({ zoom: nextZoom, x: x - (x - old.x) * ratio, y: y - (y - old.y) * ratio })
  }
  const transform: CSSProperties = { transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.zoom})` }
  const gestureProps = { view, currentRef: current, update, zoomAt }
  const applyVisualSplit = (pct: number, commitState = false) => {
    const clamped = Math.round(Math.max(0, Math.min(100, pct)))
    liveSplitRef.current = clamped
    if (clipLayerRef.current) {
      clipLayerRef.current.style.clipPath = `inset(0 ${100 - clamped}% 0 0)`
    }
    if (dividerTrackRef.current) {
      dividerTrackRef.current.style.transform = `translate3d(${clamped}%, 0, 0)`
    }
    if (commitState) {
      setSplit(clamped)
    }
  }
  const updateSplitFromPointer = (el: HTMLElement, clientX: number, commitState = false) => {
    const surface = el.closest('[role="region"]') ?? el.parentElement
    if (!surface) return
    const rect = surface.getBoundingClientRect()
    if (rect.width <= 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    applyVisualSplit(pct, commitState)
  }

  return (
    <>
      {/* 紧凑顶栏：左侧标题/参考切换/模式与缩放折行自适应，关闭键始终固定右上 */}
      <div className="flex shrink-0 items-start justify-between gap-2 md:items-center">
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <DialogPrimitive.Title className="shrink-0 text-base font-semibold tracking-tight">
              对比参考
            </DialogPrimitive.Title>

            {reference && refs.length > 1 && (
              <Select
                value={reference.id}
                onValueChange={(v) => {
                  setSelected(v)
                }}
              >
                <SelectTrigger
                  aria-label="选择本次生成的参考"
                  className="h-8.5 w-auto max-w-[190px] rounded-full border-border bg-background/90 px-3 text-xs sm:max-w-[260px]"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="z-[110]">
                  {refs.map((item) => (
                    <SelectItem key={item.id} value={item.id} className="text-xs">
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reference && (
              <div role="group" aria-label="对比模式" className="ks-recess inline-flex items-center gap-0.5 rounded-full p-0.5">
                {(
                  [
                    ['side', '并排'],
                    ['slider', '滑杆'],
                  ] as const
                ).map(([id, label]) => {
                  const active = mode === id
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMode(id)}
                      className={cn(
                        'h-7.5 cursor-pointer rounded-full px-3 text-xs font-medium transition-colors',
                        active
                          ? 'bg-foreground font-semibold text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            )}

            <div
              aria-label="共同缩放控制"
              className="inline-flex h-9.5 items-center gap-0.5 rounded-full border border-border bg-background/90 px-0.5 text-xs"
            >
              <button
                type="button"
                aria-label="共同缩小"
                disabled={view.zoom <= 1}
                onClick={() => zoomAt(current.current.zoom / 1.25)}
                className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-35"
              >
                <MinusIcon className="size-3.5" />
              </button>
              <span className="min-w-11 text-center font-mono text-xs tabular-nums" aria-live="polite">
                {Math.round(view.zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="共同放大"
                disabled={view.zoom >= 8}
                onClick={() => zoomAt(current.current.zoom * 1.25)}
                className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-35"
              >
                <PlusIcon className="size-3.5" />
              </button>
              {view.zoom > 1 && (
                <button
                  type="button"
                  aria-label="复位缩放"
                  title="复位缩放"
                  onClick={() => update(initialView)}
                  className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <RotateCcwIcon className="size-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <DialogPrimitive.Close asChild>
          <button
            type="button"
            aria-label="关闭参考对比"
            className="flex size-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-background/90 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </DialogPrimitive.Close>
      </div>

      {!reference && (
        <p role="status" className="shrink-0 rounded-xl border border-border/75 bg-secondary/45 px-3.5 py-2 text-xs text-muted-foreground">
          这条记录未保存参考图，仅展示生成结果。
        </p>
      )}

      {reference && mode === 'slider' ? (
        <ComparisonSurface {...gestureProps} onSize={(size) => paneSize('slider', size)} label="滑杆对比" className="min-h-0 flex-1">
          <ComparisonImage key={`result:${result.imageUrl}`} url={result.imageUrl} label="生成结果" transform={transform} onSize={(size) => imageSize(result.imageUrl, size)} />
          <div ref={clipLayerRef} className="pointer-events-none absolute inset-0 bg-[#F2EEE6] dark:bg-[#131210]" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}>
            <ComparisonImage key={reference.url} url={reference.url} label={reference.label} transform={transform} onSize={(size) => imageSize(reference.url, size)} />
          </div>
          <div
            ref={dividerTrackRef}
            style={{ transform: `translate3d(${split}%, 0, 0)` }}
            className="pointer-events-none absolute inset-0 z-10"
          >
            <div
              role="slider"
              tabIndex={0}
              aria-label="左右拖动调整参考对比位置"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={split}
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return
                if (e.currentTarget.hasPointerCapture(e.pointerId)) return
                e.stopPropagation()
                e.currentTarget.focus()
                e.currentTarget.setPointerCapture(e.pointerId)
                updateSplitFromPointer(e.currentTarget, e.clientX, false)
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
                updateSplitFromPointer(e.currentTarget, e.clientX, false)
              }}
              onPointerUp={() => setSplit(liveSplitRef.current)}
              onPointerCancel={() => setSplit(liveSplitRef.current)}
              onLostPointerCapture={() => setSplit(liveSplitRef.current)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 10 : 5
                if (e.key === 'ArrowLeft') {
                  e.preventDefault()
                  e.stopPropagation()
                  applyVisualSplit(liveSplitRef.current - step, true)
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault()
                  e.stopPropagation()
                  applyVisualSplit(liveSplitRef.current + step, true)
                } else if (e.key === 'Home') {
                  e.preventDefault()
                  e.stopPropagation()
                  applyVisualSplit(0, true)
                } else if (e.key === 'End') {
                  e.preventDefault()
                  e.stopPropagation()
                  applyVisualSplit(100, true)
                }
              }}
              className="pointer-events-auto relative flex h-full w-8 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A918]"
            >
              <div className="h-full w-0.5 bg-[#C79326] shadow dark:bg-[#E5A918]" />
              <span className="absolute flex size-8 items-center justify-center rounded-full border border-border bg-background/95 text-foreground shadow-md ring-1 ring-black/10 dark:ring-white/15">
                <MoveHorizontalIcon className="size-3.5" />
              </span>
            </div>
          </div>
          <div className="pointer-events-none absolute inset-x-3 top-3 flex justify-between gap-2 text-xs">
            <span className="max-w-[55%] truncate rounded-full border border-border/80 bg-background/85 px-2.5 py-0.5 font-medium text-foreground backdrop-blur-md">
              {reference.label}
            </span>
            <span className="shrink-0 rounded-full border border-border/80 bg-background/85 px-2.5 py-0.5 font-medium text-foreground backdrop-blur-md">
              生成结果
            </span>
          </div>
        </ComparisonSurface>
      ) : (
        <div className={`grid min-h-0 flex-1 gap-3 ${reference ? 'grid-rows-2 md:grid-cols-2 md:grid-rows-1' : 'grid-cols-1'}`}>
          {reference && (
            <ComparisonSurface {...gestureProps} onSize={(size) => paneSize('reference', size)} label={reference.label}>
              <ComparisonImage key={reference.url} url={reference.url} label={reference.label} transform={transform} onSize={(size) => imageSize(reference.url, size)} />
              <PaneLabel label={reference.label} />
            </ComparisonSurface>
          )}
          <ComparisonSurface {...gestureProps} onSize={(size) => paneSize('result', size)} label="生成结果">
            <ComparisonImage key={result.imageUrl} url={result.imageUrl} label="生成结果" transform={transform} onSize={(size) => imageSize(result.imageUrl, size)} />
            <PaneLabel label="生成结果" />
          </ComparisonSurface>
        </div>
      )}
    </>
  )
}

function PaneLabel({ label }: { label: string }) {
  return (
    <span className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-1.5rem)] truncate rounded-full border border-border/80 bg-background/85 px-2.5 py-0.5 text-xs font-medium text-foreground backdrop-blur-md">
      {label}
    </span>
  )
}

function ComparisonImage({ url, label, transform, onSize }: { url: string; label: string; transform: CSSProperties; onSize: (size: Dimensions) => void }) {
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading')
  return <>
    {state !== 'failed' && <img src={url} alt={label} draggable={false} className="pointer-events-none absolute inset-0 h-full w-full select-none object-contain" style={transform} onLoad={(e) => { setState('loaded'); onSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight }) }} onError={() => setState('failed')} />}
    {state !== 'loaded' && <div role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-muted-foreground">{state === 'loading' ? '图片加载中…' : `${label}加载失败，可选择其他参考或稍后重试。`}</div>}
  </>
}

function ComparisonSurface({ children, label, className = '', view, currentRef, update, zoomAt, onSize }: {
  children: ReactNode; label: string; className?: string; view: View; currentRef: RefObject<View>; update: (next: View) => void; zoomAt: (zoom: number, x?: number, y?: number) => void; onSize: (size: Dimensions) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const rectRef = useRef<DOMRect | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const previous = useRef<{ x: number; y: number; distance: number } | null>(null)
  const reportSize = useEffectEvent(onSize)
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => { rectRef.current = null; reportSize({ width: entry.contentRect.width, height: entry.contentRect.height }); pointers.current.clear(); previous.current = null })
    observer.observe(surface.current!)
    return () => observer.disconnect()
  }, [])
  const point = (clientX: number, clientY: number, forceFreshRect = false) => {
    const rect = (!forceFreshRect && rectRef.current) ? rectRef.current : (rectRef.current = surface.current!.getBoundingClientRect())
    return { x: (clientX - rect.left) / rect.width - 0.5, y: (clientY - rect.top) / rect.height - 0.5 }
  }
  const handleWheel = useEffectEvent((e: WheelEvent) => { e.preventDefault(); const p = point(e.clientX, e.clientY, true); zoomAt(currentRef.current.zoom * Math.exp(-e.deltaY * 0.002), p.x, p.y) })
  useEffect(() => { const el = surface.current!; const wheel = (e: WheelEvent) => handleWheel(e); el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel) }, [])
  const gesture = () => {
    const points = [...pointers.current.values()]
    if (!points.length) return null
    const a = points[0], b = points[1] || a
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
  }
  const release = (e: PointerEvent<HTMLDivElement>) => { pointers.current.delete(e.pointerId); previous.current = gesture(); if (pointers.current.size === 0) rectRef.current = null }
  return <div ref={surface} role="region" tabIndex={0} aria-label={`${label}；共同缩放和移动`} className={`relative min-h-0 overflow-hidden rounded-2xl border border-border/75 bg-[#F2EEE6] outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring dark:bg-[#131210] ${className}`} style={{ touchAction: 'none', cursor: view.zoom > 1 ? 'grab' : 'default' }}
    onDoubleClick={(e) => {
      if (e.target !== e.currentTarget) return
      if (currentRef.current.zoom > 1.05) {
        update(initialView)
      } else {
        const p = point(e.clientX, e.clientY, true)
        zoomAt(2.2, p.x, p.y)
      }
    }}
    onKeyDown={(e) => {
      if (e.target !== e.currentTarget) return
      const old = currentRef.current
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(old.zoom * 1.25) }
      if (e.key === '-') { e.preventDefault(); zoomAt(old.zoom / 1.25) }
      if (e.key === '0' || e.key === 'Home') { e.preventDefault(); update(initialView) }
      const delta: Record<string, [number, number]> = { ArrowLeft: [0.05, 0], ArrowRight: [-0.05, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }
      if (delta[e.key] && old.zoom > 1) { e.preventDefault(); const [x, y] = delta[e.key]; update({ ...old, x: old.x + x, y: old.y + y }) }
    }}
    onPointerDown={(e) => { if (e.button !== 0) return; rectRef.current = e.currentTarget.getBoundingClientRect(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId); pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); previous.current = gesture() }}
    onPointerMove={(e) => {
      if (!pointers.current.has(e.pointerId)) return
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const next = gesture(), old = previous.current, state = currentRef.current
      if (next && old) {
        const p = point(next.x, next.y), before = point(old.x, old.y)
        const zoom = next.distance && old.distance ? Math.max(1, Math.min(8, state.zoom * next.distance / old.distance)) : state.zoom
        const ratio = zoom / state.zoom
        const nextView = { zoom, x: p.x - (before.x - state.x) * ratio, y: p.y - (before.y - state.y) * ratio }
        update(nextView)
      }
      previous.current = next
    }} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>{children}</div>
}
