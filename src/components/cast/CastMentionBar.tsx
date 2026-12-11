import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { CheckIcon, ChevronDownIcon, ContactRoundIcon, UsersIcon, XIcon } from 'lucide-react'
import { useStudioShallow } from '@/store/studioStore'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { fetchCharacterDetailApi } from '@/lib/apiClient'
import type { ActiveCastMention } from '@/lib/castMentions'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick, playMechanicalSwitch } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { CharacterItemKind, UserCharacterItemDTO } from '@/types/gallery'

const KIND_LABEL: Record<CharacterItemKind, string> = {
  portrait: '定妆照',
  sheet: '设定图',
  costume: '服装',
  sticker: '表情包',
  work: '作品',
  other: '其他',
}

export interface CastMentionBarProps {
  mentions: readonly ActiveCastMention[]
  onSelectLookOverride: (characterId: string, itemId: string | null) => void
  onRemoveActor: (actorName: string, characterId: string) => void
  onPreviewImage?: (url: string) => void
  compact?: boolean
  className?: string
}

export function CastMentionBar({
  mentions,
  onSelectLookOverride,
  onRemoveActor,
  onPreviewImage,
  compact = false,
  className,
}: CastMentionBarProps) {
  const queryClient = useQueryClient()
  const { userId } = useStudioShallow((s) => ({ userId: s.user?.id ?? null }))
  const [loadedItemsByChar, setLoadedItemsByChar] = useState<
    Record<string, UserCharacterItemDTO[]>
  >({})
  const [prevUserId, setPrevUserId] = useState<string | null>(userId)
  if (userId !== prevUserId) {
    setPrevUserId(userId)
    setLoadedItemsByChar({})
  }

  if (mentions.length === 0) return null

  const ensureFullItems = async (characterId: string, previewCount: number, totalCount: number) => {
    if (totalCount <= previewCount) return
    try {
      const detail = await queryClient.fetchQuery({
        queryKey: ['user-character-detail', userId, characterId],
        staleTime: 15_000,
        queryFn: () => fetchCharacterDetailApi(characterId),
      })
      setLoadedItemsByChar((prev) => ({ ...prev, [characterId]: detail.items }))
    } catch {
      // fallback to previewItems silently
    }
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {mentions.map((m) => {
        const char = m.character
        const items = loadedItemsByChar[char.id] ?? char.previewItems ?? []
        const defaultAnchorUrl = char.anchorUrl || char.coverUrl
        const otherItems = items.filter(
          (it) => it.id !== char.anchorItemId && it.imageUrl !== defaultAnchorUrl
        )
        const activeLabel = m.lookLabel
          ? m.lookLabel
          : m.anchorKind === 'sheet'
            ? '设定图'
            : KIND_LABEL[m.anchorKind]
        const activeIsSheet = m.anchorKind === 'sheet'

        return (
          <div
            key={char.id}
            className={cn(
              'group/cast relative inline-flex shrink-0 items-center gap-1 rounded-xl border border-[#E5A918]/55 bg-[#E5A918]/10 pr-1 pl-1 text-foreground transition-colors dark:border-[#E5A918]/45 dark:bg-[#E5A918]/14',
              compact ? 'h-8' : 'h-9 sm:h-10'
            )}
          >
            <button
              type="button"
              onClick={() => onPreviewImage?.(m.imageUrl)}
              title={`查看 @${char.name} 当前参考图`}
              className={cn(
                'shrink-0 overflow-hidden rounded-lg border border-[#E5A918]/35',
                activeIsSheet ? 'bg-white dark:bg-[#1E1D1A]' : 'bg-muted',
                onPreviewImage && 'cursor-zoom-in',
                compact ? 'h-6 w-5' : 'h-7 w-5.5 sm:h-8 sm:w-6.5'
              )}
            >
              <img
                src={toPrivateThumbUrl(m.imageUrl)}
                alt={char.name}
                className={cn('size-full', activeIsSheet ? 'object-contain' : 'object-cover object-top')}
              />
            </button>

            <DropdownMenu
              onOpenChange={(open) => {
                if (open) {
                  void ensureFullItems(char.id, char.previewItems?.length ?? 0, char.itemCount)
                }
              }}
            >
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  title={`切换 @${char.name} 参考图`}
                  className="inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-lg px-1 py-0.5 text-left hover:bg-foreground/6"
                >
                  <span className="max-w-[78px] truncate text-xs font-bold text-[#855B00] dark:text-[#F5C443]">
                    @{char.name}
                  </span>
                  <span
                    className={cn(
                      'max-w-[58px] truncate rounded-full px-1.5 py-0.5 text-xs font-medium leading-none',
                      m.anchorKind === 'sheet'
                        ? 'bg-[#19857B]/18 text-[#116E65] dark:text-[#5EEAD4]'
                        : 'bg-background/80 text-muted-foreground'
                    )}
                  >
                    {activeLabel}
                  </span>
                  <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-60 rounded-2xl p-1.5">
                <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">
                  切换 @{char.name} 参考图
                </div>
                <DropdownMenuItem
                  onClick={() => {
                    playBrassDialTick()
                    onSelectLookOverride(char.id, null)
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5"
                >
                  <div
                    className={cn(
                      'size-7 shrink-0 overflow-hidden rounded-md border border-border',
                      char.hasSheetAnchor ? 'bg-white dark:bg-[#1E1D1A]' : 'bg-muted'
                    )}
                  >
                    <img
                      src={toPrivateThumbUrl(defaultAnchorUrl)}
                      alt={char.name}
                      className={cn(
                        'size-full',
                        char.hasSheetAnchor ? 'object-contain' : 'object-cover object-top'
                      )}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">
                      默认参考（{KIND_LABEL[char.anchorKind]}）
                    </div>
                  </div>
                  {m.isDefaultAnchor && <CheckIcon className="size-3.5 text-[#19857B]" />}
                </DropdownMenuItem>

                {otherItems.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <div className="max-h-52 overflow-y-auto">
                      {otherItems.map((item) => {
                        const selected = !m.isDefaultAnchor && m.itemId === item.id
                        const itemIsSheet = item.kind === 'sheet'
                        return (
                          <DropdownMenuItem
                            key={item.id}
                            onClick={() => {
                              playBrassDialTick()
                              onSelectLookOverride(char.id, item.id)
                            }}
                            className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5"
                          >
                            <div
                              className={cn(
                                'size-7 shrink-0 overflow-hidden rounded-md border border-border',
                                itemIsSheet ? 'bg-white dark:bg-[#1E1D1A]' : 'bg-muted'
                              )}
                            >
                              <img
                                src={toPrivateThumbUrl(item.imageUrl)}
                                alt={item.title || char.name}
                                className={cn(
                                  'size-full',
                                  itemIsSheet ? 'object-contain' : 'object-cover object-top'
                                )}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium">
                                {item.title || KIND_LABEL[item.kind]}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {KIND_LABEL[item.kind]}
                              </div>
                            </div>
                            {selected && <CheckIcon className="size-3.5 text-[#19857B]" />}
                          </DropdownMenuItem>
                        )
                      })}
                    </div>
                  </>
                )}

                <DropdownMenuSeparator />
                {!char.hasSheetAnchor && (
                  <DropdownMenuItem asChild className="cursor-pointer rounded-xl px-2 py-1.5">
                    <Link
                      to="/character-sheet"
                      search={{ characterId: char.id, source: char.coverUrl }}
                      className="flex items-center gap-1.5 text-xs font-medium text-[#116E65] dark:text-[#5EEAD4]"
                    >
                      <UsersIcon className="size-3.5" />
                      <span>制作设定图</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild className="cursor-pointer rounded-xl px-2 py-1.5">
                  <Link
                    to="/cast"
                    search={{ id: char.id }}
                    className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <ContactRoundIcon className="size-3.5" />
                    <span>管理演员卡</span>
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              aria-label={`取消引用 @${char.name}`}
              onClick={() => {
                playMechanicalSwitch(0.84)
                onRemoveActor(char.name, char.id)
              }}
              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive hover:text-white"
            >
              <XIcon className="size-3" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
