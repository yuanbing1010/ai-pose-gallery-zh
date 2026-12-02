import { useLocation } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { RecipeDock } from '@/components/layout/RecipeDock'
import { ShowcaseNavbar } from '@/components/layout/ShowcaseNavbar'
import { StageRouteTransition } from '@/components/motion/TactileMotion'
import { cn } from '@/lib/utils'

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useLocation({ select: (l) => l.pathname })
  const isPortalFullBleed = pathname === '/' || pathname === '/gallery'
  const isStudio = pathname.startsWith('/studio')
  const isCanvas = pathname.startsWith('/canvas')
  const isHomeBlindbox = pathname === '/blindbox'
  const isReferenceLibrary =
    pathname.startsWith('/poses') ||
    pathname.startsWith('/costumes') ||
    pathname.startsWith('/portraits')
  const showRecipeDock = isHomeBlindbox || isReferenceLibrary

  return (
    <div
      className={cn(
        'atelier-ambient-stage relative flex flex-col text-foreground',
        isHomeBlindbox || isCanvas || isStudio
          ? 'h-dvh overscroll-none overflow-hidden'
          : 'min-h-dvh'
      )}
    >
      <ShowcaseNavbar />

      <main
        className={cn(
          '@container/main relative z-10 flex min-w-0 flex-1 flex-col',
          isHomeBlindbox || isCanvas || isStudio
            ? 'min-h-0 overflow-hidden'
            : ''
        )}
      >
        <div
          className={cn(
            'mx-auto flex w-full min-w-0 flex-1 flex-col',
            isCanvas || isStudio
              ? 'min-h-0 w-full overflow-hidden'
              : isPortalFullBleed
                ? 'w-full'
                : isHomeBlindbox
                  ? 'max-w-[1440px] min-h-0 overflow-hidden'
                  : isReferenceLibrary
                    ? 'max-w-[1440px] gap-6 px-4 pt-6 pb-24 sm:px-6 lg:px-8'
                    : 'max-w-[1440px] gap-6 px-4 pt-6 pb-10 sm:px-6 lg:px-8'
          )}
        >
          <StageRouteTransition
            routeKey={pathname}
            disabled={isHomeBlindbox || isCanvas || isStudio}
            className={cn(
              !isCanvas && !isPortalFullBleed && !isHomeBlindbox && !isStudio && 'gap-6'
            )}
          >
            {children}
          </StageRouteTransition>
        </div>
        {showRecipeDock && <RecipeDock />}
      </main>
    </div>
  )
}
