'use client'

import { useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { LayoutGrid, Loader2, Sparkles } from 'lucide-react'
import { SIMPLE_NAV, type PortalView } from '@/lib/contractor/nav'
import { setPortalView } from '@/lib/contractor/portal-view-actions'

/** Pages the simple portal reaches without its menu: Account (the profile menu) and Training (Learn how on Home). */
const ALSO_SIMPLE = ['/portal/account/', '/portal/training/']

/** Whether this page is part of the simple portal (a quote, an order, the builder, Account, Training are; Customers isn't). */
export function inSimpleMenu(pathname: string | null): boolean {
  const path = !pathname ? '/portal/' : pathname.endsWith('/') ? pathname : `${pathname}/`
  return SIMPLE_NAV.some((i) => (i.href === '/portal/' ? path === '/portal/' : path.startsWith(i.href))) || ALSO_SIMPLE.some((p) => path.startsWith(p))
}

/**
 * Switches between the simple portal and View all, remembered for this person
 * (setPortalView). Going simple from a page the simple menu doesn't list goes
 * to Home; anything else stays on the page it's on, with the other menu.
 */
export function useSwitchView(view: PortalView) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const switchTo = (next: PortalView) => {
    if (next === view) return
    setError(null)
    start(async () => {
      const r = await setPortalView(next).catch(() => ({ ok: false as const, error: 'Could not switch. Check your connection and try again.' }))
      if (!r.ok) {
        setError(r.error)
        return
      }
      if (next === 'simple' && !inSimpleMenu(pathname)) router.push('/portal/')
      else router.refresh()
    })
  }
  return { pending, error, switchTo }
}

/**
 * The top bar's switch: "View all" opens every page the person can use; from
 * there "Simple" goes back to the few big buttons. On a phone it's just as
 * big a target, with a shorter word.
 */
export function ViewSwitch({ view, line, color }: { view: PortalView; line: string; color: string }) {
  const { pending, error, switchTo } = useSwitchView(view)
  const full = view === 'full'
  // Each name starts with the word on the button, so voice control finds it by what it says.
  const label = full ? 'Simple: just the main things' : 'View all: every page in your portal'
  const Icon = pending ? Loader2 : full ? Sparkles : LayoutGrid
  return (
    <span className="relative inline-flex">
      <button
        type="button"
        data-tour="portal-view-switch"
        title={label}
        aria-label={label}
        disabled={pending}
        onClick={() => switchTo(full ? 'simple' : 'full')}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-semibold transition hover:bg-white/5 disabled:opacity-60 sm:h-8 sm:px-3"
        style={{ borderColor: line, color }}
      >
        <Icon className={`h-3.5 w-3.5 ${pending ? 'animate-spin' : ''}`} />
        {full ? 'Simple' : 'View all'}
      </button>
      {error && (
        <span role="alert" className="absolute right-0 top-[calc(100%+0.4rem)] z-50 w-56 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-[#fff] shadow-lg">
          {error}
        </span>
      )}
    </span>
  )
}
