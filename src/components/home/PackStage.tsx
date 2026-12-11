import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { CheckIcon, DicesIcon, LayersIcon, SparklesIcon, Volume2Icon, VolumeXIcon, XIcon } from 'lucide-react'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import '@/styles/blindbox.css'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

export interface DrawnPack {
  portrait: PortraitItem
  costume: CostumeItem
  pose: PoseItem
}

export interface PackSlotSnapshot {
  id: string
  title: string
  img: string
  contain?: boolean
}

export interface PackStageProps {
  drawn: DrawnPack
  totalCount?: number
  packSeed: number
  muted: boolean
  onToggleMute: () => void
  onRedraw: () => void
  onSynthesize: (pack: DrawnPack) => void
  onSynthesizeSlot?: (slot: 'portrait' | 'costume' | 'pose', pack: DrawnPack) => void
  onRerollSlot?: (slot: 'portrait' | 'costume' | 'pose') => void
  slotTitleOverrides?: Partial<Record<'portrait' | 'costume' | 'pose', string>>
  recipeSlots?: Record<'portrait' | 'costume' | 'pose', PackSlotSnapshot | null>
  acceptedSlotIds?: Partial<Record<'portrait' | 'costume' | 'pose', string>>
  onGoToStudio?: () => void
  onClose?: () => void
  variant?: 'inline' | 'modal'
  className?: string
}

function seededShuffle<T>(items: T[], seedStr: string): T[] {
  let h = 2166136261
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i--) {
    h ^= h << 13
    h ^= h >>> 17
    h ^= h << 5
    const j = (h >>> 0) % (i + 1)
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

const PACK_SKINS = [
  ['赭石', '#B86B27'],
  ['朱砂', '#d9381e'],
  ['青瓷', '#0e9c79'],
  ['绛梅', '#7A3E48'],
] as const

const BANDS = ['#f5c443', '#e5a918', '#f3ede0', '#d9381e', '#19857b', '#c9932c', '#faf4e6']
const N_JAG = 84
const K_PLIES = 10
const ORBIT_DUR = 1.05

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const rand = (a: number, b: number) => a + Math.random() * (b - a)
const smoothstep = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a), 0, 1)
  return k * k * (3 - 2 * k)
}

class Spring {
  x: number
  to: number
  v = 0
  k = 0
  c = 0
  constructor(x: number, response = 0.5, bounce = 0) {
    this.x = x
    this.to = x
    this.set(response, bounce)
  }
  set(response: number, bounce = 0) {
    this.k = ((2 * Math.PI) / response) ** 2
    this.c = (4 * Math.PI * (1 - bounce)) / response
    return this
  }
  step(h: number) {
    this.v += (this.k * (this.to - this.x) - this.c * this.v) * h
    this.x += this.v * h
  }
}

function createVoices() {
  const AC =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  try {
    const ctx = new AC({ latencyHint: 'interactive' })
    const sr = ctx.sampleRate
    const now = () => ctx.currentTime
    const master = ctx.createGain()
    const limit = ctx.createDynamicsCompressor()
    master.gain.value = 0.72
    master.connect(limit).connect(ctx.destination)

    const sheet = (seconds: number, fill: (d: Float32Array) => void) => {
      const b = ctx.createBuffer(1, (seconds * sr) | 0, sr)
      fill(b.getChannelData(0))
      return b
    }
    const hiss = sheet(1.5, (d) => {
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    })
    const foil = sheet(1.6, (d) => {
      for (let n = 0; n < 720; n++) {
        const start = (Math.random() * (d.length - 360)) | 0
        const amp = Math.random() ** 3 * (Math.random() < 0.5 ? -1 : 1)
        const len = (30 + Math.random() * 220) | 0
        for (let i = 0; i < len; i++) {
          d[start + i] += amp * (Math.random() * 2 - 1) * Math.exp((-i / len) * 5)
        }
      }
    })

    const env = (param: AudioParam, at: number, peak: number, attack: number, dur: number) => {
      param.setValueAtTime(0.0001, at)
      param.exponentialRampToValueAtTime(peak, at + attack)
      param.exponentialRampToValueAtTime(0.0001, at + dur)
    }

    const air = (opts: {
      at?: number
      buffer?: AudioBuffer
      from: number
      to: number
      Q?: number
      gain: number
      attack?: number
      dur: number
    }) => {
      const at = opts.at ?? now()
      const s = ctx.createBufferSource()
      const f = ctx.createBiquadFilter()
      const g = ctx.createGain()
      s.buffer = opts.buffer ?? hiss
      s.loop = true
      f.type = 'bandpass'
      f.Q.value = opts.Q ?? 1
      f.frequency.setValueAtTime(opts.from, at)
      f.frequency.exponentialRampToValueAtTime(opts.to, at + opts.dur)
      env(g.gain, at, opts.gain, opts.attack ?? 0.004, opts.dur)
      s.connect(f).connect(g).connect(master)
      s.start(at, Math.random() * 1.2)
      s.stop(at + opts.dur + 0.02)
    }

    const coo = (freq: number, shape: Array<[number, number]>, gainVal = 0.05, at = now()) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      const dur = shape[shape.length - 1][0] + 0.05
      o.type = 'triangle'
      for (const [s, m] of shape) {
        if (s) o.frequency.exponentialRampToValueAtTime(freq * m, at + s)
        else o.frequency.setValueAtTime(freq * m, at)
      }
      env(g.gain, at, gainVal, 0.008, dur)
      o.connect(g).connect(master)
      o.start(at)
      o.stop(at + dur + 0.02)
    }

    const ripBody = ctx.createBufferSource()
    const ripShape = ctx.createBiquadFilter()
    const ripGain = ctx.createGain()
    ripBody.buffer = foil
    ripBody.loop = true
    ripShape.type = 'bandpass'
    ripShape.Q.value = 0.6
    ripGain.gain.value = 0
    ripBody.connect(ripShape).connect(ripGain).connect(master)
    ripBody.start()
    let level = 0

    return {
      ctx,
      mute(off: boolean) {
        master.gain.setTargetAtTime(off ? 0 : 0.72, now(), 0.015)
      },
      rip(v: number) {
        v = clamp(v, 0, 1)
        if (Math.abs(v - level) < 0.01 && (v || !level)) return
        const rising = v > level
        level = v
        const t = now()
        ripGain.gain.setTargetAtTime(v ** 0.8 * 0.14, t, rising ? 0.008 : 0.05)
        ripShape.frequency.setTargetAtTime(1800 + 2000 * v, t, 0.02)
        ripBody.playbackRate.setTargetAtTime(0.7 + 0.8 * v, t, 0.02)
      },
      grab() {
        air({ buffer: foil, from: 3000, to: 2200, Q: 0.7, gain: 0.25, attack: 0.003, dur: 0.08 })
      },
      eep() {
        coo(1200, [[0, 0.82], [0.05, 1.25], [0.13, 1.02]], 0.04)
      },
      phew() {
        coo(900, [[0, 1.1], [0.24, 0.6]], 0.04)
      },
      pop() {
        const at = now()
        air({ at, from: 5000, to: 1800, Q: 0.9, gain: 0.13, attack: 0.002, dur: 0.1 })
        coo(300, [[0, 0.8], [0.05, 3.4]], 0.24, at)
        const notes = [523.25, 659.25, 783.99, 1046.5]
        notes.forEach((f, idx) => {
          coo(f, [[0, 0.95], [0.08, 1]], 0.04, at + 0.1 + idx * 0.05)
        })
      },
      swirl(len: number) {
        air({ from: 700, to: 1800, Q: 0.9, gain: 0.09, attack: len * 0.4, dur: len })
      },
      land(slotIdx?: number) {
        const at = now()
        air({ at, from: 2600, to: 1200, Q: 0.65, gain: 0.08, attack: 0.002, dur: 0.06 })
        if (slotIdx !== undefined) {
          coo(155, [[0, 1.25], [0.065, 0.52]], 0.16, at)
          const notes = [523.25, 659.25, 783.99]
          const f = notes[slotIdx % notes.length]
          coo(f, [[0, 0.96], [0.09, 1]], 0.055, at + 0.01)
        }
      },
      dockFull() {
        const at = now()
        coo(1046.5, [[0, 0.98], [0.16, 1]], 0.06, at)
        coo(1318.51, [[0, 0.98], [0.18, 1]], 0.05, at + 0.045)
      },
      dispose() {
        try {
          ripBody.stop()
          void ctx.close()
        } catch {
          // ignore
        }
      },
    }
  } catch {
    return null
  }
}

interface FlyingCardClone {
  key: string
  slotKey: 'portrait' | 'costume' | 'pose'
  img: string
  alt: string
  contain?: boolean
  from: { left: number; top: number; width: number; height: number }
  to: { left: number; top: number; width: number; height: number }
  duration: number
  apexLift: number
  swayX: number
}

export function PackStage({
  drawn,
  totalCount = 12000,
  packSeed,
  muted,
  onToggleMute,
  onRedraw,
  onSynthesize,
  onSynthesizeSlot,
  onRerollSlot,
  slotTitleOverrides,
  recipeSlots,
  acceptedSlotIds,
  onGoToStudio,
  onClose,
  variant = 'inline',
  className,
}: PackStageProps) {
  const [phase, setPhase] = useState<'sealed' | 'opened' | 'flying'>('sealed')
  const [flyingClones, setFlyingClones] = useState<FlyingCardClone[]>([])
  const [localLockedSlots, setLocalLockedSlots] = useState<Partial<Record<'portrait' | 'costume' | 'pose', boolean>>>({})
  const [inFlightSlots, setInFlightSlots] = useState<Partial<Record<'portrait' | 'costume' | 'pose', boolean>>>({})
  const lockedSlots = useMemo<Partial<Record<'portrait' | 'costume' | 'pose', boolean>>>(() => {
    if (!recipeSlots) return localLockedSlots
    return {
      portrait: Boolean(
        inFlightSlots.portrait ||
          (recipeSlots.portrait && acceptedSlotIds?.portrait === recipeSlots.portrait.id)
      ),
      costume: Boolean(
        inFlightSlots.costume ||
          (recipeSlots.costume && acceptedSlotIds?.costume === recipeSlots.costume.id)
      ),
      pose: Boolean(
        inFlightSlots.pose ||
          (recipeSlots.pose && acceptedSlotIds?.pose === recipeSlots.pose.id)
      ),
    }
  }, [acceptedSlotIds, inFlightSlots, localLockedSlots, recipeSlots])
  const lockedSlotsRef = useRef<Partial<Record<'portrait' | 'costume' | 'pose', boolean>>>({})
  const launchCardsRef = useRef<(indices: number[], announceSingle?: boolean) => void>(() => {})

  const stageRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const packRef = useRef<HTMLDivElement>(null)
  const groundRef = useRef<HTMLDivElement>(null)
  const flowRef = useRef<HTMLDivElement>(null)
  const raysRef = useRef<SVGSVGElement>(null)
  const flapRef = useRef<HTMLDivElement>(null)
  const hitRef = useRef<HTMLButtonElement>(null)
  const frontSkinRef = useRef<HTMLDivElement>(null)
  const backSkinRef = useRef<HTMLDivElement>(null)
  const bodyLipRef = useRef<HTMLDivElement>(null)
  const fxCanvasRef = useRef<HTMLCanvasElement>(null)
  const flyLayerRef = useRef<HTMLDivElement>(null)

  const mutedRef = useRef(muted)
  const sfxRef = useRef<ReturnType<typeof createVoices>>(null)
  const prefersReduced = useReducedMotion()
  const flyTimersRef = useRef<number[]>([])
  const pendingPackRef = useRef<{
    pack: DrawnPack
    targetSlots: Array<'portrait' | 'costume' | 'pose'>
    written: Set<'portrait' | 'costume' | 'pose'>
  } | null>(null)
  const onSynthesizeRef = useRef(onSynthesize)
  const onSynthesizeSlotRef = useRef(onSynthesizeSlot)
  const onRedrawRef = useRef(onRedraw)
  const drawnRef = useRef(drawn)
  useEffect(() => {
    onSynthesizeRef.current = onSynthesize
    onSynthesizeSlotRef.current = onSynthesizeSlot
    onRedrawRef.current = onRedraw
    drawnRef.current = drawn
    lockedSlotsRef.current = lockedSlots
  }, [onSynthesize, onSynthesizeSlot, onRedraw, drawn, lockedSlots])

  useEffect(() => {
    mutedRef.current = muted
    sfxRef.current?.mute(muted)
  }, [muted])

  useEffect(() => {
    return () => {
      flyTimersRef.current.forEach((id) => window.clearTimeout(id))
      flyTimersRef.current = []
      if (pendingPackRef.current) {
        const pending = pendingPackRef.current
        const remaining = pending.targetSlots.filter((slot) => !pending.written.has(slot))
        if (remaining.length > 0) {
          if (onSynthesizeSlotRef.current) {
            for (const slot of remaining) {
              onSynthesizeSlotRef.current(slot, pending.pack)
            }
          } else if (pending.targetSlots.length === 3) {
            onSynthesizeRef.current(pending.pack)
          }
        }
        pendingPackRef.current = null
      }
      sfxRef.current?.dispose()
      sfxRef.current = null
    }
  }, [])

  // 每次抽卡均随机打乱 3 张卡在舞台上的展示顺序，并生成随机错落起飞次序
  const cardSpecs = useMemo(() => {
    const portraitTitle =
      drawn.portrait.发型名称 === '标准基础款'
        ? drawn.portrait.标题 ||
          [drawn.portrait.发长, drawn.portrait.分区].filter(Boolean).join(' · ') ||
          drawn.portrait.发型名称
        : drawn.portrait.发型名称 || drawn.portrait.标题
    const base = [
      {
        slotKey: 'portrait' as const,
        kindLabel: '人像',
        dotColor: '#E5A918',
        title: portraitTitle,
        img: referenceImageUrl(drawn.portrait.缩略图),
      },
      {
        slotKey: 'costume' as const,
        kindLabel: '服装',
        dotColor: '#19857B',
        title: drawn.costume.服装名称,
        img: referenceImageUrl(drawn.costume.缩略图),
        contain: isContainCostumeSource(drawn.costume.source),
      },
      {
        slotKey: 'pose' as const,
        kindLabel: '姿势',
        dotColor: '#D9381E',
        title: drawn.pose.姿势名称,
        img: referenceImageUrl(poseThumbPath(drawn.pose)),
        contain: drawn.pose.source === 'x-community',
      },
    ]
    return seededShuffle(base, `pack:${packSeed}`)
  }, [drawn, packSeed])
  const cardSpecsRef = useRef(cardSpecs)
  useEffect(() => {
    cardSpecsRef.current = cardSpecs
  }, [cardSpecs])

  // 当单换槽位或底部 RecipeDock 移除/清空槽位时，同步舞台卡片图文与显示状态
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene || phase === 'sealed') return
    const cardEls = scene.querySelectorAll<HTMLDivElement>('.hp-card')
    cardSpecs.forEach((spec, idx) => {
      const el = cardEls[idx]
      if (!el) return
      el.setAttribute('aria-label', `将${spec.kindLabel}「${spec.title}」加入参考组合`)
      const win = el.querySelector<HTMLElement>('.hp-win')
      const img = el.querySelector<HTMLImageElement>('.hp-win img')
      if (win && img) {
        if (img.getAttribute('src') !== spec.img) img.src = spec.img
        if (img.alt !== spec.title) img.alt = spec.title
        const contain = 'contain' in spec && Boolean(spec.contain)
        win.style.background = contain ? 'var(--secondary)' : ''
        img.style.objectFit = contain ? 'contain' : ''
      }
      const isLocked = Boolean(lockedSlots[spec.slotKey])
      if (!isLocked && el.dataset.docked === '1') {
        delete el.dataset.docked
        el.style.opacity = ''
        el.style.pointerEvents = ''
        el.removeAttribute('aria-hidden')
        el.tabIndex = 0
      }
    })
  }, [cardSpecs, lockedSlots, phase])

  // 执行：单张或剩余全部未入槽卡牌起飞，立即从舞台移除并落入底部配方槽，触发底座抖动与三槽满员流光
  const launchCardsToDock = (indices: number[], announceSingle = false) => {
    if (phase !== 'opened') return
    const scene = sceneRef.current
    const cardEls = scene ? [...scene.querySelectorAll<HTMLDivElement>('.hp-card')] : []
    const validIndices = indices.filter((idx) => {
      const spec = cardSpecs[idx]
      if (!spec || lockedSlotsRef.current[spec.slotKey]) return false
      const el = cardEls[idx]
      return !el || el.dataset.docked !== '1'
    })
    if (!validIndices.length) return

    const nextLocked: Partial<Record<'portrait' | 'costume' | 'pose', boolean>> = {
      ...lockedSlotsRef.current,
    }
    const flightMap: Partial<Record<'portrait' | 'costume' | 'pose', boolean>> = {}
    validIndices.forEach((idx) => {
      const spec = cardSpecs[idx]
      if (spec) {
        nextLocked[spec.slotKey] = true
        flightMap[spec.slotKey] = true
      }
    })
    const willCompletePack = Boolean(nextLocked.portrait && nextLocked.costume && nextLocked.pose)

    const hideStageCard = (idx: number) => {
      const el = cardEls[idx]
      if (!el) return
      el.dataset.docked = '1'
      el.style.opacity = '0'
      el.style.pointerEvents = 'none'
      el.setAttribute('aria-hidden', 'true')
      el.tabIndex = -1
    }

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    if (!scene || reduce || variant !== 'inline' || cardEls.length < 3) {
      validIndices.forEach((idx, rank) => {
        const spec = cardSpecs[idx]
        if (!spec) return
        hideStageCard(idx)
        if (onSynthesizeSlotRef.current) {
          onSynthesizeSlotRef.current(spec.slotKey, drawnRef.current)
        } else if (rank === validIndices.length - 1) {
          onSynthesizeRef.current(drawnRef.current)
        }
        const isFinal = rank === validIndices.length - 1 && willCompletePack
        window.dispatchEvent(
          new CustomEvent('recipe-dock-impact', {
            detail: { slot: spec.slotKey, index: rank, isFinal },
          })
        )
        sfxRef.current?.land(rank)
      })
      lockedSlotsRef.current = nextLocked
      setLocalLockedSlots(nextLocked)
      if (willCompletePack) {
        const fullChime = window.setTimeout(() => sfxRef.current?.dockFull(), 80)
        flyTimersRef.current.push(fullChime)
      } else if (announceSingle && validIndices.length === 1) {
        const spec = cardSpecs[validIndices[0]]
        if (spec) toast.success(`已加入${spec.kindLabel}：${spec.title}`)
      }
      return
    }

    const fromRects = cardEls.map((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, width: r.width, height: r.height }
    })

    setPhase('flying')
    setInFlightSlots((prev) => ({ ...prev, ...flightMap }))
    pendingPackRef.current = {
      pack: drawn,
      targetSlots: validIndices
        .map((idx) => cardSpecs[idx]?.slotKey)
        .filter((s): s is 'portrait' | 'costume' | 'pose' => Boolean(s)),
      written: new Set(),
    }

    requestAnimationFrame(() => {
      const landingOrder =
        validIndices.length > 1
          ? seededShuffle(
              validIndices,
              `launch:${packSeed}:${drawn.portrait.id}:${drawn.pose.id}`
            )
          : validIndices
      const flightProfiles =
        landingOrder.length === 1
          ? [{ duration: 460, apexLift: 58, swayX: 16 }]
          : [
              { duration: 420, apexLift: 36, swayX: -24 },
              { duration: 630, apexLift: 86, swayX: 22 },
              { duration: 840, apexLift: 140, swayX: 48 },
            ]
      const clones: FlyingCardClone[] = []

      landingOrder.forEach((cardIdx, rank) => {
        const spec = cardSpecs[cardIdx]
        if (!spec) return
        const profile = flightProfiles[rank] ?? flightProfiles[flightProfiles.length - 1]
        const targetEl = document.querySelector<HTMLElement>(`[data-dock-slot="${spec.slotKey}"]`)
        const from = fromRects[cardIdx]
        if (!targetEl || !from || from.width < 10) return
        const tr = targetEl.getBoundingClientRect()
        clones.push({
          key: `${spec.slotKey}-${packSeed}-${cardIdx}`,
          slotKey: spec.slotKey,
          img: spec.img,
          alt: spec.title,
          contain: 'contain' in spec ? spec.contain : false,
          from,
          to: { left: tr.left, top: tr.top, width: tr.width, height: tr.height },
          ...profile,
        })
      })

      if (!clones.length) {
        pendingPackRef.current = null
        validIndices.forEach((idx) => {
          const spec = cardSpecs[idx]
          if (!spec) return
          hideStageCard(idx)
          onSynthesizeSlotRef.current?.(spec.slotKey, drawnRef.current)
        })
        if (!onSynthesizeSlotRef.current) onSynthesize(drawn)
        lockedSlotsRef.current = nextLocked
        setLocalLockedSlots(nextLocked)
        setInFlightSlots({})
        setPhase('opened')
        return
      }

      // 起飞的卡牌立即从舞台交棒并永久隐去，落地后不再重新出现在舞台上
      validIndices.forEach(hideStageCard)
      setFlyingClones(clones)
    })
  }

  useEffect(() => {
    launchCardsRef.current = launchCardsToDock
  })

  const handleSynthesizeClick = () => {
    launchCardsToDock([0, 1, 2])
  }

  // 与显示器帧率完全同步的 rAF 抛物线引擎：卡牌在槽位落座的同一帧立即触发写入与底座撞击抖动
  useEffect(() => {
    const layer = flyLayerRef.current
    if (!layer || !flyingClones.length) return
    const items = [...layer.querySelectorAll<HTMLElement>('[data-fly-idx]')]
    const landed = new Set<number>()
    const packSnapshot = drawnRef.current
    const startAt = performance.now()
    let raf = 0

    const step = (now: number) => {
      const elapsed = now - startAt
      let pendingCount = 0

      items.forEach((el) => {
        const idx = Number(el.dataset.flyIdx)
        const c = flyingClones[idx]
        if (!c || landed.has(idx)) return

        const u = Math.min(1, elapsed / c.duration)
        if (u >= 1) {
          landed.add(idx)
          el.style.opacity = '0'
          const isBatchLast = idx === flyingClones.length - 1

          const updatedLocked = { ...lockedSlotsRef.current, [c.slotKey]: true }
          lockedSlotsRef.current = updatedLocked
          setLocalLockedSlots(updatedLocked)
          setInFlightSlots((prev) => {
            if (!prev[c.slotKey]) return prev
            const next = { ...prev }
            delete next[c.slotKey]
            return next
          })
          const packAllLocked = Boolean(
            updatedLocked.portrait && updatedLocked.costume && updatedLocked.pose
          )
          const isFinal = isBatchLast && packAllLocked

          if (pendingPackRef.current) {
            pendingPackRef.current.written.add(c.slotKey)
          }
          if (onSynthesizeSlotRef.current) {
            onSynthesizeSlotRef.current(c.slotKey, packSnapshot)
          } else if (isBatchLast) {
            onSynthesizeRef.current(packSnapshot)
          }

          window.dispatchEvent(
            new CustomEvent('recipe-dock-impact', {
              detail: { slot: c.slotKey, index: idx, isFinal },
            })
          )
          sfxRef.current?.land(idx)

          if (isBatchLast) {
            pendingPackRef.current = null
            if (isFinal) {
              const fullChime = window.setTimeout(() => sfxRef.current?.dockFull(), 80)
              flyTimersRef.current.push(fullChime)
            }
            const doneAt = window.setTimeout(() => {
              setFlyingClones([])
              setInFlightSlots({})
              setPhase('opened')
            }, 220)
            flyTimersRef.current.push(doneAt)
          }
          return
        }

        pendingCount += 1
        const fromCx = c.from.left + c.from.width / 2
        const fromCy = c.from.top + c.from.height / 2
        const toCx = c.to.left + c.to.width / 2
        const toCy = c.to.top + c.to.height / 2
        const dx = toCx - fromCx
        const dy = toCy - fromCy
        const endScale = Math.max(0.18, Math.min(c.to.width, c.to.height) / Math.max(1, c.from.width))
        const bank = (idx - 1) * 16

        // 水平平滑推进，垂直先跃起再加速砸入槽位，在 u=1 落座瞬间保持俯冲速度
        const easeX = 1 - (1 - u) * (1 - u)
        const easeY = u * u * (1.28 - 0.28 * u)
        const arcLift = Math.sin(Math.PI * u) * c.apexLift
        const sway = Math.sin(Math.PI * u) * c.swayX
        const tx = dx * easeX + sway
        const ty = dy * easeY - arcLift
        const rot = Math.sin(Math.PI * u) * bank
        const sc = 1 + (endScale - 1) * (u * u)

        el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotateZ(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`
        el.style.opacity = u > 0.92 ? (1 - ((u - 0.92) / 0.08) * 0.25).toFixed(2) : '1'
      })

      if (pendingCount > 0) {
        raf = requestAnimationFrame(step)
      }
    }

    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [flyingClones])

  // 核心 60fps 物理引擎：可任意位置停住的手撕物理 + 彩虹光线喷涌 + 连续一体的 3D 卡牌飞出与悬浮检视
  useEffect(() => {
    const stage = stageRef.current
    const scene = sceneRef.current
    const pack = packRef.current
    const ground = groundRef.current
    const flow = flowRef.current
    const rays = raysRef.current
    const flap = flapRef.current
    const hit = hitRef.current
    const frontSkin = frontSkinRef.current
    const backSkin = backSkinRef.current
    const bodyLip = bodyLipRef.current
    const fx = fxCanvasRef.current
    if (
      !stage ||
      !scene ||
      !pack ||
      !ground ||
      !flow ||
      !rays ||
      !flap ||
      !hit ||
      !frontSkin ||
      !backSkin ||
      !bodyLip ||
      !fx
    ) {
      return
    }

    const fxc = fx.getContext('2d')
    if (!fxc) return

    flyTimersRef.current.forEach((id) => window.clearTimeout(id))
    flyTimersRef.current = []
    pendingPackRef.current = null
    setFlyingClones([])
    setInFlightSlots({})
    setPhase('sealed')
    lockedSlotsRef.current = {}
    setLocalLockedSlots({})

    const skin = PACK_SKINS[packSeed % PACK_SKINS.length]
    pack.style.setProperty('--pack', skin[1])
    const seriesEl = pack.querySelector<HTMLElement>('.hp-series')
    if (seriesEl) seriesEl.textContent = skin[0]

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    const motion = reduce ? 0 : 1

    const P = {
      x: new Spring(0, 0.7, 0.28),
      y: new Spring(0, 0.7, 0.28),
      rx: new Spring(0, 0.7, 0.28),
      ry: new Spring(0, 0.7, 0.28),
      rz: new Spring(0, 0.7, 0.28),
    }
    const tear = {
      p: new Spring(0, 0.1),
      th: new Spring(0, 0.28, 0.35),
      ph: new Spring(0, 0.3, 0.2),
      dir: 1,
      last: 0,
      roll: rand(0.75, 1.3),
    }
    const squeeze = new Spring(0, 0.3, 0.45)
    const glow = new Spring(0, 0.5)

    // 生成不规则锯齿撕裂路径
    const Y_MIN = 8.2
    const Y_MAX = 19.2
    const TEAR_Y = 10.8
    const slope = rand(-6.5, 6.5)
    const bow = rand(-2.5, 2.5)
    const freq = rand(1.5, 3.2)
    const ph0 = rand(0, 6.28)
    const wob = rand(0.3, 1.0)
    const y0 = rand(10.5, 13.8)
    let walk = 0
    const jag = Array.from({ length: N_JAG + 1 }, (_, i) => {
      const x = (i / N_JAG) * 100
      const s = x / 50 - 1
      walk = clamp(walk + rand(-0.22, 0.22) + (Math.random() < 0.05 ? rand(-1.2, 1.2) : 0), -2.0, 2.0)
      const base =
        y0 + slope * s + bow * (1 - s * s) + wob * Math.sin(s * freq * Math.PI + ph0) + walk
      const tooth = rand(-0.4, 0.4) + (Math.random() < 0.14 ? rand(-1.0, 1.0) : 0)
      const metal = Math.random() < 0.12 ? rand(1.2, 2.0) : rand(0.4, 1.0)
      return [i && i < N_JAG ? x + rand(-0.25, 0.25) : x, clamp(base, Y_MIN, Y_MAX) + tooth, base, tooth, metal, 0]
    })

    const placeJag = (q: number[], bend: number) => {
      q[5] = bend
      q[1] = clamp(q[2] + bend, Y_MIN, Y_MAX) + q[3]
    }
    const steer = (k: number) => {
      const d = tear.dir
      const i0 = clamp(Math.round((d > 0 ? tear.p.x : 1 - tear.p.x) * N_JAG), 0, N_JAG)
      for (let i = i0 + d; i >= 0 && i <= N_JAG; i += d) {
        placeJag(jag[i], jag[i0][5] + (k * Math.abs(i - i0) * 100) / N_JAG)
      }
    }
    const yAt = (x: number) => {
      const f = (clamp(x, 0, 100) / 100) * N_JAG
      const i = Math.min(N_JAG - 1, f | 0)
      return jag[i][1] + (jag[i + 1][1] - jag[i][1]) * (f - i)
    }
    const poly = (a: number[][]) => `polygon(${a.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',')})`
    const mirror = (a: number[][]) => a.map(([x, y]) => [100 - x, y])
    const band = (a: number[][], sign: number) => [
      ...a,
      ...a
        .slice()
        .reverse()
        .map((q) => [q[0], q[1] + sign * q[4]]),
    ]

    // 构建 10 段顶部卷曲铝箔条 DOM
    flap.innerHTML = ''
    const plies = Array.from({ length: K_PLIES }, () => {
      const el = document.createElement('div')
      el.className = 'hp-ply'
      el.hidden = true
      el.innerHTML = `<div class="hp-ply-front"><span class="hp-tear-tag">沿此撕开 ⟶</span><i class="hp-lip"></i><i class="hp-tone"></i></div><div class="hp-ply-foil"><i class="hp-tone"></i></div>`
      flap.append(el)
      const front = el.children[0] as HTMLElement
      const foil = el.children[1] as HTMLElement
      return {
        el,
        front,
        foil,
        lip: front.querySelector('.hp-lip') as HTMLElement,
        shade: front.querySelector('.hp-tone') as HTMLElement,
        under: foil.querySelector('.hp-tone') as HTMLElement,
        done: false,
      }
    })

    // 构建从撕裂口喷涌的 SVG 彩虹光线束
    let PW = pack.offsetWidth || 248
    let PH = pack.offsetHeight || 360
    const u0 = PW / 100
    const Y0 = 62.5 + ((Y_MAX - TEAR_Y) / 100) * (PH / u0)
    const R0 = 45
    const CY = Y0 + R0
    const NR = 28
    const STEP = 3.0
    const SPAN = 1200
    const TIP = 32
    const k0 = (Math.random() * 7) | 0
    const lines = Array.from({ length: NR + 1 }, (_, j) => {
      const ox = 3 + (94 * j) / NR
      const x = 50 + ((ox - 50) * R0) / 45
      const a = Math.atan2(x - 50, R0) + rand(-0.01, 0.01)
      return { ox, x, ux: Math.sin(a), uy: -Math.cos(a), ph: j * 0.35, r: Math.hypot(x - 50, R0) }
    })
    const ribbons = Array.from({ length: NR }, (_, j) => ({
      mx: (lines[j].ox + lines[j + 1].ox) / 2,
      gx: (lines[j].x + lines[j + 1].x) / 2,
      r: (lines[j].r + lines[j + 1].r) / 2,
      L: 0,
      c: BANDS[(j + k0) % 7],
      on: false,
      len: 0,
      g: new Spring(0, 0.4, reduce ? 0 : 0.3),
    }))
    const tint = (hex: string, k: number) =>
      '#' +
      [1, 3, 5]
        .map((i) =>
          Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + 255 * k)
            .toString(16)
            .padStart(2, '0')
        )
        .join('')

    rays.innerHTML = `<defs>
      ${ribbons
        .map((b, j) => {
          const ux = (lines[j].ux + lines[j + 1].ux) / 2
          const uy = (lines[j].uy + lines[j + 1].uy) / 2
          const hot = 24 + Y0 - 62.5
          return `<linearGradient id="hpb${j}" gradientUnits="userSpaceOnUse" x1="${b.gx.toFixed(1)}" y1="${Y0.toFixed(1)}" x2="${(b.gx + ux * hot).toFixed(1)}" y2="${(Y0 + uy * hot).toFixed(1)}"><stop stop-color="${tint(b.c, 0.72)}"/><stop offset="1" stop-color="${b.c}"/></linearGradient>`
        })
        .join('')}
      <radialGradient id="hpfade-g" gradientUnits="userSpaceOnUse" cx="50" cy="${CY.toFixed(1)}" r="${SPAN}">
        <stop stop-color="#fff" stop-opacity="0"/><stop stop-color="#fff"/><stop stop-color="#fff"/><stop stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      <mask id="hpfade" maskUnits="userSpaceOnUse"><rect fill="url(#hpfade-g)"/></mask>
    </defs>
    <g mask="url(#hpfade)">${ribbons.map((_, j) => `<path class="hp-band" fill="url(#hpb${j})"/>`).join('')}</g>`
    const bandEls = [...rays.querySelectorAll<SVGPathElement>('.hp-band')]
    const stops = [...rays.querySelectorAll<SVGStopElement>('#hpfade-g stop')]

    let stageRect = stage.getBoundingClientRect()
    const syncStageRect = () => {
      stageRect = stage.getBoundingClientRect()
    }
    let reach = 260
    const fit = () => {
      stageRect = stage.getBoundingClientRect()
      const sw = stage.clientWidth || 860
      const sh = stage.clientHeight || 580
      PW = pack.offsetWidth || 248
      PH = pack.offsetHeight || 360
      const d = Math.min(2, window.devicePixelRatio || 1)
      fx.width = Math.round(sw * d)
      fx.height = Math.round(sh * d)
      const u = PW / 100
      const room = 2.5 + (sh / 2 - PH * (0.5 - TEAR_Y / 100)) / u
      const w = Math.min(sw / 2 / u, room * 1.2 + 60) + 20
      reach = reduce ? 45 + room * 0.6 : (45 + room) * 1.45 + TIP + 20
      for (const b of ribbons) b.L = reach - b.r
      const box = { x: 50 - w, y: 32.5 - room, width: 2 * w, height: room + 60 }
      for (const el of rays.querySelectorAll('#hpfade,#hpfade rect')) {
        for (const [k, v] of Object.entries(box)) el.setAttribute(k, v.toFixed(1))
      }
    }
    fit()

    const clips = (p: number) => {
      const d = tear.dir
      const xt = d > 0 ? p * 100 : 100 - p * 100
      const yt = yAt(xt)
      const tip = [xt, yt, 0, 0, 0]
      const torn = jag.filter(([x]) => (d > 0 ? x < xt : x > xt))
      const rest =
        d > 0
          ? [[xt, 0], [100, 0], [100, 100], [0, 100], ...torn, [xt, yt]]
          : [[0, 0], [xt, 0], [xt, yt], ...torn, [100, 100], [0, 100]]
      frontSkin.style.clipPath = poly(rest)
      backSkin.style.clipPath = poly(mirror(rest))
      bodyLip.style.clipPath = poly(band(d > 0 ? [...torn, tip] : [tip, ...torn], 1))
      flap.style.transformOrigin = `${xt}% ${yt}%`

      const w = 100 / K_PLIES
      const lap = 0.25
      plies.forEach((s, k) => {
        const lo = d > 0 ? k * w : Math.max(k * w, xt)
        const hi = d > 0 ? Math.min((k + 1) * w, xt) : (k + 1) * w
        if (hi <= lo) {
          s.el.hidden = true
          return
        }
        s.el.hidden = false
        if (s.done) return
        const L = d < 0 && lo === xt ? lo : Math.max(0, lo - lap)
        const R = d > 0 && hi === xt ? hi : Math.min(100, hi + lap)
        const span = [[L, yAt(L), 0, 0, 0.8], ...jag.filter((q) => q[0] > L && q[0] < R), [R, yAt(R), 0, 0, 0.8]]
        const piece = [[L, 0], [R, 0], ...span.slice().reverse()]
        s.front.style.clipPath = poly(piece)
        s.foil.style.clipPath = poly(mirror(piece))
        s.lip.style.clipPath = poly(band(span, -1))
        s.done = d > 0 ? hi < xt || xt >= 100 : lo > xt || xt <= 0
      })

      const k0Ply = clamp(Math.floor((d > 0 ? xt - 1e-6 : xt) / w), 0, K_PLIES - 1)
      const bend = (2.6 + 2.6 * p) * tear.roll
      const jit = Math.min(1, Math.abs(tear.p.v) * 0.4) * 1.5
      let m = ''
      let sum = 0
      for (let n = 0, k = k0Ply; k >= 0 && k < K_PLIES; n++, k -= d) {
        const x = (((n ? (d > 0 ? k + 1 : k) * w : xt) / 100) * PW).toFixed(2)
        const a = d * (bend * (0.4 + 0.3 * n) + Math.sin(t * 16 + n * 0.9) * jit)
        const s = plies[k]
        sum += a
        m += `translateX(${x}px) rotateY(${a.toFixed(2)}deg) rotateZ(${((d * 0.9 * n) / 4).toFixed(2)}deg) translateX(-${x}px) `
        s.el.style.transform = m
        s.shade.style.opacity = Math.min(0.5, Math.abs(sum) / 200).toFixed(2)
        s.under.style.opacity = Math.max(0, 0.34 - Math.abs(sum) / 420).toFixed(2)
      }
    }

    // 重置初始元素状态
    frontSkin.style.clipPath = ''
    backSkin.style.clipPath = ''
    bodyLip.style.clipPath = ''
    flap.className = 'hp-flap'
    flap.style.transform = ''
    rays.style.opacity = '0'
    pack.style.visibility = ''
    flow.style.visibility = ''
    scene.classList.remove('hp-flat')
    pack.classList.remove('hp-held', 'hp-hurt', 'hp-tug')
    hit.disabled = false
    scene.querySelectorAll('.hp-card').forEach((n) => n.remove())

    // 入场动效：从右侧飞入旋转到位
    let state: 'enter' | 'idle' | 'open' | 'spread' = 'enter'
    if (!reduce) {
      P.x.x = (stage.clientWidth || 860) * 0.42
      P.y.x = -36
      P.ry.x = -180
      P.rz.x = 14
    }
    const settleTimer = window.setTimeout(() => {
      if (state === 'enter') state = 'idle'
    }, reduce ? 0 : 750)

    const pointer = { x: stage.clientWidth / 2, y: stage.clientHeight / 2, in: false, touch: false }
    let drag: {
      id: number
      x0: number
      y0: number
      p0: number
      moved: boolean
      dy: number
      k: number
    } | null = null
    let wasDrag = false
    let wasDragResetTimer = 0
    let openedAt = 0
    let spreadAt = 0
    let t = 0
    let last = performance.now()
    let fall: { y: number; v: number } | null = null
    let fly: { x: number; y: number; vx: number; vy: number; th: number; vth: number; ph: number; vph: number } | null = null
    let anchor = { y: 0, rz: 0, rx: 0, ry: 0, sq: 0 }
    let drained = false

    interface CardObj {
      el: HTMLDivElement
      slot: number
      i: number
      phase: 'in' | 'shot' | 'orbit' | 'spread'
      hover: boolean
      hx: number
      hy: number
      from: number
      landAt: number
      x0: number
      y0: number
      vy: number
      rz0: number
      even: number
      end: number
      f: { x: number; y: number; z: number; rz: number; s: number }
      p: { x: Spring; y: Spring; z: Spring; rx: Spring; ry: Spring; rz: Spring; s: Spring }
    }
    let cards: CardObj[] = []

    const BIT = [
      new Path2D(),
      new Path2D(),
      new Path2D('M0-6 1.3-1.3 6 0 1.3 1.3 0 6-1.3 1.3-6 0-1.3-1.3Z'),
    ]
    BIT[0].arc(0, 0, 4.5, 0, 7)
    BIT[1].roundRect(-3.5, -6, 7, 12, 2)
    interface Bit {
      kind: number
      fill: string
      inside?: boolean
      lx?: number
      ly?: number
      lz?: number
      up?: number
      a?: number
      sp?: number
      r?: number
      r0?: number
      spin?: number
      c?: number
      slip?: number
      glide?: number
      sc?: number
      ph?: number
      age?: number
      x?: number
      y?: number
      z?: number
      vx?: number
      vy?: number
      vz?: number
    }
    let bits: Bit[] = []
    let fxUsed = false

    const ensureAudio = () => {
      if (!sfxRef.current) {
        sfxRef.current = createVoices()
      }
      sfxRef.current?.mute(mutedRef.current)
      if (sfxRef.current?.ctx.state === 'suspended') {
        void sfxRef.current.ctx.resume()
      }
      return sfxRef.current
    }

    const fan = (slot: number) => {
      const sw = stage.clientWidth || 860
      const sh = stage.clientHeight || 580
      const m = slot - 1
      const cw = Math.min(256, Math.max(122, sw * 0.245))
      const tight = sw < 560
      const gap = tight ? Math.min(cw * 0.96, (sw - 32) / 3) : Math.min(cw * 1.18, (sw - 96) / 3)
      const s = cw / (PW * 0.84 || 232)
      return {
        x: m * gap,
        y: Math.min(8, sh * 0.01) + m * m * (tight ? 7 : 5) - 6,
        z: tight ? m * 24 : 0,
        rz: m * (tight ? 5 : 3.2),
        s: clamp(s, 0.62, 1.12),
      }
    }

    const spawnCards = () => {
      cards = cardSpecsRef.current.map((spec, i) => {
        const slot = i
        const el = document.createElement('div')
        el.className = 'hp-card'
        el.setAttribute('role', 'button')
        el.setAttribute('aria-label', `将${spec.kindLabel}「${spec.title}」加入参考组合`)
        el.tabIndex = reduce ? 0 : -1
        el.addEventListener('keydown', (ke) => {
          if (ke.key === 'Enter' || ke.key === ' ') {
            ke.preventDefault()
            if (state === 'spread' && el.dataset.docked !== '1') {
              launchCardsRef.current([i], true)
            }
          }
        })
        const bevel = document.createElement('i')
        bevel.className = 'hp-bevel'
        const face = document.createElement('div')
        face.className = 'hp-face'
        const win = document.createElement('div')
        win.className = 'hp-win'
        const img = document.createElement('img')
        img.src = spec.img
        img.alt = spec.title
        img.draggable = false
        if ('contain' in spec && spec.contain) {
          win.style.background = 'var(--secondary)'
          img.style.objectFit = 'contain'
        }
        win.appendChild(img)
        const holo = document.createElement('i')
        holo.className = 'hp-holo'
        face.append(win, holo)
        el.append(bevel, face)
        el.style.zIndex = String(3 - i)
        scene.append(el)
        const f = fan(slot)
        const startY = P.y.x + PH * ((Math.max(...jag.map((q) => q[1])) + 39) / 100 - 0.5)
        return {
          el,
          slot,
          i,
          phase: reduce ? 'spread' : 'in',
          hover: false,
          hx: 0.5,
          hy: 0.5,
          from: 0,
          landAt: 0,
          x0: 0,
          y0: startY,
          vy: 0,
          rz0: 0,
          even: (-slot * 2 * Math.PI) / 3,
          end: Math.PI / 2 - (slot - 1) * 0.55,
          f,
          p: {
            x: new Spring(reduce ? f.x : P.x.x, 0.55, 0.22),
            y: new Spring(reduce ? f.y : startY, 0.55, 0.22),
            z: new Spring(reduce ? f.z : 3.5 - i * 1.75, 0.55, 0.22),
            rx: new Spring(0, 0.55, 0.22),
            ry: new Spring(0, 0.55, 0.22),
            rz: new Spring(reduce ? f.rz : P.rz.x, 0.55, 0.22),
            s: new Spring(reduce ? f.s : 0.94, 0.55, 0.22),
          },
        }
      })
      if (reduce) {
        state = 'spread'
        scene.classList.add('hp-flat')
        for (const c of cards) {
          c.el.style.transform = `translate3d(${c.f.x}px,${c.f.y}px,${c.f.z}px) rotateZ(${c.f.rz}deg) scale(${c.f.s})`
        }
        setPhase('opened')
      }
    }

    const burstConfetti = () => {
      if (bits.length === 0) {
        const palette = [...BANDS, '#ffffff']
        bits = Array.from({ length: 180 }, (_, i) => ({
          kind: i % 3,
          fill: palette[i % 8]!,
        }))
      }
      bits.forEach((b, i) => {
        if (b.age !== undefined) return
        const lx = rand(8, 92)
        const vt = 240 + 380 * Math.random() ** 1.5
        Object.assign(b, {
          inside: true,
          lx,
          ly: yAt(lx) + rand(1, 14),
          lz: rand(4, 7),
          up: rand(850, 2200),
          a: ((lx - 50) / 50 + rand(-0.45, 0.45)) * 0.85,
          sp: rand(460, 1900),
          r: rand(0, 360),
          spin: rand(-680, 680),
          c: 2400 / vt / vt,
          slip: rand(800, 2200),
          glide: Math.sign(lx - 50) * rand(-180, 750),
          sc: rand(0.9, 1.75),
          ph: rand(0, 6.28),
          age: i < 45 ? 0 : -rand(0, 0.22),
          x: 0,
          y: 0,
          z: 0,
        })
      })
    }

    const onStagePos = (lx: number, ly: number, lz: number): [number, number, number] => {
      const R = Math.PI / 180
      const cx = Math.cos(P.rx.x * R), sx = Math.sin(P.rx.x * R)
      const cy = Math.cos(P.ry.x * R), sy = Math.sin(P.ry.x * R)
      const cz = Math.cos(P.rz.x * R), sz = Math.sin(P.rz.x * R)
      const x0 = ((lx - 50) / 100) * PW
      const y0 = ((ly - 50) / 100) * PH
      const x1 = x0 * cz - y0 * sz
      const y1 = x0 * sz + y0 * cz
      const x2 = x1 * cy + lz * sy
      const z2 = -x1 * sy + lz * cy
      return [x2 + P.x.x, y1 * cx - z2 * sx + P.y.x + (fall ? fall.y : 0), y1 * sx + z2 * cx]
    }

    const pourRays = () => {
      const ft = reduce ? 0 : t
      const xt = tear.dir > 0 ? tear.p.x * 100 : 100 - tear.p.x * 100
      const sway = Math.sin(ft * 0.9) * 1.5
      const go = !reduce && (state === 'open' || state === 'spread')
      const s = t - openedAt
      const u = PW / 100
      const a = (anchor.rz * Math.PI) / 180
      const sh = stageRect.height || 580
      const roof = 60 + ((-sh / 2 - anchor.y) / Math.cos(a) + PH * (0.5 - TEAR_Y / 100)) / u
      const full = ((Y0 + R0 - roof) * ribbons[0].r) / R0 + TIP + 20
      const far = go ? reach + (full - reach) * (1 - (1 - Math.min(1, s / 0.5)) ** 2) : reach
      const tail = R0 - 5 + (go ? (full + 21 - R0) * clamp((s - 0.35) / 0.55, 0, 1) ** 2 : 0)
      const carry = go ? (45 * s * s) / (s + 0.25) : 0

      for (const b of ribbons) {
        if (state === 'idle' && tear.p.x > 0 && (tear.dir > 0 ? b.mx < xt : b.mx > xt)) b.on = true
        b.g.to = b.on ? 1 : 0
        b.len = b.L * Math.max(0, b.g.x) + far - reach
      }
      ;[tail - 16, tail, far - TIP, far].forEach((o, i) => {
        stops[i]?.setAttribute('offset', clamp(Math.min(o, far) / SPAN, 0, 1).toFixed(4))
      })

      const at = (j: number, d: number): [number, number] => {
        const e = lines[j]
        const k = Math.min(1, d / 90)
        const w = (0.4 + 2 * k) * Math.sin(((d - carry) / 22 - ft * 1.4) * 2 * Math.PI + e.ph) + sway * k
        return [e.x + e.ux * d - e.uy * w, Y0 + e.uy * d + e.ux * w]
      }
      const sw = stageRect.width || 860
      const side = sw / 2 / u + 14
      const fix = (v: number) => Math.round(v * 20) / 20
      const edges = lines.map((e, j) => {
        const stop = Math.min((Y0 - roof) / -e.uy, (side - Math.abs(e.x - 50)) / Math.abs(e.ux)) + 24
        const len = Math.min(Math.max(ribbons[j - 1]?.len || 0, ribbons[j]?.len || 0), stop)
        const i0 = Math.max(0, Math.floor((tail - 20 - e.r) / STEP))
        const pts: string[] = []
        if (len > i0 * STEP) {
          for (let i = i0; ; i++) {
            const d = Math.min(i * STEP, len)
            const [x, y] = at(j, d)
            pts.push(`${fix(x)} ${fix(y)}`)
            if (d >= len) break
          }
        }
        return { i0, pts }
      })
      const upto = (e: { i0: number; pts: string[] }, len: number) =>
        e.pts.slice(0, Math.max(0, Math.ceil(len / STEP) - e.i0 + 1))

      ribbons.forEach((b, j) => {
        const A = upto(edges[j], b.len)
        const B = upto(edges[j + 1], b.len)
        bandEls[j]?.setAttribute(
          'd',
          A.length > 1 && B.length > 1 ? `M${A.join('L')}L${B.slice().reverse().join('L')}Z` : ''
        )
      })
      drained = go && s > 0.9
    }

    const startTear = () => {
      if (!pack.classList.contains('hp-hurt')) ensureAudio()?.eep()
      flap.classList.add('hp-on')
      pack.classList.remove('hp-tug')
      pack.classList.add('hp-held', 'hp-hurt')
    }

    const finishTear = (response: number, target = 1) => {
      tear.p.set(response)
      tear.p.to = target
      if (target >= 1) {
        tear.th.to = rand(14, 30)
        tear.ph.to = -rand(20, 44)
      } else {
        tear.th.to = rand(8, 15)
        tear.ph.to = -rand(10, 18)
      }
    }

    const triggerOpen = () => {
      if (state === 'open' || state === 'spread') return
      try {
        if (drag && hit.hasPointerCapture(drag.id)) hit.releasePointerCapture(drag.id)
      } catch {
        // ignore synthetic pointer capture
      }
      state = 'open'
      openedAt = t
      drag = null
      tear.p.x = tear.p.to = 1
      clips(1)
      hit.disabled = true
      P.rx.set(0.3)
      P.ry.set(0.3)
      P.rx.to = P.ry.to = 0

      if (reduce) {
        pack.style.visibility = flow.style.visibility = 'hidden'
        flap.className = 'hp-flap'
      } else {
        fly = {
          x: 0,
          y: 0,
          vx: tear.dir * 240,
          vy: -1750,
          th: tear.th.x,
          vth: 500,
          ph: tear.ph.x,
          vph: -300,
        }
        P.y.v += 300
        P.rz.v -= tear.dir * 40
        burstConfetti()
      }
      spawnCards()
      const sfx = ensureAudio()
      sfx?.rip(0)
      sfx?.pop()
    }

    const unwind = () => {
      spreadAt = t
      scene.classList.add('hp-flat')
      ensureAudio()?.swirl(ORBIT_DUR)
      for (const c of cards) {
        if (c.el.dataset.docked === '1') {
          c.hover = false
          continue
        }
        const p = c.p
        c.f = fan(c.slot)
        c.phase = 'orbit'
        c.from = t + c.i * 0.035
        c.x0 = p.x.x
        c.y0 = p.y.x
        c.vy = p.y.v
        c.rz0 = p.rz.x
        c.landAt = c.from + ORBIT_DUR
        p.s.to = c.f.s
        p.x.k = p.x.c = p.x.v = 0
        p.y.k = p.y.c = p.y.v = 0
        p.z.k = p.z.c = p.z.v = 0
        p.rx.k = p.rx.c = p.rx.v = 0
        p.ry.k = p.ry.c = p.ry.v = 0
        p.rz.k = p.rz.c = p.rz.v = 0
      }
    }

    const orbit = (c: CardObj) => {
      const p = c.p
      const f = c.f
      const u = clamp((t - c.from) / ORBIT_DUR, 0, 1)
      const turn = 1 - (1 - u) ** 2
      const out = smoothstep(0.52, 1, u)
      const ring = Math.sin((Math.min(1, u / 0.42) * Math.PI) / 2) * (1 - out)
      const a = c.end + (1 - turn) * (c.even - c.end + Math.PI * 2.35)
      const sin = Math.sin(a)
      const cos = Math.cos(a)
      const W = Math.min((stageRect.width || 860) * 0.34, 340)
      const dtFrom = Math.max(0, t - c.from)
      const mid = c.y0 + (c.vy / 9) * (1 - Math.exp(-9 * dtFrom))
      const sh = stageRect.height || 580
      const cy = mid + (-sh * 0.03 - mid) * smoothstep(0, 0.42, u)
      p.x.x = c.x0 * (1 - out) + f.x * out + cos * W * ring
      p.y.x = cy * (1 - out) + f.y * out + sin * W * 0.2 * ring
      p.z.x = f.z * out + sin * 240 * ring
      p.rz.x = c.rz0 * (1 - out) + f.rz * out - cos * 8 * ring
      p.ry.x = -cos * 24 * ring
      p.rx.x = 7 * ring
      if (u === 1) {
        c.phase = 'spread'
        for (const s of Object.values(p)) s.set(0.5, 0.22)
        ensureAudio()?.land()
      }
    }

    const aimed = (): CardObj | null => {
      const sw = stageRect.width || 860
      const sh = stageRect.height || 580
      const rect = stageRect
      const px = pointer.x - rect.left
      const py = pointer.y - rect.top
      let best: CardObj | null = null
      for (const c of cards) {
        if (c.phase !== 'spread' || c.el.dataset.docked === '1') continue
        const f = c.f
        const near = 1400 / (1400 - f.z)
        const a = (f.rz * Math.PI) / 180
        const cos = Math.cos(a)
        const sin = Math.sin(a)
        const w = PW * 0.84 * f.s * near
        const h = w * 1.4
        const dx = px - (sw / 2 + f.x * near)
        const dy = py - (sh / 2 + f.y * near)
        const hx = (dx * cos + dy * sin) / w + 0.5
        const hy = (dy * cos - dx * sin) / h + 0.5
        if (hx >= 0 && hx <= 1 && hy >= 0 && hy <= 1 && (!best || f.z >= best.f.z)) {
          best = c
          c.hx = hx
          c.hy = hy
        }
      }
      return best
    }

    const letGo = (e: PointerEvent | Event) => {
      const pid = (e as PointerEvent).pointerId
      if (!drag || (pid !== undefined && pid !== drag.id)) return
      wasDrag = drag.moved
      if (wasDrag) {
        window.clearTimeout(wasDragResetTimer)
        wasDragResetTimer = window.setTimeout(() => {
          wasDrag = false
        }, 60)
      }
      drag = null
      if (!wasDrag || state !== 'idle') return
      if (tear.p.to > 0.58) {
        finishTear(0.18)
        return
      }
      const sfx = ensureAudio()
      if (pack.classList.contains('hp-hurt')) sfx?.phew()
      sfx?.rip(0)
      pack.classList.remove('hp-held', 'hp-hurt', 'hp-tug')
      tear.th.to = 3 + tear.p.to * 10
      tear.ph.to = -tear.p.to * 14
    }

    const onHitDown = (e: PointerEvent) => {
      if (e.button || drag) return
      wasDrag = false
      if (state === 'enter') {
        window.clearTimeout(settleTimer)
        state = 'idle'
        squeeze.v -= 6
        for (const s of Object.values(P)) s.set(0.28, 0.25)
      }
      if (state !== 'idle') return
      try {
        hit.setPointerCapture(e.pointerId)
      } catch {
        // ignore synthetic pointer capture
      }
      ensureAudio()?.grab()
      drag = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        p0: tear.p.to,
        moved: false,
        dy: 0,
        k: 0,
      }
    }

    const onHitMove = (e: PointerEvent) => {
      if (e.pointerId !== drag?.id || state !== 'idle') return
      if (e.pointerType === 'mouse' && !e.buttons) {
        letGo(e)
        return
      }
      const dx = e.clientX - drag.x0
      let dy = e.clientY - drag.y0
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 6) return
        drag.moved = true
        tear.p.set(0.1)
        pack.classList.add('hp-tug')
      }
      if (tear.p.to === 0) {
        drag.dy = dy
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 0.5) return
        tear.dir = dx < 0 ? -1 : 1
        drag.y0 = e.clientY
        dy = 0
      }
      startTear()
      tear.p.to = clamp(drag.p0 + (drag.p0 ? Math.abs(dx) : dx * tear.dir) / (PW * 0.85), tear.p.to, 1)
      tear.th.to = 6 + tear.p.to * 14 + clamp(-dy * 0.16, -6, 22)
      tear.ph.to = -(8 + tear.p.to * 22) - clamp(-dy * 0.2, 0, 24)
      drag.k += (clamp(dy / Math.max(60, Math.abs(dx)), -0.7, 0.7) * (PW / PH) - drag.k) * 0.3
      steer(drag.k)
    }

    let relaxTimer = 0
    const onHitClick = (e: MouseEvent) => {
      if (wasDrag && e.detail) {
        wasDrag = false
        return
      }
      wasDrag = false
      if (state === 'enter') {
        window.clearTimeout(settleTimer)
        state = 'idle'
      }
      if (state !== 'idle') return
      if (relaxTimer) {
        window.clearTimeout(relaxTimer)
        relaxTimer = 0
      }
      if (reduce) {
        triggerOpen()
        return
      }
      if (!tear.p.to) tear.dir = Math.random() < 0.5 ? -1 : 1
      startTear()
      // 拖拽顶部保留半撕漏光手感；直接点击时一气呵成完成撕开拆封，避免误以为卡顿
      finishTear(0.24, 1)
    }

    let raf = 0
    let inView = true
    let scrollRectRaf = 0
    const onScrollSyncRect = () => {
      if (scrollRectRaf) return
      scrollRectRaf = requestAnimationFrame(() => {
        scrollRectRaf = 0
        syncStageRect()
      })
    }

    const onStagePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') {
        pointer.in = false
        pointer.touch = true
        return
      }
      pointer.touch = false
      pointer.x = e.clientX
      pointer.y = e.clientY
      pointer.in = true
      if (inView && !raf && state === 'spread' && document.visibilityState === 'visible') {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
    }
    const onStagePointerLeave = () => {
      pointer.in = false
      if (inView && !raf && state === 'spread' && document.visibilityState === 'visible') {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      }
    }
    const onStageClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest('button, a')) return
      if (state !== 'spread') return
      syncStageRect()
      pointer.x = e.clientX
      pointer.y = e.clientY
      const target = aimed()
      if (!target) return
      launchCardsRef.current([target.i], true)
    }

    hit.addEventListener('pointerdown', onHitDown)
    hit.addEventListener('pointermove', onHitMove)
    hit.addEventListener('pointerup', letGo)
    hit.addEventListener('pointercancel', letGo)
    hit.addEventListener('lostpointercapture', letGo)
    hit.addEventListener('click', onHitClick)
    stage.addEventListener('pointermove', onStagePointerMove)
    stage.addEventListener('pointerleave', onStagePointerLeave)
    stage.addEventListener('click', onStageClick)
    const ro = new ResizeObserver(fit)
    ro.observe(stage)
    window.addEventListener('scroll', onScrollSyncRect, { passive: true })

    // 预分配基础弹簧数组避免 60fps GC 抖动；开包后动态生成的 cards 弹簧在步进循环内直接迭代
    const baseSprings = [
      ...Object.values(P),
      tear.p,
      tear.th,
      tear.ph,
      squeeze,
      glow,
      ...ribbons.map((b) => b.g),
    ]

    const frame = (now: number) => {
      raf = 0
      if (!inView || document.visibilityState === 'hidden') return
      raf = requestAnimationFrame(frame)
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      t += dt

      const held = pack.classList.contains('hp-held')
      const tug =
        motion && drag?.moved && !tear.p.to
          ? Math.sign(drag.dy) * 140 * (1 - 1 / (1 + Math.abs(drag.dy) / 140))
          : 0
      squeeze.to = tug ? -Math.abs(tug) / 90 : held && state === 'idle' ? motion : 0

      if (state === 'enter' || state === 'idle') {
        const rect = stageRect
        const hold = drag?.moved ? 0.25 : 1
        const nx = pointer.in ? clamp(((pointer.x - rect.left) / Math.max(1, rect.width)) * 2 - 1, -1, 1) : 0
        const ny = pointer.in ? clamp(((pointer.y - rect.top) / Math.max(1, rect.height)) * 2 - 1, -1, 1) : 0
        P.y.to = Math.sin(t * 1.4) * 7 * motion + tug
        P.ry.to = nx * 20 * hold * motion
        P.rx.to = -ny * 14 * hold * motion - squeeze.x * 6
        P.rz.to = Math.sin(t * 0.9) * 1.6 * motion - (held && tear.p.x > 0 ? tear.dir * tear.p.x * 3 : 0)
      }

      const steps = Math.ceil(dt * 240)
      const h = dt / steps
      for (let i = 0; i < steps; i++) {
        for (let j = 0; j < baseSprings.length; j++) baseSprings[j]!.step(h)
        for (let k = 0; k < cards.length; k++) {
          const cp = cards[k]!.p
          cp.x.step(h)
          cp.y.step(h)
          cp.z.step(h)
          cp.rx.step(h)
          cp.ry.step(h)
          cp.rz.step(h)
          cp.s.step(h)
        }
      }

      if (state === 'idle' && tear.p.x > 0) {
        const p = Math.min(1, tear.p.x)
        const dp = p - tear.last
        tear.last = p
        sfxRef.current?.rip(dp > 0 ? (dp / Math.max(dt, 0.004) / 4) ** 0.6 : 0)
        if (dp > 0 && motion) {
          P.rz.v += rand(-1, 1) * Math.min(dp, 0.02) * 850
          P.y.v += dp * 380
          tear.th.v += dp * 280
          squeeze.v += dp * 18
          for (const b of ribbons) if (b.on) b.g.v += dp * 6
        }
        if (dp > 0 || Math.abs(tear.p.v) > 0.001) clips(p)
        const draft = drag ? 0 : motion * (Math.sin(t * 5.3) + Math.sin(t * 8.7) * 0.5)
        flap.style.transform = `rotateZ(${(tear.th.x + draft) * tear.dir}deg) rotateX(${tear.ph.x + draft * 1.5}deg)`
        if (p > 0.985 && tear.p.to >= 1) triggerOpen()
      }

      glow.to =
        (state === 'idle' && tear.p.x > 0) ||
        ((state === 'open' || state === 'spread') && !reduce && !drained)
          ? 1
          : 0
      if (glow.x > 0.003 || glow.to) {
        rays.style.opacity = glow.x.toFixed(3)
        pourRays()
      }

      if (fly) {
        fly.vy += 2600 * dt
        fly.x += fly.vx * dt
        fly.y += fly.vy * dt
        fly.th += fly.vth * dt
        fly.ph += fly.vph * dt
        flap.style.transform = `translate3d(${fly.x}px,${fly.y}px,0) rotateZ(${fly.th * tear.dir}deg) rotateX(${fly.ph}deg)`
        if (t - openedAt > 1.5) {
          fly = null
          flap.className = 'hp-flap'
        }
      }

      if (state === 'open' && !fall && !reduce && t - openedAt > 0.02) {
        fall = { y: 0, v: (1500 * PH) / 420 }
      }
      if (fall && fall.y < (stageRect.height || 600)) {
        fall.v += 2800 * dt
        fall.y += fall.v * dt
        P.rz.to = tear.dir * 9
      }

      if (pack.style.visibility !== 'hidden') {
        const fy = fall ? fall.y : 0
        pack.style.transform = `translate3d(${P.x.x}px,${P.y.x + fy}px,0) rotateX(${P.rx.x}deg) rotateY(${P.ry.x}deg) rotateZ(${P.rz.x}deg) scale3d(${1 + 0.03 * squeeze.x},${1 - 0.06 * squeeze.x},1)`
        if (!fall && motion) {
          pack.style.setProperty('--gx', clamp(-P.ry.x * 0.12, -1.5, 3).toFixed(2))
        }
        if (fy > (stageRect.height || 600)) pack.style.visibility = 'hidden'
      }

      if (!fall) {
        anchor = { y: P.y.x, rz: P.rz.x, rx: P.rx.x, ry: P.ry.x, sq: squeeze.x }
        flow.style.transform = pack.style.transform
      } else if (Math.abs(anchor.rz) + Math.abs(anchor.rx) + Math.abs(anchor.sq) > 0.01) {
        const k = Math.exp(-dt / 0.05)
        anchor.rz *= k
        anchor.rx *= k
        anchor.ry *= k
        anchor.sq *= k
        flow.style.transform = `translate3d(${P.x.x}px,${anchor.y}px,0) rotateX(${anchor.rx}deg) rotateY(${anchor.ry}deg) rotateZ(${anchor.rz}deg) scale3d(${1 + 0.03 * anchor.sq},${1 - 0.06 * anchor.sq},1)`
      }

      ground.style.transform = `translate3d(${P.x.x}px,${PH / 2 + 24}px,0) scale(${1 - P.y.x / 300})`
      ground.style.opacity = String(
        state === 'enter' || state === 'idle'
          ? clamp(1 - Math.abs(P.x.x) / 300, 0, 1)
          : fall
            ? clamp(1 - fall.y / 160, 0, 1)
            : 0
      )

      if (state === 'open' && !spreadAt && !reduce && cards.every((c) => c.phase === 'shot')) {
        const mouth = P.y.x + (fall ? fall.y : 0) + PH * (Math.max(...jag.map((q) => q[1])) / 100 - 0.5)
        const ch = PW * 1.176
        if (cards.every((c) => c.p.y.x + ch * 0.36 < mouth)) unwind()
      }

      for (const c of cards) if (c.phase === 'orbit') orbit(c)
      const hot = pointer.in ? aimed() : null
      stage.style.cursor = hot ? 'pointer' : ''
      for (const c of cards) {
        if (c.el.dataset.docked === '1') {
          c.hover = false
          continue
        }
        const p = c.p
        const since = t - openedAt
        if (c.phase === 'in' && !reduce && since > c.i * 0.03) {
          c.phase = 'shot'
          p.s.to = 1
          p.y.k = 0
          p.y.c = 1.2
          p.y.v = (-rand(1200, 1380) * PH) / 420
        }
        if (c.phase === 'spread') {
          c.hover = c === hot
          const f = c.f
          const w = t * 0.8 + c.i * 1.9
          const on = c.hover
          // 鼠标离开舞台且展开落地超过 2.5s 后停止空闲正弦晃动，让弹簧收敛并触发 canSleep 零 CPU 休眠
          const sway = pointer.in || t - spreadAt < 2.5 ? motion : 0
          p.x.to = f.x
          p.s.to = f.s
          p.y.to = f.y + (on ? -16 : Math.sin(w * 1.2) * 5 * sway)
          p.z.to = f.z + (on ? 105 : 0)
          p.rz.to = on ? f.rz * 0.3 : f.rz
          p.rx.to = on ? (0.5 - c.hy) * 30 : Math.cos(w * 0.9) * 3.5 * sway
          p.ry.to = on ? (c.hx - 0.5) * 34 : Math.sin(w) * 7 * sway
        }
        const loose = c.phase === 'spread' || c.phase === 'orbit'
        const rx = loose ? p.rx.x - clamp(p.y.v * 0.006, -8, 8) : P.rx.x
        const ry = loose ? p.ry.x + clamp(p.x.v * 0.008, -12, 12) : P.ry.x
        c.el.style.transform = `translate3d(${p.x.x}px,${p.y.x}px,${p.z.x}px) rotateZ(${p.rz.x}deg) rotateX(${rx}deg) rotateY(${ry}deg) scale(${p.s.x})`
        c.el.style.zIndex = c.hover ? '10' : String(c.phase === 'orbit' ? Math.round(p.z.x + 50) : 3 - c.i)
        if (c.phase === 'spread') {
          const a = reduce ? 1 : clamp((t - c.landAt - 0.15) / 0.45, 0, 1)
          const nx = clamp(ry / 24, -1, 1) * a
          const ny = clamp(rx / 24, -1, 1) * a
          c.el.style.setProperty('--px', (50 + nx * 50).toFixed(1))
          c.el.style.setProperty('--py', (50 - ny * 50).toFixed(1))
          c.el.style.setProperty('--hyp', Math.min(1, Math.hypot(nx, ny)).toFixed(3))
        }
      }

      if (state === 'open' && spreadAt && t > spreadAt + (reduce ? 0.1 : ORBIT_DUR + 0.12)) {
        state = 'spread'
        for (const c of cards) {
          if (c.el.dataset.docked !== '1') {
            c.el.tabIndex = 0
          }
        }
        setPhase('opened')
      }

      // Canvas 2D 空气阻力彩屑粒子（无活跃粒子时跳过数组分配与 DOM 尺寸读取）
      if (fxUsed) {
        fxc.setTransform(1, 0, 0, 1, 0, 0)
        fxc.clearRect(0, 0, fx.width, fx.height)
        fxUsed = false
      }
      if (bits.length > 0) {
        const sw = stageRect.width || stage.clientWidth || 860
        const sh = stageRect.height || stage.clientHeight || 580
        const D = fx.width / sw
        const ox = sw / 2
        const oy = sh * 0.5
        const R = Math.PI / 180
        bits = bits.filter((b) => {
        if (b.age === undefined) return true
        b.age += dt
        if (b.age < 0) return true
        if (b.inside) {
          b.ly = (b.ly ?? 0) - ((b.up ?? 1200) * dt * 100) / PH
          b.r = (b.r ?? 0) + (b.spin ?? 0) * dt
          if (b.ly > yAt(b.lx ?? 50)) return true
          const [sx, sy, sz] = onStagePos(b.lx ?? 50, b.ly, b.lz ?? 5)
          b.x = sx
          b.y = sy
          b.z = sz
          b.inside = false
          b.age = 0
          b.r0 = b.r
          b.vx = Math.sin(b.a ?? 0) * (b.sp ?? 900)
          b.vy = -Math.cos(b.a ?? 0) * (b.sp ?? 900)
          b.vz = rand(0, 140)
        }
        b.z = (b.z ?? 0) + (b.vz ?? 0) * dt
        b.vy = (b.vy ?? 0) + 2400 * dt
        b.vx = (b.vx ?? 0) + (Math.sin(b.ph ?? 0) * (b.slip ?? 900) + (b.glide ?? 0)) * dt
        const v = Math.hypot(b.vx, b.vy)
        const f = 1 / (1 + (b.c ?? 0.01) * Math.min(1, 0.06 + b.age / 0.45) * v * dt)
        const turn = 0.35 + v / 800
        b.vx *= f
        b.vy *= f
        b.x = (b.x ?? 0) + b.vx * dt
        b.y = (b.y ?? 0) + b.vy * dt
        b.r = (b.r ?? 0) + (b.spin ?? 0) * turn * dt
        b.ph = (b.ph ?? 0) + 7 * turn * dt
        if (b.y >= sh / 2 + 40) return false
        const p = 1400 / (1400 - b.z)
        const k = D * p * (b.sc ?? 1)
        const cr = Math.cos(b.r * R)
        const sr = Math.sin(b.r * R)
        const cq = Math.cos((b.r - (b.r0 ?? 0)) * 0.7 * R)
        fxc.setTransform(k * cr, k * sr, -k * sr * cq, k * cr * cq, (ox + b.x * p) * D, (oy + b.y * p) * D)
        fxc.fillStyle = b.fill
        fxc.fill(BIT[b.kind])
        fxUsed = true
        return true
      })
      }

      const allCardsSettled = cards.every((c) => {
        if (c.el.dataset.docked === '1') return true
        if (c.phase !== 'spread') return false
        const { x, y, z, rz, rx, ry, s } = c.p
        return (
          Math.abs(x.to - x.x) < 0.08 &&
          Math.abs(x.v) < 0.08 &&
          Math.abs(y.to - y.x) < 0.08 &&
          Math.abs(y.v) < 0.08 &&
          Math.abs(z.to - z.x) < 0.08 &&
          Math.abs(z.v) < 0.08 &&
          Math.abs(rz.to - rz.x) < 0.08 &&
          Math.abs(rx.to - rx.x) < 0.08 &&
          Math.abs(ry.to - ry.x) < 0.08 &&
          Math.abs(s.to - s.x) < 0.01
        )
      })
      const canSleep =
        (state === 'spread' &&
          !pointer.in &&
          (drained || reduce || t - spreadAt >= 2.5) &&
          allCardsSettled &&
          !fxUsed &&
          !drag &&
          !fly &&
          glow.x < 0.005 &&
          (!fall || fall.y >= (stageRect.height || 600)))
      if (canSleep && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }

    const visObs = new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting)
      if (inView && !raf && document.visibilityState === 'visible') {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      } else if (!inView && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    })
    visObs.observe(stage)
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && inView && !raf) {
        last = performance.now()
        raf = requestAnimationFrame(frame)
      } else if (document.visibilityState === 'hidden' && raf) {
        cancelAnimationFrame(raf)
        raf = 0
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    raf = requestAnimationFrame(frame)

    return () => {
      stage.style.cursor = ''
      window.clearTimeout(settleTimer)
      window.clearTimeout(wasDragResetTimer)
      window.clearTimeout(relaxTimer)
      cancelAnimationFrame(raf)
      if (scrollRectRaf) cancelAnimationFrame(scrollRectRaf)
      visObs.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
      ro.disconnect()
      window.removeEventListener('scroll', onScrollSyncRect)
      hit.removeEventListener('pointerdown', onHitDown)
      hit.removeEventListener('pointermove', onHitMove)
      hit.removeEventListener('pointerup', letGo)
      hit.removeEventListener('pointercancel', letGo)
      hit.removeEventListener('lostpointercapture', letGo)
      hit.removeEventListener('click', onHitClick)
      stage.removeEventListener('pointermove', onStagePointerMove)
      stage.removeEventListener('pointerleave', onStagePointerLeave)
      stage.removeEventListener('click', onStageClick)
      sfxRef.current?.rip(0)
      scene.querySelectorAll('.hp-card').forEach((n) => n.remove())
    }
  }, [packSeed])

  return (
    <div
      ref={stageRef}
      data-phase={phase}
      className={cn(
        'hp-stage relative flex w-full flex-col items-center justify-between overflow-hidden px-4 py-4 sm:px-6 sm:py-5',
        variant === 'inline'
          ? 'min-h-0 flex-1 text-foreground'
          : 'min-h-[560px] text-foreground sm:min-h-[600px]',
        className
      )}
    >
      {/* 舞台中心聚光灯与精密表盘刻度圆环装饰 */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
        <div className="size-[min(76vw,540px)] rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.68)_0%,rgba(255,255,255,0)_72%)] dark:bg-[radial-gradient(circle,rgba(255,255,255,0.06)_0%,rgba(255,255,255,0)_72%)]" />
        <div className="absolute size-[min(64vw,430px)] rounded-full border border-dashed border-black/[0.08] dark:border-white/[0.08]" />
        <div className="absolute size-[min(78vw,530px)] rounded-full border border-black/[0.04] dark:border-white/[0.04]" />
      </div>

      {/* 顶部导视与实时抽卡结果标签（开包前后动态切换） */}
      <div
        className={cn(
          'pointer-events-none relative z-30 flex w-full flex-col items-center gap-1.5 pt-1 text-center',
          variant === 'modal' ? 'px-24 sm:px-28' : 'px-14'
        )}
      >
        <AnimatePresence mode="wait">
          {phase === 'sealed' ? (
            <motion.div
              key="sealed-header"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
              className="flex flex-col items-center gap-1.5"
            >
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/85 px-3 py-0.5 text-xs font-semibold whitespace-nowrap text-foreground/85 backdrop-blur-md">
                <span className="size-1.5 shrink-0 rounded-full bg-[#D9381E]" />
                <span>
                  盲盒抽卡 ·{' '}
                  <span className="font-mono tabular-nums">
                    {totalCount.toLocaleString('zh-CN')}
                  </span>{' '}
                  张参考素材
                </span>
              </span>
              <p className="max-w-[300px] text-balance text-xs leading-relaxed text-muted-foreground sm:max-w-none sm:text-sm">
                沿顶部铝箔横向划开，或轻点直接拆封随机灵感卡包
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="opened-header"
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
              className="pointer-events-auto flex flex-col items-center gap-1.5"
            >
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                {cardSpecs.map((spec, idx) => {
                  const isLocked = Boolean(lockedSlots[spec.slotKey])
                  const displayTitle = slotTitleOverrides?.[spec.slotKey] || spec.title
                  const chipDelay = prefersReduced ? 0 : idx === 0 ? 0 : idx === 1 ? 0.036 : 0.064
                  return (
                    <motion.button
                      key={spec.slotKey}
                      type="button"
                      title={`点击单独加入${spec.kindLabel}：${displayTitle}`}
                      initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 4 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      transition={{ duration: 0.22, delay: chipDelay, ease: MOTION_EASE_OUT }}
                      onClick={() => {
                        if (isLocked) return
                        launchCardsToDock([idx], true)
                      }}
                      disabled={isLocked}
                      className={cn(
                        'inline-flex max-w-[14rem] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium shadow-2xs backdrop-blur-md transition-[transform,scale,translate,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-95 disabled:cursor-default',
                        isLocked
                          ? 'border-[#151412] bg-[#151412] text-white dark:border-[#E5A918]/50 dark:bg-[#2A2722] dark:text-[#F5C443]'
                          : 'cursor-pointer border-border bg-card/85 text-foreground hover:bg-card'
                      )}
                    >
                      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: spec.dotColor }} />
                      <span className={cn('shrink-0', isLocked ? 'opacity-80' : 'text-muted-foreground')}>
                        {spec.kindLabel}
                      </span>
                      <span className="truncate font-semibold">{displayTitle}</span>
                      {isLocked && <CheckIcon className="size-3 shrink-0" />}
                    </motion.button>
                  )
                })}
              </div>
              {!(lockedSlots.portrait && lockedSlots.costume && lockedSlots.pose) && (
                <p className="text-xs text-muted-foreground">
                  轻点单张卡牌可单独加入，或点击下方「全部加入参考组合」
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 右上角静音与关闭按钮 */}
      <div className="absolute top-4 right-4 z-40 flex items-center gap-2 sm:right-6">
        <button
          type="button"
          aria-label={muted ? '开启音效' : '静音'}
          aria-pressed={muted}
          onClick={onToggleMute}
          className="flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-card/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-card active:scale-95"
        >
          {muted ? <VolumeXIcon className="size-4" /> : <Volume2Icon className="size-4" />}
        </button>
        {variant === 'modal' && onClose && (
          <button
            type="button"
            aria-label="关闭抽卡舞台"
            onClick={onClose}
            className="flex size-9 cursor-pointer items-center justify-center rounded-full border border-border bg-card/85 text-foreground backdrop-blur-md transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-card active:scale-95"
          >
            <XIcon className="size-4" />
          </button>
        )}
      </div>

      {/* 物理盲盒与连续一体的 3D 出卡舞台 */}
      <div ref={groundRef} className="hp-ground" aria-hidden="true" />

      <div ref={sceneRef} className="hp-scene">
        <div ref={flowRef} className="hp-flow" aria-hidden="true">
          <svg ref={raysRef} className="hp-rays" viewBox="0 0 100 76" />
        </div>

        <div ref={packRef} className="hp-pack">
          <div ref={frontSkinRef} className="hp-skin hp-front" aria-hidden="true">
            <span className="hp-tear-tag">沿此撕开 ⟶</span>
            <span className="hp-lips">
              <i ref={bodyLipRef} className="hp-lip" />
            </span>
            <b className="hp-mark">CAST</b>
            <span className="hp-series">CASTDECK</span>
            <div className="hp-orb">
              <div className="hp-orb-core">
                <span className="hp-orb-rest">
                  <b>✦</b>
                  <small>三合一</small>
                </span>
                <span className="hp-orb-ouch">
                  <b>✦</b>
                  <small>开启</small>
                </span>
              </div>
            </div>
            <span className="hp-foot hp-l">参考盲盒</span>
            <span className="hp-foot hp-r">3 张参考卡</span>
          </div>

          <div ref={backSkinRef} className="hp-skin hp-back" aria-hidden="true">
            <i className="hp-fin" />
            <b className="hp-mark hp-sm">CASTDECK</b>
            <p className="hp-blurb">
              CASTDECK 灵感盲盒
              <br />
              3 张随机视觉参考
            </p>
          </div>

          <div ref={flapRef} className="hp-flap" aria-hidden="true" />
          <button
            ref={hitRef}
            type="button"
            className="hp-hit"
            aria-label="沿顶部横向拖动撕开卡包，或直接点击开包"
          />
        </div>
      </div>

      <canvas ref={fxCanvasRef} className="hp-fx" aria-hidden="true" />

      <AnimatePresence>
        {phase === 'opened' && lockedSlots.portrait && lockedSlots.costume && lockedSlots.pose && (
          <motion.div
            key="all-docked-badge"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
            transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
            className="pointer-events-none absolute inset-0 z-[35] flex items-center justify-center px-4"
          >
            <div className="pointer-events-auto flex w-full max-w-md flex-col items-center gap-3 rounded-3xl border border-border bg-card/90 px-5 py-4 text-center shadow-lg backdrop-blur-md sm:px-6 sm:py-5">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-7 items-center justify-center rounded-full bg-[#19857B]/15 text-[#116E65] dark:text-[#4FD1C5]">
                  <CheckIcon className="size-4 stroke-[2.5]" />
                </span>
                <span className="text-sm font-bold text-foreground">本包 3 张参考卡已加入参考组合</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {variant === 'inline'
                  ? '点击下方卡片可单独换新，或在下方参考组合栏直接去创作台'
                  : '点击下方卡片即可单独换新，实时预览当前组合'}
              </p>

              {/* 紧凑 3 卡预览缩略图 + 一键单换 */}
              <div className="grid w-full grid-cols-3 gap-2 sm:gap-3">
                {(
                  [
                    { slot: 'portrait', label: '换人像', kind: '人像', dot: '#E5A918' },
                    { slot: 'costume', label: '换服装', kind: '服装', dot: '#19857B' },
                    { slot: 'pose', label: '换姿势', kind: '姿势', dot: '#D9381E' },
                  ] as const
                ).map((item) => {
                  const fallbackSpec = cardSpecs.find((s) => s.slotKey === item.slot)
                  const live = recipeSlots?.[item.slot]
                  const thumbImg = live?.img || fallbackSpec?.img || ''
                  const thumbTitle =
                    live?.title || slotTitleOverrides?.[item.slot] || fallbackSpec?.title || item.kind
                  const isContain = live
                    ? Boolean(live.contain)
                    : Boolean(fallbackSpec && 'contain' in fallbackSpec && fallbackSpec.contain)
                  return onRerollSlot ? (
                    <button
                      key={item.slot}
                      type="button"
                      onClick={() => onRerollSlot(item.slot)}
                      className="group/card flex min-w-0 cursor-pointer flex-col items-center gap-1.5 rounded-2xl p-1 transition-transform duration-150 ease-[var(--ease-out)] hover:-translate-y-0.5 active:scale-[0.97]"
                    >
                      <div className="relative aspect-[3/4] w-full max-w-[92px] overflow-hidden rounded-xl bg-muted shadow-xs ring-1 ring-transparent transition-[box-shadow,border-color] group-hover/card:ring-[#E5A918]/75">
                        {thumbImg && (
                          <img
                            src={thumbImg}
                            alt={thumbTitle}
                            className={cn(
                              'size-full',
                              isContain
                                ? 'bg-[#e6e4de] object-contain p-1 dark:bg-[#1d1c19]'
                                : 'object-cover object-top'
                            )}
                          />
                        )}
                      </div>
                      <div className="flex w-full max-w-[92px] items-center justify-center gap-1 text-xs">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.dot }}
                        />
                        <span className="truncate font-medium text-foreground">{thumbTitle}</span>
                      </div>
                      <span className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-secondary/75 px-2.5 text-xs font-semibold text-foreground transition-colors group-hover/card:border-[#E5A918]/65 group-hover/card:bg-secondary">
                        <DicesIcon className="size-3 text-[#D9381E]" />
                        <span>{item.label}</span>
                      </span>
                    </button>
                  ) : (
                    <div key={item.slot} className="flex min-w-0 flex-col items-center gap-1.5 p-1">
                      <div className="relative aspect-[3/4] w-full max-w-[92px] overflow-hidden rounded-xl bg-muted shadow-xs">
                        {thumbImg && (
                          <img
                            src={thumbImg}
                            alt={thumbTitle}
                            className={cn(
                              'size-full',
                              isContain
                                ? 'bg-[#e6e4de] object-contain p-1 dark:bg-[#1d1c19]'
                                : 'object-cover object-top'
                            )}
                          />
                        )}
                      </div>
                      <div className="flex w-full max-w-[92px] items-center justify-center gap-1 text-xs">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.dot }}
                        />
                        <span className="truncate font-medium text-foreground">{thumbTitle}</span>
                      </div>
                    </div>
                  )
                })}
              </div>

              {variant === 'inline' ? (
                <button
                  type="button"
                  onClick={onRedraw}
                  className="mt-0.5 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-5 text-xs font-bold text-background shadow-sm transition-[transform,scale,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97] dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:hover:bg-[#E5A918]/30"
                >
                  <DicesIcon className="size-3.5" />
                  <span>再来一包</span>
                </button>
              ) : (
                onGoToStudio && (
                  <button
                    type="button"
                    onClick={onGoToStudio}
                    className="skin-accent-btn mt-0.5 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 px-5 text-xs font-bold text-white"
                  >
                    <SparklesIcon className="size-3.5" />
                    <span>去创作台生成</span>
                  </button>
                )
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 底部操作栏 */}
      <div className="relative z-30 flex min-h-11 flex-wrap items-center justify-center gap-3 pb-1">
        <AnimatePresence>
          {(phase === 'opened' || phase === 'flying') &&
            !(
              variant === 'inline' &&
              phase === 'opened' &&
              lockedSlots.portrait &&
              lockedSlots.costume &&
              lockedSlots.pose
            ) && (
            <motion.div
              initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.94 }}
              transition={{ duration: 0.24, ease: MOTION_EASE_OUT }}
              className="flex flex-wrap items-center justify-center gap-3"
            >
              <button
                type="button"
                onClick={onRedraw}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-5 text-xs font-semibold text-foreground shadow-sm transition-[transform,scale,translate,background-color] duration-150 ease-[var(--ease-out)] hover:bg-secondary active:scale-[0.97]"
              >
                <DicesIcon className="size-3.5" />
                <span>再抽一包</span>
              </button>

              {!(lockedSlots.portrait && lockedSlots.costume && lockedSlots.pose) && (
                <button
                  type="button"
                  onClick={handleSynthesizeClick}
                  className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-foreground px-6 text-xs font-semibold text-background shadow-md transition-[transform,scale,translate,opacity,background-color] duration-150 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:opacity-90 active:scale-[0.97] dark:border dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:hover:bg-[#E5A918]/30"
                >
                  <LayersIcon className="size-3.5" />
                  <span>全部加入参考组合</span>
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 飞入底部 RecipeDock 槽位的跨层飞行克隆层 */}
      {flyingClones.length > 0 &&
        createPortal(
          <div ref={flyLayerRef} className="pointer-events-none fixed inset-0 z-50 overflow-hidden" aria-hidden="true">
            {flyingClones.map((c, idx) => (
              <div
                key={c.key}
                data-fly-idx={idx}
                style={{
                  position: 'fixed',
                  left: c.from.left,
                  top: c.from.top,
                  width: c.from.width,
                  height: c.from.height,
                  borderRadius: `${Math.round(c.from.width * 0.072)}px`,
                  overflow: 'hidden',
                  boxShadow: '0 20px 38px -12px rgba(15, 15, 25, 0.45)',
                  willChange: 'transform, opacity',
                }}
              >
                <img
                  src={c.img}
                  alt={c.alt}
                  className={cn('block size-full', c.contain ? 'bg-[#e6e4de] object-contain' : 'object-cover')}
                  style={c.contain ? undefined : { objectPosition: '50% 15%' }}
                />
              </div>
            ))}
          </div>,
          document.body
        )}
    </div>
  )
}
