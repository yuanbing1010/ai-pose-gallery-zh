import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { DicesIcon, RefreshCwIcon } from 'lucide-react'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { EmptyState } from '@/components/common/EmptyState'
import { PackStage, type DrawnPack, type PackSlotSnapshot } from '@/components/home/PackStage'
import { Button } from '@/components/ui/button'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { toast } from '@/lib/notifications'
import { hasPoseDepthMap, poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { getStudioMuted, setStudioMuted } from '@/lib/studioAudio'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { PortraitItem } from '@/types/gallery'

function resolvePortraitLabel(p: PortraitItem): string {
  return p.发型名称 === '标准基础款'
    ? p.标题 || [p.发长, p.分区].filter(Boolean).join(' · ') || p.发型名称
    : p.发型名称 || p.标题
}

export function BlindboxExperience() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: posesData } = useSuspenseQuery(posesQuery)
  const { data: costumes } = useSuspenseQuery(costumesQuery)
  const { data: portraits } = useSuspenseQuery(portraitsQuery)
  const { recipe, poseDepthMode, poseFrontOnly } = useStudioShallow((s) => ({
    recipe: s.recipe,
    poseDepthMode: s.poseDepthMode,
    poseFrontOnly: s.poseFrontOnly,
  }))
  const { setPortrait, setCostume, setPose } = useStudioActions()
  const eligiblePoses = useMemo(() => {
    if (!poseFrontOnly) return posesData.items
    const front = posesData.items.filter((p) => p.角度 === '正面')
    return front.length > 0 ? front : posesData.items
  }, [posesData.items, poseFrontOnly])

  const [packSeed, setPackSeed] = useState(0)
  const [slotTitleOverrides, setSlotTitleOverrides] = useState<
    Partial<Record<'portrait' | 'costume' | 'pose', string>>
  >({})
  const [acceptedSlotIds, setAcceptedSlotIds] = useState<
    Partial<Record<'portrait' | 'costume' | 'pose', string>>
  >({})
  const [muted, setMuted] = useState(() => getStudioMuted())

  const rollDrawnPack = useCallback((): DrawnPack | null => {
    if (!eligiblePoses.length || !costumes.length || !portraits.length) return null
    const pickedPose = eligiblePoses[Math.floor(Math.random() * eligiblePoses.length)]
    return {
      portrait: portraits[Math.floor(Math.random() * portraits.length)],
      costume: costumes[Math.floor(Math.random() * costumes.length)],
      pose: {
        ...pickedPose,
        useDepth: hasPoseDepthMap(pickedPose) ? poseDepthMode : false,
      },
    }
  }, [eligiblePoses, costumes, portraits, poseDepthMode])

  const [drawnPack, setDrawnPack] = useState<DrawnPack | null>(() => rollDrawnPack())

  useEffect(() => {
    if (drawnPack || !posesData.items.length || !costumes.length || !portraits.length) return
    const timer = window.setTimeout(() => {
      const next = rollDrawnPack()
      if (next) {
        setDrawnPack(next)
        setSlotTitleOverrides({})
        setAcceptedSlotIds({})
        setPackSeed((s) => s + 1)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [drawnPack, posesData.items.length, costumes.length, portraits.length, rollDrawnPack])

  const handleRedraw = useCallback(() => {
    const next = rollDrawnPack()
    if (next) {
      setDrawnPack(next)
      setSlotTitleOverrides({})
      setAcceptedSlotIds({})
      setPackSeed((s) => s + 1)
    }
  }, [rollDrawnPack])

  const handleRetryLoad = useCallback(() => {
    void Promise.all([
      qc.invalidateQueries({ queryKey: posesQuery.queryKey }),
      qc.invalidateQueries({ queryKey: costumesQuery.queryKey }),
      qc.invalidateQueries({ queryKey: portraitsQuery.queryKey }),
    ])
  }, [qc])

  const handleSynthesize = useCallback(
    (pack: DrawnPack) => {
      setPortrait(pack.portrait)
      setCostume(pack.costume)
      setPose(pack.pose)
      setAcceptedSlotIds({
        portrait: pack.portrait.id,
        costume: pack.costume.id,
        pose: pack.pose.id,
      })
    },
    [setPortrait, setCostume, setPose]
  )

  const handleSynthesizeSlot = useCallback(
    (slot: 'portrait' | 'costume' | 'pose', pack: DrawnPack) => {
      if (slot === 'portrait') {
        setPortrait(pack.portrait)
        setAcceptedSlotIds((prev) => ({ ...prev, portrait: pack.portrait.id }))
      } else if (slot === 'costume') {
        setCostume(pack.costume)
        setAcceptedSlotIds((prev) => ({ ...prev, costume: pack.costume.id }))
      } else {
        setPose(pack.pose)
        setAcceptedSlotIds((prev) => ({ ...prev, pose: pack.pose.id }))
      }
    },
    [setPortrait, setCostume, setPose]
  )

  const handleRerollSlot = useCallback(
    (slot: 'portrait' | 'costume' | 'pose') => {
      playBrassDialTick()
      if (slot === 'portrait' && portraits.length > 0) {
        const pool = portraits.filter((p) => p.id !== recipe.portrait?.id)
        const pick = (pool.length > 0 ? pool : portraits)[Math.floor(Math.random() * (pool.length || portraits.length))]
        if (pick) {
          setPortrait(pick)
          setDrawnPack((prev) => (prev ? { ...prev, portrait: pick } : prev))
          const label = resolvePortraitLabel(pick)
          setSlotTitleOverrides((prev) => ({ ...prev, portrait: label }))
          setAcceptedSlotIds((prev) => ({ ...prev, portrait: pick.id }))
          toast.success(`已单换人像：${label}`)
        }
      } else if (slot === 'costume' && costumes.length > 0) {
        const pool = costumes.filter((c) => c.id !== recipe.costume?.id)
        const pick = (pool.length > 0 ? pool : costumes)[Math.floor(Math.random() * (pool.length || costumes.length))]
        if (pick) {
          setCostume(pick)
          setDrawnPack((prev) => (prev ? { ...prev, costume: pick } : prev))
          setSlotTitleOverrides((prev) => ({ ...prev, costume: pick.服装名称 }))
          setAcceptedSlotIds((prev) => ({ ...prev, costume: pick.id }))
          toast.success(`已单换服装：${pick.服装名称}`)
        }
      } else if (slot === 'pose' && eligiblePoses.length > 0) {
        const pool = eligiblePoses.filter((p) => p.id !== recipe.pose?.id)
        const pick = (pool.length > 0 ? pool : eligiblePoses)[Math.floor(Math.random() * (pool.length || eligiblePoses.length))]
        if (pick) {
          const nextPose = {
            ...pick,
            useDepth: hasPoseDepthMap(pick) ? poseDepthMode : false,
          }
          setPose(nextPose)
          setDrawnPack((prev) => (prev ? { ...prev, pose: nextPose } : prev))
          setSlotTitleOverrides((prev) => ({ ...prev, pose: pick.姿势名称 }))
          setAcceptedSlotIds((prev) => ({ ...prev, pose: pick.id }))
          toast.success(`已单换姿势：${pick.姿势名称}`)
        }
      }
      window.dispatchEvent(
        new CustomEvent('recipe-dock-impact', {
          detail: { slot, index: 0, isFinal: true },
        })
      )
    },
    [costumes, eligiblePoses, poseDepthMode, portraits, recipe.costume?.id, recipe.portrait?.id, recipe.pose?.id, setCostume, setPortrait, setPose]
  )

  const recipeSlots = useMemo<Record<'portrait' | 'costume' | 'pose', PackSlotSnapshot | null>>(
    () => ({
      portrait: recipe.portrait
        ? {
            id: recipe.portrait.id,
            title: resolvePortraitLabel(recipe.portrait),
            img: referenceImageUrl(recipe.portrait.缩略图),
          }
        : null,
      costume: recipe.costume
        ? {
            id: recipe.costume.id,
            title: recipe.costume.服装名称,
            img: referenceImageUrl(recipe.costume.缩略图),
            contain: isContainCostumeSource(recipe.costume.source),
          }
        : null,
      pose: recipe.pose
        ? {
            id: recipe.pose.id,
            title: recipe.pose.姿势名称,
            img: referenceImageUrl(poseThumbPath(recipe.pose)),
            contain: recipe.pose.source === 'x-community',
          }
        : null,
    }),
    [recipe.costume, recipe.portrait, recipe.pose]
  )

  const totalReferenceCount = posesData.items.length + costumes.length + portraits.length

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">盲盒抽卡</h1>
      {drawnPack ? (
        <PackStage
          variant="inline"
          drawn={drawnPack}
          totalCount={totalReferenceCount}
          packSeed={packSeed}
          muted={muted}
          onToggleMute={() => {
            const next = !muted
            setStudioMuted(next)
            setMuted(next)
          }}
          onRedraw={handleRedraw}
          onSynthesize={handleSynthesize}
          onSynthesizeSlot={handleSynthesizeSlot}
          onRerollSlot={handleRerollSlot}
          slotTitleOverrides={slotTitleOverrides}
          recipeSlots={recipeSlots}
          acceptedSlotIds={acceptedSlotIds}
          onGoToStudio={() => void navigate({ to: '/studio', search: { mode: 'recipe' } })}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center px-4 py-12">
          <EmptyState
            icon={DicesIcon}
            title="暂无可抽取的盲盒卡包"
            description="姿势、服装或人像素材库暂未加载完成，请点击重新加载后再试。"
            action={
              <Button
                type="button"
                onClick={handleRetryLoad}
                className="skin-accent-btn h-10 rounded-full border-0 px-5 text-xs font-semibold text-white"
              >
                <RefreshCwIcon className="size-3.5" />
                <span>重新加载卡包</span>
              </Button>
            }
          />
        </div>
      )}
    </div>
  )
}
