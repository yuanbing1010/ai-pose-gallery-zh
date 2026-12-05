import { useMemo, useState } from 'react'
import { CheckIcon, DicesIcon, RotateCcwIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  applyPromptMadLibReplacements,
  getMadLibDimensionMeta,
  MADLIB_DIMENSIONS,
  parsePromptMadLibs,
  stripBrackets,
  type PromptMadLibSlot,
} from '@/lib/promptMadLibs'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'

export interface PromptMadLibsEditorProps {
  sourcePrompt: string
  /** 每次改动即时回调（用于 /studio 实时同步输入框） */
  onLiveChange?: (nextPrompt: string) => void
  /** 点击主动作按钮回调（用于 /gallery「用改好的词做同款」） */
  primaryActionLabel?: string
  onPrimaryAction?: (nextPrompt: string) => void
  compact?: boolean
}

export function PromptMadLibsEditor({
  sourcePrompt,
  onLiveChange,
  primaryActionLabel,
  onPrimaryAction,
  compact = false,
}: PromptMadLibsEditorProps) {
  const [basePrompt, setBasePrompt] = useState(sourcePrompt)
  const [lastEmitted, setLastEmitted] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [appendedChips, setAppendedChips] = useState<string[]>([])
  const slots = useMemo(() => parsePromptMadLibs(basePrompt), [basePrompt])
  const [activeSlotId, setActiveSlotId] = useState<string | null>(() => slots[0]?.id ?? null)

  // 仅当外部主动更改提示词（非本组件自身实时回写）时，才重置基线与槽位
  if (sourcePrompt !== basePrompt && sourcePrompt !== lastEmitted) {
    setBasePrompt(sourcePrompt)
    setLastEmitted(null)
    setValues({})
    setAppendedChips([])
    const nextSlots = parsePromptMadLibs(sourcePrompt)
    setActiveSlotId(nextSlots[0]?.id ?? null)
  }

  const effectiveActiveId =
    activeSlotId && slots.some((s) => s.id === activeSlotId) ? activeSlotId : slots[0]?.id ?? null
  const activeSlot = slots.find((s) => s.id === effectiveActiveId) ?? null

  const compiledPrompt = useMemo(
    () => applyPromptMadLibReplacements(basePrompt, slots, values),
    [basePrompt, slots, values]
  )

  const modifiedCount = useMemo(
    () =>
      slots.filter((slot) => {
        const v = values[slot.id]
        return typeof v === 'string' && v.trim().length > 0 && v.trim() !== slot.originalText
      }).length,
    [slots, values]
  )

  const emitIfLive = (nextPrompt: string) => {
    if (!onLiveChange) return
    setLastEmitted(nextPrompt)
    onLiveChange(nextPrompt)
  }

  const updateSlotValue = (slot: PromptMadLibSlot, nextVal: string) => {
    const nextMap = { ...values, [slot.id]: nextVal }
    setValues(nextMap)
    emitIfLive(applyPromptMadLibReplacements(basePrompt, slots, nextMap))
  }

  const handleRandomizeAll = () => {
    if (slots.length === 0) return
    playBrassDialTick()
    const nextMap: Record<string, string> = {}
    for (const slot of slots) {
      const pool = slot.suggestions.filter((s) => s !== (values[slot.id] || slot.originalText))
      const pick = pool[Math.floor(Math.random() * pool.length)] ?? slot.suggestions[0]
      if (pick) nextMap[slot.id] = pick
    }
    setValues(nextMap)
    emitIfLive(applyPromptMadLibReplacements(basePrompt, slots, nextMap))
  }

  const handleReset = () => {
    playMechanicalSwitch(0.92)
    setValues({})
    emitIfLive(basePrompt)
  }

  // 若提示词里未命中内置槽位，提供一键追加维度词的快捷拼接栏
  if (slots.length === 0) {
    const composedAppendPrompt = [basePrompt.trim(), ...appendedChips].filter(Boolean).join('，')
    const handleAppendChip = (chip: string) => {
      playBrassDialTick()
      if (onLiveChange) {
        const base = sourcePrompt.trim()
        const next = base ? `${base}，${chip}` : chip
        onLiveChange(next)
        return
      }
      // 画廊弹窗内支持多次点选/取消要素，再由底部主按钮一次性带入创作台
      setAppendedChips((prev) =>
        prev.includes(chip) ? prev.filter((item) => item !== chip) : [...prev, chip]
      )
    }

    return (
      <div className="space-y-2.5 rounded-2xl border border-border/85 bg-secondary/45 p-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">快捷拼接要素</span>
          {!onLiveChange && appendedChips.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                playMechanicalSwitch(0.92)
                setAppendedChips([])
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
            >
              <RotateCcwIcon className="size-3" />
              <span>清空 ({appendedChips.length})</span>
            </button>
          ) : (
            <span className="text-muted-foreground">点选追加到提示词</span>
          )}
        </div>
        <div className="space-y-2">
          {MADLIB_DIMENSIONS.slice(0, 4).map((dim) => (
            <div key={dim.dimension} className="flex flex-wrap items-center gap-1.5">
              <span
                className="inline-flex h-6 shrink-0 items-center rounded-md px-1.5 font-mono text-xs font-semibold text-white"
                style={{ backgroundColor: dim.colorHex }}
              >
                {dim.label}
              </span>
              {dim.zhSuggestions.slice(0, 3).map((chip) => {
                const picked = !onLiveChange && appendedChips.includes(chip)
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => handleAppendChip(chip)}
                    className={cn(
                      'inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs transition-colors',
                      picked
                        ? 'border-foreground bg-foreground font-medium text-background dark:border-[#E5A918] dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                        : 'border-border bg-card text-foreground/85 hover:border-foreground/35 hover:text-foreground'
                    )}
                  >
                    {picked && <CheckIcon className="size-3" />}
                    <span>{picked ? chip : `+${chip}`}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        {!onLiveChange && primaryActionLabel && onPrimaryAction && (
          <Button
            type="button"
            onClick={() => onPrimaryAction(composedAppendPrompt)}
            className="h-9 w-full rounded-full bg-foreground text-xs font-bold text-background hover:bg-foreground/90 dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#F5C443]"
          >
            <SparklesIcon className="size-3.5" />
            <span>{primaryActionLabel}</span>
          </Button>
        )}
      </div>
    )
  }

  // 将原文拆分为普通片段 + 高亮填空胶囊
  const segments: Array<
    | { kind: 'text'; key: string; text: string }
    | { kind: 'slot'; key: string; slot: PromptMadLibSlot }
  > = []
  let cursor = 0
  for (const slot of slots) {
    if (slot.start > cursor) {
      segments.push({
        kind: 'text',
        key: `t_${cursor}`,
        text: basePrompt.slice(cursor, slot.start),
      })
    }
    segments.push({ kind: 'slot', key: slot.id, slot })
    cursor = slot.end
  }
  if (cursor < basePrompt.length) {
    segments.push({
      kind: 'text',
      key: `t_${cursor}`,
      text: basePrompt.slice(cursor),
    })
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[#E5A918]/40 bg-secondary/50 p-3">
      {/* 头部工具条：左槽位计数 · 右摇骰子与还原 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs">
          <span className="font-bold text-foreground">点选高亮词替换</span>
          <span className="font-mono text-muted-foreground">
            ({modifiedCount}/{slots.length})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleRandomizeAll}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/60"
          >
            <DicesIcon className="size-3.5 text-[#C87D20] dark:text-[#F5C443]" />
            <span>随机换词</span>
          </button>
          {modifiedCount > 0 && (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <RotateCcwIcon className="size-3" />
              <span>还原</span>
            </button>
          )}
        </div>
      </div>

      {/* 行内高亮填空正文 */}
      <div
        className={cn(
          'overflow-y-auto rounded-xl bg-background/85 p-3 text-xs leading-[1.9] whitespace-pre-wrap break-words text-foreground/90',
          compact ? 'max-h-32' : 'max-h-40'
        )}
      >
        {segments.map((seg) => {
          if (seg.kind === 'text') return <span key={seg.key}>{seg.text}</span>
          const slot = seg.slot
          const meta = getMadLibDimensionMeta(slot.dimension)
          const currentVal = (values[slot.id] ?? '').trim()
          const isEdited = Boolean(currentVal && currentVal !== slot.originalText)
          const displayVal = isEdited ? currentVal : stripBrackets(slot.originalText)
          const isSelected = effectiveActiveId === slot.id

          return (
            <button
              key={seg.key}
              type="button"
              onClick={() => {
                playBrassDialTick()
                setActiveSlotId(slot.id)
              }}
              className={cn(
                'mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 align-baseline text-xs font-semibold transition-colors',
                isSelected
                  ? 'border-[#D9381E] bg-[#D9381E]/14 text-[#B82A14] dark:border-[#E5A918] dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                  : isEdited
                    ? 'border-[#19857B]/55 bg-[#19857B]/12 text-[#126860] dark:text-[#4FD1C5]'
                    : 'border-border bg-secondary text-foreground hover:border-foreground/40'
              )}
            >
              <span
                aria-hidden="true"
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: meta.colorHex }}
              />
              <span>{displayVal}</span>
            </button>
          )
        })}
      </div>

      {/* 当前选中槽位的替换面板 */}
      {activeSlot && (
        <div className="space-y-2 rounded-xl border border-border/80 bg-card p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              替换「{activeSlot.label}」
            </span>
            <span className="truncate font-mono text-xs text-muted-foreground">
              原词：{stripBrackets(activeSlot.originalText)}
            </span>
          </div>

          <Input
            value={values[activeSlot.id] ?? stripBrackets(activeSlot.originalText)}
            onChange={(e) => updateSlotValue(activeSlot, e.target.value)}
            maxLength={120}
            placeholder={`输入新的${activeSlot.label}…`}
            className="h-8 rounded-lg text-base sm:text-xs"
          />

          <div className="flex flex-wrap gap-1.5">
            {activeSlot.suggestions.map((opt) => {
              const picked = (values[activeSlot.id] || '').trim() === opt
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    updateSlotValue(activeSlot, opt)
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors',
                    picked
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918] dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border bg-secondary/50 text-muted-foreground hover:border-foreground/35 hover:text-foreground'
                  )}
                >
                  {picked && <CheckIcon className="size-3" />}
                  <span>{opt}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* 画廊模式下的一键带入创作台按钮 */}
      {primaryActionLabel && onPrimaryAction && (
        <Button
          type="button"
          onClick={() => onPrimaryAction(compiledPrompt)}
          className="h-9 w-full rounded-full bg-foreground text-xs font-bold text-background hover:bg-foreground/90 dark:bg-[#E5A918] dark:text-[#121110] dark:hover:bg-[#F5C443]"
        >
          <SparklesIcon className="size-3.5" />
          <span>{primaryActionLabel}</span>
        </Button>
      )}
    </div>
  )
}
