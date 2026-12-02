import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  CheckIcon,
  FolderHeartIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlusIcon,
  ScissorsIcon,
  Trash2Icon,
  UploadIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { Button } from '@/components/ui/button'
import {
  createUserAssetApi,
  deleteUserAssetApi,
  fetchUserAssetsApi,
  updateUserAssetApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { uploadedReferences } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudio } from '@/store/studioStore'
import type { UserAssetDTO } from '../../../shared/studio'

export type LibraryScope = 'public' | 'private'
type CoreLibraryDimension = 'pose' | 'costume' | 'portrait'

const DIM_NAMES: Record<CoreLibraryDimension, string> = {
  pose: '姿势',
  costume: '服装',
  portrait: '人像',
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
        <span>我的收藏</span>
      </button>
    </div>
  )
}

export function PrivateAssetLibraryPanel({
  dimension,
  isRedrawPick = false,
}: {
  dimension: CoreLibraryDimension
  isRedrawPick?: boolean
}) {
  const navigate = useNavigate()
  const {
    user,
    recipe,
    openAuthModal,
    setPose,
    setCostume,
    setPortrait,
    applyLibraryRedrawSwap,
  } = useStudio()

  const [assets, setAssets] = useState<UserAssetDTO[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [zoomUrl, setZoomUrl] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renamingText, setRenamingText] = useState('')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const dimName = DIM_NAMES[dimension]
  const currentLoadKey = user ? `${user.id}:${dimension}` : null
  const loading = Boolean(currentLoadKey && loadedKey !== currentLoadKey)

  useEffect(() => {
    if (!currentLoadKey) return
    let alive = true
    fetchUserAssetsApi(dimension)
      .then((res) => {
        if (alive) {
          setAssets(res.assets)
          setLoadedKey(currentLoadKey)
        }
      })
      .catch(() => {
        if (alive) {
          setLoadedKey(currentLoadKey)
          toast.error(`加载私有${dimName}库失败`)
        }
      })
    return () => {
      alive = false
    }
  }, [currentLoadKey, dimension, dimName])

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
      const uploaded = await uploadReferenceFileApi({
        file,
        filename: file.name,
        purpose: dimension,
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
      setAssets((prev) => [created.asset, ...prev])
      playInkStamp()
      toast.success(`已上传到我的私有${dimName}库`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const handlePick = (asset: UserAssetDTO) => {
    if (!asset.imageUrl) return
    if (isRedrawPick) {
      applyLibraryRedrawSwap({
        kind: dimension,
        itemId: `priv_${asset.id}`,
        label: asset.title,
        url: asset.imageUrl,
      })
      playInkStamp()
      void navigate({ to: '/studio' })
      return
    }
    const refs = uploadedReferences(
      asset.title,
      asset.imageUrl,
      1024,
      1365,
      0,
      asset.r2Key ?? undefined
    )
    if (dimension === 'pose') setPose(refs.pose)
    else if (dimension === 'costume') setCostume(refs.costume)
    else setPortrait(refs.portrait)
    playInkStamp()
    toast.success(`已将私有${dimName}「${asset.title}」加入创作配方`)
  }

  const handleConfirmRename = async (id: string) => {
    const clean = renamingText.trim()
    if (!clean) {
      setRenamingId(null)
      return
    }
    try {
      const res = await updateUserAssetApi(id, { title: clean })
      if (res.asset) {
        setAssets((prev) => prev.map((a) => (a.id === id ? res.asset! : a)))
      }
      toast.success('已重命名')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '重命名失败')
    } finally {
      setRenamingId(null)
    }
  }

  const handleDelete = async (asset: UserAssetDTO) => {
    try {
      await deleteUserAssetApi(asset.id)
      setAssets((prev) => prev.filter((a) => a.id !== asset.id))
      toast.success(`已移出私有${dimName}库`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  const isSelected = (asset: UserAssetDTO) => {
    if (!asset.imageUrl) return false
    if (dimension === 'pose') return recipe.pose?.原图 === asset.imageUrl
    if (dimension === 'costume') return recipe.costume?.原图 === asset.imageUrl
    return recipe.portrait?.原图 === asset.imageUrl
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border/85 bg-card px-4 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <FolderHeartIcon className="size-4 text-[#D9381E]" />
          <span className="text-sm font-extrabold text-foreground">我的{dimName}收藏</span>
          <span className="rounded-full bg-secondary px-2.5 py-0.5 font-mono text-xs text-muted-foreground">
            {assets.length} 项
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={uploading}
            onClick={() => {
              if (!user) {
                openAuthModal('login')
                return
              }
              fileInputRef.current?.click()
            }}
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
            <span>去灵感拆图提取</span>
          </Link>
        </div>
      </div>

      {!user ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/60 py-14 text-center">
          <p className="text-sm font-semibold text-foreground">登录后查看你的{dimName}收藏</p>
          <p className="text-xs text-muted-foreground">
            在灵感拆图台提取或直接上传的{dimName}参考都会保存在这里，跨设备随时复用
          </p>
          <Button
            type="button"
            onClick={() => openAuthModal('login')}
            className="h-10 rounded-full px-5 text-xs font-semibold"
          >
            立即登录
          </Button>
        </div>
      ) : loading ? (
        <div className="flex items-center justify-center py-14 text-xs text-muted-foreground">
          <LoaderCircleIcon className="mr-2 size-4 animate-spin" />
          <span>加载我的{dimName}收藏…</span>
        </div>
      ) : assets.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-border/85 bg-card/60 py-14 text-center">
          <p className="text-sm font-semibold text-foreground">还没有收藏过{dimName}参考</p>
          <p className="text-xs text-muted-foreground">
            可以直接上传本地参考图，或去「灵感拆图」从喜欢的参考图里提取
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {assets.map((asset) => {
            const active = isSelected(asset)
            const isRenaming = renamingId === asset.id
            return (
              <article
                key={asset.id}
                className={cn(
                  'group flex flex-col overflow-hidden rounded-[18px] border bg-card transition-colors',
                  active ? 'border-[#D9381E] ring-1 ring-[#D9381E]/35' : 'border-border/85 hover:border-foreground/30'
                )}
              >
                <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#141311]">
                  {asset.imageUrl && (
                    <button
                      type="button"
                      onClick={() => setZoomUrl(asset.imageUrl!)}
                      className="block size-full cursor-zoom-in"
                    >
                      <img
                        src={asset.imageUrl}
                        alt={asset.title}
                        loading="lazy"
                        className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handlePick(asset)}
                    className={cn(
                      'absolute right-2 bottom-2 inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-semibold shadow-md backdrop-blur-sm transition-colors',
                      active
                        ? 'bg-[#D9381E] text-white'
                        : 'bg-black/75 text-white hover:bg-[#D9381E]'
                    )}
                  >
                    {active ? <CheckIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
                    <span>{active ? '已选入' : '加入配方'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-1 px-2.5 py-2">
                  {isRenaming ? (
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        type="text"
                        value={renamingText}
                        autoFocus
                        maxLength={40}
                        onChange={(e) => setRenamingText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleConfirmRename(asset.id)
                          if (e.key === 'Escape') setRenamingId(null)
                        }}
                        className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleConfirmRename(asset.id)}
                        className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md bg-foreground text-background"
                      >
                        <CheckIcon className="size-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <span className="truncate text-xs font-semibold text-foreground" title={asset.title}>
                        {asset.title}
                      </span>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          aria-label="重命名"
                          onClick={() => {
                            setRenamingId(asset.id)
                            setRenamingText(asset.title)
                          }}
                          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <PencilIcon className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="删除"
                          onClick={() => void handleDelete(asset)}
                          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                        >
                          <Trash2Icon className="size-3" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <ImageViewer
        open={zoomUrl !== null}
        onOpenChange={(next) => {
          if (!next) setZoomUrl(null)
        }}
        imageUrl={zoomUrl || ''}
        title={`我的私有${dimName}预览`}
      />
    </section>
  )
}
