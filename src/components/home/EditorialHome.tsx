import { Suspense, lazy, useMemo, useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { motion } from 'motion/react'
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  PlusIcon,
  ShuffleIcon,
  SparklesIcon,
} from 'lucide-react'
import { costumesQuery, homePreviewQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { OpticalSplitCurtain } from '@/components/motion/SkeuomorphicInstruments'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'

const AttributionDialog = lazy(() =>
  import('@/components/home/AttributionDialog').then((m) => ({ default: m.AttributionDialog }))
)

type ShelfTrack = 'pose' | 'costume' | 'portrait'

const SHELF_TRACKS: ReadonlyArray<{
  id: ShelfTrack
  label: string
  to: '/poses' | '/costumes' | '/portraits'
  linkLabel: string
  dotClass: string
}> = [
  { id: 'pose', label: '动作姿势', to: '/poses', linkLabel: '完整动作库', dotClass: 'bg-[#D9381E]' },
  { id: 'costume', label: '服装穿搭', to: '/costumes', linkLabel: '完整服装库', dotClass: 'bg-[#19857B]' },
  { id: 'portrait', label: '人像颜值', to: '/portraits', linkLabel: '完整人像库', dotClass: 'bg-[#C78F00] dark:bg-[#E5A918]' },
]

const WORKFLOW_MODES = [
  {
    to: '/studio' as const,
    search: { mode: 'recipe' as const },
    title: '配方创作台',
    desc: '将动作、穿搭与人像三轨自由混搭，支持画风、外貌与动作独立锁定。',
  },
  {
    to: '/canvas' as const,
    title: '无限节点画布',
    desc: '拖拽参考图节点并连线编排，在同一块画布上并行对比多组生图结果。',
  },
  {
    to: '/blindbox' as const,
    title: '实体盲盒抽卡',
    desc: '在独立手撕舞台随机抽取一套三轨组合，快速打破构图与穿搭空白。',
  },
  {
    to: '/gallery' as const,
    title: '公共灵感画廊',
    desc: '浏览精选公开作品与提示词参数，支持收藏并一键带入画室做同款。',
  },
] as const

const CURRENT_YEAR = new Date().getFullYear()

export function EditorialHome() {
  const navigate = useNavigate()
  const { recipe, userPrompt } = useStudioShallow((s) => ({
    recipe: s.recipe,
    userPrompt: s.userPrompt,
  }))
  const {
    setPose,
    setCostume,
    setPortrait,
    setUserPrompt,
    setStudioMode,
    setRemixGallerySource,
  } = useStudioActions()

  const [draftPrompt, setDraftPrompt] = useState(userPrompt)
  const [heroCursor, setHeroCursor] = useState(0)
  const [shelfTrack, setShelfTrack] = useState<ShelfTrack>('pose')
  const [shelfBatch, setShelfBatch] = useState(0)
  const [shelfShowDepth, setShelfShowDepth] = useState(false)
  const [attributionOpen, setAttributionOpen] = useState(false)

  const previewRes = useQuery(homePreviewQuery)
  const posesRes = useQuery({
    ...posesQuery,
    enabled: shelfTrack === 'pose' && shelfBatch > 0,
  })
  const costumesRes = useQuery(costumesQuery)
  const portraitsRes = useQuery(portraitsQuery)

  const previewDepthPoses = useMemo(
    () => (previewRes.data?.depthPoses ?? []).filter((p) => !p.source && hasPoseDepthMap(p)),
    [previewRes.data]
  )

  const allDepthPoses = useMemo(() => {
    const full = (posesRes.data?.items ?? []).filter((p) => !p.source && hasPoseDepthMap(p))
    return full.length > 0 ? full : previewDepthPoses
  }, [posesRes.data, previewDepthPoses])

  const sampleCostumes = useMemo(() => {
    const pool = (costumesRes.data ?? []).filter((c) => Boolean(c.缩略图))
    if (pool.length === 0) {
      return previewRes.data?.sampleCostume ? [previewRes.data.sampleCostume] : []
    }
    // 跨分类均匀取样，便于首页一次看到写实、二次元与历代服饰
    const picked: typeof pool = []
    const seenCats = new Set<string>()
    const step = Math.max(1, Math.floor(pool.length / 48))
    for (let i = 0; i < pool.length && picked.length < 24; i += step) {
      const item = pool[i]!
      if (!seenCats.has(item.分类) || picked.length >= 10) {
        seenCats.add(item.分类)
        picked.push(item)
      }
    }
    return picked.length >= 6 ? picked : pool.slice(0, 24)
  }, [costumesRes.data, previewRes.data])

  const samplePortraits = useMemo(() => {
    const pool = (portraitsRes.data ?? []).filter((p) => Boolean(p.缩略图))
    if (pool.length === 0) {
      return previewRes.data?.samplePortrait ? [previewRes.data.samplePortrait] : []
    }
    const picked: typeof pool = []
    const seenNames = new Set<string>()
    for (const item of pool) {
      const key = (item.发型名称 || item.标题 || item.id).trim()
      if (seenNames.has(key)) continue
      seenNames.add(key)
      picked.push(item)
      if (picked.length >= 24) break
    }
    return picked.length >= 6 ? picked : pool.slice(0, 24)
  }, [portraitsRes.data, previewRes.data])

  const posesCount = previewRes.data?.counts.poses ?? 1439
  const depthCapableCount = previewRes.data?.counts.depthCapablePoses ?? 1439
  const costumesCount = previewRes.data?.counts.costumes ?? 3391
  const portraitsCount = previewRes.data?.counts.portraits ?? 1499
  const totalCount = posesCount + costumesCount + portraitsCount

  // 首屏实时三轨组合（优先跟随用户已选，否则使用可切换的精选示范组合）
  const activeHeroPose =
    previewDepthPoses.length > 0 ? previewDepthPoses[heroCursor % previewDepthPoses.length]! : null
  const heroPairedPose = recipe.pose ?? activeHeroPose
  const heroPairedCostume =
    recipe.costume ??
    (sampleCostumes.length > 0 ? sampleCostumes[heroCursor % sampleCostumes.length]! : null)
  const heroPairedPortrait =
    recipe.portrait ??
    (samplePortraits.length > 0 ? samplePortraits[heroCursor % samplePortraits.length]! : null)

  const handleShuffleHero = () => {
    setHeroCursor((c) => c + 1)
  }

  const handleLaunchRecipe = () => {
    if (!recipe.pose && heroPairedPose) setPose(heroPairedPose)
    if (!recipe.costume && heroPairedCostume) setCostume(heroPairedCostume)
    if (!recipe.portrait && heroPairedPortrait) setPortrait(heroPairedPortrait)
    setStudioMode('recipe')
    setRemixGallerySource(null)
    void navigate({ to: '/studio', search: { mode: 'recipe' } })
  }

  const handlePromptLaunch = (e: FormEvent) => {
    e.preventDefault()
    setStudioMode('prompt')
    setRemixGallerySource(null)
    if (draftPrompt.trim()) setUserPrompt(draftPrompt.trim())
    void navigate({ to: '/studio', search: { mode: 'prompt' } })
  }

  // 当前直览带展示的 6 张真实参考卡
  const shelfSpecimens = useMemo(() => {
    const pageSize = 6
    if (shelfTrack === 'pose') {
      const source = allDepthPoses
      if (source.length === 0) return []
      const start = (shelfBatch * pageSize) % source.length
      const slice = Array.from({ length: Math.min(pageSize, source.length) }, (_, idx) => source[(start + idx) % source.length]!)
      return slice.map((item) => {
        const picked = recipe.pose?.id === item.id
        return {
          key: `pose-${item.id}`,
          title: item.姿势名称,
          meta: item.角度 || item.体系,
          src: referenceImageUrl(poseThumbPath(item, shelfShowDepth)),
          contain: true,
          darkMat: shelfShowDepth,
          picked,
          onToggle: () =>
            setPose(picked ? null : { ...item, useDepth: shelfShowDepth && hasPoseDepthMap(item) }),
        }
      })
    }

    if (shelfTrack === 'costume') {
      const source = sampleCostumes
      if (source.length === 0) return []
      const start = (shelfBatch * pageSize) % source.length
      const slice = Array.from({ length: Math.min(pageSize, source.length) }, (_, idx) => source[(start + idx) % source.length]!)
      return slice.map((item) => {
        const picked = recipe.costume?.id === item.id
        return {
          key: `costume-${item.id}`,
          title: item.服装名称,
          meta: item.分类 || '穿搭',
          src: referenceImageUrl(item.缩略图),
          contain: isContainCostumeSource(item.source),
          darkMat: item.source === 'outfit-db',
          picked,
          onToggle: () => setCostume(picked ? null : item),
        }
      })
    }

    const source = samplePortraits
    if (source.length === 0) return []
    const start = (shelfBatch * pageSize) % source.length
    const slice = Array.from({ length: Math.min(pageSize, source.length) }, (_, idx) => source[(start + idx) % source.length]!)
    return slice.map((item) => {
      const picked = recipe.portrait?.id === item.id
      return {
        key: `portrait-${item.id}`,
        title: item.发型名称 || item.标题,
        meta: [item.分区, item.发长].filter(Boolean).join(' · '),
        src: referenceImageUrl(item.缩略图),
        contain: false,
        darkMat: false,
        picked,
        onToggle: () => setPortrait(picked ? null : item),
      }
    })
  }, [
    shelfTrack,
    shelfBatch,
    shelfShowDepth,
    allDepthPoses,
    sampleCostumes,
    samplePortraits,
    recipe.pose?.id,
    recipe.costume?.id,
    recipe.portrait?.id,
    setPose,
    setCostume,
    setPortrait,
  ])

  const activeTrackMeta = SHELF_TRACKS.find((t) => t.id === shelfTrack) ?? SHELF_TRACKS[0]

  const libraryRows = [
    {
      to: '/poses' as const,
      title: '动作姿势',
      desc: `3D 白模与 ${depthCapableCount.toLocaleString('zh-CN')} 张深度骨骼`,
      count: `${posesCount.toLocaleString('zh-CN')} 张`,
      dotClass: 'bg-[#D9381E]',
    },
    {
      to: '/costumes' as const,
      title: '服装穿搭',
      desc: '写实日常、二次元与历代华服',
      count: `${costumesCount.toLocaleString('zh-CN')} 套`,
      dotClass: 'bg-[#19857B]',
    },
    {
      to: '/portraits' as const,
      title: '人像颜值',
      desc: '发长分区与多风格面部氛围',
      count: `${portraitsCount.toLocaleString('zh-CN')} 张`,
      dotClass: 'bg-[#C78F00] dark:bg-[#E5A918]',
    },
  ]

  return (
    <div className="flex w-full flex-col">
      {/* ====================================================================
       * 1. 首屏：左区产品主张与三库索引 / 右区白模⇄深度骨骼实景拉帘 + 三轨组合预览
       * ==================================================================== */}
      <section className="mx-auto w-full max-w-[1380px] px-4 pt-6 pb-12 sm:px-6 sm:pt-10 sm:pb-16 lg:px-10">
        <div className="grid grid-cols-1 items-start gap-9 lg:grid-cols-12 lg:items-center lg:gap-12">
          {/* 左栏 */}
          <div className="flex flex-col gap-6 lg:col-span-5">
            <div className="space-y-3">
              <h1 className="ed-headline-tight text-3xl font-bold text-balance text-foreground sm:text-5xl lg:text-[46px] lg:leading-[1.1]">
                <span>三轨角色图鉴，</span>
                <br />
                <span className="text-[#855B00] dark:text-[#F5C443]">直达创作画室。</span>
              </h1>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                检索 {totalCount.toLocaleString('zh-CN')} 张整理好的 3D 白模、骨骼深度、服饰穿搭与人像参考，任选 1–3 项锁入配方，一键合成角色立绘。
              </p>
            </div>

            {/* 一句话直达自由文生图 */}
            <form
              onSubmit={handlePromptLaunch}
              className="flex w-full items-center gap-1.5 rounded-full border border-border bg-card p-1.5 pl-4 shadow-2xs transition-colors focus-within:border-foreground/40"
            >
              <SparklesIcon className="size-4 shrink-0 text-muted-foreground" />
              <input
                type="text"
                aria-label="输入灵感直接文生图"
                enterKeyHint="send"
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                placeholder="或输入一句话，直接进入自由文生图…"
                className="h-9 min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-sm"
              />
              <button
                type="submit"
                className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition-[transform,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
              >
                <span>去画室</span>
                <ArrowRightIcon className="size-3.5" />
              </button>
            </form>

            {/* 三大参考库直达索引（建筑细线分隔，零嵌套卡片） */}
            <nav aria-label="三大参考图库入口" className="divide-y divide-border/80 border-y border-border/80">
              {libraryRows.map((row) => (
                <Link
                  key={row.to}
                  to={row.to}
                  className="group -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-3.5 transition-colors hover:bg-muted/45"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', row.dotClass)} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-foreground">{row.title}</div>
                      <div className="truncate text-xs text-muted-foreground">{row.desc}</div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums">
                    <span>{row.count}</span>
                    <ArrowUpRightIcon className="size-4 text-foreground/65 transition-transform duration-200 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                  </div>
                </Link>
              ))}
            </nav>
          </div>

          {/* 右栏：白模 ⇄ 深度骨骼实景拉帘 + 实时三轨组合条 */}
          <div className="flex flex-col gap-3.5 lg:col-span-7">
            {activeHeroPose ? (
              <OpticalSplitCurtain
                leftSrc={referenceImageUrl(poseThumbPath(activeHeroPose, true))}
                rightSrc={referenceImageUrl(poseThumbPath(activeHeroPose, false))}
                leftLabel="3D 深度骨骼"
                rightLabel="3D 白模原图"
                title={`${activeHeroPose.姿势名称}${activeHeroPose.角度 ? ` · ${activeHeroPose.角度}` : ''}`}
                countLabel={`${depthCapableCount.toLocaleString('zh-CN')} 张含深度图`}
                onShuffle={handleShuffleHero}
                viewportClassName="h-[248px] sm:h-[312px]"
              />
            ) : (
              <div className="ed-mat h-[330px] w-full animate-pulse rounded-[20px] sm:h-[396px]" />
            )}

            {/* 当前组合速览条 + 单屏唯一朱砂红主行动按钮 */}
            <div className="flex flex-col justify-between gap-3.5 rounded-[18px] border border-border/85 bg-card/90 p-3.5 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2.5">
                {/* 3 枚紧凑预览卡 */}
                <div className="flex items-center gap-1.5">
                  <div className="relative h-12 w-9 overflow-hidden rounded-lg border border-border bg-[#F2EFE8] dark:bg-[#171613]">
                    {heroPairedPose && (
                      <img
                        src={referenceImageUrl(poseThumbPath(heroPairedPose, false))}
                        alt={heroPairedPose.姿势名称}
                        className="size-full object-contain p-0.5"
                      />
                    )}
                  </div>
                  <div className="relative h-12 w-9 overflow-hidden rounded-lg border border-border bg-[#F2EFE8] dark:bg-[#171613]">
                    {heroPairedCostume && (
                      <img
                        src={referenceImageUrl(heroPairedCostume.缩略图)}
                        alt={heroPairedCostume.服装名称}
                        className={cn(
                          'size-full',
                          isContainCostumeSource(heroPairedCostume.source)
                            ? 'object-contain p-0.5'
                            : 'object-cover object-top'
                        )}
                      />
                    )}
                  </div>
                  <div className="relative h-12 w-9 overflow-hidden rounded-lg border border-border bg-[#F2EFE8] dark:bg-[#171613]">
                    {heroPairedPortrait && (
                      <img
                        src={referenceImageUrl(heroPairedPortrait.缩略图)}
                        alt={heroPairedPortrait.发型名称 || heroPairedPortrait.标题}
                        className="size-full object-cover object-top"
                      />
                    )}
                  </div>
                </div>

                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground">
                    {recipe.pose || recipe.costume || recipe.portrait ? '当前已选参考配方' : '实时三轨示范组合'}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    姿势 × 穿搭 × 人像，支持随时替换任意一轨
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Link
                  to="/blindbox"
                  className="inline-flex h-10 items-center justify-center rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-[transform,border-color,background-color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:bg-secondary/60 active:scale-[0.97]"
                >
                  去盲盒抽一套
                </Link>
                <button
                  type="button"
                  onClick={handleLaunchRecipe}
                  className="skin-accent-btn inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold"
                >
                  <span>带入配方创作台</span>
                  <ArrowRightIcon className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ====================================================================
       * 2. 精选参考直览带：直接看真实三库标本并一键锁入底部配方
       * ==================================================================== */}
      <section className="mx-auto w-full max-w-[1380px] border-t border-border/80 px-4 py-12 sm:px-6 sm:py-14 lg:px-10">
        {/* 头部左操右态：左放标题、轨道切换与换一批，右放完整图库直达 */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="ed-headline-tight text-xl font-bold text-foreground sm:text-2xl">
              直接从参考库挑一张
            </h2>

            <div
              role="tablist"
              aria-label="切换参考库分类"
              className="isolate inline-flex items-center rounded-full border border-border bg-card p-0.5"
            >
              {SHELF_TRACKS.map((tab) => {
                const active = shelfTrack === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setShelfTrack(tab.id)
                      setShelfBatch(0)
                    }}
                    className={cn(
                      'relative inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
                      active ? 'text-background' : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="home-shelf-track"
                        transition={MOTION_SPRING_CRISP}
                        className="absolute inset-0 z-0 rounded-full bg-foreground"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                )
              })}
            </div>

            {shelfTrack === 'pose' && (
              <button
                type="button"
                aria-pressed={shelfShowDepth}
                onClick={() => setShelfShowDepth((v) => !v)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-xs font-medium transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                  shelfShowDepth
                    ? 'border-[#C42F16]/40 bg-[#C42F16]/10 text-[#C42F16] dark:text-[#FF7A63]'
                    : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                )}
              >
                {shelfShowDepth ? '当前：深度骨骼' : '切换深度骨骼'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShelfBatch((b) => b + 1)}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-medium text-muted-foreground transition-[transform,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/30 hover:text-foreground active:scale-[0.97]"
            >
              <ShuffleIcon className="size-3" />
              <span>换一批</span>
            </button>
          </div>

          <Link
            to={activeTrackMeta.to}
            className="group inline-flex items-center gap-1 text-xs font-semibold text-foreground/85 transition-colors hover:text-foreground"
          >
            <span>进入{activeTrackMeta.linkLabel}</span>
            <ArrowUpRightIcon className="size-3.5 transition-transform duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </div>

        {/* 6 张干净画册装裱标本卡：静息纯图呼吸，点击直接锁入/移除底部配方 */}
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
          {shelfSpecimens.length > 0
            ? shelfSpecimens.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={item.picked}
                  onClick={item.onToggle}
                  className={cn(
                    'group flex cursor-pointer flex-col overflow-hidden rounded-[14px] border bg-card text-left transition-[transform,border-color,box-shadow] duration-200 ease-[var(--ease-out)] active:scale-[0.985]',
                    item.picked
                      ? 'border-[#C42F16] ring-2 ring-[#C42F16]/25'
                      : 'border-border/85 hover:border-foreground/25 hover:shadow-[0_10px_24px_-10px_rgba(20,18,14,0.12)] dark:hover:shadow-[0_14px_30px_-8px_rgba(0,0,0,0.55)]'
                  )}
                >
                  <div
                    className={cn(
                      'relative aspect-[3/4] w-full overflow-hidden',
                      item.darkMat
                        ? 'bg-[#171613]'
                        : item.contain
                          ? 'bg-white'
                          : 'bg-[#F2EFE8] dark:bg-[#191815]'
                    )}
                  >
                    <img
                      src={item.src}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      className={cn(
                        'size-full transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none',
                        item.contain ? 'object-contain p-2' : 'object-cover object-top'
                      )}
                    />
                    <span
                      aria-hidden="true"
                      className={cn(
                        'absolute top-2 right-2 flex size-7 items-center justify-center rounded-full shadow-xs transition-[opacity,background-color] duration-150',
                        item.picked
                          ? 'bg-[#C42F16] text-white opacity-100'
                          : 'bg-[#151412]/78 text-white opacity-100 backdrop-blur-sm sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100'
                      )}
                    >
                      {item.picked ? <CheckIcon className="size-3.5 stroke-[2.5]" /> : <PlusIcon className="size-3.5" />}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-border/75 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-foreground">{item.title}</div>
                      <div className="truncate text-xs text-muted-foreground">{item.meta}</div>
                    </div>
                    {item.picked && (
                      <span className="shrink-0 font-mono text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                        已选
                      </span>
                    )}
                  </div>
                </button>
              ))
            : Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="ed-mat aspect-[3/4] animate-pulse rounded-[14px]"
                />
              ))}
        </div>
      </section>

      {/* ====================================================================
       * 3. 四种创作方式：建筑细线排版网格（克制清晰，无花哨装饰）
       * ==================================================================== */}
      <section className="mx-auto w-full max-w-[1380px] border-t border-border/80 px-4 py-12 sm:px-6 sm:py-14 lg:px-10">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="ed-headline-tight text-xl font-bold text-foreground sm:text-2xl">
            从参考到成图，按你的方式创作
          </h2>
          <span className="text-xs text-muted-foreground">云端多模型统一托管 · 失败自动全额退积分</span>
        </div>

        <div className="grid grid-cols-1 divide-y divide-border/80 border-y border-border/80 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
          {WORKFLOW_MODES.map((item) => (
            <Link
              key={item.title}
              to={item.to}
              search={'search' in item ? item.search : undefined}
              className="group flex flex-col justify-between gap-4 p-5 transition-colors hover:bg-muted/40 sm:p-6"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold tracking-tight text-foreground">{item.title}</h3>
                <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-[var(--ease-out)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* ====================================================================
       * 4. 克制编辑部页脚
       * ==================================================================== */}
      <footer className="mx-auto w-full max-w-[1380px] border-t border-border/80 px-4 pt-7 pb-24 sm:px-6 lg:px-10">
        <div className="flex flex-col items-start justify-between gap-4 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-mono font-bold tracking-[0.06em] text-foreground">
              CASTDECK<span className="text-[#D9381E]">.</span>
            </span>
            <span>姿势 × 服装 × 人像角色参考工作台</span>
            <span className="font-mono tabular-nums">© {CURRENT_YEAR}</span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <Link to="/poses" className="transition-colors hover:text-foreground">
              动作
            </Link>
            <Link to="/costumes" className="transition-colors hover:text-foreground">
              穿搭
            </Link>
            <Link to="/portraits" className="transition-colors hover:text-foreground">
              人像
            </Link>
            <Link to="/studio" search={{ mode: 'recipe' }} className="transition-colors hover:text-foreground">
              画室
            </Link>
            <button
              type="button"
              onClick={() => setAttributionOpen(true)}
              className="cursor-pointer underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
            >
              图库来源与许可
            </button>
          </div>
        </div>
      </footer>

      {attributionOpen && (
        <Suspense fallback={null}>
          <AttributionDialog open={attributionOpen} onOpenChange={setAttributionOpen} />
        </Suspense>
      )}
    </div>
  )
}
