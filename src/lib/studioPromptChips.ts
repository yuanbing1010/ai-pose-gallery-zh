export type LibrarySwapKind = 'portrait' | 'costume' | 'pose'

/** 参考转绘「单维替换」自动填充模板（保图1整体，仅用图2替换单一维度） */
export const LIBRARY_SWAP_TEMPLATES: Record<LibrarySwapKind, string> = {
  portrait:
    '严格保持图1的姿势、服装、场景构图与光影氛围，仅将图1中的人物替换为图2的人物相貌、五官神态与发型',
  costume:
    '严格保持图1的人物相貌、动作姿态、场景环境与光影氛围，仅将图1中的服装替换为图2的整套穿搭与配饰细节',
  pose:
    '严格保持图1的人物相貌、服装穿搭、场景构图与光影风格，仅将人物的身体动作与姿态调整为图2的姿势',
}

/** 格式化单次任务耗时（mm:ss） */
export function formatJobDuration(
  startedAt: number | null | undefined,
  finishedAt: number | null | undefined
): string | null {
  if (!startedAt || !finishedAt || finishedAt < startedAt) return null
  const totalSec = Math.max(1, Math.round((finishedAt - startedAt) / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

/** 格式化简短时间（MM-DD HH:mm） */
export function formatShortTime(ts: number): string {
  const d = new Date(ts)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}

/** 格式化完整时间戳（YYYY/MM/DD HH:mm:ss） */
export function formatFullDateTime(ts: number): string {
  const d = new Date(ts)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  const sec = String(d.getSeconds()).padStart(2, '0')
  return `${yyyy}/${mm}/${dd} ${hh}:${min}:${sec}`
}
