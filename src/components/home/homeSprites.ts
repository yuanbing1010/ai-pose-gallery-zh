import {
  getProviderModelFamilyName,
  getProviderModelShortName,
} from '@/lib/artists'
import { resolveActiveProviderProfile } from '@/store/studioStore'
import type { ImageProviderId, ProviderPublicInfo } from '@/types/gallery'

export interface HomeSpriteSpec {
  providerId: ImageProviderId
  /** 精灵脚下公开展示的模型系列短名（GPT / Grok / Banana / Muse / Seedream） */
  modelShortName: string
  /** 模型系列全称（与画廊 GalleryModelBadge 一致） */
  modelFamilyName: string
  /** 管理员配置的画笔显示名（严禁使用画师花名）；未配置时为 null */
  brushLabel: string | null
  brushColorHex: string
  brushGlowHex: string
}

const KNOWN_SPRITE_PALETTES: Partial<
  Record<ImageProviderId, { color: string; glow: string }>
> = {
  seedream: { color: '#D9381E', glow: 'rgba(217,56,30,0.46)' },
  gpt: { color: '#19857B', glow: 'rgba(25,133,123,0.46)' },
  gemini: { color: '#E5A918', glow: 'rgba(229,169,24,0.5)' },
  muse: { color: '#C79326', glow: 'rgba(199,147,38,0.46)' },
  grok: { color: '#855B00', glow: 'rgba(245,196,67,0.44)' },
  open: { color: '#10B981', glow: 'rgba(16,185,129,0.46)' },
}

// 未来新增任意新精灵时的和纸金箔循环后备色盘，无需改动首页代码
const FALLBACK_KINPAKU_PALETTES: ReadonlyArray<{ color: string; glow: string }> = [
  { color: '#D9381E', glow: 'rgba(217,56,30,0.46)' },
  { color: '#19857B', glow: 'rgba(25,133,123,0.46)' },
  { color: '#E5A918', glow: 'rgba(229,169,24,0.5)' },
  { color: '#C79326', glow: 'rgba(199,147,38,0.46)' },
  { color: '#855B00', glow: 'rgba(245,196,67,0.44)' },
]

/** 从平台实时 providers 动态生成首页在场精灵列表（自动响应增删、开关与排序） */
export function resolveHomeSprites(
  providers: readonly ProviderPublicInfo[],
  selectedProfileByProvider: Partial<Record<ImageProviderId, string>>
): HomeSpriteSpec[] {
  const sorted = [...providers].sort((a, b) => a.sortOrder - b.sortOrder)
  const configured = sorted.filter((p) => p.enabled && p.configured)
  const active = configured.length > 0 ? configured : sorted.filter((p) => p.enabled)

  return active.map((provider, idx) => {
    const palette =
      KNOWN_SPRITE_PALETTES[provider.providerId] ??
      FALLBACK_KINPAKU_PALETTES[idx % FALLBACK_KINPAKU_PALETTES.length]!
    const activeProfile = resolveActiveProviderProfile(
      provider,
      selectedProfileByProvider[provider.providerId]
    )
    const label = activeProfile?.displayName?.trim() || null
    return {
      providerId: provider.providerId,
      modelShortName: getProviderModelShortName(provider.providerId),
      modelFamilyName: getProviderModelFamilyName(provider.providerId),
      brushLabel: label,
      brushColorHex: palette.color,
      brushGlowHex: palette.glow,
    }
  })
}
