/**
 * 拟物机械微音效合成引擎（纯 Web Audio API，零外部音频依赖）
 * 所有音效严格遵循工作台静音状态 `getStudioMuted()`。
 */
import { getStudioMuted } from '@/lib/studioMuteState'

let sharedCtx: AudioContext | null = null

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined' || getStudioMuted()) return null
  // 管理后台一律静音，避免常规表单与表格操作产生多余机械点击音
  if (window.location.pathname.startsWith('/admin')) return null
  try {
    if (!sharedCtx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AC) return null
      sharedCtx = new AC({ latencyHint: 'interactive' })
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume()
    }
    return sharedCtx
  } catch {
    return null
  }
}

function createNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds))
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1
  }
  return buf
}

/** 常规开关与筛选切换保持安静（保留导出兼容，仅在显式仪式场景传入 force 才发声） */
export function playMechanicalSwitch(pitch = 1, force = false): void {
  if (!force) return
  const ctx = getCtx()
  if (!ctx) return
  const now = ctx.currentTime

  // 低频机械腔体敲击
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(220 * pitch, now)
  osc.frequency.exponentialRampToValueAtTime(68 * pitch, now + 0.036)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(0.16, now + 0.003)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042)
  osc.connect(gain).connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.05)

  // 高频弹簧金属触点瞬态
  const noise = ctx.createBufferSource()
  noise.buffer = createNoiseBuffer(ctx, 0.03)
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = 3400 * pitch
  filter.Q.value = 2.4
  const nGain = ctx.createGain()
  nGain.gain.setValueAtTime(0.0001, now)
  nGain.gain.exponentialRampToValueAtTime(0.12, now + 0.002)
  nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025)
  noise.connect(filter).connect(nGain).connect(ctx.destination)
  noise.start(now)
  noise.stop(now + 0.03)
}

/** 徕卡金属叶片快门「咔嚓 KA-CHAK」两段声 */
export function playCameraShutter(): void {
  const ctx = getCtx()
  if (!ctx) return
  const now = ctx.currentTime

  const triggerBlade = (offset: number, freq: number, gainPeak: number) => {
    const t = now + offset
    const noise = ctx.createBufferSource()
    noise.buffer = createNoiseBuffer(ctx, 0.06)
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.setValueAtTime(freq, t)
    bp.frequency.exponentialRampToValueAtTime(freq * 0.45, t + 0.05)
    bp.Q.value = 1.6
    const g = ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(gainPeak, t + 0.003)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.055)
    noise.connect(bp).connect(g).connect(ctx.destination)
    noise.start(t)
    noise.stop(t + 0.06)

    const thump = ctx.createOscillator()
    const tg = ctx.createGain()
    thump.type = 'sine'
    thump.frequency.setValueAtTime(160, t)
    thump.frequency.exponentialRampToValueAtTime(48, t + 0.045)
    tg.gain.setValueAtTime(0.0001, t)
    tg.gain.exponentialRampToValueAtTime(gainPeak * 0.85, t + 0.004)
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.05)
    thump.connect(tg).connect(ctx.destination)
    thump.start(t)
    thump.stop(t + 0.055)
  }

  // 快门闭合 + 快门复位
  triggerBlade(0, 3200, 0.22)
  triggerBlade(0.09, 2400, 0.17)
}

/** 朱砂印章落印 / 卡片锁槽「咚哒」温润触感声 */
export function playInkStamp(): void {
  const ctx = getCtx()
  if (!ctx) return
  const now = ctx.currentTime

  // 温润木质印章落纸低频冲击
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(195, now)
  osc.frequency.exponentialRampToValueAtTime(62, now + 0.055)
  g.gain.setValueAtTime(0.0001, now)
  g.gain.exponentialRampToValueAtTime(0.22, now + 0.004)
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.07)
  osc.connect(g).connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.075)

  // 尾段轻盈金箔高音回响
  const chime = ctx.createOscillator()
  const cg = ctx.createGain()
  chime.type = 'triangle'
  chime.frequency.setValueAtTime(1046.5, now + 0.015)
  cg.gain.setValueAtTime(0.0001, now + 0.015)
  cg.gain.exponentialRampToValueAtTime(0.045, now + 0.022)
  cg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14)
  chime.connect(cg).connect(ctx.destination)
  chime.start(now + 0.015)
  chime.stop(now + 0.15)
}

/** 黄铜刻度环阻尼「嗒」声（仅显式仪器如放大镜调倍率传入 force=true 时发声，普通点击静音） */
export function playBrassDialTick(force = false): void {
  if (!force) return
  const ctx = getCtx()
  if (!ctx) return
  const now = ctx.currentTime

  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(1180, now)
  osc.frequency.exponentialRampToValueAtTime(340, now + 0.018)
  g.gain.setValueAtTime(0.0001, now)
  g.gain.exponentialRampToValueAtTime(0.07, now + 0.002)
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.02)
  osc.connect(g).connect(ctx.destination)
  osc.start(now)
  osc.stop(now + 0.024)
}

/** 键盘输入不再产生打字机噪声（保留空函数兼容现有调用方） */
export function playTypewriterKey(_variation = 0): void {
  // 高频输入静音
}
