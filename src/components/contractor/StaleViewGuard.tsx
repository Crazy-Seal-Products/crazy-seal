'use client'

import { useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react'
import { VIEW_AS_HOME, VIEW_AS_MARK_COOKIE } from '@/lib/pro/view-as-shared'

/** The view's tag in this browser now, or null once no view is open. */
function readMark(): string | null {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${VIEW_AS_MARK_COOKIE}=`))
  return hit ? decodeURIComponent(hit.slice(VIEW_AS_MARK_COOKIE.length + 1)) : null
}

/** The browser's own shortcuts (reload, close, new tab, address bar), which reach no page code. */
const BROWSER_KEYS = new Set(['r', 'w', 't', 'l'])

/** Moments a person comes back to this tab, or is about to use it. */
const COMES_BACK = ['focus', 'pageshow'] as const
const USES = ['pointerdown', 'mousedown', 'click', 'keydown', 'submit'] as const

/**
 * View as in a tab whose view has since changed. A browser holds one view at a
 * time: pressing View as again (in any tab) replaces it, and Back to admin or
 * the hour running out ends it. Anything this tab then saved would go to
 * whoever the browser's view names now, under this tab's old banner. So when
 * the view's tag no longer matches the one this page was drawn with, the page
 * is covered and every click, key and form outside the notice is stopped
 * before it reaches the page.
 */
export function StaleViewGuard({ mark }: { mark: string }) {
  const box = useRef<HTMLDivElement>(null)
  const action = useRef<HTMLAnchorElement>(null)
  const titleId = useId()
  const textId = useId()

  const subscribe = useCallback(
    (changed: () => void) => {
      const guard = (event: Event) => {
        if (readMark() === mark || box.current?.contains(event.target as Node)) return
        if (event instanceof KeyboardEvent && (event.metaKey || event.ctrlKey) && BROWSER_KEYS.has(event.key.toLowerCase())) return
        event.preventDefault()
        event.stopPropagation()
        changed()
        // Keys pressed after a click on the dark backdrop would otherwise all be stopped: back to the notice.
        action.current?.focus()
      }
      const visible = () => {
        if (document.visibilityState === 'visible') changed()
      }
      COMES_BACK.forEach((type) => window.addEventListener(type, changed))
      USES.forEach((type) => document.addEventListener(type, guard, true))
      document.addEventListener('visibilitychange', visible)
      return () => {
        COMES_BACK.forEach((type) => window.removeEventListener(type, changed))
        USES.forEach((type) => document.removeEventListener(type, guard, true))
        document.removeEventListener('visibilitychange', visible)
      }
    },
    [mark],
  )
  // On the server (and while hydrating) the page is the view it was drawn for.
  const now = useSyncExternalStore(subscribe, readMark, () => mark)
  const state = now === mark ? null : now ? 'replaced' : 'ended'

  useEffect(() => {
    if (state) action.current?.focus()
  }, [state])

  if (!state) return null
  return (
    <div className="fixed inset-0 z-[300] grid place-items-center bg-[#06101f]/75 p-4 font-sans backdrop-blur-sm" ref={box}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        className="w-full max-w-md rounded-2xl bg-white p-6 text-[#10203a] shadow-2xl"
      >
        <p id={titleId} className="text-lg font-bold">
          {state === 'replaced' ? 'This tab is out of date' : 'This view has ended'}
        </p>
        <p id={textId} className="mt-2 text-base leading-relaxed text-[#3a4a63]">
          {state === 'replaced'
            ? 'You opened another portal in a different tab. View as works in one portal at a time, so this tab can’t be used any more. Nothing was changed. Close this tab, or press the button to load the portal you opened last.'
            : 'You went back to admin in another tab, or the hour ran out. Close this tab, or go back to admin.'}
        </p>
        <div className="mt-5 flex justify-end">
          {/* A full page load, so the banner and menu are drawn again for the view the browser holds now. */}
          <a
            ref={action}
            href={state === 'replaced' ? '/portal/' : VIEW_AS_HOME}
            className="rounded-full bg-[#1d1300] px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-black"
          >
            {state === 'replaced' ? 'Load the portal I opened last' : 'Back to admin'}
          </a>
        </div>
      </div>
    </div>
  )
}
