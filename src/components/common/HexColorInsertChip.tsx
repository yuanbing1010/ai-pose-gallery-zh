import {
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { PipetteIcon, PlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const PRESET_SWATCHES = [
  '#D9381E',
  '#E5A918',
  '#19857B',
  '#1E3A8A',
  '#7C2D12',
  '#18181B',
  '#F5EFE6',
  '#E2E8F0',
  '#F472B6',
  '#7C3AED',
] as const

interface HsvColor {
  /** 0..360 */
  h: number
  /** 0..1 */
  s: number
  /** 0..1 */
  v: number
}

// oxlint-disable-next-line react/only-export-components
export function hsvToHex({ h, s, v }: HsvColor): string {
  const hue = ((h % 360) + 360) % 360
  const sat = Math.max(0, Math.min(1, s))
  const val = Math.max(0, Math.min(1, v))
  const c = val * sat
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = val - c
  let r = 0
  let g = 0
  let b = 0
  if (hue < 60) [r, g, b] = [c, x, 0]
  else if (hue < 120) [r, g, b] = [x, c, 0]
  else if (hue < 180) [r, g, b] = [0, c, x]
  else if (hue < 240) [r, g, b] = [0, x, c]
  else if (hue < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const toByte = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase()
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`
}

// oxlint-disable-next-line react/only-export-components
export function hexToHsv(hex: string): HsvColor {
  const clean = hex.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { h: 8, s: 0.86, v: 0.85 }
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6)
    else if (max === g) h = 60 * ((b - r) / d + 2)
    else h = 60 * ((r - g) / d + 4)
  }
  if (h < 0) h += 360
  const s = max === 0 ? 0 : d / max
  return { h, s, v: max }
}

interface HexColorInsertChipProps {
  onInsertHex: (hex: string) => void
  disabled?: boolean
  className?: string
}

/**
 * 紧凑型全色域精确色值（#HEX）拾色器：支持二维色盘自由拖拽、色相条、屏幕吸管、手动输入与快捷色板。
 */
export function HexColorInsertChip({
  onInsertHex,
  disabled = false,
  className,
}: HexColorInsertChipProps) {
  const [open, setOpen] = useState(false)
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv('#D9381E'))
  const [customDraft, setCustomDraft] = useState<string | null>(null)
  const svPanelRef = useRef<HTMLDivElement | null>(null)
  const hueBarRef = useRef<HTMLDivElement | null>(null)

  const hex = hsvToHex(hsv)
  const inputValue = customDraft ?? hex
  const pureHueHex = hsvToHex({ h: hsv.h, s: 1, v: 1 })
  const supportsEyeDropper =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { EyeDropper?: unknown }).EyeDropper === 'function'

  const setFromHex = (nextHex: string) => {
    const upper = nextHex.toUpperCase()
    setHsv(hexToHsv(upper))
    setCustomDraft(null)
  }

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const rect = svPanelRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height))
    setCustomDraft(null)
    setHsv((prev) => ({ ...prev, s, v }))
  }

  const updateHueFromPointer = (clientX: number) => {
    const rect = hueBarRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const h = Math.round(ratio * 359)
    setCustomDraft(null)
    setHsv((prev) => ({ ...prev, h }))
  }

  const handleSvPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    updateSvFromPointer(e.clientX, e.clientY)
  }

  const handleSvPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    updateSvFromPointer(e.clientX, e.clientY)
  }

  const handleSvKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, s: Math.max(0, prev.s - step) }))
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, s: Math.min(1, prev.s + step) }))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, v: Math.min(1, prev.v + step) }))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, v: Math.max(0, prev.v - step) }))
    }
  }

  const handleHuePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    updateHueFromPointer(e.clientX)
  }

  const handleHuePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    updateHueFromPointer(e.clientX)
  }

  const handleHueKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 15 : 3
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, h: Math.max(0, prev.h - step) }))
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, h: Math.min(359, prev.h + step) }))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, h: 0 }))
    } else if (e.key === 'End') {
      e.preventDefault()
      setCustomDraft(null)
      setHsv((prev) => ({ ...prev, h: 359 }))
    }
  }

  const handleEyeDropper = async () => {
    const EyeDropperCtor = (
      window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }
    ).EyeDropper
    if (!EyeDropperCtor) return
    try {
      const result = await new EyeDropperCtor().open()
      if (result?.sRGBHex) {
        setFromHex(result.sRGBHex)
      }
    } catch {
      // 用户按 Esc 取消吸管，无需提示
    }
  }

  const applyDraft = (raw: string) => {
    const trimmed = raw.trim()
    setCustomDraft(trimmed)
    const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
    if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
      setHsv(hexToHsv(normalized.toUpperCase()))
    }
  }

  const commitHex = (target: string) => {
    onInsertHex(target.toUpperCase())
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title="选取任意颜色并插入精确色值（HEX）"
          className={cn(
            'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/85 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#E5A918]/60 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45',
            className
          )}
        >
          <span
            aria-hidden="true"
            className="size-3 rounded-full border border-black/15 dark:border-white/20"
            style={{ backgroundColor: hex }}
          />
          <span>色值</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-64 space-y-3 rounded-2xl p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">自由选色</span>
          <span className="font-mono text-muted-foreground">{hex}</span>
        </div>

        {/* 二维饱和度 × 明度色盘：拖动或方向键微调可选任意颜色 */}
        <div
          ref={svPanelRef}
          role="slider"
          tabIndex={0}
          aria-label="饱和度与明度色盘"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(hsv.s * 100)}
          aria-valuetext={`饱和度 ${Math.round(hsv.s * 100)}%，明度 ${Math.round(hsv.v * 100)}%，${hex}`}
          onPointerDown={handleSvPointerDown}
          onPointerMove={handleSvPointerMove}
          onKeyDown={handleSvKeyDown}
          className="relative h-32 w-full cursor-crosshair touch-none overflow-hidden rounded-xl border border-black/10 select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:border-white/15"
          style={{
            backgroundColor: pureHueHex,
            backgroundImage:
              'linear-gradient(to top, #000000, transparent), linear-gradient(to right, #FFFFFF, transparent)',
          }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
            style={{
              left: `${Math.round(hsv.s * 100)}%`,
              top: `${Math.round((1 - hsv.v) * 100)}%`,
              backgroundColor: hex,
            }}
          />
        </div>

        {/* 彩虹色相滑条（扩大纵向点击热区至 28px） */}
        <div
          ref={hueBarRef}
          role="slider"
          tabIndex={0}
          aria-label="色相调节"
          aria-valuemin={0}
          aria-valuemax={359}
          aria-valuenow={Math.round(hsv.h)}
          aria-valuetext={`色相 ${Math.round(hsv.h)}°，${hex}`}
          onPointerDown={handleHuePointerDown}
          onPointerMove={handleHuePointerMove}
          onKeyDown={handleHueKeyDown}
          className="relative flex h-7 w-full cursor-ew-resize touch-none items-center rounded-full select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <div
            className="h-3.5 w-full rounded-full border border-black/10 dark:border-white/15"
            style={{
              background:
                'linear-gradient(to right, #FF0000 0%, #FFFF00 17%, #00FF00 33%, #00FFFF 50%, #0000FF 67%, #FF00FF 83%, #FF0000 100%)',
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
            style={{
              left: `${Math.round((hsv.h / 359) * 100)}%`,
              backgroundColor: pureHueHex,
            }}
          />
        </div>

        {/* 色块预览 + HEX 输入 + 屏幕吸管 */}
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-8 shrink-0 rounded-lg border border-black/15 dark:border-white/15"
            style={{ backgroundColor: hex }}
          />
          <Input
            value={inputValue}
            onChange={(e) => applyDraft(e.target.value)}
            onBlur={() => setCustomDraft(null)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const trimmed = inputValue.trim()
              const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
              commitHex(/^#[0-9a-fA-F]{6}$/.test(normalized) ? normalized : hex)
            }}
            maxLength={12}
            aria-label="输入十六进制色值"
            placeholder="#D9381E"
            className="h-8 flex-1 rounded-lg font-mono text-base uppercase sm:text-xs"
          />
          {supportsEyeDropper && (
            <button
              type="button"
              onClick={() => void handleEyeDropper()}
              title="从画面吸取颜色"
              aria-label="从画面吸取颜色"
              className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary/50 text-foreground transition-colors hover:border-[#E5A918]/60 hover:bg-secondary"
            >
              <PipetteIcon className="size-3.5" />
            </button>
          )}
        </div>

        {/* 快捷色板 */}
        <div className="grid grid-cols-5 gap-1.5">
          {PRESET_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => setFromHex(swatch)}
              aria-label={`选择 ${swatch}`}
              title={swatch}
              className={cn(
                'h-7 w-full cursor-pointer rounded-md border transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:hover:scale-100',
                hex === swatch
                  ? 'border-foreground ring-1 ring-foreground/40'
                  : 'border-black/15 dark:border-white/15'
              )}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>

        <Button
          type="button"
          size="sm"
          onClick={() => commitHex(hex)}
          className="h-8 w-full rounded-xl text-xs font-semibold"
        >
          <PlusIcon className="size-3.5" />
          <span>插入 {hex}</span>
        </Button>
      </PopoverContent>
    </Popover>
  )
}
