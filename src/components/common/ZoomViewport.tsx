import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { MinusIcon, PlusIcon, RotateCcwIcon, SearchIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface ZoomViewportProps {
  imageUrl?: string
  alt?: string
  children?: ReactNode
  contentWidth?: number
  contentHeight?: number
  resetKey?: string | number
  className?: string
}

const LOUPE_MIN_POWER = 2
const LOUPE_MAX_POWER = 6
const LOUPE_DEFAULT_POWER = 2.8
const LOUPE_POWER_PRESETS = [2.5, 4, 6] as const
const LOUPE_BEZEL_PAD = 6
const LOUPE_FLANGE_BORDER = 2
const LOUPE_RING_INSET = LOUPE_BEZEL_PAD + LOUPE_FLANGE_BORDER

function clampLoupePower(power: number) {
  return Math.round(Math.max(LOUPE_MIN_POWER, Math.min(LOUPE_MAX_POWER, power)) * 10) / 10
}

/**
 * 将视口坐标 (lx, ly) 映射到放大镜内部 <img> 的 translate3d + scale，
 * 确保镜心十字准星严格对准底层图片同一像素（支持任意缩放与平移）。
 */
function computeLoupeImageTransform(params: {
  lx: number
  ly: number
  viewportWidth: number
  viewportHeight: number
  naturalWidth: number
  naturalHeight: number
  fit: number
  zoom: number
  panX: number
  panY: number
  innerDiameter: number
  loupePower: number
}) {
  const baseScale = params.fit * params.zoom
  if (baseScale <= 0) return { tx: 0, ty: 0, scale: 1 }
  const imgCenterX = params.viewportWidth / 2 + params.panX
  const imgCenterY = params.viewportHeight / 2 + params.panY
  const ix = params.naturalWidth / 2 + (params.lx - imgCenterX) / baseScale
  const iy = params.naturalHeight / 2 + (params.ly - imgCenterY) / baseScale
  const scale = baseScale * params.loupePower
  const innerRadius = params.innerDiameter / 2
  return {
    tx: innerRadius - ix * scale,
    ty: innerRadius - iy * scale,
    scale,
  }
}

/** Zoom is relative to fit, so 100% always shows the complete image. */
export function ZoomViewport(props: ZoomViewportProps) {
  const [loupeOn, setLoupeOn] = useState(false)
  const [loupePower, setLoupePower] = useState(LOUPE_DEFAULT_POWER)
  return (
    <ZoomSurface
      key={`${props.imageUrl}|${props.resetKey}|${props.contentWidth}|${props.contentHeight}`}
      {...props}
      loupeOn={loupeOn}
      loupePower={loupePower}
      onLoupeOnChange={setLoupeOn}
      onLoupePowerChange={setLoupePower}
    />
  )
}

interface ZoomSurfaceProps extends ZoomViewportProps {
  loupeOn: boolean
  loupePower: number
  onLoupeOnChange: (next: boolean) => void
  onLoupePowerChange: (next: number) => void
}

function ZoomSurface({
  imageUrl,
  alt = '图片预览',
  children,
  contentWidth = 1000,
  contentHeight = 1400,
  className,
  loupeOn,
  loupePower,
  onLoupeOnChange,
  onLoupePowerChange,
}: ZoomSurfaceProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const loupeRef = useRef<HTMLDivElement>(null)
  const loupeImgRef = useRef<HTMLImageElement>(null)
  const [size, setSize] = useState({ width: 1, height: 1 })
  const [natural, setNatural] = useState({ width: contentWidth, height: contentHeight })
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const [imageFailed, setImageFailed] = useState(false)
  const [loupeVisible, setLoupeVisible] = useState(false)
  const current = useRef(view)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const previous = useRef<{ x: number; y: number; distance: number } | null>(null)
  const loupePos = useRef<{ x: number; y: number } | null>(null)
  const loupePowerRef = useRef(loupePower)
  const lastTickSoundAt = useRef(0)

  const canUseLoupe = Boolean(imageUrl) && !children && !imageFailed
  const loupeActive = loupeOn && canUseLoupe
  const loupeDiameter = size.width > 1 && size.width < 460 ? 152 : 196
  const fit = Math.min(size.width / natural.width, size.height / natural.height)

  useEffect(() => {
    loupePowerRef.current = loupePower
  }, [loupePower])

  const clamp = (zoom: number, x: number, y: number) => {
    const maxX = Math.max(0, (natural.width * fit * zoom - size.width) / 2)
    const maxY = Math.max(0, (natural.height * fit * zoom - size.height) / 2)
    return { zoom, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) }
  }
  const update = (next: typeof view) => { current.current = next; setView(next) }
  const reset = () => { pointers.current.clear(); previous.current = null; update({ zoom: 1, x: 0, y: 0 }) }
  const zoomAt = (zoom: number, x = 0, y = 0) => {
    const old = current.current
    const nextZoom = Math.max(1, Math.min(8, zoom))
    const ratio = nextZoom / old.zoom
    update(clamp(nextZoom, x - (x - old.x) * ratio, y - (y - old.y) * ratio))
  }

  const syncLoupeDom = useCallback(
    (lx: number, ly: number, power = loupePowerRef.current, activeView = current.current) => {
      const ring = loupeRef.current
      const img = loupeImgRef.current
      if (!ring || !img) return
      const radius = loupeDiameter / 2
      ring.style.transform = `translate3d(${(lx - radius).toFixed(1)}px, ${(ly - radius).toFixed(1)}px, 0)`
      const { tx, ty, scale } = computeLoupeImageTransform({
        lx,
        ly,
        viewportWidth: size.width,
        viewportHeight: size.height,
        naturalWidth: natural.width,
        naturalHeight: natural.height,
        fit,
        zoom: activeView.zoom,
        panX: activeView.x,
        panY: activeView.y,
        innerDiameter: loupeDiameter - LOUPE_RING_INSET * 2,
        loupePower: power,
      })
      img.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`
    },
    [fit, loupeDiameter, natural.height, natural.width, size.height, size.width]
  )

  const viewportRectRef = useRef<DOMRect | null>(null)
  const updateLoupeFromClient = (
    clientX: number,
    clientY: number,
    isTouch: boolean,
    forceFreshRect = false
  ) => {
    const el = viewport.current
    if (!el || !loupeActive) return
    const rect =
      !forceFreshRect && viewportRectRef.current
        ? viewportRectRef.current
        : (viewportRectRef.current = el.getBoundingClientRect())
    if (!rect.width || !rect.height) return
    const rawX = clientX - rect.left
    const rawY = clientY - rect.top
    const radius = loupeDiameter / 2
    // 触屏单指检视时镜面上移，避免手指遮挡视野
    const lx = Math.max(0, Math.min(rect.width, rawX))
    const ly = isTouch
      ? Math.max(Math.min(radius + 8, rect.height / 2), Math.min(rect.height, rawY - 76))
      : Math.max(0, Math.min(rect.height, rawY))
    loupePos.current = { x: lx, y: ly }
    syncLoupeDom(lx, ly)
    setLoupeVisible(true)
  }

  const setPowerWithTick = (nextRaw: number) => {
    const next = clampLoupePower(nextRaw)
    if (next === loupePowerRef.current) return
    loupePowerRef.current = next
    onLoupePowerChange(next)
    const now = performance.now()
    if (now - lastTickSoundAt.current >= 65) {
      lastTickSoundAt.current = now
      playBrassDialTick(true)
    }
    if (loupePos.current) {
      syncLoupeDom(loupePos.current.x, loupePos.current.y, next)
    }
  }

  const toggleLoupe = () => {
    if (!canUseLoupe) return
    const next = !loupeOn
    playMechanicalSwitch(next ? 1.08 : 0.92, true)
    onLoupeOnChange(next)
    if (!next) {
      loupePos.current = null
      setLoupeVisible(false)
      return
    }
    // 开启瞬间先在画面中央显现镜片，让用户立刻感知已激活，随后指针移动无缝接管
    if (size.width > 1 && size.height > 1) {
      const cx = size.width / 2
      const cy = size.height / 2
      loupePos.current = { x: cx, y: cy }
      setLoupeVisible(true)
    }
  }

  const cycleLoupePreset = () => {
    const idx = LOUPE_POWER_PRESETS.findIndex((preset) => preset > loupePower + 0.05)
    const next = LOUPE_POWER_PRESETS[idx === -1 ? 0 : idx]!
    loupePowerRef.current = next
    onLoupePowerChange(next)
    playBrassDialTick()
    if (loupePos.current) {
      syncLoupeDom(loupePos.current.x, loupePos.current.y, next)
    }
  }

  useEffect(() => {
    if (!loupeActive) {
      loupePos.current = null
      return
    }
    if (loupePos.current) {
      syncLoupeDom(loupePos.current.x, loupePos.current.y, loupePower, view)
    }
  }, [loupeActive, loupePower, syncLoupeDom, view])

  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const nextW = entry.contentRect.width
      const nextH = entry.contentRect.height
      setSize({ width: nextW, height: nextH })
      pointers.current.clear()
      previous.current = null
      const cur = current.current
      if (cur.zoom <= 1.001 || nextW <= 0 || nextH <= 0) {
        current.current = { zoom: 1, x: 0, y: 0 }
        setView(current.current)
        return
      }
      const nextFit = Math.min(nextW / natural.width, nextH / natural.height)
      const maxX = Math.max(0, (natural.width * nextFit * cur.zoom - nextW) / 2)
      const maxY = Math.max(0, (natural.height * nextFit * cur.zoom - nextH) / 2)
      const nextView = {
        zoom: cur.zoom,
        x: Math.max(-maxX, Math.min(maxX, cur.x)),
        y: Math.max(-maxY, Math.min(maxY, cur.y)),
      }
      current.current = nextView
      setView(nextView)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [natural.height, natural.width])
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault()
    if (loupeActive) {
      const step = event.deltaY < 0 ? 0.3 : -0.3
      setPowerWithTick(loupePowerRef.current + step)
      return
    }
    const rect = viewport.current!.getBoundingClientRect()
    zoomAt(current.current.zoom * Math.exp(-event.deltaY * 0.002), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2)
  })
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const wheel = (event: WheelEvent) => handleWheel(event)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const gesture = () => {
    const points = [...pointers.current.values()]
    if (!points.length) return null
    if (points.length === 1) return { ...points[0], distance: 0 }
    return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2, distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) }
  }
  return <div
    className={cn('flex min-h-0 w-full flex-col gap-2 text-foreground', className)}
    onKeyDown={(e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if ((e.key === 'l' || e.key === 'L') && canUseLoupe) { e.preventDefault(); toggleLoupe(); return }
      if (loupeActive && e.key === '[') { e.preventDefault(); setPowerWithTick(loupePowerRef.current - 0.5); return }
      if (loupeActive && e.key === ']') { e.preventDefault(); setPowerWithTick(loupePowerRef.current + 0.5); return }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(current.current.zoom * 1.25); return }
      if (e.key === '-') { e.preventDefault(); zoomAt(current.current.zoom / 1.25); return }
      if (e.key === '0' || e.key === 'Home') { e.preventDefault(); reset(); return }
      if (e.target === viewport.current) {
        const delta: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }
        if (delta[e.key] && current.current.zoom > 1) { e.preventDefault(); e.stopPropagation(); const [x, y] = delta[e.key]; update(clamp(current.current.zoom, current.current.x + x, current.current.y + y)) }
      }
    }}
  >
    <div className="flex shrink-0 flex-wrap items-center justify-center gap-1.5 sm:gap-2" aria-label="图片缩放与光学放大镜控制">
      <Button type="button" variant="outline" className="min-h-9 min-w-9 text-foreground sm:min-h-11 sm:min-w-11" aria-label="缩小图片" disabled={view.zoom <= 1} onClick={() => zoomAt(current.current.zoom / 1.25)}><MinusIcon className="size-4" /></Button>
      <span className="min-w-14 text-center text-sm font-semibold text-foreground tabular-nums sm:min-w-16" aria-live="polite">{Math.round(view.zoom * 100)}%</span>
      <Button type="button" variant="outline" className="min-h-9 min-w-9 text-foreground sm:min-h-11 sm:min-w-11" aria-label="放大图片" disabled={view.zoom >= 8} onClick={() => zoomAt(current.current.zoom * 1.25)}><PlusIcon className="size-4" /></Button>
      <Button type="button" variant="outline" className="min-h-9 text-foreground sm:min-h-11" onClick={reset}><RotateCcwIcon className="size-4" />适应窗口</Button>
      {canUseLoupe && (
        <div className="inline-flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            aria-pressed={loupeActive}
            onClick={toggleLoupe}
            className={cn(
              'min-h-9 gap-1.5 transition-[background-color,border-color,color,box-shadow] duration-150 sm:min-h-11',
              loupeActive
                ? 'border-[#C79326] bg-[#171613] text-[#F5C443] shadow-[inset_0_1px_0_rgba(245,196,67,0.35),0_4px_12px_rgba(18,17,16,0.22)] hover:bg-[#22201B] hover:text-[#F5C443]'
                : 'text-foreground'
            )}
          >
            <SearchIcon className="size-4" />
            <span>放大镜</span>
          </Button>
          {loupeActive && (
            <Button
              type="button"
              variant="outline"
              onClick={cycleLoupePreset}
              title="点击切换倍率档位，或滚动滚轮微调"
              aria-label={`当前放大镜倍率 ${loupePower.toFixed(1)} 倍，点击切换档位`}
              className="min-h-9 min-w-14 border-[#C79326]/55 bg-[#F7F6F2] font-mono text-xs font-semibold text-[#855B00] tabular-nums hover:border-[#C79326] sm:min-h-11 dark:bg-[#1A1916] dark:text-[#F5C443]"
            >
              {loupePower.toFixed(1)}×
            </Button>
          )}
        </div>
      )}
    </div>
    <div ref={viewport} data-zoom-viewport="" tabIndex={0} role="region" aria-label={`${alt}；加减键缩放，方向键移动，0 键复位，L 键开关放大镜`}
      className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-muted/60 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      style={{
        touchAction: 'none',
        cursor: loupeActive ? (loupeVisible ? 'none' : 'crosshair') : view.zoom > 1 ? 'grab' : 'zoom-in',
      }}
      onDoubleClick={(e) => {
        if (loupeActive) return
        const rect = e.currentTarget.getBoundingClientRect()
        if (current.current.zoom > 1.05) {
          reset()
        } else {
          zoomAt(2.2, e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2)
        }
      }}
      onPointerEnter={(e) => {
        if (loupeActive && e.pointerType === 'mouse') {
          updateLoupeFromClient(e.clientX, e.clientY, false)
        }
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        viewportRectRef.current = e.currentTarget.getBoundingClientRect()
        e.currentTarget.focus()
        if (loupeActive && e.pointerType === 'mouse') {
          updateLoupeFromClient(e.clientX, e.clientY, false, true)
          return
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); previous.current = gesture()
        if (loupeActive && e.pointerType !== 'mouse') {
          if (pointers.current.size === 1) {
            updateLoupeFromClient(e.clientX, e.clientY, true, true)
          } else {
            setLoupeVisible(false)
          }
        }
      }}
      onPointerMove={(e) => {
        const isMouse = e.pointerType === 'mouse'
        if (loupeActive && isMouse) {
          updateLoupeFromClient(e.clientX, e.clientY, false)
          return
        }
        if (!pointers.current.has(e.pointerId)) return
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        // 放大镜开启时，触屏单指用于滑动镜片，双指仍用于缩放底图
        if (loupeActive && !isMouse && pointers.current.size === 1) {
          updateLoupeFromClient(e.clientX, e.clientY, true)
          previous.current = gesture()
          return
        }
        const next = gesture(), old = previous.current
        if (next && old) {
          const rect = viewportRectRef.current ?? (viewportRectRef.current = e.currentTarget.getBoundingClientRect())
          const cur = current.current
          let nextZoom = cur.zoom
          let nextX = cur.x
          let nextY = cur.y
          if (next.distance > 0 && old.distance > 0) {
            nextZoom = Math.max(1, Math.min(8, cur.zoom * (next.distance / old.distance)))
            const ratio = nextZoom / cur.zoom
            const ox = old.x - rect.left - rect.width / 2
            const oy = old.y - rect.top - rect.height / 2
            nextX = ox - (ox - cur.x) * ratio
            nextY = oy - (oy - cur.y) * ratio
          }
          update(clamp(nextZoom, nextX + next.x - old.x, nextY + next.y - old.y))
        }
        previous.current = next
      }}
      onPointerLeave={(e) => {
        viewportRectRef.current = null
        if (e.pointerType === 'mouse') {
          loupePos.current = null
          setLoupeVisible(false)
        }
      }}
      onPointerUp={(e) => {
        pointers.current.delete(e.pointerId)
        previous.current = gesture()
        if (e.pointerType !== 'mouse' && pointers.current.size === 0) {
          loupePos.current = null
          setLoupeVisible(false)
        }
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId)
        previous.current = gesture()
        if (e.pointerType !== 'mouse') {
          loupePos.current = null
          setLoupeVisible(false)
        }
      }}
      onLostPointerCapture={(e) => {
        pointers.current.delete(e.pointerId)
        previous.current = gesture()
        if (e.pointerType !== 'mouse') {
          loupePos.current = null
          setLoupeVisible(false)
        }
      }}>
      <div className="pointer-events-none absolute top-1/2 left-1/2 origin-center select-none" style={{ width: natural.width, height: natural.height, transform: `translate(-50%, -50%) translate3d(${view.x}px, ${view.y}px, 0) scale(${fit * view.zoom})` }}>
        {children ?? (imageUrl && !imageFailed && <img src={imageUrl} alt={alt} draggable={false} className="h-full w-full object-contain" onError={() => { setImageFailed(true); setLoupeVisible(false) }} onLoad={(e) => { const nw = e.currentTarget.naturalWidth; const nh = e.currentTarget.naturalHeight; if (nw > 0 && nh > 0) { setNatural({ width: nw, height: nh }); reset() } }} />)}
      </div>

      {/* 黄铜光学放大镜：纯 DOM 驱动 120Hz 顺滑跟随 + 车削黄铜镜框 + 凸透镜镀膜高光 */}
      {loupeActive && imageUrl && (
        <div
          ref={loupeRef}
          aria-hidden="true"
          style={{
            width: loupeDiameter,
            height: loupeDiameter,
            padding: LOUPE_BEZEL_PAD,
            opacity: loupeVisible ? 1 : 0,
            background:
              'conic-gradient(from 315deg, #f3d274 0deg, #b8821d 68deg, #6e4c10 135deg, #e5a918 205deg, #8b6014 275deg, #f3d274 360deg)',
            boxShadow:
              '0 20px 44px rgba(12, 10, 8, 0.42), 0 6px 14px rgba(12, 10, 8, 0.28), inset 0 1px 1px rgba(255, 249, 224, 0.72), inset 0 -1px 2px rgba(42, 28, 6, 0.55)',
          }}
          className="pointer-events-none absolute top-0 left-0 z-30 rounded-full transition-opacity duration-120 ease-[var(--ease-out)] will-change-transform motion-reduce:transition-none"
        >
          {/* 黄铜外环滚花细刻度 */}
          <svg viewBox="0 0 200 200" className="pointer-events-none absolute inset-0 size-full">
            <circle
              cx="100"
              cy="100"
              r="97"
              fill="none"
              stroke="rgba(22, 18, 12, 0.42)"
              strokeWidth="2.2"
              strokeDasharray="1.6 4.5"
            />
          </svg>

          {/* 阳极氧化黑曜石内法兰 + 光学镜片容器 */}
          <div
            style={{ borderWidth: LOUPE_FLANGE_BORDER }}
            className="relative size-full overflow-hidden rounded-full border-[#171613] bg-[#EAE6DC] dark:bg-[#141311]"
          >
            <img
              ref={loupeImgRef}
              src={imageUrl}
              alt=""
              draggable={false}
              style={{
                width: natural.width,
                height: natural.height,
                transformOrigin: '0 0',
              }}
              className="pointer-events-none absolute top-0 left-0 max-w-none select-none will-change-transform"
            />

            {/* 凸透镜边缘暗角与暖金/铜绿极克制光学镀膜反射 */}
            <span
              className="pointer-events-none absolute inset-0 rounded-full"
              style={{
                boxShadow:
                  'inset 0 0 22px rgba(18, 17, 16, 0.34), inset 0 2px 6px rgba(255, 250, 232, 0.45), inset 0 -8px 16px rgba(229, 169, 24, 0.14), inset 6px 0 12px rgba(25, 133, 123, 0.08)',
              }}
            />

            {/* 左上角弧形镀膜高光月牙 */}
            <span
              className="pointer-events-none absolute top-2 left-3 h-[36%] w-[52%] -rotate-18 rounded-full opacity-55"
              style={{
                background:
                  'linear-gradient(180deg, rgba(255, 252, 242, 0.62) 0%, rgba(255, 252, 242, 0.08) 58%, transparent 100%)',
              }}
            />

            {/* 中心微米级光学十字准星（中空不遮挡中心像素） */}
            <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
              <span className="absolute -top-3 left-0 h-2 w-px -translate-x-1/2 bg-[#E5A918]/80 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
              <span className="absolute top-1 left-0 h-2 w-px -translate-x-1/2 bg-[#E5A918]/80 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
              <span className="absolute top-0 -left-3 h-px w-2 -translate-y-1/2 bg-[#E5A918]/80 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
              <span className="absolute top-0 left-1 h-px w-2 -translate-y-1/2 bg-[#E5A918]/80 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
            </span>
          </div>

          {/* 底部黑曜石镌刻倍率铭牌 */}
          <span className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 rounded-full border border-[#E5A918]/55 bg-[#161513]/92 px-2 py-0.5 font-mono text-xs leading-none font-semibold tracking-[0.04em] text-[#F5C443] shadow-[0_4px_10px_rgba(0,0,0,0.38)] tabular-nums">
            {loupePower.toFixed(1)}×
          </span>
        </div>
      )}

      {!children && imageFailed && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/90 p-4 text-center" onPointerDown={(e) => e.stopPropagation()}>
        <p role="status" className="text-sm text-muted-foreground">图片加载失败，请检查网络后重试。</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => { setImageFailed(false); viewport.current?.focus() }}>重新加载图片</Button>
      </div>}
    </div>
    <p className="shrink-0 text-center text-xs text-muted-foreground">
      {loupeActive ? (
        <>
          <span className="hidden [@media(hover:hover)]:inline">
            移动检视细节 · 滚轮调节倍率（2×–6×）· 按 L 退出放大镜
          </span>
          <span className="[@media(hover:hover)]:hidden">
            单指按住滑动检视细节 · 点倍率档位切换 · 双指缩放
          </span>
        </>
      ) : canUseLoupe ? (
        <>
          <span className="hidden [@media(hover:hover)]:inline">
            滚轮缩放 · 放大后拖动 · 按 L 开启放大镜
          </span>
          <span className="[@media(hover:hover)]:hidden">
            双指缩放 · 放大后拖动 · 点「放大镜」检视细节
          </span>
        </>
      ) : (
        '滚轮或双指缩放 · 放大后拖动 · 100% 为适应窗口'
      )}
    </p>
  </div>
}
