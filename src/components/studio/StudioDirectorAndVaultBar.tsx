import { useCallback, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { motion, useReducedMotion } from 'motion/react'
import {
  AccessibilityIcon,
  ApertureIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DicesIcon,
  FolderHeartIcon,
  ImagePlusIcon,
  ImagesIcon,
  LoaderCircleIcon,
  PaletteIcon,
  ScissorsIcon,
  ShirtIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import {
  ReferenceSourcePickerDialog,
  type SourcePickerTab,
} from '@/components/common/ReferenceSourcePickerDialog'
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
import {
  createUserAssetApi,
  fetchUserAssetsApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { isContainCostumeSource, selectCostumeView } from '@/lib/costumeSources'
import { MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import {
  hasPoseDepthMap,
  poseImagePath,
  poseThumbPath,
  referenceImageUrl,
  uploadedReferences,
} from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import {
  PUBLIC_CAMERA_PRESETS,
  type UserAssetDimension,
  type UserAssetDTO,
} from '../../../shared/studio'

const VAULT_TABS: ReadonlyArray<{ id: 'all' | Exclude<UserAssetDimension, 'camera' | 'prop'>; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'pose', label: '姿势' },
  { id: 'costume', label: '服装' },
  { id: 'portrait', label: '人像' },
  { id: 'scene', label: '场景' },
  { id: 'style', label: '画风' },
]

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
      badgeClass: 'bg-[#C87D20]/15 text-[#9A5D10] dark:text-[#F4C27A]',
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
  const {
    user,
    openAuthModal,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
    reorderExtraImages,
    setActiveCustomStyleCard,
    setActiveCameraCard,
  } = useStudio()

  const [vaultOpen, setVaultOpen] = useState(false)
  const [vaultTab, setVaultTab] = useState<'all' | UserAssetDimension>('all')
  const [vaultLoading, setVaultLoading] = useState(false)
  const [vaultUploading, setVaultUploading] = useState(false)
  const [vaultAssets, setVaultAssets] = useState<UserAssetDTO[]>([])
  const vaultUploadInputRef = useRef<HTMLInputElement | null>(null)
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false)
  const [sourcePickerTab, setSourcePickerTab] = useState<SourcePickerTab>('gallery')

  const recentSucceededWorks = useMemo(
    () => s.history.filter((h) => h.status === 'succeeded' && Boolean(h.imageUrl)),
    [s.history]
  )

  const loadVaultAssets = useCallback(async () => {
    if (!user) return
    setVaultLoading(true)
    try {
      const res = await fetchUserAssetsApi()
      setVaultAssets(res.assets.filter((a) => a.dimension !== 'camera' && a.dimension !== 'prop'))
    } catch {
      toast.error('加载我的素材失败')
    } finally {
      setVaultLoading(false)
    }
  }, [user])

  const openVaultAtTab = (targetTab: 'all' | UserAssetDimension) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    playBrassDialTick()
    setVaultTab(targetTab)
    setVaultOpen(true)
    void loadVaultAssets()
  }

  const handleVaultDirectUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !user) return
    if (!file.type.startsWith('image/')) {
      toast.error('请上传图片文件')
      return
    }
    const uploadDim: Exclude<UserAssetDimension, 'style' | 'camera' | 'prop'> =
      vaultTab === 'pose' ||
      vaultTab === 'costume' ||
      vaultTab === 'portrait' ||
      vaultTab === 'scene'
        ? vaultTab
        : 'scene'
    setVaultUploading(true)
    try {
      const uploaded = await uploadReferenceFileApi({
        file,
        filename: file.name,
        purpose: uploadDim === 'pose' || uploadDim === 'costume' || uploadDim === 'portrait' ? uploadDim : 'extra',
      })
      const baseTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 36) || `我的${DIM_LABELS[uploadDim]}`
      const created = await createUserAssetApi({
        dimension: uploadDim,
        assetFormat: 'image',
        subType: 'user_upload',
        title: baseTitle,
        r2Key: uploaded.r2Key,
        imageUrl: uploaded.url,
        tags: ['本地上传'],
      })
      setVaultAssets((prev) => [created.asset, ...prev])
      handlePickAsset(created.asset)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setVaultUploading(false)
    }
  }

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
    setVaultOpen(false)
  }

  const filteredVault = useMemo(
    () => (vaultTab === 'all' ? vaultAssets : vaultAssets.filter((a) => a.dimension === vaultTab)),
    [vaultAssets, vaultTab]
  )

  const canDirectUploadInTab =
    vaultTab === 'pose' ||
    vaultTab === 'costume' ||
    vaultTab === 'portrait' ||
    vaultTab === 'scene'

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
    s.extraImages.length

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
                  onClick={() => playBrassDialTick()}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    poseItem
                      ? 'border-[#D9381E]/50 bg-[#D9381E]/12 text-[#C42F16] dark:text-[#FF8A75]'
                      : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
                  )}
                >
                  <AccessibilityIcon className="size-4 text-[#D9381E]" />
                  <span>{poseItem ? '换姿势' : '选姿势'}</span>
                </Link>
              </motion.div>

              <motion.div
                whileHover={prefersReduced ? undefined : { y: -2, scale: 1.03 }}
                whileTap={prefersReduced ? undefined : { y: 0.5, scale: 0.98 }}
                transition={MOTION_SPRING_CRISP}
              >
                <Link
                  to="/costumes"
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
                </Link>
              </motion.div>

              <motion.div
                whileHover={prefersReduced ? undefined : { y: -2, scale: 1.03 }}
                whileTap={prefersReduced ? undefined : { y: 0.5, scale: 0.98 }}
                transition={MOTION_SPRING_CRISP}
              >
                <Link
                  to="/portraits"
                  onClick={() => playBrassDialTick()}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors',
                    portraitItem
                      ? 'border-[#E5A918]/55 bg-[#E5A918]/14 text-[#855B00] dark:text-[#F4D06F]'
                      : 'border-border/85 bg-card text-foreground shadow-[0_1px_2px_rgba(15,13,10,0.04)] hover:border-foreground/35 hover:bg-secondary/60'
                  )}
                >
                  <UserRoundIcon className="size-4 text-[#B88300] dark:text-[#E5A918]" />
                  <span>{portraitItem ? '换人像' : '选人像'}</span>
                </Link>
              </motion.div>
            </div>

            <span aria-hidden="true" className="hidden h-5 w-px bg-border/90 sm:block" />

            {/* 组 2：画廊/作品选图、我的素材与本地上传 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <DockButton
                onClick={() => {
                  setSourcePickerTab('gallery')
                  setSourcePickerOpen(true)
                }}
              >
                <ImagesIcon className="size-4 text-[#B88300] dark:text-[#E5A918]" />
                <span>选参考图</span>
              </DockButton>

              <DockButton onClick={() => openVaultAtTab('all')}>
                <FolderHeartIcon className="size-4 text-[#D9381E]" />
                <span>我的素材</span>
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
                <span>传图</span>
              </DockButton>
            </div>
          </div>

          {activeCount === 0 && (
            <span className="hidden text-xs font-medium text-muted-foreground lg:inline">
              支持直接拖入或 {formatShortcut('V')} 粘贴参考图
            </span>
          )}
        </div>

        {/* 动态平权已选标本条（自适应等分网格，消除桌面端右侧大留白与标题截断） */}
        {activeCount > 0 && (
          <div className="grid grid-cols-1 gap-2 border-t border-border/65 pt-2.5 sm:grid-cols-2 md:grid-cols-3">
            {poseItem && (
              <div className="flex min-h-[68px] w-full items-center gap-2.5 rounded-2xl border border-[#D9381E]/35 bg-card p-2 pr-2.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => s.setZoomImageUrl(poseFullUrl)}
                  className={cn(
                    'size-13 shrink-0 cursor-zoom-in overflow-hidden rounded-xl',
                    poseItem.useDepth ? 'bg-[#2B2B32]' : 'bg-white dark:bg-[#DFDCD4]'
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
                        ? 'bg-[#DFDFE2] object-contain p-0.5 dark:bg-[#232328]'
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
                      src={imgUrl}
                      alt={role.cleanTitle}
                      className="size-full object-cover object-top"
                    />
                    {hasMultipleExtras && (
                      <span className="pointer-events-none absolute top-0.5 left-0.5 rounded bg-black/75 px-1 font-mono text-xs font-bold leading-tight text-[#F5C443]">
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
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <button
                      type="button"
                      aria-label={`移出${role.cleanTitle}`}
                      onClick={() => s.removeExtraImage(img.id)}
                      className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                    {hasMultipleExtras && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          aria-label={`将图${idx + 1}前移`}
                          title="前移一位"
                          onClick={() => {
                            playBrassDialTick()
                            reorderExtraImages(img.id, s.extraImages[idx - 1].id)
                          }}
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronLeftIcon className="size-3.5" />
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
                          className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <ChevronRightIcon className="size-3.5" />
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

      {/* 我的收藏弹窗（清晰大按钮 + 直传本地图） */}
      <input
        ref={vaultUploadInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleVaultDirectUpload(e)}
        className="hidden"
      />
      <Dialog open={vaultOpen} onOpenChange={setVaultOpen}>
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[84vh] flex-col gap-4 overflow-hidden rounded-[24px] p-5 sm:max-w-3xl sm:p-6"
        >
          <DialogHeader className="flex flex-row items-center justify-between gap-2 space-y-0 border-b border-border/75 pb-3.5">
            <DialogTitle className="flex items-center gap-2 text-base font-extrabold">
              <FolderHeartIcon className="size-5 text-[#D9381E]" />
              <span>我的素材</span>
            </DialogTitle>
            <div className="mr-6 flex items-center gap-2">
              {canDirectUploadInTab && (
                <button
                  type="button"
                  disabled={vaultUploading}
                  onClick={() => vaultUploadInputRef.current?.click()}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-50"
                >
                  {vaultUploading ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <UploadIcon className="size-3.5" />
                  )}
                  <span>上传本地{DIM_LABELS[vaultTab]}图</span>
                </button>
              )}
              <Link
                to="/extract"
                onClick={() => setVaultOpen(false)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
              >
                <ScissorsIcon className="size-3.5 text-[#D9381E]" />
                <span>去灵感拆图</span>
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </div>
          </DialogHeader>

          <div className="flex flex-wrap gap-2">
            {VAULT_TABS.map((t) => {
              const active = vaultTab === t.id
              const count =
                t.id === 'all' ? vaultAssets.length : vaultAssets.filter((a) => a.dimension === t.id).length
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    setVaultTab(t.id)
                  }}
                  className={cn(
                    'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                    active
                      ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                      : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span>{t.label}</span>
                  {count > 0 && <span className="font-mono text-xs opacity-75">{count}</span>}
                </button>
              )
            })}
          </div>

          <div className="min-h-[260px] flex-1 overflow-y-auto pr-1">
            {vaultLoading ? (
              <div className="flex h-48 items-center justify-center text-xs text-muted-foreground">
                <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
                <span>加载我的素材中…</span>
              </div>
            ) : filteredVault.length === 0 ? (
              <div className="flex h-52 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/80 text-center">
                <p className="text-sm text-muted-foreground">
                  这个分类还没有收藏过参考素材
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  {canDirectUploadInTab && (
                    <button
                      type="button"
                      disabled={vaultUploading}
                      onClick={() => vaultUploadInputRef.current?.click()}
                      className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
                    >
                      <UploadIcon className="size-4" />
                      <span>上传本地{DIM_LABELS[vaultTab]}图</span>
                    </button>
                  )}
                  <Link
                    to="/extract"
                    onClick={() => setVaultOpen(false)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-bold text-background"
                  >
                    <ScissorsIcon className="size-4" />
                    <span>去灵感拆图提取</span>
                  </Link>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {filteredVault.map((asset) => {
                  const isPromptCard = asset.assetFormat === 'prompt_card'
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => handlePickAsset(asset)}
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-border/85 bg-card text-left transition-colors hover:border-[#E5A918]"
                    >
                      {isPromptCard ? (
                        <div className="flex aspect-[4/3] w-full flex-col justify-between gap-2 bg-secondary/45 p-2.5">
                          {asset.imageUrl ? (
                            <div className="relative flex-1 overflow-hidden rounded-xl bg-[#141311]">
                              <img
                                src={asset.imageUrl}
                                alt={asset.title}
                                loading="lazy"
                                className="size-full object-cover"
                              />
                              <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/72 px-2 py-0.5 text-xs text-white">
                                <PaletteIcon className="size-3 text-[#E5A918]" />
                                <span>画风</span>
                              </span>
                            </div>
                          ) : (
                            <div className="relative flex flex-1 overflow-hidden rounded-xl border border-border/60">
                              {(asset.palette.length > 0
                                ? asset.palette
                                : ['#E5A918', '#D9381E', '#19857B', '#EAE7DF', '#1B1916']
                              ).map((hex, idx) => (
                                <span key={`${hex}_${idx}`} style={{ backgroundColor: hex }} className="flex-1" />
                              ))}
                              <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-1 rounded-full bg-black/72 px-2 py-0.5 text-xs text-white">
                                <PaletteIcon className="size-3 text-[#E5A918]" />
                                <span>画风色卡</span>
                              </span>
                            </div>
                          )}
                          {asset.palette.length > 0 && asset.imageUrl && (
                            <div className="flex h-2.5 shrink-0 overflow-hidden rounded-full border border-border/60">
                              {asset.palette.map((hex, idx) => (
                                <span key={`${hex}_${idx}`} style={{ backgroundColor: hex }} className="flex-1" />
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#141311]">
                          {asset.imageUrl && (
                            <img
                              src={asset.imageUrl}
                              alt={asset.title}
                              loading="lazy"
                              className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
                            />
                          )}
                          <span className="absolute top-2 left-2 rounded-full bg-black/72 px-2.5 py-0.5 text-xs text-white">
                            {DIM_LABELS[asset.dimension]}
                          </span>
                        </div>
                      )}
                      <div className="w-full truncate px-3 py-2 text-xs font-bold text-foreground">
                        {asset.title}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ReferenceSourcePickerDialog
        open={sourcePickerOpen}
        activeTab={sourcePickerTab}
        isLoggedIn={Boolean(user)}
        recentWorks={recentSucceededWorks}
        title="选择参考图"
        onSelectLocalFile={(file) => void s.uploadExtraFiles([file])}
        onSelectVaultAsset={handlePickAsset}
        onTabChange={setSourcePickerTab}
        onOpenChange={setSourcePickerOpen}
        onSelectImage={(picked) => {
          const r2Key = picked.imageUrl.startsWith('/api/files/')
            ? picked.imageUrl.slice('/api/files/'.length)
            : undefined
          addExtraImage({
            name: picked.title || '参考图',
            url: picked.imageUrl,
            r2Key,
          })
          playInkStamp()
          toast.success(`已加入参考图：「${picked.title || '参考图'}」`)
        }}
        onRequestLogin={() => openAuthModal('login')}
      />
    </>
  )
}

export function StudioCameraAndCustomStyleRow() {
  const {
    recipe,
    activeCameraCard,
    setActiveCameraCard,
  } = useStudio()

  const [cameraModalOpen, setCameraModalOpen] = useState(false)
  const hasPoseSlot = Boolean(recipe.pose)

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
          className="flex max-h-[84vh] flex-col gap-4 overflow-hidden rounded-[24px] p-5 sm:max-w-3xl sm:p-6"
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

          <div className="min-h-[260px] flex-1 overflow-y-auto pr-1 pb-1">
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
