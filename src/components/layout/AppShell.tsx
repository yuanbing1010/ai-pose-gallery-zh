import { Suspense, lazy, type ReactNode } from 'react'
import { useLocation } from '@tanstack/react-router'
import { ShowcaseNavbar } from '@/components/layout/ShowcaseNavbar'
import { StageRouteTransition } from '@/components/motion/StageRouteTransition'
import { cn } from '@/lib/utils'

const RecipeDock = lazy(() =>
  import('@/components/layout/RecipeDock').then((m) => ({ default: m.RecipeDock }))
)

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
        isCanvas || isStudio
          ? 'h-dvh overscroll-none overflow-hidden'
          : isHomeBlindbox
            ? 'min-h-dvh lg:h-dvh lg:overscroll-none lg:overflow-hidden'
            : 'min-h-dvh'
      )}
    >
      <ShowcaseNavbar />

      <main
        className={cn(
          '@container/main relative z-10 flex min-w-0 flex-1 flex-col',
          isCanvas || isStudio
            ? 'min-h-0 overflow-hidden'
            : isHomeBlindbox
              ? 'min-h-0 lg:overflow-hidden'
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
                  ? 'max-w-[1420px] min-h-0 lg:overflow-hidden'
                  : isReferenceLibrary
                    ? 'max-w-[1476px] gap-6 px-3 pt-6 pb-24 sm:px-5 lg:px-7'
                    : 'max-w-[1476px] gap-6 px-3 pt-6 pb-10 sm:px-5 lg:px-7'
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
        {showRecipeDock && (
          <Suspense fallback={null}>
            <RecipeDock />
          </Suspense>
        )}
      </main>
    </div>
  )
}
