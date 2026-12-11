import { useEffect, useMemo, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ContactRoundIcon,
  LoaderCircleIcon,
  PlusIcon,
  SparklesIcon,
} from 'lucide-react'
import { fetchCharacterDetailApi } from '@/lib/apiClient'
import {
  filterMentionCandidates,
  type ActiveMentionRange,
} from '@/lib/castMentions'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { playBrassDialTick } from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import { useStudioShallow } from '@/store/studioStore'
import type { CharacterItemKind, UserCharacterDTO, UserCharacterItemDTO } from '@/types/gallery'

const KIND_SHORT: Record<CharacterItemKind, string> = {
  portrait: '定妆照',
  sheet: '设定图',
  costume: '服装',
  sticker: '表情包',
  work: '作品',
  other: '其他',
}

export interface CastMentionPopoverProps {
  open: boolean
  mention: ActiveMentionRange | null
  characters: readonly UserCharacterDTO[]
  activeIndex: number
  expandedCharId: string | null
  onActiveIndexChange: (index: number) => void
  onExpandedCharChange: (charId: string | null) => void
  onSelectActor: (character: UserCharacterDTO, lookItem?: UserCharacterItemDTO | null) => void
  onClose: () => void
  placement?: 'top' | 'bottom'
  className?: string
}

export function CastMentionPopover({
  open,
  mention,
  characters,
  activeIndex,
  expandedCharId,
  onActiveIndexChange,
  onExpandedCharChange,
  onSelectActor,
  onClose,
  placement = 'top',
  className,
}: CastMentionPopoverProps) {
  const userId = useStudioShallow((s) => s.user?.id ?? null)
  const baseCandidates = useMemo(() => {
    if (!open || !mention) {
      return {
        mode: 'actors' as const,
        actors: [] as UserCharacterDTO[],
        targetActor: null as UserCharacterDTO | null,
        looks: [] as UserCharacterItemDTO[],
      }
    }
    return filterMentionCandidates(mention, characters, expandedCharId)
  }, [open, mention, characters, expandedCharId])

  const targetActorForDetail =
    open &&
    baseCandidates.mode === 'looks' &&
    baseCandidates.targetActor &&
    baseCandidates.targetActor.itemCount > (baseCandidates.targetActor.previewItems?.length ?? 0)
      ? baseCandidates.targetActor
      : null

  const detailQuery = useQuery({
    queryKey: ['user-character-detail', userId, targetActorForDetail?.id],
    enabled: Boolean(userId && targetActorForDetail),
    staleTime: 20_000,
    queryFn: () => fetchCharacterDetailApi(targetActorForDetail!.id),
  })

  const enrichedCharacters = useMemo(() => {
    if (!targetActorForDetail || !detailQuery.data?.items) return characters
    return characters.map((c) =>
      c.id === targetActorForDetail.id ? { ...c, previewItems: detailQuery.data!.items } : c
    )
  }, [characters, targetActorForDetail, detailQuery.data])

  const candidates = useMemo(() => {
    if (!open || !mention) return baseCandidates
    if (enrichedCharacters === characters) return baseCandidates
    return filterMentionCandidates(mention, enrichedCharacters, expandedCharId)
  }, [open, mention, baseCandidates, enrichedCharacters, characters, expandedCharId])

  const listRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open || !listRef.current) return
    const activeEl = listRef.current.querySelector<HTMLElement>('[data-mention-active="true"]')
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [open, activeIndex, candidates.mode, expandedCharId])

  if (!open || !mention) return null

  const positionClass =
    placement === 'top'
      ? 'bottom-full left-0 mb-2 origin-bottom-left'
      : 'top-full left-0 mt-1.5 origin-top-left'

  return (
    <div
      role="listbox"
      aria-label="选择演员"
      data-canvas-scrollable="true"
      data-canvas-interactive="true"
      onPointerDown={(e) => {
        e.stopPropagation()
      }}
      onMouseDown={(e) => {
        // 阻止点击菜单时抢走 textarea 焦点导致光标丢失
        e.preventDefault()
      }}
      className={cn(
        'atelier-glass absolute z-50 w-[min(340px,calc(100vw-2rem))] overflow-hidden rounded-[18px] border border-border/90 bg-popover/96 shadow-[0_14px_40px_rgba(15,13,10,0.18)] backdrop-blur-xl dark:border-white/14 dark:shadow-[0_16px_46px_rgba(0,0,0,0.62)]',
        positionClass,
        className
      )}
    >
      <span
        aria-hidden="true"
        className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
      />

      {candidates.mode === 'looks' && candidates.targetActor ? (
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-border/75 px-3 py-2">
            <button
              type="button"
              onClick={() => {
                playBrassDialTick()
                onExpandedCharChange(null)
                onActiveIndexChange(0)
              }}
              className="-ml-1.5 inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-foreground transition-colors hover:bg-secondary/80 hover:text-[#D9381E]"
            >
              <ChevronLeftIcon className="size-3.5" />
              <span>@{candidates.targetActor.name} 的参考图</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectActor(candidates.targetActor!, null)}
              className="cursor-pointer rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-foreground hover:bg-secondary/80"
            >
              用默认参考
            </button>
          </div>

          {detailQuery.isLoading && candidates.looks.length === 0 ? (
            <div className="flex items-center justify-center gap-2 px-3 py-5 text-xs text-muted-foreground">
              <LoaderCircleIcon className="size-3.5 animate-spin text-[#855B00] dark:text-[#F5C443]" />
              <span>加载中…</span>
            </div>
          ) : candidates.looks.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-muted-foreground">
              没有匹配的参考图，按回车使用默认参考
            </div>
          ) : (
            <div ref={listRef} className="max-h-56 overflow-y-auto p-1.5">
              {candidates.looks.map((item, idx) => {
                const active = idx === activeIndex
                const isAnchor = item.id === candidates.targetActor!.anchorItemId
                const itemIsSheet = item.kind === 'sheet'
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-mention-active={active ? 'true' : undefined}
                    onMouseEnter={() => onActiveIndexChange(idx)}
                    onClick={() => onSelectActor(candidates.targetActor!, item)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors',
                      active
                        ? 'bg-secondary/90 text-foreground'
                        : 'text-foreground/90 hover:bg-secondary/60'
                    )}
                  >
                    <div
                      className={cn(
                        'size-9 shrink-0 overflow-hidden rounded-lg border border-border/80',
                        itemIsSheet ? 'bg-white dark:bg-[#1E1D1A]' : 'bg-muted'
                      )}
                    >
                      <img
                        src={toPrivateThumbUrl(item.imageUrl)}
                        alt={item.title || candidates.targetActor!.name}
                        className={cn(
                          'size-full',
                          itemIsSheet ? 'object-contain' : 'object-cover object-top'
                        )}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold">
                          {item.title || KIND_SHORT[item.kind]}
                        </span>
                        {isAnchor && (
                          <span className="shrink-0 rounded-full bg-[#19857B]/15 px-1.5 py-0.5 text-xs font-medium leading-none text-[#116E65] dark:text-[#5EEAD4]">
                            默认
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {KIND_SHORT[item.kind]}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div>
          <div className="flex items-center justify-between gap-2 border-b border-border/75 px-3 py-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <ContactRoundIcon className="size-3.5 text-[#D9381E]" />
              <span>选择演员</span>
            </span>
            {characters.length > 0 && (
              <Link
                to="/cast"
                search={{ forge: 'image' }}
                onClick={onClose}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                <PlusIcon className="size-3" />
                <span>新建</span>
              </Link>
            )}
          </div>

          {characters.length === 0 ? (
            <div className="space-y-2.5 px-3.5 py-5 text-center">
              <p className="text-xs text-muted-foreground">还没有演员卡</p>
              <Link
                to="/cast"
                search={{ forge: 'image' }}
                onClick={onClose}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
              >
                <SparklesIcon className="size-3.5" />
                <span>新建演员卡</span>
              </Link>
            </div>
          ) : candidates.actors.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-muted-foreground">
              未找到匹配「{mention.actorQuery}」的演员卡
            </div>
          ) : (
            <div ref={listRef} className="max-h-60 overflow-y-auto p-1.5">
              {candidates.actors.map((char, idx) => {
                const active = idx === activeIndex
                const hasMultipleLooks =
                  char.itemCount > 1 || (char.previewItems?.length ?? 0) > 1
                const coverIsSheet =
                  char.previewItems?.find((it) => it.imageUrl === char.coverUrl)?.kind === 'sheet'
                return (
                  <div
                    key={char.id}
                    role="option"
                    aria-selected={active}
                    data-mention-active={active ? 'true' : undefined}
                    onMouseEnter={() => onActiveIndexChange(idx)}
                    className={cn(
                      'flex items-center gap-1 rounded-xl p-1 transition-colors',
                      active
                        ? 'bg-secondary/90 text-foreground'
                        : 'text-foreground/90 hover:bg-secondary/55'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectActor(char, null)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-1 py-0.5 text-left"
                    >
                      <div
                        className={cn(
                          'relative size-9 shrink-0 overflow-hidden rounded-lg border border-border/80',
                          coverIsSheet ? 'bg-white dark:bg-[#1E1D1A]' : 'bg-muted'
                        )}
                      >
                        <img
                          src={toPrivateThumbUrl(char.coverUrl)}
                          alt={char.name}
                          className={cn(
                            'size-full',
                            coverIsSheet ? 'object-contain' : 'object-cover object-top'
                          )}
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute right-0.5 bottom-0.5 size-2 rounded-full ring-1 ring-white dark:ring-[#191815]',
                            char.hasSheetAnchor ? 'bg-[#19857B]' : 'bg-[#E5A918]'
                          )}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold text-foreground">
                            @{char.name}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-1.5 py-0.5 text-xs font-medium leading-none',
                              char.hasSheetAnchor
                                ? 'bg-[#19857B]/15 text-[#116E65] dark:text-[#5EEAD4]'
                                : 'bg-[#E5A918]/15 text-[#855B00] dark:text-[#F5C443]'
                            )}
                          >
                            {char.hasSheetAnchor ? '设定图' : KIND_SHORT[char.anchorKind]}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {char.itemCount} 张图
                        </p>
                      </div>
                    </button>

                    {hasMultipleLooks && (
                      <button
                        type="button"
                        title="挑选其他参考图"
                        aria-label={`挑选 ${char.name} 的其他参考图`}
                        onClick={(e) => {
                          e.stopPropagation()
                          playBrassDialTick()
                          onExpandedCharChange(char.id)
                          onActiveIndexChange(0)
                        }}
                        className="group/looks inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-full border border-border/90 bg-card px-2 text-xs font-medium text-foreground/85 shadow-2xs transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)] hover:border-foreground/35 hover:bg-background hover:text-foreground active:scale-95 dark:border-white/15 dark:bg-white/[0.06] dark:hover:border-[#E5A918]/50 dark:hover:bg-[#E5A918]/15 dark:hover:text-[#F5C443]"
                      >
                        <span>选图</span>
                        <ChevronRightIcon className="size-3.5 transition-transform duration-150 group-hover/looks:translate-x-0.5" />
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {candidates.actors.length > 0 && (
            <div className="flex items-center justify-between border-t border-border/70 bg-secondary/25 px-3 py-1.5 font-mono text-xs text-muted-foreground">
              <span>↑↓ 选择 · Enter 确认</span>
              <span>→ / 选图</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
