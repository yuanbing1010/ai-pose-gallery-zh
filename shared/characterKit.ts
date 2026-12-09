import type { GenerationAspectRatio } from './studio'
import {
  compileTwoShotDirective,
  type TwoShotAspectRatioId,
  type TwoShotLayoutId,
  type TwoShotStyleModeId,
} from './twoShot'

export type CharacterKitMode = 'turnaround' | 'stickers'

/* ============================================================================
 * 1. 角色设定图：视图骨架 × 站姿规范 × 原子化附带特写 + 磁吸拖拽蓝图 + 行业一键套组
 * ============================================================================ */

export type SheetLayoutId =
  | 'front-back'
  | 'three-view'
  | 'four-view-lr'
  | 'four-view-34'
  | 'hero-front-back'
  | 'bust-three-view'
export type SheetPoseSpecId = 'natural' | 'a-pose' | 't-pose'
export type SheetAddonId =
  | 'expressions'
  | 'body-details'
  | 'outfit-props'
  | 'action-poses'
  | 'chibi'

export type SheetBlueprintBlockKind = 'main-views' | SheetAddonId

export interface SheetBlueprintBlock {
  id: SheetBlueprintBlockKind
  /** 归一化百分比坐标 (0..100) */
  x: number
  y: number
  w: number
  h: number
}

export interface SheetLayoutSpec {
  id: SheetLayoutId
  label: string
  subtitle: string
  aspectRatio: GenerationAspectRatio
  figureCount: number
  /** 是否支持全身站姿规范（半身/头像视图不涉及 A-Pose / T-Pose） */
  supportsPoseSpec: boolean
  /** 仅针对部分骨架的站姿生效范围说明 */
  poseNote?: string
  /** 是否为半身/胸像构图（不生成下半身） */
  isBust?: boolean
  highDensity?: boolean
  promptCore: string
}

export interface SheetPoseSpec {
  id: SheetPoseSpecId
  label: string
  hint: string
  promptDirective: string
}

export type SheetAspectRatioId = '16:9' | '4:3' | '3:4'

export const SHEET_ASPECT_RATIOS: ReadonlyArray<{
  id: SheetAspectRatioId
  label: string
  guideWidth: number
  guideHeight: number
}> = [
  { id: '16:9', label: '16:9', guideWidth: 1024, guideHeight: 576 },
  { id: '4:3', label: '4:3', guideWidth: 1024, guideHeight: 768 },
  { id: '3:4', label: '3:4', guideWidth: 768, guideHeight: 1024 },
]

export interface SheetAddonSubOption {
  id: string
  label: string
  promptEn: string
  defaultSelected?: boolean
  /** 仅全身视图适用（半身/胸像视图下置灰并在提示词中剔除） */
  fullBodyOnly?: boolean
}

export interface SheetAddonSpec {
  id: SheetAddonId
  label: string
  shortLabel: string
  enZoneTitle: string
  hint: string
  accentHex: string
  subSectionTitle: string
  /** 仅全身视图适用（半身/胸像视图下置灰并在提示词中剔除） */
  fullBodyOnly?: boolean
  defaultOptionIds: readonly string[]
  subOptions: readonly SheetAddonSubOption[]
  promptPrefix: string
  promptSuffix: string
}

export interface SheetAddonSelection {
  optionIds: string[]
}

export type SheetAddonSelectionsMap = Record<SheetAddonId, SheetAddonSelection>

export type BlueprintArrangement = 'left-main' | 'right-main' | 'top-main' | 'bottom-main'

export interface SheetBlueprintPreset {
  id: string
  label: string
  summary: string
  layoutId: SheetLayoutId
  poseSpecId: SheetPoseSpecId
  arrangement: BlueprintArrangement
  addonIds: readonly SheetAddonId[]
  addonOptionOverrides?: Partial<Record<SheetAddonId, readonly string[]>>
}

export const SHEET_LAYOUTS: readonly SheetLayoutSpec[] = [
  {
    id: 'front-back',
    label: '正背双视图',
    subtitle: '正 · 背',
    aspectRatio: '16:9',
    figureCount: 2,
    supportsPoseSpec: true,
    promptCore:
      '2 large full-body standing turnaround views evenly spaced side-by-side: front view and back view, with strict horizontal alignment of head, shoulders, waist, knees, and feet',
  },
  {
    id: 'three-view',
    label: '标准三视图',
    subtitle: '正 · 侧 · 背',
    aspectRatio: '16:9',
    figureCount: 3,
    supportsPoseSpec: true,
    promptCore:
      '3 full-body standing turnaround views evenly spaced side-by-side: front view, 90-degree side profile view, and back view, with strict horizontal alignment of head, shoulders, waist, knees, and feet',
  },
  {
    id: 'four-view-lr',
    label: '四面全视图',
    subtitle: '正 · 左 · 右 · 背',
    aspectRatio: '16:9',
    figureCount: 4,
    supportsPoseSpec: true,
    highDensity: true,
    promptCore:
      '4 full-body standing turnaround views evenly spaced side-by-side: front view, left 90-degree side profile view, right 90-degree side profile view, and full back view, clearly showing asymmetrical outfit, hairstyle, or accessories on both left and right sides with strict head-to-toe horizontal alignment',
  },
  {
    id: 'four-view-34',
    label: '四视图 · 45°',
    subtitle: '正 · 前45° · 侧 · 背',
    aspectRatio: '16:9',
    figureCount: 4,
    supportsPoseSpec: true,
    highDensity: true,
    promptCore:
      '4 full-body standing turnaround views evenly spaced side-by-side: front view, front 3/4 view (45-degree angle), 90-degree side profile view, and full back view, with strict horizontal head-to-toe alignment',
  },
  {
    id: 'hero-front-back',
    label: '立绘 + 正背',
    subtitle: '左大立绘 · 右正背',
    aspectRatio: '16:9',
    figureCount: 3,
    supportsPoseSpec: true,
    poseNote: '仅作用于右侧正背图',
    promptCore:
      'a large expressive full-body hero portrait in a natural charismatic pose on the left side paired with clean standing front view and back view reference figures neatly aligned beside it',
  },
  {
    id: 'bust-three-view',
    label: '半身三视图',
    subtitle: '胸像 正 · 侧 · 背',
    aspectRatio: '16:9',
    figureCount: 3,
    supportsPoseSpec: false,
    isBust: true,
    promptCore:
      '3 large high-detail portrait head-and-shoulders bust turnaround views (cleanly cropped at the shoulders and collar) evenly spaced side-by-side: front view, 90-degree side profile view, and full back-of-head view clearly detailing hairstyle structure, bangs, rear hair layering, ear profile, and collar with strict eye-level horizontal alignment',
  },
]

export const SHEET_POSE_SPECS: readonly SheetPoseSpec[] = [
  {
    id: 'natural',
    label: '自然站姿',
    hint: '舒展自然，适合展示与约稿',
    promptDirective:
      'relaxed natural standing posture with gentle balanced studio lighting (clean readable shadows without obscuring outfit details)',
  },
  {
    id: 'a-pose',
    label: 'A-Pose',
    hint: '双臂斜下展开，适合 Live2D / 建模',
    promptDirective:
      'distinct symmetrical 45-degree 3D-modeling A-pose (on BOTH front and back views, both straight arms are held clearly outward and downward at a 45-degree diagonal — NOT hanging vertically against the sides — creating a wide, unmistakable white triangular gap between each arm and the waist/hips, palms facing inward, legs straight with feet shoulder-width apart) under flat shadowless orthographic-style studio lighting',
  },
  {
    id: 't-pose',
    label: 'T-Pose',
    hint: '双臂水平展开，适合 3D 绑骨',
    promptDirective:
      'strict orthographic 3D-modeling T-pose (both arms extended horizontally at 90 degrees, palms down, legs straight, scaled cleanly with wide horizontal gaps so outstretched hands NEVER touch neighboring figures or get cropped by canvas edges; in 90-degree side views keep the arm profile clean without awkward foreshortened stubs) under completely flat neutral shadowless studio lighting',
  },
]

/**
 * 全部附带特写均采用原子化、男女通用、忠实原图原则（严禁捆绑或捏造原图不存在的装饰），
 * 且按「身体近景 vs 脱离人体的平铺静物」彻底正交隔离。
 */
export const SHEET_ADDONS: readonly SheetAddonSpec[] = [
  {
    id: 'expressions',
    label: '微表情',
    shortLabel: '微表情',
    enZoneTitle: 'EXPRESSIONS',
    hint: '面部表情特写',
    accentHex: '#D9381E',
    subSectionTitle: '表情',
    defaultOptionIds: ['smile', 'surprised', 'serious', 'shy'],
    subOptions: [
      { id: 'smile', label: '微笑', promptEn: 'warm natural smile' },
      { id: 'laugh', label: '大笑', promptEn: 'bright joyful open laugh' },
      { id: 'surprised', label: '震惊', promptEn: 'wide-eyed surprised expression' },
      { id: 'serious', label: '严肃', promptEn: 'calm serious expression' },
      { id: 'shy', label: '害羞', promptEn: 'gentle bashful smile looking slightly aside' },
      { id: 'sad', label: '委屈', promptEn: 'sad pouting expression' },
      { id: 'angry', label: '生气', promptEn: 'frowning angry expression' },
      { id: 'wink', label: '眨眼', promptEn: 'playful winking expression' },
      { id: 'confused', label: '疑惑', promptEn: 'puzzled questioning expression' },
    ],
    promptPrefix:
      'isolated borderless head-and-shoulders facial expression portraits floating cleanly on pure solid white (#FFFFFF) with soft neck fade-out (no grey rectangular photo background boxes or collage frames), drawing exactly one distinct portrait per requested emotion:',
    promptSuffix: 'strictly matching the reference character, neatly spaced inside this zone',
  },
  {
    id: 'body-details',
    label: '部位特写',
    shortLabel: '部位特写',
    enZoneTitle: 'DETAIL CALLOUTS',
    hint: '身体局部放大',
    accentHex: '#19857B',
    subSectionTitle: '部位',
    defaultOptionIds: ['eyes', 'hair', 'hands'],
    subOptions: [
      {
        id: 'eyes',
        label: '眼部',
        promptEn:
          'tight horizontal macro close-up strip showing ONLY the pair of eyes, eyelashes, and iris color faithful to the reference (NOT a full face or full head portrait)',
      },
      {
        id: 'hair',
        label: '发型',
        promptEn:
          'dedicated hairstyle study vignette focusing strictly on hair parting, crown volume, and rear/side layering texture faithful to the reference',
      },
      {
        id: 'hands',
        label: '手部',
        promptEn:
          'one single complete natural hand close-up floating cleanly with soft fade-out at the wrist faithful to the reference character’s natural hand structure and nails (do not invent extra nail art or rings not visible in the reference, NO cropped arm stubs, and NO duplicate second hand)',
        fullBodyOnly: true,
      },
      {
        id: 'profile',
        label: '侧颜',
        promptEn: 'clean side-profile facial silhouette, nose bridge, and jawline close-up faithful to the reference',
      },
      {
        id: 'neck',
        label: '颈肩',
        promptEn: 'close-up of ear contour, nape hair strands, and neckline styling strictly faithful to the reference',
      },
      {
        id: 'face-marks',
        label: '面部特征',
        promptEn: 'close-up of distinctive facial details such as moles, freckles, or scars faithful to the reference',
      },
    ],
    promptPrefix:
      'high-detail borderless design callout vignettes floating cleanly on pure solid white (#FFFFFF) with organic soft edges (NO rectangular photo boxes, NO grey photo background fills, and draw each requested part ONCE only — never duplicate the same body part twice), strictly faithful to Reference Image 1 without inventing unrequested cosmetics or accessories, zooming in on:',
    promptSuffix: 'neatly spaced inside this zone',
  },
  {
    id: 'outfit-props',
    label: '服饰与道具',
    shortLabel: '服饰与道具',
    enZoneTitle: 'STYLE ITEMS',
    hint: '脱离人体的平铺单品',
    accentHex: '#C87D20',
    subSectionTitle: '单品',
    defaultOptionIds: ['top'],
    subOptions: [
      {
        id: 'top',
        label: '上装',
        promptEn: 'standalone study of the shirt, top, or upper garment collar, tailoring, and fabric texture matching the reference',
      },
      {
        id: 'bottom',
        label: '下装',
        promptEn: 'standalone study of the trousers, skirt, or lower garment drape and tailoring matching the reference',
        fullBodyOnly: true,
      },
      {
        id: 'outerwear',
        label: '外套',
        promptEn: 'standalone study of the outer coat or jacket structure matching the reference (only if visible in the reference)',
      },
      {
        id: 'shoes',
        label: '鞋履',
        promptEn: 'standalone side and 3/4 view of the footwear matching the reference (omit if the character is barefoot)',
        fullBodyOnly: true,
      },
      {
        id: 'accessories',
        label: '配饰',
        promptEn: 'standalone close-up studies of the worn accessories strictly matching those visible on the reference (never invent extra jewelry)',
      },
      {
        id: 'bag',
        label: '包袋',
        promptEn: 'standalone study of the character’s bag or pouch matching the reference (only if visible in the reference)',
      },
      {
        id: 'prop',
        label: '道具',
        promptEn: 'standalone study of the character’s signature handheld prop or gear (only if visible in the reference)',
      },
    ],
    promptPrefix:
      'isolated standalone garment and item studies matching the exact rendering style of Reference Image 1 floating borderless on pure solid white (#FFFFFF) — ONLY depict complete uncropped items genuinely visible in Reference Image 1 (skip absent items rather than inventing shoes, bags, or filler torso fragments), illustrating specifically:',
    promptSuffix: 'neatly spaced inside this zone with zero cropped edges',
  },
  {
    id: 'action-poses',
    label: '动态姿势',
    shortLabel: '动态姿势',
    enZoneTitle: 'ACTION POSES',
    hint: '动态全身小图',
    accentHex: '#3B6E8C',
    subSectionTitle: '动作',
    fullBodyOnly: true,
    defaultOptionIds: ['lookback', 'hip'],
    subOptions: [
      { id: 'lookback', label: '回眸', promptEn: 'candid over-the-shoulder look-back pose' },
      { id: 'hip', label: '叉腰', promptEn: 'confident hand-on-hip standing stance' },
      { id: 'wave', label: '挥手', promptEn: 'friendly waving greeting pose' },
      { id: 'sit', label: '坐姿', promptEn: 'relaxed natural seated pose' },
      { id: 'walk', label: '行走', promptEn: 'dynamic mid-stride walking pose' },
      { id: 'ready', label: '战斗起手', promptEn: 'energetic action-ready stance' },
    ],
    promptPrefix: 'small lively full-body gesture poses showcasing specifically:',
    promptSuffix: 'neatly arranged inside this zone',
  },
  {
    id: 'chibi',
    label: 'Q版小人',
    shortLabel: 'Q版小人',
    enZoneTitle: 'CHIBI',
    hint: 'Q 版伴随小人',
    accentHex: '#9B4D6F',
    subSectionTitle: '姿态',
    fullBodyOnly: true,
    defaultOptionIds: ['chibi-wave'],
    subOptions: [
      { id: 'chibi-stand', label: '站立', promptEn: 'cute standing Q-version chibi pose' },
      { id: 'chibi-wave', label: '挥手', promptEn: 'Q-version chibi waving cheerfully' },
      { id: 'chibi-jump', label: '跳跃', promptEn: 'energetic jumping Q-version chibi pose' },
      { id: 'chibi-sit', label: '坐姿', promptEn: 'relaxed seated Q-version chibi pose' },
    ],
    promptPrefix:
      'cute stylized miniature mascot-style chibi companion figure(s) wearing the exact simplified outfit:',
    promptSuffix: 'inside this zone',
  },
]

export const SHEET_BLUEPRINT_PRESETS: readonly SheetBlueprintPreset[] = [
  {
    id: 'preset-clean-3view',
    label: '纯三视图',
    summary: '标准三视图 · 自然站姿',
    layoutId: 'three-view',
    poseSpecId: 'natural',
    arrangement: 'left-main',
    addonIds: [],
  },
  {
    id: 'preset-modeling',
    label: '建模设定',
    summary: '四面全视图 · A-Pose · 部位特写',
    layoutId: 'four-view-lr',
    poseSpecId: 'a-pose',
    arrangement: 'left-main',
    addonIds: ['body-details'],
    addonOptionOverrides: {
      'body-details': ['eyes', 'hair', 'hands'],
    },
  },
  {
    id: 'preset-bust-hair',
    label: '发型头像',
    summary: '半身三视图 · 微表情 · 部位特写',
    layoutId: 'bust-three-view',
    poseSpecId: 'natural',
    arrangement: 'left-main',
    addonIds: ['expressions', 'body-details'],
    addonOptionOverrides: {
      expressions: ['smile', 'surprised', 'serious'],
      'body-details': ['eyes', 'hair'],
    },
  },
  {
    id: 'preset-oc-commission',
    label: '约稿展示',
    summary: '立绘+正背 · 微表情 · Q版小人',
    layoutId: 'hero-front-back',
    poseSpecId: 'natural',
    arrangement: 'top-main',
    addonIds: ['expressions', 'chibi'],
    addonOptionOverrides: {
      expressions: ['smile', 'surprised', 'serious'],
      chibi: ['chibi-wave'],
    },
  },
  {
    id: 'preset-game-concept',
    label: '原画拆解',
    summary: '正背双视图 · 服饰与道具 · 动态姿势',
    layoutId: 'front-back',
    poseSpecId: 'natural',
    arrangement: 'left-main',
    addonIds: ['outfit-props', 'action-poses'],
    addonOptionOverrides: {
      'outfit-props': ['top', 'shoes', 'prop'],
      'action-poses': ['lookback', 'ready'],
    },
  },
]

export function isAddonCompatibleWithLayout(
  addonId: SheetAddonId,
  layoutId: SheetLayoutId
): boolean {
  const layout = SHEET_LAYOUTS.find((l) => l.id === layoutId)
  if (!layout?.isBust) return true
  const addon = SHEET_ADDONS.find((a) => a.id === addonId)
  return !addon?.fullBodyOnly
}

export function isAddonSubOptionCompatibleWithLayout(
  addonId: SheetAddonId,
  optionId: string,
  layoutId: SheetLayoutId
): boolean {
  const layout = SHEET_LAYOUTS.find((l) => l.id === layoutId)
  if (!layout?.isBust) return true
  const addon = SHEET_ADDONS.find((a) => a.id === addonId)
  if (addon?.fullBodyOnly) return false
  const opt = addon?.subOptions.find((o) => o.id === optionId)
  return !opt?.fullBodyOnly
}

export function createDefaultAddonSelections(): SheetAddonSelectionsMap {
  return {
    expressions: { optionIds: [...SHEET_ADDONS[0]!.defaultOptionIds] },
    'body-details': { optionIds: [...SHEET_ADDONS[1]!.defaultOptionIds] },
    'outfit-props': { optionIds: [...SHEET_ADDONS[2]!.defaultOptionIds] },
    'action-poses': { optionIds: [...SHEET_ADDONS[3]!.defaultOptionIds] },
    chibi: { optionIds: [...SHEET_ADDONS[4]!.defaultOptionIds] },
  }
}

export function getAddonSelectedLabels(
  addonId: SheetAddonId,
  selection?: SheetAddonSelection,
  overrideOptions?: ReadonlyArray<{
    id: string
    label: string
    defaultSelected?: boolean
    fullBodyOnly?: boolean
  }>,
  isBust = false
): string[] {
  const spec = SHEET_ADDONS.find((a) => a.id === addonId)
  if (!spec) return []
  if (isBust && spec.fullBodyOnly) return []
  const fullBodyOnlyIds = isBust
    ? new Set([
        ...spec.subOptions.filter((o) => o.fullBodyOnly).map((o) => o.id),
        ...(overrideOptions ?? []).filter((o) => o.fullBodyOnly).map((o) => o.id),
      ])
    : null
  const options = (overrideOptions ?? spec.subOptions).filter(
    (o) => !fullBodyOnlyIds?.has(o.id)
  )
  const defaultIds = overrideOptions
    ? overrideOptions.filter((o) => o.defaultSelected && !fullBodyOnlyIds?.has(o.id)).map((o) => o.id)
    : spec.defaultOptionIds.filter((id) => !fullBodyOnlyIds?.has(id))
  const ids = (selection?.optionIds ?? defaultIds).filter((id) => !fullBodyOnlyIds?.has(id))
  const labels = options.filter((o) => ids.includes(o.id)).map((o) => o.label)
  return labels
}

/**
 * 判断某个附带特写区块是否“子项过多但面积过小”（提前提醒避免糊图浪费积分）
 */
export function isBlueprintBlockOvercrowded(
  block: SheetBlueprintBlock,
  selectedItemCount: number
): boolean {
  if (block.id === 'main-views' || selectedItemCount <= 1) return false
  const areaPct = block.w * block.h // 满画布 = 10000
  const areaPerItem = areaPct / selectedItemCount
  return areaPerItem < 230
}

/* ============================================================================
 * 1.5 版面方位排版与拖拽重排算法（四向停靠 + 特写拖拽换序）
 * ============================================================================ */

export function autoLayoutBlueprintBlocks(
  orderedAddonIds: readonly SheetAddonId[],
  arrangement: BlueprintArrangement = 'left-main'
): SheetBlueprintBlock[] {
  const validSet = new Set<SheetAddonId>(SHEET_ADDONS.map((a) => a.id))
  const uniqueAddons: SheetAddonId[] = []
  for (const id of orderedAddonIds) {
    if (validSet.has(id) && !uniqueAddons.includes(id)) uniqueAddons.push(id)
  }
  const n = uniqueAddons.length

  if (n === 0) {
    return [{ id: 'main-views', x: 2, y: 4, w: 96, h: 92 }]
  }

  if (arrangement === 'top-main' || arrangement === 'bottom-main') {
    const isTop = arrangement === 'top-main'
    const mainY = isTop ? 3 : 39
    const stripY = isTop ? 64 : 3
    const mainBlock: SheetBlueprintBlock = { id: 'main-views', x: 2, y: mainY, w: 96, h: 58 }
    const gap = 2
    const totalGap = gap * (n - 1)
    const eachW = Math.floor((96 - totalGap) / n)
    const blocks: SheetBlueprintBlock[] = [mainBlock]
    uniqueAddons.forEach((id, idx) => {
      const isLast = idx === n - 1
      const x = 2 + idx * (eachW + gap)
      const w = isLast ? 98 - x : eachW
      blocks.push({ id, x, y: stripY, w, h: 33 })
    })
    return blocks
  }

  const isLeft = arrangement === 'left-main'
  const mainW = n === 1 ? 64 : n <= 3 ? 60 : 54
  const mainX = isLeft ? 2 : 98 - mainW
  const railX = isLeft ? mainW + 4 : 2
  const railW = isLeft ? 98 - railX : mainX - 4

  const blocks: SheetBlueprintBlock[] = [{ id: 'main-views', x: mainX, y: 4, w: mainW, h: 92 }]

  if (n <= 3) {
    const gap = 3
    const totalGap = gap * (n - 1)
    const eachH = Math.floor((92 - totalGap) / n)
    uniqueAddons.forEach((id, idx) => {
      const isLast = idx === n - 1
      const y = 4 + idx * (eachH + gap)
      const h = isLast ? 96 - y : eachH
      blocks.push({ id, x: railX, y, w: railW, h })
    })
    return blocks
  }

  const cols = 2
  const rows = Math.ceil(n / cols)
  const gapX = 2
  const gapY = 3
  const cellW = Math.floor((railW - gapX) / cols)
  const cellH = Math.floor((92 - gapY * (rows - 1)) / rows)
  uniqueAddons.forEach((id, idx) => {
    const r = Math.floor(idx / cols)
    const c = idx % cols
    const isLastOdd = idx === n - 1 && n % 2 === 1
    const x = railX + c * (cellW + gapX)
    const w = isLastOdd ? railW : c === cols - 1 ? railX + railW - x : cellW
    const y = 4 + r * (cellH + gapY)
    const h = r === rows - 1 ? 96 - y : cellH
    blocks.push({ id, x, y, w, h })
  })
  return blocks
}

export function resolveMagneticAutoReflow(params: {
  draggedId: SheetBlueprintBlockKind
  pointerX: number
  pointerY: number
  currentArrangement: BlueprintArrangement
  currentAddonOrder: readonly SheetAddonId[]
  currentBlocks: readonly SheetBlueprintBlock[]
  allowHorizontal?: boolean
}): {
  arrangement: BlueprintArrangement
  addonOrder: SheetAddonId[]
  snappedBlocks: SheetBlueprintBlock[]
} {
  const {
    draggedId,
    pointerX,
    pointerY,
    currentArrangement,
    currentAddonOrder,
    currentBlocks,
    allowHorizontal = true,
  } = params

  const safeCurrentArr: BlueprintArrangement =
    !allowHorizontal && (currentArrangement === 'left-main' || currentArrangement === 'right-main')
      ? 'top-main'
      : currentArrangement

  if (currentAddonOrder.length === 0) {
    return {
      arrangement: safeCurrentArr,
      addonOrder: [],
      snappedBlocks: autoLayoutBlueprintBlocks([], safeCurrentArr),
    }
  }

  if (draggedId === 'main-views') {
    if (!allowHorizontal) {
      const nextArr: BlueprintArrangement = pointerY <= 50 ? 'top-main' : 'bottom-main'
      return {
        arrangement: nextArr,
        addonOrder: [...currentAddonOrder],
        snappedBlocks: autoLayoutBlueprintBlocks(currentAddonOrder, nextArr),
      }
    }
    const distLeft = pointerX
    const distRight = 100 - pointerX
    const distTop = pointerY
    const distBottom = 100 - pointerY
    const minDist = Math.min(distLeft, distRight, distTop, distBottom)

    const nextArr: BlueprintArrangement =
      minDist === distTop
        ? 'top-main'
        : minDist === distBottom
          ? 'bottom-main'
          : minDist === distRight
            ? 'right-main'
            : 'left-main'

    return {
      arrangement: nextArr,
      addonOrder: [...currentAddonOrder],
      snappedBlocks: autoLayoutBlueprintBlocks(currentAddonOrder, nextArr),
    }
  }

  let nextArr = safeCurrentArr
  if (!allowHorizontal) {
    if (pointerY >= 70) {
      nextArr = 'top-main'
    } else if (pointerY <= 30) {
      nextArr = 'bottom-main'
    }
  } else if (
    (safeCurrentArr === 'left-main' || safeCurrentArr === 'right-main') &&
    pointerY >= 80
  ) {
    nextArr = 'top-main'
  } else if (
    (safeCurrentArr === 'left-main' || safeCurrentArr === 'right-main') &&
    pointerY <= 18
  ) {
    nextArr = 'bottom-main'
  } else if (
    (safeCurrentArr === 'top-main' || safeCurrentArr === 'bottom-main') &&
    pointerX >= 80
  ) {
    nextArr = 'left-main'
  } else if (
    (safeCurrentArr === 'top-main' || safeCurrentArr === 'bottom-main') &&
    pointerX <= 20
  ) {
    nextArr = 'right-main'
  }

  const baseOrder = [...currentAddonOrder]
  const fromIdx = baseOrder.indexOf(draggedId)
  if (fromIdx < 0) {
    return {
      arrangement: nextArr,
      addonOrder: baseOrder,
      snappedBlocks: autoLayoutBlueprintBlocks(baseOrder, nextArr),
    }
  }

  const candidateBlocks =
    nextArr === currentArrangement
      ? currentBlocks
      : autoLayoutBlueprintBlocks(baseOrder, nextArr)

  let bestIdx = fromIdx
  let bestDistSq = Number.POSITIVE_INFINITY
  baseOrder.forEach((addonId, idx) => {
    const blk = candidateBlocks.find((b) => b.id === addonId)
    if (!blk) return
    const cx = blk.x + blk.w / 2
    const cy = blk.y + blk.h / 2
    const dx = pointerX - cx
    const dy = pointerY - cy
    const dSq = dx * dx + dy * dy
    if (dSq < bestDistSq) {
      bestDistSq = dSq
      bestIdx = idx
    }
  })

  const nextOrder = [...baseOrder]
  if (bestIdx !== fromIdx) {
    const [moved] = nextOrder.splice(fromIdx, 1)
    nextOrder.splice(bestIdx, 0, moved!)
  }

  return {
    arrangement: nextArr,
    addonOrder: nextOrder,
    snappedBlocks: autoLayoutBlueprintBlocks(nextOrder, nextArr),
  }
}

function inferArrangementFromBlocks(
  mainBlock: SheetBlueprintBlock | undefined,
  addonBlocks: readonly SheetBlueprintBlock[]
): BlueprintArrangement {
  if (!mainBlock || addonBlocks.length === 0) return 'left-main'
  const mainCx = mainBlock.x + mainBlock.w / 2
  const mainCy = mainBlock.y + mainBlock.h / 2
  const avgAddonCx =
    addonBlocks.reduce((sum, b) => sum + b.x + b.w / 2, 0) / addonBlocks.length
  const avgAddonCy =
    addonBlocks.reduce((sum, b) => sum + b.y + b.h / 2, 0) / addonBlocks.length
  if (Math.abs(mainCx - avgAddonCx) >= Math.abs(mainCy - avgAddonCy)) {
    return mainCx <= avgAddonCx ? 'left-main' : 'right-main'
  }
  return mainCy <= avgAddonCy ? 'top-main' : 'bottom-main'
}

function describeMainZonePlacement(arrangement: BlueprintArrangement): string {
  switch (arrangement) {
    case 'right-main':
      return 'right two-thirds of the canvas'
    case 'top-main':
      return 'upper two-thirds of the canvas'
    case 'bottom-main':
      return 'lower two-thirds of the canvas'
    case 'left-main':
    default:
      return 'left two-thirds of the canvas'
  }
}

function describeAddonZonePlacement(
  arrangement: BlueprintArrangement,
  index: number,
  total: number
): string {
  if (arrangement === 'left-main' || arrangement === 'right-main') {
    const side = arrangement === 'left-main' ? 'right' : 'left'
    if (total === 1) return `${side} side of the canvas`
    if (total === 2) return index === 0 ? `upper-${side} section` : `lower-${side} section`
    const order = index === 0 ? 'top' : index === total - 1 ? 'bottom' : `middle #${index + 1}`
    return `${side} column (${order}, ${index + 1} of ${total})`
  }
  const band = arrangement === 'top-main' ? 'bottom' : 'top'
  if (total === 1) return `${band} section of the canvas`
  if (total === 2) return index === 0 ? `${band}-left section` : `${band}-right section`
  const order = index === 0 ? 'left' : index === total - 1 ? 'right' : `middle #${index + 1}`
  return `${band} row (${order}, ${index + 1} of ${total})`
}

function describeInternalAddonLayout(
  block: SheetBlueprintBlock,
  itemCount: number,
  ratio: SheetAspectRatioId
): string {
  if (itemCount <= 1) {
    return 'centered cleanly as one balanced standalone visual with generous white margins'
  }
  const canvasRatio = ratio === '4:3' ? 4 / 3 : ratio === '3:4' ? 3 / 4 : 16 / 9
  const blockAspect = (block.w / Math.max(1, block.h)) * canvasRatio

  if (blockAspect < 0.8) {
    if (itemCount <= 3) {
      return `arranged in a crisp vertical stack of ${itemCount} equal-sized, evenly spaced items strictly centered along one vertical axis (uniform visual weight — never one giant portrait on top with tiny scraps squeezed at the bottom)`
    }
    if (itemCount === 4) {
      return 'arranged in a tidy 2-column by 2-row balanced grid of 4 equal-sized items with aligned rows, aligned columns, and uniform white margins'
    }
    return `arranged in a tidy 2-column balanced vertical grid of ${itemCount} equal-sized items with aligned edges and uniform white margins`
  }

  if (blockAspect > 1.35) {
    if (itemCount <= 3) {
      return `arranged in one crisp evenly spaced horizontal row of ${itemCount} equal-sized items sharing aligned horizontal baselines`
    }
    if (itemCount === 4) {
      return 'arranged in a crisp 2-column by 2-row balanced grid (or single even row) of 4 equal-sized items with aligned baselines'
    }
    return `arranged in a tidy 2-row balanced grid of ${itemCount} equal-sized items with uniform spacing and aligned baselines`
  }

  if (itemCount === 2) {
    return 'arranged neatly in 2 equal-sized balanced slots aligned cleanly with uniform white spacing'
  }
  if (itemCount === 3) {
    return 'arranged neatly in a crisp 3-item vertical stack or clean triangle at equal visual scale with uniform white spacing'
  }
  if (itemCount === 4) {
    return 'arranged in a crisp 2x2 grid of 4 equal-sized items with strictly aligned rows and columns'
  }
  return `arranged in a tidy balanced multi-row grid of ${itemCount} equal-sized items with uniform white spacing`
}

function compileAddonPromptFragment(
  spec: SheetAddonSpec,
  selection?: SheetAddonSelection,
  prefixOverride?: string,
  optionsOverride?: readonly SheetAddonSubOption[],
  isBust = false,
  layoutHint?: string
): string {
  const fullBodyOnlyIds = isBust
    ? new Set([
        ...spec.subOptions.filter((o) => o.fullBodyOnly).map((o) => o.id),
        ...(optionsOverride ?? []).filter((o) => o.fullBodyOnly).map((o) => o.id),
      ])
    : null
  const rawOptions = optionsOverride && optionsOverride.length > 0 ? optionsOverride : spec.subOptions
  const subOptions = rawOptions.filter((o) => !fullBodyOnlyIds?.has(o.id))
  const defaultIds = optionsOverride
    ? optionsOverride.filter((o) => o.defaultSelected && !fullBodyOnlyIds?.has(o.id)).map((o) => o.id)
    : spec.defaultOptionIds.filter((id) => !fullBodyOnlyIds?.has(id))
  const chosenIds = (selection?.optionIds ?? defaultIds).filter((id) => !fullBodyOnlyIds?.has(id))
  const pickedEn = subOptions
    .filter((o) => chosenIds.includes(o.id))
    .map((o) => o.promptEn)
  if (pickedEn.length === 0) {
    const fallback = subOptions
      .filter((o) => defaultIds.includes(o.id))
      .map((o) => o.promptEn)
    if (fallback.length > 0) pickedEn.push(...fallback)
    else if (subOptions[0]) pickedEn.push(subOptions[0].promptEn)
  }
  const prefix = (prefixOverride || spec.promptPrefix).trim()
  const arrangementClause = layoutHint ? `${layoutHint}, ${spec.promptSuffix}` : spec.promptSuffix
  return `${prefix} ${pickedEn.join('; ')} — ${arrangementClause}`
}

export function buildCharacterSheetPrompt(params: {
  layoutId: SheetLayoutId
  poseSpecId: SheetPoseSpecId
  aspectRatio?: SheetAspectRatioId
  blocks: readonly SheetBlueprintBlock[]
  addonSelections?: Partial<SheetAddonSelectionsMap>
  hasBlueprintGuideImage?: boolean
  extraNote?: string
  /** 纯文字从 0 捏设定图时传入，此时不依赖 Reference Image 1 */
  textConcept?: string
  textStyleHint?: string
  overrides?: Partial<ToolPromptTemplatesConfig> | null
}): string {
  const tpl = mergeToolPromptTemplates(params.overrides).characterSheet
  const layout = SHEET_LAYOUTS.find((l) => l.id === params.layoutId) ?? SHEET_LAYOUTS[0]!
  const pose = SHEET_POSE_SPECS.find((p) => p.id === params.poseSpecId) ?? SHEET_POSE_SPECS[0]!
  const ratio: SheetAspectRatioId =
    params.aspectRatio === '4:3' || params.aspectRatio === '3:4' ? params.aspectRatio : '16:9'
  const mainBlock = params.blocks.find((b) => b.id === 'main-views')
  const addonBlocks = params.blocks.filter(
    (b) => b.id !== 'main-views' && isAddonCompatibleWithLayout(b.id, layout.id)
  )

  const layoutCore = tpl.layouts[layout.id] || layout.promptCore
  const poseDirective = tpl.poses[pose.id] || pose.promptDirective
  const headerText = tpl.headerPrompt
    .replaceAll('{{ratio}}', ratio)
    .replace(/\b16:9\b/g, ratio)

  const cleanTextConcept = (params.textConcept || '').trim()
  const cleanTextStyleHint = (params.textStyleHint || '').trim()
  const identityClause = cleanTextConcept
    ? `Design one original, cohesive character strictly from this description: ${cleanTextConcept}.${cleanTextStyleHint ? ` Visual rendering style: ${cleanTextStyleHint}.` : ''} Maintain 100% consistent facial features, hairstyle, proportions, outfit tailoring, accessories, and color palette across every turnaround view.`
    : layout.isBust
      ? tpl.bustIdentityClause
      : tpl.fullBodyIdentityClause

  const parts: string[] = [
    headerText,
    identityClause,
    'Pure solid flat white background (#FFFFFF).',
  ]

  const mainContentDirective = !layout.supportsPoseSpec
    ? `${layoutCore}, under clean even studio lighting with sharp hair and facial readability`
    : layout.id === 'hero-front-back'
      ? `${layoutCore} (apply ${poseDirective} strictly to the front and back reference figures while keeping the left hero figure natural and expressive)`
      : `${layoutCore}, using a ${poseDirective}`

  if (addonBlocks.length === 0) {
    parts.push(
      `Main content: ${mainContentDirective}. Leave generous white breathing room between every figure and around all four canvas edges so arms, hands, hair, and clothing NEVER touch, overlap, or get clipped.`
    )
  } else {
    if (params.hasBlueprintGuideImage) {
      parts.push(tpl.blueprintGuideClause)
    }

    const arrangement = inferArrangementFromBlocks(mainBlock, addonBlocks)
    const mainPlacement = describeMainZonePlacement(arrangement)
    parts.push(
      `Main area (${mainPlacement}): ${mainContentDirective}. Scale figures comfortably with generous white spacing so outstretched arms, hands, and garments NEVER overlap neighboring figures, drift into surrounding detail areas, or get cropped by canvas edges.`
    )

    addonBlocks.forEach((blk, idx) => {
      const addonSpec = SHEET_ADDONS.find((a) => a.id === blk.id)
      if (!addonSpec) return
      const itemCount = getAddonSelectedLabels(
        addonSpec.id,
        params.addonSelections?.[addonSpec.id],
        tpl.addonOptions[addonSpec.id],
        Boolean(layout.isBust)
      ).length
      const internalLayout = describeInternalAddonLayout(blk, Math.max(1, itemCount), ratio)
      const fragment = compileAddonPromptFragment(
        addonSpec,
        params.addonSelections?.[addonSpec.id],
        tpl.addonPrefixes[addonSpec.id],
        tpl.addonOptions[addonSpec.id],
        Boolean(layout.isBust),
        internalLayout
      )
      const placement = describeAddonZonePlacement(arrangement, idx, addonBlocks.length)
      parts.push(
        `Supporting section ${idx + 1} (${placement} — ${addonSpec.enZoneTitle}): ${fragment}.`
      )
    })

    parts.push(
      'CRITICAL PRESENTATION RULE: Every figure, expression, detail vignette, and standalone garment must float cleanly and borderless directly on the pure #FFFFFF white canvas, strictly aligned to a tidy editorial grid at balanced visual scale with generous white margins — NEVER draw rectangular photo frames, grey background boxes, hard square crop edges, grid divider lines, awkwardly scattered fragments, or repeated duplicate views.'
    )
  }

  parts.push(tpl.footerPrompt)

  const note = (params.extraNote || '').trim()
  if (note) {
    parts.push(`Additional character detail requirement: ${note}`)
  }
  return parts.filter(Boolean).join(' ')
}

/* ============================================================================
 * 2. 表情包贴纸：网格规格 × 画风 × 5 大可编辑主题脚本 + 单格独立重画
 * ============================================================================ */

export type StickerGridId = '2x2' | '3x3' | '4x3'
export type StickerStyleId = 'chibi' | 'original' | 'clay3d' | 'doodle' | 'retro-manga'
export type StickerThemeId =
  | 'daily'
  | 'work'
  | 'couple'
  | 'meme'
  | 'festival'
  | 'gif-wave'
  | 'gif-heart'

export interface StickerGridSpec {
  id: StickerGridId
  label: string
  subtitle: string
  rows: number
  cols: number
  count: number
  aspectRatio: GenerationAspectRatio
  highDensity?: boolean
}

export interface StickerStyleSpec {
  id: StickerStyleId
  label: string
  hint: string
  promptDirective: string
}

export interface StickerCellScript {
  action: string
  caption: string
}

export interface StickerThemeSpec {
  id: StickerThemeId
  label: string
  cells: readonly StickerCellScript[]
}

export const STICKER_GRIDS: readonly StickerGridSpec[] = [
  {
    id: '2x2',
    label: '2×2',
    subtitle: '4 张',
    rows: 2,
    cols: 2,
    count: 4,
    aspectRatio: '1:1',
  },
  {
    id: '3x3',
    label: '3×3',
    subtitle: '9 张',
    rows: 3,
    cols: 3,
    count: 9,
    aspectRatio: '1:1',
  },
  {
    id: '4x3',
    label: '4×3',
    subtitle: '12 张',
    rows: 3,
    cols: 4,
    count: 12,
    aspectRatio: '4:3',
    highDensity: true,
  },
]

export const STICKER_STYLES: readonly StickerStyleSpec[] = [
  {
    id: 'chibi',
    label: 'Q版',
    hint: '三头身萌系',
    promptDirective:
      'cute super-deformed Q-version chibi 2.5-head-proportion anime sticker illustrations with expressive oversized eyes, clean crisp outlines, vibrant cel colors, and charming hand-drawn sticker polish',
  },
  {
    id: 'original',
    label: '原画风',
    hint: '保持原貌比例',
    promptDirective:
      'waist-up and head-and-shoulders expressive sticker portraits keeping the exact original photorealistic, anime, 2D illustration, or 3D art style, proportions, and rendering fidelity of the reference character without turning them into chibi',
  },
  {
    id: 'clay3d',
    label: '3D 粘土',
    hint: '立体软胶质感',
    promptDirective:
      'adorable 3D sculpted matte vinyl & polymer clay blind-box figurine stickers with smooth tactile shading, soft studio lighting, rounded chibi silhouettes, and playful glossy eye highlights',
  },
  {
    id: 'doodle',
    label: '手绘涂鸦',
    hint: '粗线简笔',
    promptDirective:
      'playful hand-drawn marker doodle stickers with bold expressive black ink outlines, simplified flat pastel color fills, exaggerated comedic reactions, and quirky indie chat-sticker charm',
  },
  {
    id: 'retro-manga',
    label: '漫画网点',
    hint: '日漫网点点色',
    promptDirective:
      'expressive Japanese manga reaction stickers with crisp ink linework, subtle halftone screentone shading, dramatic comic emotion symbols (sweat drops, sparkles, shock lines), and tasteful selective accent colors',
  },
]

export const STICKER_THEMES: readonly StickerThemeSpec[] = [
  {
    id: 'daily',
    label: '日常高频',
    cells: [
      { action: '开心大笑挥手打招呼', caption: '哈喽呀' },
      { action: '双手比心温柔甜笑', caption: '比心' },
      { action: '瞪大双眼震惊张嘴', caption: '震惊！' },
      { action: '眼眶含泪委屈撇嘴', caption: '委屈巴巴' },
      { action: '托腮发呆懒洋洋摸鱼', caption: '发呆中' },
      { action: '握拳元气加油打气', caption: '冲鸭！' },
      { action: '歪头疑惑满脸问号', caption: '？？？' },
      { action: '双手捂脸害羞脸红', caption: '害羞' },
      { action: '打哈欠犯困盖被晚安', caption: '晚安' },
      { action: '竖起大拇指自信点赞', caption: '太强了' },
      { action: '双手合十真诚拜托', caption: '求求了' },
      { action: '戴墨镜得意叉腰炫耀', caption: '拿捏' },
    ],
  },
  {
    id: 'work',
    label: '职场打工',
    cells: [
      { action: '精神饱满比出 OK 手势', caption: '收到！' },
      { action: '职业假笑礼貌点头', caption: '好的呢' },
      { action: '趴在桌上长叹一口气', caption: '我太难了' },
      { action: '双手捧着热咖啡续命', caption: '咖啡续命' },
      { action: '疯狂敲键盘满头大汗', caption: '狂赶进度' },
      { action: '偷偷探头左右张望摸鱼', caption: '摸鱼中' },
      { action: '眼神呆滞灵魂出窍无语', caption: '已读乱回' },
      { action: '竖起双大拇指真诚鼓掌', caption: '老板大气' },
      { action: '背起包包欢呼冲出大门', caption: '下班啦！' },
      { action: '扶额沉思眉头微皱', caption: '让我算算' },
      { action: '举白旗瘫倒求放过', caption: '别改了' },
      { action: '星星眼期待看着前方', caption: '发工资了' },
    ],
  },
  {
    id: 'couple',
    label: '情侣贴贴',
    cells: [
      { action: '张开双臂撒娇求抱抱', caption: '要抱抱' },
      { action: '嘟嘴送飞吻冒出小心心', caption: '么么哒' },
      { action: '鼓起腮帮子傲娇生闷气', caption: '哼！生气' },
      { action: '眨眼抛媚眼甜蜜微笑', caption: '想你啦' },
      { action: '抱着枕头软萌说晚安', caption: '晚安好梦' },
      { action: '眼泪汪汪拉衣角撒娇', caption: '哄哄我' },
      { action: '双手托下巴花痴星星眼', caption: '太好看了' },
      { action: '脸颊贴贴甜蜜幸福闭眼', caption: '贴贴~' },
      { action: '双手比出大爱心灿烂笑', caption: '最爱你' },
      { action: '躲在角落偷偷暗中观察', caption: '在干嘛呀' },
      { action: '开心转圈圈撒花庆祝', caption: '约会去' },
      { action: '乖巧点头听话微笑', caption: '听你的' },
    ],
  },
  {
    id: 'meme',
    label: '沙雕发疯',
    cells: [
      { action: '瞳孔地震石化裂开表情', caption: '我裂开了' },
      { action: '眯眼皱眉看手机满脸疑惑', caption: '就这？？' },
      { action: '捧着西瓜兴致勃勃吃瓜', caption: '吃瓜前排' },
      { action: '双手举天燃起火焰呐喊', caption: '燃起来了' },
      { action: '四仰八叉彻底躺平摆烂', caption: '彻底躺平' },
      { action: '双脚离地灵魂飘出头顶', caption: '已升天' },
      { action: '双膝滑跪抱拳佩服大佬', caption: '大佬带带' },
      { action: '惊恐抱头尖叫汗流浃背', caption: '救命啊！' },
      { action: '踮脚蹑手蹑脚准备开溜', caption: '先溜一步' },
      { action: '邪魅一笑推眼镜计划通', caption: '计划通' },
      { action: '双手拍桌狂笑到流泪', caption: '笑不活了' },
      { action: '面无表情举牌冷静围观', caption: '淡定' },
    ],
  },
  {
    id: 'festival',
    label: '节日祝福',
    cells: [
      { action: '双手抱拳喜气洋洋拜年', caption: '新年快乐' },
      { action: '手捧金元宝笑逐颜开', caption: '恭喜发财' },
      { action: '捧着生日蛋糕吹蜡烛', caption: '生日快乐' },
      { action: '抛洒彩带花瓣欢呼好运', caption: '好运连连' },
      { action: '举起酒杯开心碰杯干杯', caption: '干杯！' },
      { action: '双手收下大红包笑开花', caption: '谢谢老板' },
      { action: '暖心递出热茶温柔微笑', caption: '辛苦啦' },
      { action: '手提红灯笼温馨祝福', caption: '平安喜乐' },
      { action: '挥舞小旗子元气满满', caption: '前程似锦' },
      { action: '比出胜利手势闪闪发光', caption: '万事胜意' },
      { action: '抱着锦鲤招手送福气', caption: '暴富暴美' },
      { action: '放烟花仰望夜空许愿', caption: '心想事成' },
    ],
  },
  {
    id: 'gif-wave',
    label: '动图·挥手连拍',
    cells: [
      { action: 'animation frame 1 of 9 seamless loop: standing centered, gentle smile, right hand starting to lift up', caption: '' },
      { action: 'animation frame 2 of 9 seamless loop: same centered scale and camera, right hand raised near cheek waving left', caption: '' },
      { action: 'animation frame 3 of 9 seamless loop: same centered scale and camera, right hand waving further right, eyes brightening', caption: '' },
      { action: 'animation frame 4 of 9 seamless loop: same centered scale and camera, cheerful open smile, hand swinging left with hair swaying slightly', caption: '' },
      { action: 'animation frame 5 of 9 seamless loop: same centered scale and camera, peak joyful smile waving right, slight playful head tilt', caption: '' },
      { action: 'animation frame 6 of 9 seamless loop: same centered scale and camera, winking playfully while hand swings left', caption: '' },
      { action: 'animation frame 7 of 9 seamless loop: same centered scale and camera, eyes reopening warmly, hand waving right', caption: '' },
      { action: 'animation frame 8 of 9 seamless loop: same centered scale and camera, soft smile, hand gently lowering halfway', caption: '' },
      { action: 'animation frame 9 of 9 seamless loop: same centered scale and camera, returning smoothly toward frame 1 calm smile', caption: '' },
    ],
  },
  {
    id: 'gif-heart',
    label: '动图·眨眼比心',
    cells: [
      { action: 'animation frame 1 of 9 seamless loop: centered upper body, warm calm smile, hands near chest', caption: '' },
      { action: 'animation frame 2 of 9 seamless loop: same centered scale and camera, both hands rising to form a heart gesture', caption: '' },
      { action: 'animation frame 3 of 9 seamless loop: same centered scale and camera, hands forming heart in front, cheeks slightly blushing', caption: '' },
      { action: 'animation frame 4 of 9 seamless loop: same centered scale and camera, one eye half-closing into a cute wink, heart held steady', caption: '' },
      { action: 'animation frame 5 of 9 seamless loop: same centered scale and camera, full playful wink and bright sweet smile, tiny pink heart sparkle', caption: '' },
      { action: 'animation frame 6 of 9 seamless loop: same centered scale and camera, holding wink and slight head bounce with heart gesture', caption: '' },
      { action: 'animation frame 7 of 9 seamless loop: same centered scale and camera, eye reopening softly, happy sweet smile', caption: '' },
      { action: 'animation frame 8 of 9 seamless loop: same centered scale and camera, hands relaxing gently downward, warm smile', caption: '' },
      { action: 'animation frame 9 of 9 seamless loop: same centered scale and camera, returning smoothly toward frame 1 relaxed pose', caption: '' },
    ],
  },
]

export function getInitialStickerCells(
  themeId: StickerThemeId,
  gridId: StickerGridId
): StickerCellScript[] {
  const theme = STICKER_THEMES.find((t) => t.id === themeId) ?? STICKER_THEMES[0]!
  const grid = STICKER_GRIDS.find((g) => g.id === gridId) ?? STICKER_GRIDS[1]!
  return theme.cells.slice(0, grid.count).map((c) => ({ ...c }))
}

export function buildStickerGridPrompt(params: {
  gridId: StickerGridId
  styleId: StickerStyleId
  cells: readonly StickerCellScript[]
  extraNote?: string
  overrides?: Partial<ToolPromptTemplatesConfig> | null
}): string {
  const tpl = mergeToolPromptTemplates(params.overrides).stickers
  const grid = STICKER_GRIDS.find((g) => g.id === params.gridId) ?? STICKER_GRIDS[1]!
  const style = STICKER_STYLES.find((s) => s.id === params.styleId) ?? STICKER_STYLES[0]!
  const styleDirective = tpl.styles[style.id] || style.promptDirective
  const slicedCells = params.cells.slice(0, grid.count)

  const cellDirectives = slicedCells
    .map((cell, idx) => {
      const r = Math.floor(idx / grid.cols) + 1
      const c = (idx % grid.cols) + 1
      return `(Row ${r} Col ${c}): ${cell.action.trim() || `expressive reaction #${idx + 1}`}`
    })
    .join('; ')

  const header = tpl.gridHeaderTemplate
    .replaceAll('{{rows}}', String(grid.rows))
    .replaceAll('{{cols}}', String(grid.cols))
    .replaceAll('{{count}}', String(grid.count))
    .replaceAll('{{style}}', styleDirective)

  const parts: string[] = [
    header,
    tpl.gridRulesClause,
    `Cell-by-cell expressions and poses: ${cellDirectives}.`,
  ]
  const note = (params.extraNote || '').trim()
  if (note) {
    parts.push(`Additional sticker detail requirement: ${note}`)
  }
  return parts.filter(Boolean).join(' ')
}

/** 表情包单格画崩独立重画（1:1 纯白底单图，保持同角色同画风，无缝替换进网格） */
export function buildSingleStickerCellPrompt(params: {
  styleId: StickerStyleId
  action: string
  extraNote?: string
  overrides?: Partial<ToolPromptTemplatesConfig> | null
}): string {
  const tpl = mergeToolPromptTemplates(params.overrides).stickers
  const style = STICKER_STYLES.find((s) => s.id === params.styleId) ?? STICKER_STYLES[0]!
  const styleDirective = tpl.styles[style.id] || style.promptDirective
  const header = tpl.singleCellHeaderTemplate.replaceAll('{{style}}', styleDirective)

  const parts: string[] = [
    header,
    `Expression and pose: ${params.action.trim() || 'cute expressive reaction'}.`,
    tpl.singleCellRulesClause,
  ]
  const note = (params.extraNote || '').trim()
  if (note) parts.push(`Additional detail: ${note}`)
  return parts.filter(Boolean).join(' ')
}

/* ============================================================================
 * 3. 后台可配置工具提示词模板（角色设定 + 表情包 + 灵感拆图），服务端实时编译
 * ============================================================================ */

export type ExtractPresetId =
  | 'pose-mannequin'
  | 'pose-sketch'
  | 'costume-mannequin'
  | 'costume-flatlay'
  | 'portrait-clean'
  | 'portrait-mood'
  | 'scene-clean'
  | 'scene-wide'

export const EXTRACT_PRESET_META: ReadonlyArray<{
  id: ExtractPresetId
  channelLabel: string
  label: string
}> = [
  { id: 'pose-mannequin', channelLabel: '姿势', label: '3D 白模' },
  { id: 'pose-sketch', channelLabel: '姿势', label: '动作线稿' },
  { id: 'costume-mannequin', channelLabel: '服装', label: '人台立裁' },
  { id: 'costume-flatlay', channelLabel: '服装', label: '平铺拆件' },
  { id: 'portrait-clean', channelLabel: '人像', label: '标准正脸' },
  { id: 'portrait-mood', channelLabel: '人像', label: '原光特写' },
  { id: 'scene-clean', channelLabel: '场景', label: '纯净空景' },
  { id: 'scene-wide', channelLabel: '场景', label: '广角扩景' },
]

const LEGACY_EXTRACT_PORTRAIT_CLEAN_PROMPT =
  'Extract the subject portrait identity from the reference image: faithfully preserve the exact facial features, eye expression, hairstyle, hair color, full hair length, and head proportions, strictly matching the original visual medium and rendering style of the reference image (photorealistic studio portrait for photos, or matching anime/illustration/3D art style for illustrated or 3D references). Render a crisp clean bust/chest-up portrait reference (with enough framing to preserve long hair and collar cleanly) against a plain solid neutral warm-gray backdrop (#E8E5DE) with balanced soft neutral lighting, completely removing busy background distractions.'

export const DEFAULT_EXTRACT_PROMPTS: Record<ExtractPresetId, string> = {
  'pose-mannequin':
    'Extract ONLY the exact human body pose, limb angles, torso twist, head tilt, hand gestures, and camera perspective from the reference image. Render a clean, featureless matte light-gray 3D articulated clay mannequin figure matching that exact posture on a plain solid neutral studio gray background (#E6E4DF). Completely remove all original clothing, hair, facial identity, accessories, and background scenery. Soft neutral studio lighting, crisp anatomical proportions, full matching framing.',
  'pose-sketch':
    'Extract ONLY the exact human pose, body proportions, joint structure, and camera perspective from the reference image as clean black anatomical gesture lineart on a pure white paper background (#FFFFFF). Remove all clothing details, face identity, hair, shading, and background scenery. Minimal crisp construction lines suitable as a clean pose reference.',
  'costume-mannequin':
    'Extract ONLY the complete outfit, garments, layering, fabric textures, colors, footwear, and wearable accessories worn by the subject in the reference image. Render the complete outfit on an invisible ghost-mannequin standing cleanly centered on a pure solid warm-white background (#F7F6F2), strictly preserving the original visual medium and rendering style of the reference image (photorealistic studio fashion photography for photographic references, or matching 2D anime/illustration/3D rendering style for illustrated or 3D references). Faithfully preserve the primary visible orientation of the outfit shown in the reference (front view if facing forward, back view if showing back details, cleanly straightened and balanced without inventing unseen reverse-side designs), with footwear placed neatly upright side-by-side in consistent anatomical orientation. Completely remove the human head, face, hair, skin, hands, limbs, and all background scenery. Even soft neutral lighting.',
  'costume-flatlay':
    'Extract ONLY the complete outfit, garments, footwear, and wearable accessories from the reference image and arrange every piece neatly separated in a clean overhead flat-lay (knolling) layout on a plain solid warm-white surface (#F7F6F2), strictly preserving the original visual medium and rendering style of the reference image (photorealistic overhead lookbook photography for photographic references, or matching 2D anime/illustration/3D art style for illustrated or 3D references). Lay garments flat, neatly smoothed and symmetrically aligned with footwear placed neatly upright side-by-side and accessories arranged cleanly beside them. Completely remove the person and original background. Crisp soft even overhead lighting, zero clutter.',
  'portrait-clean':
    'Create a standard vertical head-and-shoulders facial identity reference card of the subject from Reference Image 1 against a pure solid seamless white studio background (#FFFFFF). Strictly preserve 1:1 facial identity, bone structure, eye shape and color, natural facial appearance (keeping only subtle natural makeup if present), and baseline hairstyle, hair color, and bangs. Reset pose and expression completely: position the subject strictly front-facing, centered, looking straight into the camera at eye level with shoulders squared forward and a calm, relaxed, natural neutral expression (do NOT keep any original head tilt, turned angle, hand gestures, or dramatic expression). Frame tightly above the chest at the collarbone and upper-shoulder line like a clean beauty-and-hairstyle catalog headshot so no original outfit, collar, outerwear, or wardrobe details appear in the frame. Completely strip away the original environment background, colored or dramatic lighting, hats, headwear, sunglasses, masks, scarves, and oversized earrings. Use even, soft, neutral frontal studio lighting, strictly preserving the original visual medium and rendering style of Reference Image 1 (natural authentic skin texture for real-life photos, or matching anime/illustration/3D rendering fidelity for illustrated or 3D references). Pure solid white background (#FFFFFF), sharp crisp details, no text, no labels, no borders, no watermarks.',
  'portrait-mood':
    'Extract a clean close-up portrait mood and lighting reference of the subject from the reference image: faithfully preserve the facial charm, hairstyle, expression, key-light direction, rim light, color temperature, and original visual medium/rendering style, while simplifying distracting background clutter into a smooth matching atmospheric backdrop gradient.',
  'scene-clean':
    'Extract ONLY the background environment, setting, surfaces, props fixed in the scene, perspective geometry, and natural environmental lighting from the reference image, strictly matching the original visual medium and art style. Completely remove ALL foreground people, characters, human figures, and their cast shadows, seamlessly inpainting the occluded environment behind them at the exact same camera angle and framing so the entire scene is a pristine, uninhabited location plate ready to be reused as a background reference.',
  'scene-wide':
    'Extract ONLY the background environment from the reference image and expand the camera perspective outward into a wider establishing shot (zooming out to reveal more surrounding floor/ground plane, walls, skyline, or natural scenery while strictly matching the original location, lighting, atmosphere, color palette, and visual medium/art style). Completely remove ALL foreground people, characters, and their cast shadows, leaving generous open midground space so a full-body subject can be naturally placed into this scene.',
}

export interface SheetLayoutOptionMeta {
  label: string
  subtitle: string
  enabled: boolean
}

export interface SheetPoseOptionMeta {
  label: string
  hint: string
  enabled: boolean
}

export interface SheetAddonOptionMeta {
  label: string
  enabled: boolean
}

export interface StickerStyleOptionMeta {
  label: string
  hint: string
  enabled: boolean
}

export interface ConfigurableStickerTheme {
  id: string
  label: string
  cells: StickerCellScript[]
}

export interface KitSheetPromptOverrides {
  headerPrompt: string
  fullBodyIdentityClause: string
  bustIdentityClause: string
  blueprintGuideClause: string
  footerPrompt: string
  layouts: Record<SheetLayoutId, string>
  layoutMeta: Record<SheetLayoutId, SheetLayoutOptionMeta>
  poses: Record<SheetPoseSpecId, string>
  poseMeta: Record<SheetPoseSpecId, SheetPoseOptionMeta>
  addonPrefixes: Record<SheetAddonId, string>
  addonMeta: Record<SheetAddonId, SheetAddonOptionMeta>
  addonOptions: Record<SheetAddonId, SheetAddonSubOption[]>
}

export interface KitStickerPromptOverrides {
  gridHeaderTemplate: string
  gridRulesClause: string
  singleCellHeaderTemplate: string
  singleCellRulesClause: string
  styles: Record<StickerStyleId, string>
  styleMeta: Record<StickerStyleId, StickerStyleOptionMeta>
  themes: ConfigurableStickerTheme[]
}

export interface ToolPromptTemplatesConfig {
  characterSheet: KitSheetPromptOverrides
  stickers: KitStickerPromptOverrides
  extract: Record<ExtractPresetId, string>
}

/** 面向前端下发的公开选项目录（严格剥离所有英文生图指令 promptEn / promptCore 等） */
export interface PublicToolCatalog {
  sheetLayouts: Array<{
    id: SheetLayoutId
    label: string
    subtitle: string
    enabled: boolean
  }>
  sheetPoses: Array<{
    id: SheetPoseSpecId
    label: string
    hint: string
    enabled: boolean
  }>
  sheetAddons: Array<{
    id: SheetAddonId
    label: string
    enabled: boolean
    subOptions: Array<{
      id: string
      label: string
      defaultSelected: boolean
      fullBodyOnly?: boolean
    }>
  }>
  stickerStyles: Array<{
    id: StickerStyleId
    label: string
    hint: string
    enabled: boolean
  }>
  stickerThemes: ConfigurableStickerTheme[]
}

export function createDefaultToolPromptTemplates(): ToolPromptTemplatesConfig {
  const layouts = {} as Record<SheetLayoutId, string>
  const layoutMeta = {} as Record<SheetLayoutId, SheetLayoutOptionMeta>
  for (const item of SHEET_LAYOUTS) {
    layouts[item.id] = item.promptCore
    layoutMeta[item.id] = { label: item.label, subtitle: item.subtitle, enabled: true }
  }
  const poses = {} as Record<SheetPoseSpecId, string>
  const poseMeta = {} as Record<SheetPoseSpecId, SheetPoseOptionMeta>
  for (const item of SHEET_POSE_SPECS) {
    poses[item.id] = item.promptDirective
    poseMeta[item.id] = { label: item.label, hint: item.hint, enabled: true }
  }
  const addonPrefixes = {} as Record<SheetAddonId, string>
  const addonMeta = {} as Record<SheetAddonId, SheetAddonOptionMeta>
  const addonOptions = {} as Record<SheetAddonId, SheetAddonSubOption[]>
  for (const item of SHEET_ADDONS) {
    addonPrefixes[item.id] = item.promptPrefix
    addonMeta[item.id] = { label: item.label, enabled: true }
    addonOptions[item.id] = item.subOptions.map((opt) => ({
      id: opt.id,
      label: opt.label,
      promptEn: opt.promptEn,
      defaultSelected: item.defaultOptionIds.includes(opt.id),
      ...(opt.fullBodyOnly ? { fullBodyOnly: true } : {}),
    }))
  }
  const styles = {} as Record<StickerStyleId, string>
  const styleMeta = {} as Record<StickerStyleId, StickerStyleOptionMeta>
  for (const item of STICKER_STYLES) {
    styles[item.id] = item.promptDirective
    styleMeta[item.id] = { label: item.label, hint: item.hint, enabled: true }
  }

  return {
    characterSheet: {
      headerPrompt:
        'Create a production-grade {{ratio}} multi-view character reference sheet strictly based on the exact subject in Reference Image 1.',
      fullBodyIdentityClause:
        'Strictly preserve 100% consistent identity, facial features, eye color, hairstyle, hair color, silhouette proportions, outfit design, colors, textures, footwear, and the EXACT original visual medium and rendering style of Reference Image 1 across every view (if Reference Image 1 is a real-life photograph, render natural photorealistic studio photography with authentic skin and fabric textures — NEVER convert it into cartoon, anime, 2D illustration, or 3D CGI; if it is anime, illustration, or 3D, match that exact rendering style).',
      bustIdentityClause:
        'Strictly preserve 100% consistent identity, facial features, eye color, hairstyle, hair color, upper collar styling, and the EXACT original visual medium and rendering style of Reference Image 1 across every view (if Reference Image 1 is a real-life photograph, render natural photorealistic studio photography with authentic skin and hair textures — NEVER convert it into cartoon, anime, 2D illustration, or 3D CGI; if it is anime, illustration, or 3D, match that exact rendering style).',
      blueprintGuideClause:
        'Follow the exact spatial zone layout shown in Reference Image 2 (the wireframe blueprint diagram) to position each module cleanly with zero overlap. IMPORTANT: Reference Image 2 is ONLY a spatial placement blueprint — DO NOT draw any rectangular boxes, dashed lines, colored frames, zone numbers, or English labels from Reference Image 2 in the final image.',
      footerPrompt:
        'Strictly match the original visual medium and rendering fidelity of Reference Image 1 (photorealistic studio photography for photographic references, or matching art style for illustrated references), pure solid white background (#FFFFFF), sharp crisp details, no random text, no garbled letters, no watermarks, no drawn borders or boxes.',
      layouts,
      layoutMeta,
      poses,
      poseMeta,
      addonPrefixes,
      addonMeta,
      addonOptions,
    },
    stickers: {
      gridHeaderTemplate:
        'Create an exact symmetrical {{rows}} rows by {{cols}} columns grid ({{count}} equal rectangular cells, no grid border lines) of {{style}}, strictly featuring the exact same character from the reference image.',
      gridRulesClause:
        'Maintain 100% consistent hairstyle, hair color, eye color, and recognizable outfit details across every single cell. Pure solid flat white background (#FFFFFF) in every cell with generous white margin around each character so every cell can be cleanly sliced and keyed to transparent PNG. STRICTLY NO TEXT, NO LETTERS, NO CHINESE CHARACTERS, NO SPEECH BUBBLES anywhere in the image (text will be added later).',
      singleCellHeaderTemplate:
        'Create a SINGLE standalone 1:1 square sticker image (NOT a grid, only 1 centered character) of {{style}}, strictly featuring the exact same character from the reference image.',
      singleCellRulesClause:
        'Pure solid flat white background (#FFFFFF) with generous clean white margin around the character for clean transparent PNG cutout. STRICTLY NO TEXT, NO LETTERS, NO CHINESE CHARACTERS, NO SPEECH BUBBLES anywhere in the image.',
      styles,
      styleMeta,
      themes: STICKER_THEMES.map((t) => ({
        id: t.id,
        label: t.label,
        cells: t.cells.map((c) => ({ action: c.action, caption: c.caption })),
      })),
    },
    extract: { ...DEFAULT_EXTRACT_PROMPTS },
  }
}

export function mergeToolPromptTemplates(
  raw?: Partial<ToolPromptTemplatesConfig> | Record<string, unknown> | null,
  options?: { preserveWhitespace?: boolean }
): ToolPromptTemplatesConfig {
  const defaults = createDefaultToolPromptTemplates()
  if (!raw || typeof raw !== 'object') return defaults
  const src = raw as Record<string, unknown>
  const keepWs = Boolean(options?.preserveWhitespace)

  const pickStr = (val: unknown, fallback: string, maxLen = 2000): string => {
    if (typeof val !== 'string') return fallback
    const clean = keepWs ? val.slice(0, maxLen) : val.trim().slice(0, maxLen)
    return keepWs ? clean : clean || fallback
  }

  const pickRecord = <K extends string>(
    rawObj: unknown,
    fallbackRec: Record<K, string>,
    maxLen = 2000
  ): Record<K, string> => {
    const out = { ...fallbackRec }
    if (!rawObj || typeof rawObj !== 'object') return out
    const rec = rawObj as Record<string, unknown>
    for (const key of Object.keys(fallbackRec) as K[]) {
      out[key] = pickStr(rec[key], fallbackRec[key], maxLen)
    }
    return out
  }

  const rawSheet =
    src.characterSheet && typeof src.characterSheet === 'object'
      ? (src.characterSheet as Record<string, unknown>)
      : {}
  const rawStickers =
    src.stickers && typeof src.stickers === 'object'
      ? (src.stickers as Record<string, unknown>)
      : {}

  // 合并视图/站姿/特写/画风展示元数据
  const layoutMeta = { ...defaults.characterSheet.layoutMeta }
  if (rawSheet.layoutMeta && typeof rawSheet.layoutMeta === 'object') {
    const rec = rawSheet.layoutMeta as Record<string, unknown>
    for (const id of Object.keys(layoutMeta) as SheetLayoutId[]) {
      const m = rec[id] && typeof rec[id] === 'object' ? (rec[id] as Record<string, unknown>) : null
      if (!m) continue
      layoutMeta[id] = {
        label: pickStr(m.label, layoutMeta[id].label, 30),
        subtitle: pickStr(m.subtitle, layoutMeta[id].subtitle, 40),
        enabled: typeof m.enabled === 'boolean' ? m.enabled : layoutMeta[id].enabled,
      }
    }
  }

  const poseMeta = { ...defaults.characterSheet.poseMeta }
  if (rawSheet.poseMeta && typeof rawSheet.poseMeta === 'object') {
    const rec = rawSheet.poseMeta as Record<string, unknown>
    for (const id of Object.keys(poseMeta) as SheetPoseSpecId[]) {
      const m = rec[id] && typeof rec[id] === 'object' ? (rec[id] as Record<string, unknown>) : null
      if (!m) continue
      poseMeta[id] = {
        label: pickStr(m.label, poseMeta[id].label, 24),
        hint: pickStr(m.hint, poseMeta[id].hint, 60),
        enabled: typeof m.enabled === 'boolean' ? m.enabled : poseMeta[id].enabled,
      }
    }
  }

  const addonMeta = { ...defaults.characterSheet.addonMeta }
  if (rawSheet.addonMeta && typeof rawSheet.addonMeta === 'object') {
    const rec = rawSheet.addonMeta as Record<string, unknown>
    for (const id of Object.keys(addonMeta) as SheetAddonId[]) {
      const m = rec[id] && typeof rec[id] === 'object' ? (rec[id] as Record<string, unknown>) : null
      if (!m) continue
      addonMeta[id] = {
        label: pickStr(m.label, addonMeta[id].label, 24),
        enabled: typeof m.enabled === 'boolean' ? m.enabled : addonMeta[id].enabled,
      }
    }
  }

  const addonOptions = { ...defaults.characterSheet.addonOptions }
  if (rawSheet.addonOptions && typeof rawSheet.addonOptions === 'object') {
    const rec = rawSheet.addonOptions as Record<string, unknown>
    for (const id of Object.keys(addonOptions) as SheetAddonId[]) {
      const arr = rec[id]
      if (!Array.isArray(arr)) continue
      const baseSubOptMap = new Map(
        (SHEET_ADDONS.find((a) => a.id === id)?.subOptions ?? []).map((o) => [o.id, o])
      )
      const seen = new Set<string>()
      const parsed: SheetAddonSubOption[] = []
      for (let i = 0; i < Math.min(arr.length, 30); i++) {
        const item = arr[i]
        if (!item || typeof item !== 'object') continue
        const obj = item as Record<string, unknown>
        const optId =
          typeof obj.id === 'string' && obj.id.trim()
            ? obj.id.trim().slice(0, 40)
            : `opt_${i + 1}`
        if (seen.has(optId)) continue
        const label =
          typeof obj.label === 'string'
            ? (keepWs ? obj.label : obj.label.trim()).slice(0, 24)
            : ''
        const promptEn =
          typeof obj.promptEn === 'string'
            ? (keepWs ? obj.promptEn : obj.promptEn.trim()).slice(0, 400)
            : ''
        if (!keepWs && (!label || !promptEn)) continue
        seen.add(optId)
        const isFullBodyOnly =
          typeof obj.fullBodyOnly === 'boolean'
            ? obj.fullBodyOnly
            : Boolean(baseSubOptMap.get(optId)?.fullBodyOnly)
        parsed.push({
          id: optId,
          label,
          promptEn,
          defaultSelected: Boolean(obj.defaultSelected),
          ...(isFullBodyOnly ? { fullBodyOnly: true } : {}),
        })
      }
      if (parsed.length > 0 || keepWs) {
        addonOptions[id] = parsed
      }
    }
  }

  const styleMeta = { ...defaults.stickers.styleMeta }
  if (rawStickers.styleMeta && typeof rawStickers.styleMeta === 'object') {
    const rec = rawStickers.styleMeta as Record<string, unknown>
    for (const id of Object.keys(styleMeta) as StickerStyleId[]) {
      const m = rec[id] && typeof rec[id] === 'object' ? (rec[id] as Record<string, unknown>) : null
      if (!m) continue
      styleMeta[id] = {
        label: pickStr(m.label, styleMeta[id].label, 24),
        hint: pickStr(m.hint, styleMeta[id].hint, 50),
        enabled: typeof m.enabled === 'boolean' ? m.enabled : styleMeta[id].enabled,
      }
    }
  }

  let themes = defaults.stickers.themes
  if (Array.isArray(rawStickers.themes)) {
    const seenTheme = new Set<string>()
    const parsedThemes: ConfigurableStickerTheme[] = []
    for (let i = 0; i < Math.min(rawStickers.themes.length, 16); i++) {
      const item = rawStickers.themes[i]
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const tid =
        typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 40) : `theme_${i + 1}`
      if (seenTheme.has(tid)) continue
      const label =
        typeof obj.label === 'string' ? (keepWs ? obj.label : obj.label.trim()).slice(0, 20) : ''
      if (!keepWs && !label) continue
      const rawCells = Array.isArray(obj.cells) ? obj.cells : []
      const cells: StickerCellScript[] = []
      for (let c = 0; c < Math.min(rawCells.length, 16); c++) {
        const cell = rawCells[c]
        if (!cell || typeof cell !== 'object') continue
        const cObj = cell as Record<string, unknown>
        const caption =
          typeof cObj.caption === 'string'
            ? (keepWs ? cObj.caption : cObj.caption.trim()).slice(0, 16)
            : ''
        const action =
          typeof cObj.action === 'string'
            ? (keepWs ? cObj.action : cObj.action.trim()).slice(0, 80)
            : ''
        if (!keepWs && !caption && !action) continue
        cells.push({ caption, action })
      }
      if (!keepWs && cells.length === 0) continue
      seenTheme.add(tid)
      parsedThemes.push({ id: tid, label, cells })
    }
    if (parsedThemes.length > 0 || keepWs) {
      themes = parsedThemes
    }
  }

  const mergedExtract = pickRecord(src.extract, defaults.extract, 2500)
  // 旧版未改动的默认文案随配置保存入库时自动升级到新版标准正脸卡提示词
  if (!keepWs && mergedExtract['portrait-clean'] === LEGACY_EXTRACT_PORTRAIT_CLEAN_PROMPT) {
    mergedExtract['portrait-clean'] = defaults.extract['portrait-clean']
  }

  return {
    characterSheet: {
      headerPrompt: pickStr(rawSheet.headerPrompt, defaults.characterSheet.headerPrompt),
      fullBodyIdentityClause: pickStr(
        rawSheet.fullBodyIdentityClause,
        defaults.characterSheet.fullBodyIdentityClause
      ),
      bustIdentityClause: pickStr(
        rawSheet.bustIdentityClause,
        defaults.characterSheet.bustIdentityClause
      ),
      blueprintGuideClause: pickStr(
        rawSheet.blueprintGuideClause,
        defaults.characterSheet.blueprintGuideClause
      ),
      footerPrompt: pickStr(rawSheet.footerPrompt, defaults.characterSheet.footerPrompt),
      layouts: pickRecord(rawSheet.layouts, defaults.characterSheet.layouts),
      layoutMeta,
      poses: pickRecord(rawSheet.poses, defaults.characterSheet.poses),
      poseMeta,
      addonPrefixes: pickRecord(rawSheet.addonPrefixes, defaults.characterSheet.addonPrefixes),
      addonMeta,
      addonOptions,
    },
    stickers: {
      gridHeaderTemplate: pickStr(
        rawStickers.gridHeaderTemplate,
        defaults.stickers.gridHeaderTemplate
      ),
      gridRulesClause: pickStr(rawStickers.gridRulesClause, defaults.stickers.gridRulesClause),
      singleCellHeaderTemplate: pickStr(
        rawStickers.singleCellHeaderTemplate,
        defaults.stickers.singleCellHeaderTemplate
      ),
      singleCellRulesClause: pickStr(
        rawStickers.singleCellRulesClause,
        defaults.stickers.singleCellRulesClause
      ),
      styles: pickRecord(rawStickers.styles, defaults.stickers.styles),
      styleMeta,
      themes,
    },
    extract: mergedExtract,
  }
}

export function buildPublicToolCatalog(
  raw?: Partial<ToolPromptTemplatesConfig> | Record<string, unknown> | null
): PublicToolCatalog {
  const merged = mergeToolPromptTemplates(raw)
  return {
    sheetLayouts: SHEET_LAYOUTS.map((l) => ({
      id: l.id,
      label: merged.characterSheet.layoutMeta[l.id].label,
      subtitle: merged.characterSheet.layoutMeta[l.id].subtitle,
      enabled: merged.characterSheet.layoutMeta[l.id].enabled,
    })),
    sheetPoses: SHEET_POSE_SPECS.map((p) => ({
      id: p.id,
      label: merged.characterSheet.poseMeta[p.id].label,
      hint: merged.characterSheet.poseMeta[p.id].hint,
      enabled: merged.characterSheet.poseMeta[p.id].enabled,
    })),
    sheetAddons: SHEET_ADDONS.map((a) => ({
      id: a.id,
      label: merged.characterSheet.addonMeta[a.id].label,
      enabled: merged.characterSheet.addonMeta[a.id].enabled,
      subOptions: merged.characterSheet.addonOptions[a.id].map((o) => ({
        id: o.id,
        label: o.label,
        defaultSelected: Boolean(o.defaultSelected),
        ...(o.fullBodyOnly ? { fullBodyOnly: true } : {}),
      })),
    })),
    stickerStyles: STICKER_STYLES.map((s) => ({
      id: s.id,
      label: merged.stickers.styleMeta[s.id].label,
      hint: merged.stickers.styleMeta[s.id].hint,
      enabled: merged.stickers.styleMeta[s.id].enabled,
    })),
    stickerThemes: merged.stickers.themes.map((t) => ({
      id: t.id,
      label: t.label,
      cells: t.cells.map((c) => ({ caption: c.caption, action: c.action })),
    })),
  }
}

export function isExtractPresetId(val: unknown): val is ExtractPresetId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_EXTRACT_PROMPTS, val)
}

export function resolveExtractPresetPrompt(
  presetId: ExtractPresetId,
  overrides?: Partial<ToolPromptTemplatesConfig> | null
): string {
  return mergeToolPromptTemplates(overrides).extract[presetId] || DEFAULT_EXTRACT_PROMPTS[presetId]
}

export type KitGenerationPayload =
  | {
      kind: 'sheet'
      layoutId: SheetLayoutId
      poseSpecId: SheetPoseSpecId
      aspectRatio?: SheetAspectRatioId
      blocks: SheetBlueprintBlock[]
      addonSelections?: Partial<SheetAddonSelectionsMap>
      hasBlueprintGuideImage?: boolean
      extraNote?: string
      textConcept?: string
      textStyleHint?: string
    }
  | {
      kind: 'sticker-grid'
      gridId: StickerGridId
      styleId: StickerStyleId
      cells: StickerCellScript[]
      extraNote?: string
    }
  | {
      kind: 'sticker-cell'
      styleId: StickerStyleId
      action: string
      extraNote?: string
    }
  | {
      kind: 'two-shot'
      castCount: number
      layout: TwoShotLayoutId
      aspectRatio: TwoShotAspectRatioId
      styleMode: TwoShotStyleModeId
      hasCompositionRef?: boolean
      hasSceneRef?: boolean
      storyPrompt?: string
    }
  | {
      kind: 'cast-portrait'
      brief: string
    }

/** 服务端统一编译角色设定 / 表情包 / 多人合影结构化参数为最终生图提示词（自动套用后台可配置模板） */
export function compileKitGenerationPayload(
  payload: KitGenerationPayload,
  overrides?: Partial<ToolPromptTemplatesConfig> | null
): string {
  if (payload.kind === 'sheet') {
    return buildCharacterSheetPrompt({
      layoutId: payload.layoutId,
      poseSpecId: payload.poseSpecId,
      aspectRatio: payload.aspectRatio,
      blocks: Array.isArray(payload.blocks) ? payload.blocks : [],
      addonSelections: payload.addonSelections,
      hasBlueprintGuideImage: payload.hasBlueprintGuideImage,
      extraNote: payload.extraNote,
      textConcept: payload.textConcept,
      textStyleHint: payload.textStyleHint,
      overrides,
    })
  }
  if (payload.kind === 'sticker-grid') {
    return buildStickerGridPrompt({
      gridId: payload.gridId,
      styleId: payload.styleId,
      cells: Array.isArray(payload.cells) ? payload.cells : [],
      extraNote: payload.extraNote,
      overrides,
    })
  }
  if (payload.kind === 'two-shot') {
    return compileTwoShotDirective({
      castCount: payload.castCount ?? 2,
      layout: payload.layout ?? 'single',
      aspectRatio: payload.aspectRatio ?? '3:4',
      styleMode: payload.styleMode ?? 'preserve',
      hasCompositionRef: Boolean(payload.hasCompositionRef),
      hasSceneRef: Boolean(payload.hasSceneRef),
      storyPrompt: payload.storyPrompt,
    })
  }
  if (payload.kind === 'cast-portrait') {
    const cleanBrief = (payload.brief || '').replace(/\r\n?/g, '\n').trim().slice(0, 1200)
    return `Full-body character portrait of one original character standing naturally against a clean minimal light studio background, clear unobstructed face, hairstyle, and complete outfit details: ${cleanBrief}`
  }
  return buildSingleStickerCellPrompt({
    styleId: payload.styleId,
    action: payload.action || '',
    extraNote: payload.extraNote,
    overrides,
  })
}
