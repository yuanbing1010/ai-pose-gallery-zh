import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ContactRoundIcon,
  DownloadIcon,
  FolderHeartIcon,
  LoaderCircleIcon,
  LogInIcon,
  MountainIcon,
  PencilIcon,
  PersonStandingIcon,
  RotateCcwIcon,
  ScissorsIcon,
  SearchIcon,
  ShirtIcon,
  Trash2Icon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { ScrollToTopButton } from '@/components/common/ScrollToTopButton'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
const SaveToCharacterDialog = lazy(() =>
  import('@/components/common/SaveToCharacterDialog').then((m) => ({
    default: m.SaveToCharacterDialog,
  }))
)
import { computeGalleryCols, distributeMasonryCols } from '@/components/gallery/galleryUtils'
import { EditorialTextEffect } from '@/components/motion/SignatureBlocks'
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  createUserAssetApi,
  deleteUserAssetApi,
  fetchUserAssetsApi,
  updateUserAssetApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { downloadFileName, toPrivateThumbUrl, uploadedReferences } from '@/lib/recipeImages'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import { playInkStamp } from '@/lib/tactileFoley'
import { compressReferenceBlob } from '@/services/aiGenerator'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import type { UserAssetDTO } from '../../shared/studio'

type ActiveVaultDim = 'pose' | 'costume' | 'portrait' | 'scene'

const ACTIVE_VAULT_DIMS: ReadonlyArray<{
  id: ActiveVaultDim
  label: string
  icon: typeof PersonStandingIcon
}> = [
  { id: 'pose', label: '姿势', icon: PersonStandingIcon },
  { id: 'costume', label: '服装', icon: ShirtIcon },
  { id: 'portrait', label: '人像', icon: UserRoundIcon },
  { id: 'scene', label: '场景', icon: MountainIcon },
]

const VAULT_DIM_LABEL: Record<ActiveVaultDim, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
  scene: '场景',
}

function isActiveVaultDim(dim: string): dim is ActiveVaultDim {
  return dim === 'pose' || dim === 'costume' || dim === 'portrait' || dim === 'scene'
}

export const Route = createFileRoute('/vault')({
  staticData: { title: '我的素材' },
  component: MyVaultPage,
})

function MyVaultPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user, recipe } = useStudioShallow((s) => ({ user: s.user, recipe: s.recipe }))
  const {
    openAuthModal,
    dismissPreview,
    applyRecipe,
    setStudioMode,
    setRemixGallerySource,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
    removeRecipeAssetByUrl,
  } = useStudioActions()

  const [activeTab, setActiveTab] = useState<'all' | ActiveVaultDim>('all')
  const [searchText, setSearchText] = useState('')
  const deferredSearchText = useDeferredValue(searchText)
  const [uploading, setUploading] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renamingValue, setRenamingValue] = useState('')
  const [renamingSaving, setRenamingSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<UserAssetDTO | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const [saveCharAsset, setSaveCharAsset] = useState<UserAssetDTO | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const vaultUserId = user?.id ?? null
  const [prevVaultUserId, setPrevVaultUserId] = useState<string | null>(vaultUserId)
  if (vaultUserId !== prevVaultUserId) {
    setPrevVaultUserId(vaultUserId)
    setRenamingId(null)
    setRenamingValue('')
    setPendingDelete(null)
    setZoomImage(null)
    setSaveCharAsset(null)
  }
  const [masonryColCount, setMasonryColCount] = useState(() =>
    computeGalleryCols(typeof window !== 'undefined' ? window.innerWidth : 1280, 5)
  )

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadDimRef = useRef<ActiveVaultDim>('portrait')

  useEffect(() => {
    const onResize = () => {
      const next = computeGalleryCols(window.innerWidth, 5)
      setMasonryColCount((prev) => (prev === next ? prev : next))
    }
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const assetsQueryKey = useMemo(() => ['user-assets', vaultUserId, 'all'] as const, [vaultUserId])
  const assetsQuery = useQuery({
    queryKey: assetsQueryKey,
    enabled: Boolean(vaultUserId),
    staleTime: 30_000,
    queryFn: () => fetchUserAssetsApi(),
  })
  const assets = useMemo(() => assetsQuery.data?.assets ?? [], [assetsQuery.data?.assets])
  const loading = Boolean(vaultUserId && assetsQuery.isLoading)
  const loadError = assetsQuery.isError
    ? assetsQuery.error instanceof Error
      ? assetsQuery.error.message
      : '加载失败，请稍后重试'
    : null

  const eligibleAssets = useMemo(() => {
    if (!vaultUserId) return []
    return assets.filter((a) => isActiveVaultDim(a.dimension) && Boolean(a.imageUrl))
  }, [assets, vaultUserId])

  const countByDim = useMemo(() => {
    const counts: Record<'all' | ActiveVaultDim, number> = {
      all: eligibleAssets.length,
      pose: 0,
      costume: 0,
      portrait: 0,
      scene: 0,
    }
    for (const a of eligibleAssets) {
      if (isActiveVaultDim(a.dimension)) {
        counts[a.dimension] += 1
      }
    }
    return counts
  }, [eligibleAssets])

  const visibleAssets = useMemo(() => {
    const byTab =
      activeTab === 'all'
        ? eligibleAssets
        : eligibleAssets.filter((a) => a.dimension === activeTab)
    const q = deferredSearchText.trim().toLowerCase()
    if (!q) return byTab
    return byTab.filter((a) => {
      const dimLabel = isActiveVaultDim(a.dimension) ? VAULT_DIM_LABEL[a.dimension] : ''
      return (
        a.title.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q)) ||
        dimLabel.includes(q)
      )
    })
  }, [eligibleAssets, activeTab, deferredSearchText])

  const distributedAssetCols = useMemo(
    () =>
      distributeMasonryCols(
        visibleAssets.map((a) => ({
          ...a,
          aspectRatio: a.dimension === 'scene' ? '16:9' : '3:4',
        })),
        masonryColCount
      ),
    [visibleAssets, masonryColCount]
  )

  const triggerUploadFor = (dim: ActiveVaultDim) => {
    if (!user) {
      openAuthModal('login')
      return
    }
    uploadDimRef.current = dim
    fileInputRef.current?.click()
  }

  const uploadImageFiles = useCallback(
    async (files: File[], dim: ActiveVaultDim) => {
      if (!user || files.length === 0 || uploading) return
      const allImageFiles = files.filter((f) => f.type.startsWith('image/'))
      if (allImageFiles.length === 0) {
        toast.error('请上传图片文件')
        return
      }
      const imageFiles = allImageFiles.slice(0, 12)
      if (allImageFiles.length > 12) {
        toast.info('单次最多批量上传 12 张素材，已自动截取前 12 张')
      }
      setUploading(true)
      const createdAssets: UserAssetDTO[] = []
      try {
        for (const file of imageFiles) {
          const compressed = await compressReferenceBlob(file, file.name)
          const uploaded = await uploadReferenceFileApi({
            file: compressed.file,
            filename: compressed.filename,
            purpose: dim === 'scene' ? 'extra' : dim,
            width: compressed.width,
            height: compressed.height,
          })
          const baseTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 36) || `我的${VAULT_DIM_LABEL[dim]}`
          const created = await createUserAssetApi({
            dimension: dim,
            assetFormat: 'image',
            subType: 'user_upload',
            title: baseTitle,
            r2Key: uploaded.r2Key,
            imageUrl: uploaded.url,
            tags: ['自主上传'],
          })
          createdAssets.push(created.asset)
        }
        if (createdAssets.length > 0) {
          playInkStamp()
          toast.success(
            createdAssets.length === 1
              ? `已上传到我的${VAULT_DIM_LABEL[dim]}素材`
              : `已批量上传 ${createdAssets.length} 张到我的${VAULT_DIM_LABEL[dim]}素材`
          )
        }
      } catch (err) {
        toast.error(
          createdAssets.length > 0
            ? `已成功上传 ${createdAssets.length} 张，其余失败：${err instanceof Error ? err.message : '上传失败'}`
            : err instanceof Error
              ? err.message
              : '上传失败'
        )
      } finally {
        if (createdAssets.length > 0) {
          queryClient.setQueryData<{ assets: UserAssetDTO[] }>(assetsQueryKey, (prev) => ({
            assets: [...createdAssets.slice().reverse(), ...(prev?.assets ?? [])],
          }))
          if (activeTab !== 'all' && activeTab !== dim) {
            setActiveTab(dim)
          }
          invalidateUserAssetsQueries(queryClient)
        }
        setUploading(false)
      }
    },
    [user, uploading, queryClient, assetsQueryKey, activeTab]
  )

  const handleUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    await uploadImageFiles(files, uploadDimRef.current)
  }

  // 支持 Ctrl/Cmd+V 粘贴图片直接入库（归入当前筛选分类，默认人像）
  useEffect(() => {
    if (!user) return
    const onPaste = (e: ClipboardEvent) => {
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"]'
        )
      ) {
        return
      }
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return
      }
      const items = Array.from(e.clipboardData?.items ?? [])
      const files = items
        .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter((f): f is File => Boolean(f))
      if (files.length === 0) return
      e.preventDefault()
      const dim: ActiveVaultDim = activeTab === 'all' ? 'portrait' : activeTab
      void uploadImageFiles(files, dim)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [user, activeTab, uploadImageFiles])

  const handleDropFiles = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragOver(false)
    if (!user) {
      openAuthModal('login')
      return
    }
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length === 0) return
    const dim: ActiveVaultDim = activeTab === 'all' ? 'portrait' : activeTab
    void uploadImageFiles(files, dim)
  }

  const applyToStudio = (asset: UserAssetDTO) => {
    if (!asset.imageUrl || !isActiveVaultDim(asset.dimension)) return
    dismissPreview()
    setRemixGallerySource(null)
    let prevCoreRecipe: typeof recipe | null = null
    if (asset.dimension === 'scene') {
      if (recipe.portrait || recipe.costume || recipe.pose) {
        prevCoreRecipe = {
          portrait: recipe.portrait,
          costume: recipe.costume,
          pose: recipe.pose,
          extraImages: recipe.extraImages || [],
        }
        applyRecipe({
          portrait: null,
          costume: null,
          pose: null,
          extraImages: recipe.extraImages || [],
        })
      }
      setStudioMode('prompt')
      addExtraImage({
        name: `场景：${asset.title}`,
        url: asset.imageUrl,
        r2Key: asset.r2Key ?? undefined,
        silent: true,
      })
    } else {
      setStudioMode('recipe')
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
    playInkStamp()
    toast.success(
      `已将${VAULT_DIM_LABEL[asset.dimension]}「${asset.title}」发至创作台`,
      prevCoreRecipe
        ? {
            action: {
              label: '恢复旧组合',
              onClick: () => applyRecipe(prevCoreRecipe!),
            },
          }
        : undefined
    )
    void navigate({
      to: '/studio',
      search: { mode: asset.dimension === 'scene' ? 'edit' : 'recipe' },
    })
  }

  const handleChangeDimension = async (asset: UserAssetDTO, nextDim: ActiveVaultDim) => {
    if (asset.dimension === nextDim) return
    try {
      const res = await updateUserAssetApi(asset.id, { dimension: nextDim })
      if (res.asset) {
        queryClient.setQueryData<{ assets: UserAssetDTO[] }>(assetsQueryKey, (prev) => ({
          assets: (prev?.assets ?? []).map((a) => (a.id === asset.id ? res.asset! : a)),
        }))
      }
      invalidateUserAssetsQueries(queryClient)
      toast.success(`已移至「${VAULT_DIM_LABEL[nextDim]}」分类`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改分类失败')
    }
  }

  const handleConfirmRename = async (assetId: string) => {
    if (renamingSaving) return
    const clean = renamingValue.trim()
    const currentAsset = assets.find((a) => a.id === assetId)
    if (!clean || (currentAsset && currentAsset.title.trim() === clean)) {
      setRenamingId(null)
      return
    }
    setRenamingSaving(true)
    try {
      const res = await updateUserAssetApi(assetId, { title: clean })
      if (res.asset) {
        queryClient.setQueryData<{ assets: UserAssetDTO[] }>(assetsQueryKey, (prev) => ({
          assets: (prev?.assets ?? []).map((a) => (a.id === assetId ? res.asset! : a)),
        }))
      }
      invalidateUserAssetsQueries(queryClient)
      toast.success('已更新名称')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '改名失败')
    } finally {
      setRenamingSaving(false)
      setRenamingId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setDeleting(true)
    try {
      await deleteUserAssetApi(target.id)
      queryClient.setQueryData<{ assets: UserAssetDTO[] }>(assetsQueryKey, (prev) => ({
        assets: (prev?.assets ?? []).filter((a) => a.id !== target.id),
      }))
      removeRecipeAssetByUrl(target.imageUrl || '', target.id)
      invalidateUserAssetsQueries(queryClient)
      setPendingDelete(null)
      toast.success(`已删除「${target.title}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={handleDropFiles}
      className={
        dragOver
          ? 'flex w-full flex-1 flex-col gap-5 rounded-[22px] ring-2 ring-[#E5A918]/70 ring-offset-4 ring-offset-background'
          : 'flex w-full flex-1 flex-col gap-5'
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={(e) => void handleUploadFile(e)}
        className="hidden"
      />

      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border/75 pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
            <EditorialTextEffect text="我的素材" stagger={0.04} />
          </h1>
          {user && !loading && (
            <span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-semibold text-muted-foreground tabular-nums">
              {eligibleAssets.length} 项
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/extract"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border/85 bg-card px-3.5 text-xs font-semibold text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
          >
            <ScissorsIcon className="size-3.5 text-muted-foreground" />
            <span>逆向拆图</span>
          </Link>

          {user && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  disabled={uploading}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-semibold text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploading ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <UploadIcon className="size-3.5" />
                  )}
                  <span>{uploading ? '上传中…' : '上传素材'}</span>
                  <ChevronDownIcon className="size-3.5 opacity-80" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40 rounded-xl p-1">
                {ACTIVE_VAULT_DIMS.map((dim) => {
                  const Icon = dim.icon
                  return (
                    <DropdownMenuItem
                      key={dim.id}
                      onClick={() => triggerUploadFor(dim.id)}
                      className="cursor-pointer gap-2 rounded-lg text-xs font-medium"
                    >
                      <Icon className="size-3.5 text-muted-foreground" />
                      <span>上传{dim.label}图</span>
                    </DropdownMenuItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {!user ? (
        <section className="atelier-glass flex flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-16 text-center">
          <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary/60 text-[#D9381E]">
            <FolderHeartIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">登录管理你的素材</h2>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              登录后统一管理姿势、服装、人像与场景素材，全站创作台与选图器随时调用。
            </p>
          </div>
          <Button
            type="button"
            onClick={() => openAuthModal('login')}
            className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold"
          >
            <LogInIcon className="size-4" />
            <span>立即登录</span>
          </Button>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="no-scrollbar max-w-full overflow-x-auto">
              <SegmentedTabs
                items={([{ id: 'all', label: '全部' }, ...ACTIVE_VAULT_DIMS] as const).map((tab) => ({
                  id: tab.id,
                  label: tab.label,
                  count: countByDim[tab.id] > 0 ? countByDim[tab.id] : undefined,
                }))}
                value={activeTab}
                onChange={setActiveTab}
                layoutId="vault-dim-tabs"
                ariaLabel="按素材分类筛选"
              />
            </div>

            {eligibleAssets.length > 0 && (
              <div className="flex h-9 w-full items-center gap-2 rounded-full border border-border/85 bg-card px-3 focus-within:border-[#E5A918]/65 sm:w-60">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  aria-label="搜索素材"
                  enterKeyHint="search"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="搜索素材名或标签…"
                  className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
                />
                {searchText && (
                  <button
                    type="button"
                    aria-label="清空素材搜索"
                    onClick={() => setSearchText('')}
                    className="relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:bg-secondary hover:text-foreground"
                  >
                    <XIcon className="size-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-14 text-xs text-muted-foreground">
              <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
              <span>正在加载我的素材…</span>
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/50 py-12 text-center">
              <p className="text-sm text-muted-foreground">{loadError}</p>
              <button
                type="button"
                onClick={() => void assetsQuery.refetch()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:bg-secondary"
              >
                <RotateCcwIcon className="size-3.5" />
                <span>重新加载</span>
              </button>
            </div>
          ) : visibleAssets.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/50 py-14 text-center">
              <p className="text-sm text-muted-foreground">
                {searchText.trim()
                  ? `没有找到包含「${searchText.trim()}」的素材`
                  : activeTab === 'all'
                    ? '还没有保存过素材，可上传本地图片或通过逆向拆图自动存入'
                    : '这个分类还没有素材，可上传本地图片或通过逆向拆图自动存入'}
              </p>
              {searchText.trim() ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('')
                    setActiveTab('all')
                  }}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary"
                >
                  <span>重置筛选</span>
                </button>
              ) : activeTab === 'all' ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {ACTIVE_VAULT_DIMS.map((dim) => (
                    <button
                      key={dim.id}
                      type="button"
                      disabled={uploading}
                      onClick={() => triggerUploadFor(dim.id)}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary disabled:opacity-50"
                    >
                      <UploadIcon className="size-3.5" />
                      <span>上传{dim.label}图</span>
                    </button>
                  ))}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => triggerUploadFor(activeTab)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary disabled:opacity-50"
                >
                  <UploadIcon className="size-3.5" />
                  <span>上传{VAULT_DIM_LABEL[activeTab]}图</span>
                </button>
              )}
            </div>
          ) : (
            <div
              className="grid items-start gap-4"
              style={{ gridTemplateColumns: `repeat(${masonryColCount}, minmax(0, 1fr))` }}
            >
              {distributedAssetCols.map((col, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-col gap-4">
                  {col.map(({ item: asset, idx }) => {
                    if (!isActiveVaultDim(asset.dimension) || !asset.imageUrl) return null
                    const isRenaming = renamingId === asset.id
                    const dimLabel = VAULT_DIM_LABEL[asset.dimension]
                    const primaryTag = asset.tags.find((t) => t && t !== dimLabel)
                    return (
                      <article
                        key={asset.id}
                        className="cv-card group flex flex-col overflow-hidden rounded-[20px] border border-border/85 bg-card transition-colors hover:border-foreground/35"
                      >
                        <div className="relative w-full overflow-hidden bg-secondary">
                          <button
                            type="button"
                            aria-label={`放大查看 ${asset.title}`}
                            onClick={() =>
                              asset.imageUrl && setZoomImage({ url: asset.imageUrl, title: asset.title })
                            }
                            className="block w-full cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          >
                            <img
                              src={toPrivateThumbUrl(asset.imageUrl)}
                              alt={asset.title}
                              loading={idx < masonryColCount * 2 ? 'eager' : 'lazy'}
                              fetchPriority={idx < 4 ? 'high' : undefined}
                              decoding="async"
                              className="block h-auto w-full transition-transform duration-300 group-hover:scale-[1.03]"
                            />
                          </button>
                          <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  title="点击修改素材分类"
                                  aria-label={`修改「${asset.title}」分类（当前：${dimLabel}）`}
                                  className="pointer-events-auto inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-black/78 px-2.5 py-0.5 text-xs font-medium text-white transition-colors hover:bg-black/92"
                                >
                                  <span>{dimLabel}</span>
                                  <ChevronDownIcon className="size-3 opacity-80" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="start" className="w-28 rounded-xl p-1">
                                {ACTIVE_VAULT_DIMS.map((d) => (
                                  <DropdownMenuItem
                                    key={d.id}
                                    onClick={() => void handleChangeDimension(asset, d.id)}
                                    className="cursor-pointer justify-between rounded-lg text-xs font-medium"
                                  >
                                    <span>{d.label}</span>
                                    {asset.dimension === d.id && (
                                      <CheckIcon className="size-3.5 text-[#19857B]" />
                                    )}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuContent>
                            </DropdownMenu>
                            {primaryTag && (
                              <span className="max-w-[110px] truncate rounded-full bg-black/68 px-2 py-0.5 text-xs text-white/90">
                                {primaryTag}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col justify-between gap-2.5 p-3">
                          {isRenaming ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={renamingValue}
                                disabled={renamingSaving}
                                autoFocus
                                maxLength={40}
                                onChange={(e) => setRenamingValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                    void handleConfirmRename(asset.id)
                                  }
                                  if (e.key === 'Escape' && !renamingSaving) setRenamingId(null)
                                }}
                                className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-base text-foreground outline-none focus:border-[#E5A918] disabled:opacity-60 sm:text-xs"
                              />
                              <button
                                type="button"
                                aria-label="确认改名"
                                disabled={renamingSaving}
                                onClick={() => void handleConfirmRename(asset.id)}
                                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-foreground text-background disabled:opacity-50"
                              >
                                <CheckIcon className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label="取消改名"
                                disabled={renamingSaving}
                                onClick={() => setRenamingId(null)}
                                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary/60 text-muted-foreground hover:text-foreground disabled:opacity-50"
                              >
                                <XIcon className="size-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="truncate text-xs font-bold text-foreground" title={asset.title}>
                                {asset.title}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-label="改名"
                                  onClick={() => {
                                    setRenamingId(asset.id)
                                    setRenamingValue(asset.title)
                                  }}
                                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                                >
                                  <PencilIcon className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="删除"
                                  onClick={() => setPendingDelete(asset)}
                                  className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                                >
                                  <Trash2Icon className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => applyToStudio(asset)}
                              className="inline-flex h-9 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 rounded-full bg-secondary px-2.5 text-xs font-bold text-foreground transition-colors hover:bg-foreground hover:text-background"
                            >
                              <span className="truncate">去创作台</span>
                              <ArrowRightIcon className="size-3.5 shrink-0" />
                            </button>
                            {asset.dimension === 'portrait' && (
                              <button
                                type="button"
                                onClick={() => setSaveCharAsset(asset)}
                                aria-label={`将「${asset.title}」存为演员卡`}
                                title="存为演员卡"
                                className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-[#855B00] transition-colors hover:bg-secondary dark:text-[#F5C443]"
                              >
                                <ContactRoundIcon className="size-3.5" />
                              </button>
                            )}
                            <a
                              href={asset.imageUrl}
                              download={downloadFileName(asset.title, asset.imageUrl)}
                              aria-label={`下载「${asset.title}」`}
                              title="下载原图"
                              className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <DownloadIcon className="size-3.5" />
                            </a>
                          </div>
                        </div>
                      </article>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <ImageViewer
        open={zoomImage !== null}
        onOpenChange={(next) => {
          if (!next) setZoomImage(null)
        }}
        imageUrl={zoomImage?.url || ''}
        title={zoomImage?.title || '素材预览'}
      />

      {saveCharAsset && saveCharAsset.imageUrl && (
        <Suspense fallback={null}>
          <SaveToCharacterDialog
            open={Boolean(saveCharAsset)}
            onOpenChange={(next) => {
              if (!next) setSaveCharAsset(null)
            }}
            imageUrl={saveCharAsset.imageUrl}
            defaultKind="portrait"
            defaultTitle={saveCharAsset.title.slice(0, 24)}
          />
        </Suspense>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => {
          if (!next && !deleting) setPendingDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这条素材？</AlertDialogTitle>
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
                void handleConfirmDelete()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleting ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ScrollToTopButton />
    </div>
  )
}
