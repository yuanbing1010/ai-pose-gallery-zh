import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  LoaderCircleIcon,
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
import { downloadFileName, uploadedReferences } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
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
  const {
    user,
    openAuthModal,
    dismissPreview,
    setStudioMode,
    setUserPrompt,
    setSceneNote,
    setRemixGallerySource,
    setPose,
    setCostume,
    setPortrait,
    addExtraImage,
  } = useStudio()

  const [assets, setAssets] = useState<UserAssetDTO[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [activeTab, setActiveTab] = useState<'all' | ActiveVaultDim>('all')
  const [searchText, setSearchText] = useState('')
  const [uploading, setUploading] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renamingValue, setRenamingValue] = useState('')
  const [pendingDelete, setPendingDelete] = useState<UserAssetDTO | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null)
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  )

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const uploadDimRef = useRef<ActiveVaultDim>('portrait')

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const currentLoadKey = user ? `${user.id}:${reloadNonce}` : null
  const loading = Boolean(currentLoadKey && loadedKey !== currentLoadKey)

  useEffect(() => {
    if (!currentLoadKey) return
    let alive = true
    fetchUserAssetsApi()
      .then((res) => {
        if (!alive) return
        setAssets(res.assets)
        setLoadError(null)
        setLoadedKey(currentLoadKey)
      })
      .catch((err) => {
        if (!alive) return
        setLoadError(err instanceof Error ? err.message : '加载失败，请稍后重试')
        setLoadedKey(currentLoadKey)
      })
    return () => {
      alive = false
    }
  }, [currentLoadKey])

  const eligibleAssets = useMemo(() => {
    if (!user || loadedKey !== currentLoadKey) return []
    return assets.filter((a) => isActiveVaultDim(a.dimension) && Boolean(a.imageUrl))
  }, [assets, user, loadedKey, currentLoadKey])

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
    const q = searchText.trim().toLowerCase()
    if (!q) return byTab
    return byTab.filter((a) => {
      const dimLabel = isActiveVaultDim(a.dimension) ? VAULT_DIM_LABEL[a.dimension] : ''
      return (
        a.title.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q)) ||
        dimLabel.includes(q)
      )
    })
  }, [eligibleAssets, activeTab, searchText])

  const masonryColCount = computeGalleryCols(viewportWidth, 5)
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

  const handleUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !user) return
    if (!file.type.startsWith('image/')) {
      toast.error('请上传图片文件')
      return
    }
    const dim = uploadDimRef.current
    setUploading(true)
    try {
      const uploaded = await uploadReferenceFileApi({
        file,
        filename: file.name,
        purpose: dim === 'scene' ? 'extra' : dim,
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
      setAssets((prev) => [created.asset, ...prev])
      if (activeTab !== 'all' && activeTab !== dim) {
        setActiveTab(dim)
      }
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      playInkStamp()
      toast.success(`已上传到我的${VAULT_DIM_LABEL[dim]}素材`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const applyToStudio = (asset: UserAssetDTO) => {
    if (!asset.imageUrl || !isActiveVaultDim(asset.dimension)) return
    dismissPreview()
    setUserPrompt('')
    setSceneNote('')
    setRemixGallerySource(null)
    if (asset.dimension === 'scene') {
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
    toast.success(`已将${VAULT_DIM_LABEL[asset.dimension]}「${asset.title}」发至创作台`)
    void navigate({ to: '/studio' })
  }

  const handleConfirmRename = async (assetId: string) => {
    const clean = renamingValue.trim()
    if (!clean) {
      setRenamingId(null)
      return
    }
    try {
      const res = await updateUserAssetApi(assetId, { title: clean })
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === assetId ? res.asset! : a)))
      }
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      toast.success('已更新名称')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '改名失败')
    } finally {
      setRenamingId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return
    const target = pendingDelete
    setDeleting(true)
    try {
      await deleteUserAssetApi(target.id)
      setAssets((prev) => prev.filter((a) => a.id !== target.id))
      void queryClient.invalidateQueries({ queryKey: ['ref-source-vault-assets'] })
      setPendingDelete(null)
      toast.success(`已删除「${target.title}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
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
            <span>去逆向拆图</span>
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
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/60 py-14 text-center">
          <p className="text-sm font-medium text-muted-foreground">
            登录后统一管理姿势、服装、人像与场景素材，全站创作台与选图器随时调用
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => openAuthModal('login')}
            className="h-10 rounded-full border-[#E5A918]/45 px-6 text-xs font-semibold hover:border-[#E5A918]"
          >
            立即登录
          </Button>
        </div>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {([{ id: 'all', label: '全部' }, ...ACTIVE_VAULT_DIMS] as const).map((tab) => {
                const active = activeTab === tab.id
                const count = countByDim[tab.id]
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setActiveTab(tab.id)
                    }}
                    className={cn(
                      'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold transition-colors',
                      active
                        ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/18 dark:text-[#F5C443]'
                        : 'border-border/85 bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                    )}
                  >
                    <span>{tab.label}</span>
                    {count > 0 && (
                      <span className="font-mono text-xs tabular-nums opacity-75">{count}</span>
                    )}
                  </button>
                )
              })}
            </div>

            {eligibleAssets.length > 0 && (
              <div className="flex h-9 w-full items-center gap-2 rounded-full border border-border/85 bg-card px-3 focus-within:border-[#E5A918]/65 sm:w-60">
                <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <input
                  type="text"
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
                    className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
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
                onClick={() => setReloadNonce((n) => n + 1)}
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
                  : '这个分类还没有素材，可上传本地图片或通过逆向拆图自动存入'}
              </p>
              {searchText.trim() ? (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary"
                >
                  <XIcon className="size-3.5" />
                  <span>清空搜索</span>
                </button>
              ) : activeTab !== 'all' ? (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => triggerUploadFor(activeTab)}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground hover:border-foreground/30 hover:bg-secondary disabled:opacity-50"
                >
                  <UploadIcon className="size-3.5" />
                  <span>上传{VAULT_DIM_LABEL[activeTab]}图</span>
                </button>
              ) : null}
            </div>
          ) : (
            <div
              className="grid items-start gap-4"
              style={{ gridTemplateColumns: `repeat(${masonryColCount}, minmax(0, 1fr))` }}
            >
              {distributedAssetCols.map((col, colIdx) => (
                <div key={colIdx} className="flex min-w-0 flex-col gap-4">
                  {col.map(({ item: asset }) => {
                    if (!isActiveVaultDim(asset.dimension) || !asset.imageUrl) return null
                    const isRenaming = renamingId === asset.id
                    const dimLabel = VAULT_DIM_LABEL[asset.dimension]
                    const primaryTag = asset.tags.find((t) => t && t !== dimLabel)
                    return (
                      <article
                        key={asset.id}
                        className="group flex flex-col overflow-hidden rounded-[20px] border border-border/85 bg-card transition-colors hover:border-foreground/35"
                      >
                        <button
                          type="button"
                          aria-label={`放大查看 ${asset.title}`}
                          onClick={() =>
                            asset.imageUrl && setZoomImage({ url: asset.imageUrl, title: asset.title })
                          }
                          className="relative w-full cursor-zoom-in overflow-hidden bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          <img
                            src={asset.imageUrl}
                            alt={asset.title}
                            loading="lazy"
                            decoding="async"
                            className="block h-auto w-full transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                          <div className="pointer-events-none absolute top-2.5 right-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-black/72 px-2.5 py-0.5 text-xs font-medium text-white backdrop-blur-xs">
                              {dimLabel}
                            </span>
                            {primaryTag && (
                              <span className="max-w-[110px] truncate rounded-full bg-black/55 px-2 py-0.5 text-xs text-white/90 backdrop-blur-xs">
                                {primaryTag}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex flex-col justify-between gap-2.5 p-3">
                          {isRenaming ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={renamingValue}
                                autoFocus
                                maxLength={40}
                                onChange={(e) => setRenamingValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleConfirmRename(asset.id)
                                  if (e.key === 'Escape') setRenamingId(null)
                                }}
                                className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-background px-2 text-base text-foreground outline-none focus:border-[#E5A918] sm:text-xs"
                              />
                              <button
                                type="button"
                                aria-label="确认改名"
                                onClick={() => void handleConfirmRename(asset.id)}
                                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-foreground text-background"
                              >
                                <CheckIcon className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label="取消改名"
                                onClick={() => setRenamingId(null)}
                                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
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
                              <span className="truncate">发创作台</span>
                              <ArrowRightIcon className="size-3.5 shrink-0" />
                            </button>
                            <button
                              type="button"
                              aria-label={`将「${asset.title}」设为参考图`}
                              title="设为参考图再拆"
                              onClick={() => {
                                playBrassDialTick()
                                void navigate({ to: '/extract', search: { source: asset.imageUrl! } })
                              }}
                              className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <ScissorsIcon className="size-3.5" />
                            </button>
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
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
