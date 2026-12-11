import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { homePreviewQuery } from '@/api/gallery'
import type { CuratedFormulaCase } from '@/components/home/curatedFormulaCases'
import { resolveHomeSprites } from '@/components/home/homeSprites'
import {
  canPrimaryRemixGalleryItem,
  resolveGalleryRemixStudioMode,
} from '@/components/gallery/galleryUtils'
import {
  LivingDarkroomStage,
  type DarkroomPlate,
} from '@/components/home/LivingDarkroomStage'
import { fetchPublicGalleryItemsApi } from '@/lib/apiClient'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import { referenceImageUrl } from '@/lib/recipeImages'
import { playMechanicalSwitch } from '@/lib/tactileFoley'
import { useStudioActions, useStudioShallow, useStudioStore } from '@/store/studioStore'

const AttributionDialog = lazy(() =>
  import('@/components/home/AttributionDialog').then((m) => ({ default: m.AttributionDialog }))
)

const CURRENT_YEAR = new Date().getFullYear()

/** 清洗画廊原始标题：剔除长提示词前缀、括号英文截断并在首个标点或 14 字处收束 */
function cleanPlateTitle(raw: string | null | undefined, fallback = '精选灵感作品'): string {
  const cleaned = (raw || '')
    .replace(/^[▼•·\s]+/, '')
    .replace(/^人物[\s:：]+/, '')
    .replace(/[（(][^）)]*[）)]?/g, '')
    .trim()
  if (!cleaned) return fallback
  const firstClause = cleaned.split(/[，。,.；;|\n]/)[0]?.trim() || cleaned
  if (firstClause.length <= 14) return firstClause
  return `${firstClause.slice(0, 13)}…`
}

export function EditorialHome() {
  const navigate = useNavigate()
  const {
    userId,
    sfwMode,
    userPrompt,
    providers,
    selectedProvider,
    selectedProfileByProvider,
    recipeExtraImages,
    hasCoreRecipe,
    hasExistingRecipe,
  } = useStudioShallow((s) => ({
    userId: s.user?.id ?? 'anon',
    sfwMode: s.platform.sfwMode !== false,
    userPrompt: s.userPrompt,
    providers: s.providers,
    selectedProvider: s.selectedProvider,
    selectedProfileByProvider: s.selectedProfileByProvider,
    recipeExtraImages: s.recipe.extraImages || [],
    hasCoreRecipe: Boolean(s.recipe.pose || s.recipe.costume || s.recipe.portrait),
    hasExistingRecipe: Boolean(
      s.recipe.pose ||
        s.recipe.costume ||
        s.recipe.portrait ||
        (s.recipe.extraImages?.length ?? 0) > 0
    ),
  }))
  const {
    setUserPrompt,
    setSelectedProvider,
    setStudioMode,
    setRemixGallerySource,
    applyRecipe,
    applyGalleryRemix,
    clearRecipe,
    dismissPreview,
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

  // 避免把画廊同款的长提示词带回首页输入框；仅在用户主动输入时覆写原有草稿
  const [draftPrompt, setDraftPrompt] = useState(() =>
    userPrompt.length <= 80 ? userPrompt : ''
  )
  const [promptDirty, setPromptDirty] = useState(false)
  const draftStateRef = useRef({
    draftPrompt,
    promptDirty,
    hasExistingRecipe,
    hasCoreRecipe,
    recipeExtraImages,
  })
  useEffect(() => {
    draftStateRef.current = {
      draftPrompt,
      promptDirty,
      hasExistingRecipe,
      hasCoreRecipe,
      recipeExtraImages,
    }
  }, [draftPrompt, promptDirty, hasExistingRecipe, hasCoreRecipe, recipeExtraImages])
  const [attributionOpen, setAttributionOpen] = useState(false)

  const publicGalleryRes = useQuery({
    queryKey: ['gallery', 'home-showcase-safe-v3', userId, sfwMode],
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      try {
        return await fetchPublicGalleryItemsApi({ sort: 'popular', homeSafe: true, limit: 20 })
      } catch {
        return null
      }
    },
  })

  // 仅在公共画廊为空需要兜底时按需拉取轻量 home-preview.json（7.3KB），不下载 3.56MB 全量静态库 JSON
  const galleryEmpty =
    publicGalleryRes.isFetched && (publicGalleryRes.data?.items?.length ?? 0) === 0
  const previewRes = useQuery({ ...homePreviewQuery, enabled: galleryEmpty })

  const sampleCostumes = useMemo(
    () => (previewRes.data?.sampleCostume ? [previewRes.data.sampleCostume] : []),
    [previewRes.data]
  )

  const samplePortraits = useMemo(
    () => (previewRes.data?.samplePortrait ? [previewRes.data.samplePortrait] : []),
    [previewRes.data]
  )

  // 首屏桌面漂浮样片 + 胶片长河作品池
  const showcasePlates = useMemo<DarkroomPlate[]>(() => {
    const live = (publicGalleryRes.data?.items ?? []).filter((it) =>
      Boolean(it.imageUrl || it.thumbUrl)
    )
    if (live.length > 0) {
      return live.slice(0, 20).map((it) => ({
        id: `gal-${it.id}`,
        imageUrl: it.thumbUrl || it.imageUrl,
        title: cleanPlateTitle(it.title, '精选灵感作品'),
        tag: it.category || '画廊',
        to: '/gallery',
        galleryItem: it,
        canRemix: canPrimaryRemixGalleryItem(it),
      }))
    }

    const fallback: DarkroomPlate[] = []
    for (let i = 0; i < 12 && fallback.length < 16; i++) {
      const p = samplePortraits[i]
      if (p) {
        fallback.push({
          id: `port-${p.id}`,
          imageUrl: referenceImageUrl(p.缩略图),
          title: cleanPlateTitle(p.发型名称 || p.标题, '人像样片'),
          tag: p.分区 || '人像样片',
          to: '/portraits',
        })
      }
      const c = sampleCostumes[i]
      if (c && !isContainCostumeSource(c.source)) {
        fallback.push({
          id: `cost-${c.id}`,
          imageUrl: referenceImageUrl(c.缩略图),
          title: cleanPlateTitle(c.服装名称, '服装样片'),
          tag: c.分类 || '服装样片',
          to: '/costumes',
        })
      }
    }
    return fallback
  }, [publicGalleryRes.data, samplePortraits, sampleCostumes])

  const handleDraftPromptChange = useCallback((val: string) => {
    setDraftPrompt(val)
    setPromptDirty(true)
  }, [])

  const handleLaunchStudio = useCallback(
    (mode: 'prompt' | 'edit' = 'prompt') => {
      const {
        draftPrompt: curDraft,
        promptDirty: isDirty,
        hasExistingRecipe: hasRecipe,
        hasCoreRecipe: hasCore,
        recipeExtraImages: extras,
      } = draftStateRef.current
      const trimmed = curDraft.trim()
      setRemixGallerySource(null)
      if (mode === 'edit' && hasCore) {
        // 参考转绘清理残留三轨槽位避免被旧槽位劫持，仅保留已有附图，并提供撤销入口
        const prevSnapshot = useStudioStore.getState().recipe
        applyRecipe({
          portrait: null,
          costume: null,
          pose: null,
          extraImages: extras,
        })
        toast.info('已切换为参考转绘并暂清旧参考组合', {
          action: {
            label: '恢复旧组合',
            onClick: () => applyRecipe(prevSnapshot),
          },
        })
      }
      if (!trimmed && !isDirty) {
        if (mode === 'prompt' && hasRecipe) {
          void navigate({ to: '/studio', search: { mode: 'recipe' } })
          return
        }
        void navigate({ to: '/studio', search: { mode } })
        return
      }
      if (mode !== 'edit') {
        if (hasRecipe) {
          const prevSnapshot = useStudioStore.getState().recipe
          clearRecipe({ silent: true })
          toast.info('已切换为文案创作并暂清旧参考组合', {
            action: {
              label: '恢复旧组合',
              onClick: () => applyRecipe(prevSnapshot),
            },
          })
        } else {
          clearRecipe({ silent: true })
        }
      }
      dismissPreview()
      setStudioMode('prompt')
      if (isDirty || trimmed) {
        setUserPrompt(trimmed)
      }
      void navigate({ to: '/studio', search: { mode } })
    },
    [
      applyRecipe,
      clearRecipe,
      dismissPreview,
      navigate,
      setRemixGallerySource,
      setStudioMode,
      setUserPrompt,
    ]
  )

  const handleApplyTheaterRecipe = useCallback(
    (item: CuratedFormulaCase) => {
      setRemixGallerySource(null)
      setUserPrompt('')
      setStudioMode('recipe')
      applyRecipe({
        pose: { ...item.pose, useDepth: false },
        costume: item.costume,
        portrait: item.portrait,
        extraImages: [],
      })
      setStylePreset('none')
      setSceneNote('')
      toast.success('已加入参考素材，进入创作台即可生成')
      void navigate({ to: '/studio', search: { mode: 'recipe' } })
    },
    [
      applyRecipe,
      navigate,
      setRemixGallerySource,
      setSceneNote,
      setStudioMode,
      setStylePreset,
      setUserPrompt,
    ]
  )

  const handleQuickRemixPlate = useCallback(
    (plate: DarkroomPlate) => {
      playMechanicalSwitch(1.05)
      const item = plate.galleryItem
      if (plate.canRemix && item) {
        applyGalleryRemix(item)
        const nextMode = resolveGalleryRemixStudioMode(item)
        void navigate({ to: '/studio', search: { mode: nextMode } })
        return
      }
      if (plate.to === '/gallery' && item?.id) {
        void navigate({ to: '/gallery', search: { item: item.id } })
        return
      }
      void navigate({ to: plate.to })
    },
    [applyGalleryRemix, navigate]
  )

  return (
    <div className="relative flex w-full flex-col overflow-x-clip">
      <LivingDarkroomStage
        plates={showcasePlates}
        sprites={homeSprites}
        selectedSpriteId={activeSpriteId}
        onSelectSprite={setSelectedProvider}
        onApplyTheaterRecipe={handleApplyTheaterRecipe}
        draftPrompt={draftPrompt}
        onDraftPromptChange={handleDraftPromptChange}
        onLaunchStudio={handleLaunchStudio}
        onQuickRemixPlate={handleQuickRemixPlate}
      />

      <footer className="mx-auto flex w-full max-w-[1476px] flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t border-border/70 px-3 py-8 text-xs text-muted-foreground sm:px-5 lg:px-7">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="ed-oval-stamp text-foreground/85">CASTDECK © {CURRENT_YEAR}</span>
          <span className="font-editorial-serif text-xs tracking-[0.04em]">
            AI 视觉创作平台
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link to="/gallery" className="transition-colors hover:text-foreground">
            画廊
          </Link>
          <Link to="/studio" className="transition-colors hover:text-foreground">
            创作台
          </Link>
          <Link to="/canvas" className="transition-colors hover:text-foreground">
            无限画布
          </Link>
          <Link to="/status" className="transition-colors hover:text-foreground">
            服务状态
          </Link>
          <button
            type="button"
            onClick={() => setAttributionOpen(true)}
            className="cursor-pointer font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground/60"
          >
            使用规范与素材来源
          </button>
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
