'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CircleUserRound, MonitorDown, Smartphone, X } from 'lucide-react'
import { InfoTip, type Help } from '@/components/contractor/InfoTip'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { themeStyle, type PortalTheme } from '@/lib/contractor/theme'
import { canOffer } from '@/lib/home-screen/platform'
import { addLabel, BUTTONS, homeScreenHelp, HomeScreenPopupView, StepsView, useHomeScreenPopup, type HomeScreenSkin } from './core'
import { installNow, rememberAdded, useHomeScreen, wasAdded } from './useHomeScreen'

/**
 * "Add to home screen" in the contractor portal: the item in the account menu at the top right, its
 * steps, and the pop-up that offers it after a few visits (core.tsx, settings.ts). PortalFrame
 * mounts the menu where the round initials button was, and the pop-up once.
 */

/** The page's portal colours as the dialog's --hs-* (and the --p-* its "?" carries), without the page backdrop. */
function sheetVars(theme: PortalTheme): React.CSSProperties {
  const all = themeStyle(theme) as Record<string, string>
  const vars = Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith('--') || k === 'color'))
  return {
    ...vars,
    '--hs-panel': theme.raised,
    '--hs-ink': theme.ink,
    '--hs-muted': theme.muted,
    '--hs-line': theme.line,
    '--hs-soft': `color-mix(in srgb, ${theme.ink} 5%, transparent)`,
    // "Tap here" in the pictures: the look's highlight (yellow on navy, deep gold on white).
    '--hs-mark': theme.accent,
  } as React.CSSProperties
}

/**
 * Keeps the keyboard inside an open dialog, closes it on Escape, and hands focus back to whatever had
 * it when the dialog closes. The dialog's main button takes focus itself (autoFocus).
 */
function useDialogKeys(panel: React.RefObject<HTMLElement | null>, onClose: () => void, returnTo?: React.RefObject<HTMLElement | null>) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        close.current()
        return
      }
      if (e.key !== 'Tab' || !panel.current) return
      const stops = [...panel.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      if (!stops.length) return
      const first = stops[0]
      const last = stops[stops.length - 1]
      const inside = panel.current.contains(document.activeElement)
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    const back = returnTo?.current
    return () => {
      window.removeEventListener('keydown', onKey)
      // Back to what opened it; a menu item that has since gone hands over to its menu's button.
      const to = before && before !== document.body && before.isConnected ? before : back
      if (to?.isConnected) to.focus()
    }
  }, [panel, returnTo])
}

/** The portal's dialog: a sheet up from the bottom on a phone, a card in the middle on bigger screens. */
function PortalSheet({
  theme,
  title,
  help,
  onClose,
  returnTo,
  children,
}: {
  theme: PortalTheme
  title: string
  help: Help
  onClose: () => void
  /** Where focus goes when it closes, if what opened it is gone. */
  returnTo?: React.RefObject<HTMLElement | null>
  children: React.ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDialogKeys(panel, onClose, returnTo)
  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-end justify-center font-sans antialiased sm:items-center sm:p-6" style={sheetVars(theme)}>
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-[var(--hs-line)] bg-[var(--hs-panel)] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5 text-[var(--hs-ink)] shadow-2xl sm:rounded-3xl sm:p-6"
      >
        <div className="mb-4 flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-lg font-bold leading-tight">
            <span id={titleId}>{title}</span>
            <InfoTip label={title} help={help} className="-my-1.5 ml-0.5 align-middle" />
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 -mt-1 shrink-0 rounded-full p-1.5 text-[var(--hs-muted)] transition hover:bg-[var(--hs-soft)]">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  )
}

function portalSkin(theme: PortalTheme): HomeScreenSkin {
  return {
    Frame: (props) => <PortalSheet theme={theme} {...props} />,
    primary: portalButton,
    secondary: portalGhostButton,
    quiet: 'rounded-full px-3 py-2.5 text-sm font-semibold text-[var(--hs-muted)] transition hover:text-[var(--hs-ink)]',
  }
}

/* ───────────────────────── the account menu ───────────────────────── */

/** What the menu needs from PortalFrame's viewer. */
interface MenuViewer {
  name: string
  roleLabel: string
  theme: PortalTheme
  viewAs: unknown
}

/**
 * The round button with your initials, top right. Where this browser can put the portal on the home
 * screen (and not in View as), it opens a small menu: your account, and Add to home screen.
 * Everywhere else, and before the page knows the device, it is the plain link to Account it always was.
 */
export function PortalAccountMenu({ viewer, initials }: { viewer: MenuViewer; initials: string }) {
  const info = useHomeScreen('portal')
  const t = viewer.theme
  const avatar = {
    className: 'grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold shadow-[0_8px_20px_-8px_rgba(249,234,28,0.7)]',
    style: { background: t.accent, color: t.surface },
  }
  if (viewer.viewAs || !info || !canOffer(info.way)) {
    return (
      <Link href="/portal/account/" title={`${viewer.name} · ${viewer.roleLabel}`} {...avatar}>
        {initials}
      </Link>
    )
  }
  return <MenuButton viewer={viewer} initials={initials} avatar={avatar} label={addLabel(info)} oneTap={info.way.kind === 'one-tap'} touch={info.touch} />
}

function MenuButton({
  viewer,
  initials,
  avatar,
  label,
  oneTap,
  touch,
}: {
  viewer: MenuViewer
  initials: string
  avatar: { className: string; style: React.CSSProperties }
  label: string
  oneTap: boolean
  touch: boolean
}) {
  // Open on the page it was opened on: a new page closes it (like the admin's drawers).
  const pathname = usePathname()
  const [openAt, setOpenAt] = useState<string | null>(null)
  const open = openAt === pathname
  const [steps, setSteps] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const m = viewer.theme.content ?? viewer.theme
  const info = useHomeScreen('portal')

  // Closes on a tap outside, or Escape (focus back on the button).
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpenAt(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenAt(null)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  const add = async () => {
    setOpenAt(null)
    if (oneTap) {
      const r = await installNow()
      if (r === 'accepted') return rememberAdded('portal')
      if (r === 'dismissed') return
    }
    setSteps(true)
  }

  const item = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition hover:bg-[color-mix(in_srgb,currentColor_7%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)]'
  const AddIcon = touch ? Smartphone : MonitorDown
  const help = homeScreenHelp('portal')
  return (
    // While open it holds the pop-up back (data-hold-popups), so the two never stack.
    <div ref={wrap} className="relative" data-hold-popups={open ? '' : undefined}>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${viewer.name}: your account and ${label.toLowerCase()}`}
        title={`${viewer.name} · ${viewer.roleLabel}`}
        onClick={() => setOpenAt(open ? null : pathname)}
        className={`${avatar.className} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[var(--p-primary)]`}
        style={avatar.style}
      >
        {initials}
      </button>
      {open && (
        <div
          id={menuId}
          className="absolute right-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border p-1.5 shadow-[0_24px_50px_-20px_rgba(0,0,0,0.55)]"
          style={{ background: m.raised, borderColor: m.line, color: m.ink }}
        >
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold">{viewer.name}</p>
            <p className="truncate text-xs" style={{ color: m.muted }}>
              {viewer.roleLabel}
            </p>
          </div>
          <div className="border-t pt-1.5" style={{ borderColor: m.line }}>
            <Link href="/portal/account/" className={item} onClick={() => setOpenAt(null)} autoFocus>
              <CircleUserRound className="h-5 w-5 shrink-0" style={{ color: m.muted }} /> Your account
            </Link>
            <div className="flex items-center">
              <button type="button" className={item} onClick={() => void add()}>
                <AddIcon className="h-5 w-5 shrink-0" style={{ color: m.primary }} /> {label}
              </button>
              <InfoTip label={label} help={help} size="xs" className="mr-1" />
            </div>
          </div>
        </div>
      )}
      {steps && info && (
        <PortalSheet theme={m} title={label} help={help} onClose={() => setSteps(false)} returnTo={button}>
          <div className="grid gap-4">
            {wasAdded('portal') && (
              <p className="rounded-xl bg-[var(--hs-soft)] px-3 py-2 text-[13px] leading-snug text-[var(--hs-muted)]">
                Already added it? Open Crazy Seal from your home screen instead of this browser.
              </p>
            )}
            <StepsView app="portal" way={info.way} />
            <div className={BUTTONS}>
              <button type="button" onClick={() => setSteps(false)} className={portalGhostButton}>
                Close
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  rememberAdded('portal')
                  setSteps(false)
                }}
                className={portalButton}
              >
                Done, I added it
              </button>
            </div>
          </div>
        </PortalSheet>
      )}
    </div>
  )
}

/* ───────────────────────── the pop-up ───────────────────────── */

/**
 * The timed "Add Crazy Seal to your home screen" pop-up (core.tsx). `paused` while the branded intro
 * plays; `off` in View as, where staff are looking at someone else's portal.
 */
export function PortalHomeScreenPopup({ userKey, theme, paused, off }: { userKey: string; theme: PortalTheme; paused: boolean; off: boolean }) {
  const popup = useHomeScreenPopup('portal', userKey, { paused, off })
  const skin = useMemo(() => portalSkin(theme), [theme])
  return <HomeScreenPopupView app="portal" skin={skin} popup={popup} />
}
