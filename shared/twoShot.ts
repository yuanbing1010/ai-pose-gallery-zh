import type { GenerationAspectRatio } from './studio'

export type CastSeatId = 'A' | 'B' | 'C' | 'D'
export const CAST_SEAT_ORDER: readonly CastSeatId[] = ['A', 'B', 'C', 'D'] as const

export type TwoShotLayoutId = 'single' | 'split' | 'triptych' | 'photobooth'
export type TwoShotAspectRatioId = '9:16' | '3:4' | '1:1' | '4:3' | '16:9'
export type TwoShotStyleModeId = 'preserve' | 'realistic' | 'anime'

export const TWO_SHOT_LAYOUTS: ReadonlyArray<{
  id: TwoShotLayoutId
  label: string
  hint: string
}> = [
  { id: 'single', label: '单张合影', hint: '单幅完整画面' },
  { id: 'split', label: '分屏同框', hint: '每人一格隔空呼应' },
  { id: 'triptych', label: '三格电影', hint: '三格宽屏上下拼图' },
  { id: 'photobooth', label: '四格连拍', hint: '2×2 大头贴四连拍' },
] as const

export const TWO_SHOT_ASPECT_RATIOS: ReadonlyArray<{
  id: TwoShotAspectRatioId
  label: string
  ratioValue: number
}> = [
  { id: '9:16', label: '9:16', ratioValue: 9 / 16 },
  { id: '3:4', label: '3:4', ratioValue: 3 / 4 },
  { id: '1:1', label: '1:1', ratioValue: 1 },
  { id: '4:3', label: '4:3', ratioValue: 4 / 3 },
  { id: '16:9', label: '16:9', ratioValue: 16 / 9 },
] as const

export const TWO_SHOT_STYLE_MODES: ReadonlyArray<{
  id: TwoShotStyleModeId
  label: string
  promptEn: string
}> = [
  {
    id: 'preserve',
    label: '保持原画风',
    promptEn:
      'Strictly preserve each reference character’s original rendering medium and art style; if real-world and illustrated/anime characters appear together, blend them seamlessly with shared ambient light bounce, contact shadows, and optical depth of field',
  },
  {
    id: 'realistic',
    label: '统一写实',
    promptEn:
      'Render all characters in cohesive photorealistic cinematic photography with natural skin texture, film grain, and optical lens depth of field',
  },
  {
    id: 'anime',
    label: '统一二次元',
    promptEn:
      'Render all characters in cohesive high-craft Japanese anime feature-film illustration style with refined lineart and luminous cel-painted lighting',
  },
] as const

export interface TwoShotCompileParams {
  castCount: number
  layout: TwoShotLayoutId
  aspectRatio: TwoShotAspectRatioId
  styleMode: TwoShotStyleModeId
  hasCompositionRef?: boolean
  hasSceneRef?: boolean
  storyPrompt?: string
}

export function pickClosestTwoShotAspectRatio(width: number, height: number): TwoShotAspectRatioId {
  if (!width || !height || width <= 0 || height <= 0) return '3:4'
  const target = width / height
  let best: TwoShotAspectRatioId = '3:4'
  let minDiff = Number.POSITIVE_INFINITY
  for (const item of TWO_SHOT_ASPECT_RATIOS) {
    const diff = Math.abs(Math.log(target / item.ratioValue))
    if (diff < minDiff) {
      minDiff = diff
      best = item.id
    }
  }
  return best
}

function getSeatOrderLabel(index: number, total: number): string {
  if (total === 2) return index === 0 ? 'left side' : 'right side'
  if (total === 3) return index === 0 ? 'left' : index === 1 ? 'center' : 'right'
  return ['far-left', 'center-left', 'center-right', 'far-right'][index] ?? 'center'
}

export function compileTwoShotDirective(params: TwoShotCompileParams): string {
  const count = Math.max(2, Math.min(4, Math.round(params.castCount || 2)))
  const seats = CAST_SEAT_ORDER.slice(0, count)
  const layout: TwoShotLayoutId =
    params.layout === 'photobooth' || params.layout === 'triptych' || params.layout === 'split'
      ? params.layout
      : 'single'
  const style =
    TWO_SHOT_STYLE_MODES.find((s) => s.id === params.styleMode) ?? TWO_SHOT_STYLE_MODES[0]!
  const countWord = count === 2 ? 'EXACTLY TWO' : count === 3 ? 'EXACTLY THREE' : 'EXACTLY FOUR'

  const parts: string[] = []

  if (layout === 'photobooth') {
    parts.push(
      `A stylish 2x2 four-panel photo booth strip (4-cut photo collage) featuring ${countWord} characters consistently across all 4 frames, with crisp thin clean white dividers between the 4 panels and different lively candid expressions and poses in each frame.`
    )
  } else if (layout === 'triptych') {
    parts.push(
      `A vertical 3:4 cinematic 3-panel triptych film strip composed of 3 stacked horizontal widescreen movie frames separated by thin crisp black dividers, telling a cohesive continuous visual story featuring ${countWord} characters consistently across all 3 frames.`
    )
  } else if (layout === 'split') {
    const isTall = params.aspectRatio === '9:16'
    const splitArrangement =
      count === 2
        ? isTall
          ? '2 stacked horizontal panels (top panel and bottom panel)'
          : '2 side-by-side panels (left panel and right panel)'
        : count === 3
          ? isTall
            ? '3 stacked horizontal panels from top to bottom'
            : '3 vertical side-by-side panels from left to right'
          : isTall
            ? '4 stacked horizontal panels from top to bottom'
            : params.aspectRatio === '16:9' || params.aspectRatio === '4:3'
              ? '4 vertical side-by-side panels from left to right'
              : 'a crisp 2x2 four-panel grid (top-left, top-right, bottom-left, bottom-right)'
    parts.push(
      `A crisp cinematic split-screen composition divided by ultra-thin clean frame borders into ${splitArrangement}, giving each of the ${countWord} characters their own dedicated individual panel with strong visual and emotional echo across the split.`
    )
  } else {
    parts.push(
      `Single cohesive multi-character image featuring ${countWord} characters together in the exact same unified physical space and lighting.`
    )
  }

  parts.push('[Strict Character Identity & Separation]:')
  seats.forEach((seat, idx) => {
    const tag = `<IMAGE_${idx}>`
    const placement =
      layout === 'split'
        ? `dedicated Panel ${idx + 1} ONLY (sole subject in Panel ${idx + 1})`
        : layout !== 'single' || params.hasCompositionRef
          ? `seat ${seat}`
          : `${getSeatOrderLabel(idx, count)} (seat ${seat})`
    parts.push(
      `- Character ${seat} (${tag}, ${placement}): Strictly preserve exact facial features, hairstyle, hair color, and eye color from ${tag}; keep original outfit from ${tag} unless [Scene Action & Direction] explicitly requests new outfits.`
    )
  })
  parts.push(
    '- NEVER swap faces, NEVER blend hairstyles, NEVER transfer outfits between characters, and NEVER add extra foreground people.'
  )

  let nextRefIdx = count
  if (layout === 'single' && params.hasCompositionRef) {
    const compTag = `<IMAGE_${nextRefIdx}>`
    const castTags = seats.map((_, idx) => `<IMAGE_${idx}>`).join(', ')
    parts.push(
      `[Composition & Pose Reference (${compTag})]: Strictly replicate the camera angle, framing, body postures, and interpersonal spacing of ${compTag}, mapping Characters ${seats.join(', ')} (from ${castTags}) onto the subjects in natural left-to-right order while strictly preserving each character’s own face, hair, and styling.`
    )
    nextRefIdx += 1
  }

  if (layout !== 'photobooth' && params.hasSceneRef) {
    const sceneTag = `<IMAGE_${nextRefIdx}>`
    parts.push(
      `[Environment Reference (${sceneTag})]: Place the characters naturally inside the location, perspective, color palette, and ambient lighting of ${sceneTag} with grounded contact shadows (use only the environment and lighting from ${sceneTag}; ignore any people previously appearing in ${sceneTag}).`
    )
  }

  const story = (params.storyPrompt ?? '').replace(/\r\n?/g, '\n').trim().slice(0, 320)
  if (story) {
    parts.push(`[Scene Action & Direction]: ${story}`)
  } else if (layout === 'photobooth') {
    parts.push(
      '[Scene Action & Direction]: Four varied candid photo-booth moments — warm smile waving, playful head tilt, lively peace-sign/wink pose, and leaning close together laughing.'
    )
  } else if (layout === 'triptych') {
    parts.push(
      '[Scene Action & Direction]: Three continuous cinematic beats from top to bottom — Frame 1: wider atmospheric establishing moment; Frame 2: closer interactive beat with eye contact or expressive reaction; Frame 3: warm memorable closing moment standing or leaning close together.'
    )
  } else if (layout === 'split') {
    parts.push(
      '[Scene Action & Direction]: Parallel split-screen storytelling where each character occupies their own atmospheric panel with mirrored framing, complementary lighting, and unspoken emotional connection across the divider.'
    )
  } else {
    parts.push(
      '[Scene Action & Direction]: Natural cohesive interaction with relaxed authentic posture, harmonious eye-lines, and expressive chemistry.'
    )
  }

  parts.push(`[Visual Style]: ${style.promptEn}.`)
  parts.push(
    layout === 'single'
      ? 'Unified key-light and rim-light direction, shared ambient bounce and cast shadows between characters (no pasted cutout look), natural skin tones, accurate anatomy and hands, no split-screen divider, no collage border. Render subtitles, titles, or dialogue typography cleanly only when explicitly requested in [Scene Action & Direction]; otherwise keep the image free of added text, watermarks, or logos.'
      : layout === 'split'
        ? 'Cohesive color grading and editorial framing across all panels, natural skin tones, accurate anatomy and hands. Render subtitles, titles, or dialogue typography cleanly only when explicitly requested in [Scene Action & Direction]; otherwise keep the image free of added text, watermarks, or logos.'
        : 'Unified key-light and ambient lighting across characters in every frame (no pasted cutout look), natural skin tones, accurate anatomy and hands. Render subtitles, titles, or dialogue typography cleanly only when explicitly requested in [Scene Action & Direction]; otherwise keep the image free of added text, watermarks, or logos.'
  )

  return parts.join('\n')
}

export function buildTwoShotSummary(params: {
  castCount: number
  layout: TwoShotLayoutId
  aspectRatio: GenerationAspectRatio
  hasCompositionRef?: boolean
  hasSceneRef?: boolean
}): string {
  const count = Math.max(2, Math.min(4, params.castCount || 2))
  const prefix = count === 2 ? '双人合影' : `${count}人合影`
  if (params.layout === 'photobooth') return `${prefix} · 四格连拍`
  if (params.layout === 'triptych') {
    return [prefix, '三格电影', params.hasSceneRef ? '场景参考' : ''].filter(Boolean).join(' · ')
  }
  if (params.layout === 'split') {
    return [prefix, '分屏同框', params.aspectRatio, params.hasSceneRef ? '场景参考' : '']
      .filter(Boolean)
      .join(' · ')
  }
  const extras = [
    params.hasCompositionRef ? '构图参考' : '',
    params.hasSceneRef ? '场景参考' : '',
  ].filter(Boolean)
  return [prefix, params.aspectRatio, ...extras].join(' · ')
}
