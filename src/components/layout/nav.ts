import type { LinkProps } from '@tanstack/react-router'
import {
  ActivityIcon,
  CompassIcon,
  ContactRoundIcon,
  DicesIcon,
  FolderHeartIcon,
  HomeIcon,
  ImageIcon,
  ImagesIcon,
  LayoutGridIcon,
  Paintbrush2Icon,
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
  description: string
  to: NonNullable<LinkProps['to']>
  icon: LucideIcon
}

export const NAV_ITEMS: NavItem[] = [
  { code: '00', title: '首页', description: '探索社区画廊与视觉创作入口', to: '/', icon: HomeIcon },
  { code: '01', title: '画廊', description: '浏览社区作品、发现佳作并一键同款', to: '/gallery', icon: ImagesIcon },
  { code: '02', title: '创作台', description: '文生图、参考转绘与角色组合创作', to: '/studio', icon: SparklesIcon },
  { code: '03', title: '逆向拆图', description: '四维拆图、拆分图层与透明抠图', to: '/extract', icon: ScissorsIcon },
  { code: '04', title: '图片精修', description: '局部重绘（含图内翻译）、智能扩图、高清超分与活字排版', to: '/inpaint', icon: Paintbrush2Icon },
  { code: '05', title: '角色设定', description: '多视角设定图、特写排版与色卡导出', to: '/character-sheet', icon: UsersIcon },
  { code: '06', title: '表情包', description: '表情网格生成、去底裁切、配字打包与动图 GIF', to: '/stickers', icon: SmileIcon },
  { code: '07', title: '多人合影', description: '2～4 角色同框、分屏与连拍', to: '/group-shot', icon: UsersRoundIcon },
  { code: '08', title: '全景片场', description: '生成 360° 空间场景，自由旋转机位连拍一致空景', to: '/panorama', icon: CompassIcon },
  { code: '09', title: '无限画布', description: '自由连线、多图延展与分支对比', to: '/canvas', icon: LayoutGridIcon },
  { code: '10', title: '姿势库', description: '多视角人物动作与构图参考', to: '/poses', icon: PersonStandingIcon },
  { code: '11', title: '服装库', description: '写实、二次元与历代穿搭参考', to: '/costumes', icon: ShirtIcon },
  { code: '12', title: '人像库', description: '多风格发型、发色与造型参考', to: '/portraits', icon: UserRoundIcon },
  { code: '13', title: '盲盒抽卡', description: '随机抽取姿势、服装与人像组合', to: '/blindbox', icon: DicesIcon },
  { code: '14', title: '我的作品', description: '集中浏览、筛选与管理全站云端成图', to: '/works', icon: ImageIcon },
  { code: '15', title: '我的演员卡', description: '管理常用角色与设定图，在创作台和画布 @ 引用', to: '/cast', icon: ContactRoundIcon },
  { code: '16', title: '我的素材', description: '统一管理姿势、服装、人像与场景私有素材', to: '/vault', icon: FolderHeartIcon },
  { code: '17', title: '服务状态', description: '实时查看生图成功率与队列负载', to: '/status', icon: ActivityIcon },
]

export const NAV_ITEM_BY_PATH = Object.fromEntries(
  NAV_ITEMS.map((item) => [item.to, item])
) as Record<NavItem['to'], NavItem>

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
