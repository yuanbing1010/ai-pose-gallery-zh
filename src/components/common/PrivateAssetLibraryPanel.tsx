import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { motion } from 'motion/react'
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FolderHeartIcon,
  ImageIcon,
  ImageOffIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  RotateCwIcon,
  ScissorsIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  UsersRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { ShowcaseArtworkFrame, ShowcaseDialog, ShowcaseStageTabs } from '@/components/common/ShowcaseDialog'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  createUserAssetApi,
  deleteUserAssetApi,
  fetchUserAssetsApi,
  updateUserAssetApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { CARD_ACCENT_PALETTES, type CardAccent } from '@/lib/cardAccents'
import { galleryGridClassName, type GalleryDesktopCols } from '@/lib/galleryDensity'
import { MOTION_EASE_OUT } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, uploadedReferences } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { UserAssetDTO } from '../../../shared/studio'

export type LibraryScope = 'public' | 'private'
type CoreLibraryDimension = 'pose' | 'costume' | 'portrait'

const DIM_NAMES: Record<CoreLibraryDimension, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
}

const DIM_ASPECT_CLASS: Record<CoreLibraryDimension, string> = {
  pose: 'aspect-[3/4]',
  costume: 'aspect-[2/3]',
  portrait: 'aspect-[4/5]',
}

const DIM_ACCENT: Record<CoreLibraryDimension, CardAccent> = {
  pose: { ...CARD_ACCENT_PALETTES.crimson, tilt: '' },
  costume: { ...CARD_ACCENT_PALETTES.cyan, tilt: '' },
  portrait: { ...CARD_ACCENT_PALETTES.gold, tilt: '' },
}

const UPLOAD_MAX_EDGE = 1600

function readImageDimensions(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () =>
      resolve({
        width: img.naturalWidth || 1024,
        height: img.naturalHeight || 1024,
      })
    img.onerror = () => resolve({ width: 1024, height: 1024 })
    img.src = url
  })
}

async function prepareLocalUpload(
  file: File
): Promise<{ file: Blob; filename: string; width?: number; height?: number }> {
  const objUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('图片解码失败'))
      el.src = objUrl
    })
    const naturalW = img.naturalWidth || 1024
    const naturalH = img.naturalHeight || 1024
    const maxSide = Math.max(naturalW, naturalH)
    if (maxSide <= UPLOAD_MAX_EDGE && (file.size <= 1.5 * 1024 * 1024 || file.type === 'image/gif')) {
      return { file, filename: file.name, width: naturalW, height: naturalH }
    }
    const scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(1, maxSide))
    const w = Math.max(64, Math.round(naturalW * scale))
    const h = Math.max(64, Math.round(naturalH * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return { file, filename: file.name, width: naturalW, height: naturalH }
    ctx.drawImage(img, 0, 0, w, h)
    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', 0.9)
    )
    if (webpBlob && (scale < 1 || webpBlob.size < file.size)) {
      const nextName = file.name.replace(/\.[^.]+$/, '') + '.webp'
      return { file: webpBlob, filename: nextName, width: w, height: h }
    }
    const jpegCanvas = document.createElement('canvas')
    jpegCanvas.width = w
    jpegCanvas.height = h
    const jpegCtx = jpegCanvas.getContext('2d')
    if (jpegCtx) {
      jpegCtx.fillStyle = '#FFFFFF'
      jpegCtx.fillRect(0, 0, w, h)
      jpegCtx.drawImage(img, 0, 0, w, h)
      const jpegBlob = await new Promise<Blob | null>((resolve) =>
        jpegCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
      )
      if (jpegBlob && (scale < 1 || jpegBlob.size < file.size)) {
        const nextName = file.name.replace(/\.[^.]+$/, '') + '.jpg'
        return { file: jpegBlob, filename: nextName, width: w, height: h }
      }
    }
    return { file, filename: file.name, width: naturalW, height: naturalH }
  } catch {
    return { file, filename: file.name }
  } finally {
    URL.revokeObjectURL(objUrl)
  }
}

function PrivateAssetImage({
  src,
  alt,
  isRedrawPick,
  onClick,
  onDimensions,
}: {
  src: string
  alt: string
  isRedrawPick: boolean
  onClick: () => void
  onDimensions: (dims: { width: number; height: number }) => void
}) {
  const [failed, setFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)

  if (failed) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted/60 px-3 text-center text-muted-foreground">
        <ImageOffIcon className="size-5 opacity-60" />
        <span className="text-xs">素材加载失败</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setFailed(false)
            setRetryTick((t) => t + 1)
          }}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <RotateCwIcon className="size-3" />
          <span>重试</span>
        </button>
      </div>
    )
  }

  return (
    <button
      type="button"
      aria-label={`查看素材详情：${alt}`}
      onClick={onClick}
      className={cn(
        'relative block size-full overflow-hidden text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset',
        isRedrawPick ? 'cursor-pointer' : 'cursor-zoom-in'
      )}
    >
      <img
        key={`${src}-${retryTick}`}
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={(e) => {
          const el = e.currentTarget
          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
            onDimensions({ width: el.naturalWidth, height: el.naturalHeight })
          }
        }}
        onError={() => setFailed(true)}
        className="block size-full object-cover object-top transition-transform duration-220 ease-[var(--ease-out)] group-hover:scale-[1.03] motion-reduce:transform-none"
      />
    </button>
  )
}

export function LibraryScopeToggle({
  value,
  onChange,
}: {
  value: LibraryScope
  onChange: (next: LibraryScope) => void
}) {
  return (
    <div className="inline-flex h-10 shrink-0 items-center rounded-full border border-border bg-card p-0.5">
      <button
        type="button"
        onClick={() => {
          playBrassDialTick()
          onChange('public')
        }}
        className={cn(
          'h-full cursor-pointer rounded-full px-3 text-xs font-semibold transition-colors',
          value === 'public'
            ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        公共图鉴
      </button>
      <button
        type="button"
        onClick={() => {
          playBrassDialTick()
          onChange('private')
        }}
        className={cn(
          'inline-flex h-full cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
          value === 'private'
            ? 'bg-foreground text-background dark:bg-[#E5A918]/20 dark:text-[#F5C443] dark:ring-1 dark:ring-[#E5A918]/45'
            : 'text-muted-foreground hover:text-foreground'
        )}
      >
        <FolderHeartIcon className="size-3.5 text-[#D9381E]" />
        <span>我的素材</span>
      </button>
    </div>
  )
}

export function PrivateAssetLibraryPanel({
  dimension,
  isRedrawPick = false,
  searchQuery = '',
  desktopCols = 5,
  onClearSearch,
}: {
  dimension: CoreLibraryDimension
  isRedrawPick?: boolean
  searchQuery?: string
  desktopCols?: GalleryDesktopCols
  onClearSearch?: () => void
}) {
  const navigate = useNavigate()
  const { user, recipe } = useStudioShallow((s) => ({
    user: s.user,
    recipe: s.recipe,
  }))
  const {
    openAuthModal,
    setPose,
    setCostume,
    setPortrait,
    removeRecipeAssetByUrl,
    applyLibraryRedrawSwap,
  } = useStudioActions()

  const [assets, setAssets] = useState<UserAssetDTO[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [viewerNav, setViewerNav] = useState<{ index: number | null; dir: 1 | -1 }>({
    index: null,
    dir: 1,
  })
  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerStageMode, setViewerStageMode] = useState<'frame' | 'zoom'>('frame')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renamingText, setRenamingText] = useState('')
  const [renamingSaving, setRenamingSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<UserAssetDTO | null>(null)
  const [deleting, setDeleting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dimsCacheRef = useRef<Map<string, { width: number; height: number }>>(new Map())

  const dimName = DIM_NAMES[dimension]
  const currentLoadKey = user ? `${user.id}:${dimension}` : null
  const [prevLoadKey, setPrevLoadKey] = useState<string | null>(currentLoadKey)
  if (currentLoadKey !== prevLoadKey) {
    setPrevLoadKey(currentLoadKey)
    setAssets([])
    setLoadedKey(null)
    setLoadError(null)
    setViewerOpen(false)
    setViewerNav({ index: null, dir: 1 })
    setRenamingId(null)
    setRenamingSaving(false)
    setPendingDelete(null)
  }

  const loading = Boolean(currentLoadKey && loadedKey !== currentLoadKey)
  const cleanSearch = searchQuery.trim().toLowerCase()
  const visibleAssets = useMemo(
    () =>
      cleanSearch
        ? assets.filter(
            (a) =>
              a.title.toLowerCase().includes(cleanSearch) ||
              (a.tags || []).some((t) => t.toLowerCase().includes(cleanSearch))
          )
        : assets,
    [assets, cleanSearch]
  )

  const viewerIndex = viewerNav.index
  const currentAsset = viewerIndex !== null ? visibleAssets[viewerIndex] : null
  const effectiveViewerOpen = viewerOpen && Boolean(currentAsset?.imageUrl)

  useEffect(() => {
    if (!effectiveViewerOpen || viewerIndex === null || visibleAssets.length <= 1) return
    const onKey = (e: KeyboardEvent) => {
      if (viewerStageMode === 'zoom') return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        setViewerNav({ index: (viewerIndex + 1) % visibleAssets.length, dir: 1 })
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        setViewerNav({ index: (viewerIndex - 1 + visibleAssets.length) % visibleAssets.length, dir: -1 })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [effectiveViewerOpen, viewerIndex, viewerStageMode, visibleAssets.length])

  useEffect(() => {
    if (!currentLoadKey) return
    let alive = true
    fetchUserAssetsApi(dimension)
      .then((res) => {
        if (alive) {
          setAssets(res.assets)
          setLoadError(null)
          setLoadedKey(currentLoadKey)
        }
      })
      .catch((err) => {
        if (alive) {
          setLoadError(err instanceof Error ? err.message : `加载我的${dimName}素材失败`)
          setLoadedKey(currentLoadKey)
        }
      })
    return () => {
      alive = false
    }
  }, [currentLoadKey, dimension, dimName, reloadNonce])

  const handleUploadLocal = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!user) {
      openAuthModal('login')
      return
    }
    if (!file.type.startsWith('image/')) {
      toast.error('请上传图片文件')
      return
    }
    setUploading(true)
    try {
      const prepared = await prepareLocalUpload(file)
      const uploaded = await uploadReferenceFileApi({
        file: prepared.file,
        filename: prepared.filename,
        purpose: dimension,
        width: prepared.width,
        height: prepared.height,
      })
      const baseTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 36) || `我的${dimName}`
      const created = await createUserAssetApi({
        dimension,
        assetFormat: 'image',
        subType: 'user_upload',
        title: baseTitle,
        r2Key: uploaded.r2Key,
        imageUrl: uploaded.url,
        tags: ['自主上传'],
      })
      if (prepared.width && prepared.height) {
        dimsCacheRef.current.set(created.asset.id, {
          width: prepared.width,
          height: prepared.height,
        })
      }
      setAssets((prev) => [created.asset, ...prev])
      playInkStamp()
      toast.success(`已上传到我的${dimName}素材`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const activeRedrawId = recipe.extraImages?.find((img) =>
    img.id.startsWith(`lib_swap_${dimension}_`)
  )?.id

  const isSelected = (asset: UserAssetDTO) => {
    if (!asset.imageUrl) return false
    if (isRedrawPick) return activeRedrawId === `lib_swap_${dimension}_priv_${asset.id}`
    if (dimension === 'pose') return recipe.pose?.原图 === asset.imageUrl
    if (dimension === 'costume') return recipe.costume?.原图 === asset.imageUrl
    return recipe.portrait?.原图 === asset.imageUrl
  }

  const handlePick = async (asset: UserAssetDTO) => {
    if (!asset.imageUrl) return
    if (isRedrawPick) {
      applyLibraryRedrawSwap({
        kind: dimension,
        itemId: `priv_${asset.id}`,
        label: asset.title,
        url: asset.imageUrl,
      })
      playInkStamp()
      setViewerOpen(false)
      void navigate({ to: '/studio' })
      return
    }
    if (isSelected(asset)) {
      if (dimension === 'pose') setPose(null)
      else if (dimension === 'costume') setCostume(null)
      else setPortrait(null)
      toast.info(`已从配方移除「${asset.title}」`)
      return
    }
    const dims =
      dimsCacheRef.current.get(asset.id) ?? (await readImageDimensions(asset.imageUrl))
    dimsCacheRef.current.set(asset.id, dims)
    const refs = uploadedReferences(
      asset.title,
      asset.imageUrl,
      dims.width,
      dims.height,
      0,
      asset.r2Key ?? undefined
    )
    if (dimension === 'pose') setPose(refs.pose)
    else if (dimension === 'costume') setCostume(refs.costume)
    else setPortrait(refs.portrait)
    playInkStamp()
    toast.success(`已将「${asset.title}」加入配方`)
  }

  const handleConfirmRename = async (asset: UserAssetDTO) => {
    if (renamingSaving) return
    const clean = renamingText.trim()
    if (!clean || clean === asset.title) {
      setRenamingId(null)
      return
    }
    setRenamingSaving(true)
    try {
      const res = await updateUserAssetApi(asset.id, { title: clean })
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === asset.id ? res.asset! : a)))
      }
      toast.success('已重命名')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败')
    } finally {
      setRenamingSaving(false)
      setRenamingId(null)
    }
  }

  const handleDeleteConfirm = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setDeleting(true)
    try {
      await deleteUserAssetApi(target.id)
      removeRecipeAssetByUrl(target.imageUrl || '', target.id)
      setAssets((prev) => prev.filter((a) => a.id !== target.id))
      setPendingDelete(null)
      setViewerOpen(false)
      setViewerNav({ index: null, dir: 1 })
      toast.success(`已删除「${target.title}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <section className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleUploadLocal(e)}
        className="hidden"
      />

      {user && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/85 bg-card px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <FolderHeartIcon className="size-4 text-[#D9381E]" />
            <span className="text-sm font-extrabold text-foreground">我的{dimName}素材</span>
            <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs text-muted-foreground">
              <span className="font-mono tabular-nums">{visibleAssets.length}</span> 项
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="h-9 rounded-full px-4 text-xs font-semibold"
            >
              {uploading ? (
                <LoaderCircleIcon className="size-4 animate-spin" />
              ) : (
                <UploadIcon className="size-4" />
              )}
              <span>上传本地{dimName}图</span>
            </Button>
            <Link
              to="/extract"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background hover:opacity-90"
            >
              <ScissorsIcon className="size-4" />
              <span>逆向拆图</span>
            </Link>
          </div>
        </div>
      )}

      {!user ? (
        <EmptyState
          icon={FolderHeartIcon}
          title={`登录后查看我的${dimName}素材`}
          description={`在逆向拆图提取或直接上传的${dimName}参考图都会保存在这里，跨设备随时复用`}
          action={
            <Button
              type="button"
              onClick={() => openAuthModal('login')}
              className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold"
            >
              立即登录
            </Button>
          }
        />
      ) : loading ? (
        <div className="flex items-center justify-center py-14 text-xs text-muted-foreground">
          <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
          <span>加载我的{dimName}素材…</span>
        </div>
      ) : loadError ? (
        <EmptyState
          icon={FolderHeartIcon}
          title={`加载我的${dimName}素材失败`}
          description={loadError}
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setLoadError(null)
                setLoadedKey(null)
                setReloadNonce((n) => n + 1)
              }}
              className="rounded-full text-xs"
            >
              <RotateCwIcon className="size-3.5" />
              <span>重试</span>
            </Button>
          }
        />
      ) : visibleAssets.length === 0 ? (
        <EmptyState
          icon={FolderHeartIcon}
          title={
            cleanSearch
              ? `未找到包含「${searchQuery.trim()}」的${dimName}素材`
              : `还没有保存过${dimName}素材`
          }
          description={
            cleanSearch
              ? '请换个关键词试试，或清空上方搜索框'
              : '可以直接上传本地参考图，或去「逆向拆图」从喜欢的参考图里提取'
          }
          action={
            cleanSearch && onClearSearch ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClearSearch}
                className="rounded-full text-xs"
              >
                清空搜索
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className={galleryGridClassName(desktopCols)}>
          {visibleAssets.map((asset, idx) => {
            const active = isSelected(asset)
            const isRenaming = renamingId === asset.id
            return (
              <figure
                key={asset.id}
                className="group select-none transition-transform duration-180 ease-[var(--ease-out)] hover:-translate-y-0.5 active:scale-[0.985] motion-reduce:transform-none"
              >
                <div
                  className={cn(
                    'relative flex w-full flex-col overflow-hidden rounded-[14px] border bg-card transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] group-hover:shadow-[0_14px_30px_rgba(10,10,10,0.09)] dark:group-hover:shadow-[0_16px_36px_rgba(0,0,0,0.65)]',
                    active
                      ? 'border-[#D9381E] ring-2 ring-[#D9381E]/35'
                      : 'border-border/90 group-hover:border-foreground/30'
                  )}
                >
                  <div className={cn('relative w-full overflow-hidden bg-muted/35', DIM_ASPECT_CLASS[dimension])}>
                    {asset.imageUrl && (
                      <PrivateAssetImage
                        src={asset.imageUrl}
                        alt={asset.title}
                        isRedrawPick={isRedrawPick}
                        onDimensions={(dims) => dimsCacheRef.current.set(asset.id, dims)}
                        onClick={() => {
                          setViewerNav({ index: idx, dir: 1 })
                          setViewerOpen(true)
                        }}
                      />
                    )}

                    <button
                      type="button"
                      title={
                        isRedrawPick
                          ? active
                            ? '已选为参考'
                            : '选为参考'
                          : active
                            ? '移除已选'
                            : '加入配方'
                      }
                      aria-label={
                        isRedrawPick
                          ? active
                            ? '已选为参考'
                            : '选为参考'
                          : active
                            ? '移除已选'
                            : '加入配方'
                      }
                      aria-pressed={active}
                      onClick={(e) => {
                        e.stopPropagation()
                        void handlePick(asset)
                      }}
                      className={cn(
                        'absolute top-1 right-1 z-[4] flex size-11 cursor-pointer items-center justify-center rounded-full transition-[transform,scale,translate,opacity] duration-150 ease-[var(--ease-out)] active:scale-[0.95] sm:top-2.5 sm:right-2.5 sm:size-7.5',
                        active
                          ? 'opacity-100'
                          : 'opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100'
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-7 items-center justify-center rounded-full shadow-sm transition-colors sm:size-7.5',
                          active
                            ? 'bg-[#C42F16] text-white ring-2 ring-background'
                            : 'ks-liquid-glass-dark hover:bg-[#C42F16]'
                        )}
                      >
                        <motion.span
                          key={active ? 'checked' : 'plus'}
                          initial={false}
                          animate={active ? { scale: [0.8, 1.12, 1] } : { scale: 1 }}
                          transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                          className="inline-flex items-center justify-center"
                        >
                          {active ? <CheckIcon className="size-3.5 stroke-[2.5]" /> : <PlusIcon className="size-3.5" />}
                        </motion.span>
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-1.5 border-t border-border/80 bg-card px-3 py-2">
                    {isRenaming ? (
                      <div className="flex flex-1 items-center gap-1">
                        <input
                          type="text"
                          value={renamingText}
                          autoFocus
                          maxLength={40}
                          disabled={renamingSaving}
                          onChange={(e) => setRenamingText(e.target.value)}
                          onBlur={(e) => {
                            if (renamingSaving) return
                            if (!e.currentTarget.parentElement?.contains(e.relatedTarget as Node | null)) {
                              setRenamingId(null)
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleConfirmRename(asset)
                            if (e.key === 'Escape' && !renamingSaving) setRenamingId(null)
                          }}
                          className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-base text-foreground outline-none disabled:opacity-60 sm:h-7 sm:text-xs"
                        />
                        <button
                          type="button"
                          aria-label="保存名称"
                          title="保存"
                          disabled={renamingSaving}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void handleConfirmRename(asset)}
                          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md bg-foreground text-background disabled:opacity-60 sm:size-7"
                        >
                          {renamingSaving ? (
                            <LoaderCircleIcon className="size-3.5 animate-spin" />
                          ) : (
                            <CheckIcon className="size-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label="取消重命名"
                          title="取消"
                          disabled={renamingSaving}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setRenamingId(null)}
                          className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:text-foreground disabled:opacity-60 sm:size-7"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex min-w-0 items-center gap-2">
                          {active && <span className="size-1.5 shrink-0 rounded-full bg-[#D9381E]" />}
                          <span
                            className="line-clamp-1 text-xs font-medium tracking-tight text-foreground"
                            title={asset.title}
                          >
                            {asset.title}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {active && (
                            <span className="mr-0.5 text-xs font-semibold text-[#C42F16] dark:text-[#FF7A63]">
                              已选
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label="重命名"
                            title="重命名"
                            onClick={() => {
                              setRenamingId(asset.id)
                              setRenamingText(asset.title)
                            }}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                          >
                            <PencilIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="删除"
                            title="删除"
                            onClick={() => setPendingDelete(asset)}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </figure>
            )
          })}
        </div>
      )}

      {currentAsset?.imageUrl && viewerIndex !== null && (() => {
        const picked = isSelected(currentAsset)
        const imageUrl = currentAsset.imageUrl
        return (
          <ShowcaseDialog
            open={effectiveViewerOpen}
            onOpenChange={(next) => {
              setViewerOpen(next)
              if (!next) setViewerStageMode('frame')
            }}
            accent={DIM_ACCENT[dimension]}
            categoryLabel={`我的${dimName}`}
            title={currentAsset.title}
            picked={picked}
            stampLabel={isRedrawPick ? '已选为参考' : '已加入配方'}
            pickLabel={
              isRedrawPick
                ? '选为参考'
                : picked
                  ? '移除已选'
                  : '加入配方'
            }
            onTogglePick={() => void handlePick(currentAsset)}
            downloadHref={imageUrl}
            downloadName={downloadFileName(currentAsset.id, imageUrl, 'png')}
            downloadLabel="下载原图"
            externalHref={imageUrl}
            externalLabel="新窗口打开"
            stageTopLeft={
              <ShowcaseStageTabs
                layoutId={`private-stage-tab-${dimension}`}
                value={viewerStageMode}
                onChange={setViewerStageMode}
                items={[
                  { id: 'frame', label: '画框预览', icon: ImageIcon },
                  { id: 'zoom', label: '细节缩放', icon: ZoomInIcon },
                ]}
              />
            }
            stageContent={
              viewerStageMode === 'frame' ? (
                <div className="relative -mx-4 flex w-[calc(100%+2rem)] items-center justify-center sm:-mx-6 sm:w-[calc(100%+3rem)]">
                  {visibleAssets.length > 1 && (
                    <>
                      <button
                        type="button"
                        aria-label="上一张素材"
                        onClick={() =>
                          setViewerNav({
                            index: (viewerIndex - 1 + visibleAssets.length) % visibleAssets.length,
                            dir: -1,
                          })
                        }
                        className="absolute top-1/2 left-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronLeftIcon className="size-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="下一张素材"
                        onClick={() =>
                          setViewerNav({
                            index: (viewerIndex + 1) % visibleAssets.length,
                            dir: 1,
                          })
                        }
                        className="absolute top-1/2 right-4 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground backdrop-blur-md transition-[transform,scale,translate,background-color,color] duration-150 hover:bg-primary hover:text-primary-foreground active:scale-95"
                      >
                        <ChevronRightIcon className="size-4" />
                      </button>
                    </>
                  )}
                  <ShowcaseArtworkFrame
                    imageUrl={imageUrl}
                    alt={currentAsset.title}
                    direction={viewerNav.dir}
                    onZoom={() => setViewerStageMode('zoom')}
                  />
                </div>
              ) : (
                <div className="w-full pt-2">
                  <ZoomViewport
                    imageUrl={imageUrl}
                    alt={currentAsset.title}
                    className="min-h-0 h-[56dvh]"
                  />
                </div>
              )
            }
            stageFooter={
              viewerStageMode !== 'zoom' && visibleAssets.length > 1 ? (
                <span className="rounded-full border border-border bg-background/85 px-3 py-1 font-mono text-xs font-medium tabular-nums text-foreground backdrop-blur-md">
                  {viewerIndex + 1} / {visibleAssets.length}
                </span>
              ) : null
            }
            sidebarBody={
              !isRedrawPick ? (
                <div className="space-y-2.5">
                  <div className="text-xs font-medium tracking-wide text-muted-foreground">
                    直接用于创作
                  </div>
                  <div
                    className={cn(
                      'grid gap-2',
                      dimension === 'pose' ? 'grid-cols-2' : 'grid-cols-1'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        applyLibraryRedrawSwap({
                          kind: dimension,
                          itemId: `priv_${currentAsset.id}`,
                          label: currentAsset.title,
                          url: imageUrl,
                        })
                        setViewerOpen(false)
                        void navigate({ to: '/studio' })
                      }}
                      className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary/60"
                    >
                      <SparklesIcon className="size-3.5 text-muted-foreground" />
                      <span>创作台转绘</span>
                    </button>
                    {dimension === 'pose' && (
                      <button
                        type="button"
                        onClick={() => {
                          setViewerOpen(false)
                          void navigate({
                            to: '/group-shot',
                            search: { compRef: imageUrl, compLabel: currentAsset.title },
                          })
                        }}
                        className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary/60"
                      >
                        <UsersRoundIcon className="size-3.5 text-muted-foreground" />
                        <span>用此姿势拍合影</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : undefined
            }
          />
        )
      })()}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next && !deleting) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这条{dimName}素材？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除「{pendingDelete?.title}」及其云端原图，删除后无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                e.preventDefault()
                void handleDeleteConfirm()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
