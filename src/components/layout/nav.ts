import type { LinkProps } from '@tanstack/react-router'
import {
  ActivityIcon,
  DicesIcon,
  HomeIcon,
  ImagesIcon,
  LayoutGridIcon,
  PersonStandingIcon,
  ScissorsIcon,
  ShirtIcon,
  SmileIcon,
  SparklesIcon,
  UserRoundIcon,
  UsersIcon,
  UsersRoundIcon,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  code: string
  title: string
  to: NonNullable<LinkProps['to']>
  icon: LucideIcon
}

export const NAV_ITEMS: NavItem[] = [
  { code: '00', title: '首页', to: '/', icon: HomeIcon },
  { code: '01', title: '灵感画廊', to: '/gallery', icon: ImagesIcon },
  { code: '02', title: '创作台', to: '/studio', icon: SparklesIcon },
  { code: '03', title: '无限画布', to: '/canvas', icon: LayoutGridIcon },
  { code: '04', title: '灵感拆图', to: '/extract', icon: ScissorsIcon },
  { code: '05', title: '角色设定', to: '/character-sheet', icon: UsersIcon },
  { code: '06', title: '表情包', to: '/stickers', icon: SmileIcon },
  { code: '07', title: '多人合影', to: '/two-shot', icon: UsersRoundIcon },
  { code: '08', title: '姿势库', to: '/poses', icon: PersonStandingIcon },
  { code: '09', title: '服装库', to: '/costumes', icon: ShirtIcon },
  { code: '10', title: '人像库', to: '/portraits', icon: UserRoundIcon },
  { code: '11', title: '盲盒抽卡', to: '/blindbox', icon: DicesIcon },
  { code: '12', title: '服务状态', to: '/status', icon: ActivityIcon },
]

export function activeNavTo(pathname: string): string | undefined {
  let best: string | undefined
  for (const { to } of NAV_ITEMS) {
    const hit = to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`)
    if (hit && (!best || to.length > best.length)) best = to
  }
  return best
}

export const COMMAND_PALETTE_OPEN_EVENT = 'castdeck:open-command-palette'

export function openGlobalCommandPalette() {
  window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_OPEN_EVENT))
}
