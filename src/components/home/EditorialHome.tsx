import {
  Suspense,
  lazy,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  HeartIcon,
  LayersIcon,
  PackageOpenIcon,
  PaperclipIcon,
  PlusIcon,
  Rotate3dIcon,
  ShirtIcon,
  ShuffleIcon,
  SparklesIcon,
  WandSparklesIcon,
} from 'lucide-react'
import { costumesQuery, homePreviewQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import {
  SpecimenFolderNav,
  type SpecimenFolderEntry,
} from '@/components/home/SpecimenFolderNav'
import { KineticRollText } from '@/components/motion/SignatureBlocks'
import { MechanicalCameraShutter } from '@/components/motion/SkeuomorphicInstruments'
import { fetchPublicGalleryItemsApi } from '@/lib/apiClient'
import { isContainCostumeSource } from '@/lib/costumeSources'
import {
  MOTION_EASE_OUT,
  MOTION_EASE_REVEAL,
  MOTION_SPRING_CRISP,
  MOTION_SPRING_TACTILE,
  prefersReducedMotionNow,
  useOffscreenPauseRef,
} from '@/lib/motionTokens'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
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
}> = [
  { id: 'pose', label: '动作姿势', to: '/poses', linkLabel: '完整动作库' },
  { id: 'costume', label: '服装穿搭', to: '/costumes', linkLabel: '完整服装库' },
  { id: 'portrait', label: '人像颜值', to: '/portraits', linkLabel: '完整人像库' },
]

const ATELIER_EXPERIENCES = [
  {
    code: '01',
    to: '/poses' as const,
    title: '360° 雕塑转台',
    subtitle: '动作姿势库',
    desc: '横向拖拽多机位旋转人偶，开启 X 光扫描带直观核对骨骼深度。',
    accent: '#D9381E',
    Icon: Rotate3dIcon,
  },
  {
    code: '02',
    to: '/costumes' as const,
    title: '侧挂推开衣架',
    subtitle: '服装穿搭库',
    desc: '模拟真实精品店侧挂衣架，悬停即转正全览并顺手推开两旁衣物。',
    accent: '#19857B',
    Icon: ShirtIcon,
  },
  {
    code: '03',
    to: '/portraits' as const,
    title: '暗房弧线晾片',
    subtitle: '人像颜值库',
    desc: '黑曜石暗房垂坠麻绳吊挂白边印相纸，轻扫钟摆晃动、点击 3D 翻面。',
    accent: '#E5A918',
    Icon: PaperclipIcon,
  },
  {
    code: '04',
    to: '/blindbox' as const,
    title: '手撕铝箔盲盒',
    subtitle: '三轨灵感抽卡',
    desc: '物理手撕金属包装袋，随机开出一整套可即刻合成的角色三轨配方。',
    accent: '#C42F16',
    Icon: PackageOpenIcon,
  },
] as const

const CURRENT_YEAR = new Date().getFullYear()

interface ShowcasePlate {
  id: string
  imageUrl: string
  title: string
  tag: string
  likeCount?: number
  to: '/gallery' | '/costumes' | '/portraits'
}

export function EditorialHome() {
  const navigate = useNavigate()
  const prefersReduced = useReducedMotion()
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
  const [shutterTick, setShutterTick] = useState(0)
  const [shelfTrack, setShelfTrack] = useState<ShelfTrack>('costume')
  const [shelfBatch, setShelfBatch] = useState(0)
  const [shelfShowDepth, setShelfShowDepth] = useState(false)
  const [attributionOpen, setAttributionOpen] = useState(false)

  const stageBgRef = useRef<HTMLDivElement>(null)
  const stageCardsRef = useRef<HTMLDivElement>(null)
  const heroSectionRef = useOffscreenPauseRef<HTMLElement>()
  const marqueeWrapRef = useOffscreenPauseRef<HTMLDivElement>()

  const previewRes = useQuery(homePreviewQuery)
  const posesRes = useQuery({
    ...posesQuery,
    enabled: shelfTrack === 'pose' && shelfBatch > 0,
  })
  const costumesRes = useQuery(costumesQuery)
  const portraitsRes = useQuery(portraitsQuery)
  const publicGalleryRes = useQuery({
    queryKey: ['gallery', 'home-showcase-popular'],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return await fetchPublicGalleryItemsApi({ sort: 'popular', limit: 14 })
      } catch {
        return null
      }
    },
  })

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

  // 首屏与全宽画廊流数据源：优先真实公开画廊成片，离线/空库时无缝回退为高清人像与高定穿搭大片（绝不放意义不明的白模）
  const showcasePlates = useMemo<ShowcasePlate[]>(() => {
    const live = (publicGalleryRes.data?.items ?? []).filter((it) => Boolean(it.imageUrl || it.thumbUrl))
    if (live.length > 0) {
      return live.map((it) => ({
        id: `gal-${it.id}`,
        imageUrl: it.thumbUrl || it.imageUrl,
        title: it.title || '精选灵感作品',
        tag: it.category || '公开画廊',
        likeCount: it.likeCount,
        to: '/gallery',
      }))
    }

    const fallback: ShowcasePlate[] = []
    const maxLen = Math.max(samplePortraits.length, sampleCostumes.length)
    for (let i = 0; i < maxLen && fallback.length < 12; i++) {
      const p = samplePortraits[i]
      if (p) {
        fallback.push({
          id: `port-${p.id}`,
          imageUrl: referenceImageUrl(p.缩略图),
          title: p.发型名称 || p.标题,
          tag: p.分区 || '人像氛围',
          to: '/portraits',
        })
      }
      const c = sampleCostumes[i]
      if (c && !isContainCostumeSource(c.source)) {
        fallback.push({
          id: `cost-${c.id}`,
          imageUrl: referenceImageUrl(c.缩略图),
          title: c.服装名称,
          tag: c.分类 || '穿搭lookbook',
          to: '/costumes',
        })
      }
    }
    return fallback
  }, [publicGalleryRes.data, samplePortraits, sampleCostumes])

  const posesCount = previewRes.data?.counts.poses ?? 1439
  const costumesCount = previewRes.data?.counts.costumes ?? 3391
  const portraitsCount = previewRes.data?.counts.portraits ?? 1499
  const totalCount = posesCount + costumesCount + portraitsCount

  const activeHeroPlate =
    showcasePlates.length > 0 ? showcasePlates[heroCursor % showcasePlates.length]! : null

  const heroPairedPose =
    recipe.pose ??
    (previewDepthPoses.length > 0 ? previewDepthPoses[heroCursor % previewDepthPoses.length]! : null)
  const heroPairedCostume =
    recipe.costume ??
    (sampleCostumes.length > 0 ? sampleCostumes[heroCursor % sampleCostumes.length]! : null)
  const heroPairedPortrait =
    recipe.portrait ??
    (samplePortraits.length > 0 ? samplePortraits[heroCursor % samplePortraits.length]! : null)

  const handleShuffleHero = () => {
    setHeroCursor((c) => c + 1)
    setShutterTick((t) => t + 1)
  }

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || prefersReducedMotionNow()) return
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const nx = (e.clientX - rect.left) / rect.width - 0.5
    const ny = (e.clientY - rect.top) / rect.height - 0.5
    if (stageBgRef.current) {
      stageBgRef.current.style.transform = `translate3d(${(-nx * 10).toFixed(1)}px, ${(-ny * 8).toFixed(1)}px, 0) scale(1.04)`
    }
    if (stageCardsRef.current) {
      stageCardsRef.current.style.transform = `translate3d(${(nx * 14).toFixed(1)}px, ${(ny * 10).toFixed(1)}px, 0)`
    }
  }

  const handleStagePointerLeave = () => {
    if (stageBgRef.current) {
      stageBgRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1.02)'
    }
    if (stageCardsRef.current) {
      stageCardsRef.current.style.transform = 'translate3d(0px, 0px, 0)'
    }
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

  const folderEntries = useMemo<SpecimenFolderEntry[]>(
    () => [
      {
        to: '/poses',
        title: '动作姿势',
        subtitle: '360° 雕塑转台',
        count: posesCount.toLocaleString('zh-CN'),
        dotClass: 'bg-[#D9381E]',
        accentHex: '#D9381E',
        thumbnails: previewDepthPoses.slice(0, 3).map((item, idx) => ({
          src: referenceImageUrl(poseThumbPath(item, idx === 1)),
          alt: item.姿势名称,
          contain: true,
        })),
      },
      {
        to: '/costumes',
        title: '服装穿搭',
        subtitle: '侧挂推开衣架',
        count: costumesCount.toLocaleString('zh-CN'),
        dotClass: 'bg-[#19857B]',
        accentHex: '#19857B',
        thumbnails: sampleCostumes.slice(0, 3).map((item) => ({
          src: referenceImageUrl(item.缩略图),
          alt: item.服装名称,
          contain: isContainCostumeSource(item.source),
        })),
      },
      {
        to: '/portraits',
        title: '人像颜值',
        subtitle: '暗房弧线晾片',
        count: portraitsCount.toLocaleString('zh-CN'),
        dotClass: 'bg-[#C78F00] dark:bg-[#E5A918]',
        accentHex: '#E5A918',
        thumbnails: samplePortraits.slice(0, 3).map((item) => ({
          src: referenceImageUrl(item.缩略图),
          alt: item.发型名称 || item.标题,
          contain: false,
        })),
      },
    ],
    [posesCount, costumesCount, portraitsCount, previewDepthPoses, sampleCostumes, samplePortraits]
  )

  const shelfSpecimens = useMemo(() => {
    const pageSize = 6
    if (shelfTrack === 'pose') {
      const source = allDepthPoses
      if (source.length === 0) return []
      const start = (shelfBatch * pageSize) % source.length
      const slice = Array.from(
        { length: Math.min(pageSize, source.length) },
        (_, idx) => source[(start + idx) % source.length]!
      )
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
          onToggle: () => {
            playInkStamp()
            setPose(picked ? null : { ...item, useDepth: shelfShowDepth && hasPoseDepthMap(item) })
          },
        }
      })
    }

    if (shelfTrack === 'costume') {
      const source = sampleCostumes
      if (source.length === 0) return []
      const start = (shelfBatch * pageSize) % source.length
      const slice = Array.from(
        { length: Math.min(pageSize, source.length) },
        (_, idx) => source[(start + idx) % source.length]!
      )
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
          onToggle: () => {
            playInkStamp()
            setCostume(picked ? null : item)
          },
        }
      })
    }

    const source = samplePortraits
    if (source.length === 0) return []
    const start = (shelfBatch * pageSize) % source.length
    const slice = Array.from(
      { length: Math.min(pageSize, source.length) },
      (_, idx) => source[(start + idx) % source.length]!
    )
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
        onToggle: () => {
          playInkStamp()
          setPortrait(picked ? null : item)
        },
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
  const hasLiveGallery = (publicGalleryRes.data?.items?.length ?? 0) > 0

  return (
    <div className="relative flex w-full flex-col overflow-x-clip">
      {/* ====================================================================
       * 1. 首屏：左区编辑部宣言 + 3D 标本夹 / 右区「三轨配方 → 成片大片」黑曜石暗房主舞台
       * ==================================================================== */}
      <section
        ref={heroSectionRef}
        className="relative mx-auto w-full max-w-[1380px] px-4 pt-6 pb-12 sm:px-6 sm:pt-10 sm:pb-16 lg:px-10"
      >
        {/* 极克制金箔纸面顶部氛围微晕 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 right-6 h-72 w-72 rounded-full opacity-45 blur-3xl dark:opacity-25"
          style={{
            background: 'radial-gradient(circle, rgba(229,169,24,0.22) 0%, transparent 72%)',
          }}
        />

        <div className="grid grid-cols-1 items-start gap-9 lg:grid-cols-12 lg:items-center lg:gap-11">
          {/* 左栏：逐拍入场排印 + 直达文生图 + 3D 弹开标本夹 */}
          <div className="flex flex-col gap-5 lg:col-span-5">
            <motion.div
              initial={prefersReduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: MOTION_EASE_OUT }}
              className="inline-flex w-fit items-center gap-2 rounded-full border border-border/85 bg-card/85 px-3 py-1 text-xs text-muted-foreground backdrop-blur-xs"
            >
              <span className="size-1.5 rounded-full bg-[#D9381E]" />
              <span className="font-mono font-medium tracking-[0.04em] text-foreground tabular-nums">
                {totalCount.toLocaleString('zh-CN')}+
              </span>
              <span>整理好的三轨角色标本</span>
            </motion.div>

            <motion.div
              initial={prefersReduced ? false : { opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, delay: 0.06, ease: MOTION_EASE_OUT }}
              className="space-y-3"
            >
              <h1 className="ed-headline-tight text-4xl font-bold text-balance text-foreground sm:text-5xl lg:text-[50px] lg:leading-[1.07]">
                <span>动作、穿搭、颜值，</span>
                <br />
                <span className="text-[#855B00] dark:text-[#F5C443]">拼出你的角色大片。</span>
              </h1>
              <p className="max-w-md text-sm leading-relaxed text-muted-foreground sm:text-[15px]">
                告别盲目试错提示词。从三座实体参考馆任选姿势、服装与人像锁入配方，直达云端暗房一键成图。
              </p>
            </motion.div>

            {/* 一句话直达自由文生图 */}
            <motion.form
              initial={prefersReduced ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.44, delay: 0.12, ease: MOTION_EASE_OUT }}
              onSubmit={handlePromptLaunch}
              className="flex w-full items-center gap-1.5 rounded-full border border-border bg-card p-1.5 pl-4 shadow-[0_8px_22px_-14px_rgba(20,18,14,0.18)] transition-colors focus-within:border-foreground/45"
            >
              <SparklesIcon className="size-4 shrink-0 text-[#855B00] dark:text-[#E5A918]" />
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
                className="group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition-[transform,opacity] duration-150 ease-[var(--ease-out)] hover:opacity-90 active:scale-[0.97]"
              >
                <KineticRollText text="去画室" />
                <ArrowRightIcon className="size-3.5" />
              </button>
            </motion.form>

            {/* 三大参考库 3D 弹开实体标本夹 */}
            <motion.div
              initial={prefersReduced ? false : { opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.48, delay: 0.18, ease: MOTION_EASE_OUT }}
            >
              <SpecimenFolderNav entries={folderEntries} />
            </motion.div>
          </div>

          {/* 右栏：震撼暗房成片主舞台（真实成片大片 × 悬浮三轨配方卡 × 8 叶片机械快门切换） */}
          <motion.div
            initial={prefersReduced ? false : { opacity: 0, scale: 0.97, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.56, delay: 0.1, ease: MOTION_EASE_REVEAL }}
            className="flex flex-col gap-3.5 lg:col-span-7"
          >
            <div
              onPointerMove={handleStagePointerMove}
              onPointerLeave={handleStagePointerLeave}
              className="ks-obsidian-stage relative flex min-h-[440px] w-full flex-col justify-between overflow-hidden rounded-[22px] sm:min-h-[480px]"
            >
              {/* 8 叶片徕卡机械快门：每次换一组大片灵感时咔嚓切换 */}
              <MechanicalCameraShutter triggerTick={shutterTick} />

              {/* 主焦成片背景：平滑暗房曝光显影 + 极轻指针视差 */}
              <div
                ref={stageBgRef}
                style={{ transform: 'translate3d(0px, 0px, 0) scale(1.02)' }}
                className="absolute inset-0 transition-transform duration-300 ease-[var(--ease-out)] will-change-transform motion-reduce:transition-none"
              >
                <AnimatePresence mode="wait">
                  {activeHeroPlate ? (
                    <motion.img
                      key={activeHeroPlate.id}
                      src={activeHeroPlate.imageUrl}
                      alt={activeHeroPlate.title}
                      initial={prefersReduced ? false : { opacity: 0.25, scale: 1.06 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={prefersReduced ? { opacity: 0 } : { opacity: 0.2, scale: 0.99 }}
                      transition={{ duration: 0.48, ease: MOTION_EASE_REVEAL }}
                      className="size-full object-cover object-top"
                    />
                  ) : (
                    <div className="size-full animate-pulse bg-[#1B1916]" />
                  )}
                </AnimatePresence>
              </div>

              {/* 电影感暗角渐变：保证左侧悬浮配方卡与底部文案高对比易读 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(16,15,13,0.82) 0%, rgba(16,15,13,0.34) 44%, rgba(16,15,13,0.08) 100%), linear-gradient(0deg, rgba(14,13,12,0.88) 0%, rgba(14,13,12,0.18) 38%, rgba(14,13,12,0.28) 100%)',
                }}
              />

              {/* 顶部左操右态条 */}
              <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 p-3.5 sm:p-4">
                <button
                  type="button"
                  onClick={handleShuffleHero}
                  className="ks-liquid-glass-dark inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-transform duration-150 hover:bg-black/75 active:scale-[0.96]"
                >
                  <ShuffleIcon className="size-3.5 text-[#F5C443]" />
                  <span>换一组大片灵感</span>
                </button>

                {activeHeroPlate && (
                  <Link
                    to={activeHeroPlate.to}
                    className="ks-liquid-glass-dark inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors hover:bg-black/75"
                  >
                    <span className="max-w-[140px] truncate sm:max-w-[200px]">
                      {activeHeroPlate.title}
                    </span>
                    {typeof activeHeroPlate.likeCount === 'number' && activeHeroPlate.likeCount > 0 && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-xs text-[#F5C443] tabular-nums">
                        <HeartIcon className="size-3 fill-current" />
                        {activeHeroPlate.likeCount}
                      </span>
                    )}
                    <ArrowUpRightIcon className="size-3.5 opacity-80" />
                  </Link>
                )}
              </div>

              {/* 左侧悬浮三轨配方立体卡片流（一眼看懂：三轨参考 → 右侧大片成图） */}
              <div
                ref={stageCardsRef}
                className="relative z-20 my-auto flex flex-col justify-center gap-2.5 px-3.5 py-2 transition-transform duration-300 ease-[var(--ease-out)] will-change-transform sm:px-5 motion-reduce:transition-none"
              >
                {[
                  {
                    code: '01',
                    label: '动作姿势',
                    color: '#D9381E',
                    to: '/poses' as const,
                    title: heroPairedPose?.姿势名称 || '选择姿势',
                    src: heroPairedPose
                      ? referenceImageUrl(poseThumbPath(heroPairedPose, false))
                      : '',
                    contain: true,
                    picked: Boolean(recipe.pose),
                    tilt: '-2.2deg',
                  },
                  {
                    code: '02',
                    label: '服装穿搭',
                    color: '#19857B',
                    to: '/costumes' as const,
                    title: heroPairedCostume?.服装名称 || '选择穿搭',
                    src: heroPairedCostume ? referenceImageUrl(heroPairedCostume.缩略图) : '',
                    contain: heroPairedCostume ? isContainCostumeSource(heroPairedCostume.source) : false,
                    picked: Boolean(recipe.costume),
                    tilt: '1.6deg',
                  },
                  {
                    code: '03',
                    label: '人像颜值',
                    color: '#E5A918',
                    to: '/portraits' as const,
                    title: heroPairedPortrait?.发型名称 || heroPairedPortrait?.标题 || '选择人像',
                    src: heroPairedPortrait ? referenceImageUrl(heroPairedPortrait.缩略图) : '',
                    contain: false,
                    picked: Boolean(recipe.portrait),
                    tilt: '-1.2deg',
                  },
                ].map((slot) => (
                  <Link
                    key={slot.code}
                    to={slot.to}
                    style={{ transform: prefersReduced ? undefined : `rotate(${slot.tilt})` }}
                    className="group flex w-[186px] items-center gap-2.5 rounded-[14px] border border-white/14 bg-[#161513]/78 p-1.5 pr-3 text-[#FAF7F0] shadow-[0_12px_24px_rgba(0,0,0,0.45)] backdrop-blur-md transition-[transform,border-color,background-color] duration-200 ease-[var(--ease-out)] hover:translate-x-1.5 hover:border-[#E5A918]/65 hover:bg-[#1E1C18]/92 sm:w-[214px]"
                  >
                    <div className="relative h-14 w-11 shrink-0 overflow-hidden rounded-[9px] border border-white/10 bg-[#F4F1EA]">
                      {slot.src && (
                        <img
                          src={slot.src}
                          alt={slot.title}
                          className={cn(
                            'size-full',
                            slot.contain ? 'object-contain p-0.5' : 'object-cover object-top'
                          )}
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: slot.color }}
                          className="size-1.5 rounded-full"
                        />
                        <span className="font-mono text-xs text-[#A6A199]">{slot.code}</span>
                        <span className="text-xs font-medium text-[#FAF7F0]/85">{slot.label}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-semibold text-white">
                        {slot.title}
                      </div>
                    </div>
                    {slot.picked ? (
                      <CheckIcon className="size-3.5 shrink-0 text-[#F5C443]" />
                    ) : (
                      <ArrowUpRightIcon className="size-3.5 shrink-0 text-white/45 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" />
                    )}
                  </Link>
                ))}
              </div>

              {/* 底部直达行动条（全屏唯一朱砂红主按钮） */}
              <div className="relative z-20 flex flex-wrap items-center justify-between gap-2.5 p-3.5 sm:p-4">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">
                    {recipe.pose || recipe.costume || recipe.portrait
                      ? '已锁定你的专属三轨配方'
                      : hasLiveGallery
                        ? '公共画廊实拍成片 · 支持一键同款与配方混搭'
                        : '三轨示范组合就绪 · 随时替换任意一轨'}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    to="/blindbox"
                    className="ks-liquid-glass-dark inline-flex h-10 items-center justify-center rounded-full px-3.5 text-xs font-medium transition-[transform,background-color] duration-150 hover:bg-black/80 active:scale-[0.97]"
                  >
                    去盲盒抽一套
                  </Link>
                  <button
                    type="button"
                    onClick={handleLaunchRecipe}
                    className="skin-accent-btn group inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full px-5 text-xs font-semibold"
                  >
                    <KineticRollText text="带入配方创作台" />
                    <ArrowRightIcon className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* ====================================================================
       * 2. 全宽实景作品动效长廊（无缝水平循环，悬停停驻，点击直达灵感画廊）
       * ==================================================================== */}
      {showcasePlates.length >= 4 && (
        <section
          aria-label="公开灵感成片长廊"
          className="w-full border-y border-border/80 bg-[#141311] py-7 text-[#FAF7F0]"
        >
          <div className="mx-auto mb-4 flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-2 px-4 sm:px-6 lg:px-10">
            <div className="flex items-center gap-2.5">
              <span className="size-1.5 rounded-full bg-[#E5A918]" />
              <h2 className="text-sm font-semibold tracking-tight text-[#FAF7F0]">
                {hasLiveGallery ? '最新公开灵感成片' : '精选角色穿搭与人像大片'}
              </h2>
              <span className="font-mono text-xs text-[#A6A199]">
                悬停停驻 · 点击探索同款
              </span>
            </div>

            <Link
              to="/gallery"
              className="group inline-flex items-center gap-1 text-xs font-semibold text-[#F5C443] transition-opacity hover:opacity-85"
            >
              <span>进入完整灵感画廊</span>
              <ArrowUpRightIcon className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          </div>

          <div ref={marqueeWrapRef} className="ed-marquee-wrap relative overflow-hidden">
            {/* 左右渐变收边 */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-[#141311] to-transparent sm:w-20"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-[#141311] to-transparent sm:w-20"
            />

            <div
              className={cn(
                'flex w-max items-stretch gap-3.5 px-4',
                !prefersReduced && 'ed-marquee-track'
              )}
            >
              {[0, 1].map((dupIdx) =>
                showcasePlates.map((plate) => (
                  <Link
                    key={`${dupIdx}-${plate.id}`}
                    to={plate.to}
                    className="group relative flex h-[204px] w-[156px] shrink-0 overflow-hidden rounded-[14px] border border-white/12 bg-[#1D1C19] transition-[transform,border-color] duration-240 ease-[var(--ease-out)] hover:-translate-y-1 hover:border-[#E5A918]/70 sm:h-[232px] sm:w-[178px]"
                  >
                    <img
                      src={plate.imageUrl}
                      alt={plate.title}
                      loading="lazy"
                      decoding="async"
                      className="size-full object-cover object-top transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.05] motion-reduce:transform-none"
                    />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent p-2.5 pt-8">
                      <div className="truncate text-xs font-medium text-white">{plate.title}</div>
                      <div className="mt-0.5 flex items-center justify-between gap-1 text-xs text-white/70">
                        <span className="truncate">{plate.tag}</span>
                        {typeof plate.likeCount === 'number' && plate.likeCount > 0 && (
                          <span className="shrink-0 font-mono text-xs text-[#F5C443] tabular-nums">
                            ♥ {plate.likeCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </section>
      )}

      {/* ====================================================================
       * 3. 四大实体物理交互展厅（滚动视差逐拍入场）
       * ==================================================================== */}
      <section className="mx-auto w-full max-w-[1380px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="ed-headline-tight text-xl font-bold text-foreground sm:text-2xl">
            不止图库列表，每一座馆都是实体暗房玩具
          </h2>
          <span className="text-xs text-muted-foreground">
            全站大图内置黄铜光学放大镜 · 失败自动全额退积分
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {ATELIER_EXPERIENCES.map((item, idx) => (
            <motion.div
              key={item.code}
              initial={prefersReduced ? false : { opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={{ duration: 0.42, delay: idx * 0.06, ease: MOTION_EASE_OUT }}
            >
              <Link
                to={item.to}
                className="group relative flex h-full flex-col justify-between gap-5 overflow-hidden rounded-[18px] border border-border/85 bg-card p-5 transition-[transform,border-color,box-shadow] duration-220 ease-[var(--ease-out)] hover:-translate-y-1 hover:border-foreground/30 hover:shadow-[0_16px_32px_-14px_rgba(20,18,14,0.16)] dark:hover:shadow-[0_18px_36px_-10px_rgba(0,0,0,0.65)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    style={{ color: item.accent }}
                    className="inline-flex size-10 items-center justify-center rounded-[12px] border border-border/80 bg-muted/50 transition-transform duration-200 group-hover:scale-105"
                  >
                    <item.Icon className="size-5" />
                  </span>
                  <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    <span>{item.code}</span>
                    <ArrowUpRightIcon className="size-4 text-foreground/65 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-muted-foreground">{item.subtitle}</div>
                  <h3 className="mt-1 text-base font-bold tracking-tight text-foreground">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>

        {/* 创作双引擎快捷入口：配方创作台 + 无限节点画布 */}
        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <Link
            to="/studio"
            search={{ mode: 'recipe' }}
            className="group flex items-center justify-between gap-4 rounded-[18px] border border-border/85 bg-card px-5 py-4 transition-colors hover:border-foreground/30 hover:bg-muted/35"
          >
            <div className="flex items-center gap-3.5">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[#C42F16]/12 text-[#C42F16] dark:text-[#FF7A63]">
                <WandSparklesIcon className="size-5" />
              </span>
              <div>
                <div className="text-sm font-semibold text-foreground">配方创作台</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  三轨参考锁入 + 暗房点阵快门显影 + 多画风独立控制
                </div>
              </div>
            </div>
            <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
          </Link>

          <Link
            to="/canvas"
            className="group flex items-center justify-between gap-4 rounded-[18px] border border-border/85 bg-card px-5 py-4 transition-colors hover:border-foreground/30 hover:bg-muted/35"
          >
            <div className="flex items-center gap-3.5">
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-[#19857B]/12 text-[#19857B] dark:text-[#4FD1C5]">
                <LayersIcon className="size-5" />
              </span>
              <div>
                <div className="text-sm font-semibold text-foreground">无限节点画布</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  拖拽参考节点连线编排，同屏并行对比多组生图变体
                </div>
              </div>
            </div>
            <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground" />
          </Link>
        </div>
      </section>

      {/* ====================================================================
       * 4. 精选参考直览带：直接看真实三库标本并一键锁入底部配方
       * ==================================================================== */}
      <section className="mx-auto w-full max-w-[1380px] border-t border-border/80 px-4 py-12 sm:px-6 sm:py-14 lg:px-10">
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
                      playBrassDialTick()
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
              onClick={() => {
                playBrassDialTick()
                setShelfBatch((b) => b + 1)
              }}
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

        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 lg:grid-cols-6">
          {shelfSpecimens.length > 0
            ? shelfSpecimens.map((item, idx) => (
                <motion.button
                  key={item.key}
                  type="button"
                  aria-pressed={item.picked}
                  onClick={item.onToggle}
                  initial={prefersReduced ? false : { opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ ...MOTION_SPRING_TACTILE, delay: idx * 0.03 }}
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
                          : 'ks-liquid-glass-dark opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100'
                      )}
                    >
                      {item.picked ? (
                        <CheckIcon className="size-3.5 stroke-[2.5]" />
                      ) : (
                        <PlusIcon className="size-3.5" />
                      )}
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
                </motion.button>
              ))
            : Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="ed-mat aspect-[3/4] animate-pulse rounded-[14px]" />
              ))}
        </div>
      </section>

      {/* ====================================================================
       * 5. 克制编辑部页脚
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
