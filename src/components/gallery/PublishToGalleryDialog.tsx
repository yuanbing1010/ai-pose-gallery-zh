import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { LoaderCircleIcon, SendIcon, ShieldCheckIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { publishToGalleryApi } from '@/lib/apiClient'
import { toast } from '@/lib/notifications'
import { toPrivateThumbUrl } from '@/lib/recipeImages'
import { isWorkshopExclusiveJob } from '@/lib/studioPromptChips'
import { useStudioShallow } from '@/store/studioStore'
import {
  formatAspectRatioLabel,
  GALLERY_CATEGORIES,
  prepareCastWorkForGallery,
} from '../../../shared/studio'
import type { GalleryItemDTO, GenerationHistoryItem } from '@/types/gallery'

export interface PublishToGalleryDialogProps {
  job: GenerationHistoryItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onPublished?: (item: GalleryItemDTO) => void
}

function PublishFormContent({
  job,
  onOpenChange,
  onPublished,
}: {
  job: GenerationHistoryItem
  onOpenChange: (open: boolean) => void
  onPublished?: (item: GalleryItemDTO) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const isWorkshopOrEditWork = isWorkshopExclusiveJob(job) || Boolean(job.snapshot?.localEdit)
  const isPromptMode = job.snapshot?.generationMode === 'prompt' && !isWorkshopOrEditWork
  const hasExtraRefs = (job.snapshot?.recipe?.extraImages?.length ?? 0) > 0
  const hasPublicRecipe = Boolean(
    job.snapshot?.recipe?.pose || job.snapshot?.recipe?.costume || job.snapshot?.recipe?.portrait
  )
  const castPrep = isPromptMode
    ? prepareCastWorkForGallery(job.snapshot?.userPrompt, job.snapshot?.castRefs)
    : null
  const hasCastRefs = Boolean(castPrep?.hasCastRefs)
  const hasAnyRefs = hasPublicRecipe || hasExtraRefs || hasCastRefs
  const userPrompt = (job.snapshot?.userPrompt || '').trim()
  const shareablePrompt = hasCastRefs ? castPrep?.reusablePrompt || '' : userPrompt
  const canSharePrompt = isPromptMode && Boolean(shareablePrompt)

  const workKindLabel = job.snapshot?.localEdit
    ? '精修作品'
    : isWorkshopOrEditWork
      ? '工坊作品'
      : isPromptMode
        ? hasCastRefs && !canSharePrompt
          ? '纯图参考'
          : hasExtraRefs
            ? '参考转绘作品'
            : '文生图作品'
        : hasPublicRecipe
          ? '参考组合作品'
          : '参考转绘作品'

  const summaryFallback =
    (job.recipeSummary || '').split(/\s*\+\s*/)[0]?.trim().slice(0, 32) || '灵感作品'
  const defaultTitle = isWorkshopOrEditWork
    ? summaryFallback
    : isPromptMode && (castPrep?.suggestedTitle || userPrompt)
      ? (castPrep?.suggestedTitle || userPrompt.replace(/\s+/g, ' ').slice(0, 32))
      : summaryFallback

  const [title, setTitle] = useState(defaultTitle)
  const [category, setCategory] = useState<string>('时尚写真')
  const [promptPublic, setPromptPublic] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  const trimmedTitle = title.trim()
  const titleEmpty = trimmedTitle.length === 0

  const handleSubmit = async () => {
    if (submitting) return
    if (!trimmedTitle) {
      toast.error('请填写作品标题')
      return
    }
    setSubmitting(true)
    try {
      const res = await publishToGalleryApi({
        jobId: job.id,
        title: trimmedTitle,
        category,
        promptPublic: canSharePrompt ? promptPublic : false,
      })
      void queryClient.invalidateQueries({ queryKey: ['gallery-mine'] })
      toast.success('已提交审核，审核通过后将在画廊展示', {
        action: {
          label: '查看投稿',
          onClick: () => void navigate({ to: '/gallery', search: { tab: 'submissions' } }),
        },
      })
      if (res.item) {
        onPublished?.(res.item)
      }
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '提交画廊失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <div className="space-y-4 py-2">
        <div className="flex items-start gap-3 rounded-2xl border border-border/80 bg-secondary/50 p-3">
          <img
            src={toPrivateThumbUrl(job.imageUrl)}
            alt={job.recipeSummary}
            className="h-24 w-20 shrink-0 rounded-xl border border-border object-cover"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full bg-foreground/8 px-2 py-0.5 text-xs font-semibold text-foreground">
                {workKindLabel}
              </span>
              <span className="font-mono text-xs text-muted-foreground">{formatAspectRatioLabel(job.aspectRatio)}</span>
              {job.profileName && (
                <span className="truncate text-xs text-muted-foreground">{job.profileName}</span>
              )}
            </div>
            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {canSharePrompt ? shareablePrompt : defaultTitle}
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="gallery-pub-title" className="text-xs font-semibold">
            作品标题
          </Label>
          <Input
            id="gallery-pub-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            aria-invalid={titleEmpty}
            placeholder="给作品起一个简洁直观的名字…"
            className="h-10 rounded-xl border-border bg-secondary/40 text-base sm:h-9 sm:text-xs dark:border-border dark:bg-secondary/40"
          />
          {titleEmpty && (
            <p className="text-xs text-destructive">请填写作品标题</p>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="publish-gallery-category" className="text-xs font-semibold">
            画廊分类
          </Label>
          <Select value={category} onValueChange={setCategory}>
            <SelectTrigger
              id="publish-gallery-category"
              className="h-9 w-full rounded-xl border-border bg-secondary/40 text-xs dark:border-border dark:bg-secondary/40"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GALLERY_CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat} className="text-xs">
                  {cat}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {canSharePrompt && (
          <div className="space-y-3 rounded-2xl border border-border/80 bg-secondary/50 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <Label htmlFor="publish-prompt-public" className="cursor-pointer text-xs font-semibold text-foreground">
                  公开我的画面描述
                </Label>
                <div className="text-xs text-muted-foreground">
                  开启后，其他用户可查看你的画面描述并一键「做同款」
                </div>
              </div>
              <Switch
                id="publish-prompt-public"
                checked={promptPublic}
                onCheckedChange={setPromptPublic}
              />
            </div>
          </div>
        )}

        {(hasAnyRefs || isWorkshopOrEditWork || !isPromptMode) && (
          <div className="flex items-start gap-2 rounded-2xl border border-border/80 bg-secondary/50 p-3 text-xs leading-relaxed text-muted-foreground">
            <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-[#19857B]" />
            <span>
              {hasCastRefs && !canSharePrompt
                ? '将以纯图参考发布，私有演员与参考图不会公开，他人可「以此图转绘」换上自己的演员创作同款。'
                : hasCastRefs
                  ? '私有演员与参考图不会公开，公开的画面描述会自动将 @演员 替换为通用称呼。'
                  : '仅公开展示成图与公开素材信息，您自行上传的私人参考图不会对外公开。'}
            </span>
          </div>
        )}
      </div>

      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => onOpenChange(false)}
          disabled={submitting}
          className="h-9 rounded-xl border-border bg-secondary/45 text-xs text-foreground hover:bg-secondary dark:border-border dark:bg-secondary/45 dark:hover:bg-secondary"
        >
          取消
        </Button>
        <Button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={submitting || titleEmpty}
          className="skin-accent-btn h-9 rounded-xl border-0 text-xs font-bold"
        >
          {submitting ? (
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          ) : (
            <SendIcon className="size-3.5" />
          )}
          <span>提交审核</span>
        </Button>
      </DialogFooter>
    </>
  )
}

export function PublishToGalleryDialog({
  job,
  open,
  onOpenChange,
  onPublished,
}: PublishToGalleryDialogProps) {
  const { publishReward, remixStep, remixReward } = useStudioShallow((s) => ({
    publishReward: s.platform.galleryPublishRewardCredits ?? 20,
    remixStep: s.platform.galleryRemixMilestoneStep ?? 3,
    remixReward: s.platform.galleryRemixRewardCredits ?? 10,
  }))
  const [lastJob, setLastJob] = useState<GenerationHistoryItem | null>(null)
  if (job && job !== lastJob) setLastJob(job)
  const renderJob = job ?? lastJob
  if (!renderJob) return null

  const rewardParts: string[] = []
  if (publishReward > 0) {
    rewardParts.push(`过审奖励 +${publishReward} 积分`)
  }
  if (remixReward > 0 && remixStep > 0) {
    rewardParts.push(`每被他人做同款满 ${remixStep} 次再返 +${remixReward} 积分`)
  }
  const rewardDescription =
    rewardParts.length > 0
      ? `审核通过后在画廊公开展示，${rewardParts.join('，')}。`
      : '审核通过后将在画廊公开展示，供其他创作者浏览与做同款。'

  return (
    <Dialog open={open && Boolean(job)} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-[540px] overflow-y-auto rounded-[20px] border border-border bg-card p-5 text-foreground shadow-2xl sm:max-w-[540px]">
        <DialogHeader className="pr-8">
          <DialogTitle className="flex items-center gap-2 text-base font-bold">
            <SparklesIcon className="size-4 text-[var(--skin-accent)]" />
            <span>投稿到画廊</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
            {rewardDescription}
          </DialogDescription>
        </DialogHeader>
        <PublishFormContent
          key={renderJob.id}
          job={renderJob}
          onOpenChange={onOpenChange}
          onPublished={onPublished}
        />
      </DialogContent>
    </Dialog>
  )
}
