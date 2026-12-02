import { Suspense, lazy, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { costumesQuery, homePreviewQuery, portraitsQuery } from '@/api/gallery'
import type { FormulaApplyPayload } from '@/components/home/FormulaShowcaseStage'
import { resolveHomeSprites } from '@/components/home/homeSprites'
import {
  LivingDarkroomStage,
  type DarkroomPlate,
} from '@/components/home/LivingDarkroomStage'
import { fetchPublicGalleryItemsApi } from '@/lib/apiClient'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { PoseItem } from '@/types/gallery'

const AttributionDialog = lazy(() =>
  import('@/components/home/AttributionDialog').then((m) => ({ default: m.AttributionDialog }))
)

const CURRENT_YEAR = new Date().getFullYear()

function scoreHomePose(p: PoseItem): number {
  if (p.体系 === '全身单人・标准系') return 0
  if (p.体系 === '上半身单人' && p.分类.includes('可爱')) return 1
  if (p.体系 === '上半身单人') return 2
  if (p.体系 === '全身单人・性感系') return 3
  return 4
}

export function EditorialHome() {
  const navigate = useNavigate()
  const { userPrompt, providers, selectedProvider, selectedProfileByProvider } = useStudioShallow(
    (s) => ({
      userPrompt: s.userPrompt,
      providers: s.providers,
      selectedProvider: s.selectedProvider,
      selectedProfileByProvider: s.selectedProfileByProvider,
    })
  )
  const {
    setUserPrompt,
    setSelectedProvider,
    setStudioMode,
    setRemixGallerySource,
    applyRecipe,
    setStylePreset,
    setSceneNote,
  } = useStudioActions()

  const homeSprites = useMemo(
    () => resolveHomeSprites(providers, selectedProfileByProvider),
    [providers, selectedProfileByProvider]
  )
  const activeSpriteId = homeSprites.some((s) => s.providerId === selectedProvider)
    ? selectedProvider
    : (homeSprites[0]?.providerId ?? selectedProvider)

  const [draftPrompt, setDraftPrompt] = useState(userPrompt)
  const [attributionOpen, setAttributionOpen] = useState(false)

  const previewRes = useQuery(homePreviewQuery)
  const costumesRes = useQuery(costumesQuery)
  const portraitsRes = useQuery(portraitsQuery)

  const publicGalleryRes = useQuery({
    queryKey: ['gallery', 'home-showcase-popular'],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return await fetchPublicGalleryItemsApi({ sort: 'popular', limit: 15 })
      } catch {
        return null
      }
    },
  })

  // 仅取标准姿势图（彻底不展示深度图，优先展示标准系与上半身姿态）
  const samplePoses = useMemo<PoseItem[]>(() => {
    const raw = (previewRes.data?.depthPoses ?? []).filter((p) => Boolean(p.缩略图))
    return [...raw]
      .sort((a, b) => scoreHomePose(a) - scoreHomePose(b))
      .map((p) => ({ ...p, useDepth: false }))
  }, [previewRes.data])

  const sampleCostumes = useMemo(() => {
    const pool = (costumesRes.data ?? []).filter((c) => Boolean(c.缩略图))
    if (pool.length === 0) {
      return previewRes.data?.sampleCostume ? [previewRes.data.sampleCostume] : []
    }
    return pool.slice(0, 12)
  }, [costumesRes.data, previewRes.data])

  const samplePortraits = useMemo(() => {
    const pool = (portraitsRes.data ?? []).filter((p) => Boolean(p.缩略图))
    if (pool.length === 0) {
      return previewRes.data?.samplePortrait ? [previewRes.data.samplePortrait] : []
    }
    return pool.slice(0, 12)
  }, [portraitsRes.data, previewRes.data])

  // 首屏桌面漂浮样片 + 胶片长河作品池
  const showcasePlates = useMemo<DarkroomPlate[]>(() => {
    const live = (publicGalleryRes.data?.items ?? []).filter((it) =>
      Boolean(it.imageUrl || it.thumbUrl)
    )
    if (live.length > 0) {
      return live.slice(0, 12).map((it) => ({
        id: `gal-${it.id}`,
        imageUrl: it.thumbUrl || it.imageUrl,
        title: (it.title || '精选灵感作品').replace(/^▼\s*/, ''),
        tag: it.category || '灵感画廊',
        to: '/gallery',
        galleryItem: it,
      }))
    }

    const fallback: DarkroomPlate[] = []
    for (let i = 0; i < 8 && fallback.length < 10; i++) {
      const p = samplePortraits[i]
      if (p) {
        fallback.push({
          id: `port-${p.id}`,
          imageUrl: referenceImageUrl(p.缩略图),
          title: p.发型名称 || p.标题,
          tag: p.分区 || '人像样片',
          to: '/gallery',
        })
      }
      const c = sampleCostumes[i]
      if (c && !isContainCostumeSource(c.source)) {
        fallback.push({
          id: `cost-${c.id}`,
          imageUrl: referenceImageUrl(c.缩略图),
          title: c.服装名称,
          tag: c.分类 || '服饰样片',
          to: '/gallery',
        })
      }
    }
    return fallback
  }, [publicGalleryRes.data, samplePortraits, sampleCostumes])

  const poseCount = previewRes.data?.counts.poses ?? 1439
  const costumeCount = previewRes.data?.counts.costumes ?? 3391
  const portraitCount = previewRes.data?.counts.portraits ?? 1499
  const totalArchiveCount = poseCount + costumeCount + portraitCount

  const handleLaunchStudio = (mode: 'prompt' | 'edit') => {
    setStudioMode('prompt')
    setRemixGallerySource(null)
    if (draftPrompt.trim()) {
      setUserPrompt(draftPrompt.trim())
    } else if (mode === 'edit') {
      setUserPrompt('')
    }
    void navigate({ to: '/studio', search: { mode: 'prompt' } })
  }

  const handleApplyFormula = (payload: FormulaApplyPayload) => {
    setRemixGallerySource(null)
    const hasAnyRef = Boolean(payload.pose || payload.costume || payload.portrait)
    if (!hasAnyRef) {
      setStudioMode('prompt')
      toast.success('已进入自由文生暗房，写下你的「？」即可显影')
      void navigate({ to: '/studio', search: { mode: 'prompt' } })
      return
    }
    setStudioMode('recipe')
    applyRecipe({
      pose: payload.pose ? { ...payload.pose, useDepth: false } : null,
      costume: payload.costume ?? null,
      portrait: payload.portrait ?? null,
      extraImages: [],
    })
    setStylePreset('none')
    setSceneNote('')
    toast.success('已装填所选参考素材，补充你的「？」即可开画')
    void navigate({ to: '/studio', search: { mode: 'recipe' } })
  }

  const handleQuickRemixPlate = (plate: DarkroomPlate) => {
    playMechanicalSwitch(1.05)
    const item = plate.galleryItem
    if (item && (item.promptText || item.promptZh)) {
      const promptStr = (item.promptZh || item.promptText || '').trim()
      setUserPrompt(promptStr)
      setStudioMode('prompt')
      setRemixGallerySource({
        itemId: item.id,
        title: plate.title,
        authorName: item.authorName || '社区创作者',
        mode: item.creationKind === 'i2i_redraw' ? 'redraw_own' : 't2i',
      })
      void navigate({ to: '/studio', search: { mode: 'prompt' } })
      return
    }
    void navigate({ to: plate.to })
  }

  return (
    <div className="relative flex w-full flex-col overflow-x-clip">
      <LivingDarkroomStage
        plates={showcasePlates}
        sprites={homeSprites}
        selectedSpriteId={activeSpriteId}
        onSelectSprite={setSelectedProvider}
        onApplyFormula={handleApplyFormula}
        atelierPoses={samplePoses}
        atelierCostumes={sampleCostumes}
        atelierPortraits={samplePortraits}
        archiveCounts={{
          poses: poseCount,
          costumes: costumeCount,
          portraits: portraitCount,
        }}
        draftPrompt={draftPrompt}
        onDraftPromptChange={setDraftPrompt}
        onLaunchStudio={handleLaunchStudio}
        onQuickRemixPlate={handleQuickRemixPlate}
        totalArchiveCount={totalArchiveCount}
      />

      <footer className="mx-auto flex w-full max-w-[1380px] flex-wrap items-center justify-between gap-4 border-t border-border/70 px-4 py-7 text-xs text-muted-foreground sm:px-6 lg:px-10">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="ed-oval-stamp text-foreground/85">CASTDECK © {CURRENT_YEAR}</span>
          <span className="font-editorial-serif text-xs tracking-[0.04em]">
            和纸金箔暗房 · AI 视觉创作平台
          </span>
        </div>
        <button
          type="button"
          onClick={() => setAttributionOpen(true)}
          className="ed-underline-stamp cursor-pointer font-medium"
        >
          图库数据来源与许可说明
        </button>
      </footer>

      {attributionOpen && (
        <Suspense fallback={null}>
          <AttributionDialog open={attributionOpen} onOpenChange={setAttributionOpen} />
        </Suspense>
      )}
    </div>
  )
}
