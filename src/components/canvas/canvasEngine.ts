import { isContainCostumeSource } from '@/lib/costumeSources'
import { poseImagePath, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import type {
  CostumeItem,
  ExtraReferenceImage,
  GenerationHistoryItem,
  PortraitItem,
  PoseItem,
  RecipeState,
} from '@/types/gallery'
import type {
  CanvasAssetNode,
  CanvasEdge,
  CanvasGroupNode,
  CanvasImageNode,
  CanvasNode,
  CanvasProject,
  CanvasTextNode,
} from './types'

export const CANVAS_PROJECTS_IDB_KEY = 'castdeck_infinite_canvas_projects_v2'

export const OPTICS_PRESETS = [
  {
    name: 'Portra 400 胶片',
    text: '柯达 Portra 400 中画幅胶片拍摄，细腻自然颗粒，暖调高光晕染，85mm f/1.4 浅景深',
  },
  {
    name: '黄金逆光发丝',
    text: '黄金时刻落日逆光勾边，发丝透亮柔光，微尘浮光粒子，浓郁琥珀高光层次',
  },
  {
    name: '徕卡影棚雕光',
    text: '徕卡影棚雕塑感主光，深邃哑光背景，高定杂志明暗对比，焦内锐利通透',
  },
  {
    name: '35mm 电影宽幅',
    text: '35mm 变形宽银幕电影静帧质感，薄雾空气感，克制光学眩光，院线级调色',
  },
  {
    name: '新海诚清透绘景',
    text: '日系清透动画主视觉质感，通透云影绘景，细腻利落线稿，阳光漫反射高光',
  },
] as const

export const ATMOS_PRESETS = [
  {
    name: '雨夜京都石巷',
    text: '薄暮雨后京都石板小巷，湿润青石映出暖色纸灯笼倒影，静谧诗意氛围',
  },
  {
    name: '巴黎午后画室',
    text: '阳光斜照的巴黎高窗老画室，亚麻垂帘微动，柔和建筑窗格投影',
  },
  {
    name: '东京微雾天台',
    text: '蓝调时刻的东京微雾天台，远眺暖金城市天际线，微风轻拂衣角',
  },
  {
    name: '新中式金箔厅堂',
    text: '东方雅致新中式厅堂，屏风隐约透出金箔微光，沉静克制的画册质感',
  },
] as const

export function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function getNodeDimensions(
  node: CanvasNode,
  measuredHeights?: ReadonlyMap<string, number>
): { width: number; height: number } {
  if (node.kind === 'group') {
    return { width: Math.max(280, node.width), height: Math.max(220, node.height) }
  }
  const width = node.kind === 'text' ? 276 : node.kind === 'asset' ? 236 : 320
  const measured = measuredHeights?.get(node.id)
  if (typeof measured === 'number' && Number.isFinite(measured) && measured > 60) {
    return { width, height: Math.round(measured) }
  }
  if (node.kind === 'text') {
    return { width, height: 208 }
  }
  if (node.kind === 'asset') {
    return { width, height: 288 }
  }
  // image / generator node realistic height (includes controls & status banners)
  const fallbackHeight = node.resultUrl
    ? 592
    : node.status === 'failed' && node.errorMessage
      ? 452
      : 412
  return { width, height: fallbackHeight }
}

export function getPortCoords(
  node: CanvasNode,
  side: 'in' | 'out',
  measuredHeights?: ReadonlyMap<string, number>
): { x: number; y: number } {
  const { width, height } = getNodeDimensions(node, measuredHeights)
  return {
    x: side === 'in' ? node.x : node.x + width,
    y: node.y + Math.min(118, Math.round(height * 0.42)),
  }
}

export function buildBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(68, Math.abs(x2 - x1) * 0.48)
  // Avoid 0-height bounding box so SVG objectBoundingBox gradients stay visible on horizontal edges
  const safeY2 = Math.abs(y2 - y1) < 0.5 ? y2 + 0.5 : y2
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${safeY2}, ${x2} ${safeY2}`
}

export function getBezierMidpoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { x: number; y: number } {
  const dx = Math.max(68, Math.abs(x2 - x1) * 0.48)
  const cx1 = x1 + dx
  const cx2 = x2 - dx
  // Cubic Bezier evaluated at t = 0.5
  return {
    x: 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2,
    y: 0.125 * y1 + 0.375 * y1 + 0.375 * y2 + 0.125 * y2,
  }
}

/** 预构建节点 -> 所属编组映射，供批量环路检测复用（避免每节点 O(G×N) 重建） */
export function buildGroupMemberMap(
  nodes?: CanvasNode[],
  measuredHeights?: ReadonlyMap<string, number>
): Map<string, string[]> {
  const memberToGroups = new Map<string, string[]>()
  if (nodes && nodes.length > 0) {
    for (const n of nodes) {
      if (n.kind !== 'group') continue
      for (const mid of getGroupMemberIds(n, nodes, measuredHeights)) {
        const list = memberToGroups.get(mid)
        if (list) list.push(n.id)
        else memberToGroups.set(mid, [n.id])
      }
    }
  }
  return memberToGroups
}

/** 防止自由连线形成循环（含编组成员隐式流向的完整有向图校验） */
export function wouldCreateCycle(
  edges: CanvasEdge[],
  fromId: string,
  toId: string,
  nodes?: CanvasNode[],
  measuredHeights?: ReadonlyMap<string, number>,
  precomputedMemberToGroups?: ReadonlyMap<string, string[]>
): boolean {
  if (fromId === toId) return true
  const memberToGroups = precomputedMemberToGroups ?? buildGroupMemberMap(nodes, measuredHeights)

  const visited = new Set<string>([toId])
  const queue = [toId]
  let head = 0
  while (head < queue.length) {
    const curr = queue[head++]!
    for (const e of edges) {
      if (e.fromId !== curr) continue
      if (e.toId === fromId) return true
      if (!visited.has(e.toId)) {
        visited.add(e.toId)
        queue.push(e.toId)
      }
    }
    const parentGroups = memberToGroups.get(curr)
    if (parentGroups) {
      for (const gid of parentGroups) {
        if (gid === fromId) return true
        if (!visited.has(gid)) {
          visited.add(gid)
          queue.push(gid)
        }
      }
    }
  }
  return false
}

/** 判断节点中心点是否落在某个编组容器内 */
export function isNodeInsideGroup(
  node: CanvasNode,
  group: CanvasGroupNode,
  measuredHeights?: ReadonlyMap<string, number>
): boolean {
  if (node.id === group.id || node.kind === 'group') return false
  const dims = getNodeDimensions(node, measuredHeights)
  const cx = node.x + dims.width / 2
  const cy = node.y + dims.height / 2
  return (
    cx >= group.x &&
    cx <= group.x + group.width &&
    cy >= group.y &&
    cy <= group.y + group.height
  )
}

export function getGroupMemberIds(
  group: CanvasGroupNode,
  nodes: CanvasNode[],
  measuredHeights?: ReadonlyMap<string, number>
): string[] {
  return nodes.filter((n) => isNodeInsideGroup(n, group, measuredHeights)).map((n) => n.id)
}

export interface UpstreamPreviewItem {
  nodeId: string
  kind: 'text' | 'image'
  label: string
  thumbUrl?: string
}

export interface ResolvedGenerationInputs {
  combinedPrompt: string
  recipe: RecipeState
  refCount: number
  previews: UpstreamPreviewItem[]
  truncatedRefCount: number
  pendingImageNodeCount: number
}

/**
 * 收集某个生图节点的全部直连上游节点（若上游为编组，则自动展开该编组内的全部节点）。
 * - 文本节点 → 拼接为画面描述
 * - 参考素材节点与已出图的生图节点 → 组装为参考输入
 */
export function resolveUpstreamInputs(
  targetNode: CanvasImageNode,
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  measuredHeights?: ReadonlyMap<string, number>
): ResolvedGenerationInputs {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]))
  const directSourceIds = edges.filter((e) => e.toId === targetNode.id).map((e) => e.fromId)

  const expandedNodes: CanvasNode[] = []
  const seen = new Set<string>([targetNode.id])
  const pushNode = (n: CanvasNode | undefined) => {
    if (!n || n.muted || seen.has(n.id)) return
    seen.add(n.id)
    if (n.kind === 'group') {
      const members = nodes
        .filter((m) => isNodeInsideGroup(m, n, measuredHeights) && !m.muted)
        .sort((a, b) => a.y - b.y || a.x - b.x)
      for (const m of members) pushNode(m)
      return
    }
    expandedNodes.push(n)
  }

  for (const sid of directSourceIds) {
    pushNode(nodeMap.get(sid))
  }

  // 按视觉从上到下排序，确保画面描述顺序与画布阅读习惯一致
  expandedNodes.sort((a, b) => a.y - b.y || a.x - b.x)

  const promptParts: string[] = []
  const recipe: RecipeState = {
    portrait: null,
    costume: null,
    pose: null,
    extraImages: [],
  }
  const extraImages: ExtraReferenceImage[] = []
  const previews: UpstreamPreviewItem[] = []
  let pendingImageNodeCount = 0

  for (const n of expandedNodes) {
    if (n.kind === 'text') {
      const cleaned = n.text.trim()
      if (cleaned) {
        promptParts.push(cleaned)
        previews.push({ nodeId: n.id, kind: 'text', label: n.title })
      }
      continue
    }

    if (n.kind === 'asset') {
      if (n.sourceKind === 'pose' && n.poseItem && !recipe.pose) {
        const useDepth = Boolean(n.useDepth)
        recipe.pose = { ...n.poseItem, useDepth }
        previews.push({
          nodeId: n.id,
          kind: 'image',
          label: n.caption || n.title,
          thumbUrl: poseThumbPath(n.poseItem, useDepth),
        })
      } else if (n.sourceKind === 'costume' && n.costumeItem && !recipe.costume) {
        recipe.costume = n.costumeItem
        previews.push({
          nodeId: n.id,
          kind: 'image',
          label: n.caption || n.title,
          thumbUrl: referenceImageUrl(n.costumeItem.缩略图),
        })
      } else if (n.sourceKind === 'portrait' && n.portraitItem && !recipe.portrait) {
        recipe.portrait = n.portraitItem
        previews.push({
          nodeId: n.id,
          kind: 'image',
          label: n.caption || n.title,
          thumbUrl: referenceImageUrl(n.portraitItem.缩略图),
        })
      } else {
        const url =
          n.sourceKind === 'pose' && n.poseItem
            ? referenceImageUrl(poseImagePath(n.poseItem, Boolean(n.useDepth)))
            : n.fullUrl || n.thumbUrl
        if (url || n.r2Key) {
          extraImages.push({
            id: n.id,
            name: n.caption || n.title,
            url,
            ...(n.r2Key ? { r2Key: n.r2Key } : {}),
          })
          previews.push({
            nodeId: n.id,
            kind: 'image',
            label: n.caption || n.title,
            thumbUrl: n.thumbUrl || url,
          })
        }
      }
      continue
    }

    if (n.kind === 'image') {
      if (n.resultUrl || n.resultR2Key) {
        extraImages.push({
          id: n.id,
          name: n.title || '上游成图',
          url: n.resultUrl || '',
          ...(n.resultR2Key ? { r2Key: n.resultR2Key } : {}),
        })
        previews.push({
          nodeId: n.id,
          kind: 'image',
          label: n.title || '上游成图',
          thumbUrl: n.resultUrl,
        })
      } else {
        pendingImageNodeCount += 1
      }
    }
  }

  if (targetNode.localPrompt.trim()) {
    promptParts.push(targetNode.localPrompt.trim())
  }

  const coreSlotCount =
    (recipe.pose ? 1 : 0) + (recipe.costume ? 1 : 0) + (recipe.portrait ? 1 : 0)
  const extraCap = Math.max(0, 6 - coreSlotCount)
  const truncatedRefCount = Math.max(0, extraImages.length - extraCap)
  recipe.extraImages = extraImages.slice(0, extraCap)
  const refCount = coreSlotCount + recipe.extraImages.length

  return {
    combinedPrompt: promptParts.join('，'),
    recipe,
    refCount,
    previews,
    truncatedRefCount,
    pendingImageNodeCount,
  }
}

export function createTextNode(
  x: number,
  y: number,
  role: CanvasTextNode['role'] = 'prompt',
  initialText?: string
): CanvasTextNode {
  if (role === 'optics') {
    const idx = Math.floor(Math.random() * OPTICS_PRESETS.length)
    return {
      id: makeId('txt'),
      kind: 'text',
      role: 'optics',
      title: `光影 · ${OPTICS_PRESETS[idx].name}`,
      text: initialText ?? OPTICS_PRESETS[idx].text,
      presetIndex: idx,
      x: Math.round(x),
      y: Math.round(y),
    }
  }
  if (role === 'atmos') {
    const idx = Math.floor(Math.random() * ATMOS_PRESETS.length)
    return {
      id: makeId('txt'),
      kind: 'text',
      role: 'atmos',
      title: `氛围 · ${ATMOS_PRESETS[idx].name}`,
      text: initialText ?? ATMOS_PRESETS[idx].text,
      presetIndex: idx,
      x: Math.round(x),
      y: Math.round(y),
    }
  }
  return {
    id: makeId('txt'),
    kind: 'text',
    role: 'prompt',
    title: '画面描述',
    text: initialText ?? '',
    x: Math.round(x),
    y: Math.round(y),
  }
}

export function createImageNode(
  x: number,
  y: number,
  overrides: Partial<CanvasImageNode> = {}
): CanvasImageNode {
  return {
    id: makeId('img'),
    kind: 'image',
    title: '生图节点',
    localPrompt: '',
    aspectRatio: '3:4',
    stylePreset: 'none',
    status: 'idle',
    x: Math.round(x),
    y: Math.round(y),
    ...overrides,
  }
}

export function createGroupNode(
  x: number,
  y: number,
  width = 360,
  height = 300,
  title = '素材编组'
): CanvasGroupNode {
  return {
    id: makeId('grp'),
    kind: 'group',
    title,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    accent: '#E5A918',
  }
}

export function createBlankProject(name = '创作画布 1'): CanvasProject {
  return {
    id: makeId('proj'),
    name,
    updatedAt: Date.now(),
    bgPattern: 'dots',
    pan: { x: 24, y: 16 },
    zoom: 0.96,
    nodes: [],
    edges: [],
  }
}

export function createStarterProject(name = '创作画布 1'): CanvasProject {
  const subjectNode: CanvasTextNode = {
    id: 'starter-subject',
    kind: 'text',
    role: 'prompt',
    title: '主体描述',
    text: '一位身着炭黑哑光机能风衣与细金饰品的银发少女，微风轻扬发丝，沉静克制的高定杂志半身构图',
    x: 72,
    y: 72,
  }
  const opticsNode: CanvasTextNode = {
    id: 'starter-optics',
    kind: 'text',
    role: 'optics',
    title: `光影 · ${OPTICS_PRESETS[0].name}`,
    text: OPTICS_PRESETS[0].text,
    presetIndex: 0,
    x: 72,
    y: 312,
  }
  const renderA: CanvasImageNode = {
    id: 'starter-render-a',
    kind: 'image',
    title: '胶片质感成图',
    localPrompt: '',
    aspectRatio: '3:4',
    stylePreset: 'none',
    status: 'idle',
    x: 468,
    y: 120,
  }

  return {
    id: makeId('proj'),
    name,
    updatedAt: Date.now(),
    bgPattern: 'dots',
    pan: { x: 24, y: 16 },
    zoom: 0.96,
    nodes: [subjectNode, opticsNode, renderA],
    edges: [
      { id: 'edge-s1', fromId: subjectNode.id, toId: renderA.id },
      { id: 'edge-s2', fromId: opticsNode.id, toId: renderA.id },
    ],
  }
}

/** 精简持久化 resultJob，剔除调试链路与冗余内部指令，防止超出云端 512KB 上限 */
export function compactResultJobForStorage(
  job: GenerationHistoryItem | undefined
): GenerationHistoryItem | undefined {
  if (!job || typeof job !== 'object') return undefined
  const snap = job.snapshot
  return {
    id: job.id,
    createdAt: job.createdAt,
    status: job.status,
    creditsCost: job.creditsCost,
    creditsRefunded: job.creditsRefunded,
    provider: job.provider,
    ...(job.profileId ? { profileId: job.profileId } : {}),
    ...(job.profileName ? { profileName: job.profileName } : {}),
    ...(job.resolution ? { resolution: job.resolution } : {}),
    model: '',
    prompt: '',
    aspectRatio: job.aspectRatio,
    stylePreset: job.stylePreset,
    imageUrl: job.imageUrl,
    recipeSummary: job.recipeSummary,
    ...(snap
      ? {
          snapshot: {
            generationMode: snap.generationMode,
            sourceKind: snap.sourceKind,
            ...(snap.userPrompt ? { userPrompt: snap.userPrompt.slice(0, 600) } : {}),
            recipe: {
              portrait: snap.recipe?.portrait
                ? { ...snap.recipe.portrait, 检索: '' }
                : null,
              costume: snap.recipe?.costume
                ? { ...snap.recipe.costume, 检索: '', 关键词: '' }
                : null,
              pose: snap.recipe?.pose
                ? { ...snap.recipe.pose, 检索: '' }
                : null,
              extraImages: [],
            },
            prompt: '',
            stylePreset: snap.stylePreset,
            aspectRatio: snap.aspectRatio,
            ...(snap.resolution ? { resolution: snap.resolution } : {}),
            provider: snap.provider,
            ...(snap.profileId ? { profileId: snap.profileId } : {}),
            ...(snap.profileName ? { profileName: snap.profileName } : {}),
            model: '',
          },
        }
      : {}),
  }
}

/** 序列化持久化前，精简大体积结果记录并保留含 jobId 的运行态以支持刷新续轮询 */
export function sanitizeProjectForStorage(project: CanvasProject): CanvasProject {
  return {
    ...project,
    nodes: project.nodes.map((node) => {
      if (node.kind !== 'image') return node
      const compactedJob = compactResultJobForStorage(node.resultJob)
      if ((node.status === 'generating' || node.status === 'queued') && !node.jobId) {
        return {
          ...node,
          status: node.resultUrl ? 'succeeded' : 'idle',
          progressPercent: undefined,
          progressMessage: undefined,
          resultJob: compactedJob,
        }
      }
      return {
        ...node,
        resultJob: compactedJob,
      }
    }),
  }
}

const VALID_NODE_KINDS = new Set(['text', 'asset', 'image', 'group'])
const VALID_TEXT_ROLES = new Set(['prompt', 'optics', 'atmos'])
const VALID_ASSET_SOURCES = new Set(['pose', 'costume', 'portrait', 'gallery', 'history', 'upload'])
const VALID_IMAGE_STATUS = new Set(['idle', 'generating', 'queued', 'succeeded', 'failed'])

/** 校验导入的画布 JSON 合法性（节点类型、有限坐标/缩放、连线引用） */
export function parseAndValidateCanvasProjectJson(
  rawText: string,
  fallbackName: string
): CanvasProject {
  let parsedRaw: unknown
  try {
    parsedRaw = JSON.parse(rawText)
  } catch {
    throw new Error('JSON 解析失败，请检查文件格式')
  }
  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    throw new Error('无效的画布 JSON 文件')
  }
  const parsed = parsedRaw as Record<string, unknown>
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
    throw new Error('画布文件缺少有效的节点或连线列表')
  }

  let pan = { x: 24, y: 24 }
  if (parsed.pan !== undefined) {
    if (!parsed.pan || typeof parsed.pan !== 'object' || Array.isArray(parsed.pan)) {
      throw new Error('画布平移坐标格式无效')
    }
    const p = parsed.pan as Record<string, unknown>
    if (
      typeof p.x !== 'number' ||
      !Number.isFinite(p.x) ||
      typeof p.y !== 'number' ||
      !Number.isFinite(p.y)
    ) {
      throw new Error('画布平移坐标必须为有效数字')
    }
    pan = { x: Math.round(p.x), y: Math.round(p.y) }
  }

  let zoom = 0.92
  if (parsed.zoom !== undefined) {
    if (typeof parsed.zoom !== 'number' || !Number.isFinite(parsed.zoom)) {
      throw new Error('画布缩放比例必须为有效数字')
    }
    zoom = Math.min(2, Math.max(0.25, parsed.zoom))
  }

  const validNodes: CanvasNode[] = []
  const nodeIdSet = new Set<string>()
  for (const rawNode of parsed.nodes) {
    if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) {
      throw new Error('画布中包含格式无效的节点')
    }
    const n = rawNode as Record<string, unknown>
    if (typeof n.id !== 'string' || !n.id.trim()) {
      throw new Error('画布节点缺少有效 ID')
    }
    if (typeof n.kind !== 'string' || !VALID_NODE_KINDS.has(n.kind)) {
      throw new Error(`包含不支持的节点类型：${String(n.kind ?? '未知')}`)
    }
    if (
      typeof n.x !== 'number' ||
      !Number.isFinite(n.x) ||
      typeof n.y !== 'number' ||
      !Number.isFinite(n.y)
    ) {
      throw new Error('节点坐标必须为有效数字')
    }

    const base = {
      id: n.id.trim(),
      x: Math.round(n.x),
      y: Math.round(n.y),
      title: typeof n.title === 'string' && n.title.trim() ? n.title.trim().slice(0, 64) : '节点',
      ...(typeof n.muted === 'boolean' ? { muted: n.muted } : {}),
    }

    if (n.kind === 'group') {
      const w = typeof n.width === 'number' && Number.isFinite(n.width) ? n.width : 360
      const h = typeof n.height === 'number' && Number.isFinite(n.height) ? n.height : 300
      if (typeof n.width !== 'number' || !Number.isFinite(n.width) || typeof n.height !== 'number' || !Number.isFinite(n.height)) {
        throw new Error('编组节点尺寸必须为有效数字')
      }
      validNodes.push({
        ...base,
        kind: 'group',
        width: Math.max(280, Math.round(w)),
        height: Math.max(220, Math.round(h)),
        accent: typeof n.accent === 'string' ? n.accent : '#E5A918',
      })
    } else if (n.kind === 'text') {
      const role = typeof n.role === 'string' && VALID_TEXT_ROLES.has(n.role)
        ? (n.role as CanvasTextNode['role'])
        : 'prompt'
      validNodes.push({
        ...base,
        kind: 'text',
        role,
        text: typeof n.text === 'string' ? n.text : '',
        ...(typeof n.presetIndex === 'number' && Number.isFinite(n.presetIndex)
          ? { presetIndex: n.presetIndex }
          : {}),
      })
    } else if (n.kind === 'asset') {
      const sourceKind =
        typeof n.sourceKind === 'string' && VALID_ASSET_SOURCES.has(n.sourceKind)
          ? (n.sourceKind as CanvasAssetNode['sourceKind'])
          : 'upload'
      validNodes.push({
        ...base,
        kind: 'asset',
        sourceKind,
        thumbUrl: typeof n.thumbUrl === 'string' ? n.thumbUrl : '',
        fullUrl: typeof n.fullUrl === 'string' ? n.fullUrl : '',
        ...(typeof n.r2Key === 'string' && n.r2Key ? { r2Key: n.r2Key } : {}),
        ...(typeof n.contain === 'boolean' ? { contain: n.contain } : {}),
        caption: typeof n.caption === 'string' ? n.caption : base.title,
        ...(typeof n.promptHint === 'string' ? { promptHint: n.promptHint } : {}),
        ...(n.poseItem && typeof n.poseItem === 'object' ? { poseItem: n.poseItem as PoseItem } : {}),
        ...(n.costumeItem && typeof n.costumeItem === 'object'
          ? { costumeItem: n.costumeItem as CostumeItem }
          : {}),
        ...(n.portraitItem && typeof n.portraitItem === 'object'
          ? { portraitItem: n.portraitItem as PortraitItem }
          : {}),
        ...(typeof n.useDepth === 'boolean' ? { useDepth: n.useDepth } : {}),
      })
    } else {
      const status =
        typeof n.status === 'string' && VALID_IMAGE_STATUS.has(n.status)
          ? (n.status as CanvasImageNode['status'])
          : 'idle'
      const aspectRatio =
        typeof n.aspectRatio === 'string' && n.aspectRatio ? (n.aspectRatio as CanvasImageNode['aspectRatio']) : '3:4'
      validNodes.push({
        ...base,
        kind: 'image',
        localPrompt: typeof n.localPrompt === 'string' ? n.localPrompt : '',
        ...(typeof n.providerId === 'string' ? { providerId: n.providerId as CanvasImageNode['providerId'] } : {}),
        ...(typeof n.profileId === 'string' ? { profileId: n.profileId } : {}),
        ...(typeof n.resolution === 'string' ? { resolution: n.resolution as CanvasImageNode['resolution'] } : {}),
        aspectRatio,
        stylePreset: typeof n.stylePreset === 'string' ? n.stylePreset : 'none',
        status,
        ...(typeof n.jobId === 'string' ? { jobId: n.jobId } : {}),
        ...(typeof n.errorMessage === 'string' ? { errorMessage: n.errorMessage } : {}),
        ...(typeof n.resultUrl === 'string' ? { resultUrl: n.resultUrl } : {}),
        ...(typeof n.resultR2Key === 'string' ? { resultR2Key: n.resultR2Key } : {}),
        ...(n.resultJob && typeof n.resultJob === 'object'
          ? { resultJob: compactResultJobForStorage(n.resultJob as GenerationHistoryItem) }
          : {}),
        ...(typeof n.lastPromptUsed === 'string' ? { lastPromptUsed: n.lastPromptUsed } : {}),
        ...(typeof n.lastProfileName === 'string' ? { lastProfileName: n.lastProfileName } : {}),
        ...(typeof n.lastRefCount === 'number' && Number.isFinite(n.lastRefCount)
          ? { lastRefCount: n.lastRefCount }
          : {}),
      })
    }
    nodeIdSet.add(base.id)
  }

  const validEdges: CanvasEdge[] = []
  for (const rawEdge of parsed.edges) {
    if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) {
      throw new Error('画布中包含格式无效的连线')
    }
    const e = rawEdge as Record<string, unknown>
    if (typeof e.fromId !== 'string' || typeof e.toId !== 'string') {
      throw new Error('连线缺少有效的起止节点 ID')
    }
    if (nodeIdSet.has(e.fromId) && nodeIdSet.has(e.toId) && e.fromId !== e.toId) {
      validEdges.push({
        id: typeof e.id === 'string' && e.id.trim() ? e.id.trim() : makeId('edge'),
        fromId: e.fromId,
        toId: e.toId,
      })
    }
  }

  const rawName = typeof parsed.name === 'string' ? parsed.name.trim() : ''
  const name = (rawName || fallbackName).slice(0, 32)
  const bgPattern =
    parsed.bgPattern === 'grid' || parsed.bgPattern === 'blank' ? parsed.bgPattern : 'dots'

  return sanitizeProjectForStorage({
    id: makeId('proj'),
    name,
    updatedAt: Date.now(),
    bgPattern,
    pan,
    zoom,
    nodes: validNodes,
    edges: validEdges,
  })
}

export function createAssetNodeFromExternal(
  partial: Omit<CanvasAssetNode, 'id' | 'kind'>
): CanvasAssetNode {
  return {
    id: makeId('asset'),
    kind: 'asset',
    ...partial,
  }
}

/** 智能避让已有非编组节点，寻找无重叠的干净落点 */
export function findNonOverlappingPosition(
  preferredX: number,
  preferredY: number,
  width: number,
  height: number,
  existingNodes: CanvasNode[],
  gap = 28,
  measuredHeights?: ReadonlyMap<string, number>
): { x: number; y: number } {
  const obstacles = existingNodes.filter((n) => n.kind !== 'group')
  const collides = (cx: number, cy: number) =>
    obstacles.some((n) => {
      const d = getNodeDimensions(n, measuredHeights)
      return (
        cx < n.x + d.width + gap &&
        cx + width + gap > n.x &&
        cy < n.y + d.height + gap &&
        cy + height + gap > n.y
      )
    })

  const x = Math.round(preferredX)
  const y = Math.round(preferredY)
  if (!collides(x, y)) return { x, y }

  // 优先沿列向下顺排，超出则向右换列
  for (let col = 0; col < 5; col++) {
    const testX = Math.round(preferredX + col * (width + gap + 24))
    for (let row = 0; row < 10; row++) {
      const testY = Math.round(preferredY + row * (Math.min(height, 260) + gap))
      if (!collides(testX, testY)) return { x: testX, y: testY }
    }
  }
  return { x: x + 48, y: y + 48 }
}

/**
 * 分层智能自动排版（Auto Layout）：
 * 1. 按连线拓扑计算每个节点的层级（左 -> 右）
 * 2. 层内按父节点重心 Y 坐标排序，尽量减少贝塞尔连线交叉
 * 3. 各列垂直居中对齐，并自动重新包裹所有编组框
 */
export function autoLayoutCanvas(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  measuredHeights?: ReadonlyMap<string, number>
): CanvasNode[] {
  const contentNodes = nodes.filter((n) => n.kind !== 'group')
  const groupNodes = nodes.filter((n): n is CanvasGroupNode => n.kind === 'group')
  if (contentNodes.length === 0) return nodes

  // 先记录每个编组当前包含的成员，排完后再自适应包裹
  const groupMemberMap = new Map<string, string[]>()
  for (const g of groupNodes) {
    groupMemberMap.set(g.id, getGroupMemberIds(g, nodes, measuredHeights))
  }

  const contentSet = new Set(contentNodes.map((n) => n.id))
  const parents = new Map<string, Set<string>>()
  const children = new Map<string, Set<string>>()
  for (const n of contentNodes) {
    parents.set(n.id, new Set())
    children.set(n.id, new Set())
  }

  const expandEndpoint = (id: string): string[] => {
    if (contentSet.has(id)) return [id]
    const members = groupMemberMap.get(id)
    return members && members.length > 0 ? members.filter((m) => contentSet.has(m)) : []
  }

  for (const e of edges) {
    const froms = expandEndpoint(e.fromId)
    const tos = expandEndpoint(e.toId)
    for (const u of froms) {
      for (const v of tos) {
        if (u === v) continue
        children.get(u)?.add(v)
        parents.get(v)?.add(u)
      }
    }
  }

  // 最长路径拓扑分层
  const inDegree = new Map<string, number>()
  const layer = new Map<string, number>()
  for (const n of contentNodes) {
    inDegree.set(n.id, parents.get(n.id)?.size ?? 0)
    layer.set(n.id, 0)
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id)
  }

  while (queue.length > 0) {
    const u = queue.shift()!
    const uLayer = layer.get(u) ?? 0
    for (const v of children.get(u) ?? []) {
      const nextLayer = uLayer + 1
      if (nextLayer > (layer.get(v) ?? 0)) {
        layer.set(v, nextLayer)
      }
      const nextDeg = (inDegree.get(v) ?? 1) - 1
      inDegree.set(v, nextDeg)
      if (nextDeg === 0) queue.push(v)
    }
  }

  // 孤立出图节点如果存在输入类节点，统一推到第 1 列以便对齐阅读流
  const hasInputsAtZero = contentNodes.some(
    (n) => (layer.get(n.id) ?? 0) === 0 && n.kind !== 'image'
  )
  if (hasInputsAtZero) {
    for (const n of contentNodes) {
      if (
        n.kind === 'image' &&
        (layer.get(n.id) ?? 0) === 0 &&
        (parents.get(n.id)?.size ?? 0) === 0
      ) {
        layer.set(n.id, 1)
      }
    }
  }

  const columns = new Map<number, CanvasNode[]>()
  for (const n of contentNodes) {
    const col = layer.get(n.id) ?? 0
    const list = columns.get(col) ?? []
    list.push(n)
    columns.set(col, list)
  }

  const sortedColIndices = Array.from(columns.keys()).sort((a, b) => a - b)
  const kindOrder: Record<CanvasNode['kind'], number> = {
    asset: 0,
    text: 1,
    image: 2,
    group: 3,
  }

  const colGap = 112
  const rowGap = 34
  const startX = 72
  const startY = 72

  const placedY = new Map<string, number>()
  const colWidths = new Map<number, number>()
  const colHeights = new Map<number, number>()

  for (const colIdx of sortedColIndices) {
    const colNodes = columns.get(colIdx) ?? []
    colNodes.sort((a, b) => {
      const aParents = Array.from(parents.get(a.id) ?? [])
        .map((pid) => placedY.get(pid))
        .filter((v): v is number => v !== undefined)
      const bParents = Array.from(parents.get(b.id) ?? [])
        .map((pid) => placedY.get(pid))
        .filter((v): v is number => v !== undefined)
      const aBary =
        aParents.length > 0 ? aParents.reduce((s, v) => s + v, 0) / aParents.length : a.y
      const bBary =
        bParents.length > 0 ? bParents.reduce((s, v) => s + v, 0) / bParents.length : b.y
      if (Math.abs(aBary - bBary) > 4) return aBary - bBary
      if (kindOrder[a.kind] !== kindOrder[b.kind]) return kindOrder[a.kind] - kindOrder[b.kind]
      return a.y - b.y
    })

    let maxW = 0
    let totalH = 0
    for (let i = 0; i < colNodes.length; i++) {
      const d = getNodeDimensions(colNodes[i], measuredHeights)
      maxW = Math.max(maxW, d.width)
      placedY.set(colNodes[i].id, totalH + d.height / 2)
      totalH += d.height + (i < colNodes.length - 1 ? rowGap : 0)
    }
    colWidths.set(colIdx, maxW)
    colHeights.set(colIdx, totalH)
  }

  const maxColHeight = Math.max(360, ...Array.from(colHeights.values()))
  const nextCoords = new Map<string, { x: number; y: number }>()
  let cursorX = startX

  for (const colIdx of sortedColIndices) {
    const colNodes = columns.get(colIdx) ?? []
    const colH = colHeights.get(colIdx) ?? 0
    let cursorY = startY + Math.round(Math.max(0, (maxColHeight - colH) / 2))

    for (const n of colNodes) {
      const d = getNodeDimensions(n, measuredHeights)
      nextCoords.set(n.id, { x: Math.round(cursorX), y: Math.round(cursorY) })
      cursorY += d.height + rowGap
    }
    cursorX += (colWidths.get(colIdx) ?? 280) + colGap
  }

  const updatedContentMap = new Map<string, CanvasNode>()
  for (const n of contentNodes) {
    const pos = nextCoords.get(n.id)
    updatedContentMap.set(n.id, pos ? { ...n, x: pos.x, y: pos.y } : n)
  }

  const updatedGroups = groupNodes.map((g) => {
    const members = (groupMemberMap.get(g.id) ?? [])
      .map((id) => updatedContentMap.get(id))
      .filter((m): m is CanvasNode => Boolean(m))
    if (members.length === 0) return g

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const m of members) {
      const d = getNodeDimensions(m, measuredHeights)
      minX = Math.min(minX, m.x)
      minY = Math.min(minY, m.y)
      maxX = Math.max(maxX, m.x + d.width)
      maxY = Math.max(maxY, m.y + d.height)
    }
    return {
      ...g,
      x: Math.round(minX - 32),
      y: Math.round(minY - 68),
      width: Math.round(maxX - minX + 64),
      height: Math.round(maxY - minY + 104),
    }
  })

  return [
    ...updatedGroups,
    ...contentNodes.map((n) => updatedContentMap.get(n.id) ?? n),
  ]
}

export type CanvasWorkflowTemplateId =
  | 'ab-style'
  | 'outfit-swap'
  | 'turnaround'
  | 'storyboard-4'

export interface CanvasWorkflowTemplateMeta {
  id: CanvasWorkflowTemplateId
  title: string
  subtitle: string
  badge: string
}

export const CANVAS_WORKFLOW_TEMPLATES: CanvasWorkflowTemplateMeta[] = [
  {
    id: 'ab-style',
    title: '双画风对照',
    subtitle: '共享同一主体设定，两路分别挂载光影氛围并同时对比。',
    badge: '2 路对比',
  },
  {
    id: 'outfit-swap',
    title: '同角多套换装',
    subtitle: '固定同一人像与姿势，分支挂载两套服饰对比穿搭效果。',
    badge: '换装对比',
  },
  {
    id: 'turnaround',
    title: '角色三视角定妆',
    subtitle: '主造型设定拆分为正面、侧面与背面三路并行生成。',
    badge: '三视图',
  },
  {
    id: 'storyboard-4',
    title: '电影感四格分镜',
    subtitle: '统一世界观与 35mm 光影，按景别递进生成四格分镜。',
    badge: '4 格分镜',
  },
]

export interface TemplateSamplePool {
  pose?: PoseItem | null
  costumes?: CostumeItem[]
  portrait?: PortraitItem | null
}

export function buildWorkflowTemplateProject(
  templateId: CanvasWorkflowTemplateId,
  samples: TemplateSamplePool = {}
): CanvasProject {
  const now = Date.now()
  if (templateId === 'outfit-swap') {
    const nodes: CanvasNode[] = []
    const edges: CanvasEdge[] = []

    const portraitAsset: CanvasAssetNode | null = samples.portrait
      ? {
          id: makeId('asset'),
          kind: 'asset',
          sourceKind: 'portrait',
          title: '固定人像',
          caption: samples.portrait.标题 || samples.portrait.发型名称 || '人像参考',
          thumbUrl: referenceImageUrl(samples.portrait.缩略图),
          fullUrl: referenceImageUrl(samples.portrait.原图),
          portraitItem: samples.portrait,
          x: 72,
          y: 72,
        }
      : null

    const poseAsset: CanvasAssetNode | null = samples.pose
      ? {
          id: makeId('asset'),
          kind: 'asset',
          sourceKind: 'pose',
          title: '固定姿势',
          caption: `${samples.pose.姿势名称}${samples.pose.角度 ? ` · ${samples.pose.角度}` : ''}`,
          thumbUrl: poseThumbPath(samples.pose, false),
          fullUrl: referenceImageUrl(poseImagePath(samples.pose, false)),
          contain: true,
          poseItem: samples.pose,
          useDepth: false,
          x: 72,
          y: 382,
        }
      : null

    const fallbackSubject: CanvasTextNode | null =
      !portraitAsset && !poseAsset
        ? {
            id: makeId('txt'),
            kind: 'text',
            role: 'prompt',
            title: '固定角色主体',
            text: '清冷气质黑长直东亚少女，全身站姿棚拍定妆，柔光质感肤色',
            x: 72,
            y: 220,
          }
        : null

    const baseAnchors: CanvasNode[] = []
    if (portraitAsset) baseAnchors.push(portraitAsset)
    if (poseAsset) baseAnchors.push(poseAsset)
    if (fallbackSubject) baseAnchors.push(fallbackSubject)
    nodes.push(...baseAnchors)

    const costumeA = samples.costumes?.[0]
    const costumeB = samples.costumes?.[1] ?? samples.costumes?.[0]

    const lookA: CanvasNode = costumeA
      ? {
          id: makeId('asset'),
          kind: 'asset',
          sourceKind: 'costume',
          title: '穿搭方案一',
          caption: costumeA.服装名称,
          thumbUrl: referenceImageUrl(costumeA.缩略图),
          fullUrl: referenceImageUrl(costumeA.原图),
          contain: isContainCostumeSource(costumeA.source),
          costumeItem: costumeA,
          x: 420,
          y: 72,
        }
      : createTextNode(420, 72, 'prompt', '穿搭方案一：米白羊绒长风衣配炭黑百褶裙与皮质短靴，利落通勤高定')

    const lookB: CanvasNode = costumeB
      ? {
          id: makeId('asset'),
          kind: 'asset',
          sourceKind: 'costume',
          title: '穿搭方案二',
          caption: costumeB.服装名称,
          thumbUrl: referenceImageUrl(costumeB.缩略图),
          fullUrl: referenceImageUrl(costumeB.原图),
          contain: isContainCostumeSource(costumeB.source),
          costumeItem: costumeB,
          x: 420,
          y: 390,
        }
      : createTextNode(420, 390, 'prompt', '穿搭方案二：新中式墨黑提花盘扣马甲配暗金丝绸阔腿裤，东方极简时装')

    const renderA = createImageNode(780, 60, {
      title: '换装成片一',
      localPrompt: '完整全身画报构图，干净暖灰影棚背景，精准还原服饰剪裁与材质细节',
      aspectRatio: '3:4',
    })
    const renderB = createImageNode(780, 460, {
      title: '换装成片二',
      localPrompt: '完整全身画报构图，干净暖灰影棚背景，精准还原服饰剪裁与材质细节',
      aspectRatio: '3:4',
    })

    nodes.push(lookA, lookB, renderA, renderB)
    for (const anchor of baseAnchors) {
      edges.push({ id: makeId('edge'), fromId: anchor.id, toId: renderA.id })
      edges.push({ id: makeId('edge'), fromId: anchor.id, toId: renderB.id })
    }
    edges.push({ id: makeId('edge'), fromId: lookA.id, toId: renderA.id })
    edges.push({ id: makeId('edge'), fromId: lookB.id, toId: renderB.id })

    return {
      id: makeId('proj'),
      name: '模板 · 同角多套换装',
      updatedAt: now,
      bgPattern: 'dots',
      pan: { x: 24, y: 16 },
      zoom: 0.78,
      nodes: autoLayoutCanvas(nodes, edges),
      edges,
    }
  }

  if (templateId === 'turnaround') {
    const core = createTextNode(
      72,
      200,
      'prompt',
      '角色定妆设定：身着深靛蓝暗纹织锦短外套、金属搭扣腰封与米白利落长裤的年轻东方旅人，配精致护腕与短靴，统一纯净浅暖白棚拍背景'
    )
    core.title = '核心角色设定'
    const optics = createTextNode(72, 430, 'optics', OPTICS_PRESETS[2].text)
    optics.title = `光影 · ${OPTICS_PRESETS[2].name}`

    const front = createImageNode(460, 40, {
      title: '正面全身定妆',
      localPrompt: '正面全身角色设定视角，自然对称站姿，清晰展示服装正面剪裁与配饰结构',
      aspectRatio: '3:4',
    })
    const side = createImageNode(460, 440, {
      title: '侧面轮廓剪影',
      localPrompt: '正侧面全身角色设定视角，利落挺拔轮廓，服装比例与细节同正面保持一致',
      aspectRatio: '3:4',
    })
    const back = createImageNode(460, 840, {
      title: '背面衣褶细节',
      localPrompt: '背面四分之三全身角色设定视角，清晰展现背部刺绣、领口与衣褶垂坠结构',
      aspectRatio: '3:4',
    })

    const nodes: CanvasNode[] = [core, optics, front, side, back]
    const edges: CanvasEdge[] = [
      { id: makeId('edge'), fromId: core.id, toId: front.id },
      { id: makeId('edge'), fromId: core.id, toId: side.id },
      { id: makeId('edge'), fromId: core.id, toId: back.id },
      { id: makeId('edge'), fromId: optics.id, toId: front.id },
      { id: makeId('edge'), fromId: optics.id, toId: side.id },
      { id: makeId('edge'), fromId: optics.id, toId: back.id },
    ]
    return {
      id: makeId('proj'),
      name: '模板 · 角色三视角定妆',
      updatedAt: now,
      bgPattern: 'grid',
      pan: { x: 24, y: 16 },
      zoom: 0.72,
      nodes: autoLayoutCanvas(nodes, edges),
      edges,
    }
  }

  if (templateId === 'storyboard-4') {
    const world = createTextNode(
      72,
      140,
      'prompt',
      '雨夜旧东京霓虹天台，身穿长款炭黑风衣的银发侦探手持复古胶片机，青蓝冷调夜雨与暖金街灯交织'
    )
    world.title = '世界观与主角'
    const cinema = createTextNode(72, 380, 'optics', OPTICS_PRESETS[3].text)
    cinema.title = `光影 · ${OPTICS_PRESETS[3].name}`

    const shot1 = createImageNode(460, 40, {
      title: '分镜 1 · 远景入场',
      localPrompt: '电影远景定场镜头，孤身立于雨湿天台边缘，远眺霓虹与暖金交错的城市天际线',
      aspectRatio: '16:9',
    })
    const shot2 = createImageNode(460, 440, {
      title: '分镜 2 · 中景回眸',
      localPrompt: '跟拍中景镜头，微风拂起风衣下摆，在霓虹雨夜倒影中缓缓回眸望向镜头',
      aspectRatio: '16:9',
    })
    const shot3 = createImageNode(880, 40, {
      title: '分镜 3 · 眼部特写',
      localPrompt: '戏剧张力近景特写，镜头前微带雨滴，锋利坚定的眼眸中映出金色散景光斑',
      aspectRatio: '16:9',
    })
    const shot4 = createImageNode(880, 440, {
      title: '分镜 4 · 逆光尾声',
      localPrompt: '电影感逆光剪影，步入薄雾弥漫的街巷暖光深处，留白克制的诗意收尾画面',
      aspectRatio: '16:9',
    })

    const nodes: CanvasNode[] = [world, cinema, shot1, shot2, shot3, shot4]
    const edges: CanvasEdge[] = [
      { id: makeId('edge'), fromId: world.id, toId: shot1.id },
      { id: makeId('edge'), fromId: cinema.id, toId: shot1.id },
      { id: makeId('edge'), fromId: world.id, toId: shot2.id },
      { id: makeId('edge'), fromId: cinema.id, toId: shot2.id },
      { id: makeId('edge'), fromId: shot1.id, toId: shot3.id },
      { id: makeId('edge'), fromId: cinema.id, toId: shot3.id },
      { id: makeId('edge'), fromId: shot2.id, toId: shot4.id },
      { id: makeId('edge'), fromId: cinema.id, toId: shot4.id },
    ]
    return {
      id: makeId('proj'),
      name: '模板 · 电影感四格分镜',
      updatedAt: now,
      bgPattern: 'dots',
      pan: { x: 24, y: 16 },
      zoom: 0.68,
      nodes: autoLayoutCanvas(nodes, edges),
      edges,
    }
  }

  // 默认：ab-style 双画风并发对照
  const subject = createTextNode(
    72,
    220,
    'prompt',
    '一位佩戴极细金属耳饰、身穿垂坠感亚麻风衣的东方青年，立于老建筑回廊下自然侧身，克制沉静的杂志人物肖像'
  )
  subject.title = '共享主体'

  const moodA = createTextNode(420, 60, 'optics', OPTICS_PRESETS[0].text)
  moodA.title = `胶片光影 · ${OPTICS_PRESETS[0].name}`

  const moodB = createTextNode(420, 340, 'atmos', ATMOS_PRESETS[3].text)
  moodB.title = `金箔氛围 · ${ATMOS_PRESETS[3].name}`

  const branchA = createImageNode(790, 40, {
    title: '胶片写实方案',
    localPrompt: '自然暖窗漫射光，细腻胶片颗粒',
    aspectRatio: '3:4',
  })
  const branchB = createImageNode(790, 450, {
    title: '金箔影棚方案',
    localPrompt: '高对比雕塑光影，博物馆级画册质感',
    aspectRatio: '3:4',
  })

  const nodes: CanvasNode[] = [subject, moodA, moodB, branchA, branchB]
  const edges: CanvasEdge[] = [
    { id: makeId('edge'), fromId: subject.id, toId: branchA.id },
    { id: makeId('edge'), fromId: moodA.id, toId: branchA.id },
    { id: makeId('edge'), fromId: subject.id, toId: branchB.id },
    { id: makeId('edge'), fromId: moodB.id, toId: branchB.id },
  ]
  return {
    id: makeId('proj'),
    name: '模板 · 双画风对照',
    updatedAt: now,
    bgPattern: 'dots',
    pan: { x: 24, y: 16 },
    zoom: 0.78,
    nodes: autoLayoutCanvas(nodes, edges),
    edges,
  }
}

/** 深拷贝一组选中节点并保留它们之间的内部连线（自动偏移坐标与重置运行中状态） */
export function cloneNodesSubset(
  sourceNodes: CanvasNode[],
  sourceEdges: CanvasEdge[],
  offsetX = 48,
  offsetY = 48
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  const idMap = new Map<string, string>()
  const clonedNodes: CanvasNode[] = sourceNodes.map((n) => {
    const prefix =
      n.kind === 'image'
        ? 'img'
        : n.kind === 'text'
          ? 'txt'
          : n.kind === 'group'
            ? 'grp'
            : 'asset'
    const newId = makeId(prefix)
    idMap.set(n.id, newId)
    if (n.kind === 'image') {
      const wasRunning = n.status === 'generating' || n.status === 'queued'
      return {
        ...n,
        id: newId,
        x: Math.round(n.x + offsetX),
        y: Math.round(n.y + offsetY),
        status: wasRunning ? (n.resultUrl ? 'succeeded' : 'idle') : n.status,
        jobId: wasRunning ? undefined : n.jobId,
        progressPercent: undefined,
        progressMessage: undefined,
      }
    }
    return {
      ...n,
      id: newId,
      x: Math.round(n.x + offsetX),
      y: Math.round(n.y + offsetY),
    }
  })

  const clonedEdges: CanvasEdge[] = sourceEdges
    .filter((e) => idMap.has(e.fromId) && idMap.has(e.toId))
    .map((e) => ({
      id: makeId('edge'),
      fromId: idMap.get(e.fromId)!,
      toId: idMap.get(e.toId)!,
    }))

  return { nodes: clonedNodes, edges: clonedEdges }
}
