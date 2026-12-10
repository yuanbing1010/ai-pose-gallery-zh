import { useState, type DragEvent } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import {
  CircleAlertIcon,
  LayersIcon,
  LoaderCircleIcon,
  LogInIcon,
  MountainIcon,
  PersonStandingIcon,
  ScissorsIcon,
  ShirtIcon,
  SparklesIcon,
  UploadIcon,
  UserRoundIcon,
} from 'lucide-react'
import { OpticalScanOverlay } from '@/components/common/OpticalScanOverlay'
import {
  ReferenceEmptyDropzone,
  ReferenceSourceBar,
} from '@/components/common/ReferenceSourceBar'
import { KineticRollText, ViewfinderButton } from '@/components/motion/SignatureBlocks'
import { BrushPickerDock } from '@/components/studio/BrushPickerDock'
import { Input } from '@/components/ui/input'
import { MOTION_SPRING_TACTILE } from '@/lib/motionTokens'
import {
  playBrassDialTick,
  playMechanicalSwitch,
} from '@/lib/tactileFoley'
import { cn } from '@/lib/utils'
import type { ExtractPresetId } from '../../../shared/characterKit'
import type {
  ImageProviderId,
  ProviderPublicInfo,
  StudioResolution,
} from '../../../shared/studio'

export type ExtractKind = 'pose' | 'costume' | 'portrait' | 'scene'
export type ExtractWorkshopMode = 'dimensions' | 'layers' | 'cutout'

export interface ExtractPresetOption {
  id: ExtractPresetId
  label: string
  hint: string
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
    hint: '去掉衣着与背景，只留动作',
    ledHex: '#D9381E',
    icon: PersonStandingIcon,
    presets: [
      { id: 'pose-mannequin', label: '3D 白模', hint: '哑光雕塑人偶，通用立体控姿' },
      { id: 'pose-sketch', label: '动作线稿', hint: '纯白底黑线速写，清晰看结构' },
    ],
  },
  {
    id: 'costume',
    code: '02',
    label: '服装',
    en: 'COSTUME',
    hint: '去掉人物，保留整套穿搭',
    ledHex: '#19857B',
    icon: ShirtIcon,
    presets: [
      { id: 'costume-mannequin', label: '人台立裁', hint: '按原图视角与画风立体还原' },
      { id: 'costume-flatlay', label: '平铺拆件', hint: '俯拍整齐展开穿搭与鞋包配饰' },
    ],
  },
  {
    id: 'portrait',
    code: '03',
    label: '人像',
    en: 'PORTRAIT',
    hint: '去衣物与杂光，保留长相与发型',
    ledHex: '#E5A918',
    icon: UserRoundIcon,
    presets: [
      { id: 'portrait-clean', label: '标准正脸', hint: '纯白底正视锁骨以上，去衣物杂光' },
      { id: 'portrait-mood', label: '原光特写', hint: '保留原图打光与氛围神态' },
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
      { id: 'scene-clean', label: '纯净空景', hint: '原机位抹除人物，自然补全背景' },
      { id: 'scene-wide', label: '广角扩景', hint: '拉远机位扩展空间，便于放全身' },
    ],
  },
]

interface ExtractLightTableConsoleProps {
  extractMode: ExtractWorkshopMode
  onExtractModeChange: (mode: ExtractWorkshopMode) => void
  layerCreditCost?: number
  hasLayerBrush?: boolean
  decomposingLayers?: boolean
  layerSpec?: string
  onLayerSpecChange?: (val: string) => void
  onStartLayerDecompose?: () => void
  cutoutCreditCost?: number
  hasCutoutBrush?: boolean
  cuttingOut?: boolean
  cutoutTarget?: string
  onCutoutTargetChange?: (val: string) => void
  onStartCutout?: () => void
  sourcePreviewUrl: string | null
  sourceBadge?: string | null
  dragOver: boolean
  selectedChannels: Record<ExtractKind, boolean>
  presetByChannel: Record<ExtractKind, string>
  isAnyRunning: boolean
  isLoggedIn: boolean
  totalCost: number
  providers: ProviderPublicInfo[]
  providersLoaded: boolean
  activeProviderId: ImageProviderId
  activeProfileId: string | null
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
  activeBrushName: string
  activeResolution?: StudioResolution | null
  resolutionOptions?: readonly { resolution: StudioResolution }[]
  hasAvailableBrush: boolean
  onOpenSourcePicker: () => void
  onDragOverChange: (over: boolean) => void
  onDropFile: (e: DragEvent<HTMLDivElement>) => void
  onPickFile: () => void
  onClearSource: () => void
  onZoomSource: () => void
  onToggleChannel: (kind: ExtractKind) => void
  onSetAllChannels: (checked: boolean) => void
  onSelectPreset: (kind: ExtractKind, presetId: string) => void
  onSelectProvider: (providerId: ImageProviderId) => void
  onSelectProfile: (providerId: ImageProviderId, profileId: string) => void
  onSelectResolution?: (resolution: StudioResolution) => void
  onStartExtract: () => void
}

/** 每个维度对应的极淡建筑线框水印 */
function ChannelBlueprintGlyph({ kind }: { kind: ExtractKind }) {
  return (
    <svg
      viewBox="0 0 88 88"
      aria-hidden="true"
      className="pointer-events-none absolute -right-2 -bottom-2 size-24 text-foreground opacity-[0.045] transition-opacity duration-300 group-hover:opacity-[0.08]"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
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
  extractMode,
  onExtractModeChange,
  layerCreditCost = 0,
  hasLayerBrush = false,
  decomposingLayers = false,
  layerSpec = '',
  onLayerSpecChange,
  onStartLayerDecompose,
  cutoutCreditCost = 0,
  hasCutoutBrush = false,
  cuttingOut = false,
  cutoutTarget = '',
  onCutoutTargetChange,
  onStartCutout,
  sourcePreviewUrl,
  sourceBadge,
  dragOver,
  selectedChannels,
  presetByChannel,
  isAnyRunning,
  isLoggedIn,
  totalCost,
  providers,
  providersLoaded,
  activeProviderId,
  activeProfileId,
  selectedProfileByProvider,
  activeBrushName,
  activeResolution,
  resolutionOptions,
  hasAvailableBrush,
  onOpenSourcePicker,
  onDragOverChange,
  onDropFile,
  onPickFile,
  onClearSource,
  onZoomSource,
  onToggleChannel,
  onSetAllChannels,
  onSelectPreset,
  onSelectProvider,
  onSelectProfile,
  onSelectResolution,
  onStartExtract,
}: ExtractLightTableConsoleProps) {
  const prefersReduced = useReducedMotion()
  const [brokenPreviewUrl, setBrokenPreviewUrl] = useState<string | null>(null)

  const activeSpecs = EXTRACT_CHANNEL_SPECS.filter((ch) => selectedChannels[ch.id])
  const selectedCount = activeSpecs.length
  const sourceLoadFailed = Boolean(sourcePreviewUrl && brokenPreviewUrl === sourcePreviewUrl)
  const showBeam = isAnyRunning && Boolean(sourcePreviewUrl) && !sourceLoadFailed

  const isLayerMode = extractMode === 'layers'
  const isCutoutMode = extractMode === 'cutout'
  const ctaDisabled =
    isAnyRunning ||
    (isLoggedIn &&
      (!sourcePreviewUrl ||
        sourceLoadFailed ||
        (isLayerMode
          ? !hasLayerBrush
          : isCutoutMode
            ? !hasCutoutBrush
            : selectedCount === 0 || !hasAvailableBrush)))

  const ctaLabel = !isLoggedIn
    ? '登录后生成'
    : !sourcePreviewUrl
      ? '请先放入参考图'
      : sourceLoadFailed
        ? '请重新选择参考图'
        : isLayerMode
          ? !hasLayerBrush
            ? providersLoaded
              ? '暂无可用画笔'
              : '加载画笔中…'
            : layerCreditCost > 0
              ? `开始拆分图层 · ${layerCreditCost} 积分`
              : '开始拆分图层'
          : isCutoutMode
            ? !hasCutoutBrush
              ? providersLoaded
                ? '暂无可用抠图画笔'
                : '加载画笔中…'
              : cutoutCreditCost > 0
                ? `一键透明抠图 · ${cutoutCreditCost} 积分`
                : '一键透明抠图'
            : selectedCount === 0
              ? '请先选择拆解维度'
              : !hasAvailableBrush
                ? providersLoaded
                  ? '暂无可用画笔'
                  : '加载画笔中…'
                : selectedCount > 1
                  ? totalCost > 0
                    ? `开始拆图（${selectedCount} 项）· ${totalCost} 积分`
                    : `开始拆图（${selectedCount} 项）`
                  : totalCost > 0
                    ? `开始拆图 · ${totalCost} 积分`
                    : '开始拆图'

  return (
    <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12 lg:gap-6">
      {/* ====================================================================
       * 左栏（5 列）：参考图取景箱（与右栏严格 items-stretch 等高）
       * ==================================================================== */}
      <section
        onDragOver={(e) => {
          e.preventDefault()
          if (!isAnyRunning) onDragOverChange(true)
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          onDragOverChange(false)
        }}
        onDrop={onDropFile}
        className={cn(
          'atelier-glass relative flex flex-col overflow-hidden rounded-[22px] transition-shadow lg:col-span-5',
          dragOver && !isAnyRunning && 'ring-2 ring-[#E5A918]'
        )}
      >
        <span
          aria-hidden="true"
          className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
        />

        <ReferenceSourceBar
          hasSource={Boolean(sourcePreviewUrl && !sourceLoadFailed)}
          sourceBadge={sourceBadge}
          disabled={isAnyRunning}
          clearTitle={isAnyRunning ? '拆图进行中暂不可清空' : '清空'}
          onPickLocal={onPickFile}
          onOpenPicker={onOpenSourcePicker}
          onClearSource={onClearSource}
        />

        {/* 中央取景视窗（自动撑满左栏剩余高度，与右栏像素齐平） */}
        <div
          className="relative flex min-h-[280px] flex-1 items-center justify-center bg-[#EAE5DA]/65 p-5 lg:min-h-[330px] dark:bg-[#161513]/85"
          style={{
            backgroundImage:
              'radial-gradient(66% 56% at 50% 42%, rgba(229,169,24,0.08) 0%, transparent 74%)',
          }}
        >
          <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 size-3 border-t-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
          <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 size-3 border-t-2 border-r-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 size-3 border-b-2 border-l-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />
          <span aria-hidden="true" className="pointer-events-none absolute right-4 bottom-4 size-3 border-r-2 border-b-2 border-[#B88300]/40 dark:border-[#E5A918]/40" />

          {sourcePreviewUrl ? (
            sourceLoadFailed ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-destructive/40 bg-card/65 px-5 py-6 text-center">
                <CircleAlertIcon className="size-7 text-destructive" />
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-foreground">参考图加载失败</div>
                  <p className="text-xs text-muted-foreground">
                    该图片链接可能已失效，请重新上传或从站内选图
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={onPickFile}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-background hover:opacity-90"
                  >
                    <UploadIcon className="size-3.5" />
                    <span>重新上传</span>
                  </button>
                  <button
                    type="button"
                    onClick={onClearSource}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground hover:bg-secondary"
                  >
                    <span>清空</span>
                  </button>
                </div>
              </div>
            ) : (
              <motion.div
                animate={
                  showBeam && !prefersReduced
                    ? { rotateX: 4, y: -3, scale: 1.01 }
                    : { rotateX: 0, y: 0, scale: 1 }
                }
                transition={MOTION_SPRING_TACTILE}
                style={{ transformPerspective: 960 }}
                className="relative inline-flex max-h-full max-w-full overflow-hidden rounded-2xl border border-border/80 bg-secondary/60 shadow-[0_22px_54px_rgba(20,18,14,0.16)] dark:border-white/12 dark:bg-[#121110]/90 dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
              >
                <button
                  type="button"
                  onClick={onZoomSource}
                  aria-label="点击放大查看参考图"
                  title="点击查看大图"
                  className="group block cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <img
                    src={sourcePreviewUrl}
                    alt="当前参考图"
                    onLoad={() => setBrokenPreviewUrl((cur) => (cur === sourcePreviewUrl ? null : cur))}
                    onError={() => setBrokenPreviewUrl(sourcePreviewUrl)}
                    className="block max-h-[372px] max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.015]"
                  />
                </button>

                <OpticalScanOverlay active={showBeam} className="rounded-2xl" />
              </motion.div>
            )
          ) : (
            <ReferenceEmptyDropzone
              title="放入参考图开始拆解"
              disabled={isAnyRunning}
              onPickLocal={onPickFile}
              onOpenPicker={onOpenSourcePicker}
            />
          )}
        </div>
      </section>

      {/* ====================================================================
       * 右栏（7 列）：巧思 2×2「四维光学分色仓」（内嵌样式拨片，零多余输入框）
       * ==================================================================== */}
      <section className="atelier-glass relative flex min-w-0 flex-col justify-between overflow-hidden rounded-[22px] p-4 sm:p-5 lg:col-span-7">
        <span
          aria-hidden="true"
          className="ks-foil-hairline pointer-events-none absolute inset-x-0 top-0 h-[1.5px]"
        />
        <div className="space-y-4">
          {/* 左操右态头：四维拆图 / 拆分图层 / 透明抠图 切换 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="拆图方式"
                className="inline-flex items-center rounded-full border border-border/80 bg-secondary/50 p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={extractMode === 'dimensions'}
                  disabled={isAnyRunning}
                  onClick={() => {
                    playMechanicalSwitch(0.98)
                    onExtractModeChange('dimensions')
                  }}
                  className={cn(
                    'h-7 cursor-pointer rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-50',
                    extractMode === 'dimensions'
                      ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  四维拆图
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isLayerMode}
                  disabled={isAnyRunning}
                  onClick={() => {
                    playMechanicalSwitch(1.04)
                    onExtractModeChange('layers')
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-50',
                    isLayerMode
                      ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <LayersIcon className="size-3.5" />
                  <span>拆分图层</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isCutoutMode}
                  disabled={isAnyRunning}
                  onClick={() => {
                    playMechanicalSwitch(1.08)
                    onExtractModeChange('cutout')
                  }}
                  className={cn(
                    'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-50',
                    isCutoutMode
                      ? 'bg-foreground text-background dark:bg-[#2A2722] dark:text-[#F5C443]'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  <ScissorsIcon className="size-3.5" />
                  <span>透明抠图</span>
                </button>
              </div>
              {extractMode === 'dimensions' && (
                <button
                  type="button"
                  disabled={isAnyRunning}
                  onClick={() => {
                    const allSelected = selectedCount === EXTRACT_CHANNEL_SPECS.length
                    playMechanicalSwitch(allSelected ? 0.94 : 1.06)
                    onSetAllChannels(!allSelected)
                  }}
                  className="inline-flex h-7 cursor-pointer items-center rounded-full border border-border/80 bg-secondary/45 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {selectedCount === EXTRACT_CHANNEL_SPECS.length ? '清空维度' : '全选'}
                </button>
              )}
            </div>
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
              {isLayerMode
                ? '最多 9 层 PNG'
                : isCutoutMode
                  ? '透明底 PNG'
                  : `已选 ${selectedCount} / ${EXTRACT_CHANNEL_SPECS.length}`}
            </span>
          </div>

          {isLayerMode ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                将画面拆分为空镜背景与独立透明前景图层，可一键打包下载 ZIP 导入 PS / Figma / 剪映，或把单层发往创作台换背景、二次组合。
              </p>
              {onLayerSpecChange && (
                <div className="space-y-2.5 rounded-[18px] border border-border/85 bg-card/75 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-foreground">指定拆分清单（选填）</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {[
                        '背景、人物、前景道具',
                        '背景、人物、帽子与配饰',
                        '背景、主体、灯具、文字标牌',
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={isAnyRunning}
                          onClick={() => {
                            playBrassDialTick()
                            onLayerSpecChange(preset)
                          }}
                          className="cursor-pointer rounded-full border border-border/80 bg-secondary/50 px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-45"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <Input
                    value={layerSpec}
                    onChange={(e) => onLayerSpecChange(e.target.value)}
                    disabled={isAnyRunning}
                    maxLength={240}
                    placeholder="留空自动识别拆分；也可指定要拆出的层（例如：背景、沙发、橘色台灯、桌上的杯子）…"
                    className="h-9 rounded-xl border-border/85 bg-background/80 text-base sm:text-xs"
                  />
                </div>
              )}
            </div>
          ) : isCutoutMode ? (
            <div className="space-y-3">
              <p className="text-xs leading-relaxed text-muted-foreground">
                精准保留发丝、衣物纹理与半透明边缘，去除杂乱背景，直接输出透明底 PNG。
              </p>
              {onCutoutTargetChange && (
                <div className="space-y-2 rounded-[18px] border border-border/85 bg-card/75 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="text-xs font-semibold text-foreground">指定抠取对象或区域（选填）</span>
                    <span className="text-xs text-muted-foreground">留空默认抠取前景主体</span>
                  </div>
                  <Input
                    value={cutoutTarget}
                    onChange={(e) => onCutoutTargetChange(e.target.value)}
                    disabled={isAnyRunning}
                    maxLength={200}
                    placeholder="例如：只抠左边的女生、只抠手里的黑色手提包、只抠桌上的咖啡杯…"
                    className="h-9 rounded-xl border-border/85 bg-background/80 text-base sm:text-xs"
                  />
                </div>
              )}
            </div>
          ) : (
          /* 2×2 维度仓：每张卡片内置输出形态拨片 */
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {EXTRACT_CHANNEL_SPECS.map((ch) => {
              const active = selectedChannels[ch.id]
              const Icon = ch.icon
              const activePreset =
                ch.presets.find((p) => p.id === presetByChannel[ch.id]) ?? ch.presets[0]!
              return (
                <div
                  key={ch.id}
                  className={cn(
                    'group relative flex flex-col justify-between overflow-hidden rounded-[18px] border p-3.5 transition-[background-color,border-color,box-shadow,opacity] duration-150',
                    active
                      ? 'border-foreground/22 bg-card opacity-100 shadow-[0_12px_28px_-18px_rgba(20,18,14,0.24)] dark:border-[#E5A918]/35 dark:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.65)]'
                      : 'border-border/80 bg-secondary/28 opacity-75 hover:border-foreground/22 hover:bg-card/85 hover:opacity-100',
                    isAnyRunning && 'opacity-75'
                  )}
                >
                  <ChannelBlueprintGlyph kind={ch.id} />

                  {/* 上半区：点击切换该维度开关 */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={active}
                    disabled={isAnyRunning}
                    onClick={() => {
                      playMechanicalSwitch(active ? 0.94 : 1.06)
                      onToggleChannel(ch.id)
                    }}
                    className="relative z-10 flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-xl border transition-colors',
                          active
                            ? 'border-foreground/12 bg-secondary/85'
                            : 'border-border/70 bg-secondary/45 text-muted-foreground'
                        )}
                      >
                        <Icon
                          className="size-4.5"
                          style={{ color: active ? ch.ledHex : undefined }}
                        />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-foreground">{ch.label}</span>
                        </div>
                        <p
                          title={active ? activePreset.hint : ch.hint}
                          className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground"
                        >
                          {active ? activePreset.hint : ch.hint}
                        </p>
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
                          disabled={isAnyRunning}
                          aria-pressed={active && isPresetActive}
                          title={preset.hint}
                          onClick={() => {
                            playBrassDialTick()
                            if (!active) onToggleChannel(ch.id)
                            onSelectPreset(ch.id, preset.id)
                          }}
                          className={cn(
                            'h-7 cursor-pointer rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed',
                            active && isPresetActive
                              ? 'border-foreground/20 bg-foreground text-background dark:border-[#E5A918]/50 dark:bg-[#E5A918]/20 dark:text-[#F5C443]'
                              : isPresetActive
                                ? 'border-foreground/35 bg-card/85 text-foreground/85 hover:border-foreground/45 hover:text-foreground dark:border-[#E5A918]/40 dark:bg-[#E5A918]/10 dark:text-foreground/90'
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
          )}
        </div>

        {/* 底部整合发令条：共享画笔抽屉 + 朱砂红主按钮 */}
        <div className="-mx-4 -mb-4 mt-5 rounded-b-[22px] border-t border-border/80 bg-card/94 px-4 py-3 backdrop-blur-xl sm:-mx-5 sm:-mb-5 sm:px-5 dark:bg-[#181715]/94">
          <BrushPickerDock
            providers={providers}
            hideUnsupported
            providersLoaded={providersLoaded}
            activeProviderId={activeProviderId}
            activeProfileId={activeProfileId}
            selectedProfileByProvider={selectedProfileByProvider}
            activeBrushName={activeBrushName}
            activeResolution={activeResolution}
            resolutionOptions={resolutionOptions}
            onSelectResolution={onSelectResolution}
            onSelectProvider={onSelectProvider}
            onSelectProfile={onSelectProfile}
            disabled={isAnyRunning}
            action={
              <ViewfinderButton
                type="button"
                tone="vermilion"
                size="lg"
                foley="none"
                disabled={ctaDisabled}
                onClick={
                  isLayerMode
                    ? onStartLayerDecompose
                    : isCutoutMode
                      ? onStartCutout
                      : onStartExtract
                }
                className="h-11 w-full px-6 @[500px]/dock:w-auto @[500px]/dock:shrink-0"
              >
                {decomposingLayers || cuttingOut || isAnyRunning ? (
                  <>
                    <LoaderCircleIcon className="size-4 shrink-0 animate-spin" />
                    <span>
                      {isLayerMode
                        ? '分层拆解中…'
                        : isCutoutMode
                          ? '正在透明抠图…'
                          : '生成中…'}
                    </span>
                  </>
                ) : !isLoggedIn ? (
                  <>
                    <LogInIcon className="size-4 shrink-0" />
                    <span>{ctaLabel}</span>
                  </>
                ) : (
                    isLayerMode
                      ? !hasLayerBrush
                      : isCutoutMode
                        ? !hasCutoutBrush
                        : !hasAvailableBrush
                  ) ? (
                  <span>{ctaLabel}</span>
                ) : (
                  <>
                    {isLayerMode ? (
                      <LayersIcon className="size-4 shrink-0" />
                    ) : isCutoutMode ? (
                      <ScissorsIcon className="size-4 shrink-0" />
                    ) : (
                      <SparklesIcon className="size-4 shrink-0" />
                    )}
                    <KineticRollText text={ctaLabel} />
                  </>
                )}
              </ViewfinderButton>
            }
          />
        </div>
      </section>
    </div>
  )
}
