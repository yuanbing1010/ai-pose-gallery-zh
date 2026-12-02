import { useEffect, useRef, useState, type DragEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import {
  ChevronDownIcon,
  FolderHeartIcon,
  ImagePlusIcon,
  ImagesIcon,
  LoaderCircleIcon,
  LogInIcon,
  MountainIcon,
  PersonStandingIcon,
  ShirtIcon,
  SparklesIcon,
  UploadIcon,
  UserRoundIcon,
  XIcon,
  ZoomInIcon,
} from 'lucide-react'
import { KineticRollText, ViewfinderButton } from '@/components/motion/SignatureBlocks'
import { ArtistStageSelector } from '@/components/studio/ArtistSprite3D'
import { STUDIO_ARTISTS } from '@/lib/artists'
import { getBrushPalette } from '@/lib/brushPalettes'
import {
  MOTION_EASE_OUT,
  MOTION_SPRING_TACTILE,
} from '@/lib/motionTokens'
import {
  playBrassDialTick,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type {
  ImageProviderId,
  ProviderPublicInfo,
} from '../../../shared/studio'

export type ExtractKind = 'pose' | 'costume' | 'portrait' | 'scene'

export interface ExtractPresetOption {
  id: string
  label: string
  hint: string
  instruction: string
}

export interface ExtractChannelSpec {
  id: ExtractKind
  code: string
  label: string
  en: string
  hint: string
  ledHex: string
  icon: typeof PersonStandingIcon
  presets: readonly ExtractPresetOption[]
}

// oxlint-disable-next-line react/only-export-components
export const EXTRACT_CHANNEL_SPECS: readonly ExtractChannelSpec[] = [
  {
    id: 'pose',
    code: '01',
    label: '姿势',
    en: 'POSE',
    hint: '剥离衣景，只留动作',
    ledHex: '#D9381E',
    icon: PersonStandingIcon,
    presets: [
      {
        id: 'pose-mannequin',
        label: '3D 白模',
        hint: '哑光灰白雕塑人偶，通用控姿',
        instruction:
          'Extract ONLY the exact human body pose, limb angles, torso twist, head tilt, hand gestures, and camera perspective from the reference image. Render a clean, featureless matte light-gray 3D articulated clay mannequin figure matching that exact posture on a plain solid neutral studio gray background (#E6E4DF). Completely remove all original clothing, hair, facial identity, accessories, and background scenery. Soft neutral studio lighting, crisp anatomical proportions, full matching framing.',
      },
      {
        id: 'pose-depth',
        label: '深度骨骼',
        hint: '高反差灰阶深度图，锁死前后遮挡',
        instruction:
          'Extract ONLY the exact human posture and spatial depth silhouette from the reference image as a clean grayscale depth map render (closer body parts bright white, farther parts darker gray) on a pure solid black background (#000000). Strip all facial features, clothing textures, patterns, hair details, and background elements. Pure smooth anatomical 3D depth relief matching the exact body pose and camera angle.',
      },
      {
        id: 'pose-sketch',
        label: '结构线稿',
        hint: '纯白纸面黑线速写，适合二次元',
        instruction:
          'Extract ONLY the exact human pose, body proportions, joint structure, and perspective from the reference image as clean black anatomical gesture lineart on a pure white paper background (#FFFFFF). Remove all clothing details, face identity, hair, shading, and background scenery. Minimal crisp construction lines suitable as a drawing pose reference.',
      },
    ],
  },
  {
    id: 'costume',
    code: '02',
    label: '服装',
    en: 'COSTUME',
    hint: '剥离人物，保留穿搭',
    ledHex: '#19857B',
    icon: ShirtIcon,
    presets: [
      {
        id: 'costume-mannequin',
        label: '正面人台',
        hint: '自动摆正正面立裁视角，鞋靴朝前',
        instruction:
          'Extract ONLY the complete outfit, garments, layering, fabric textures, colors, footwear, and wearable accessories worn by the subject in the reference image. Render it as a clean, professional 3D ghost-mannequin studio fashion catalog photograph centered on a pure solid warm-white background (#F7F6F2). CRITICAL ORIENTATION RULE: Always re-orient and reconstruct the outfit into a strictly straight-on, symmetrical FRONT-facing catalog view facing the camera — even if the reference photo is a back view, side view, or twisted pose. Keep shoes or boots placed neatly upright side-by-side in natural anatomical front-facing orientation (toes pointing forward toward the viewer, left/right shoes correctly paired, NEVER backwards heels or twisted feet). Completely remove the human head, face, hair, skin, hands, limbs, and all background scenery. Even soft studio catalog lighting.',
      },
      {
        id: 'costume-flatlay',
        label: '正面平铺',
        hint: '俯拍整齐平铺，看清全套单品',
        instruction:
          'Extract ONLY the complete outfit, garments, footwear, and wearable accessories from the reference image and arrange them neatly as a clean overhead FRONT-facing flat-lay fashion lookbook photograph on a plain warm-white studio surface (#F7F6F2). CRITICAL ORIENTATION RULE: Lay all garments flat facing upward with the front side visible (collar at top, sleeves symmetrical), and place shoes neatly upright side-by-side with toes pointing naturally downward/outward in anatomically correct left-right order (never reversed or twisted), even if the reference subject was turned away or seen from behind. Completely remove the person and original background. Crisp soft natural overhead lighting, zero clutter.',
      },
      {
        id: 'costume-back-mannequin',
        label: '背面人台',
        hint: '原图为露背或背饰时选用',
        instruction:
          'Extract ONLY the complete outfit, back garment design, layering, fabric textures, colors, footwear, and accessories from the reference image as a clean, symmetrical straight-on BACK-facing 3D ghost-mannequin studio fashion catalog photograph centered on a pure solid warm-white background (#F7F6F2). Keep the entire outfit and footwear strictly consistent from the rear view (heels facing the viewer, toes pointing away, anatomically consistent left and right shoes, never mixing front-facing feet with a back-facing garment). Completely remove the human head, hair, skin, limbs, and all background scenery. Even soft studio catalog lighting.',
      },
    ],
  },
  {
    id: 'portrait',
    code: '03',
    label: '人像',
    en: 'PORTRAIT',
    hint: '保留五官、发型与神态',
    ledHex: '#E5A918',
    icon: UserRoundIcon,
    presets: [
      {
        id: 'portrait-clean',
        label: '纯净定妆',
        hint: '影棚中性底，保留长相与发型',
        instruction:
          'Extract the subject portrait identity from the reference image: preserve the exact facial features, hairstyle, hair color, eye expression, and head proportions. Render a crisp head-and-shoulders studio portrait reference against a clean solid neutral warm-gray studio backdrop (#E8E5DE) with balanced soft editorial lighting and a simple neutral neckline, completely removing busy background distractions.',
      },
      {
        id: 'portrait-mood',
        label: '保留光影',
        hint: '留住原图打光与氛围特写',
        instruction:
          'Extract a clean close-up portrait mood and lighting reference from the subject in the reference image: faithfully preserve the hairstyle, facial charm, key-light direction, rim light, and color temperature while cleaning up distracting background clutter into a smooth cinematic studio gradient.',
      },
    ],
  },
  {
    id: 'scene',
    code: '04',
    label: '场景',
    en: 'SCENE',
    hint: '抹除人物，还原空景',
    ledHex: '#C87D20',
    icon: MountainIcon,
    presets: [
      {
        id: 'scene-clean',
        label: '纯净空景',
        hint: '自然补全人物挡住的街道建筑',
        instruction:
          'Extract ONLY the background environment, architecture, road/ground surface, interior/exterior setting, props fixed in the scene, perspective geometry, and natural environmental lighting from the reference image. Completely remove ALL foreground people, characters, human figures, and their cast shadows, seamlessly inpainting the occluded environment behind them so the entire scene is a pristine, uninhabited location plate ready to be reused as a background reference.',
      },
      {
        id: 'scene-wide',
        label: '透视底图',
        hint: '强化空间纵深与地平线结构',
        instruction:
          'Reconstruct ONLY the architectural and environmental space from the reference image as a clean, uninhabited establishing background plate with clear spatial depth, crisp road/floor geometry, and coherent architectural details. Completely remove every human subject and distracting foreground clutter while keeping the original atmosphere and perspective lines intact.',
      },
    ],
  },
]

interface ExtractLightTableConsoleProps {
  sourcePreviewUrl: string | null
  sourceBadge?: string | null
  dragOver: boolean
  selectedChannels: Record<ExtractKind, boolean>
  presetByChannel: Record<ExtractKind, string>
  isAnyRunning: boolean
  isLoggedIn: boolean
  totalCost: number
  maxBatchConcurrency: number
  providers: ProviderPublicInfo[]
  providersLoaded: boolean
  activeProviderId: ImageProviderId
  activeProfileId: string | null
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  activeBrushName: string
  hasAvailableBrush: boolean
  recentWorksCount: number
  onOpenGalleryPicker: () => void
  onOpenWorksPicker: () => void
  onDragOverChange: (over: boolean) => void
  onDropFile: (e: DragEvent<HTMLDivElement>) => void
  onPickFile: () => void
  onClearSource: () => void
  onZoomSource: () => void
  onToggleChannel: (kind: ExtractKind) => void
  onSelectPreset: (kind: ExtractKind, presetId: string) => void
  onSelectProvider: (providerId: ImageProviderId) => void
  onSelectProfile: (providerId: ImageProviderId, profileId: string) => void
  onStartExtract: () => void
}

const RULER_TICKS = Array.from({ length: 17 }, (_, i) => i)

/** 每个维度对应的精致建筑线框微缩水印，赋予 4 格暗房曝光仓一眼可辨的视觉巧思 */
function ChannelBlueprintGlyph({ kind, color }: { kind: ExtractKind; color: string }) {
  return (
    <svg
      viewBox="0 0 88 88"
      aria-hidden="true"
      className="pointer-events-none absolute -right-2 -bottom-2 size-24 opacity-[0.09] transition-opacity duration-300 group-hover:opacity-[0.16]"
      style={{ color }}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'pose' && (
        <>
          <circle cx="46" cy="18" r="7" />
          <path d="M46 25 L44 48 L34 74" />
          <path d="M44 48 L58 72" />
          <path d="M28 36 L46 31 L64 40" />
          <circle cx="44" cy="48" r="2.2" fill="currentColor" />
        </>
      )}
      {kind === 'costume' && (
        <>
          <path d="M32 22 L44 16 L56 22" />
          <path d="M24 30 L32 22 L38 28 L50 28 L56 22 L64 30 L58 42 L54 40 L56 72 L32 72 L34 40 L30 42 Z" />
          <line x1="44" y1="28" x2="44" y2="72" strokeDasharray="3 3" />
        </>
      )}
      {kind === 'portrait' && (
        <>
          <circle cx="44" cy="36" r="15" />
          <path d="M22 72 C24 58 34 54 44 54 C54 54 64 58 66 72" />
          <path d="M28 24 L28 18 L34 18 M60 24 L60 18 L54 18" />
        </>
      )}
      {kind === 'scene' && (
        <>
          <rect x="16" y="20" width="56" height="44" rx="4" />
          <path d="M16 54 L34 38 L48 50 L58 42 L72 54" />
          <circle cx="56" cy="31" r="4" />
          <line x1="16" y1="64" x2="36" y2="52" strokeDasharray="3 3" />
          <line x1="72" y1="64" x2="52" y2="52" strokeDasharray="3 3" />
        </>
      )}
    </svg>
  )
}

export function ExtractLightTableConsole({
  sourcePreviewUrl,
  sourceBadge,
  dragOver,
  selectedChannels,
  presetByChannel,
  isAnyRunning,
  isLoggedIn,
  totalCost,
  maxBatchConcurrency,
  providers,
  providersLoaded,
  activeProviderId,
  activeProfileId,
  selectedProfileByProvider,
  activeBrushName,
  hasAvailableBrush,
  recentWorksCount,
  onOpenGalleryPicker,
  onOpenWorksPicker,
  onDragOverChange,
  onDropFile,
  onPickFile,
  onClearSource,
  onZoomSource,
  onToggleChannel,
  onSelectPreset,
  onSelectProvider,
  onSelectProfile,
  onStartExtract,
}: ExtractLightTableConsoleProps) {
  const prefersReduced = useReducedMotion()
  const dockRef = useRef<HTMLDivElement | null>(null)
  const [brushDrawerOpen, setBrushDrawerOpen] = useState(false)

  const activeSpecs = EXTRACT_CHANNEL_SPECS.filter((ch) => selectedChannels[ch.id])
  const selectedCount = activeSpecs.length
  const showBeam = isAnyRunning && Boolean(sourcePreviewUrl)
  const effectiveBrushOpen = isAnyRunning ? false : brushDrawerOpen

  const activeProviderInfo = providers.find((p) => p.providerId === activeProviderId)
  const activeEnabledModels = (activeProviderInfo?.models ?? []).filter((m) => m.enabled)
  const activeModelIdx = activeProfileId
    ? Math.max(
        0,
        activeEnabledModels.findIndex((m) => m.profileId === activeProfileId)
      )
    : 0
  const activeBrushPalette =
    activeEnabledModels.length > 0 ? getBrushPalette(activeModelIdx) : null
  const activeBrushColor = activeBrushPalette?.hex || '#E5A918'

  useEffect(() => {
    if (!brushDrawerOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBrushDrawerOpen(false)
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (
        target.closest('[data-radix-popper-content-wrapper]') ||
        target.closest('[role="dialog"]')
      ) {
        return
      }
      if (dockRef.current && !dockRef.current.contains(target)) {
        setBrushDrawerOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
    }
  }, [brushDrawerOpen])

  return (
    <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12 lg:gap-6">
      {/* ====================================================================
       * 左栏（5 列）：原型图暗房取景箱（与右栏严格 items-stretch 等高）
       * ==================================================================== */}
      <section
        onDragOver={(e) => {
          e.preventDefault()
          onDragOverChange(true)
        }}
        onDragLeave={() => onDragOverChange(false)}
        onDrop={onDropFile}
        className={cn(
          'atelier-glass relative flex flex-col overflow-hidden rounded-[22px] transition-shadow lg:col-span-5',
          dragOver && 'ring-2 ring-[#E5A918]'
        )}
      >
        <span
          aria-hidden="true"
          className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
        />

        {/* 左操右态顶栏：左标题 + 本地/画廊/作品集三源直达，右来源与缩放清空 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-sm font-bold tracking-tight text-foreground">原型图</span>
            <button
              type="button"
              onClick={onPickFile}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65"
            >
              <UploadIcon className="size-3 text-[#B88300] dark:text-[#E5A918]" />
              <span>本地</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playBrassDialTick()
                onOpenGalleryPicker()
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65"
            >
              <ImagesIcon className="size-3 text-[#19857B] dark:text-[#4FD1C5]" />
              <span>画廊</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playBrassDialTick()
                onOpenWorksPicker()
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-full border border-border/85 bg-secondary/55 px-2.5 text-xs font-medium text-foreground transition-colors hover:border-[#E5A918]/65"
            >
              <FolderHeartIcon className="size-3 text-[#D9381E] dark:text-[#FF7A63]" />
              <span>作品集</span>
              {recentWorksCount > 0 && (
                <span className="font-mono text-xs opacity-65 tabular-nums">{recentWorksCount}</span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {sourcePreviewUrl ? (
              <>
                {sourceBadge && (
                  <span className="hidden rounded-full bg-secondary/75 px-2 py-0.5 text-xs text-muted-foreground sm:inline">
                    {sourceBadge}
                  </span>
                )}
                <button
                  type="button"
                  aria-label="放大查看原型图"
                  title="查看大图"
                  onClick={onZoomSource}
                  className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/50 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                >
                  <ZoomInIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="清空当前原型图"
                  title="清空"
                  onClick={onClearSource}
                  className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-secondary/50 text-muted-foreground transition-colors hover:border-destructive/60 hover:text-destructive"
                >
                  <XIcon className="size-3.5" />
                </button>
              </>
            ) : (
              <span className="font-mono text-xs text-muted-foreground">拖拽 / Ctrl+V</span>
            )}
          </div>
        </div>

        {/* 中央暗房光学取景视窗（自动撑满左栏剩余高度，与右栏像素齐平） */}
        <div
          className="relative flex min-h-[340px] flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 lg:min-h-[400px] dark:bg-[#141419]/85"
          style={{
            backgroundImage:
              'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.09) 0%, rgba(217,56,30,0.02) 52%, transparent 76%)',
          }}
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-2.5 flex items-end justify-between opacity-40"
          >
            {RULER_TICKS.map((tick) => (
              <span
                key={tick}
                className={cn(
                  'w-px bg-foreground/40',
                  tick % 4 === 0 ? 'h-2.5 bg-[#B88300] dark:bg-[#E5A918]' : 'h-1.5'
                )}
              />
            ))}
          </div>

          <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-3.5 border-t-2 border-l-2 border-[#B88300]/45 dark:border-[#E5A918]/45" />
          <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-3.5 border-t-2 border-r-2 border-[#B88300]/45 dark:border-[#E5A918]/45" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-3.5 border-b-2 border-l-2 border-[#B88300]/45 dark:border-[#E5A918]/45" />
          <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-3.5 border-r-2 border-b-2 border-[#B88300]/45 dark:border-[#E5A918]/45" />

          {/* 右侧边缘色标分束灯带：实时亮起已勾选维度的分色光点，呼应右侧 4 个曝光仓 */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 flex-col gap-2 lg:flex"
          >
            {EXTRACT_CHANNEL_SPECS.map((ch) => {
              const on = selectedChannels[ch.id]
              return (
                <span
                  key={ch.id}
                  className="h-5 w-1 rounded-full transition-opacity duration-200"
                  style={{
                    backgroundColor: on ? ch.ledHex : 'rgba(140,134,124,0.22)',
                    opacity: on ? 0.9 : 0.45,
                  }}
                />
              )
            })}
          </div>

          {sourcePreviewUrl ? (
            <motion.div
              animate={
                showBeam && !prefersReduced
                  ? { rotateX: 4, y: -3, scale: 1.01 }
                  : { rotateX: 0, y: 0, scale: 1 }
              }
              transition={MOTION_SPRING_TACTILE}
              style={{ transformPerspective: 960 }}
              className="relative inline-flex max-h-full max-w-full overflow-hidden rounded-2xl border border-border/80 bg-black/90 shadow-[0_22px_54px_rgba(0,0,0,0.35)] dark:border-white/12 dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
            >
              <img
                src={sourcePreviewUrl}
                alt="当前原型图"
                className="block max-h-[372px] max-w-full object-contain"
              />

              {showBeam && (
                <div className="pointer-events-none absolute inset-0 overflow-hidden">
                  {prefersReduced ? (
                    <div className="absolute inset-0 rounded-2xl ring-2 ring-inset ring-[#E5A918]/75" />
                  ) : (
                    <motion.div
                      initial={{ y: '-100%' }}
                      animate={{ y: '0%' }}
                      transition={{
                        duration: 2.1,
                        repeat: Infinity,
                        repeatType: 'reverse',
                        ease: 'easeInOut',
                      }}
                      className="absolute inset-0 flex flex-col justify-end"
                    >
                      <div className="h-20 w-full bg-gradient-to-b from-transparent via-[#E5A918]/28 to-[#E5A918]/12" />
                      <div className="h-[2.5px] w-full bg-gradient-to-r from-[#E5A918] via-[#FFF4D2] to-[#D9381E] shadow-[0_0_16px_rgba(229,169,24,0.9)]" />
                    </motion.div>
                  )}
                </div>
              )}
            </motion.div>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-foreground/20 bg-card/45 px-5 py-6 text-center dark:border-white/15 dark:bg-white/[0.025]">
              <button
                type="button"
                onClick={onPickFile}
                className="group flex cursor-pointer flex-col items-center gap-3 focus:outline-none"
              >
                <div className="relative flex size-16 items-center justify-center rounded-full border border-[#E5A918]/45 bg-gradient-to-br from-white via-[#F4F0E6] to-[#E8E2D5] shadow-[0_12px_28px_rgba(20,18,14,0.12)] transition-transform duration-200 group-hover:scale-105 dark:from-[#2B2B34] dark:via-[#1E1E25] dark:to-[#16161C]">
                  <span
                    aria-hidden="true"
                    className="absolute size-11 rounded-full border border-dashed border-[#855B00]/30 dark:border-[#E5A918]/35"
                  />
                  <ImagePlusIcon className="relative z-10 size-5 text-[#855B00] dark:text-[#F5C443]" />
                </div>

                <div className="space-y-1.5">
                  <div className="ed-display-serif text-lg text-foreground sm:text-xl">
                    放入原型图开始拆解
                  </div>
                  <p className="ed-editorial-prose max-w-xs text-xs text-muted-foreground">
                    点击上传、直接拖入或 Ctrl+V 粘贴，也可从站内挑图
                  </p>
                </div>
              </button>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    onOpenGalleryPicker()
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/70"
                >
                  <ImagesIcon className="size-3.5 text-[#19857B] dark:text-[#4FD1C5]" />
                  <span>从灵感画廊挑一张</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playBrassDialTick()
                    onOpenWorksPicker()
                  }}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border/90 bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:border-[#E5A918]/70"
                >
                  <FolderHeartIcon className="size-3.5 text-[#D9381E] dark:text-[#FF7A63]" />
                  <span>从作品集选一张</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
       * 右栏（7 列）：巧思 2×2「四维光学分色仓」（内嵌样式拨片，零多余输入框）
       * ==================================================================== */}
      <section className="atelier-glass flex min-w-0 flex-col justify-between rounded-[22px] p-4 sm:p-5 lg:col-span-7">
        <div className="space-y-4">
          {/* 左操右态头 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold tracking-tight text-foreground sm:text-base">
                四维光学分色台
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                点亮想要拆解的维度并选择输出形态，单项失败自动全额退还积分
              </p>
            </div>
            <span className="rounded-full border border-border/80 bg-secondary/55 px-3 py-1 font-mono text-xs font-semibold text-foreground tabular-nums">
              已选 {selectedCount} / {EXTRACT_CHANNEL_SPECS.length}
            </span>
          </div>

          {/* 2×2 精密曝光仓：每张卡片内置该维度的输出形态拨片 + 建筑线框水印 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {EXTRACT_CHANNEL_SPECS.map((ch) => {
              const active = selectedChannels[ch.id]
              const Icon = ch.icon
              return (
                <div
                  key={ch.id}
                  style={
                    active
                      ? {
                          borderColor: `${ch.ledHex}78`,
                        }
                      : undefined
                  }
                  className={cn(
                    'group relative flex flex-col justify-between overflow-hidden rounded-[18px] border p-3.5 transition-[background-color,border-color,box-shadow,opacity] duration-150',
                    active
                      ? 'bg-card opacity-100 shadow-[0_12px_28px_-18px_rgba(20,18,14,0.28)] dark:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.65)]'
                      : 'border-border/80 bg-secondary/28 opacity-80 hover:border-foreground/25 hover:bg-card/85 hover:opacity-100'
                  )}
                >
                  {/* 激活态顶部 2px 分色指示微棱 */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px] transition-opacity duration-200"
                    style={{
                      backgroundColor: ch.ledHex,
                      opacity: active ? 0.9 : 0,
                    }}
                  />

                  <ChannelBlueprintGlyph kind={ch.id} color={ch.ledHex} />

                  {/* 上半区：点击切换该维度开关 */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    onClick={() => {
                      playMechanicalSwitch(active ? 0.94 : 1.06)
                      onToggleChannel(ch.id)
                    }}
                    className="relative z-10 flex w-full cursor-pointer items-start justify-between gap-2 text-left focus:outline-none"
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-xl border transition-colors',
                          active
                            ? 'border-foreground/12 bg-secondary/85'
                            : 'border-border/70 bg-secondary/45'
                        )}
                      >
                        <Icon
                          className="size-4.5"
                          style={{ color: active ? ch.ledHex : undefined }}
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs text-muted-foreground tabular-nums">
                            {ch.code}
                          </span>
                          <span className="text-sm font-bold text-foreground">{ch.label}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">{ch.hint}</p>
                      </div>
                    </div>

                    <span
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors',
                        active
                          ? 'border-foreground/15 bg-secondary/80 text-foreground'
                          : 'border-border/70 bg-transparent text-muted-foreground'
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full"
                        style={{
                          backgroundColor: active ? ch.ledHex : 'rgba(130,126,118,0.35)',
                        }}
                      />
                      <span>{active ? '已选' : '点选'}</span>
                    </span>
                  </button>

                  {/* 下半区：内置样式拨片（点选任意样式时若该维度未亮起则自动点亮） */}
                  <div className="relative z-10 mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-border/65 pt-2.5">
                    {ch.presets.map((preset) => {
                      const isPresetActive = presetByChannel[ch.id] === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.hint}
                          onClick={() => {
                            playBrassDialTick()
                            if (!active) onToggleChannel(ch.id)
                            onSelectPreset(ch.id, preset.id)
                          }}
                          className={cn(
                            'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors',
                            active && isPresetActive
                              ? 'border-foreground/20 bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                              : 'border-border/75 bg-secondary/40 text-muted-foreground hover:border-foreground/25 hover:text-foreground'
                          )}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 底部整合发令条：画笔选择 + 并发接力提示 + 朱砂红主按钮 */}
        <div ref={dockRef} className="relative mt-5 border-t border-border/75 pt-4">
          <AnimatePresence>
            {effectiveBrushOpen && (
              <motion.div
                initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }}
                animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.985 }}
                transition={{ duration: 0.18, ease: MOTION_EASE_OUT }}
                className="atelier-glass @container/controls absolute inset-x-0 bottom-full z-40 mb-3 max-h-[min(56dvh,400px)] overflow-y-auto overscroll-contain rounded-[20px] p-3.5 shadow-[0_-18px_60px_rgba(0,0,0,0.28)] sm:p-4 dark:shadow-[0_-18px_64px_rgba(0,0,0,0.68)]"
              >
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/80 pb-2">
                  <span className="text-xs font-bold tracking-tight text-foreground">
                    选择拆图画笔
                  </span>
                  <button
                    type="button"
                    aria-label="收起画笔选择"
                    onClick={() => setBrushDrawerOpen(false)}
                    className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full bg-secondary/80 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <ChevronDownIcon className="size-4" />
                  </button>
                </div>

                <ArtistStageSelector
                  artists={STUDIO_ARTISTS}
                  providers={providers}
                  providersLoaded={providersLoaded}
                  selectedProvider={activeProviderId}
                  selectedProfileId={activeProfileId}
                  selectedProfileByProvider={selectedProfileByProvider}
                  studioMode="recipe"
                  textFallbackEnabled={false}
                  activeBrushColorHex={activeBrushPalette?.hex}
                  activeBrushGlowHex={activeBrushPalette?.glowHex}
                  onSelectProvider={onSelectProvider}
                  onSelectProfile={(providerId, profileId) => {
                    onSelectProfile(providerId, profileId)
                  }}
                />
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:flex-nowrap">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                title={activeBrushName}
                onClick={() => {
                  playBrassDialTick()
                  setBrushDrawerOpen((o) => !o)
                }}
                className={cn(
                  'inline-flex h-10 min-w-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-colors',
                  effectiveBrushOpen
                    ? 'border-[#E5A918]/70 bg-[#E5A918]/18 text-[#855B00] dark:text-[#F5C443]'
                    : 'border-border/85 bg-secondary/55 text-foreground hover:border-foreground/30'
                )}
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: activeBrushColor }}
                />
                <span className="max-w-[180px] truncate">{activeBrushName}</span>
                <ChevronDownIcon
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                    effectiveBrushOpen && 'rotate-180'
                  )}
                />
              </button>

              {selectedCount > maxBatchConcurrency && (
                <span className="hidden text-xs text-muted-foreground xl:inline">
                  每批并发 {maxBatchConcurrency} 项，其余自动接力
                </span>
              )}
            </div>

            <ViewfinderButton
              type="button"
              tone="vermilion"
              size="md"
              foley="shutter"
              disabled={isAnyRunning || selectedCount === 0 || !hasAvailableBrush}
              onClick={onStartExtract}
              className="flex-1 px-6 sm:flex-initial"
            >
              {isAnyRunning ? (
                <>
                  <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
                  <span>拆图中…</span>
                </>
              ) : !isLoggedIn ? (
                <>
                  <LogInIcon className="size-4 shrink-0" />
                  <KineticRollText
                    text={`登录开始拆图${totalCost > 0 ? ` · ${selectedCount} 项（${totalCost} 积分）` : ''}`}
                  />
                </>
              ) : (
                <>
                  <SparklesIcon className="size-4 shrink-0" />
                  <KineticRollText text={`开始拆图 · ${selectedCount} 项（${totalCost} 积分）`} />
                </>
              )}
            </ViewfinderButton>
          </div>
        </div>
      </section>
    </div>
  )
}
