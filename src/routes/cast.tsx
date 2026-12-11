import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AnchorIcon,
  CheckIcon,
  ChevronDownIcon,
  ContactRoundIcon,
  ImagePlusIcon,
  LoaderCircleIcon,
  LogInIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShirtIcon,
  SmileIcon,
  SparklesIcon,
  StarIcon,
  Trash2Icon,
  UploadIcon,
  UsersIcon,
  UsersRoundIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { ImageViewer } from '@/components/common/ImageViewer'
import { SegmentedTabs } from '@/components/common/SegmentedTabs'
import type { SourcePickerTab } from '@/components/common/ReferenceSourcePickerDialog'
import { EditorialTextEffect } from '@/components/motion/SignatureBlocks'
import { compressReferenceBlob } from '@/services/aiGenerator'

const CastForgeDialog = lazy(() =>
  import('@/components/cast/CastForgeDialog').then((m) => ({ default: m.CastForgeDialog }))
)
const ReferenceSourcePickerDialog = lazy(() =>
  import('@/components/common/ReferenceSourcePickerDialog').then((m) => ({
    default: m.ReferenceSourcePickerDialog,
  }))
)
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  addCharacterItemApi,
  deleteCharacterApi,
  fetchCharacterDetailApi,
  fetchCharactersApi,
  removeCharacterItemApi,
  updateCharacterApi,
  updateCharacterItemApi,
  uploadReferenceFileApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  CHARACTER_ITEM_KIND_OPTIONS,
  sanitizeCharacterName,
} from '../../shared/studio'
import type {
  CharacterItemKind,
  UserCharacterDTO,
  UserCharacterItemDTO,
} from '@/types/gallery'

export interface CastRouteSearch {
  id?: string
  forge?: 'image' | 'text'
  proto?: string
  protoTitle?: string
}

export const Route = createFileRoute('/cast')({
  staticData: { title: '我的演员卡' },
  validateSearch: (search: Record<string, unknown>): CastRouteSearch => ({
    id: typeof search.id === 'string' && search.id.trim() ? search.id.trim() : undefined,
    forge: search.forge === 'image' || search.forge === 'text' ? search.forge : undefined,
    proto:
      typeof search.proto === 'string' && search.proto.trim() ? search.proto.trim() : undefined,
    protoTitle:
      typeof search.protoTitle === 'string' && search.protoTitle.trim()
        ? search.protoTitle.trim()
        : undefined,
  }),
  component: CastDeckPage,
})

const KIND_LABEL: Record<CharacterItemKind, string> = {
  portrait: '定妆照',
  sheet: '设定图',
  costume: '服装',
  sticker: '表情包',
  work: '作品',
  other: '其他',
}

function CastDeckPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const routeSearch = Route.useSearch()
  const { user, bootstrapLoaded, firstCastRewardCredits, history } = useStudioShallow((s) => ({
    user: s.user,
    bootstrapLoaded: s.bootstrapLoaded,
    firstCastRewardCredits: s.platform.firstCastRewardCredits ?? 0,
    history: s.history,
  }))
  const { openAuthModal, refreshHistory } = useStudioActions()

  const [searchText, setSearchText] = useState('')
  const [anchorFilter, setAnchorFilter] = useState<'all' | 'anchored' | 'needs-sheet'>('all')
  const [groupSelectMode, setGroupSelectMode] = useState(false)
  const [groupSelectedIds, setGroupSelectedIds] = useState<string[]>([])

  const selectedCharId = routeSearch.id ?? null
  const [kindFilter, setKindFilter] = useState<'all' | CharacterItemKind | 'appearances'>('all')

  const [forgeOpen, setForgeOpen] = useState(false)
  const [forgeMounted, setForgeMounted] = useState(false)
  if (forgeOpen && !forgeMounted) setForgeMounted(true)
  const [forgeInitMode, setForgeInitMode] = useState<'image' | 'text'>(
    routeSearch.forge ?? 'image'
  )
  const [forgeProtoUrl, setForgeProtoUrl] = useState(routeSearch.proto ?? '')
  const [forgeProtoR2Key, setForgeProtoR2Key] = useState<string | null>(null)
  const [forgeProtoTitle, setForgeProtoTitle] = useState(routeSearch.protoTitle ?? '')

  // 响应 URL 参数唤起新建弹窗或打开详情（未登录时保留参数并先弹出登录，登录完成后自动承接）
  const forgeRouteSig = `${routeSearch.forge || ''}::${routeSearch.proto || ''}::${routeSearch.protoTitle || ''}`
  const appliedForgeSigRef = useRef<string>('')
  const authPromptedSigRef = useRef<string>('')
  useEffect(() => {
    if (!bootstrapLoaded) return
    if (!user) {
      const authTarget = routeSearch.forge
        ? `forge:${forgeRouteSig}`
        : selectedCharId
          ? `id:${selectedCharId}`
          : ''
      if (authTarget && authPromptedSigRef.current !== authTarget) {
        authPromptedSigRef.current = authTarget
        openAuthModal('login')
      }
      return
    }
    if (!routeSearch.forge) {
      appliedForgeSigRef.current = ''
      return
    }
    if (appliedForgeSigRef.current === forgeRouteSig) return
    appliedForgeSigRef.current = forgeRouteSig
    window.queueMicrotask(() => {
      setForgeInitMode(routeSearch.forge!)
      setForgeProtoUrl(routeSearch.proto ?? '')
      setForgeProtoR2Key(null)
      setForgeProtoTitle(routeSearch.protoTitle ?? '')
      setForgeOpen(true)
    })
  }, [bootstrapLoaded, forgeRouteSig, openAuthModal, routeSearch.forge, routeSearch.proto, routeSearch.protoTitle, selectedCharId, user])

  const openCharacterDetail = useCallback(
    (charId: string | null) => {
      void navigate({
        to: '/cast',
        search: charId ? { id: charId } : {},
        replace: true,
      })
    },
    [navigate]
  )

  const openForge = useCallback(
    (opts?: {
      mode?: 'image' | 'text'
      protoUrl?: string
      protoR2Key?: string | null
      protoTitle?: string
    }) => {
      if (!user) {
        openAuthModal('login')
        return
      }
      playBrassDialTick()
      setForgeInitMode(opts?.mode ?? 'image')
      setForgeProtoUrl(opts?.protoUrl ?? '')
      setForgeProtoR2Key(opts?.protoR2Key ?? null)
      setForgeProtoTitle(opts?.protoTitle ?? '')
      setForgeOpen(true)
    },
    [user, openAuthModal]
  )

  const handleForgeOpenChange = (next: boolean) => {
    setForgeOpen(next)
    if (!next) {
      appliedForgeSigRef.current = ''
      if (routeSearch.forge || routeSearch.proto) {
        void navigate({
          to: '/cast',
          search: selectedCharId ? { id: selectedCharId } : {},
          replace: true,
        })
      }
    }
  }

  const [editingName, setEditingName] = useState(false)
  const [editName, setEditName] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [editItemTitle, setEditItemTitle] = useState('')
  const cancelItemEditRef = useRef(false)

  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMounted, setPickerMounted] = useState(false)
  if (pickerOpen && !pickerMounted) setPickerMounted(true)
  const [pickerTab, setPickerTab] = useState<SourcePickerTab>('works')
  const [tryOnChar, setTryOnChar] = useState<UserCharacterDTO | null>(null)
  const [archivingWorkIds, setArchivingWorkIds] = useState<Record<string, boolean>>({})
  const [uploadingImage, setUploadingImage] = useState(false)
  const [pageDragging, setPageDragging] = useState(false)
  const [detailDragging, setDetailDragging] = useState(false)
  const [pendingDeleteChar, setPendingDeleteChar] = useState<UserCharacterDTO | null>(null)
  const [deletingChar, setDeletingChar] = useState(false)
  const [pendingRemoveItem, setPendingRemoveItem] = useState<UserCharacterItemDTO | null>(null)
  const [removingItem, setRemovingItem] = useState(false)
  const [zoomItem, setZoomItem] = useState<{ url: string; title: string } | null>(null)

  const currentUserId = user?.id ?? null
  const [prevCastUserId, setPrevCastUserId] = useState<string | null>(currentUserId)
  if (currentUserId !== prevCastUserId) {
    setPrevCastUserId(currentUserId)
    setEditingName(false)
    setEditName('')
    setEditingItemId(null)
    setEditItemTitle('')
    setPickerOpen(false)
    setTryOnChar(null)
    setGroupSelectMode(false)
    setGroupSelectedIds([])
    setForgeOpen(false)
    setForgeProtoUrl('')
    setForgeProtoR2Key(null)
    setForgeProtoTitle('')
    setPendingDeleteChar(null)
    setPendingRemoveItem(null)
    setZoomItem(null)
  }

  const multiItemUploadRef = useRef<HTMLInputElement | null>(null)

  const charactersQuery = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    enabled: Boolean(user),
    staleTime: 20_000,
    queryFn: () => fetchCharactersApi(),
  })

  const characters = useMemo(
    () => charactersQuery.data?.characters ?? [],
    [charactersQuery.data?.characters]
  )

  const filteredCharacters = useMemo(() => {
    const q = searchText.trim().toLowerCase()
    return characters.filter((c) => {
      if (anchorFilter === 'anchored' && !c.hasSheetAnchor) return false
      if (anchorFilter === 'needs-sheet' && c.hasSheetAnchor) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.tagline.toLowerCase().includes(q) ||
        c.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [characters, anchorFilter, searchText])

  const activeCharSummary = characters.find((c) => c.id === selectedCharId) ?? null

  const detailQuery = useQuery({
    queryKey: ['user-character-detail', user?.id ?? null, selectedCharId],
    enabled: Boolean(user && selectedCharId),
    staleTime: 15_000,
    retry: false,
    queryFn: () => fetchCharacterDetailApi(selectedCharId!),
  })

  // 处理 URL 中无效/已删除的 ?id= 参数，避免静默卡死
  useEffect(() => {
    if (!selectedCharId || !detailQuery.isError) return
    toast.info('该演员卡不存在或已删除')
    openCharacterDetail(null)
  }, [selectedCharId, detailQuery.isError, openCharacterDetail])

  const activeChar = detailQuery.data?.character ?? activeCharSummary
  const activeItems = useMemo(
    () => detailQuery.data?.items ?? activeCharSummary?.previewItems ?? [],
    [detailQuery.data?.items, activeCharSummary?.previewItems]
  )

  useEffect(() => {
    if (user && activeChar && history.length === 0) {
      void refreshHistory()
    }
  }, [user, activeChar, history.length, refreshHistory])

  const actorWorks = useMemo(() => {
    if (!activeChar) return []
    return history.filter(
      (item) =>
        item.status === 'succeeded' &&
        Boolean(item.imageUrl) &&
        item.snapshot?.castRefs?.some((ref) => ref.characterId === activeChar.id)
    )
  }, [activeChar, history])

  const archivedItemUrls = useMemo(() => {
    const set = new Set<string>()
    for (const it of activeItems) set.add(it.imageUrl)
    return set
  }, [activeItems])

  const effectiveKindFilter = useMemo<'all' | CharacterItemKind | 'appearances'>(() => {
    if (kindFilter === 'all') return 'all'
    if (kindFilter === 'appearances') {
      return actorWorks.length > 0 ? 'appearances' : 'all'
    }
    return activeItems.some((it) => it.kind === kindFilter) ? kindFilter : 'all'
  }, [activeItems, actorWorks.length, kindFilter])

  const filteredItems = useMemo(
    () =>
      effectiveKindFilter === 'all' || effectiveKindFilter === 'appearances'
        ? activeItems
        : activeItems.filter((it) => it.kind === effectiveKindFilter),
    [activeItems, effectiveKindFilter]
  )

  const activeGroupSelectedIds = useMemo(() => {
    if (!groupSelectMode) return []
    const valid = new Set(characters.map((c) => c.id))
    return groupSelectedIds.filter((id) => valid.has(id)).slice(0, 4)
  }, [groupSelectMode, characters, groupSelectedIds])

  const activeCoverIsSheet = useMemo(() => {
    if (!activeChar) return false
    const matched = activeItems.find((it) => it.imageUrl === activeChar.coverUrl)
    return matched?.kind === 'sheet'
  }, [activeChar, activeItems])

  const anchoredCount = useMemo(
    () => characters.filter((c) => c.hasSheetAnchor).length,
    [characters]
  )
  const needsSheetCount = characters.length - anchoredCount

  const uploadLocalImage = useCallback(async (file: File, manageLoading = true) => {
    if (!file.type.startsWith('image/')) {
      toast.info('请选择图片文件')
      return null
    }
    if (manageLoading) setUploadingImage(true)
    try {
      const compressed = await compressReferenceBlob(file, file.name)
      const uploaded = await uploadReferenceFileApi({
        file: compressed.file,
        filename: compressed.filename,
        purpose: 'portrait',
        width: compressed.width,
        height: compressed.height,
      })
      return uploaded
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '图片上传失败')
      return null
    } finally {
      if (manageLoading) setUploadingImage(false)
    }
  }, [])

  const handleAttachImageToActive = useCallback(
    async (
      params: {
        imageUrl: string
        title?: string
        r2Key?: string | null
        kind?: CharacterItemKind
        sourceJobId?: string | null
      },
      silent = false
    ) => {
      if (!activeChar) return false
      const targetKind =
        params.kind ??
        (effectiveKindFilter !== 'all' && effectiveKindFilter !== 'appearances'
          ? effectiveKindFilter
          : 'work')
      try {
        const res = await addCharacterItemApi(activeChar.id, {
          kind: targetKind,
          title: params.title || `${activeChar.name} · ${KIND_LABEL[targetKind]}`,
          imageUrl: params.imageUrl,
          r2Key: params.r2Key ?? null,
          sourceJobId: params.sourceJobId ?? null,
        })
        if (!silent) {
          playInkStamp()
          toast.success(
            res.alreadyExists
              ? '这张图已经在该演员卡里了'
              : res.promotedToAnchor
                ? '已保存并设为默认参考图'
                : '已添加到演员卡'
          )
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
          queryClient.invalidateQueries({
            queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
          }),
        ])
        return true
      } catch (err) {
        if (!silent) toast.error(err instanceof Error ? err.message : '添加失败')
        return false
      }
    },
    [activeChar, effectiveKindFilter, queryClient, user?.id]
  )

  const handleUploadFilesBatch = useCallback(
    async (files: File[]) => {
      if (uploadingImage) return
      const imgFiles = files.filter((f) => f.type.startsWith('image/'))
      if (imgFiles.length === 0) {
        toast.info('请上传或拖入图片文件')
        return
      }
      if (activeChar && !forgeOpen) {
        setUploadingImage(true)
        let added = 0
        try {
          for (const file of imgFiles.slice(0, 8)) {
            const uploaded = await uploadLocalImage(file, false)
            if (!uploaded) continue
            const ok = await handleAttachImageToActive(
              {
                imageUrl: uploaded.url,
                title: file.name.replace(/\.[^.]+$/, '').slice(0, 36),
                r2Key: uploaded.r2Key,
              },
              imgFiles.length > 1
            )
            if (ok) added += 1
          }
        } finally {
          setUploadingImage(false)
        }
        if (imgFiles.length > 1 && added > 0) {
          playInkStamp()
          toast.success(`已添加 ${added} 张图片到「${activeChar.name}」`)
        }
      } else {
        const uploaded = await uploadLocalImage(imgFiles[0]!)
        if (!uploaded) return
        openForge({
          mode: 'image',
          protoUrl: uploaded.url,
          protoR2Key: uploaded.r2Key,
        })
      }
    },
    [activeChar, forgeOpen, uploadLocalImage, handleAttachImageToActive, openForge, uploadingImage]
  )

  // 全局粘贴图片：详情内直接添加到该演员卡，列表页自动打开新建弹窗
  useEffect(() => {
    if (!user || pickerOpen || zoomItem !== null || forgeOpen) return
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((it) => it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter((f): f is File => Boolean(f))
      if (files.length === 0) return
      e.preventDefault()
      void handleUploadFilesBatch(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [user, pickerOpen, zoomItem, forgeOpen, handleUploadFilesBatch])

  const busyItemIdsRef = useRef<Set<string>>(new Set())

  const handleSetAsCover = async (item: UserCharacterItemDTO) => {
    if (!activeChar || busyItemIdsRef.current.has(item.id)) return
    busyItemIdsRef.current.add(item.id)
    try {
      await updateCharacterApi(activeChar.id, {
        coverUrl: item.imageUrl,
        coverR2Key: item.r2Key ?? null,
      })
      playInkStamp()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
      toast.success('已设为封面')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新封面失败')
    } finally {
      busyItemIdsRef.current.delete(item.id)
    }
  }

  const handleSetAsAnchor = async (item: UserCharacterItemDTO) => {
    if (!activeChar || busyItemIdsRef.current.has(item.id)) return
    busyItemIdsRef.current.add(item.id)
    try {
      await updateCharacterApi(activeChar.id, { anchorItemId: item.id })
      playInkStamp()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
      toast.success('已设为默认参考图')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新默认参考图失败')
    } finally {
      busyItemIdsRef.current.delete(item.id)
    }
  }

  const handleUpdateItemKind = async (item: UserCharacterItemDTO, nextKind: CharacterItemKind) => {
    if (!activeChar || item.kind === nextKind || busyItemIdsRef.current.has(item.id)) return
    busyItemIdsRef.current.add(item.id)
    try {
      const res = await updateCharacterItemApi(activeChar.id, item.id, { kind: nextKind })
      playBrassDialTick()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
      if (res.promotedToAnchor) {
        toast.success('已改为设定图并设为默认参考')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改分类失败')
    } finally {
      busyItemIdsRef.current.delete(item.id)
    }
  }

  const handleSaveItemTitle = async (item: UserCharacterItemDTO) => {
    if (!activeChar || busyItemIdsRef.current.has(item.id)) {
      setEditingItemId(null)
      return
    }
    const cleanTitle = editItemTitle.trim().slice(0, 48)
    setEditingItemId(null)
    if (cleanTitle === (item.title || '').trim()) return
    busyItemIdsRef.current.add(item.id)
    try {
      await updateCharacterItemApi(activeChar.id, item.id, { title: cleanTitle })
      playBrassDialTick()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改名称失败')
    } finally {
      busyItemIdsRef.current.delete(item.id)
    }
  }

  const handleConfirmRemoveItem = async () => {
    const item = pendingRemoveItem
    if (!activeChar || !item || removingItem || busyItemIdsRef.current.has(item.id)) return
    setRemovingItem(true)
    busyItemIdsRef.current.add(item.id)
    try {
      await removeCharacterItemApi(activeChar.id, item.id)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
      setPendingRemoveItem(null)
      toast.success('已移出')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '移出失败')
    } finally {
      busyItemIdsRef.current.delete(item.id)
      setRemovingItem(false)
    }
  }

  const handleSaveName = async (e: FormEvent) => {
    e.preventDefault()
    const clean = sanitizeCharacterName(editName)
    if (!activeChar || !clean) {
      toast.info('请输入有效的演员名')
      return
    }
    if (clean === activeChar.name) {
      setEditingName(false)
      return
    }
    setSavingName(true)
    try {
      await updateCharacterApi(activeChar.id, { name: clean })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', user?.id ?? null, activeChar.id],
        }),
      ])
      setEditingName(false)
      toast.success('已修改名称')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '修改失败')
    } finally {
      setSavingName(false)
    }
  }

  const handleConfirmDeleteChar = async () => {
    if (!pendingDeleteChar) return
    setDeletingChar(true)
    try {
      await deleteCharacterApi(pendingDeleteChar.id)
      queryClient.removeQueries({
        queryKey: ['user-character-detail', user?.id ?? null, pendingDeleteChar.id],
      })
      await queryClient.invalidateQueries({ queryKey: ['user-characters'] })
      if (selectedCharId === pendingDeleteChar.id) openCharacterDetail(null)
      setPendingDeleteChar(null)
      toast.success('已删除演员卡')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    } finally {
      setDeletingChar(false)
    }
  }

  const handleGoStudioWithCast = (charId: string, lookItemId?: string | null) => {
    playInkStamp()
    void navigate({
      to: '/studio',
      search: lookItemId ? { cast: charId, look: lookItemId } : { cast: charId },
    })
  }

  const handleOpenTryOnPicker = (char: UserCharacterDTO) => {
    playBrassDialTick()
    setTryOnChar(char)
    setPickerTab('costumes')
    setPickerOpen(true)
  }

  const handleLaunchTryOn = (char: UserCharacterDTO, outfitUrl: string, outfitTitle?: string) => {
    playInkStamp()
    setTryOnChar(null)
    setPickerOpen(false)
    void navigate({
      to: '/studio',
      search: {
        cast: char.id,
        source: outfitUrl,
        label: outfitTitle ? `服装 · ${outfitTitle}`.slice(0, 24) : '服装参考',
        prompt: '换上参考图中的服装，自然穿着，保持原有面部特征与发型一致',
      },
    })
  }

  const handleToggleGroupSelectChar = (charId: string) => {
    playBrassDialTick()
    setGroupSelectedIds((prev) => {
      if (prev.includes(charId)) return prev.filter((id) => id !== charId)
      if (prev.length >= 4) {
        toast.info('多人合影最多支持 4 位演员同框')
        return prev
      }
      return [...prev, charId]
    })
  }

  const handleLaunchGroupShot = () => {
    if (activeGroupSelectedIds.length < 2) {
      toast.info('请至少勾选 2 位演员')
      return
    }
    playInkStamp()
    const idsParam = activeGroupSelectedIds.join(',')
    setGroupSelectMode(false)
    setGroupSelectedIds([])
    void navigate({
      to: '/group-shot',
      search: { characterIds: idsParam },
    })
  }

  const handleArchiveAppearanceWork = async (work: (typeof actorWorks)[number]) => {
    if (!work.imageUrl || archivingWorkIds[work.id]) return
    setArchivingWorkIds((prev) => ({ ...prev, [work.id]: true }))
    try {
      const r2Key = work.imageUrl.startsWith('/api/files/')
        ? work.imageUrl.slice('/api/files/'.length)
        : null
      await handleAttachImageToActive({
        imageUrl: work.imageUrl,
        r2Key,
        kind: 'work',
        title: (work.recipeSummary || '').slice(0, 36) || undefined,
        sourceJobId: work.id,
      })
    } finally {
      setArchivingWorkIds((prev) => {
        const next = { ...prev }
        delete next[work.id]
        return next
      })
    }
  }

  const handleMultiItemInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length === 0) return
    await handleUploadFilesBatch(files)
  }

  const handleDetailDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files?.length) return
    e.preventDefault()
    e.stopPropagation()
    setDetailDragging(false)
    void handleUploadFilesBatch(Array.from(e.dataTransfer.files))
  }

  const handlePageDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!user || activeChar || forgeOpen || pickerOpen) return
    if (!e.dataTransfer?.files?.length) return
    e.preventDefault()
    e.stopPropagation()
    setPageDragging(false)
    void handleUploadFilesBatch(Array.from(e.dataTransfer.files))
  }

  return (
    <div
      onDragOver={(e) => {
        if (!user || activeChar || forgeOpen || pickerOpen) return
        if (!e.dataTransfer?.types?.includes('Files')) return
        e.preventDefault()
        if (!pageDragging) setPageDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setPageDragging(false)
      }}
      onDrop={handlePageDrop}
      className="relative space-y-5 pb-12"
    >
      {pageDragging && (
        <div className="pointer-events-none fixed inset-4 z-40 flex flex-col items-center justify-center gap-2 rounded-[28px] border-2 border-dashed border-[#E5A918] bg-background/88 backdrop-blur-sm">
          <div className="flex size-12 items-center justify-center rounded-full border border-[#E5A918]/60 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]">
            <UploadIcon className="size-5" />
          </div>
          <p className="text-sm font-semibold text-foreground">松手以该图片新建演员卡</p>
        </div>
      )}
      <input
        ref={multiItemUploadRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/avif"
        onChange={(e) => void handleMultiItemInputChange(e)}
        className="hidden"
      />

      {/* 页头 */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border/75 pb-4">
        <div className="space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 className="ed-display-serif text-3xl text-foreground sm:text-[38px]">
              <EditorialTextEffect text="我的演员卡" stagger={0.04} />
            </h1>
            {user && characters.length > 0 && (
              <span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                {characters.length} 位
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            在创作台和无限画布输入 <span className="font-mono text-foreground">@演员名</span> 直接引用
          </p>
        </div>

        {user && (charactersQuery.isLoading || characters.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {characters.length >= 2 && !groupSelectMode && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  playBrassDialTick()
                  setGroupSelectMode(true)
                  setGroupSelectedIds([])
                }}
                className="h-9 rounded-full px-4 text-xs font-semibold"
              >
                <UsersRoundIcon className="size-3.5 text-[#D9381E]" />
                <span>选人合影</span>
              </Button>
            )}
            {!groupSelectMode && (
              <Button
                type="button"
                onClick={() => openForge({ mode: 'image' })}
                className="skin-accent-btn h-9 rounded-full border-0 px-4.5 text-xs font-semibold"
              >
                <PlusIcon className="size-3.5" />
                <span>新建演员卡</span>
              </Button>
            )}
          </div>
        )}
      </header>

      {/* 多人合影勾选条（选人模式下替换唯一朱砂主按钮，避免同视口双红按钮） */}
      {user && groupSelectMode && (
        <div className="atelier-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E5A918]/55 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-foreground">
              勾选 2～4 位演员合拍（{activeGroupSelectedIds.length}/4）
            </span>
            {activeGroupSelectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {activeGroupSelectedIds.map((id, idx) => {
                  const ch = characters.find((c) => c.id === id)
                  if (!ch) return null
                  const seat = ['A', 'B', 'C', 'D'][idx] ?? String(idx + 1)
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => handleToggleGroupSelectChar(id)}
                      title={`点击取消选择 ${ch.name}`}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-[#E5A918]/60 bg-card pr-2 pl-1 text-xs font-semibold text-foreground hover:border-destructive/50"
                    >
                      <span className="flex size-5 items-center justify-center rounded-full bg-[#E5A918] font-mono text-xs font-bold text-[#171512]">
                        {seat}
                      </span>
                      <span className="max-w-[72px] truncate">{ch.name}</span>
                      <XIcon className="size-3 text-muted-foreground" />
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setGroupSelectMode(false)
                setGroupSelectedIds([])
              }}
              className="h-8.5 rounded-full px-3.5 text-xs font-medium"
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={activeGroupSelectedIds.length < 2}
              onClick={handleLaunchGroupShot}
              className="skin-accent-btn h-8.5 rounded-full border-0 px-4 text-xs font-semibold"
            >
              <UsersRoundIcon className="size-3.5" />
              <span>
                {activeGroupSelectedIds.length >= 2
                  ? `去多人合影（${activeGroupSelectedIds.length} 位）`
                  : '至少选 2 位'}
              </span>
            </Button>
          </div>
        </div>
      )}

      {/* 筛选与搜索（左筛选滑槽、右搜索框，2 位及以上时展示） */}
      {user && characters.length > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="no-scrollbar max-w-full overflow-x-auto">
            <SegmentedTabs
              items={[
                { id: 'all' as const, label: '全部', count: characters.length },
                { id: 'anchored' as const, label: '有设定图', count: anchoredCount },
                { id: 'needs-sheet' as const, label: '无设定图', count: needsSheetCount },
              ]}
              value={anchorFilter}
              onChange={setAnchorFilter}
              layoutId="cast-anchor-tabs"
              ariaLabel="按设定图状态筛选"
            />
          </div>

          <div className="flex h-9 w-full items-center gap-2 rounded-full border border-border/85 bg-card px-3 focus-within:border-[#E5A918]/70 sm:w-60">
            <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              aria-label="搜索演员"
              enterKeyHint="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="搜索演员名…"
              className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
            />
            {searchText && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearchText('')}
                className="relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:bg-secondary hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {!user ? (
        <section className="atelier-glass flex flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-16 text-center">
          <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary/60 text-[#D9381E]">
            <ContactRoundIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">登录管理你的演员卡</h2>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              整理常用演员的定妆照与设定图，在创作台和画布中输入 @演员名 即可直接引用。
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
      ) : charactersQuery.isLoading ? (
        <div className="flex h-64 items-center justify-center gap-2 text-xs text-muted-foreground">
          <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#F5C443]" />
          <span>读取演员卡中…</span>
        </div>
      ) : charactersQuery.isError ? (
        <section className="atelier-glass flex flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-16 text-center">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">演员卡加载失败</h2>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {charactersQuery.error instanceof Error
                ? charactersQuery.error.message
                : '网络连接异常，请稍后重试'}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void charactersQuery.refetch()}
            className="h-9 rounded-full px-5 text-xs font-semibold"
          >
            重新加载
          </Button>
        </section>
      ) : characters.length === 0 ? (
        <section className="atelier-glass flex flex-col items-center justify-center gap-4 rounded-[24px] px-6 py-16 text-center">
          <div className="flex size-12 items-center justify-center rounded-full border border-border bg-secondary/60 text-[#855B00] dark:text-[#F5C443]">
            <SparklesIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">还没有演员卡</h2>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              从图片创建、拖入或按 {formatShortcut('V')} 粘贴，也可用文字描述生成新演员。
            </p>
            {firstCastRewardCredits > 0 && (
              <p className="pt-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                创建首张演员卡即赠 +{firstCastRewardCredits} 积分
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <Button
              type="button"
              onClick={() => openForge({ mode: 'image' })}
              className="skin-accent-btn h-10 rounded-full border-0 px-6 text-xs font-semibold"
            >
              <PlusIcon className="size-4" />
              <span>从图片创建</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => openForge({ mode: 'text' })}
              className="h-10 rounded-full px-5 text-xs font-semibold"
            >
              <WandSparklesIcon className="size-4 text-[#19857B]" />
              <span>文字生成</span>
            </Button>
          </div>
        </section>
      ) : filteredCharacters.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border/85 bg-card/55 py-16 text-center">
          <p className="text-sm font-medium text-muted-foreground">没有匹配的演员卡</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setSearchText('')
              setAnchorFilter('all')
            }}
            className="h-9 rounded-full px-4 text-xs"
          >
            重置筛选
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredCharacters.map((char) => {
            const extraThumbs = char.previewItems
              .filter((it) => it.imageUrl !== char.coverUrl)
              .slice(0, 3)
            const remainingCount = Math.max(0, char.itemCount - 1 - extraThumbs.length)
            const coverItem = char.previewItems.find((it) => it.imageUrl === char.coverUrl)
            const coverIsSheet = coverItem?.kind === 'sheet'
            const groupSeatIdx = groupSelectMode ? activeGroupSelectedIds.indexOf(char.id) : -1
            const groupSeatLetter = groupSeatIdx >= 0 ? (['A', 'B', 'C', 'D'][groupSeatIdx] ?? '') : ''

            return (
              <article
                key={char.id}
                className={cn(
                  'group relative flex flex-col overflow-hidden rounded-[20px] border bg-card shadow-[0_1px_2px_rgba(20,18,14,0.04)] transition-[transform,border-color,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-md',
                  groupSeatIdx >= 0
                    ? 'border-[#E5A918] ring-2 ring-[#E5A918]/45'
                    : 'border-border/85 hover:border-[#E5A918]/75 dark:border-white/10'
                )}
              >
                <span
                  aria-hidden="true"
                  className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 z-10 h-[1.5px]"
                />

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (groupSelectMode) {
                      handleToggleGroupSelectChar(char.id)
                      return
                    }
                    playBrassDialTick()
                    setKindFilter('all')
                    setEditingName(false)
                    openCharacterDetail(char.id)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      if (groupSelectMode) {
                        handleToggleGroupSelectChar(char.id)
                        return
                      }
                      playBrassDialTick()
                      setKindFilter('all')
                      setEditingName(false)
                      openCharacterDetail(char.id)
                    }
                  }}
                  className="flex flex-1 cursor-pointer flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A918]"
                >
                  <div
                    className={cn(
                      'relative aspect-[3/4] w-full overflow-hidden',
                      coverIsSheet ? 'bg-[#F8F6F1] p-2 dark:bg-[#1E1D1A]' : 'bg-muted'
                    )}
                  >
                    <img
                      src={toPrivateThumbUrl(char.coverUrl)}
                      alt={char.name}
                      loading="lazy"
                      decoding="async"
                      className={cn(
                        'size-full transition-transform duration-300 group-hover:scale-[1.03]',
                        coverIsSheet ? 'object-contain' : 'object-cover object-top'
                      )}
                    />

                    {/* 左上：选人合影模式显示席位圈，常规模式显示设定图状态标 */}
                    {groupSelectMode ? (
                      <span
                        className={cn(
                          'absolute top-2.5 left-2.5 z-10 flex size-7 items-center justify-center rounded-full border-2 font-mono text-xs font-bold shadow-sm transition-colors',
                          groupSeatLetter
                            ? 'border-[#E5A918] bg-[#E5A918] text-[#171512]'
                            : 'border-white/85 bg-black/45 text-white backdrop-blur-xs'
                        )}
                      >
                        {groupSeatLetter || '+'}
                      </span>
                    ) : char.hasSheetAnchor ? (
                      <div className="group/anchor absolute top-2.5 left-2.5 z-10">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#116E65]/90 px-2.5 py-0.5 text-xs font-semibold text-white shadow-xs backdrop-blur-xs">
                          <span className="size-1.5 rounded-full bg-[#5EEAD4]" />
                          <span>设定图</span>
                        </span>
                        <div className="pointer-events-none absolute top-full left-0 mt-1.5 hidden w-48 overflow-hidden rounded-xl border border-white/20 bg-black/85 p-1 shadow-xl backdrop-blur-md [@media(hover:hover)]:group-hover/anchor:block">
                          <img
                            src={toPrivateThumbUrl(char.anchorUrl)}
                            alt={`${char.name} 设定图`}
                            loading="lazy"
                            decoding="async"
                            className="aspect-video w-full rounded-lg bg-white object-contain dark:bg-[#1E1D1A]"
                          />
                        </div>
                      </div>
                    ) : null}

                    <span className="absolute top-2.5 right-2.5 rounded-full bg-black/72 px-2.5 py-0.5 font-mono text-xs font-medium text-white backdrop-blur-xs">
                      {char.itemCount} 张
                    </span>

                    {/* 多造型胶片缩略预览条 */}
                    {extraThumbs.length > 0 && (
                      <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5 flex items-center gap-1.5 rounded-xl bg-black/58 p-1.5 backdrop-blur-md">
                        {extraThumbs.map((thumb) => (
                          <div
                            key={thumb.id}
                            className="size-10 shrink-0 overflow-hidden rounded-lg border border-white/25 bg-black/40"
                          >
                            <img
                              src={toPrivateThumbUrl(thumb.imageUrl)}
                              alt={thumb.title || char.name}
                              loading="lazy"
                              decoding="async"
                              className={cn(
                                'size-full',
                                thumb.kind === 'sheet'
                                  ? 'bg-white object-contain dark:bg-[#1E1D1A]'
                                  : 'object-cover object-top'
                              )}
                            />
                          </div>
                        ))}
                        {remainingCount > 0 && (
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/10 font-mono text-xs font-semibold text-white">
                            +{remainingCount}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="px-3.5 py-3">
                    <h2 className="truncate text-base font-bold tracking-tight text-foreground">
                      {char.name}
                    </h2>
                  </div>
                </div>

                {/* 底栏：常规态为去创作台 + 更多工具；选人合影态为席位勾选按钮（保持卡高零抖动） */}
                <div className="flex items-center gap-1.5 border-t border-border/75 bg-secondary/25 p-2">
                  {groupSelectMode ? (
                    <button
                      type="button"
                      onClick={() => handleToggleGroupSelectChar(char.id)}
                      className={cn(
                        'inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                        groupSeatLetter
                          ? 'border-[#E5A918]/75 bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                          : 'border-border/85 bg-card text-foreground hover:border-[#E5A918]/65'
                      )}
                    >
                      {groupSeatLetter ? (
                        <>
                          <CheckIcon className="size-3.5" />
                          <span>已选 · 席位 {groupSeatLetter}</span>
                        </>
                      ) : (
                        <span>点击勾选合拍</span>
                      )}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleGoStudioWithCast(char.id)}
                        className="inline-flex h-8.5 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-[#D9381E]/60 hover:text-[#D9381E]"
                      >
                        <SparklesIcon className="size-3.5 shrink-0 text-[#D9381E]" />
                        <span>去创作台</span>
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`更多工具：${char.name}`}
                            className="inline-flex size-8.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card text-muted-foreground transition-colors hover:border-[#E5A918]/70 hover:text-foreground"
                          >
                            <MoreHorizontalIcon className="size-4" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-40 rounded-2xl p-1.5">
                          <DropdownMenuItem asChild className="cursor-pointer rounded-xl px-2.5 py-2">
                            <Link
                              to="/character-sheet"
                              search={{ characterId: char.id, source: char.coverUrl }}
                              className="flex items-center gap-2 text-xs font-medium"
                            >
                              <UsersIcon className="size-3.5 text-[#19857B]" />
                              <span>{char.hasSheetAnchor ? '重做设定图' : '制作设定图'}</span>
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => handleOpenTryOnPicker(char)}
                            className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium"
                          >
                            <ShirtIcon className="size-3.5 text-[#19857B]" />
                            <span>换装</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild className="cursor-pointer rounded-xl px-2.5 py-2">
                            <Link
                              to="/stickers"
                              search={{ characterId: char.id, source: char.anchorUrl || char.coverUrl }}
                              className="flex items-center gap-2 text-xs font-medium"
                            >
                              <SmileIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                              <span>表情包</span>
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild className="cursor-pointer rounded-xl px-2.5 py-2">
                            <Link
                              to="/group-shot"
                              search={{ characterId: char.id, source: char.anchorUrl || char.coverUrl }}
                              className="flex items-center gap-2 text-xs font-medium"
                            >
                              <UsersRoundIcon className="size-3.5 text-[#D9381E]" />
                              <span>多人合影</span>
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() => setPendingDeleteChar(char)}
                            className="flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium text-destructive focus:text-destructive"
                          >
                            <Trash2Icon className="size-3.5" />
                            <span>删除演员卡</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* 双栏演员详情弹窗（URL ?id= 深链同步；严禁传 relative 覆盖 fixed 居中定位） */}
      <Dialog
        open={Boolean(selectedCharId && activeChar)}
        onOpenChange={(next) => {
          if (!next) {
            openCharacterDetail(null)
            setEditingName(false)
            setEditingItemId(null)
            setDetailDragging(false)
            setPendingRemoveItem(null)
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          aria-describedby={undefined}
          onDragOver={(e) => {
            if (!e.dataTransfer?.types?.includes('Files')) return
            e.preventDefault()
            if (!detailDragging) setDetailDragging(true)
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
            setDetailDragging(false)
          }}
          onDrop={handleDetailDrop}
          className={cn(
            'flex h-[min(780px,90dvh)] max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-5xl flex-col gap-0 overflow-hidden rounded-[24px] border-border/90 p-0 sm:max-w-5xl',
            detailDragging && 'ring-2 ring-[#E5A918]'
          )}
        >
          <DialogClose asChild>
            <button
              type="button"
              aria-label="关闭"
              className="absolute top-3.5 right-3.5 z-40 flex size-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background/85 text-foreground shadow-xs backdrop-blur-sm transition-[scale,background-color] duration-150 ease-[var(--ease-out)] hover:bg-background active:scale-95"
            >
              <XIcon className="size-4" />
            </button>
          </DialogClose>
          {detailDragging && activeChar && (
            <div className="pointer-events-none absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 rounded-[24px] bg-background/90 backdrop-blur-sm">
              <div className="flex size-12 items-center justify-center rounded-full border border-[#E5A918]/60 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]">
                <UploadIcon className="size-5" />
              </div>
              <p className="text-sm font-semibold text-foreground">
                松手添加到「{activeChar.name}」
              </p>
            </div>
          )}

          {activeChar && (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto md:grid md:grid-cols-[296px_minmax(0,1fr)] md:overflow-hidden">
              {/* 左栏：封面 + 名称 + 快捷入口（手机端顶部紧凑横排，桌面端左侧栏） */}
              <aside className="flex shrink-0 flex-col gap-3 border-b border-border/80 bg-secondary/25 p-4 md:gap-3.5 md:overflow-y-auto md:border-r md:border-b-0 md:p-5">
                <DialogHeader className="sr-only">
                  <DialogTitle>{activeChar.name}</DialogTitle>
                </DialogHeader>

                <div className="flex items-center gap-3.5 pr-9 md:flex-col md:items-stretch md:gap-3.5 md:pr-0">
                  <button
                    type="button"
                    onClick={() =>
                      setZoomItem({ url: activeChar.coverUrl, title: activeChar.name })
                    }
                    className={cn(
                      'group relative aspect-[3/4] w-20 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border border-border/80 shadow-xs md:w-full md:rounded-2xl',
                      activeCoverIsSheet
                        ? 'bg-[#F8F6F1] p-1.5 md:p-2 dark:bg-[#1E1D1A]'
                        : 'bg-muted'
                    )}
                  >
                    <img
                      src={toPrivateThumbUrl(activeChar.coverUrl)}
                      alt={activeChar.name}
                      className={cn(
                        'size-full',
                        activeCoverIsSheet ? 'object-contain' : 'object-cover object-top'
                      )}
                    />
                    <span className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100 md:right-2.5 md:bottom-2.5 md:size-8">
                      <ZoomInIcon className="size-3 md:size-4" />
                    </span>
                  </button>

                  <div className="min-w-0 flex-1 md:flex-none">
                    {editingName ? (
                      <form onSubmit={(e) => void handleSaveName(e)} className="space-y-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onFocus={(e) => e.currentTarget.select()}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault()
                              e.stopPropagation()
                              setEditingName(false)
                            }
                          }}
                          maxLength={32}
                          placeholder="演员名"
                          autoFocus
                          className="h-9 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus:border-[#E5A918] focus:outline-none sm:text-xs"
                        />
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="submit"
                            disabled={savingName || !sanitizeCharacterName(editName)}
                            className="h-8 flex-1 rounded-full text-xs font-semibold"
                          >
                            {savingName ? (
                              <LoaderCircleIcon className="size-3.5 animate-spin" />
                            ) : (
                              <CheckIcon className="size-3.5" />
                            )}
                            <span>保存</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => setEditingName(false)}
                            className="h-8 rounded-full px-3 text-xs"
                          >
                            取消
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="ed-display-serif truncate text-xl text-foreground md:text-2xl">
                          {activeChar.name}
                        </h2>
                        <button
                          type="button"
                          aria-label="修改演员名"
                          title="改名"
                          onClick={() => {
                            setEditName(activeChar.name)
                            setEditingName(true)
                          }}
                          className="inline-flex size-7.5 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground"
                        >
                          <PencilIcon className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* 快捷动作（设定图入口保留右栏顶部一处，下方补齐表情包与多人合影直达） */}
                <div className="space-y-2 border-t border-border/75 pt-3">
                  <button
                    type="button"
                    onClick={() => handleGoStudioWithCast(activeChar.id)}
                    className="skin-accent-btn inline-flex h-9.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 text-xs font-semibold"
                  >
                    <SparklesIcon className="size-3.5" />
                    <span>去创作台</span>
                  </button>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOpenTryOnPicker(activeChar)}
                      className="inline-flex h-8.5 cursor-pointer items-center justify-center gap-1 rounded-full border border-border/80 bg-card px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                    >
                      <ShirtIcon className="size-3.5 shrink-0 text-[#19857B]" />
                      <span>换装</span>
                    </button>
                    <Link
                      to="/stickers"
                      search={{
                        characterId: activeChar.id,
                        source: activeChar.anchorUrl || activeChar.coverUrl,
                      }}
                      className="inline-flex h-8.5 items-center justify-center gap-1 rounded-full border border-border/80 bg-card px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                    >
                      <SmileIcon className="size-3.5 shrink-0 text-[#855B00] dark:text-[#F5C443]" />
                      <span>表情包</span>
                    </Link>
                    <Link
                      to="/group-shot"
                      search={{
                        characterId: activeChar.id,
                        source: activeChar.anchorUrl || activeChar.coverUrl,
                      }}
                      className="inline-flex h-8.5 items-center justify-center gap-1 rounded-full border border-border/80 bg-card px-1.5 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:border-foreground/30 hover:bg-secondary"
                    >
                      <UsersRoundIcon className="size-3.5 shrink-0 text-[#D9381E]" />
                      <span>多人合影</span>
                    </Link>
                  </div>
                </div>

                <div className="md:mt-auto md:pt-2">
                  <button
                    type="button"
                    onClick={() => setPendingDeleteChar(activeChar)}
                    className="inline-flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-border/75 bg-transparent text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/45 hover:bg-destructive/5 hover:text-destructive"
                  >
                    <Trash2Icon className="size-3.5" />
                    <span>删除演员卡</span>
                  </button>
                </div>
              </aside>

              {/* 右栏：默认设定图 + 图片列表 */}
              <div className="flex flex-col bg-card md:min-h-0">
                <div className="flex flex-col gap-2.5 border-b border-border/80 px-4 py-3 md:flex-row md:flex-wrap md:items-center md:justify-between md:gap-2 md:px-5 md:py-3.5 md:pr-12">
                  <div className="no-scrollbar flex max-w-full min-w-0 items-center gap-1.5 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setKindFilter('all')}
                      className={cn(
                        'h-7.5 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                        effectiveKindFilter === 'all'
                          ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      )}
                    >
                      全部 {activeItems.length}
                    </button>
                    {CHARACTER_ITEM_KIND_OPTIONS.map((opt) => {
                      const count = activeItems.filter((it) => it.kind === opt.id).length
                      if (count === 0) return null
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setKindFilter(opt.id)}
                          className={cn(
                            'h-7.5 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                            effectiveKindFilter === opt.id
                              ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                              : 'border-border bg-card text-muted-foreground hover:text-foreground'
                          )}
                        >
                          {opt.label} {count}
                        </button>
                      )
                    })}
                    {actorWorks.length > 0 && (
                      <>
                        <span
                          aria-hidden="true"
                          className="mx-0.5 h-4 w-px shrink-0 bg-border/80"
                        />
                        <button
                          type="button"
                          onClick={() => setKindFilter('appearances')}
                          className={cn(
                            'h-7.5 shrink-0 cursor-pointer rounded-full border px-3 text-xs font-medium transition-colors',
                            effectiveKindFilter === 'appearances'
                              ? 'border-[#19857B] bg-[#19857B]/15 text-[#116E65] dark:text-[#5EEAD4]'
                              : 'border-border bg-card text-muted-foreground hover:text-foreground'
                          )}
                        >
                          参演作品 {actorWorks.length}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={uploadingImage}
                      onClick={() => multiItemUploadRef.current?.click()}
                      title={`上传本地图片（也支持拖入或 ${formatShortcut('V')} 粘贴）`}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-semibold text-foreground hover:border-[#E5A918]/75 disabled:opacity-50"
                    >
                      {uploadingImage ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <UploadIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      )}
                      <span>上传图片</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTryOnChar(null)
                        setPickerTab('works')
                        setPickerOpen(true)
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-semibold text-foreground hover:border-[#E5A918]/75"
                    >
                      <ImagePlusIcon className="size-3.5 text-[#19857B]" />
                      <span>从站内添加</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-4 p-4 md:min-h-0 md:flex-1 md:overflow-y-auto md:p-5">
                  {/* 默认参考横幅：清晰区分「设定图（默认参考）」与普通「默认参考图」 */}
                  {activeChar.hasSheetAnchor ? (
                    <div className="flex items-center gap-3 rounded-2xl border border-[#19857B]/35 bg-[#19857B]/[0.06] p-3 sm:gap-3.5">
                      <button
                        type="button"
                        onClick={() =>
                          setZoomItem({
                            url: activeChar.anchorUrl,
                            title: `${activeChar.name} · 设定图`,
                          })
                        }
                        className="group relative aspect-video w-28 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border border-border/80 bg-white sm:w-36 dark:bg-[#1E1D1A]"
                      >
                        <img
                          src={toPrivateThumbUrl(activeChar.anchorUrl)}
                          alt={`${activeChar.name} 设定图`}
                          className="size-full object-contain"
                        />
                        <span className="absolute right-1.5 bottom-1.5 flex size-6 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <ZoomInIcon className="size-3" />
                        </span>
                      </button>
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#19857B]/15 px-2.5 py-0.5 text-xs font-semibold text-[#116E65] dark:text-[#5EEAD4]">
                          <AnchorIcon className="size-3" />
                          <span>设定图（默认参考）</span>
                        </span>
                        <Link
                          to="/character-sheet"
                          search={{ characterId: activeChar.id, source: activeChar.coverUrl }}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border/85 bg-card px-3 text-xs font-semibold text-foreground hover:border-[#19857B]/65 hover:text-[#116E65] dark:hover:text-[#5EEAD4]"
                        >
                          <UsersIcon className="size-3.5 text-[#19857B]" />
                          <span>重做设定图</span>
                        </Link>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-3 rounded-2xl border border-dashed border-[#E5A918]/55 bg-[#E5A918]/[0.06] p-3 sm:gap-3.5">
                      <button
                        type="button"
                        onClick={() =>
                          setZoomItem({
                            url: activeChar.anchorUrl || activeChar.coverUrl,
                            title: `${activeChar.name} · 默认参考图`,
                          })
                        }
                        className="group relative aspect-[3/4] w-12 shrink-0 cursor-zoom-in overflow-hidden rounded-xl border border-border/80 bg-muted"
                      >
                        <img
                          src={toPrivateThumbUrl(activeChar.anchorUrl || activeChar.coverUrl)}
                          alt={`${activeChar.name} 默认参考图`}
                          className="size-full object-cover object-top"
                        />
                        <span className="absolute right-1 bottom-1 flex size-5 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <ZoomInIcon className="size-2.5" />
                        </span>
                      </button>
                      <div className="flex min-w-0 flex-1 flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#E5A918]/18 px-2.5 py-0.5 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                            <AnchorIcon className="size-3" />
                            <span>默认参考图 · {KIND_LABEL[activeChar.anchorKind]}</span>
                          </span>
                          <span className="text-xs text-muted-foreground">暂无设定图</span>
                        </div>
                        <Link
                          to="/character-sheet"
                          search={{ characterId: activeChar.id, source: activeChar.coverUrl }}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-[#19857B]/55 bg-[#19857B]/12 px-3.5 text-xs font-semibold text-[#116E65] hover:bg-[#19857B]/20 dark:text-[#5EEAD4]"
                        >
                          <UsersIcon className="size-3.5" />
                          <span>制作设定图</span>
                        </Link>
                      </div>
                    </div>
                  )}

                  {effectiveKindFilter === 'appearances' ? (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {actorWorks.map((work) => {
                        const workUrl = work.imageUrl!
                        const archived = archivedItemUrls.has(workUrl)
                        const archiving = Boolean(archivingWorkIds[work.id])
                        return (
                          <div
                            key={work.id}
                            className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/80 bg-card transition-colors hover:border-foreground/30"
                          >
                            <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
                              <button
                                type="button"
                                aria-label={`查看大图：${work.recipeSummary || activeChar.name}`}
                                onClick={() =>
                                  setZoomItem({
                                    url: workUrl,
                                    title: work.recipeSummary || `${activeChar.name} · 参演作品`,
                                  })
                                }
                                className="block size-full cursor-zoom-in text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                              >
                                <img
                                  src={toPrivateThumbUrl(workUrl)}
                                  alt={work.recipeSummary || activeChar.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.03]"
                                />
                              </button>
                              {archived && (
                                <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-[#116E65] px-2 py-0.5 text-xs font-semibold text-white shadow-xs">
                                  已收录
                                </span>
                              )}
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-black/62 text-white opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                              >
                                <ZoomInIcon className="size-3.5" />
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
                              {archived ? (
                                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#116E65] dark:text-[#5EEAD4]">
                                  <CheckIcon className="size-3.5" />
                                  <span>已收入演员卡</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  disabled={archiving}
                                  onClick={() => void handleArchiveAppearanceWork(work)}
                                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-foreground hover:text-[#D9381E] disabled:opacity-50"
                                >
                                  {archiving ? (
                                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                                  ) : (
                                    <PlusIcon className="size-3.5 text-[#D9381E]" />
                                  )}
                                  <span>收入演员卡</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : detailQuery.isLoading && activeItems.length === 0 ? (
                    <div className="flex h-52 items-center justify-center gap-2 text-xs text-muted-foreground">
                      <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                      <span>加载中…</span>
                    </div>
                  ) : filteredItems.length === 0 ? (
                    <div className="flex h-44 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                      <span>暂无图片，拖入本地图片或点右上角添加</span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {filteredItems.map((item) => {
                        const isCover = item.imageUrl === activeChar.coverUrl
                        const isAnchor =
                          item.id === activeChar.anchorItemId ||
                          (!activeChar.anchorItemId && item.imageUrl === activeChar.anchorUrl)
                        const isOnlyItem = activeItems.length <= 1
                        const isSheet = item.kind === 'sheet'
                        return (
                          <div
                            key={item.id}
                            className={cn(
                              'group relative flex flex-col overflow-hidden rounded-2xl border bg-card transition-colors',
                              isAnchor
                                ? 'border-[#19857B] ring-1 ring-[#19857B]/35'
                                : isCover
                                  ? 'border-[#E5A918] ring-1 ring-[#E5A918]/35'
                                  : 'border-border/80 hover:border-foreground/30'
                            )}
                          >
                            <div
                              className={cn(
                                'relative aspect-[3/4] w-full overflow-hidden',
                                isSheet ? 'bg-[#F8F6F1] p-1.5 dark:bg-[#1E1D1A]' : 'bg-muted'
                              )}
                            >
                              <button
                                type="button"
                                aria-label={`查看大图：${item.title || activeChar.name}`}
                                onClick={() =>
                                  setZoomItem({
                                    url: item.imageUrl,
                                    title: item.title || activeChar.name,
                                  })
                                }
                                className="block size-full cursor-zoom-in text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                              >
                                <img
                                  src={toPrivateThumbUrl(item.imageUrl)}
                                  alt={item.title || activeChar.name}
                                  loading="lazy"
                                  decoding="async"
                                  className={cn(
                                    'size-full transition-transform duration-200 group-hover:scale-[1.03]',
                                    isSheet ? 'object-contain' : 'object-cover object-top'
                                  )}
                                />
                              </button>
                              <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap items-center gap-1 pr-9">
                                {isAnchor && (
                                  <span className="rounded-full bg-[#116E65] px-2 py-0.5 text-xs font-semibold text-white shadow-xs">
                                    默认参考
                                  </span>
                                )}
                                {isCover && (
                                  <span className="rounded-full bg-[#E5A918] px-2 py-0.5 text-xs font-semibold text-[#171512] shadow-xs">
                                    封面
                                  </span>
                                )}
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <button
                                      type="button"
                                      aria-label="修改分类"
                                      className="pointer-events-auto inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-black/72 px-2 text-xs font-medium text-white backdrop-blur-xs transition-colors hover:bg-black/88 focus:outline-none"
                                    >
                                      <span>{KIND_LABEL[item.kind]}</span>
                                      <ChevronDownIcon className="size-3 opacity-80" />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="start"
                                    className="w-28 rounded-xl p-1"
                                  >
                                    {CHARACTER_ITEM_KIND_OPTIONS.map((opt) => (
                                      <DropdownMenuItem
                                        key={opt.id}
                                        onClick={() => void handleUpdateItemKind(item, opt.id)}
                                        className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium"
                                      >
                                        <span>{opt.label}</span>
                                        {item.kind === opt.id && (
                                          <CheckIcon className="size-3.5 text-[#19857B]" />
                                        )}
                                      </DropdownMenuItem>
                                    ))}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute top-2 right-2 flex size-7 items-center justify-center rounded-full bg-black/62 text-white opacity-100 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
                              >
                                <ZoomInIcon className="size-3.5" />
                              </span>
                            </div>

                            <div className="border-t border-border/60 px-2.5 pt-2">
                              {editingItemId === item.id ? (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault()
                                    void handleSaveItemTitle(item)
                                  }}
                                  className="flex items-center gap-1"
                                >
                                  <input
                                    type="text"
                                    value={editItemTitle}
                                    onChange={(e) => setEditItemTitle(e.target.value)}
                                    onFocus={(e) => e.currentTarget.select()}
                                    onBlur={() => {
                                      if (cancelItemEditRef.current) {
                                        cancelItemEditRef.current = false
                                        return
                                      }
                                      void handleSaveItemTitle(item)
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        cancelItemEditRef.current = true
                                        setEditingItemId(null)
                                      }
                                    }}
                                    maxLength={48}
                                    placeholder={KIND_LABEL[item.kind]}
                                    autoFocus
                                    className="h-6.5 min-w-0 flex-1 rounded-lg border border-[#E5A918]/70 bg-background px-2 text-base text-foreground focus:outline-none sm:text-xs"
                                  />
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  title="点击修改造型名，支持在创作台用 @演员名/造型名 引用"
                                  onClick={() => {
                                    setEditingItemId(item.id)
                                    setEditItemTitle(item.title || '')
                                  }}
                                  className="group/title flex h-6 w-full cursor-pointer items-center justify-between gap-1 rounded-md px-0.5 text-left text-xs font-medium text-foreground/90 transition-colors hover:text-foreground"
                                >
                                  <span className="truncate">
                                    {item.title || KIND_LABEL[item.kind]}
                                  </span>
                                  <PencilIcon className="size-3 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/title:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/title:opacity-100" />
                                </button>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-1.5">
                              <button
                                type="button"
                                onClick={() => handleGoStudioWithCast(activeChar.id, item.id)}
                                className="inline-flex min-w-0 cursor-pointer items-center gap-1 text-xs font-medium text-foreground hover:text-[#D9381E]"
                              >
                                <SparklesIcon className="size-3 shrink-0 text-[#D9381E]" />
                                <span className="truncate">用此图创作</span>
                              </button>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {!isAnchor && (
                                  <button
                                    type="button"
                                    aria-label="设为默认参考图"
                                    title="设为默认参考图"
                                    onClick={() => void handleSetAsAnchor(item)}
                                    className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1 before:content-[''] hover:bg-secondary hover:text-[#116E65] dark:hover:text-[#5EEAD4]"
                                  >
                                    <AnchorIcon className="size-3.5" />
                                  </button>
                                )}
                                {!isCover && (
                                  <button
                                    type="button"
                                    aria-label="设为封面"
                                    title="设为封面"
                                    onClick={() => void handleSetAsCover(item)}
                                    className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1 before:content-[''] hover:bg-secondary hover:text-[#855B00] dark:hover:text-[#F5C443]"
                                  >
                                    <StarIcon className="size-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={isOnlyItem}
                                  aria-label="移出该图片"
                                  title={
                                    isOnlyItem
                                      ? '至少保留 1 张图片，如需移除请删除整张演员卡'
                                      : '移出'
                                  }
                                  onClick={() => setPendingRemoveItem(item)}
                                  className="relative inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground before:absolute before:-inset-1 before:content-[''] hover:bg-secondary hover:text-destructive disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <Trash2Icon className="size-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 新建演员卡弹窗 */}
      {forgeMounted && (
        <Suspense fallback={null}>
          <CastForgeDialog
            open={forgeOpen}
            onOpenChange={handleForgeOpenChange}
            initialMode={forgeInitMode}
            initialProtoUrl={forgeProtoUrl}
            initialProtoR2Key={forgeProtoR2Key}
            initialProtoTitle={forgeProtoTitle}
            onCreated={(created) => {
              openCharacterDetail(created.id)
            }}
          />
        </Suspense>
      )}

      {/* 站内选图器（兼容「添加图片到演员卡」与「给 TA 换装」双场景） */}
      {pickerMounted && (
        <Suspense fallback={null}>
          <ReferenceSourcePickerDialog
            open={pickerOpen}
            activeTab={pickerTab}
            isLoggedIn={Boolean(user)}
            showCostumesTab={Boolean(tryOnChar)}
            preferVaultDimension={tryOnChar ? 'costume' : 'portrait'}
            title={tryOnChar ? `为 ${tryOnChar.name} 挑选服装` : '添加图片到演员卡'}
            onSelectLocalFile={(file) => {
              if (tryOnChar) {
                const target = tryOnChar
                void (async () => {
                  const uploaded = await uploadLocalImage(file)
                  if (uploaded) {
                    handleLaunchTryOn(target, uploaded.url, file.name.replace(/\.[^.]+$/, ''))
                  }
                })()
                return
              }
              void handleUploadFilesBatch([file])
            }}
            onTabChange={setPickerTab}
            onOpenChange={(next) => {
              setPickerOpen(next)
              if (!next) setTryOnChar(null)
            }}
            onSelectImage={(picked) => {
              if (tryOnChar) {
                handleLaunchTryOn(tryOnChar, picked.imageUrl, picked.title)
                return
              }
              const r2Key = picked.imageUrl.startsWith('/api/files/')
                ? picked.imageUrl.slice('/api/files/'.length)
                : null
              void handleAttachImageToActive({
                imageUrl: picked.imageUrl,
                r2Key,
                title: picked.title,
              })
            }}
            onRequestLogin={() => openAuthModal('login')}
          />
        </Suspense>
      )}

      <AlertDialog
        open={pendingDeleteChar !== null}
        onOpenChange={(next) => {
          if (!next && !deletingChar) setPendingDeleteChar(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除演员卡「{pendingDeleteChar?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              仅删除这张演员卡，不会删除我的作品或我的素材里的原图。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingChar}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingChar}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmDeleteChar()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deletingChar ? '删除中…' : '确认删除'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingRemoveItem !== null}
        onOpenChange={(next) => {
          if (!next && !removingItem) setPendingRemoveItem(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              确认从「{activeChar?.name ?? ''}」移出这张图片？
            </AlertDialogTitle>
            <AlertDialogDescription>
              仅从演员卡中移出「
              {pendingRemoveItem?.title ||
                (pendingRemoveItem ? KIND_LABEL[pendingRemoveItem.kind] : '')}
              」，不会删除我的作品或我的素材里的原图。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={removingItem}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={removingItem}
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmRemoveItem()
              }}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {removingItem ? '移出中…' : '确认移出'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ImageViewer
        open={zoomItem !== null}
        onOpenChange={(next) => {
          if (!next) setZoomItem(null)
        }}
        imageUrl={zoomItem?.url ?? ''}
        title={zoomItem?.title ?? '预览'}
      />
    </div>
  )
}
