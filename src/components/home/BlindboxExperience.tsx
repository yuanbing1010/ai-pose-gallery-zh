import { useCallback, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { PackStage, type DrawnPack } from '@/components/home/PackStage'
import { toast } from '@/lib/notifications'
import { hasPoseDepthMap } from '@/lib/recipeImages'
import { getStudioMuted, setStudioMuted } from '@/lib/studioAudio'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { useStudio } from '@/store/studioStore'

export function BlindboxExperience() {
  const navigate = useNavigate()
  const { data: posesData } = useSuspenseQuery(posesQuery)
  const { data: costumes } = useSuspenseQuery(costumesQuery)
  const { data: portraits } = useSuspenseQuery(portraitsQuery)
  const { recipe, setPortrait, setCostume, setPose, poseDepthMode } = useStudio()

  const [packSeed, setPackSeed] = useState(0)
  const [slotTitleOverrides, setSlotTitleOverrides] = useState<
    Partial<Record<'portrait' | 'costume' | 'pose', string>>
  >({})
  const [muted, setMuted] = useState(() => getStudioMuted())

  const rollDrawnPack = useCallback((): DrawnPack | null => {
    if (!posesData.items.length || !costumes.length || !portraits.length) return null
    const pickedPose = posesData.items[Math.floor(Math.random() * posesData.items.length)]
    return {
      portrait: portraits[Math.floor(Math.random() * portraits.length)],
      costume: costumes[Math.floor(Math.random() * costumes.length)],
      pose: {
        ...pickedPose,
        useDepth: hasPoseDepthMap(pickedPose) ? poseDepthMode : false,
      },
    }
  }, [posesData.items, costumes, portraits, poseDepthMode])

  const [drawnPack, setDrawnPack] = useState<DrawnPack | null>(() => rollDrawnPack())

  const handleRedraw = useCallback(() => {
    const next = rollDrawnPack()
    if (next) {
      setDrawnPack(next)
      setSlotTitleOverrides({})
      setPackSeed((s) => s + 1)
    }
  }, [rollDrawnPack])

  const handleSynthesize = useCallback(
    (pack: DrawnPack) => {
      setPortrait(pack.portrait)
      setCostume(pack.costume)
      setPose(pack.pose)
    },
    [setPortrait, setCostume, setPose]
  )

  const handleSynthesizeSlot = useCallback(
    (slot: 'portrait' | 'costume' | 'pose', pack: DrawnPack) => {
      if (slot === 'portrait') setPortrait(pack.portrait)
      else if (slot === 'costume') setCostume(pack.costume)
      else setPose(pack.pose)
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
          const label = pick.发型名称 === '标准基础款' ? pick.标题 || pick.发型名称 : pick.发型名称 || pick.标题
          setSlotTitleOverrides((prev) => ({ ...prev, portrait: label }))
          toast.success(`已单换人像：${label}`)
        }
      } else if (slot === 'costume' && costumes.length > 0) {
        const pool = costumes.filter((c) => c.id !== recipe.costume?.id)
        const pick = (pool.length > 0 ? pool : costumes)[Math.floor(Math.random() * (pool.length || costumes.length))]
        if (pick) {
          setCostume(pick)
          setSlotTitleOverrides((prev) => ({ ...prev, costume: pick.服装名称 }))
          toast.success(`已单换服装：${pick.服装名称}`)
        }
      } else if (slot === 'pose' && posesData.items.length > 0) {
        const pool = posesData.items.filter((p) => p.id !== recipe.pose?.id)
        const pick = (pool.length > 0 ? pool : posesData.items)[Math.floor(Math.random() * (pool.length || posesData.items.length))]
        if (pick) {
          setPose({
            ...pick,
            useDepth: hasPoseDepthMap(pick) ? poseDepthMode : false,
          })
          setSlotTitleOverrides((prev) => ({ ...prev, pose: pick.姿势名称 }))
          toast.success(`已单换姿势：${pick.姿势名称}`)
        }
      }
      window.dispatchEvent(
        new CustomEvent('recipe-dock-impact', {
          detail: { slot, index: 0, isFinal: true },
        })
      )
    },
    [costumes, poseDepthMode, portraits, posesData.items, recipe.costume?.id, recipe.portrait?.id, recipe.pose?.id, setCostume, setPortrait, setPose]
  )

  const totalReferenceCount = posesData.items.length + costumes.length + portraits.length

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">CASTDECK 盲盒抽卡</h1>
      {drawnPack && (
        <PackStage
          variant="inline"
          drawn={drawnPack}
          totalCount={totalReferenceCount}
          packSeed={packSeed}
          muted={muted}
          onToggleMute={() => {
            setMuted((m) => {
              const next = !m
              setStudioMuted(next)
              return next
            })
          }}
          onRedraw={handleRedraw}
          onSynthesize={handleSynthesize}
          onSynthesizeSlot={handleSynthesizeSlot}
          onRerollSlot={handleRerollSlot}
          slotTitleOverrides={slotTitleOverrides}
          onGoToStudio={() => void navigate({ to: '/studio', search: { mode: 'recipe' } })}
        />
      )}
    </div>
  )
}
