import { lazy, Suspense, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import {
  ApertureIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DicesIcon,
  ImagePlusIcon,
  ImagesIcon,
  LoaderCircleIcon,
  PersonStandingIcon,
  ShirtIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import type { SourcePickerTab } from '@/components/common/ReferenceSourcePickerDialog'

const ReferenceSourcePickerDialog = lazy(() =>
  import('@/components/common/ReferenceSourcePickerDialog').then((m) => ({
    default: m.ReferenceSourcePickerDialog,
  }))
)
import { CameraViewfinderDiagram } from '@/components/studio/CameraViewfinderDiagram'
import type { StudioLayoutProps } from '@/components/studio/layouts/types'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { isContainCostumeSource, selectCostumeView } from '@/lib/costumeSources'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import {
  hasPoseDepthMap,
  poseImagePath,
  poseThumbPath,
  referenceImageUrl,
  toPrivateThumbUrl,
  uploadedReferences,
} from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  PUBLIC_CAMERA_PRESETS,
  type UserAssetDimension,
  type UserAssetDTO,
} from '../../../shared/studio'

const DIM_LABELS: Record<UserAssetDimension, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
  scene: '场景',
  prop: '道具',
  style: '画风',
  camera: '镜头',
}

function parseExtraRole(name: string): {
  roleLabel: string
  cleanTitle: string
  badgeClass: string
} {
  if (name.startsWith('场景：') || name.startsWith('场景:')) {
    return {
      roleLabel: '场景',
      cleanTitle: name.slice(3).trim() || '场景参考',
      badgeClass: 'bg-[#C87D20]/15 text-[#854D0B] dark:text-[#F4C27A]',
    }
  }
  if (name.startsWith('道具：') || name.startsWith('道具:')) {
    return {
      roleLabel: '道具',
      cleanTitle: name.slice(3).trim() || '道具参考',
      badgeClass: 'bg-[#9F4A2B]/15 text-[#8A3B1E] dark:text-[#F0A489]',
    }
  }
  return {
    roleLabel: '参考图',
    cleanTitle: name.trim() || '参考图',
    badgeClass: 'bg-secondary text-muted-foreground',
  }
}

/** 磁吸触控托盘按键（h-9 / 36px 起步，悬停柔和抬升 + 拨盘音效，彻底告别 26px 后台小药丸） */
function DockButton({
  active = false,
  accentClass,
  disabled,
  onClick,
  children,
}: {
  active?: boolean
  accentClass?: string
  disabled?: boolean
  onClick?: () => void
  children: React.ReactNode
}) {
  const prefersReduced = useReducedMotion()
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileHover={prefersReduced || disabled ? undefined : { y: -2, scale: 1.03 }}
      whileTap={prefersReduced || disabled ? undefined : { y: 0.5, scale: 0.98 }}
      transition={MOTION_SPRING_CRISP}
      onClick={onClick}
      className={cn(
        'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors disabled:opacity-50',
        active
          ? accentClass || 'border-foreground/40 bg-foreground text-background'
          : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
      )}
    >
      {children}
    </motion.button>
  )
}

export function StudioUnifiedAssetRail({ s }: { s: StudioLayoutProps }) {
  const prefersReduced = useReducedMotion()
  const { user } = useStudioShallow((st) => ({ user: st.user }))
  const {
    openAuthModal,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
    reorderExtraImages,
    setActiveCustomStyleCard,
    setActiveCameraCard,
  } = useStudioActions()

  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerMounted, setSourcePickerMounted] = useState(false)
  if (sourcePickerOpen && !sourcePickerMounted) setSourcePickerMounted(true)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('gallery')

  const recentSucceededWorks = useMemo(
    () =>
      sourcePickerOpen
        ? s.history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl))
        : [],
    [sourcePickerOpen, s.history]
  )

  const handlePickAsset = (asset: UserAssetDTO) => {
    if (asset.dimension === 'style') {
      setActiveCustomStyleCard({
        id: asset.id,
        title: asset.title,
        tags: asset.tags,
        palette: asset.palette,
        previewUrl: asset.imageUrl ?? null,
        promptPayload: asset.promptPayload,
      })
    } else if (asset.dimension === 'camera') {
      setActiveCameraCard({
        id: asset.id,
        title: asset.title,
        tags: asset.tags,
        promptPayload: asset.promptPayload,
        source: 'private',
      })
    } else if (asset.imageUrl) {
      if (asset.dimension === 'scene' || asset.dimension === 'prop') {
        addExtraImage({
          name: `${DIM_LABELS[asset.dimension]}：${asset.title}`,
          url: asset.imageUrl,
          r2Key: asset.r2Key ?? undefined,
          silent: true,
        })
      } else {
        const refs = uploadedReferences(
          asset.title,
          asset.imageUrl,
          1024,
          1365,
          0,
          asset.r2Key ?? undefined
        )
        if (asset.dimension === 'pose') setPose(refs.pose)
        else if (asset.dimension === 'costume') setCostume(refs.costume)
        else setPortrait(refs.portrait)
      }
    }
    playInkStamp()
    toast.success(`已选入${DIM_LABELS[asset.dimension]}：「${asset.title}」`)
  }

  const poseItem = s.recipe.pose
  const costumeItem = s.recipe.costume
  const portraitItem = s.recipe.portrait
  const poseHasDepth = poseItem ? hasPoseDepthMap(poseItem) : false
  const poseThumbUrl = poseItem
    ? referenceImageUrl(poseThumbPath(poseItem, Boolean(poseItem.useDepth && poseHasDepth)))
    : ''
  const poseFullUrl = poseItem
    ? referenceImageUrl(poseImagePath(poseItem, Boolean(poseItem.useDepth && poseHasDepth)))
    : ''
  const costumeThumbUrl = costumeItem
    ? referenceImageUrl(costumeItem.缩略图 || costumeItem.原图)
    : ''
  const costumeFullUrl = costumeItem
    ? referenceImageUrl(costumeItem.预览图 || costumeItem.原图 || costumeItem.缩略图)
    : ''
  const portraitThumbUrl = portraitItem
    ? referenceImageUrl(portraitItem.缩略图 || portraitItem.原图)
    : ''
  const portraitFullUrl = portraitItem
    ? referenceImageUrl(portraitItem.原图 || portraitItem.缩略图)
    : ''

  const activeCount =
    (poseItem ? 1 : 0) +
    (costumeItem ? 1 : 0) +
    (portraitItem ? 1 : 0) +
    s.extraImages.length +
    s.mentionedCast.length

  return (
    <>
      <div
        className={cn(
          'space-y-2.5 rounded-2xl border p-3 transition-colors',
          s.isDragging
            ? 'border-[#D9381E] bg-[#D9381E]/5 ring-1 ring-[#D9381E]/25'
            : s.remixGallerySource?.mode === 'redraw_own' && s.extraImages.length === 0
              ? 'border-[#19857B]/70 bg-[#19857B]/8 ring-1 ring-[#19857B]/25'
              : 'border-border/80 bg-secondary/30'
        )}
      >
        {/* 磁吸参考托盘：逻辑分组清晰（左：5 个平权参考类别 | 右：我的收藏 & 传图） */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* 组 1：五个平权视觉类别（36px 宽裕触控键） */}
            <div className="flex flex-wrap items-center gap-1.5">
              <motion.div
                whileHover={prefersReduced ? undefined : { y: -2, scale: 1.03 }}
                whileTap={prefersReduced ? undefined : { y: 0.5, scale: 0.98 }}
                transition={MOTION_SPRING_CRISP}
              >
                <Link
                  to="/poses"
                  title="前往姿势库挑选姿势参考"
                  onClick={() => playBrassDialTick()}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    poseItem
                      ? 'border-[#D9381E]/50 bg-[#D9381E]/12 text-[#C42F16] dark:text-[#FF8A75]'
                      : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
                  )}
                >
                  <PersonStandingIcon className="size-4 text-[#D9381E]" />
                  <span>{poseItem ? '换姿势' : '选姿势'}</span>
                  <ArrowUpRightIcon className="size-3 opacity-55" />
                </Link>
              </motion.div>

              <motion.div
                whileHover={prefersReduced ? undefined : { y: -2, scale: 1.03 }}
                whileTap={prefersReduced ? undefined : { y: 0.5, scale: 0.98 }}
                transition={MOTION_SPRING_CRISP}
              >
                <Link
                  to="/costumes"
                  title="前往服装库挑选穿搭参考"
                  onClick={() => playBrassDialTick()}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    costumeItem
                      ? 'border-[#19857B]/50 bg-[#19857B]/12 text-[#116E65] dark:text-[#4FD1C5]'
                      : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
                  )}
                >
                  <ShirtIcon className="size-4 text-[#19857B]" />
                  <span>{costumeItem ? '换服装' : '选服装'}</span>
                  <ArrowUpRightIcon className="size-3 opacity-55" />
                </Link>
              </motion.div>

              <motion.div
                whileHover={prefersReduced ? undefined : { y: -2, scale: 1.03 }}
                whileTap={prefersReduced ? undefined : { y: 0.5, scale: 0.98 }}
                transition={MOTION_SPRING_CRISP}
              >
                <Link
                  to="/portraits"
                  title="前往人像库挑选造型参考"
                  onClick={() => playBrassDialTick()}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    portraitItem
                      ? 'border-[#E5A918]/55 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F4D06F]'
                      : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
                  )}
                >
                  <UserRoundIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
                  <span>{portraitItem ? '换人像' : '选人像'}</span>
                  <ArrowUpRightIcon className="size-3 opacity-55" />
                </Link>
              </motion.div>
            </div>

            <span aria-hidden="true" className="hidden h-5 w-px bg-border/90 sm:block" />

            {/* 组 2：站内选图（画廊 / 演员卡 / 我的素材 / 云端作品集）与本地上传 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <DockButton
                onClick={() => {
                  setSourcePickerTab('gallery')
                  setSourcePickerOpen(true)
                }}
              >
                <ImagesIcon className="size-4 text-[#855B00] dark:text-[#F5C443]" />
                <span>选参考图</span>
              </DockButton>

              <DockButton
                disabled={s.uploadingSlot !== null}
                onClick={s.triggerExtraFileUpload}
              >
                {s.uploadingSlot === 'extra' ? (
                  <LoaderCircleIcon className="size-4 animate-spin" />
                ) : (
                  <ImagePlusIcon className="size-4 text-muted-foreground" />
                )}
                <span>本地上传</span>
              </DockButton>
            </div>
          </div>

          {(() => {
            const profileMaxRefs = s.activeProfile?.maxRefImages
            const hasHardRefLimit = typeof profileMaxRefs === 'number' && profileMaxRefs > 0
            const refLimit = hasHardRefLimit ? profileMaxRefs : 6
            if (activeCount === 0) {
              return (
                <span className="hidden text-xs font-medium text-muted-foreground lg:inline">
                  支持直接拖入或 {formatShortcut('V')} 粘贴参考图 ·{' '}
                  {hasHardRefLimit ? `当前画笔上限 ${refLimit} 张` : '建议不超过 6 张'}
                </span>
              )
            }
            return (
              <span
                className={cn(
                  'text-xs font-medium',
                  activeCount > refLimit
                    ? 'text-[#855B00] dark:text-[#F5C443]'
                    : 'text-muted-foreground'
                )}
              >
                {activeCount > refLimit ? (
                  hasHardRefLimit ? (
                    <>
                      已选 <span className="font-mono tabular-nums">{activeCount}</span> 张（超出当前画笔上限{' '}
                      <span className="font-mono tabular-nums">{refLimit}</span> 张）
                    </>
                  ) : (
                    <>
                      已选 <span className="font-mono tabular-nums">{activeCount}</span> 张（建议不超过 6 张，超出可能影响还原度）
                    </>
                  )
                ) : (
                  <>
                    参考图{' '}
                    <span className="font-mono tabular-nums">
                      {activeCount}/{refLimit}
                    </span>
                  </>
                )}
              </span>
            )
          })()}
        </div>

        {/* 动态平权已选标本条（自适应等分网格，消除桌面端右侧大留白与标题截断） */}
        {Boolean(poseItem || costumeItem || portraitItem || s.extraImages.length > 0) && (
          <div className="grid grid-cols-1 gap-2 border-t border-border/65 pt-2.5 sm:grid-cols-2 md:grid-cols-3">
            {poseItem && (
              <div className="flex min-h-[68px] w-full items-center gap-2.5 rounded-2xl border border-[#D9381E]/35 bg-card p-2 pr-2.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => s.setZoomImageUrl(poseFullUrl)}
                  className={cn(
                    'size-13 shrink-0 cursor-zoom-in overflow-hidden rounded-xl',
                    poseItem.useDepth ? 'bg-[#22211E]' : 'bg-white dark:bg-[#DFDCD4]'
                  )}
                >
                  <img
                    src={poseThumbUrl}
                    alt={poseItem.姿势名称 || '姿势'}
                    className={cn(
                      'size-full object-contain p-0.5',
                      !poseItem.useDepth && 'dark:brightness-[0.88] dark:contrast-[0.96]'
                    )}
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="rounded-md bg-[#D9381E]/15 px-1.5 py-0.5 text-xs font-bold text-[#C42F16] dark:text-[#FF8A75]">
                      姿势
                    </span>
                    {s.poseAngles.length > 1 && (
                      <Select
                        value={poseItem.角度}
                        onValueChange={(angleVal) => {
                          const nextPose = s.poseAngles.find((p) => p.角度 === angleVal)
                          if (nextPose) {
                            playBrassDialTick()
                            s.setPose({ ...nextPose, useDepth: Boolean(poseItem.useDepth) })
                          }
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="切换姿势视角"
                          className="h-5.5 w-auto max-w-[4.5rem] rounded-md border-border/80 bg-secondary/60 px-1.5 text-xs font-medium text-foreground shadow-none"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {s.poseAngles.map((p) => (
                            <SelectItem key={p.id} value={p.角度} className="text-xs">
                              {p.角度}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <div className="truncate text-xs font-semibold text-foreground" title={poseItem.姿势名称 || '姿势参考'}>
                    {poseItem.姿势名称 || '姿势参考'}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    type="button"
                    aria-label="移出姿势"
                    onClick={() => s.setPose(null)}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={s.randomizingAction !== null}
                    aria-label="换一个随机姿势"
                    onClick={() => void s.handleRandomSlot('pose', 'other')}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
                  >
                    <DicesIcon className={cn('size-3.5', s.randomizingAction?.slot === 'pose' && 'animate-spin')} />
                  </button>
                </div>
              </div>
            )}

            {costumeItem && (
              <div className="flex min-h-[68px] w-full items-center gap-2.5 rounded-2xl border border-[#19857B]/35 bg-card p-2 pr-2.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => s.setZoomImageUrl(costumeFullUrl)}
                  className="size-13 shrink-0 cursor-zoom-in overflow-hidden rounded-xl bg-muted"
                >
                  <img
                    src={costumeThumbUrl}
                    alt={costumeItem.服装名称 || '服装'}
                    className={cn(
                      'size-full',
                      isContainCostumeSource(costumeItem.source)
                        ? 'bg-[#ECE9E2] object-contain p-0.5 dark:bg-[#1E1D1A]'
                        : 'object-cover object-[50%_15%]'
                    )}
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="inline-block rounded-md bg-[#19857B]/15 px-1.5 py-0.5 text-xs font-bold text-[#116E65] dark:text-[#4FD1C5]">
                      服装
                    </span>
                    {s.costumeViews.length > 1 && (
                      <Select
                        value={
                          s.costumeViews.find((v) => v.id === costumeItem.selectedView)?.id ||
                          s.costumeViews.find((v) => v.id === 'front')?.id ||
                          s.costumeViews[0].id
                        }
                        onValueChange={(viewId) => {
                          playBrassDialTick()
                          s.setCostume(selectCostumeView(costumeItem, viewId))
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="切换服装视图"
                          className="h-5.5 w-auto max-w-[5rem] rounded-md border-border/80 bg-secondary/60 px-1.5 text-xs font-medium text-foreground shadow-none"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {s.costumeViews.map((v) => (
                            <SelectItem key={v.id} value={v.id} className="text-xs">
                              {v.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                  <div className="truncate text-xs font-semibold text-foreground" title={costumeItem.服装名称 || '服装参考'}>
                    {costumeItem.服装名称 || '服装参考'}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    type="button"
                    aria-label="移出服装"
                    onClick={() => s.setCostume(null)}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={s.randomizingAction !== null}
                    aria-label="换一套随机服装"
                    onClick={() => void s.handleRandomSlot('costume', 'other')}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
                  >
                    <DicesIcon className={cn('size-3.5', s.randomizingAction?.slot === 'costume' && 'animate-spin')} />
                  </button>
                </div>
              </div>
            )}

            {portraitItem && (
              <div className="flex min-h-[68px] w-full items-center gap-2.5 rounded-2xl border border-[#E5A918]/45 bg-card p-2 pr-2.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => s.setZoomImageUrl(portraitFullUrl)}
                  className="size-13 shrink-0 cursor-zoom-in overflow-hidden rounded-xl bg-muted"
                >
                  <img
                    src={portraitThumbUrl}
                    alt={portraitItem.发型名称 || '人像'}
                    className="size-full object-cover object-top"
                  />
                </button>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="inline-block rounded-md bg-[#E5A918]/18 px-1.5 py-0.5 text-xs font-bold text-[#855B00] dark:text-[#F4D06F]">
                    人像
                  </span>
                  <div className="truncate text-xs font-semibold text-foreground" title={portraitItem.发型名称 || '人像参考'}>
                    {portraitItem.发型名称 || '人像参考'}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-1">
                  <button
                    type="button"
                    aria-label="移出人像"
                    onClick={() => s.setPortrait(null)}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <XIcon className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={s.randomizingAction !== null}
                    aria-label="换一张随机人像"
                    onClick={() => void s.handleRandomSlot('portrait', 'other')}
                    className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-45"
                  >
                    <DicesIcon className={cn('size-3.5', s.randomizingAction?.slot === 'portrait' && 'animate-spin')} />
                  </button>
                </div>
              </div>
            )}

            {s.extraImages.map((img, idx) => {
              const role = parseExtraRole(img.name)
              const imgUrl = referenceImageUrl(img.url)
              const hasMultipleExtras = s.extraImages.length > 1
              return (
                <div
                  key={img.id}
                  className="flex min-h-[68px] w-full items-center gap-2.5 rounded-2xl border border-border/85 bg-card p-2 pr-2 shadow-2xs"
                >
                  <button
                    type="button"
                    onClick={() => s.setZoomImageUrl(imgUrl)}
                    className="relative size-13 shrink-0 cursor-zoom-in overflow-hidden rounded-xl bg-muted"
                  >
                    <img
                      src={toPrivateThumbUrl(imgUrl)}
                      alt={role.cleanTitle}
                      className="size-full object-cover object-top"
                    />
                    {hasMultipleExtras && (
                      <span className="pointer-events-none absolute top-0.5 left-0.5 rounded bg-black/75 px-1 text-xs font-bold leading-tight text-[#F5C443]">
                        图{idx + 1}
                      </span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className={cn('inline-block rounded-md px-1.5 py-0.5 text-xs font-bold', role.badgeClass)}>
                      {role.roleLabel}
                    </span>
                    <div className="truncate text-xs font-semibold text-foreground" title={role.cleanTitle}>
                      {role.cleanTitle}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <button
                      type="button"
                      aria-label={`移出${role.cleanTitle}`}
                      onClick={() => s.removeExtraImage(img.id)}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                    {hasMultipleExtras && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`将图${idx + 1}前移`}
                          title="前移一位"
                          onClick={() => {
                            playBrassDialTick()
                            reorderExtraImages(img.id, s.extraImages[idx - 1].id)
                          }}
                          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronLeftIcon className="size-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === s.extraImages.length - 1}
                          aria-label={`将图${idx + 1}后移`}
                          title="后移一位"
                          onClick={() => {
                            playBrassDialTick()
                            reorderExtraImages(img.id, s.extraImages[idx + 1].id)
                          }}
                          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronRightIcon className="size-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {sourcePickerMounted && (
        <Suspense fallback={null}>
          <ReferenceSourcePickerDialog
            open={sourcePickerOpen}
            activeTab={sourcePickerTab}
            isLoggedIn={Boolean(user)}
            recentWorks={recentSucceededWorks}
            title="选择参考图"
            onSelectVaultAsset={handlePickAsset}
            onTabChange={setSourcePickerTab}
            onOpenChange={setSourcePickerOpen}
            onSelectImage={(picked) => {
              const r2Key = picked.imageUrl.startsWith('/api/files/')
                ? picked.imageUrl.slice('/api/files/'.length)
                : undefined
              const refName =
                picked.sourceKind === 'works' ? '我的作品' : picked.title || '参考图'
              addExtraImage({
                name: refName,
                url: picked.imageUrl,
                r2Key,
                silent: true,
              })
              playInkStamp()
              toast.success(
                picked.sourceKind === 'works'
                  ? '已将作品加入参考图'
                  : `已加入参考图：「${refName}」`
              )
            }}
            onRequestLogin={() => openAuthModal('login')}
          />
        </Suspense>
      )}
    </>
  )
}

export function StudioCameraAndCustomStyleRow() {
  const { hasPoseSlot, activeCameraCard } = useStudioShallow((st) => ({
    hasPoseSlot: Boolean(st.recipe.pose),
    activeCameraCard: st.activeCameraCard,
  }))
  const { setActiveCameraCard } = useStudioActions()

  const [cameraModalOpen, setCameraModalOpen] = useState(false)

  return (
    <div className="space-y-2 py-2">
      {/* 镜头选择行 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ApertureIcon className="size-4 text-[#19857B]" />
          <span className="text-xs font-medium text-muted-foreground">
            镜头视角
          </span>
        </div>

        <div className="flex items-center gap-2">
          {activeCameraCard ? (
            <span className="inline-flex h-8 max-w-[260px] items-center gap-1.5 rounded-full border border-[#19857B]/40 bg-[#19857B]/12 px-3 text-xs font-semibold text-[#116E65] dark:text-[#4FD1C5]">
              <span className="truncate">{activeCameraCard.title}</span>
              <button
                type="button"
                aria-label="取消镜头"
                onClick={() => {
                  playBrassDialTick()
                  setActiveCameraCard(null)
                }}
                className="cursor-pointer rounded-full p-0.5 hover:bg-foreground/10"
              >
                <XIcon className="size-3.5" />
              </button>
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">自动</span>
          )}

          <button
            type="button"
            onClick={() => {
              playBrassDialTick()
              setCameraModalOpen(true)
            }}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-secondary/50 px-3.5 text-xs font-semibold text-foreground transition-colors hover:border-foreground/35 hover:bg-secondary"
          >
            <span>选镜头</span>
          </button>
        </div>
      </div>

      {activeCameraCard && hasPoseSlot && (
        <p className="text-xs text-muted-foreground">
          已选姿势参考：将保留人物动作姿态，同时按所选镜头机位与焦段重新取景透视。
        </p>
      )}

      <Dialog open={cameraModalOpen} onOpenChange={setCameraModalOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[84dvh] flex-col gap-4 overflow-hidden rounded-[24px] p-5 sm:max-w-3xl sm:p-6"
        >
          <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b border-border/75 pb-3.5 pr-8">
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <ApertureIcon className="size-5 text-[#19857B]" />
              <span>镜头视角</span>
            </DialogTitle>
            {activeCameraCard && (
              <button
                type="button"
                onClick={() => {
                  playBrassDialTick()
                  setActiveCameraCard(null)
                  setCameraModalOpen(false)
                }}
                className="h-8 cursor-pointer rounded-full px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                恢复自动镜头
              </button>
            )}
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1 pb-1">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PUBLIC_CAMERA_PRESETS.map((preset) => {
                const selected = activeCameraCard?.id === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      playBrassDialTick()
                      setActiveCameraCard({
                        id: preset.id,
                        title: preset.title,
                        tags: [preset.shotLabel, preset.angleLabel, preset.lensLabel],
                        focalBadge: preset.focalBadge,
                        promptPayload: preset.promptPayload,
                        source: 'public',
                      })
                      setCameraModalOpen(false)
                    }}
                    className={cn(
                      'flex cursor-pointer gap-3.5 rounded-2xl border p-3.5 text-left transition-colors',
                      selected
                        ? 'border-[#19857B] bg-[#19857B]/10'
                        : 'border-border/80 bg-card hover:border-foreground/35'
                    )}
                  >
                    <CameraViewfinderDiagram
                      shotSize={preset.shotSize}
                      angle={preset.angle}
                      badge={preset.focalBadge}
                      className="h-[88px] w-[114px]"
                    />
                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-sm font-bold text-foreground">
                          {preset.title}
                        </span>
                        {selected && <CheckIcon className="size-4 shrink-0 text-[#19857B]" />}
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
                        <span className="rounded-md bg-secondary px-2 py-0.5">{preset.shotLabel}</span>
                        <span className="rounded-md bg-secondary px-2 py-0.5">{preset.angleLabel}</span>
                      </div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {preset.summary}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
