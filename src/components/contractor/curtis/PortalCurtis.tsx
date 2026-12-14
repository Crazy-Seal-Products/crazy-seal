'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Maximize2, X } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { MASCOT_HEAD, MASCOT_NAME } from '@/components/onboarding/mascot'
import { InfoTip } from '../InfoTip'
import { CurtisChat, type PortalCurtisStatus } from './CurtisChat'
import { OPEN_PORTAL_CURTIS, PORTAL_UNREAD } from './events'
import { needsPortalMicReload, policyAllows } from '@/components/curtis/media'

export type { PortalCurtisStatus }

/** The Crazy Curtis page (the menu's Support item): Curtis's chat is the page itself there. */
export const CURTIS_PAGE = '/portal/support/'

/**
 * Crazy Curtis in the contractor portal: the round seal button in the
 * bottom-right corner of every portal page (it took over from the feedback
 * button) and the panel it opens: one conversation, nothing to pick
 * (CurtisChat). On the Crazy Curtis page itself the button steps aside, since
 * the page is the same chat.
 *
 * On a phone the panel fills the screen and follows the part of the screen the
 * keyboard leaves (visualViewport), so the message box stays in sight while
 * typing on an iPhone.
 */
export function PortalCurtis({
  firstName,
  chatKey,
  proUserId,
  pageLabel,
  status,
  unread: unreadAtLoad,
}: {
  firstName: string
  /** Whose chat this tab remembers (an account; a View as is kept apart). */
  chatKey: string
  proUserId: string
  pageLabel: string
  status: PortalCurtisStatus
  /** Requests with a reply they haven't read, when the page loaded. */
  unread: number
}) {
  const pathname = usePathname()
  const onCurtisPage = pathname === CURTIS_PAGE || pathname === CURTIS_PAGE.slice(0, -1)
  const [open, setOpen] = useState(false)
  const reduce = useReducedMotion() ?? false

  // The count from when the page loaded, until the Crazy Curtis page reports a newer one (a reply was read).
  const [unreadNow, setUnreadNow] = useState<{ base: number; count: number } | null>(null)
  const unread = unreadNow && unreadNow.base === unreadAtLoad ? unreadNow.count : unreadAtLoad
  useEffect(() => {
    const onUnread = (e: Event) => {
      const count = (e as CustomEvent<number>).detail
      if (Number.isFinite(count)) setUnreadNow({ base: unreadAtLoad, count: Math.max(0, count) })
    }
    window.addEventListener(PORTAL_UNREAD, onUnread)
    return () => window.removeEventListener(PORTAL_UNREAD, onUnread)
  }, [unreadAtLoad])

  // "Ask Crazy Curtis" anywhere (a card on Home, the tour) opens the panel; on his own page, that page's chat takes it.
  useEffect(() => {
    if (onCurtisPage) return
    const onOpen = () => setOpen(true)
    window.addEventListener(OPEN_PORTAL_CURTIS, onOpen)
    return () => window.removeEventListener(OPEN_PORTAL_CURTIS, onOpen)
  }, [onCurtisPage])

  // Going to his page closes the panel (the page is the same chat).
  const [seenPath, setSeenPath] = useState(pathname)
  if (seenPath !== pathname) {
    setSeenPath(pathname)
    if (onCurtisPage && open) setOpen(false)
  }

  // The voice button needs the portal's Permissions-Policy (the microphone; see next.config.ts), which
  // a browser applies to a page as it loads. Arriving here by an in-app navigation from another page
  // (a public page's sign-in link, the Pro Hub's sign-in) keeps that page's policy, where the
  // microphone is off: reload once, so this page is loaded as a portal page, as the admin's Curtis
  // does (CurtisPanel.tsx). This runs once per page load (the button stays mounted across portal
  // pages) and can't loop.
  useEffect(() => {
    let loadedAs: string | null = null
    try {
      const entry = performance.getEntriesByType('navigation')[0]
      loadedAs = entry ? new URL(entry.name).pathname : null
    } catch {
      return
    }
    const allows = policyAllows(document, 'microphone')
    if (needsPortalMicReload(loadedAs, window.location.pathname, allows === null ? null : !allows)) window.location.reload()
  }, [])

  // Escape closes the panel, unless a "?" note (or another dialog over it) handled it first.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // Closing the panel puts the keyboard back on the seal button, unless they've moved on.
  const launcher = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement
      if (!active || active === document.body || active.closest('[data-portal-curtis]')) launcher.current?.focus({ preventScroll: true })
    }
    wasOpen.current = open
  }, [open])

  const box = useKeyboardBox(open)

  if (onCurtisPage) return null

  return (
    <div data-portal-curtis="" className="print:hidden">
      <button
        ref={launcher}
        type="button"
        // The welcome tour's "Ask Crazy Curtis" step points here.
        data-tour="portal-feedback"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? `Close ${MASCOT_NAME}` : `Ask ${MASCOT_NAME} for help`}
        aria-expanded={open}
        title={`Ask ${MASCOT_NAME}`}
        className={twMerge(
          'group fixed bottom-4 right-4 z-[55] grid h-14 w-14 place-items-center rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] shadow-[0_10px_28px_-8px_rgb(47_128_216/0.7),0_2px_6px_rgb(0_0_0/0.25)] ring-2 ring-[#F5C542] transition duration-200 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#fff] sm:bottom-5 sm:right-5',
          open && 'max-sm:hidden [@media(max-height:500px)]:hidden',
        )}
      >
        {open ? (
          <X className="h-6 w-6 text-[#123a66]" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={MASCOT_HEAD} alt="" className="h-full w-full rounded-full object-cover transition-transform duration-200 group-hover:scale-105" draggable={false} />
        )}
        {!open && unread > 0 && (
          <span
            className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#5BA411] px-1 text-[10.5px] font-bold text-[#fff] ring-2 ring-[#fff]"
            aria-label={unread === 1 ? 'One of your requests has a reply' : `${unread} of your requests have replies`}
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.section
            role="dialog"
            aria-label={MASCOT_NAME}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            style={box ?? undefined}
            className="fixed inset-x-0 top-0 z-[60] flex h-[100dvh] flex-col overflow-hidden border-white/10 bg-[var(--p-raised,#13253d)] text-[var(--p-ink,#F5F1EC)] curtis-float:inset-auto curtis-float:bottom-[5.5rem] curtis-float:right-5 curtis-float:top-auto curtis-float:h-[min(46rem,calc(100dvh-7rem))] curtis-float:w-[26rem] curtis-float:rounded-3xl curtis-float:border curtis-float:shadow-[0_30px_80px_-20px_rgb(0_0_0/0.45)]"
          >
            <header className="flex shrink-0 items-center gap-3 border-b border-white/10 px-3.5 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MASCOT_HEAD} alt="" className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-b from-[#e3f1ff] to-[#9cc8f2] ring-2 ring-[#F5C542]/70" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[16px] font-bold leading-tight">
                  {MASCOT_NAME}
                  <InfoTip
                    label={MASCOT_NAME}
                    size="sm"
                    className="-my-1"
                    help={{
                      what: `${MASCOT_NAME} is Crazy Seal’s helper, right here in your portal. Just tell him what you need, in your own words.`,
                      points: [
                        'Ask how to do something in the portal, or about Crazy Seal products and putting them on.',
                        'He can look up your own orders (with tracking), warranties, quotes, customers, jobs, roofs, training, prices and team, as far as your role can see them.',
                        'Need the Crazy Seal team? Tell him. He writes it up, adds your photos, and shows you a card. Nothing is sent until you press its button.',
                        'Ask him “did they answer?” to see the team’s reply to a request.',
                        'If he can’t answer right now, the same box sends your message straight to the team.',
                        'AI can make mistakes. Check anything important before you tell a customer.',
                      ],
                    }}
                  />
                </p>
                <p className="truncate text-[12.5px] text-[var(--p-muted,#9DA3AB)]">Here to help · on {pageLabel}</p>
              </div>
              <Link
                href={CURTIS_PAGE}
                onClick={() => setOpen(false)}
                aria-label="Open Curtis full screen"
                title="Open Curtis full screen"
                className="hidden h-10 w-10 place-items-center rounded-xl text-[var(--p-muted,#9DA3AB)] transition hover:bg-white/10 hover:text-[var(--p-ink,#fff)] curtis-float:grid"
              >
                <Maximize2 className="h-4.5 w-4.5" />
              </Link>
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-xl text-[var(--p-muted,#9DA3AB)] transition hover:bg-white/10 hover:text-[var(--p-ink,#fff)]">
                <X className="h-5 w-5" />
              </button>
            </header>
            <div className="flex min-h-0 flex-1 flex-col">
              <CurtisChat
                mode="panel"
                firstName={firstName}
                chatKey={chatKey}
                proUserId={proUserId}
                pageLabel={pageLabel}
                status={status}
                unread={unread}
                onNavigate={() => {
                  if (window.matchMedia(FULL_SCREEN).matches) setOpen(false)
                }}
              />
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Where the panel fills the screen: a phone held upright or sideways (the curtis-float variant's opposite, globals.css). */
const FULL_SCREEN = '(max-width: 639px), (max-height: 500px)'

/**
 * On a phone, the part of the screen the keyboard leaves (window.visualViewport), as the panel's
 * height and top, so the message box isn't hidden under the keyboard (iOS doesn't shrink a
 * full-screen panel for it). Null on wider screens or where the browser can't tell.
 */
function useKeyboardBox(open: boolean): { height: number; top: number } | null {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null)
  useEffect(() => {
    const vv = window.visualViewport
    if (!open || !vv) return
    const narrow = window.matchMedia(FULL_SCREEN)
    const update = () => setBox(narrow.matches ? { height: Math.round(vv.height), top: Math.round(vv.offsetTop) } : null)
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    narrow.addEventListener('change', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      narrow.removeEventListener('change', update)
      setBox(null)
    }
  }, [open])
  return box
}
