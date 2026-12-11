import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  LoaderCircleIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  fetchAdminSettingsApi,
  updateAdminSettingsApi,
} from '@/lib/adminApiClient'
import { toast } from '@/lib/notifications'
import type {
  PlatformConfig,
  PromptConstraintCondition,
  PromptConstraintItem,
  PromptTemplateConfig,
} from '@/types/gallery'
import {
  EXTRACT_PRESET_META,
  SHEET_ADDONS,
  SHEET_LAYOUTS,
  SHEET_POSE_SPECS,
  STICKER_STYLES,
  createDefaultToolPromptTemplates,
  mergeToolPromptTemplates,
  type ExtractPresetId,
  type SheetAddonId,
  type SheetLayoutId,
  type SheetPoseSpecId,
  type StickerStyleId,
  type ToolPromptTemplatesConfig,
} from '../../../../shared/characterKit'
import {
  NONE_STYLE_PRESET,
  PROMPT_CONSTRAINT_CONDITION_OPTIONS,
  buildRecipePrompt,
  createDefaultPromptTemplate,
  getEffectiveStyleCatalog,
  getEffectiveStyleCategories,
  getEffectiveStyleSubcategories,
  mergePromptTemplate,
} from '../../../../shared/studio'
import {
  AdminBadge,
  AdminField,
  AdminPageHeader,
  AdminPanel,
} from '../AdminPrimitives'
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_SELECT_CLS,
  type AdminConfirmAction,
} from '../auditHelpers'

interface AdminPromptsTabProps {
  reloadTick: number
  onLoadingChange: (loading: boolean) => void
  onConfirm: (action: AdminConfirmAction) => void
  onRefreshBootstrap: () => Promise<void>
  onDirtyChange?: (dirty: boolean) => void
}

type PromptTemplateStringKey = Exclude<keyof PromptTemplateConfig, 'constraints'>

export function AdminPromptsTab({
  reloadTick,
  onLoadingChange,
  onConfirm,
  onRefreshBootstrap,
  onDirtyChange,
}: AdminPromptsTabProps) {
  const [platformCfg, setPlatformCfg] = useState<PlatformConfig | null>(null)
  const [savedPlatformJson, setSavedPlatformJson] = useState('')
  const [savingPlatform, setSavingPlatform] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [activePromptSection, setActivePromptSection] = useState<
    'recipe' | 'sheet' | 'stickers' | 'extract'
  >('recipe')

  const [previewStyleKey, setPreviewStyleKey] = useState<string>('')
  const [previewAllowFaceStyleShift, setPreviewAllowFaceStyleShift] = useState(false)
  const [previewAllowPoseStyleShift, setPreviewAllowPoseStyleShift] = useState(false)
  const [previewScenario, setPreviewScenario] = useState<
    'all' | 'with_extra' | 'no_portrait' | 'no_costume' | 'portrait_only' | 'pose_only'
  >('all')

  const loadData = useCallback(async () => {
    onLoadingChange(true)
    setLoadError('')
    try {
      const res = await fetchAdminSettingsApi()
      setPlatformCfg(res.platform)
      setSavedPlatformJson(JSON.stringify(res.platform))
    } catch (err) {
      const msg = err instanceof Error ? err.message : '加载提示词模板配置失败'
      setLoadError(msg)
      toast.error(msg)
    } finally {
      onLoadingChange(false)
    }
  }, [onLoadingChange])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadData, reloadTick])

  const deferredPlatformCfg = useDeferredValue(platformCfg)

  const platformDirty = useMemo(
    () =>
      Boolean(
        deferredPlatformCfg &&
          savedPlatformJson &&
          JSON.stringify(deferredPlatformCfg) !== savedPlatformJson
      ),
    [deferredPlatformCfg, savedPlatformJson]
  )

  useEffect(() => {
    onDirtyChange?.(platformDirty)
    return () => onDirtyChange?.(false)
  }, [platformDirty, onDirtyChange])

  const styleCategories = useMemo(
    () => (deferredPlatformCfg ? getEffectiveStyleCategories(deferredPlatformCfg) : []),
    [deferredPlatformCfg]
  )
  const styleSubcategories = useMemo(
    () => (deferredPlatformCfg ? getEffectiveStyleSubcategories(deferredPlatformCfg) : []),
    [deferredPlatformCfg]
  )
  const styleCategoryMap = useMemo(
    () => new Map(styleCategories.map((c) => [c.id, c])),
    [styleCategories]
  )
  const styleSubcategoryMap = useMemo(
    () => new Map(styleSubcategories.map((s) => [s.id, s])),
    [styleSubcategories]
  )
  const styleCatalog = useMemo(
    () => (deferredPlatformCfg ? getEffectiveStyleCatalog(deferredPlatformCfg) : []),
    [deferredPlatformCfg]
  )

  const effectivePreviewStyle =
    previewStyleKey === 'none' || styleCatalog.some((s) => s.id === previewStyleKey)
      ? previewStyleKey
      : styleCatalog[0]?.id || 'none'

  const samplePrompt = useMemo(() => {
    if (!deferredPlatformCfg) return ''
    const sampleRecipe = {
      portrait:
        previewScenario === 'all' ||
        previewScenario === 'with_extra' ||
        previewScenario === 'no_costume' ||
        previewScenario === 'portrait_only'
          ? {
              id: 'sample-p',
              分区: '正脸',
              发长: '短发',
              发型名称: '示例发型',
              标题: '示例人像',
              宽: 512,
              高: 512,
              字节数: 1024,
              精选: false,
              热门: false,
              缩略图: '',
              原图: '',
              检索: '',
            }
          : null,
      costume:
        previewScenario === 'all' ||
        previewScenario === 'with_extra' ||
        previewScenario === 'no_portrait'
          ? {
              id: 'sample-c',
              分类: '日常',
              服装名称: '示例服装',
              标签: [],
              关键词: '',
              缩略图: '',
              预览图: '',
              原图: '',
              检索: '',
            }
          : null,
      pose:
        previewScenario === 'all' ||
        previewScenario === 'with_extra' ||
        previewScenario === 'no_portrait' ||
        previewScenario === 'no_costume' ||
        previewScenario === 'pose_only'
          ? {
              id: 'sample-pose',
              体系: '全身',
              姿势编号: 'P001',
              分类: '站姿',
              姿势名称: '示例姿势',
              角度: '正面',
              缩略图: '',
              原图: '',
              检索: '',
            }
          : null,
      extraImages:
        previewScenario === 'with_extra'
          ? [{ id: 'sample-extra', name: '场景道具', url: '' }]
          : [],
    }
    return buildRecipePrompt(sampleRecipe, effectivePreviewStyle, {
      prefix: deferredPlatformCfg.defaultPromptPrefix,
      suffix: deferredPlatformCfg.defaultPromptSuffix,
      negativePrompt: deferredPlatformCfg.defaultNegativePrompt,
      promptTemplate: deferredPlatformCfg.promptTemplate,
      poseSanitize: deferredPlatformCfg.poseSanitize,
      allowFaceStyleShift: previewAllowFaceStyleShift,
      allowPoseStyleShift: previewAllowPoseStyleShift,
      styleCategories,
      styleSubcategories,
      stylePresets: styleCatalog,
    })
  }, [
    deferredPlatformCfg,
    effectivePreviewStyle,
    previewAllowFaceStyleShift,
    previewAllowPoseStyleShift,
    previewScenario,
    styleCatalog,
    styleCategories,
    styleSubcategories,
  ])

  if (!platformCfg) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          eyebrow="SECTION 09 // PROMPT TEMPLATES"
          title="提示词模板"
          description={loadError ? '加载提示词模板与约束配置失败。' : '正在加载提示词模板与约束配置…'}
        />
        {loadError && (
          <div className="flex items-center justify-between gap-3 border border-red-500/50 bg-red-500/5 px-4 py-3 text-xs text-red-700 dark:text-red-300">
            <span>{loadError}</span>
            <Button type="button" size="sm" variant="outline" className={ADMIN_BTN_CLS} onClick={() => void loadData()}>
              重试加载
            </Button>
          </div>
        )}
      </div>
    )
  }

  const handleSavePrompts = async () => {
    setSavingPlatform(true)
    try {
      const res = await updateAdminSettingsApi({
        defaultPromptPrefix: platformCfg.defaultPromptPrefix,
        defaultPromptSuffix: platformCfg.defaultPromptSuffix,
        defaultNegativePrompt: platformCfg.defaultNegativePrompt,
        promptTemplate: platformCfg.promptTemplate,
        toolPrompts: platformCfg.toolPrompts,
      })
      setPlatformCfg(res.platform)
      setSavedPlatformJson(JSON.stringify(res.platform))
      await onRefreshBootstrap()
      toast.success('提示词模板配置已保存')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存提示词模板失败')
    } finally {
      setSavingPlatform(false)
    }
  }

  const tpl = mergePromptTemplate(platformCfg.promptTemplate, {
    preserveWhitespace: true,
  })
  const toolTpl = mergeToolPromptTemplates(platformCfg.toolPrompts, {
    preserveWhitespace: true,
  })

  const updateToolTpl = (next: ToolPromptTemplatesConfig) => {
    setPlatformCfg({
      ...platformCfg,
      toolPrompts: next,
    })
  }

  const updateTplField = (key: PromptTemplateStringKey, value: string) => {
    setPlatformCfg({
      ...platformCfg,
      promptTemplate: {
        ...tpl,
        [key]: value,
      },
    })
  }

  const updateConstraints = (nextConstraints: PromptConstraintItem[]) => {
    setPlatformCfg({
      ...platformCfg,
      promptTemplate: {
        ...tpl,
        constraints: nextConstraints,
      },
    })
  }

  const addConstraint = () => {
    updateConstraints([
      ...tpl.constraints,
      {
        id: `c_${crypto.randomUUID().slice(0, 8)}`,
        condition: 'always',
        text: '',
        enabled: true,
      },
    ])
  }

  const updateConstraintAt = (index: number, patch: Partial<PromptConstraintItem>) => {
    updateConstraints(
      tpl.constraints.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    )
  }

  const moveConstraint = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= tpl.constraints.length) return
    const next = [...tpl.constraints]
    ;[next[index], next[target]] = [next[target], next[index]]
    updateConstraints(next)
  }

  const removeConstraint = (index: number) => {
    updateConstraints(tpl.constraints.filter((_, idx) => idx !== index))
  }

  type PromptTemplateFieldMeta = {
    key: PromptTemplateStringKey
    label: string
    rows?: number
    hint: string
    colSpan2?: boolean
  }

  const standardFields: PromptTemplateFieldMeta[] = [
    {
      key: 'intro',
      label: '开篇总指令',
      rows: 2,
      hint: '支持 {{总数}} {{参考图序}} {{媒介}}',
      colSpan2: true,
    },
    {
      key: 'poseClause',
      label: '• 姿势规则（严格模式）',
      rows: 2,
      hint: '支持 {{姿势图}}（自动附带脱敏后的名称）',
    },
    {
      key: 'costumeClause',
      label: '• 服装规则（传了服装图时）',
      rows: 2,
      hint: '支持 {{服装图}}',
    },
    {
      key: 'portraitClause',
      label: '• 人物外貌规则（传了人像图时）',
      rows: 2,
      hint: '支持 {{人像图}}',
    },
    {
      key: 'portraitOwnOutfitClause',
      label: '• 人物原穿搭补充（未选服装图时自动追加）',
      rows: 2,
      hint: '支持 {{人像图}}',
    },
    {
      key: 'facelessClause',
      label: '• 无人像展示规则（仅传姿势 + 服装时）',
      rows: 2,
      hint: '无独立人像的服装展示场景',
    },
    {
      key: 'defaultPersonClause',
      label: '• 无人像兜底规则（其余无人像组合）',
      rows: 2,
      hint: '如仅姿势图或附图时生成普通清晰人物',
    },
    {
      key: 'extraClause',
      label: '• 补充参考规则（有额外附图时）',
      rows: 2,
      hint: '支持 {{附图列表}}',
      colSpan2: true,
    },
  ]

  const adaptiveFields: PromptTemplateFieldMeta[] = [
    {
      key: 'adaptiveCostumeClause',
      label: '• 服装跨画风适配（替代服装规则）',
      rows: 2,
      hint: '支持 {{服装图}}',
    },
    {
      key: 'adaptivePortraitClause',
      label: '• 人物跨画风适配（替代外貌规则）',
      rows: 2,
      hint: '支持 {{人像图}}',
    },
    {
      key: 'adaptiveStyleSuffix',
      label: '• 画风跟随附加指令（追加于「• 风格：」段尾）',
      rows: 2,
      hint: '统一提示人物外貌与服饰适配目标风格',
      colSpan2: true,
    },
  ]

  const adaptivePoseFields: PromptTemplateFieldMeta[] = [
    {
      key: 'adaptivePoseClause',
      label: '• 姿势适配规则（替代严格姿势规则）',
      rows: 3,
      hint: '传了姿势图且开启「姿势适配」时生效；支持 {{姿势图}}',
      colSpan2: true,
    },
    {
      key: 'adaptiveNoPoseRecompositionClause',
      label: '• 构图释放补充（未传姿势图且开启姿势适配时追加）',
      rows: 2,
      hint: '释放人像原图机位与站姿；支持 {{人像图}}',
    },
    {
      key: 'adaptivePoseStyleSuffix',
      label: '• 画风交互优先指令（追加于「• 风格：」段尾）',
      rows: 2,
      hint: '优先该画风视角与交互并复用现有双臂',
    },
  ]

  const renderFieldGrid = (fields: PromptTemplateFieldMeta[]) => (
    <div className="grid gap-3.5 sm:grid-cols-2">
      {fields.map((f) => (
        <div
          key={f.key}
          className={`space-y-1 ${f.colSpan2 ? 'sm:col-span-2' : ''}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-bold">{f.label}</label>
            <span className="font-mono text-xs text-zinc-500">{f.hint}</span>
          </div>
          <Textarea
            rows={f.rows ?? 2}
            value={tpl[f.key]}
            onChange={(e) => updateTplField(f.key, e.target.value)}
            className="rounded-none font-mono text-xs leading-relaxed"
          />
        </div>
      ))}
    </div>
  )

  return (
    <div className="space-y-6">
      <AdminPageHeader
        eyebrow="SECTION 09 // PROMPT TEMPLATES"
        title="提示词模板"
        description="统一管理创作台、角色设定、表情包与逆向拆图的服务端提示词模板，修改保存后立即生效且不下发至前端。"
      />

      <div className="flex flex-wrap border-b border-zinc-200 dark:border-zinc-800">
        {(
          [
            ['recipe', '创作台配方'],
            ['sheet', '角色设定'],
            ['stickers', '表情包'],
            ['extract', '逆向拆图'],
          ] as const
        ).map(([secId, secLabel]) => {
          const active = activePromptSection === secId
          return (
            <button
              key={secId}
              type="button"
              onClick={() => setActivePromptSection(secId)}
              className={`-mb-px cursor-pointer border-b-2 px-4 py-2.5 text-xs font-bold tracking-wider transition-colors ${
                active
                  ? 'border-zinc-950 text-zinc-950 dark:border-zinc-50 dark:text-zinc-50'
                  : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {secLabel}
            </button>
          )
        })}
      </div>

      {activePromptSection === 'recipe' && (
        <>
          <AdminPanel
        title="全局默认前后置与负面提示词"
        subtitle="自动注入到每次生图指令的首尾及负面排除项中。"
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AdminField label="默认前置提示词">
              <Textarea
                rows={2}
                value={platformCfg.defaultPromptPrefix}
                onChange={(e) =>
                  setPlatformCfg({ ...platformCfg, defaultPromptPrefix: e.target.value })
                }
                placeholder="例如：高精细度商业级人物立绘…"
                className="rounded-none font-mono text-xs"
              />
            </AdminField>
            <AdminField label="默认后置提示词">
              <Textarea
                rows={2}
                value={platformCfg.defaultPromptSuffix}
                onChange={(e) =>
                  setPlatformCfg({ ...platformCfg, defaultPromptSuffix: e.target.value })
                }
                placeholder="例如：构图完整，光影协调…"
                className="rounded-none font-mono text-xs"
              />
            </AdminField>
          </div>

          <AdminField label="全局负面提示词">
            <Textarea
              rows={2}
              value={platformCfg.defaultNegativePrompt}
              onChange={(e) =>
                setPlatformCfg({ ...platformCfg, defaultNegativePrompt: e.target.value })
              }
              placeholder="例如：畸形手指，多指，画面模糊，文字水印"
              className="rounded-none font-mono text-xs"
            />
          </AdminField>
        </div>
      </AdminPanel>

      <AdminPanel
        title="结构化提示词模板配置"
        subtitle={
          <>
            生图支持只选 1～3 个参考槽位，以下模板按实际参考图存在与否自动拼装；留空对应段落则跳过输出。
            <span className="ml-1 font-mono text-zinc-700 dark:text-zinc-300">
              可用变量：
              {'{{总数}} {{参考图序}} {{媒介}} {{姿势图}} {{服装图}} {{人像图}} {{附图列表}} {{非姿势图}}'}
            </span>
          </>
        }
        headerRight={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={ADMIN_BTN_SM_CLS}
            onClick={() =>
              onConfirm({
                title: '恢复默认结构化提示词模板？',
                description: '会将上方各段落模板与条款规则重置为系统默认版本（确认后仍需点击「保存提示词模板」才会写入线上配置）。',
                confirmLabel: '确认恢复默认',
                destructive: true,
                run: async () => {
                  setPlatformCfg({
                    ...platformCfg,
                    promptTemplate: createDefaultPromptTemplate(),
                  })
                  toast.info('已填入默认结构化模板，请检查后点击底部保存按钮')
                },
              })
            }
          >
            <RotateCcwIcon className="size-3" />
            恢复默认模板
          </Button>
        }
      >
        <div className="space-y-6">
          {renderFieldGrid(standardFields)}

          <div className="space-y-3 border border-zinc-200 p-4 dark:border-zinc-800">
            <div>
              <div className="text-xs font-bold">跨画风面部自适应专属规则（当用户开启「跟随画风」时生效）</div>
              <p className="mt-0.5 text-xs text-zinc-500">
                当创作台开启「跟随画风」且目标画风生效时，以下条款将自动替代对应的常规人物与服装规则。
              </p>
            </div>
            {renderFieldGrid(adaptiveFields)}
          </div>

          <div className="space-y-3 border border-zinc-200 p-4 dark:border-zinc-800">
            <div>
              <div className="text-xs font-bold">姿势与机位随画风适配规则（当开启「姿势适配」时生效）</div>
              <p className="mt-0.5 text-xs text-zinc-500">
                选中自拍、对镜自拍、第一人称POV、监控摄像头等强机位/手持互动画风（或用户在创作台手动开启「姿势适配」）时，以下条款将自动接管姿势与构图规则。
              </p>
            </div>
            {renderFieldGrid(adaptivePoseFields)}
          </div>

          <div className="border border-zinc-200 dark:border-zinc-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-3.5 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/60">
              <div className="space-y-0.5">
                <div className="text-xs font-bold">
                  • 约束规则列表（共 {tpl.constraints.length} 条）
                </div>
                <div className="text-xs text-zinc-500">
                  按顺序筛选启用且满足触发条件的约束并从 1) 起自动递增编号；支持变量：
                  <span className="ml-1 font-mono">
                    {'{{姿势图}} {{服装图}} {{人像图}} {{附图列表}} {{非姿势图}}'}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={ADMIN_BTN_SM_CLS}
                disabled={tpl.constraints.length >= 30}
                onClick={addConstraint}
              >
                <PlusIcon className="size-3" />
                添加约束
              </Button>
            </div>

            {tpl.constraints.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">
                当前未配置任何约束规则，生图时将省略「• 约束：」段落；点击右上角「添加约束」可新增规则。
              </div>
            ) : (
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                {tpl.constraints.map((item, cIdx) => (
                  <div key={item.id} className="space-y-2 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="border border-zinc-300 bg-zinc-50 px-1.5 py-0.5 font-mono text-xs font-bold dark:border-zinc-700 dark:bg-zinc-900">
                          #{cIdx + 1}
                        </span>
                        <Select
                          value={item.condition}
                          onValueChange={(v) =>
                            updateConstraintAt(cIdx, {
                              condition: v as PromptConstraintCondition,
                            })
                          }
                        >
                          <SelectTrigger className={`w-56 ${ADMIN_SELECT_CLS}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="rounded-none">
                            {PROMPT_CONSTRAINT_CONDITION_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400">
                          <Switch
                            className="rounded-none"
                            checked={item.enabled}
                            onCheckedChange={(v) =>
                              updateConstraintAt(cIdx, { enabled: v })
                            }
                          />
                          <span>{item.enabled ? '已启用' : '已停用'}</span>
                        </label>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={`${ADMIN_BTN_SM_CLS} px-1.5`}
                          disabled={cIdx === 0}
                          title="上移"
                          onClick={() => moveConstraint(cIdx, -1)}
                        >
                          <ArrowUpIcon className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={`${ADMIN_BTN_SM_CLS} px-1.5`}
                          disabled={cIdx === tpl.constraints.length - 1}
                          title="下移"
                          onClick={() => moveConstraint(cIdx, 1)}
                        >
                          <ArrowDownIcon className="size-3" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={`${ADMIN_BTN_SM_CLS} px-1.5 text-red-600 hover:bg-red-500/10`}
                          title="删除约束"
                          onClick={() => removeConstraint(cIdx)}
                        >
                          <Trash2Icon className="size-3" />
                        </Button>
                      </div>
                    </div>

                    <Textarea
                      rows={2}
                      value={item.text}
                      onChange={(e) =>
                        updateConstraintAt(cIdx, { text: e.target.value })
                      }
                      placeholder="输入约束内容（无需手写编号，系统将自动从 1) 起递增编号）"
                      className="rounded-none font-mono text-xs leading-relaxed"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </AdminPanel>

      <AdminPanel
        title="服务端指令实时预览"
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex h-8 items-center gap-2 border border-zinc-200 px-2.5 text-xs dark:border-zinc-800">
              <Switch
                className="rounded-none"
                checked={previewAllowFaceStyleShift}
                onCheckedChange={setPreviewAllowFaceStyleShift}
              />
              <span>跟随画风</span>
            </label>
            <label className="inline-flex h-8 items-center gap-2 border border-zinc-200 px-2.5 text-xs dark:border-zinc-800">
              <Switch
                className="rounded-none"
                checked={previewAllowPoseStyleShift}
                onCheckedChange={setPreviewAllowPoseStyleShift}
              />
              <span>姿势适配</span>
            </label>
            <Select
              value={previewScenario}
              onValueChange={(v) =>
                setPreviewScenario(
                  v as
                    | 'all'
                    | 'with_extra'
                    | 'no_portrait'
                    | 'no_costume'
                    | 'portrait_only'
                    | 'pose_only'
                )
              }
            >
              <SelectTrigger className={`w-52 ${ADMIN_SELECT_CLS}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-none">
                <SelectItem value="all">场景：姿势 + 服装 + 人像</SelectItem>
                <SelectItem value="with_extra">场景：姿势 + 服装 + 人像 + 附图</SelectItem>
                <SelectItem value="no_portrait">场景：姿势 + 服装（无人像）</SelectItem>
                <SelectItem value="no_costume">场景：姿势 + 人像（无服装）</SelectItem>
                <SelectItem value="portrait_only">场景：仅人像（单图）</SelectItem>
                <SelectItem value="pose_only">场景：仅姿势（单图）</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={effectivePreviewStyle}
              onValueChange={(nextKey) => {
                setPreviewStyleKey(nextKey)
                const matched = styleCatalog.find((s) => s.id === nextKey)
                setPreviewAllowPoseStyleShift(matched?.poseMode === 'adaptive')
              }}
            >
              <SelectTrigger className={`w-56 ${ADMIN_SELECT_CLS}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-none">
                <SelectItem value="none">{NONE_STYLE_PRESET.label}</SelectItem>
                {styleCatalog.map((item) => {
                  const catLabel = styleCategoryMap.get(item.categoryId)?.label
                  const subLabel = styleSubcategoryMap.get(item.subcategoryId)?.label
                  return (
                    <SelectItem key={item.id} value={item.id}>
                      {catLabel && subLabel
                        ? `[${catLabel} · ${subLabel}] ${item.label}`
                        : item.label}
                    </SelectItem>
                  )
                })}
              </SelectContent>
            </Select>
          </div>
        }
      >
        <pre className="whitespace-pre-wrap border border-zinc-200 bg-zinc-50 p-3.5 font-mono text-xs leading-relaxed dark:border-zinc-800 dark:bg-zinc-900">
          {samplePrompt}
        </pre>
      </AdminPanel>
        </>
      )}

      {activePromptSection === 'sheet' && (
        <div className="space-y-6">
          <AdminPanel
            title="角色设定公共指令"
            subtitle="服务端编译角色设定图时注入的首尾与一致性约束。"
            headerRight={
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={ADMIN_BTN_SM_CLS}
                onClick={() =>
                  onConfirm({
                    title: '恢复默认角色设定提示词？',
                    description: '将角色设定公共指令、视图骨架、站姿与特写前缀恢复为默认安全版本（需点击底部保存生效）。',
                    confirmLabel: '确认恢复默认',
                    destructive: true,
                    run: async () => {
                      updateToolTpl({
                        ...toolTpl,
                        characterSheet: createDefaultToolPromptTemplates().characterSheet,
                      })
                      toast.info('已填入默认角色设定提示词，请点击底部保存按钮')
                    },
                  })
                }
              >
                <RotateCcwIcon className="size-3" />
                恢复默认
              </Button>
            }
          >
            <div className="grid gap-3.5 sm:grid-cols-2">
              {(
                [
                  ['headerPrompt', '头部总指令（支持 {{ratio}} 自动替换画幅比例）', 2, true],
                  ['fullBodyIdentityClause', '全身一致性约束', 2, false],
                  ['bustIdentityClause', '半身一致性约束', 2, false],
                  ['blueprintGuideClause', '参考图 2 版面约束', 3, true],
                  ['footerPrompt', '尾部画质与白底约束', 2, true],
                ] as const
              ).map(([fieldKey, label, rows, span2]) => (
                <div key={fieldKey} className={`space-y-1 ${span2 ? 'sm:col-span-2' : ''}`}>
                  <label className="text-xs font-bold">{label}</label>
                  <Textarea
                    rows={rows}
                    value={toolTpl.characterSheet[fieldKey]}
                    onChange={(e) =>
                      updateToolTpl({
                        ...toolTpl,
                        characterSheet: {
                          ...toolTpl.characterSheet,
                          [fieldKey]: e.target.value,
                        },
                      })
                    }
                    className="rounded-none font-mono text-xs leading-relaxed"
                  />
                </div>
              ))}
            </div>
          </AdminPanel>

          <AdminPanel
            title="视图与站姿选项配置"
            subtitle="配置前台显示的选项名称、说明、启用开关及服务端英文指令。"
          >
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                {SHEET_LAYOUTS.map((layout) => {
                  const id = layout.id as SheetLayoutId
                  const meta = toolTpl.characterSheet.layoutMeta[id]
                  return (
                    <div
                      key={id}
                      className="space-y-2 border border-zinc-200 p-3 dark:border-zinc-800"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-zinc-500">{id}</span>
                        <label className="inline-flex items-center gap-1.5 text-xs">
                          <span>启用</span>
                          <Switch
                            className="rounded-none"
                            checked={meta.enabled}
                            onCheckedChange={(checked) =>
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  layoutMeta: {
                                    ...toolTpl.characterSheet.layoutMeta,
                                    [id]: { ...meta, enabled: checked },
                                  },
                                },
                              })
                            }
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          value={meta.label}
                          onChange={(e) =>
                            updateToolTpl({
                              ...toolTpl,
                              characterSheet: {
                                ...toolTpl.characterSheet,
                                layoutMeta: {
                                  ...toolTpl.characterSheet.layoutMeta,
                                  [id]: { ...meta, label: e.target.value },
                                },
                              },
                            })
                          }
                          placeholder="选项名称"
                          className="h-8 rounded-none text-xs"
                        />
                        <Input
                          value={meta.subtitle}
                          onChange={(e) =>
                            updateToolTpl({
                              ...toolTpl,
                              characterSheet: {
                                ...toolTpl.characterSheet,
                                layoutMeta: {
                                  ...toolTpl.characterSheet.layoutMeta,
                                  [id]: { ...meta, subtitle: e.target.value },
                                },
                              },
                            })
                          }
                          placeholder="副标"
                          className="h-8 rounded-none text-xs"
                        />
                      </div>
                      <Textarea
                        rows={3}
                        value={toolTpl.characterSheet.layouts[id]}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            characterSheet: {
                              ...toolTpl.characterSheet,
                              layouts: {
                                ...toolTpl.characterSheet.layouts,
                                [id]: e.target.value,
                              },
                            },
                          })
                        }
                        className="rounded-none font-mono text-xs leading-relaxed"
                      />
                    </div>
                  )
                })}
              </div>

              <div className="grid gap-4 border-t border-zinc-200 pt-4 sm:grid-cols-3 dark:border-zinc-800">
                {SHEET_POSE_SPECS.map((pose) => {
                  const id = pose.id as SheetPoseSpecId
                  const meta = toolTpl.characterSheet.poseMeta[id]
                  return (
                    <div
                      key={id}
                      className="space-y-2 border border-zinc-200 p-3 dark:border-zinc-800"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-zinc-500">{id}</span>
                        <label className="inline-flex items-center gap-1.5 text-xs">
                          <span>启用</span>
                          <Switch
                            className="rounded-none"
                            checked={meta.enabled}
                            onCheckedChange={(checked) =>
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  poseMeta: {
                                    ...toolTpl.characterSheet.poseMeta,
                                    [id]: { ...meta, enabled: checked },
                                  },
                                },
                              })
                            }
                          />
                        </label>
                      </div>
                      <Input
                        value={meta.label}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            characterSheet: {
                              ...toolTpl.characterSheet,
                              poseMeta: {
                                ...toolTpl.characterSheet.poseMeta,
                                [id]: { ...meta, label: e.target.value },
                              },
                            },
                          })
                        }
                        placeholder="站姿名称"
                        className="h-8 rounded-none text-xs"
                      />
                      <Input
                        value={meta.hint}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            characterSheet: {
                              ...toolTpl.characterSheet,
                              poseMeta: {
                                ...toolTpl.characterSheet.poseMeta,
                                [id]: { ...meta, hint: e.target.value },
                              },
                            },
                          })
                        }
                        placeholder="说明"
                        className="h-8 rounded-none text-xs"
                      />
                      <Textarea
                        rows={3}
                        value={toolTpl.characterSheet.poses[id]}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            characterSheet: {
                              ...toolTpl.characterSheet,
                              poses: {
                                ...toolTpl.characterSheet.poses,
                                [id]: e.target.value,
                              },
                            },
                          })
                        }
                        className="rounded-none font-mono text-xs leading-relaxed"
                      />
                    </div>
                  )
                })}
              </div>
            </div>
          </AdminPanel>

          <AdminPanel
            title="附带特写模块与子选项配置"
            subtitle="前台不再提供自由输入，用户直接从以下后台配置的子选项中勾选；英文提示词仅在服务端编译，绝不下发前端。"
          >
            <div className="space-y-5">
              {SHEET_ADDONS.map((addon) => {
                const id = addon.id as SheetAddonId
                const meta = toolTpl.characterSheet.addonMeta[id]
                const subOpts = toolTpl.characterSheet.addonOptions[id] ?? []
                return (
                  <div
                    key={id}
                    className="space-y-3 border border-zinc-200 p-3.5 dark:border-zinc-800"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="size-2.5 shrink-0"
                          style={{ backgroundColor: addon.accentHex }}
                        />
                        <Input
                          value={meta.label}
                          onChange={(e) =>
                            updateToolTpl({
                              ...toolTpl,
                              characterSheet: {
                                ...toolTpl.characterSheet,
                                addonMeta: {
                                  ...toolTpl.characterSheet.addonMeta,
                                  [id]: { ...meta, label: e.target.value },
                                },
                              },
                            })
                          }
                          className="h-8 w-40 rounded-none text-xs font-bold"
                        />
                        <span className="font-mono text-xs text-zinc-500">{id}</span>
                      </div>

                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-xs">
                          <span>启用模块</span>
                          <Switch
                            className="rounded-none"
                            checked={meta.enabled}
                            onCheckedChange={(checked) =>
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  addonMeta: {
                                    ...toolTpl.characterSheet.addonMeta,
                                    [id]: { ...meta, enabled: checked },
                                  },
                                },
                              })
                            }
                          />
                        </label>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={ADMIN_BTN_SM_CLS}
                          onClick={() =>
                            updateToolTpl({
                              ...toolTpl,
                              characterSheet: {
                                ...toolTpl.characterSheet,
                                addonOptions: {
                                  ...toolTpl.characterSheet.addonOptions,
                                  [id]: [
                                    ...subOpts,
                                    {
                                      id: `${id}_${crypto.randomUUID().slice(0, 6)}`,
                                      label: '',
                                      promptEn: '',
                                      defaultSelected: false,
                                    },
                                  ],
                                },
                              },
                            })
                          }
                        >
                          <PlusIcon className="size-3" />
                          新增子选项
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs text-zinc-500">模块前缀指令</label>
                      <Textarea
                        rows={2}
                        value={toolTpl.characterSheet.addonPrefixes[id]}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            characterSheet: {
                              ...toolTpl.characterSheet,
                              addonPrefixes: {
                                ...toolTpl.characterSheet.addonPrefixes,
                                [id]: e.target.value,
                              },
                            },
                          })
                        }
                        className="rounded-none font-mono text-xs leading-relaxed"
                      />
                    </div>

                    <div className="space-y-2 border-t border-zinc-200 pt-2.5 dark:border-zinc-800">
                      <div className="grid grid-cols-[120px_1fr_72px_36px] gap-2 text-xs text-zinc-500">
                        <span>子选项名称</span>
                        <span>服务端英文提示词</span>
                        <span>默认选</span>
                        <span />
                      </div>
                      {subOpts.map((opt, optIdx) => (
                        <div
                          key={opt.id}
                          className="grid grid-cols-[120px_1fr_72px_36px] items-center gap-2"
                        >
                          <Input
                            value={opt.label}
                            onChange={(e) => {
                              const next = subOpts.map((o, i) =>
                                i === optIdx ? { ...o, label: e.target.value } : o
                              )
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  addonOptions: {
                                    ...toolTpl.characterSheet.addonOptions,
                                    [id]: next,
                                  },
                                },
                              })
                            }}
                            placeholder="中文名"
                            className="h-8 rounded-none text-xs"
                          />
                          <Input
                            value={opt.promptEn}
                            onChange={(e) => {
                              const next = subOpts.map((o, i) =>
                                i === optIdx ? { ...o, promptEn: e.target.value } : o
                              )
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  addonOptions: {
                                    ...toolTpl.characterSheet.addonOptions,
                                    [id]: next,
                                  },
                                },
                              })
                            }}
                            placeholder="English prompt phrase..."
                            className="h-8 rounded-none font-mono text-xs"
                          />
                          <div className="flex justify-center">
                            <Switch
                              className="rounded-none"
                              checked={Boolean(opt.defaultSelected)}
                              onCheckedChange={(checked) => {
                                const next = subOpts.map((o, i) =>
                                  i === optIdx ? { ...o, defaultSelected: checked } : o
                                )
                                updateToolTpl({
                                  ...toolTpl,
                                  characterSheet: {
                                    ...toolTpl.characterSheet,
                                    addonOptions: {
                                      ...toolTpl.characterSheet.addonOptions,
                                      [id]: next,
                                    },
                                  },
                                })
                              }}
                            />
                          </div>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="删除子选项"
                            disabled={subOpts.length <= 1}
                            onClick={() => {
                              const next = subOpts.filter((_, i) => i !== optIdx)
                              updateToolTpl({
                                ...toolTpl,
                                characterSheet: {
                                  ...toolTpl.characterSheet,
                                  addonOptions: {
                                    ...toolTpl.characterSheet.addonOptions,
                                    [id]: next,
                                  },
                                },
                              })
                            }}
                            className="size-8 rounded-none text-zinc-500 hover:text-red-600 dark:hover:text-red-400"
                          >
                            <Trash2Icon className="size-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </AdminPanel>
        </div>
      )}

      {activePromptSection === 'stickers' && (
        <div className="space-y-6">
          <AdminPanel
            title="表情包网格与单格重画模板"
            subtitle="支持变量：{{rows}} {{cols}} {{count}} {{style}}。"
            headerRight={
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={ADMIN_BTN_SM_CLS}
                onClick={() =>
                  onConfirm({
                    title: '恢复默认表情包配置？',
                    description: '将表情包网格模板、画风选项与主题预设全部恢复为默认版本（需点击底部保存生效）。',
                    confirmLabel: '确认恢复默认',
                    destructive: true,
                    run: async () => {
                      updateToolTpl({
                        ...toolTpl,
                        stickers: createDefaultToolPromptTemplates().stickers,
                      })
                      toast.info('已填入默认表情包配置，请点击底部保存按钮')
                    },
                  })
                }
              >
                <RotateCcwIcon className="size-3" />
                恢复默认
              </Button>
            }
          >
            <div className="grid gap-3.5 sm:grid-cols-2">
              {(
                [
                  ['gridHeaderTemplate', '网格头部模板（支持 {{rows}} {{cols}} {{count}} {{style}}）', 3],
                  ['gridRulesClause', '网格公共约束（一致性、白底、无文字）', 3],
                  ['singleCellHeaderTemplate', '单格 1:1 重画头部（支持 {{style}}）', 2],
                  ['singleCellRulesClause', '单格重画公共约束', 2],
                ] as const
              ).map(([fieldKey, label, rows]) => (
                <div key={fieldKey} className="space-y-1">
                  <label className="text-xs font-bold">{label}</label>
                  <Textarea
                    rows={rows}
                    value={toolTpl.stickers[fieldKey]}
                    onChange={(e) =>
                      updateToolTpl({
                        ...toolTpl,
                        stickers: {
                          ...toolTpl.stickers,
                          [fieldKey]: e.target.value,
                        },
                      })
                    }
                    className="rounded-none font-mono text-xs leading-relaxed"
                  />
                </div>
              ))}
            </div>
          </AdminPanel>

          <AdminPanel
            title="表情包画风选项配置"
            subtitle="可修改前台显示的画风名称、简介、启用开关与注入 {{style}} 的英文指令。"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {STICKER_STYLES.map((st) => {
                const id = st.id as StickerStyleId
                const meta = toolTpl.stickers.styleMeta[id]
                return (
                  <div
                    key={id}
                    className="space-y-2 border border-zinc-200 p-3 dark:border-zinc-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-zinc-500">{id}</span>
                      <label className="inline-flex items-center gap-1.5 text-xs">
                        <span>启用</span>
                        <Switch
                          className="rounded-none"
                          checked={meta.enabled}
                          onCheckedChange={(checked) =>
                            updateToolTpl({
                              ...toolTpl,
                              stickers: {
                                ...toolTpl.stickers,
                                styleMeta: {
                                  ...toolTpl.stickers.styleMeta,
                                  [id]: { ...meta, enabled: checked },
                                },
                              },
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <Input
                        value={meta.label}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            stickers: {
                              ...toolTpl.stickers,
                              styleMeta: {
                                ...toolTpl.stickers.styleMeta,
                                [id]: { ...meta, label: e.target.value },
                              },
                            },
                          })
                        }
                        placeholder="画风名称"
                        className="h-8 rounded-none text-xs"
                      />
                      <Input
                        value={meta.hint}
                        onChange={(e) =>
                          updateToolTpl({
                            ...toolTpl,
                            stickers: {
                              ...toolTpl.stickers,
                              styleMeta: {
                                ...toolTpl.stickers.styleMeta,
                                [id]: { ...meta, hint: e.target.value },
                              },
                            },
                          })
                        }
                        placeholder="简介"
                        className="h-8 rounded-none text-xs"
                      />
                    </div>
                    <Textarea
                      rows={3}
                      value={toolTpl.stickers.styles[id]}
                      onChange={(e) =>
                        updateToolTpl({
                          ...toolTpl,
                          stickers: {
                            ...toolTpl.stickers,
                            styles: {
                              ...toolTpl.stickers.styles,
                              [id]: e.target.value,
                            },
                          },
                        })
                      }
                      className="rounded-none font-mono text-xs leading-relaxed"
                    />
                  </div>
                )
              })}
            </div>
          </AdminPanel>

          <AdminPanel
            title="表情包主题与预设格配置"
            subtitle="管理前台可选主题及其默认 12 格配字与动作描述。"
            headerRight={
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={ADMIN_BTN_SM_CLS}
                onClick={() =>
                  updateToolTpl({
                    ...toolTpl,
                    stickers: {
                      ...toolTpl.stickers,
                      themes: [
                        ...toolTpl.stickers.themes,
                        {
                          id: `theme_${crypto.randomUUID().slice(0, 6)}`,
                          label: '新主题',
                          cells: Array.from({ length: 9 }, (_, i) => ({
                            caption: `表情${i + 1}`,
                            action: '',
                          })),
                        },
                      ],
                    },
                  })
                }
              >
                <PlusIcon className="size-3" />
                新增主题
              </Button>
            }
          >
            <div className="space-y-4">
              {toolTpl.stickers.themes.map((theme, tIdx) => (
                <div
                  key={theme.id}
                  className="space-y-3 border border-zinc-200 p-3.5 dark:border-zinc-800"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Input
                        value={theme.label}
                        onChange={(e) => {
                          const next = toolTpl.stickers.themes.map((t, i) =>
                            i === tIdx ? { ...t, label: e.target.value } : t
                          )
                          updateToolTpl({
                            ...toolTpl,
                            stickers: { ...toolTpl.stickers, themes: next },
                          })
                        }}
                        placeholder="主题名"
                        className="h-8 w-36 rounded-none text-xs font-bold"
                      />
                      <span className="font-mono text-xs text-zinc-500">
                        {theme.cells.length} 格
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className={ADMIN_BTN_SM_CLS}
                        onClick={() => {
                          const next = toolTpl.stickers.themes.map((t, i) =>
                            i === tIdx
                              ? { ...t, cells: [...t.cells, { caption: '', action: '' }] }
                              : t
                          )
                          updateToolTpl({
                            ...toolTpl,
                            stickers: { ...toolTpl.stickers, themes: next },
                          })
                        }}
                      >
                        <PlusIcon className="size-3" />
                        加一格
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={toolTpl.stickers.themes.length <= 1}
                        onClick={() => {
                          const next = toolTpl.stickers.themes.filter((_, i) => i !== tIdx)
                          updateToolTpl({
                            ...toolTpl,
                            stickers: { ...toolTpl.stickers, themes: next },
                          })
                        }}
                        className="h-7 rounded-none px-2 text-xs text-zinc-500 hover:text-destructive"
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {theme.cells.map((cell, cIdx) => (
                      <div
                        key={`${theme.id}-${cIdx}`}
                        className="space-y-1.5 border border-zinc-200 p-2 dark:border-zinc-800"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs text-zinc-500">
                            #{String(cIdx + 1).padStart(2, '0')}
                          </span>
                          <Input
                            value={cell.caption}
                            onChange={(e) => {
                              const nextThemes = toolTpl.stickers.themes.map((t, i) =>
                                i === tIdx
                                  ? {
                                      ...t,
                                      cells: t.cells.map((c, j) =>
                                        j === cIdx ? { ...c, caption: e.target.value } : c
                                      ),
                                    }
                                  : t
                              )
                              updateToolTpl({
                                ...toolTpl,
                                stickers: { ...toolTpl.stickers, themes: nextThemes },
                              })
                            }}
                            placeholder="配字"
                            className="h-7 rounded-none text-xs"
                          />
                          <button
                            type="button"
                            aria-label="删除此格"
                            disabled={theme.cells.length <= 1}
                            onClick={() => {
                              const nextThemes = toolTpl.stickers.themes.map((t, i) =>
                                i === tIdx
                                  ? { ...t, cells: t.cells.filter((_, j) => j !== cIdx) }
                                  : t
                              )
                              updateToolTpl({
                                ...toolTpl,
                                stickers: { ...toolTpl.stickers, themes: nextThemes },
                              })
                            }}
                            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center text-zinc-400 hover:text-destructive disabled:opacity-30"
                          >
                            <Trash2Icon className="size-3" />
                          </button>
                        </div>
                        <Input
                          value={cell.action}
                          onChange={(e) => {
                            const nextThemes = toolTpl.stickers.themes.map((t, i) =>
                              i === tIdx
                                ? {
                                    ...t,
                                    cells: t.cells.map((c, j) =>
                                      j === cIdx ? { ...c, action: e.target.value } : c
                                    ),
                                  }
                                : t
                            )
                            updateToolTpl({
                              ...toolTpl,
                              stickers: { ...toolTpl.stickers, themes: nextThemes },
                            })
                          }}
                          placeholder="动作描述"
                          className="h-7 rounded-none text-xs text-zinc-600 dark:text-zinc-300"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </AdminPanel>
        </div>
      )}

      {activePromptSection === 'extract' && (
        <AdminPanel
          title="逆向拆图预设指令"
          subtitle="对应 /extract 的 4 维 8 项拆图输出形态，服务端按预设 ID 实时读取。"
          headerRight={
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={ADMIN_BTN_SM_CLS}
              onClick={() =>
                onConfirm({
                  title: '恢复默认逆向拆图提示词？',
                  description: '将全部 8 项拆图预设指令重置为系统默认版本（需点击底部保存生效）。',
                  confirmLabel: '确认恢复默认',
                  destructive: true,
                  run: async () => {
                    updateToolTpl({
                      ...toolTpl,
                      extract: createDefaultToolPromptTemplates().extract,
                    })
                    toast.info('已填入默认逆向拆图提示词，请点击底部保存按钮')
                  },
                })
              }
            >
              <RotateCcwIcon className="size-3" />
              恢复默认
            </Button>
          }
        >
          <div className="grid gap-3.5 sm:grid-cols-2">
            {EXTRACT_PRESET_META.map((item) => (
              <div key={item.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-bold">
                    {item.channelLabel} · {item.label}
                  </label>
                  <span className="font-mono text-xs text-zinc-500">{item.id}</span>
                </div>
                <Textarea
                  rows={4}
                  value={toolTpl.extract[item.id as ExtractPresetId]}
                  onChange={(e) =>
                    updateToolTpl({
                      ...toolTpl,
                      extract: {
                        ...toolTpl.extract,
                        [item.id]: e.target.value,
                      },
                    })
                  }
                  className="rounded-none font-mono text-xs leading-relaxed"
                />
              </div>
            ))}
          </div>
        </AdminPanel>
      )}

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 border border-zinc-300 bg-white/95 px-4 py-2.5 shadow-sm backdrop-blur-xs dark:border-zinc-700 dark:bg-zinc-950/95">
        <div className="flex items-center gap-2 text-xs">
          {platformDirty ? (
            <AdminBadge tone="warning">有未保存的提示词模板更改</AdminBadge>
          ) : (
            <span className="text-zinc-500">提示词与模板配置已同步至线上</span>
          )}
        </div>
        <Button
          size="sm"
          className={ADMIN_BTN_CLS}
          disabled={savingPlatform}
          onClick={() => void handleSavePrompts()}
        >
          {savingPlatform ? (
            <LoaderCircleIcon className="size-3.5 animate-spin" />
          ) : (
            <CheckIcon className="size-3.5" />
          )}
          保存全部提示词与模板配置
        </Button>
      </div>
    </div>
  )
}
