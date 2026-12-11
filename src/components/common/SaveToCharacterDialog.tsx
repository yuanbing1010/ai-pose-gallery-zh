import { useState, type FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CheckIcon,
  ContactRoundIcon,
  LoaderCircleIcon,
  LogInIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  addCharacterItemApi,
  createCharacterApi,
  fetchCharactersApi,
} from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playInkStamp } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioActions, useStudioShallow } from '@/store/studioStore'
import {
  CHARACTER_ITEM_KIND_OPTIONS,
  sanitizeCharacterName,
} from '../../../shared/studio'
import type { CharacterItemKind, UserCharacterDTO } from '@/types/gallery'

export interface SaveToCharacterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  imageUrl: string
  defaultTitle?: string
  defaultKind?: CharacterItemKind
  r2Key?: string | null
  sourceJobId?: string | null
  sourceAssetId?: string | null
  onSaved?: (character: UserCharacterDTO) => void
}

export function SaveToCharacterDialog({
  open,
  onOpenChange,
  imageUrl,
  defaultTitle = '',
  defaultKind = 'work',
  r2Key,
  sourceJobId,
  sourceAssetId,
  onSaved,
}: SaveToCharacterDialogProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { user } = useStudioShallow((s) => ({ user: s.user }))
  const { openAuthModal, refreshBootstrap } = useStudioActions()

  const [itemKind, setItemKind] = useState<CharacterItemKind>(defaultKind)
  const [creatingNew, setCreatingNew] = useState(false)
  const [newName, setNewName] = useState('')
  const [submittingId, setSubmittingId] = useState<string | null>(null)

  const openSig = open ? `${defaultKind}|${imageUrl}|${user?.id ?? 'guest'}` : ''
  const [prevOpenSig, setPrevOpenSig] = useState(openSig)
  if (openSig !== prevOpenSig) {
    setPrevOpenSig(openSig)
    if (open) {
      setItemKind(defaultKind)
      setCreatingNew(false)
      setNewName('')
    }
  }

  const charactersQuery = useQuery({
    queryKey: ['user-characters', user?.id ?? null],
    enabled: open && Boolean(user),
    staleTime: 20_000,
    queryFn: () => fetchCharactersApi(),
  })

  const characters = charactersQuery.data?.characters ?? []
  const normalizedUrl = imageUrl.trim()
  const cleanNewName = sanitizeCharacterName(newName)

  const handleAttachToCharacter = async (character: UserCharacterDTO) => {
    if (!normalizedUrl || submittingId) return
    setSubmittingId(character.id)
    try {
      const res = await addCharacterItemApi(character.id, {
        kind: itemKind,
        title:
          defaultTitle ||
          `${character.name} · ${CHARACTER_ITEM_KIND_OPTIONS.find((k) => k.id === itemKind)?.label ?? '作品'}`,
        imageUrl: normalizedUrl,
        r2Key,
        sourceJobId,
        sourceAssetId,
      })
      playInkStamp()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['user-characters'] }),
        queryClient.invalidateQueries({ queryKey: ['user-character-detail', user?.id ?? null, character.id] }),
      ])
      toast.success(
        res.alreadyExists
          ? `这张图已在 @${character.name} 的演员卡中`
          : `已保存到 @${character.name}`,
        {
          action: {
            label: '查看演员卡',
            onClick: () => void navigate({ to: '/cast', search: { id: character.id } }),
          },
        }
      )
      onSaved?.(character)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存失败')
    } finally {
      setSubmittingId(null)
    }
  }

  const handleCreateNew = async (e: FormEvent) => {
    e.preventDefault()
    if (!cleanNewName) {
      toast.info('请输入演员名')
      return
    }
    if (!normalizedUrl || submittingId) return
    setSubmittingId('new')
    try {
      const selectedKindLabel =
        CHARACTER_ITEM_KIND_OPTIONS.find((k) => k.id === itemKind)?.label ?? '定妆照'
      const res = await createCharacterApi({
        name: cleanNewName,
        coverUrl: normalizedUrl,
        coverR2Key: r2Key,
        initialItemKind: itemKind,
        initialItemTitle: defaultTitle || `${cleanNewName} · ${selectedKindLabel}`,
        sourceJobId,
      })
      playInkStamp()
      await queryClient.invalidateQueries({ queryKey: ['user-characters'] })
      const bonus = res.rewardedCredits ?? 0
      if (bonus > 0) void refreshBootstrap()
      toast.success(
        bonus > 0
          ? `已创建演员卡 @${res.character.name}，首次建卡奖励 +${bonus} 积分`
          : `已创建演员卡 @${res.character.name}`,
        {
          action: {
            label: '查看演员卡',
            onClick: () => void navigate({ to: '/cast', search: { id: res.character.id } }),
          },
        }
      )
      onSaved?.(res.character)
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建演员卡失败')
    } finally {
      setSubmittingId(null)
    }
  }

  const showCreateForm =
    creatingNew || (!charactersQuery.isLoading && !charactersQuery.isError && characters.length === 0)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && submittingId !== null) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[84dvh] w-[calc(100%-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-[22px] border-border/90 p-0 sm:max-w-lg"
      >
        <DialogHeader className="border-b border-border/80 px-5 py-3.5 text-left">
          <DialogTitle className="flex items-center gap-2 pr-8 text-base font-bold tracking-tight text-foreground">
            <ContactRoundIcon className="size-4 text-[#D9381E]" />
            <span>存为演员卡</span>
          </DialogTitle>
        </DialogHeader>

        {!user ? (
          <div className="flex flex-col items-center justify-center gap-3 px-5 py-12 text-center">
            <p className="text-xs text-muted-foreground">
              登录后可将图片保存到个人演员卡，在创作台和无限画布中直接 @ 引用。
            </p>
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false)
                openAuthModal('login')
              }}
              className="skin-accent-btn h-9 rounded-full border-0 px-5 text-xs font-semibold"
            >
              <LogInIcon className="size-3.5" />
              <span>立即登录</span>
            </Button>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <div className="flex items-center gap-3 rounded-2xl border border-border/80 bg-secondary/30 p-2.5">
              <div
                className={cn(
                  'size-16 shrink-0 overflow-hidden rounded-xl border border-border/70',
                  itemKind === 'sheet' ? 'bg-white p-0.5 dark:bg-[#1E1D1A]' : 'bg-muted'
                )}
              >
                {normalizedUrl && (
                  <img
                    src={toPrivateThumbUrl(normalizedUrl)}
                    alt={defaultTitle || '待保存图片'}
                    className={cn(
                      'size-full',
                      itemKind === 'sheet' ? 'object-contain' : 'object-cover object-top'
                    )}
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-xs font-medium text-muted-foreground">分类</div>
                <div className="flex flex-wrap gap-1">
                  {CHARACTER_ITEM_KIND_OPTIONS.map((opt) => {
                    const active = itemKind === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          playBrassDialTick()
                          setItemKind(opt.id)
                        }}
                        className={cn(
                          'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors',
                          active
                            ? 'border-foreground bg-foreground text-background dark:border-[#E5A918]/55 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                            : 'border-border/80 bg-card text-muted-foreground hover:text-foreground'
                        )}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {charactersQuery.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <LoaderCircleIcon className="size-4 animate-spin text-[#855B00] dark:text-[#F5C443]" />
                <span>加载中…</span>
              </div>
            ) : charactersQuery.isError ? (
              <div className="flex flex-col items-center justify-center gap-2.5 py-8 text-center text-xs text-muted-foreground">
                <span>加载演员卡失败，请重试</span>
                <button
                  type="button"
                  onClick={() => void charactersQuery.refetch()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground hover:bg-secondary"
                >
                  <span>重试</span>
                </button>
              </div>
            ) : characters.length > 0 && !creatingNew ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    选择演员卡（{characters.length}）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      playBrassDialTick()
                      setCreatingNew(true)
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-card px-2.5 text-xs font-semibold text-foreground hover:border-[#E5A918]/75"
                  >
                    <PlusIcon className="size-3.5 text-[#D9381E]" />
                    <span>新建演员卡</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {characters.map((char) => {
                    const busy = submittingId === char.id
                    const alreadyIn =
                      Boolean(normalizedUrl) &&
                      (char.coverUrl === normalizedUrl ||
                        char.previewItems.some((it) => it.imageUrl === normalizedUrl))
                    return (
                      <button
                        key={char.id}
                        type="button"
                        disabled={submittingId !== null}
                        onClick={() => void handleAttachToCharacter(char)}
                        className={cn(
                          'group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card text-left transition-[transform,border-color] duration-150 hover:-translate-y-0.5 disabled:opacity-60',
                          alreadyIn
                            ? 'border-[#19857B]/55 ring-1 ring-[#19857B]/25'
                            : 'border-border/85 hover:border-[#E5A918]'
                        )}
                      >
                        <div className="relative aspect-[3/4] w-full overflow-hidden bg-muted">
                          <img
                            src={toPrivateThumbUrl(char.coverUrl)}
                            alt={char.name}
                            loading="lazy"
                            className="size-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.04]"
                          />
                          {alreadyIn ? (
                            <span className="absolute top-1.5 left-1.5 inline-flex items-center gap-0.5 rounded-full bg-[#116E65] px-2 py-0.5 text-xs font-semibold text-white shadow-xs">
                              <CheckIcon className="size-3 stroke-[2.5]" />
                              <span>已有</span>
                            </span>
                          ) : null}
                          <span className="absolute top-1.5 right-1.5 rounded-full bg-black/70 px-2 py-0.5 font-mono text-xs text-white">
                            {char.itemCount}
                          </span>
                          <span
                            className={cn(
                              'absolute right-2 bottom-2 flex size-6 items-center justify-center rounded-full bg-[#C42F16] text-white shadow-xs transition-opacity',
                              busy
                                ? 'opacity-100'
                                : 'opacity-0 [@media(hover:hover)]:group-hover:opacity-100'
                            )}
                          >
                            {busy ? (
                              <LoaderCircleIcon className="size-3.5 animate-spin" />
                            ) : (
                              <CheckIcon className="size-3.5 stroke-[2.5]" />
                            )}
                          </span>
                        </div>
                        <div className="px-2.5 py-1.5">
                          <div className="truncate text-xs font-bold text-foreground">
                            {char.name}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : null}

            {showCreateForm && (
              <form
                onSubmit={(e) => void handleCreateNew(e)}
                className="space-y-3 rounded-2xl border border-border/85 bg-secondary/25 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-foreground">新建演员卡</span>
                  {characters.length > 0 && (
                    <button
                      type="button"
                      disabled={submittingId !== null}
                      onClick={() => setCreatingNew(false)}
                      className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      返回已有演员
                    </button>
                  )}
                </div>

                <div className="flex h-9.5 items-center gap-2 rounded-xl border border-border bg-card px-3 focus-within:border-[#E5A918]">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    maxLength={32}
                    placeholder="演员名，如：林雾"
                    autoFocus
                    className="min-w-0 flex-1 bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none sm:text-xs"
                  />
                  {cleanNewName && (
                    <span className="max-w-[44%] shrink-0 truncate rounded-full bg-[#E5A918]/15 px-2 py-0.5 font-mono text-xs font-medium text-[#855B00] dark:text-[#F5C443]">
                      @{cleanNewName}
                    </span>
                  )}
                </div>

                <Button
                  type="submit"
                  disabled={submittingId !== null || !cleanNewName}
                  className="skin-accent-btn h-9.5 w-full rounded-full border-0 text-xs font-semibold"
                >
                  {submittingId === 'new' ? (
                    <LoaderCircleIcon className="size-3.5 animate-spin" />
                  ) : (
                    <SparklesIcon className="size-3.5" />
                  )}
                  <span>创建并保存</span>
                </Button>
              </form>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
