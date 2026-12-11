import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ArrowRightIcon,
  AtSignIcon,
  BookmarkPlusIcon,
  CheckIcon,
  ChevronDownIcon,
  ContactRoundIcon,
  DicesIcon,
  DownloadIcon,
  ExpandIcon,
  EyeIcon,
  ImageIcon,
  ImagePlusIcon,
  ImagesIcon,
  InfoIcon,
  LanguagesIcon,
  LayersIcon,
  LoaderCircleIcon,
  Maximize2Icon,
  MoreHorizontalIcon,
  Paintbrush2Icon,
  PaletteIcon,
  RatioIcon,
  Share2Icon,
  SparklesIcon,
  Trash2Icon,
  TypeIcon,
  UploadIcon,
  Volume2Icon,
  VolumeXIcon,
  WandSparklesIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { CastMentionBar } from '@/components/cast/CastMentionBar'
import { CastMentionPopover } from '@/components/cast/CastMentionPopover'
import { addCharacterItemApi, createUserAssetApi } from '@/lib/apiClient'
import { invalidateUserAssetsQueries } from '@/lib/studioPromptChips'
import {
  detectActiveMention,
  filterMentionCandidates,
  insertActorMention,
  recordRecentActorUse,
  type ActiveMentionRange,
} from '@/lib/castMentions'
import { playInkStamp } from '@/lib/tactileFoley'
const ArtistStageSelector = lazy(() =>
  import('@/components/studio/ArtistSprite3D').then((m) => ({ default: m.ArtistStageSelector }))
)
import {
  StudioInlineInpaintCanvas,
  StudioInlineInpaintDock,
  StudioInlineInpaintToolbar,
  useStudioInlineInpaint,
} from '@/components/studio/StudioInlineInpaintStage'
const StudioInspirationDrawer = lazy(() =>
  import('@/components/studio/StudioInspirationDrawer').then((m) => ({
    default: m.StudioInspirationDrawer,
  }))
)
const SaveToCharacterDialog = lazy(() =>
  import('@/components/common/SaveToCharacterDialog').then((m) => ({
    default: m.SaveToCharacterDialog,
  }))
)

const STUDIO_STARTER_PROMPTS = [
  { label: '胶片人像', prompt: '午后逆光暖调胶片人像，窗边自然光影，35mm 浅景深，细腻皮肤质感' },
  { label: '赛博雨夜', prompt: '霓虹雨夜街头二次元少女，湿润地面倒影，机能风透明雨衣，电影级构图' },
  { label: '绘本角色', prompt: '温暖水彩绘本风格少女角色立绘，手持油灯站在林间小径，柔和光斑' },
] as const
import {
  StudioCameraAndCustomStyleRow,
  StudioUnifiedAssetRail,
} from '@/components/studio/StudioDirectorAndVaultBar'
import { StylePresetSelector } from '@/components/studio/StylePresetSelector'
import {
  DarkroomDotMatrixField,
  DarkroomExposureReveal,
  InteractiveRecipeFan,
} from '@/components/motion/TactileMotion'
import { TactileHoldButton } from '@/components/motion/SignatureBlocks'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import {
  getEstimatedOutputDimensions,
  STUDIO_ARTISTS,
  STUDIO_ASPECT_RATIOS,
  type StudioAspectRatio,
} from '@/lib/artists'
import { comparisonReferences } from '@/lib/comparisonReferences'
import { isContainCostumeSource } from '@/lib/costumeSources'
import { MOTION_EASE_OUT, MOTION_SPRING_CRISP } from '@/lib/motionTokens'
import { toast } from '@/lib/notifications'
import { downloadFileName, poseImagePath, poseThumbPath, referenceImageUrl, toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn, formatShortcut } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import { useTheme } from '@/components/theme/ThemeProvider'
import { getProfileModeCompatibility } from '../../../../shared/studio'
import type { ProviderPublicInfo } from '@/types/gallery'
import {
  StudioAspectResolutionControls,
  StudioGeneratePrimaryButton,
  StudioGeneratingAndFailedOverlay,
} from './StudioSharedParts'
import type { StudioLayoutProps } from './types'

type StudioTrayKey = 'assets' | 'brush' | 'style' | 'ratio' | null

export function ClassicStudioLayout({
  s,
  initialSlotsOpen = false,
}: {
  s: StudioLayoutProps
  initialSlotsOpen?: boolean
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const prefersReduced = useReducedMotion()
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const { activeCustomStyleCard, activeCameraCard } = useStudioShallow((st) => ({
    activeCustomStyleCard: st.activeCustomStyleCard,
    activeCameraCard: st.activeCameraCard,
  }))
  const { setActiveCustomStyleCard, setActiveCameraCard, applyRecipe, openAuthModal } = useStudioActions()
  const dockRef = useRef<HTMLDivElement | null>(null)
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null)
  const mentionBlurTimerRef = useRef<number | null>(null)
  const promptSyncTimerRef = useRef<number | null>(null)
  const isComposingRef = useRef(false)
  useEffect(() => {
    return () => {
      if (mentionBlurTimerRef.current !== null) {
        window.clearTimeout(mentionBlurTimerRef.current)
      }
      if (promptSyncTimerRef.current !== null) {
        window.clearTimeout(promptSyncTimerRef.current)
      }
    }
  }, [])
  const autoOpenedRemixIdRef = useRef<string | null>(null)
  const [inspirationDrawerOpen, setInspirationDrawerOpen] = useState(false)
  const [inspirationDrawerMounted, setInspirationDrawerMounted] = useState(false)
  if (inspirationDrawerOpen && !inspirationDrawerMounted) setInspirationDrawerMounted(true)
  const [hoveredRatio, setHoveredRatio] = useState<StudioAspectRatio | null>(null)
  const [localPrompt, setLocalPrompt] = useState(s.userPrompt)
  const [lastSyncedStorePrompt, setLastSyncedStorePrompt] = useState(s.userPrompt)
  if (s.userPrompt !== lastSyncedStorePrompt) {
    setLastSyncedStorePrompt(s.userPrompt)
    setLocalPrompt(s.userPrompt)
  }

  const flushPromptNow = (nextVal: string) => {
    if (promptSyncTimerRef.current !== null) {
      window.clearTimeout(promptSyncTimerRef.current)
      promptSyncTimerRef.current = null
    }
    setLastSyncedStorePrompt(nextVal)
    s.setUserPrompt(nextVal)
    if (!nextVal.trim() && s.sceneNote) {
      s.setSceneNote('')
    }
  }

  const schedulePromptSync = (prevVal: string, nextVal: string) => {
    setLocalPrompt(nextVal)
    const emptyFlipped = (prevVal.trim().length === 0) !== (nextVal.trim().length === 0)
    const hasAtChange = prevVal.includes('@') !== nextVal.includes('@') || nextVal.endsWith('@')
    if (emptyFlipped || hasAtChange) {
      flushPromptNow(nextVal)
      return
    }
    if (promptSyncTimerRef.current !== null) {
      window.clearTimeout(promptSyncTimerRef.current)
    }
    promptSyncTimerRef.current = window.setTimeout(() => {
      promptSyncTimerRef.current = null
      setLastSyncedStorePrompt(nextVal)
      s.setUserPrompt(nextVal)
    }, 160)
  }

  const localDisplayRatio =
    STUDIO_ASPECT_RATIOS.find((r) => r.id === (hoveredRatio ?? s.aspectRatio)) ??
    s.displayRatio
  const localDisplayRatioDims = hoveredRatio
    ? getEstimatedOutputDimensions(s.selectedProvider, localDisplayRatio.id, s.activeResolution)
    : s.displayRatioDims
  const [quickSavingCast, setQuickSavingCast] = useState(false)
  const [quickSavingVault, setQuickSavingVault] = useState(false)
  const [savedVaultPreviewUrl, setSavedVaultPreviewUrl] = useState<string | null>(null)
  const [savePreviewCharOpen, setSavePreviewCharOpen] = useState(false)
  const [activeMention, setActiveMention] = useState<ActiveMentionRange | null>(null)
  const [mentionIdx, setMentionIdx] = useState(0)
  const [mentionExpandedCharId, setMentionExpandedCharId] = useState<string | null>(null)
  const [openTray, setOpenTray] = useState<StudioTrayKey>(() =>
    initialSlotsOpen ? 'assets' : null
  )

  const mentionCandidates = useMemo(
    () => filterMentionCandidates(activeMention, s.userCharacters, mentionExpandedCharId),
    [activeMention, s.userCharacters, mentionExpandedCharId]
  )
  const mentionListLength =
    mentionCandidates.mode === 'looks'
      ? mentionCandidates.looks.length
      : mentionCandidates.actors.length
  const safeMentionIdx = mentionListLength > 0 ? Math.min(mentionIdx, mentionListLength - 1) : 0

  const syncMentionAtCursor = (text: string, cursor: number | null | undefined) => {
    if (!s.user || isComposingRef.current) {
      setActiveMention(null)
      return
    }
    const pos = typeof cursor === 'number' ? cursor : text.length
    const detected = detectActiveMention(text, pos)
    setActiveMention(detected)
    if (!detected) {
      setMentionExpandedCharId(null)
      setMentionIdx(0)
    } else if (detected.hasLookSlash) {
      setMentionIdx(0)
    }
  }

  const handleSelectMentionActor = (
    char: (typeof s.userCharacters)[number],
    lookItem?: (typeof char.previewItems)[number] | null
  ) => {
    const range = activeMention ?? { start: localPrompt.length, end: localPrompt.length }
    const { nextText, nextCursor } = insertActorMention(
      localPrompt,
      range,
      char.name,
      lookItem && lookItem.id !== char.anchorItemId ? lookItem.title || null : null
    )
    playBrassDialTick()
    recordRecentActorUse(char.id)
    if (lookItem) {
      s.setCastLookOverride(char.id, lookItem.id === char.anchorItemId ? null : lookItem.id)
    }
    setLocalPrompt(nextText)
    flushPromptNow(nextText)
    setActiveMention(null)
    setMentionExpandedCharId(null)
    setMentionIdx(0)
    window.requestAnimationFrame(() => {
      const el = promptInputRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const handleTriggerAtMentionButton = () => {
    if (!s.user) {
      openAuthModal('login')
      return
    }
    playBrassDialTick()
    setOpenTray(null)
    const el = promptInputRef.current
    const start = el?.selectionStart ?? localPrompt.length
    const end = el?.selectionEnd ?? localPrompt.length
    const before = localPrompt.slice(0, start)
    const after = localPrompt.slice(end)
    const needsSpace = before.length > 0 && !/[\s@]$/.test(before)
    const prefix = before.endsWith('@') ? '' : `${needsSpace ? ' ' : ''}@`
    const nextText = `${before}${prefix}${after}`
    const nextCursor = before.length + prefix.length
    if (prefix) {
      setLocalPrompt(nextText)
      flushPromptNow(nextText)
    }
    setMentionExpandedCharId(null)
    setMentionIdx(0)
    setActiveMention(detectActiveMention(nextText, nextCursor))
    window.requestAnimationFrame(() => {
      if (el) {
        el.focus()
        el.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const singleResultCast =
    s.previewResult?.snapshot?.castRefs?.length === 1
      ? s.previewResult.snapshot.castRefs[0]
      : null

  const handleQuickArchiveToSingleCast = async () => {
    if (!singleResultCast || !s.previewUrl || quickSavingCast) return
    setQuickSavingCast(true)
    try {
      const res = await addCharacterItemApi(singleResultCast.characterId, {
        kind: 'work',
        title: s.previewResult?.recipeSummary || `${singleResultCast.name} · 剧照`,
        imageUrl: s.previewUrl,
        sourceJobId: s.previewResult?.id ?? null,
      })
      playInkStamp()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({
          queryKey: ['user-character-detail', s.user?.id ?? null, singleResultCast.characterId],
        }),
      ])
      toast.success(
        res.alreadyExists
          ? `这张图已在 @${singleResultCast.name} 的演员卡中`
          : `已保存到 @${singleResultCast.name}`,
        {
          action: {
            label: '查看演员卡',
            onClick: () =>
              void navigate({ to: '/cast', search: { id: singleResultCast.characterId } }),
          },
        }
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存到演员卡失败，请稍后重试')
    } finally {
      setQuickSavingCast(false)
    }
  }
  const hasActiveStyle = Boolean(s.stylePreset !== 'none' || activeCustomStyleCard)
  const hasAnyStyleOrCamera = Boolean(hasActiveStyle || activeCameraCard)
  const previewHasRefs = Boolean(
    s.previewResult && comparisonReferences(s.previewResult).length > 0
  )
  const hasClearableContent = Boolean(
    s.userPrompt.trim().length > 0 || s.hasAnyRef || hasAnyStyleOrCamera || s.remixGallerySource
  )
  const activeStyleName = activeCustomStyleCard
    ? activeCustomStyleCard.title
    : s.stylePreset !== 'none'
      ? s.styleVisual.shortLabel
      : null
  const resolvedStyleChipLabel = activeStyleName
    ? activeStyleName
    : activeCameraCard
      ? activeCameraCard.title
      : '画风 · 镜头'
  const resolvedStyleChipTitle =
    activeStyleName && activeCameraCard
      ? `画风：${activeStyleName} · 镜头：${activeCameraCard.title}`
      : activeStyleName
        ? `画风：${activeStyleName}`
        : activeCameraCard
          ? `镜头：${activeCameraCard.title}`
          : '选择画风与镜头'

  const totalAssetsCount = s.coreCount + s.extraImages.length
  const activeBrushName = s.activeProfile?.displayName || '选择画笔'
  const activeBrushColor = s.activeBrushPalette?.hex || '#E5A918'
  const selectedPainterAway = s.awayProviderIds.includes(s.selectedProvider)
  // 前台生图/排队已有正中央大舞台展示进度与计时，右上角仅在失败或成图完成时出现，避免多处重复堆叠
  const showStatusPill =
    !s.showForegroundQueued &&
    !s.showGeneratingState &&
    (Boolean(s.generationError) || Boolean(s.previewUrl))
  // 左上角「我的作品」仅在存在后台任务时才提示运行中，前台正在画的那张不再重复转圈
  const backgroundActiveJobsCount = Math.max(
    0,
    s.activeJobsCount - (s.showGeneratingState ? 1 : 0)
  )

  const MAX_VISIBLE_EXTRA_REFS = 3
  // 生成或交付动画期间真正收起参数浮层，避免生图结束后旧抽屉又自动弹回
  const isBusyStage = s.showGeneratingState || s.showDeliveryScene
  const effectiveTray: StudioTrayKey = isBusyStage
    ? null
    : s.inpaintMode && openTray !== 'brush' && openTray !== 'ratio'
      ? null
      : openTray

  const inpaint = useStudioInlineInpaint(s.inpaintMode, s.previewUrl || null)
  const pinInputRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const handleExitInpaint = () => {
    setOpenTray(null)
    s.closeLocalInpaint()
  }

  const handleSubmitInlineInpaint = async () => {
    const payload = await inpaint.buildAndUploadPayload({
      isAuthenticated: Boolean(s.user),
      onRequireAuth: () => s.openAuthModal('login'),
      onBeforeUpload: s.checkLocalEditReady,
    })
    if (!payload) return
    setOpenTray(null)
    s.handleLocalEditSubmit(payload)
  }

  const handleInpaintKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (!s.inpaintMode) return
    if (e.key === 'Escape') {
      if (
        document.querySelector(
          '[role="dialog"], [data-slot="select-content"], [role="listbox"], [role="menu"]'
        )
      ) {
        return
      }
      if (effectiveTray) {
        setOpenTray(null)
        return
      }
      e.preventDefault()
      handleExitInpaint()
      return
    }
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const activeEl = document.activeElement as HTMLElement | null
    const inField = Boolean(
      activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.isContentEditable)
    )
    if (inField) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      if (inpaint.canUndo) {
        e.preventDefault()
        playBrassDialTick()
        inpaint.undo()
      }
      return
    }
    if (e.key === '[' && inpaint.tool !== 'pin' && inpaint.tool !== 'arrow') {
      e.preventDefault()
      inpaint.setBrushSize((sz) => Math.max(12, sz - 8))
    } else if (e.key === ']' && inpaint.tool !== 'pin' && inpaint.tool !== 'arrow') {
      e.preventDefault()
      inpaint.setBrushSize((sz) => Math.min(96, sz + 8))
    }
  })

  useEffect(() => {
    if (!s.inpaintMode) return
    const onKeyDown = (e: KeyboardEvent) => handleInpaintKeyDown(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [s.inpaintMode])

  useEffect(() => {
    if (isBusyStage) {
      setOpenTray(null)
    }
  }, [isBusyStage])

  useEffect(() => {
    if (initialSlotsOpen) {
      setOpenTray('assets')
    }
  }, [initialSlotsOpen])

  // 从灵感画廊选择「换我的图做同款」时自动展开参考托盘，方便立即传图
  useEffect(() => {
    const src = s.remixGallerySource
    if (
      src?.mode === 'redraw_own' &&
      s.extraImages.length === 0 &&
      autoOpenedRemixIdRef.current !== src.itemId
    ) {
      autoOpenedRemixIdRef.current = src.itemId
      setOpenTray('assets')
    }
  }, [s.remixGallerySource, s.extraImages.length])

  // 点击浮层外或按 Escape 丝滑收起参数抽屉（若上方开着弹窗/下拉框，先让顶层浮层处理）
  useEffect(() => {
    if (!openTray) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (
        document.querySelector(
          '[role="dialog"], [data-slot="select-content"], [role="listbox"], [role="menu"]'
        )
      ) {
        return
      }
      setOpenTray(null)
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('[data-studio-tray]') ||
        target.closest('[data-radix-popper-content-wrapper]') ||
        target.closest('[data-slot="select-content"]') ||
        target.closest('[role="listbox"]') ||
        target.closest('[role="menu"]') ||
        target.closest('[role="dialog"]')
      ) {
        return
      }
      if (dockRef.current && !dockRef.current.contains(target)) {
        setOpenTray(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [openTray])

  // 键盘 ← / → 丝滑翻阅胶片历史成片（焦点不在输入框/抽屉/弹窗内时生效）
  const handleHistoryArrowKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (openTray !== null || inspirationDrawerOpen || s.showGeneratingState || s.inpaintMode) return
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    const activeEl = document.activeElement as HTMLElement | null
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' ||
        activeEl.tagName === 'TEXTAREA' ||
        activeEl.isContentEditable ||
        activeEl.closest('[role="dialog"]') ||
        activeEl.closest('[data-radix-popper-content-wrapper]'))
    ) {
      return
    }
    const idx = s.recentHistory.findIndex((h) => h.imageUrl === s.previewUrl)
    if (idx === -1) return
    const nextIdx =
      e.key === 'ArrowRight'
        ? (idx + 1) % s.recentHistory.length
        : (idx - 1 + s.recentHistory.length) % s.recentHistory.length
    const nextItem = s.recentHistory[nextIdx]
    if (nextItem) {
      e.preventDefault()
      playBrassDialTick()
      s.selectHistoryPreview(nextItem)
    }
  })

  const hasMultipleRecent = s.recentHistory.length > 1
  useEffect(() => {
    if (!hasMultipleRecent) return
    const onKeyDown = (e: KeyboardEvent) => handleHistoryArrowKey(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasMultipleRecent])

  // 全局 Cmd/Ctrl + Enter 快捷键发起生成（无弹窗且非局部重绘态时生效，兑现底部快捷提示）
  const handleGlobalGenerateShortcut = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return
    if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
    if (s.inpaintMode || inspirationDrawerOpen || savePreviewCharOpen) return
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
    if (!s.hydrated || s.showGeneratingState || s.uploadingSlot !== null) return
    e.preventDefault()
    if (localPrompt !== lastSyncedStorePrompt) {
      flushPromptNow(localPrompt)
    }
    s.handleGenerate({ promptOverride: localPrompt })
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => handleGlobalGenerateShortcut(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const toggleTray = (key: Exclude<StudioTrayKey, null>) => {
    playMechanicalSwitch(openTray === key ? 0.92 : 1.05)
    setOpenTray((prev) => (prev === key ? null : key))
  }

  // 指令坞内联已选参考缩略图列表（无需点开抽屉也能一眼看到当前载入的参考）
  const inlineRefThumbs: Array<{
    key: string
    label: string
    src: string
    fullSrc: string
    contain?: boolean
    accentClass: string
    onRemove: () => void
  }> = []

  if (s.recipe.pose) {
    inlineRefThumbs.push({
      key: `inline-pose-${s.recipe.pose.id}`,
      label: s.recipe.pose.useDepth ? '姿势 · 深度' : '姿势',
      src: referenceImageUrl(poseThumbPath(s.recipe.pose)),
      fullSrc: referenceImageUrl(poseImagePath(s.recipe.pose)),
      contain: true,
      accentClass: 'border-[#D9381E]/60',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setPose(null)
      },
    })
  }
  if (s.recipe.costume) {
    inlineRefThumbs.push({
      key: `inline-costume-${s.recipe.costume.id}`,
      label: '服装',
      src: referenceImageUrl(s.recipe.costume.缩略图),
      fullSrc: referenceImageUrl(
        s.recipe.costume.预览图 || s.recipe.costume.原图 || s.recipe.costume.缩略图
      ),
      contain: isContainCostumeSource(s.recipe.costume.source),
      accentClass: 'border-[#19857B]/65',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setCostume(null)
      },
    })
  }
  if (s.recipe.portrait) {
    inlineRefThumbs.push({
      key: `inline-portrait-${s.recipe.portrait.id}`,
      label: '人像',
      src: referenceImageUrl(s.recipe.portrait.缩略图),
      fullSrc: referenceImageUrl(s.recipe.portrait.原图 || s.recipe.portrait.缩略图),
      accentClass: 'border-[#E5A918]/65',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.setPortrait(null)
      },
    })
  }
  for (const [idx, extra] of s.extraImages.slice(0, MAX_VISIBLE_EXTRA_REFS).entries()) {
    const extraUrl = referenceImageUrl(extra.url)
    const rawName = extra.name || '参考图'
    inlineRefThumbs.push({
      key: `inline-extra-${extra.id}`,
      label: s.extraImages.length > 1 ? `图${idx + 1} ${rawName}` : rawName,
      src: extraUrl,
      fullSrc: extraUrl,
      accentClass: 'border-border',
      onRemove: () => {
        playMechanicalSwitch(0.84)
        s.removeExtraImage(extra.id)
      },
    })
  }

  const handleClearCanvasAll = () => {
    const snapshot = {
      userPrompt: s.userPrompt,
      sceneNote: s.sceneNote,
      remixGallerySource: s.remixGallerySource,
      stylePreset: s.stylePreset,
      activeCustomStyleCard,
      activeCameraCard,
      castLookOverrides: Object.fromEntries(
        s.mentionedCast.map((m) => [m.character.id, m.isDefaultAnchor ? null : m.itemId])
      ) as Record<string, string | null>,
      recipe: {
        portrait: s.recipe.portrait ?? null,
        costume: s.recipe.costume ?? null,
        pose: s.recipe.pose ?? null,
        extraImages: [...(s.recipe.extraImages || [])],
      },
    }
    s.setUserPrompt('')
    s.setSceneNote('')
    s.setRemixGallerySource(null)
    s.setStylePreset('none')
    setActiveCustomStyleCard(null)
    setActiveCameraCard(null)
    s.clearCastLookOverrides()
    setActiveMention(null)
    if (s.hasAnyRef) {
      applyRecipe({ portrait: null, costume: null, pose: null, extraImages: [] })
    }
    toast.info('已清空当前创作台输入与参考', {
      duration: 4500,
      action: {
        label: '撤销',
        onClick: () => {
          s.setUserPrompt(snapshot.userPrompt)
          s.setSceneNote(snapshot.sceneNote)
          s.setRemixGallerySource(snapshot.remixGallerySource)
          s.setStylePreset(snapshot.stylePreset)
          setActiveCustomStyleCard(snapshot.activeCustomStyleCard)
          setActiveCameraCard(snapshot.activeCameraCard)
          for (const [charId, itemId] of Object.entries(snapshot.castLookOverrides)) {
            s.setCastLookOverride(charId, itemId)
          }
          applyRecipe(snapshot.recipe)
        },
      },
    })
  }

  const renderCanvasStyleCard = (sizeClass: string) => (
    <motion.button
      type="button"
      whileHover={prefersReduced ? undefined : { scale: 1.05, y: -4 }}
      whileTap={prefersReduced ? undefined : { scale: 0.97 }}
      transition={MOTION_SPRING_CRISP}
      onClick={() => s.openStylePicker('all')}
      aria-label={
        activeCustomStyleCard
          ? `更换画风（当前：${activeCustomStyleCard.title}）`
          : s.stylePreset !== 'none'
            ? `更换画风（当前：${s.viewfinderStyleLabel}）`
            : '当前未指定画风，点击打开画风图鉴选用画风'
      }
      className={cn(
        'group relative flex shrink-0 cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl transition-colors',
        sizeClass,
        s.stylePreset !== 'none' || activeCustomStyleCard
          ? 'border-2 border-[#E5A918]/80 bg-card shadow-xl'
          : 'border border-dashed border-foreground/25 bg-card/65 hover:border-[#E5A918]/70 dark:bg-white/[0.05]'
      )}
    >
      {activeCustomStyleCard ? (
        activeCustomStyleCard.previewUrl ? (
          <>
            <img
              src={activeCustomStyleCard.previewUrl}
              alt={activeCustomStyleCard.title}
              className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
            />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2 pt-5 pb-2 text-center">
              <span className="block truncate text-xs font-bold text-[#F5C443]">
                {activeCustomStyleCard.title}
              </span>
            </div>
          </>
        ) : activeCustomStyleCard.palette.length > 0 ? (
          <>
            <div className="flex size-full flex-col">
              {activeCustomStyleCard.palette.map((hex, i) => (
                <span key={`${hex}_${i}`} style={{ backgroundColor: hex }} className="flex-1" />
              ))}
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pt-5 pb-2 text-center">
              <span className="block truncate text-xs font-bold text-[#F5C443]">
                {activeCustomStyleCard.title}
              </span>
            </div>
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
            <WandSparklesIcon className="size-5 text-[#855B00] dark:text-[#F5C443]" />
            <span className="line-clamp-2 text-xs font-bold text-foreground">
              {activeCustomStyleCard.title}
            </span>
          </div>
        )
      ) : s.stylePreset !== 'none' && s.styleVisual.preview ? (
        <>
          <img
            src={s.styleVisual.preview}
            alt={s.viewfinderStyleLabel}
            className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105"
          />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-2 pt-5 pb-2 text-center">
            <span className="block truncate text-xs font-bold text-[#F5C443]">
              {s.styleVisual.shortLabel}
            </span>
          </div>
        </>
      ) : s.stylePreset !== 'none' ? (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
          <WandSparklesIcon className="size-5 text-[#855B00] dark:text-[#F5C443]" />
          <span className="text-xs font-bold text-foreground">{s.styleVisual.shortLabel}</span>
        </div>
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center">
          <LayersIcon className="size-5 text-muted-foreground transition-colors group-hover:text-[#855B00] dark:group-hover:text-[#F5C443]" />
          <span className="text-xs font-semibold text-foreground">无预设画风</span>
          <span className="text-xs text-muted-foreground">点此挑选</span>
        </div>
      )}
    </motion.button>
  )

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-background text-foreground dark:bg-[#121110] dark:text-[#F6F4F0]">
      {/* ====================================================================
       * 1. 全屏温润影棚创作台（日间暖光画室 / 夜间暖炭灰影棚，抽屉悬浮其上绝不挤压成品图）
       * ==================================================================== */}
      <div
        className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(72% 58% at 50% 34%, rgba(255,235,194,0.13) 0%, rgba(229,169,24,0.05) 44%, transparent 76%)'
            : 'radial-gradient(74% 58% at 50% 30%, rgba(255,255,255,0.82) 0%, rgba(229,169,24,0.07) 48%, transparent 78%)',
        }}
      >
        {/* 暖金箔点阵呼吸场（待小精灵落位舞台后再淡入，避免点击瞬间分配全屏高分画布拖慢起飞首帧） */}
        <DarkroomDotMatrixField
          active={(s.showGeneratingState && !s.isEnteringMonitor) || s.showForegroundQueued}
          mode={s.showForegroundQueued ? 'ripple' : 'warp'}
        />

        {/* 全屏拖入图片时的投片吸附反馈层 */}
        <AnimatePresence>
          {s.isDragging && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-none absolute inset-4 z-50 flex flex-col items-center justify-center gap-3 rounded-[26px] border-2 border-dashed border-[#E5A918]/85 bg-background/86 backdrop-blur-md"
            >
              <div className="flex size-16 items-center justify-center rounded-full border border-[#E5A918]/55 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]">
                <UploadIcon className="size-7" />
              </div>
              <div className="text-base font-bold text-foreground">松手即载入参考图</div>
              <div className="text-xs text-muted-foreground">自动接入当前画室，支持多图叠加与自由转绘</div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 顶部极简单行悬浮 HUD：左标题与操作按钮，右状态与静音，边缘与顶栏 1420px 基准线严格对齐 */}
        <div className="pointer-events-none absolute inset-x-0 top-3 z-20 px-3 sm:top-4 sm:px-5 lg:px-7">
          <div className="mx-auto flex w-full max-w-[1420px] flex-wrap items-center justify-between gap-2">
          <div className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-1.5">
            <h1 className="ed-display-serif shrink-0 pr-1 text-lg leading-none text-foreground sm:text-xl">
              创作台
            </h1>

            {(s.historyTotal > 0 || s.history.length > 0 || backgroundActiveJobsCount > 0) && (
              <button
                type="button"
                onClick={s.openGalleryModal}
                className={cn(
                  'atelier-glass inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                  backgroundActiveJobsCount > 0
                    ? 'border-[#E5A918]/60 text-[#855B00] dark:text-[#F5C443]'
                    : 'text-foreground hover:border-foreground/30'
                )}
              >
                {backgroundActiveJobsCount > 0 ? (
                  <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                ) : (
                  <ImageIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                )}
                <span className="hidden sm:inline">我的作品</span>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {s.historyTotal || s.history.length}
                </span>
                {backgroundActiveJobsCount > 0 && (
                  <span className="rounded-full bg-[#E5A918]/20 px-1.5 py-0.5 text-xs font-bold leading-none text-[#855B00] dark:text-[#F5C443]">
                    {backgroundActiveJobsCount} 后台
                  </span>
                )}
              </button>
            )}

            {!s.showGeneratingState && !s.showDeliveryScene && !s.showFailedStage && s.previewUrl && s.inpaintMode ? (
              <StudioInlineInpaintToolbar inpaint={inpaint} onExit={handleExitInpaint} />
            ) : !s.showGeneratingState && !s.showDeliveryScene && !s.showFailedStage && s.previewUrl && (
              <motion.div
                initial={prefersReduced ? false : { opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: MOTION_EASE_OUT }}
                className="atelier-glass flex flex-wrap items-center gap-0.5 rounded-full px-1.5 py-1"
              >
                {s.previewResult && (
                  <>
                    <button
                      type="button"
                      onClick={() => s.setShareGalleryJob(s.previewResult!)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 text-xs font-semibold text-background transition-opacity hover:opacity-90 sm:px-3"
                    >
                      <Share2Icon className="size-3.5" />
                      <span className="hidden sm:inline">投稿画廊</span>
                    </button>
                    {previewHasRefs && (
                      <button
                        type="button"
                        title="对比参考与成片"
                        aria-label="对比参考"
                        onClick={() => s.setComparisonResult(s.previewResult!)}
                        className="hidden h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground md:inline-flex xl:px-2.5"
                      >
                        <EyeIcon className="size-3.5" />
                        <span className="hidden md:inline">对比参考</span>
                      </button>
                    )}
                    <button
                      type="button"
                      title="以这张成片作为参考图继续转绘"
                      aria-label="设为参考图"
                      onClick={() => s.handleUseImageAsExtraRef(s.previewResult!)}
                      className="hidden h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground md:inline-flex xl:px-2.5"
                    >
                      <ImagePlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                      <span className="hidden md:inline">设为参考</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => s.setDetailWorkItem(s.previewResult!)}
                      aria-label="查看作品详情"
                      title="作品详情"
                      className="hidden size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground sm:inline-flex"
                    >
                      <InfoIcon className="size-3.5" />
                    </button>
                  </>
                )}
                <div className="inline-flex h-7 items-center rounded-full bg-[#D9381E]/[0.08] dark:bg-[#FF7A63]/12">
                  <button
                    type="button"
                    aria-label="局部重绘"
                    title="原地局部重绘"
                    onClick={() => {
                      if (!s.user) {
                        toast.info('请先登录后使用局部重绘')
                        s.openAuthModal('login')
                        return
                      }
                      playBrassDialTick()
                      s.openLocalInpaintModal()
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-l-full pr-1.5 pl-2 text-xs font-semibold text-[#D9381E] transition-colors hover:bg-[#D9381E]/14 dark:text-[#FF7A63]"
                  >
                    <Paintbrush2Icon className="size-3.5" />
                    <span className="hidden sm:inline">局部重绘</span>
                  </button>
                  <span aria-hidden="true" className="h-3.5 w-px bg-[#D9381E]/25 dark:bg-[#FF7A63]/25" />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label="更多图片精修功能"
                        title="更多图片精修"
                        className="inline-flex h-7 w-6 cursor-pointer items-center justify-center rounded-r-full text-[#D9381E] transition-colors hover:bg-[#D9381E]/14 dark:text-[#FF7A63]"
                      >
                        <ChevronDownIcon className="size-3" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={8} className="w-40 rounded-2xl p-1.5">
                      <DropdownMenuItem
                        onSelect={() => {
                          if (!s.user) {
                            toast.info('请先登录后使用智能扩图')
                            s.openAuthModal('login')
                            return
                          }
                          void navigate({
                            to: '/inpaint',
                            search: { mode: 'expand', source: s.previewUrl },
                          })
                        }}
                        className="cursor-pointer rounded-xl text-xs font-medium"
                      >
                        <ExpandIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                        <span>智能扩图</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          if (!s.user) {
                            toast.info('请先登录后使用图内翻译')
                            s.openAuthModal('login')
                            return
                          }
                          void navigate({
                            to: '/inpaint',
                            search: { mode: 'translate', source: s.previewUrl },
                          })
                        }}
                        className="cursor-pointer rounded-xl text-xs font-medium"
                      >
                        <LanguagesIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        <span>图内翻译</span>
                      </DropdownMenuItem>
                      {s.previewResult?.resolution !== '8K' &&
                        s.providers.some(
                          (p) =>
                            p.enabled &&
                            p.configured &&
                            p.models.some(
                              (m) =>
                                m.enabled &&
                                m.configured &&
                                m.supportsImageToImage !== false &&
                                m.resolutions.some(
                                  (r) => r.resolution === '4K' || r.resolution === '8K'
                                )
                            )
                        ) && (
                          <DropdownMenuItem
                            onSelect={() => {
                              if (!s.user) {
                                toast.info('请先登录后使用高清超分')
                                s.openAuthModal('login')
                                return
                              }
                              void navigate({
                                to: '/inpaint',
                                search: { mode: 'upscale', source: s.previewUrl },
                              })
                            }}
                            className="cursor-pointer rounded-xl text-xs font-medium"
                          >
                            <Maximize2Icon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                            <span>高清超分</span>
                          </DropdownMenuItem>
                        )}
                      {s.providers.some(
                        (p) =>
                          p.enabled &&
                          p.configured &&
                          p.models.some(
                            (m) => m.enabled && m.configured && m.supportsLayeredSvg === true
                          )
                      ) && (
                        <DropdownMenuItem
                          onSelect={() => {
                            if (!s.user) {
                              toast.info('请先登录后使用活字排版')
                              s.openAuthModal('login')
                              return
                            }
                            void navigate({
                              to: '/inpaint',
                              search: { mode: 'svg', source: s.previewUrl },
                            })
                          }}
                          className="cursor-pointer rounded-xl text-xs font-medium"
                        >
                          <TypeIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                          <span>活字排版</span>
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <button
                  type="button"
                  aria-label="放大查看原图"
                  title="放大查看原图"
                  onClick={() => s.setZoomImageUrl(s.previewUrl)}
                  className="hidden size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground sm:inline-flex"
                >
                  <ZoomInIcon className="size-3.5" />
                </button>
                <a
                  href={s.previewUrl}
                  download={downloadFileName(
                    (s.previewResult?.recipeSummary || '').trim() || 'castdeck-work',
                    s.previewUrl
                  )}
                  aria-label="下载成品"
                  title="下载成品"
                  className="inline-flex size-7 items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <DownloadIcon className="size-3.5" />
                </a>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="更多作品操作"
                      title="更多操作"
                      className={cn(
                        'inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-xs font-medium text-foreground/85 transition-colors hover:bg-foreground/10 hover:text-foreground',
                        s.previewResult ? 'md:hidden' : 'sm:hidden'
                      )}
                    >
                      <MoreHorizontalIcon className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" sideOffset={8} className="w-40 rounded-2xl p-1.5">
                    {s.previewResult && (
                      <>
                        {previewHasRefs && (
                          <DropdownMenuItem
                            onSelect={() => s.setComparisonResult(s.previewResult!)}
                            className="cursor-pointer rounded-xl text-xs font-medium"
                          >
                            <EyeIcon className="size-3.5" />
                            <span>对比参考</span>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onSelect={() => s.handleUseImageAsExtraRef(s.previewResult!)}
                          className="cursor-pointer rounded-xl text-xs font-medium"
                        >
                          <ImagePlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                          <span>设为参考</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => s.setDetailWorkItem(s.previewResult!)}
                          className="cursor-pointer rounded-xl text-xs font-medium sm:hidden"
                        >
                          <InfoIcon className="size-3.5" />
                          <span>作品详情</span>
                        </DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuItem
                      onSelect={() => s.setZoomImageUrl(s.previewUrl)}
                      className="cursor-pointer rounded-xl text-xs font-medium sm:hidden"
                    >
                      <ZoomInIcon className="size-3.5" />
                      <span>放大查看原图</span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border/80" />
                <button
                  type="button"
                  aria-label="收起预览区"
                  title="收起预览区"
                  onClick={() => {
                    playBrassDialTick()
                    s.dismissPreview()
                  }}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              </motion.div>
            )}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center justify-end gap-1.5">
            {showStatusPill && (
              <span
                className={cn(
                  'atelier-glass inline-flex h-8 shrink-0 items-center gap-2 rounded-full px-3 text-xs font-semibold tabular-nums',
                  s.generationError
                    ? 'border-destructive/50 text-destructive'
                    : 'border-[#19857B]/45 text-[#116E65] dark:text-[#5EEAD4]'
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full',
                    s.generationError ? 'bg-destructive' : 'bg-[#19857B] dark:bg-[#2DD4BF]'
                  )}
                />
                <span>
                  {s.generationError ? (
                    '生成中断'
                  ) : (
                    <>
                      {s.previewResult?.resolution && (
                        <span className="font-mono">{s.previewResult.resolution} · </span>
                      )}
                      已完成
                    </>
                  )}
                </span>
              </span>
            )}

            <button
              type="button"
              aria-label={s.studioMuted ? '开启创作台交互音效' : '静音创作台交互音效'}
              title={s.studioMuted ? '开启音效' : '静音'}
              onClick={s.toggleStudioMute}
              className="atelier-glass flex size-8 cursor-pointer items-center justify-center rounded-full text-foreground transition-colors hover:border-foreground/30 dark:border-white/20 dark:bg-white/[0.08] dark:text-foreground/90 dark:hover:border-white/35 dark:hover:text-white"
            >
              {s.studioMuted ? <VolumeXIcon className="size-3.5 text-muted-foreground dark:text-foreground/75" /> : <Volume2Icon className="size-3.5" />}
            </button>
          </div>
          </div>
        </div>

        {/* 主展示区 + 胶片缩略带 + 参数浮层容器：自动占据指令坞上方的精确剩余高度，确保手机端抽屉永不顶出顶部导航栏 */}
        <div className="relative flex min-h-0 w-full flex-1 flex-col">
        {/* 主核心展示区域（高度恒定，不受抽屉开关挤压；小画家作画/交作业浮层绝对居中） */}
        <div className="relative flex min-h-0 w-full flex-1 items-center justify-center px-4 pt-24 pb-2 sm:px-8 sm:pt-16">
          {(s.showGeneratingState || s.showDeliveryScene || s.showFailedStage) && (
            <div className="pointer-events-none absolute inset-x-0 top-20 bottom-0 z-20 flex overflow-y-auto px-3 py-1.5 sm:top-14 sm:px-8 sm:py-2">
              <div className="pointer-events-auto my-auto flex w-full justify-center">
                <StudioGeneratingAndFailedOverlay s={s} surface={isDark ? 'darkroom' : 'default'} />
              </div>
            </div>
          )}

          {!s.showGeneratingState && !s.showFailedStage && s.previewUrl ? (
            s.inpaintMode ? (
              <StudioInlineInpaintCanvas
                imageUrl={s.previewUrl}
                inpaint={inpaint}
                onFocusPinInput={(pinId) => {
                  window.requestAnimationFrame(() => {
                    pinInputRefs.current[pinId]?.focus()
                  })
                }}
              />
            ) : (
            <div className="relative flex size-full max-w-[1160px] flex-col items-center gap-2">
              <div className="relative min-h-0 w-full flex-1">
                <div className="absolute inset-0">
                  <DarkroomExposureReveal
                    previewUrl={s.previewUrl}
                    hiddenForDelivery={s.showDeliveryScene}
                    skipIntro={s.skipResultIntro}
                    onImageReady={() => s.setResultImgLoadedUrl(s.previewUrl)}
                    onZoom={() => s.setZoomImageUrl(s.previewUrl)}
                    variant={isDark ? 'darkroom' : 'lookbook'}
                  />
                </div>
              </div>
              {!s.showDeliveryScene && s.previewResult && (
                <div className="atelier-glass z-10 flex max-w-full shrink-0 flex-wrap items-center justify-center gap-1 rounded-full px-2 py-1 shadow-xs">
                  {singleResultCast ? (
                    <button
                      type="button"
                      disabled={quickSavingCast}
                      onClick={() => void handleQuickArchiveToSingleCast()}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-50"
                    >
                      {quickSavingCast ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                      ) : (
                        <ContactRoundIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      )}
                      <span>存入 @{singleResultCast.name}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!s.user) {
                          toast.info('请先登录后再存为演员卡')
                          s.openAuthModal('login')
                          return
                        }
                        playBrassDialTick()
                        setSavePreviewCharOpen(true)
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <ContactRoundIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      <span>存为演员卡</span>
                    </button>
                  )}
                  <span aria-hidden="true" className="h-3.5 w-px bg-border/80" />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        disabled={quickSavingVault}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-foreground/10 hover:text-foreground disabled:opacity-60"
                      >
                        {quickSavingVault ? (
                          <LoaderCircleIcon className="size-3.5 animate-spin text-[#19857B]" />
                        ) : savedVaultPreviewUrl === s.previewUrl ? (
                          <CheckIcon className="size-3.5 text-[#19857B]" />
                        ) : (
                          <BookmarkPlusIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                        )}
                        <span>{savedVaultPreviewUrl === s.previewUrl ? '已存素材' : '存为素材'}</span>
                        <ChevronDownIcon className="size-3 opacity-60" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="center" side="top" sideOffset={8} className="w-36 rounded-2xl p-1.5">
                      {(
                        [
                          { id: 'portrait', label: '存为人像素材' },
                          { id: 'costume', label: '存为服装素材' },
                          { id: 'pose', label: '存为姿势素材' },
                          { id: 'scene', label: '存为场景素材' },
                        ] as const
                      ).map((dim) => (
                        <DropdownMenuItem
                          key={dim.id}
                          onSelect={async () => {
                            if (!s.user) {
                              toast.info('请先登录后再存为素材')
                              openAuthModal('login')
                              return
                            }
                            if (!s.previewUrl) return
                            setQuickSavingVault(true)
                            try {
                              const r2Key = s.previewUrl.startsWith('/api/files/')
                                ? s.previewUrl.slice('/api/files/'.length)
                                : undefined
                              await createUserAssetApi({
                                dimension: dim.id,
                                assetFormat: 'image',
                                subType: 'studio-work',
                                title: (s.previewResult?.recipeSummary || '创作台成图').slice(0, 36),
                                r2Key,
                                imageUrl: s.previewUrl,
                                tags: ['创作台'],
                                sourceJobId: s.previewResult?.id ?? null,
                              })
                              setSavedVaultPreviewUrl(s.previewUrl)
                              invalidateUserAssetsQueries(queryClient)
                              playInkStamp()
                              toast.success(`已${dim.label}`)
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : '存入素材失败')
                            } finally {
                              setQuickSavingVault(false)
                            }
                          }}
                          className="cursor-pointer rounded-xl text-xs font-medium"
                        >
                          <span>{dim.label}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
            )
          ) : !s.showGeneratingState && !s.showFailedStage ? (
            !s.hasAnyRef ? (
              <div className="relative flex w-full max-w-[520px] flex-col items-center gap-4 text-center">
                <div className="space-y-2">
                  <h2 className="ed-display-serif text-2xl text-foreground sm:text-[32px]">
                    写下画面，或拖入参考图
                  </h2>
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    {s.userPrompt.trim()
                      ? `「${s.userPrompt.trim()}」`
                      : '支持中英文描述、粘贴截图，或直接挑选参考素材'}
                  </p>
                </div>

                <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
                  {STUDIO_STARTER_PROMPTS.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => {
                        playBrassDialTick()
                        flushPromptNow(chip.prompt)
                        promptInputRef.current?.focus()
                      }}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/80 px-3 text-xs font-medium text-muted-foreground transition-colors hover:border-[#855B00]/50 hover:bg-card hover:text-foreground"
                    >
                      <SparklesIcon className="size-3 text-[#855B00] dark:text-[#F5C443]" />
                      <span>{chip.label}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={s.randomizingAll}
                    onClick={() => void s.handleRandom()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-3.5 text-xs font-medium text-muted-foreground transition-colors hover:border-[#C79326]/60 hover:bg-card hover:text-foreground disabled:opacity-50"
                  >
                    <DicesIcon className={cn('size-3.5 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                    <span>随机参考</span>
                  </button>
                </div>
                <p className="hidden text-xs text-muted-foreground/80 sm:block">
                  按 <kbd className="rounded border border-border/80 bg-card/80 px-1.5 py-0.5 font-mono text-xs">{formatShortcut('Enter')}</kbd> 快速开始生成
                </p>
              </div>
            ) : (
              <div className="relative flex w-full max-w-lg flex-col items-center gap-5 text-center">
                <div className="relative flex max-w-full items-center justify-center gap-3 sm:gap-6">
                  <div className="relative flex items-center">
                    {(() => {
                      const promptRefCards = [
                        ...s.mentionedCast.map((m) => {
                          const url = referenceImageUrl(m.imageUrl)
                          return {
                            key: `cast-${m.character.id}`,
                            label: `@${m.character.name}`,
                            subtitle: m.lookLabel || undefined,
                            imageUrl: url,
                            onClick: () => s.setZoomImageUrl(url),
                          }
                        }),
                        ...s.extraImages.map((extra, idx) => {
                          const url = referenceImageUrl(extra.url)
                          return {
                            key: `extra-${extra.id}`,
                            label: s.extraImages.length > 1 ? `图${idx + 1}` : '参考图',
                            subtitle: extra.name || undefined,
                            imageUrl: url,
                            onClick: () => s.setZoomImageUrl(url),
                          }
                        }),
                      ]
                      const hiddenCount =
                        s.coreCount > 0
                          ? promptRefCards.length
                          : Math.max(0, promptRefCards.length - MAX_VISIBLE_EXTRA_REFS)
                      return (
                        <>
                          <InteractiveRecipeFan
                            cards={
                              s.coreCount > 0
                                ? s.recipeFanCards.map((c) => ({
                                    ...c,
                                    onClick: () => {
                                      if (c.key === 'pose' && s.recipe.pose) {
                                        s.setZoomImageUrl(referenceImageUrl(poseImagePath(s.recipe.pose)))
                                      } else if (c.key === 'costume' && s.recipe.costume) {
                                        s.setZoomImageUrl(
                                          referenceImageUrl(
                                            s.recipe.costume.预览图 || s.recipe.costume.原图 || s.recipe.costume.缩略图
                                          )
                                        )
                                      } else if (c.key === 'portrait' && s.recipe.portrait) {
                                        s.setZoomImageUrl(
                                          referenceImageUrl(s.recipe.portrait.原图 || s.recipe.portrait.缩略图)
                                        )
                                      } else if (c.imageUrl) {
                                        s.setZoomImageUrl(c.imageUrl)
                                      } else {
                                        playMechanicalSwitch(1.05)
                                        setOpenTray('assets')
                                      }
                                    },
                                  }))
                                : promptRefCards.slice(0, MAX_VISIBLE_EXTRA_REFS)
                            }
                            shuffleTick={s.allDiceSpin}
                            variant={isDark ? 'darkroom' : 'lookbook'}
                            size={s.isMobile ? 'sm' : 'lg'}
                          />
                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleTray('assets')}
                              title="查看并管理全部参考图"
                              className="atelier-glass ml-1.5 inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full px-2.5 font-mono text-xs font-bold text-[#855B00] transition-colors hover:border-[#E5A918]/60 dark:text-[#F5C443]"
                            >
                              +{hiddenCount}
                            </button>
                          )}
                        </>
                      )
                    })()}
                  </div>

                  <div aria-hidden="true" className="relative hidden w-10 shrink-0 items-center justify-center sm:flex">
                    <div className="h-[1px] w-full border-t border-dashed border-[#855B00]/35 dark:border-[#E5A918]/45" />
                    <ArrowRightIcon className="relative z-10 size-3.5 rounded-full bg-[#F3F0EA] text-[#855B00] dark:bg-[#121110] dark:text-[#F5C443]" />
                  </div>

                  {renderCanvasStyleCard('h-[116px] w-[86px] sm:h-[142px] sm:w-[106px]')}
                </div>

                {s.userPrompt.trim() ? (
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    「{s.userPrompt.trim()}」
                  </p>
                ) : s.coreCount === 0 ? (
                  <p className="line-clamp-2 max-w-md text-xs leading-relaxed text-muted-foreground">
                    已载入 {s.extraImages.length} 张参考图，输入修改描述或直接生成
                  </p>
                ) : null}
              </div>
            )
          ) : null}

        </div>

        {/* ====================================================================
         * 2. 底部胶片历史缩略带（常驻稳定高度，支持键盘 ←/→ 翻阅；原地局部改图态隐藏以留出最大作画空间）
         * ==================================================================== */}
        {s.recentHistory.length > 0 && !s.inpaintMode && (
          <div
            className={cn(
              'z-20 mx-auto mb-2 flex w-full max-w-[940px] shrink-0 items-center gap-2 px-3 sm:px-4',
              (s.showGeneratingState || s.showDeliveryScene || s.showFailedStage) && 'hidden sm:flex'
            )}
          >
            <div className="ed-fade-mask-x no-scrollbar min-w-0 flex-1 overflow-x-auto py-0.5 pr-4">
              <div className="mx-auto flex w-max items-center gap-1.5">
                {s.recentHistory.map((h) => {
                  const active = h.imageUrl === s.previewUrl
                  return (
                    <motion.button
                      key={h.id}
                      type="button"
                      whileHover={prefersReduced ? undefined : { y: -3, scale: 1.06 }}
                      whileTap={prefersReduced ? undefined : { scale: 0.95 }}
                      transition={MOTION_SPRING_CRISP}
                      aria-label={`切换到成图：${h.recipeSummary}`}
                      onClick={() => {
                        playBrassDialTick()
                        s.selectHistoryPreview(h)
                      }}
                      className={cn(
                        'group relative h-11 w-9 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border transition-[opacity,border-color]',
                        active
                          ? 'border-[#E5A918] ring-2 ring-[#E5A918]/45'
                          : 'border-border/90 opacity-75 hover:opacity-100'
                      )}
                    >
                      <img
                        src={toPrivateThumbUrl(h.imageUrl)}
                        alt={h.recipeSummary}
                        loading="lazy"
                        decoding="async"
                        className="size-full object-cover"
                      />
                    </motion.button>
                  )
                })}
                {s.recentHistory.length > 1 && (
                  <span className="hidden pl-1 font-mono text-xs text-muted-foreground/60 xl:inline">← →</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 抽屉展开时的柔暗焦点遮罩（生图启动瞬间直接卸载，避免退场模糊遮罩与精灵起飞抢占合成帧） */}
        {!isBusyStage && (
          <AnimatePresence>
            {effectiveTray && (
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                onClick={() => setOpenTray(null)}
                className="absolute inset-0 z-25 bg-black/22 backdrop-blur-[2px] dark:bg-black/38"
              />
            )}
          </AnimatePresence>
        )}

        {/* 绝对定位锚定于指令坞上方的参数抽屉：生图启动时立即卸载，避免 6 个 3D 画布与 backdrop-blur 退场阻塞精灵起飞 */}
        {!isBusyStage && (
        <div className="pointer-events-none absolute inset-x-0 top-2 bottom-2.5 z-40 mx-auto flex w-full max-w-[940px] flex-col justify-end px-3 sm:px-4">
          <AnimatePresence>
            {effectiveTray && (
              <motion.div
                data-studio-tray
                key={effectiveTray}
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
                transition={{ duration: 0.16, ease: MOTION_EASE_OUT }}
                className="@container/controls pointer-events-auto flex max-h-[min(100%,430px)] origin-bottom flex-col overflow-hidden rounded-[22px] border border-border/90 bg-card/96 shadow-[0_-18px_60px_rgba(0,0,0,0.22)] backdrop-blur-xl dark:border-white/14 dark:bg-[#191815]/96 dark:shadow-[0_-18px_64px_rgba(0,0,0,0.68)]"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 px-3.5 py-2.5 sm:px-4 sm:py-3">
                  <span className="text-xs font-bold tracking-tight text-foreground">
                    {effectiveTray === 'assets'
                      ? '参考素材'
                      : effectiveTray === 'brush'
                        ? '选择画笔'
                        : effectiveTray === 'style'
                          ? '画风与镜头'
                          : s.inpaintMode
                            ? '输出清晰度'
                            : '画幅与输出'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {effectiveTray === 'assets' && (
                      <button
                        type="button"
                        disabled={s.randomizingAll}
                        onClick={() => void s.handleRandom()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border bg-secondary/60 px-2.5 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/50 disabled:opacity-50"
                      >
                        <DicesIcon className={cn('size-3 text-[#D9381E]', s.randomizingAll && 'animate-spin')} />
                        <span>随机参考</span>
                      </button>
                    )}
                    {effectiveTray === 'ratio' && !s.inpaintMode && (
                      <span className="text-xs text-muted-foreground">
                        {localDisplayRatio.hint} · <span className="font-mono tabular-nums">{localDisplayRatioDims.label}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label="收起参数面板"
                      onClick={() => setOpenTray(null)}
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <ChevronDownIcon className="size-4" />
                    </button>
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-4">
                {effectiveTray === 'assets' && (
                  <div className="space-y-2.5">
                    <StudioUnifiedAssetRail s={s} />
                    {s.remixGallerySource?.mode === 'redraw_own' && s.extraImages.length === 0 && (
                      <div className="rounded-xl border border-[#19857B]/35 bg-[#19857B]/12 px-3 py-2 text-xs text-[#116E65] dark:text-[#5EEAD4]">
                        已载入同款灵感描述：点上方「本地上传」、拖入或 {formatShortcut('V')} 粘贴参考图即可转绘。
                      </div>
                    )}
                  </div>
                )}

                {effectiveTray === 'brush' && (() => {
                  const inpaintProviders = s.inpaintMode
                    ? s.providers
                        .map((p) => {
                          if (!p.enabled || !p.configured) return null
                          const compatModels = p.models.filter(
                            (m) =>
                              m.enabled &&
                              m.configured &&
                              getProfileModeCompatibility(m, 'recipe', {
                                textFallbackEnabled: false,
                                refCount: 2,
                              }).compatible
                          )
                          if (compatModels.length === 0) return null
                          return { ...p, models: compatModels }
                        })
                        .filter((p): p is ProviderPublicInfo => p !== null)
                    : s.providers
                  const visibleBrushProviders =
                    inpaintProviders.length > 0 ? inpaintProviders : s.providers
                  const visibleBrushArtists = s.inpaintMode
                    ? (() => {
                        const matched = STUDIO_ARTISTS.filter((artist) =>
                          visibleBrushProviders.some((p) => p.providerId === artist.id)
                        )
                        return matched.length > 0 ? matched : STUDIO_ARTISTS
                      })()
                    : STUDIO_ARTISTS
                  return (
                    <Suspense
                      fallback={
                        <div className="flex h-44 items-center justify-center gap-2 text-xs text-muted-foreground">
                          <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                          <span>加载画笔面板…</span>
                        </div>
                      }
                    >
                      <ArtistStageSelector
                        artists={visibleBrushArtists}
                        providers={visibleBrushProviders}
                        providersLoaded={s.providersLoaded}
                        selectedProvider={s.selectedProvider}
                        selectedProfileId={s.activeProfile?.profileId ?? null}
                        selectedProfileByProvider={s.selectedProfileByProvider}
                        studioMode={s.inpaintMode || s.hasAnyRef ? 'recipe' : 'prompt'}
                        refCount={s.inpaintMode ? 2 : s.totalRefCount}
                        textFallbackEnabled={
                          s.inpaintMode ||
                          (s.studioMode === 'prompt' && (s.extraImages.length > 0 || s.mentionedCast.length > 0))
                            ? false
                            : s.textFallbackFeatureEnabled
                        }
                        activeBrushColorHex={s.activeBrushPalette?.hex}
                        activeBrushGlowHex={s.activeBrushPalette?.glowHex}
                        brushReactionTick={s.artistReturnTick}
                        generatingProviderId={s.showGeneratingState ? s.runningArtistId : null}
                        awayProviderIds={s.awayProviderIds}
                        frustratedAwayProviderId={s.frustratedAwayProviderId}
                        onSelectProvider={(providerId) => s.setSelectedProvider(providerId)}
                        onSelectProfile={(providerId, profileId) =>
                          s.setSelectedProfileForProvider(providerId, profileId)
                        }
                      />
                    </Suspense>
                  )
                })()}

                {effectiveTray === 'style' && (
                  <div className="space-y-3">
                    <StylePresetSelector
                      value={s.stylePreset}
                      allowFaceStyleShift={s.allowFaceStyleShift}
                      allowPoseStyleShift={s.allowPoseStyleShift}
                      onChange={s.setStylePreset}
                      onAllowFaceStyleShiftChange={s.setAllowFaceStyleShift}
                      onAllowPoseStyleShiftChange={s.setAllowPoseStyleShift}
                      onOpenBrowser={s.openStylePicker}
                      showReferenceLocks={s.coreCount > 0}
                    />
                    <div className="border-t border-border/80 pt-2">
                      <StudioCameraAndCustomStyleRow />
                    </div>
                  </div>
                )}

                {effectiveTray === 'ratio' && (
                  <div className="space-y-3">
                    <StudioAspectResolutionControls
                      s={s}
                      layoutIdPrefix="canvas-dock"
                      resolutionOnly={s.inpaintMode}
                      onHoverRatioChange={setHoveredRatio}
                    />
                    {!s.inpaintMode && (
                      <div className="flex items-center justify-between gap-3 border-t border-border/75 pt-3">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground">生成张数</div>
                          <div className="truncate text-xs text-muted-foreground">
                            一次并行出多张，成图后在底部胶片条切换选优
                          </div>
                        </div>
                        <div
                          role="radiogroup"
                          aria-label="单次生成张数"
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/80 bg-secondary/50 p-0.5"
                        >
                          {([1, 2, 4] as const).map((count) => {
                            const active = s.batchCount === count
                            return (
                              <button
                                key={count}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => {
                                  playMechanicalSwitch(active ? 0.94 : 1.04)
                                  s.setBatchCount(count)
                                }}
                                className={cn(
                                  'inline-flex h-6 min-w-[44px] cursor-pointer items-center justify-center rounded-full px-2.5 font-mono text-xs font-semibold transition-colors',
                                  active
                                    ? 'border border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                                    : 'text-muted-foreground hover:text-foreground'
                                )}
                              >
                                {count} 张
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    )}
                    {!s.inpaintMode && s.supportsTransparentBackground && (
                      <div className="flex items-center justify-between gap-3 border-t border-border/75 pt-3">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            aria-hidden="true"
                            className="size-6 shrink-0 rounded-lg border border-border"
                            style={{
                              backgroundImage:
                                'linear-gradient(45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(-45deg, rgba(128,128,128,0.22) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(128,128,128,0.22) 75%), linear-gradient(-45deg, transparent 75%, rgba(128,128,128,0.22) 75%)',
                              backgroundSize: '8px 8px',
                              backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0',
                            }}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-foreground">透明背景</div>
                            <div className="truncate text-xs text-muted-foreground">
                              直出带透明通道 PNG，适合贴纸、图标与电商免抠素材
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={s.transparentBackground}
                          aria-label="切换透明背景输出"
                          onClick={() => {
                            playMechanicalSwitch(s.transparentBackground ? 0.92 : 1.06)
                            s.setTransparentBackground(!s.transparentBackground)
                          }}
                          className={cn(
                            'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors',
                            s.transparentBackground
                              ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                              : 'border-border bg-secondary/55 text-muted-foreground hover:border-foreground/30 hover:text-foreground'
                          )}
                        >
                          <span>{s.transparentBackground ? '已开启' : '关闭'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        )}
        </div>

        {/* ====================================================================
         * 3. 底部居中极简悬浮指令坞（零画布跳动 + 单画师直接由画笔胶囊起飞）
         * ==================================================================== */}
        <div
          ref={dockRef}
          className="relative z-30 mx-auto w-full max-w-[940px] shrink-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
        >

          {/* 核心悬浮创作指令坞（局部改图态原地切换为局部修改指令坞，完全不碰原草稿与配方） */}
          {s.inpaintMode ? (
            <StudioInlineInpaintDock
              s={s}
              inpaint={inpaint}
              effectiveTray={effectiveTray}
              activeBrushName={activeBrushName}
              activeBrushColor={activeBrushColor}
              onToggleTray={(key) => toggleTray(key)}
              onSubmit={() => void handleSubmitInlineInpaint()}
              pinInputRefs={pinInputRefs}
            />
          ) : (
          <div
            className={cn(
              'atelier-glass rounded-[24px] p-2.5 transition-opacity duration-300 sm:p-3',
              s.showGeneratingState && 'opacity-70 hover:opacity-100'
            )}
          >
            {/* 内联出场演员名牌条 + 迷你参考缩略图条 + 同款来源标记 */}
            {(s.mentionedCast.length > 0 || inlineRefThumbs.length > 0 || s.remixGallerySource) && (
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/75 px-1 pb-2">
                <div className="max-sm:ed-fade-mask-x no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain pr-4 sm:flex-wrap sm:overflow-visible sm:pr-0">
                  <CastMentionBar
                    mentions={s.mentionedCast}
                    onSelectLookOverride={s.setCastLookOverride}
                    onRemoveActor={s.removeCastMention}
                    onPreviewImage={(url) => s.setZoomImageUrl(url)}
                    className="shrink-0 flex-nowrap sm:flex-wrap"
                  />
                  {s.mentionedCast.length > 0 && inlineRefThumbs.length > 0 && (
                    <span
                      aria-hidden="true"
                      className="mx-0.5 hidden h-5 w-px shrink-0 bg-border/80 sm:inline-block"
                    />
                  )}
                  {inlineRefThumbs.map((thumb) => (
                    <div
                      key={thumb.key}
                      className={cn(
                        'group/thumb relative flex h-9 shrink-0 items-center gap-1 rounded-xl border bg-secondary/50 pr-5 pl-1 sm:h-10 sm:gap-1.5 sm:pr-6',
                        thumb.accentClass
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => s.setZoomImageUrl(thumb.fullSrc)}
                        title={`查看大图：${thumb.label}`}
                        className={cn(
                          'h-7 w-5.5 shrink-0 cursor-zoom-in overflow-hidden rounded-lg sm:h-8 sm:w-6.5',
                          thumb.contain ? 'bg-[#F5F2EB] dark:bg-[#DFDCD4]' : 'bg-muted'
                        )}
                      >
                        <img
                          src={thumb.src}
                          alt={thumb.label}
                          className={cn(
                            'size-full',
                            thumb.contain
                              ? 'object-contain dark:brightness-[0.88] dark:contrast-[0.96]'
                              : 'object-cover object-top'
                          )}
                        />
                      </button>
                      <span className="max-w-[64px] truncate text-xs font-medium text-foreground">
                        {thumb.label}
                      </span>
                      <button
                        type="button"
                        aria-label={`移除${thumb.label}`}
                        onClick={thumb.onRemove}
                        className="absolute top-1/2 right-1 flex size-4.5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive hover:text-white"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </div>
                  ))}
                  {s.extraImages.length > MAX_VISIBLE_EXTRA_REFS && (
                    <button
                      type="button"
                      onClick={() => toggleTray('assets')}
                      className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-xl border border-border bg-secondary/60 px-2.5 font-mono text-xs text-[#855B00] hover:border-foreground/30 sm:h-10 dark:text-[#F5C443]"
                    >
                      +{s.extraImages.length - MAX_VISIBLE_EXTRA_REFS}
                    </button>
                  )}

                  {s.remixGallerySource && (
                    <span className="inline-flex max-w-[240px] shrink-0 items-center gap-1.5 rounded-full border border-[#E5A918]/40 bg-[#E5A918]/14 px-2.5 py-1 text-xs font-semibold text-[#855B00] dark:text-[#F5C443]">
                      <SparklesIcon className="size-3 shrink-0" />
                      <span className="truncate">
                        {s.remixGallerySource.mode === 'redraw_own'
                          ? `同款转绘：${s.remixGallerySource.title}`
                          : `同款灵感：${s.remixGallerySource.title}`}
                      </span>
                      <button
                        type="button"
                        aria-label="清除同款来源标记"
                        onClick={() => s.setRemixGallerySource(null)}
                        className="cursor-pointer rounded-full p-0.5 hover:bg-foreground/10"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* 主输入行：描述框（支持 @ 点名演员） + 唯一朱砂生成按钮 */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="relative min-w-0 flex-1">
                <CastMentionPopover
                  open={Boolean(activeMention && s.user)}
                  mention={activeMention}
                  characters={s.userCharacters}
                  activeIndex={safeMentionIdx}
                  expandedCharId={mentionExpandedCharId}
                  onActiveIndexChange={setMentionIdx}
                  onExpandedCharChange={setMentionExpandedCharId}
                  onSelectActor={handleSelectMentionActor}
                  onClose={() => {
                    setActiveMention(null)
                    setMentionExpandedCharId(null)
                  }}
                />
                <Textarea
                  ref={promptInputRef}
                  id="studio-t2i-prompt"
                  aria-label="画面描述或补充要求"
                  rows={2}
                  maxLength={s.coreCount > 0 ? 500 : 8000}
                  value={localPrompt}
                  onCompositionStart={() => {
                    isComposingRef.current = true
                  }}
                  onCompositionEnd={(e) => {
                    isComposingRef.current = false
                    syncMentionAtCursor(e.currentTarget.value, e.currentTarget.selectionStart)
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value
                    schedulePromptSync(localPrompt, nextVal)
                    syncMentionAtCursor(nextVal, e.target.selectionStart)
                  }}
                  onClick={(e) => {
                    syncMentionAtCursor(e.currentTarget.value, e.currentTarget.selectionStart)
                  }}
                  onBlur={() => {
                    if (localPrompt !== lastSyncedStorePrompt) {
                      flushPromptNow(localPrompt)
                    }
                    if (mentionBlurTimerRef.current !== null) {
                      window.clearTimeout(mentionBlurTimerRef.current)
                    }
                    mentionBlurTimerRef.current = window.setTimeout(() => {
                      mentionBlurTimerRef.current = null
                      setActiveMention(null)
                      setMentionExpandedCharId(null)
                    }, 120)
                  }}
                  onKeyDown={(e) => {
                    if (activeMention && s.user && !isComposingRef.current) {
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        setActiveMention(null)
                        setMentionExpandedCharId(null)
                        return
                      }
                      if (e.key === 'ArrowDown' && mentionListLength > 0) {
                        e.preventDefault()
                        setMentionIdx((prev) => (prev + 1) % mentionListLength)
                        return
                      }
                      if (e.key === 'ArrowUp' && mentionListLength > 0) {
                        e.preventDefault()
                        setMentionIdx((prev) => (prev - 1 + mentionListLength) % mentionListLength)
                        return
                      }
                      if (
                        e.key === 'ArrowRight' &&
                        mentionCandidates.mode === 'actors' &&
                        mentionCandidates.actors[safeMentionIdx]
                      ) {
                        const focused = mentionCandidates.actors[safeMentionIdx]!
                        if ((focused.previewItems?.length ?? 0) > 1) {
                          e.preventDefault()
                          setMentionExpandedCharId(focused.id)
                          setMentionIdx(0)
                          return
                        }
                      }
                      if (e.key === 'ArrowLeft' && mentionCandidates.mode === 'looks') {
                        e.preventDefault()
                        setMentionExpandedCharId(null)
                        setMentionIdx(0)
                        return
                      }
                      if (
                        (e.key === 'Enter' || e.key === 'Tab') &&
                        !e.metaKey &&
                        !e.ctrlKey &&
                        mentionListLength > 0
                      ) {
                        e.preventDefault()
                        if (mentionCandidates.mode === 'looks' && mentionCandidates.targetActor) {
                          const pickedLook = mentionCandidates.looks[safeMentionIdx]
                          handleSelectMentionActor(mentionCandidates.targetActor, pickedLook ?? null)
                        } else if (mentionCandidates.actors[safeMentionIdx]) {
                          handleSelectMentionActor(mentionCandidates.actors[safeMentionIdx]!, null)
                        }
                        return
                      }
                    }

                    if (
                      (e.metaKey || e.ctrlKey) &&
                      e.key === 'Enter' &&
                      s.hydrated &&
                      !s.showGeneratingState &&
                      s.uploadingSlot === null
                    ) {
                      e.preventDefault()
                      if (localPrompt !== lastSyncedStorePrompt) {
                        flushPromptNow(localPrompt)
                      }
                      s.handleGenerate({ promptOverride: localPrompt })
                    }
                  }}
                  placeholder={
                    s.remixGallerySource?.mode === 'redraw_with_ref' && totalAssetsCount > 0
                      ? '可输入 @ 换上你的演员，或描述想在参考图上做的改动…'
                      : totalAssetsCount > 0 || s.mentionedCast.length > 0
                        ? '输入画面描述，支持 @ 引用演员…'
                        : '描述你想生成的画面，输入 @ 引用演员，或拖入参考图…'
                  }
                  className="max-h-[112px] min-h-[46px] resize-none border-0 bg-transparent px-2 py-1.5 text-base leading-relaxed text-foreground shadow-none placeholder:text-muted-foreground focus-visible:ring-0 sm:text-sm"
                />
                {s.coreCount > 0 && localPrompt.length > 0 && (
                  <div
                    className={cn(
                      'px-2 pb-0.5 text-right text-xs',
                      localPrompt.length > 500
                        ? 'font-semibold text-destructive'
                        : localPrompt.length >= 450
                          ? 'font-medium text-[#855B00] dark:text-[#F5C443]'
                          : 'text-muted-foreground'
                    )}
                  >
                    <span>参考图已锁定主体，补充细节上限 </span>
                    <span className="font-mono tabular-nums">{localPrompt.length}/500</span>
                    {localPrompt.length > 500 && ' · 超出部分将被截断'}
                  </div>
                )}
              </div>

              <div className="shrink-0 sm:min-w-[200px]">
                <StudioGeneratePrimaryButton s={s} compact className="h-10 w-full justify-between" />
              </div>
            </div>

            {/* 底部仪器参数触发胶囊（手机端单排展示「参考 / 画笔 / 画幅 / 更多」释放垂直画布空间，桌面端完整平铺） */}
            <div className="mt-2 flex flex-nowrap items-center justify-between gap-1.5 border-t border-border/75 pt-2 sm:flex-wrap">
              <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 sm:flex-initial sm:flex-wrap">
                <button
                  type="button"
                  onClick={handleTriggerAtMentionButton}
                  title="输入 @ 引用演员卡"
                  className={cn(
                    'hidden h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:inline-flex',
                    activeMention || s.mentionedCast.length > 0
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <AtSignIcon className="size-3.5 text-[#D9381E]" />
                  <span>{s.mentionedCast.length > 0 ? `演员 · ${s.mentionedCast.length}` : '演员'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => toggleTray('assets')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:gap-1.5 sm:px-3',
                    effectiveTray === 'assets'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : totalAssetsCount > 0
                        ? 'border-[#19857B]/45 bg-[#19857B]/15 text-[#116E65] dark:text-[#5EEAD4]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <ImagePlusIcon className="size-3.5 shrink-0" />
                  <span className="sm:hidden">{totalAssetsCount > 0 ? `参考 · ${totalAssetsCount}` : '参考'}</span>
                  <span className="hidden sm:inline">{totalAssetsCount > 0 ? `参考 · ${totalAssetsCount}` : '添加参考'}</span>
                </button>

                <button
                  type="button"
                  data-artist-sprite-target={
                    effectiveTray === 'brush'
                      ? undefined
                      : (s.deliveryState?.providerId ??
                          (s.showGeneratingState
                            ? s.runningArtistId
                            : s.awayProviderIds[0] ?? s.selectedProvider))
                  }
                  title={activeBrushName}
                  onClick={() => toggleTray('brush')}
                  className={cn(
                    'inline-flex h-8 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors sm:flex-initial sm:justify-start sm:px-3',
                    effectiveTray === 'brush'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : selectedPainterAway
                        ? 'border-[#E5A918]/55 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      selectedPainterAway && 'animate-pulse motion-reduce:animate-none'
                    )}
                    style={{ backgroundColor: activeBrushColor }}
                  />
                  <span className="truncate sm:max-w-[190px]">{activeBrushName}</span>
                </button>

                <button
                  type="button"
                  title={resolvedStyleChipTitle}
                  onClick={() => toggleTray('style')}
                  className={cn(
                    'hidden h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap transition-colors sm:inline-flex',
                    effectiveTray === 'style'
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : hasAnyStyleOrCamera
                        ? 'border-[#E5A918]/45 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                        : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <PaletteIcon className="size-3.5 shrink-0" />
                  <span className="max-w-[110px] truncate">{resolvedStyleChipLabel}</span>
                  {activeCameraCard && hasActiveStyle && (
                    <span className="shrink-0 rounded-full bg-[#19857B]/18 px-1.5 py-0.5 text-xs font-semibold leading-none text-[#116E65] dark:text-[#5EEAD4]">
                      +镜头
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => toggleTray('ratio')}
                  className={cn(
                    'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2.5 font-mono text-xs font-medium whitespace-nowrap transition-colors sm:gap-1.5 sm:px-3',
                    effectiveTray === 'ratio' || s.transparentBackground || (!s.inpaintMode && s.batchCount > 1)
                      ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                      : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                  )}
                >
                  <RatioIcon className="size-3.5 shrink-0" />
                  <span>
                    {s.aspectRatio}
                    {s.activeResolution ? ` · ${s.activeResolution}` : ''}
                    {!s.inpaintMode && s.batchCount > 1 ? ` · ×${s.batchCount}` : ''}
                    {s.transparentBackground ? ' · 透明底' : ''}
                  </span>
                </button>
              </div>

              {/* 手机端折叠菜单（收口 @演员 / 画风与镜头 / 画廊 / 清空） */}
              <div className="shrink-0 sm:hidden">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="更多创作选项"
                      title="更多选项"
                      className={cn(
                        'relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors',
                        effectiveTray === 'style'
                          ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                          : hasAnyStyleOrCamera || s.mentionedCast.length > 0
                            ? 'border-[#E5A918]/45 bg-[#E5A918]/12 text-[#855B00] dark:text-[#F5C443]'
                            : 'border-border bg-secondary/50 text-foreground/85 hover:border-foreground/30 hover:text-foreground'
                      )}
                    >
                      <MoreHorizontalIcon className="size-4" />
                      {(hasAnyStyleOrCamera || s.mentionedCast.length > 0) && (
                        <span
                          aria-hidden="true"
                          className="absolute top-1 right-1 size-1.5 rounded-full bg-[#E5A918]"
                        />
                      )}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" side="top" sideOffset={8} className="w-48 rounded-2xl p-1.5">
                    <DropdownMenuItem
                      onSelect={() => {
                        window.requestAnimationFrame(() => handleTriggerAtMentionButton())
                      }}
                      className="cursor-pointer justify-between rounded-xl text-xs font-medium"
                    >
                      <span className="inline-flex items-center gap-2">
                        <AtSignIcon className="size-3.5 text-[#D9381E]" />
                        <span>演员</span>
                      </span>
                      {s.mentionedCast.length > 0 && (
                        <span className="font-mono text-xs text-[#855B00] dark:text-[#F5C443]">
                          {s.mentionedCast.length}
                        </span>
                      )}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => toggleTray('style')}
                      className="cursor-pointer justify-between gap-2 rounded-xl text-xs font-medium"
                    >
                      <span className="inline-flex shrink-0 items-center gap-2">
                        <PaletteIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                        <span>画风 · 镜头</span>
                      </span>
                      {hasAnyStyleOrCamera && (
                        <span className="max-w-[72px] truncate text-xs text-[#855B00] dark:text-[#F5C443]">
                          {resolvedStyleChipLabel}
                        </span>
                      )}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        playBrassDialTick()
                        setOpenTray(null)
                        setInspirationDrawerOpen(true)
                      }}
                      className="cursor-pointer rounded-xl text-xs font-medium"
                    >
                      <ImagesIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                      <span>画廊同款</span>
                    </DropdownMenuItem>
                    {hasClearableContent && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={handleClearCanvasAll}
                          className="cursor-pointer rounded-xl text-xs font-medium text-destructive focus:text-destructive"
                        >
                          <Trash2Icon className="size-3.5" />
                          <span>清空当前内容</span>
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                {hasClearableContent && (
                  <TactileHoldButton
                    label="长按清空"
                    holdingLabel="松开取消…"
                    icon={<Trash2Icon className="size-3" />}
                    onConfirm={handleClearCanvasAll}
                    className="h-8 shrink-0 px-2.5 text-xs dark:border-white/20 dark:bg-white/[0.06] dark:text-foreground/85 dark:hover:text-white"
                  />
                )}
                <button
                  type="button"
                  title="浏览社区画廊并一键同款（将载入对应画面描述与参考）"
                  onClick={() => {
                    playBrassDialTick()
                    setOpenTray(null)
                    setInspirationDrawerOpen(true)
                  }}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-secondary/50 px-3 text-xs font-medium whitespace-nowrap text-foreground/85 transition-colors hover:border-[#E5A918]/55 hover:text-foreground"
                >
                  <ImagesIcon className="size-3.5 text-[#855B00] dark:text-[#F5C443]" />
                  <span>画廊同款</span>
                </button>
              </div>
            </div>
          </div>
          )}
        </div>
      </div>

      {inspirationDrawerMounted && (
        <Suspense fallback={null}>
          <StudioInspirationDrawer
            open={inspirationDrawerOpen}
            onOpenChange={setInspirationDrawerOpen}
          />
        </Suspense>
      )}

      {savePreviewCharOpen && s.previewUrl && (
        <Suspense fallback={null}>
          <SaveToCharacterDialog
            open={savePreviewCharOpen}
            onOpenChange={setSavePreviewCharOpen}
            imageUrl={s.previewUrl}
            defaultKind="work"
            defaultTitle={(s.previewResult?.recipeSummary || '创作台成图').slice(0, 24)}
            sourceJobId={s.previewResult?.id ?? null}
          />
        </Suspense>
      )}
    </div>
  )
}
