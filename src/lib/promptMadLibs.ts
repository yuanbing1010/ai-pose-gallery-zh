export type MadLibDimension = 'custom' | 'subject' | 'outfit' | 'scene' | 'lighting' | 'style' | 'shot'

export interface PromptMadLibSlot {
  id: string
  dimension: MadLibDimension
  label: string
  originalText: string
  start: number
  end: number
  isEnglish: boolean
  suggestions: readonly string[]
}

export interface DimensionCatalogEntry {
  dimension: Exclude<MadLibDimension, 'custom'>
  label: string
  colorHex: string
  zhPatterns: readonly string[]
  enPatterns: readonly string[]
  zhSuggestions: readonly string[]
  enSuggestions: readonly string[]
}

export const MADLIB_DIMENSIONS: readonly DimensionCatalogEntry[] = [
  {
    dimension: 'subject',
    label: '主体',
    colorHex: '#D9381E',
    zhPatterns: [
      '东亚年轻女性',
      '年轻女性',
      '时尚少女',
      '二次元少女',
      '银发少女',
      '黑长直少女',
      '少女',
      '女孩',
      '男生',
      '青年',
      '模特',
      '橘猫',
      '白猫',
      '猫咪',
      '柴犬',
      '小狗',
    ],
    enPatterns: [
      'a young East Asian woman',
      'a young woman',
      'a young girl',
      'anime girl',
      'fashion model',
      'young woman',
      'young man',
      'cyberpunk girl',
      'cute cat',
      'woman',
      'girl',
      'boy',
    ],
    zhSuggestions: ['短发冷艳少女', '黑长直温柔女孩', '银发少年', '复古港风模特', '橘猫'],
    enSuggestions: [
      'a stylish young woman',
      'a silver-haired anime girl',
      'a cool fashion model',
      'a young man with messy hair',
      'a fluffy orange cat',
    ],
  },
  {
    dimension: 'outfit',
    label: '穿搭',
    colorHex: '#9E5E0E',
    zhPatterns: [
      '新中式刺绣长裙',
      '解构西装剪裁',
      '白色羊绒大衣',
      '米白色羊绒风衣',
      '黑色长风衣',
      '白色衬衫',
      '白衬衫',
      '黑色皮衣',
      '皮夹克',
      '针织毛衣',
      '学院风制服',
      'JK制服',
      '水手服',
      '汉服',
      '旗袍',
      '连衣裙',
      '长裙',
      '晚礼服',
      '西装外套',
      '风衣',
      '卫衣',
      '牛仔外套',
    ],
    enPatterns: [
      'white linen shirt',
      'black leather jacket',
      'beige trench coat',
      'oversized blazer',
      'traditional hanfu',
      'silk evening dress',
      'school uniform',
      'white dress',
      'black dress',
      'knit sweater',
      'trench coat',
      'leather jacket',
      'denim jacket',
      'hoodie',
      'suit',
    ],
    zhSuggestions: ['米白色羊绒风衣', '深墨黑丝绸长裙', '利落黑色皮衣', '素雅新中式汉服', '慵懒针织毛衣'],
    enSuggestions: [
      'a tailored beige trench coat',
      'a matte black leather jacket',
      'a flowing ivory silk dress',
      'an oversized charcoal blazer',
      'a cozy cream knit sweater',
    ],
  },
  {
    dimension: 'scene',
    label: '场景',
    colorHex: '#19857B',
    zhPatterns: [
      '青石板古巷',
      '极简暖灰影棚背景',
      '复古木质咖啡馆',
      '落日天台',
      '海边木栈道',
      '东京街头',
      '雨夜街头',
      '都市天台',
      '海岸',
      '海边',
      '咖啡馆',
      '图书馆',
      '影棚背景',
      '影棚',
      '森林',
      '花海',
      '便利店',
      '地铁站',
      '古巷',
      '天台',
      '卧室',
    ],
    enPatterns: [
      'rainy Tokyo street',
      'minimalist studio backdrop',
      'cozy wooden cafe',
      'rooftop terrace',
      'neon-lit alley',
      'coastal boardwalk',
      'coffee shop',
      'city street',
      'studio background',
      'forest',
      'beach',
      'bedroom',
      'subway station',
      'library',
    ],
    zhSuggestions: ['落日海边栈道', '雨夜霓虹东京街头', '午后木质咖啡馆', '极简暖灰影棚', '秋日银杏林'],
    enSuggestions: [
      'a rain-slicked neon Tokyo street',
      'a sunlit vintage wooden cafe',
      'a breezy sunset coastal pier',
      'a minimalist warm gray studio',
      'an autumn forest clearing',
    ],
  },
  {
    dimension: 'lighting',
    label: '光影',
    colorHex: '#B45309',
    zhPatterns: [
      '黄昏海岸逆光',
      '伦勃朗侧光',
      '暖灯笼微光',
      '清冷青灰电影影调',
      '精准硬光',
      '日落逆光',
      '黄昏逆光',
      '清晨柔光',
      '午后窗影',
      '霓虹灯光',
      '暖金散景',
      '冷暖对比光',
      '自然日光',
      '逆光',
      '黄昏',
      '雨夜',
      '霓虹',
      '柔光',
      '硬光',
    ],
    enPatterns: [
      'golden hour backlighting',
      'Rembrandt studio lighting',
      'cinematic neon lighting',
      'soft window daylight',
      'dramatic rim lighting',
      'golden hour',
      'cinematic lighting',
      'soft daylight',
      'neon lights',
      'warm sunset light',
      'moonlight',
      'backlighting',
    ],
    zhSuggestions: ['日落暖金逆光', '雨夜冷暖霓虹光', '午后柔和窗影', '伦勃朗立体侧光', '阴天漫射柔光'],
    enSuggestions: [
      'warm golden-hour rim lighting',
      'moody tungsten and cyan neon lighting',
      'soft diffused afternoon window light',
      'dramatic 45-degree Rembrandt studio lighting',
      'clean overcast natural daylight',
    ],
  },
  {
    dimension: 'style',
    label: '画风',
    colorHex: '#6D28D9',
    zhPatterns: [
      '35mm 柯达胶片细腻颗粒',
      '高级杂志质感',
      '赛璐珞动画',
      '吉卜力手绘水彩',
      '柯达胶片',
      '富士胶片',
      '电影剧照',
      '黑白银盐',
      '油画厚涂',
      '水彩插画',
      '国风工笔',
      '二次元立绘',
      '3D盲盒粘土',
      '写实摄影',
      '胶片感',
      '拍立得',
    ],
    enPatterns: [
      '35mm Kodak film grain',
      'editorial magazine photography',
      'Studio Ghibli watercolor',
      '90s cel-shaded anime',
      'medium format photography',
      '35mm film',
      'photorealistic',
      'watercolor illustration',
      'oil painting',
      'anime style',
      'cyberpunk art',
      'polaroid photo',
    ],
    zhSuggestions: ['35mm 复古柯达胶片', '高定编辑部杂志棚拍', '手绘水彩动画质感', '90年代赛璐珞胶片', '高反差银盐黑白'],
    enSuggestions: [
      '35mm Kodak Portra film grain',
      'high-fashion editorial photography',
      'hand-painted gouache anime frame',
      '90s retro cel-shaded OVA style',
      'silver-gelatin monochrome print',
    ],
  },
  {
    dimension: 'shot',
    label: '镜头',
    colorHex: '#2563EB',
    zhPatterns: [
      '浅景深',
      '特写镜头',
      '半身特写',
      '全身照',
      '低角度仰拍',
      '俯拍视角',
      '回眸',
      '特写',
      '半身',
      '全身',
      '仰拍',
      '俯拍',
      '广角',
    ],
    enPatterns: [
      'shallow depth of field',
      'extreme close-up',
      'low-angle shot',
      'high-angle shot',
      'medium shot',
      'full body shot',
      'close-up',
      'wide angle',
      'full body',
      'portrait shot',
      'bokeh',
    ],
    zhSuggestions: ['85mm 浅景深特写', '半身电影构图', '低角度广角全身', '俯拍生活感构图', '回眸抓拍视角'],
    enSuggestions: [
      '85mm shallow depth of field close-up',
      'cinematic waist-up medium shot',
      'low-angle full-body editorial framing',
      'candid over-the-shoulder shot',
      'wide architectural framing',
    ],
  },
]

const DIMENSION_META_BY_ID: Record<MadLibDimension, { label: string; colorHex: string }> = {
  custom: { label: '槽位', colorHex: '#D9381E' },
  subject: { label: '主体', colorHex: '#D9381E' },
  outfit: { label: '穿搭', colorHex: '#C87D20' },
  scene: { label: '场景', colorHex: '#19857B' },
  lighting: { label: '光影', colorHex: '#B45309' },
  style: { label: '画风', colorHex: '#6D28D9' },
  shot: { label: '镜头', colorHex: '#2563EB' },
}

export function getMadLibDimensionMeta(dim: MadLibDimension) {
  return DIMENSION_META_BY_ID[dim]
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function looksMostlyEnglish(text: string): boolean {
  const asciiLetters = (text.match(/[A-Za-z]/g) || []).length
  const cjkChars = (text.match(/[\u4e00-\u9fff]/g) || []).length
  return asciiLetters > cjkChars * 2
}

/**
 * 从任意中/英文提示词中提取可一键替换的填空槽位（支持显式 `[槽位]` / `【槽位】` / `{槽位}` 及自由文本关键词自动识别）
 */
export function parsePromptMadLibs(prompt: string, maxSlots = 8): PromptMadLibSlot[] {
  if (!prompt || !prompt.trim()) return []
  const occupied: Array<{ start: number; end: number }> = []
  const slots: PromptMadLibSlot[] = []

  const overlaps = (start: number, end: number) =>
    occupied.some((r) => !(end <= r.start || start >= r.end))

  // Pass 1: 显式括号占位符 [xxx] / 【xxx】 / {xxx}
  const bracketRe = /\[([^[\]\n]{1,36})\]|【([^【】\n]{1,36})】|\{([^{}\n]{1,36})\}/g
  let m: RegExpExecArray | null
  while ((m = bracketRe.exec(prompt)) !== null && slots.length < maxSlots) {
    const inner = (m[1] || m[2] || m[3] || '').trim()
    if (!inner) continue
    const start = m.index
    const end = start + m[0].length
    if (overlaps(start, end)) continue

    const isEn = looksMostlyEnglish(inner)
    occupied.push({ start, end })
    slots.push({
      id: `slot_${start}_${end}`,
      dimension: 'custom',
      label: inner.length <= 6 ? inner : '槽位',
      originalText: m[0],
      start,
      end,
      isEnglish: isEn,
      suggestions: isEn
        ? ['cinematic golden hour', 'soft editorial portrait', 'cyberpunk neon rain']
        : ['米白色羊绒风衣', '雨夜霓虹街头', '日落暖金逆光', '35mm 复古胶片'],
    })
  }

  // Pass 2: 自由文本语义关键词自动识别（每个维度优先命中 1 个最具代表性的词）
  const isPromptEnglish = looksMostlyEnglish(prompt)
  for (const dim of MADLIB_DIMENSIONS) {
    if (slots.length >= maxSlots) break
    const orderedPatterns = isPromptEnglish
      ? [...dim.enPatterns, ...dim.zhPatterns]
      : [...dim.zhPatterns, ...dim.enPatterns]

    for (const pattern of orderedPatterns) {
      const isAscii = /^[A-Za-z0-9\s-]+$/.test(pattern)
      const re = isAscii
        ? new RegExp(`\\b${escapeRegExp(pattern)}\\b`, 'i')
        : new RegExp(escapeRegExp(pattern))
      const match = re.exec(prompt)
      if (!match) continue
      const start = match.index
      const end = start + match[0].length
      if (overlaps(start, end)) continue

      occupied.push({ start, end })
      slots.push({
        id: `slot_${dim.dimension}_${start}`,
        dimension: dim.dimension,
        label: dim.label,
        originalText: match[0],
        start,
        end,
        isEnglish: isAscii,
        suggestions: isAscii ? dim.enSuggestions : dim.zhSuggestions,
      })
      break
    }
  }

  return slots.sort((a, b) => a.start - b.start)
}

/**
 * 按原始字符偏移量从右向左精准替换槽位文本，保证其余正文、标点与换行 100% 不破坏
 */
export function applyPromptMadLibReplacements(
  sourcePrompt: string,
  slots: ReadonlyArray<PromptMadLibSlot>,
  values: Readonly<Record<string, string>>
): string {
  if (slots.length === 0) return sourcePrompt
  const sortedDesc = [...slots].sort((a, b) => b.start - a.start)
  let out = sourcePrompt
  for (const slot of sortedDesc) {
    const nextVal = values[slot.id]
    if (typeof nextVal !== 'string') continue
    const clean = nextVal.trim()
    if (!clean || clean === slot.originalText) continue
    out = out.slice(0, slot.start) + clean + out.slice(slot.end)
  }
  return out
}

export function stripBrackets(text: string): string {
  return text.replace(/^[[【{]+|[\]】}]+$/g, '')
}
