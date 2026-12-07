import { cn } from '@/lib/utils'
import type { CameraAngleKind, CameraShotSize } from '../../../shared/studio'

interface CameraViewfinderDiagramProps {
  shotSize?: CameraShotSize
  angle?: CameraAngleKind
  badge?: string
  className?: string
}

/** 纯光学取景器示意图：把抽象的景别/机位/视角参数变成一眼看懂的构图预览 */
export function CameraViewfinderDiagram({
  shotSize = 'halfbody',
  angle = 'eye',
  badge,
  className,
}: CameraViewfinderDiagramProps) {
  const horizonY = angle === 'low' ? 76 : angle === 'high' ? 24 : 52
  const tiltTransform = angle === 'dutch' ? 'rotate(-10 60 50)' : undefined

  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-foreground/15 bg-secondary/80 text-foreground dark:border-white/12 dark:bg-[#23211D] dark:text-[#EFECE5]',
        className
      )}
    >
      <svg
        viewBox="0 0 120 100"
        className="size-full"
        aria-hidden="true"
      >
        {/* 三分法辅助细线 */}
        <g stroke="currentColor" strokeOpacity="0.14" strokeWidth="0.6">
          <line x1="40" y1="6" x2="40" y2="94" />
          <line x1="80" y1="6" x2="80" y2="94" />
          <line x1="6" y1="35" x2="114" y2="35" />
          <line x1="6" y1="66" x2="114" y2="66" />
        </g>

        {/* 地平线与空间透视线（随仰拍/俯拍/荷兰角/远景动态变化） */}
        <g transform={tiltTransform}>
          <line
            x1="-8"
            y1={horizonY}
            x2="128"
            y2={horizonY}
            stroke="#19857B"
            strokeOpacity="0.65"
            strokeWidth="0.9"
            strokeDasharray="3 2.5"
          />
          {angle === 'low' && (
            <g stroke="#E5A918" strokeOpacity="0.34" strokeWidth="0.8">
              <line x1="8" y1="96" x2="60" y2="10" />
              <line x1="112" y1="96" x2="60" y2="10" />
              <line x1="26" y1="96" x2="60" y2="10" />
              <line x1="94" y1="96" x2="60" y2="10" />
            </g>
          )}
          {angle === 'high' && (
            <g stroke="#E5A918" strokeOpacity="0.32" strokeWidth="0.8">
              <line x1="6" y1="24" x2="34" y2="96" />
              <line x1="114" y1="24" x2="86" y2="96" />
              <line x1="18" y1="54" x2="102" y2="54" />
              <line x1="28" y1="78" x2="92" y2="78" />
            </g>
          )}
          {shotSize === 'wide' && angle === 'eye' && (
            <g stroke="#E5A918" strokeOpacity="0.35" strokeWidth="0.8">
              <line x1="6" y1="8" x2="60" y2="52" />
              <line x1="114" y1="8" x2="60" y2="52" />
              <line x1="6" y1="92" x2="60" y2="52" />
              <line x1="114" y1="92" x2="60" y2="52" />
            </g>
          )}

          {/* 背景浅景深散景光斑（特写/半身展示） */}
          {(shotSize === 'closeup' || shotSize === 'halfbody') && (
            <g fill="#E5A918" fillOpacity="0.14">
              <circle cx="24" cy="28" r="8" />
              <circle cx="96" cy="34" r="10" />
              <circle cx="88" cy="72" r="6" />
            </g>
          )}

          {/* 主体人物占比剪影（清晰表达景别） */}
          {shotSize === 'closeup' && (
            <g fill="currentColor" fillOpacity="0.86">
              <circle cx="60" cy="40" r="16" />
              <path d="M 28 96 C 30 68 42 58 60 58 C 78 58 90 68 92 96 Z" />
            </g>
          )}
          {shotSize === 'halfbody' && (
            <g fill="currentColor" fillOpacity="0.86">
              <circle cx="60" cy="30" r="10.5" />
              <path d="M 38 96 L 42 52 C 44 45 50 43 60 43 C 70 43 76 45 78 52 L 82 96 Z" />
            </g>
          )}
          {shotSize === 'threequarter' && (
            <g fill="currentColor" fillOpacity="0.86">
              <circle cx="56" cy="24" r="7.5" />
              <path d="M 43 62 L 45 38 C 46 34 50 33 56 33 C 62 33 66 34 67 38 L 69 62 L 65 96 L 57 96 L 56 70 L 55 96 L 47 96 Z" />
            </g>
          )}
          {shotSize === 'fullbody' && (
            <g fill="currentColor" fillOpacity="0.86">
              <circle cx="60" cy="20" r="5.8" />
              <path d="M 50 50 L 51 31 C 52 28 55 27 60 27 C 65 27 68 28 69 31 L 70 50 L 66 86 L 61.5 86 L 60 59 L 58.5 86 L 54 86 Z" />
            </g>
          )}
          {shotSize === 'wide' && (
            <g fill="currentColor" fillOpacity="0.86">
              <circle cx="60" cy="54" r="3.4" />
              <path d="M 54 70 L 55 60 C 56 58 58 58 60 58 C 62 58 64 58 65 60 L 66 70 L 63.5 84 L 60.8 84 L 60 72 L 59.2 84 L 56.5 84 Z" />
            </g>
          )}
        </g>

        {/* 四角取景器 L 形角标 */}
        <g stroke="#E5A918" strokeOpacity="0.85" strokeWidth="1.2" fill="none">
          <path d="M 8 16 L 8 8 L 16 8" />
          <path d="M 104 8 L 112 8 L 112 16" />
          <path d="M 8 84 L 8 92 L 16 92" />
          <path d="M 104 92 L 112 92 L 112 84" />
        </g>

        {/* 中心对焦准星 */}
        <g stroke="#D9381E" strokeOpacity="0.85" strokeWidth="0.9">
          <line x1="56" y1="50" x2="64" y2="50" />
          <line x1="60" y1="46" x2="60" y2="54" />
        </g>
      </svg>

      {badge && (
        <span className="pointer-events-none absolute right-1.5 bottom-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-xs leading-none whitespace-nowrap text-[#F4D06F]">
          {badge}
        </span>
      )}
    </div>
  )
}
