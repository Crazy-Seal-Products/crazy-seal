'use client'

import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CircleUserRound, X, type LucideIcon } from 'lucide-react'
import { InfoTip } from '@/components/contractor/InfoTip'
import { portalButton, portalGhostButton } from '@/components/portal/portal-styles'
import { themeStyle, type PortalTheme } from '@/lib/contractor/theme'
import { BUTTONS, HomeScreenPopupView, StepsView, addLabel, homeScreenHelp, useHomeScreenItem, useHomeScreenPopup, type FrameProps, type HomeScreenSkin } from './core'
import { closeSteps, rememberAdded, useHomeScreen, useStepsRequest, wasAdded } from './useHomeScreen'

/**
 * "Add to home screen" in the contractor portal (core.tsx has what the admin shares):
 *
 * - PortalHomeScreenItem: the line in the account menu at the top right. Self-contained: render it as
 *   one of the menu's children and give it the menu's own item component and close hook, e.g.
 *   `<PortalHomeScreenItem viewAs={…} Item={ProfileMenuItem} useCloseMenu={useCloseProfileMenu} />`.
 *   It hides itself where it isn't offered.
 * - PortalHomeScreen: mounted once in the portal frame. It shows the steps the item asks for (a menu's
 *   items go when it closes) and the timed pop-up (src/lib/home-screen/settings.ts).
 * - PortalAccountMenu: the initials button as a small menu (Your account, Add to home screen), for a
 *   portal frame that has no account menu of its own.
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
 * While a dialog is open: the keyboard stays inside it, Escape closes it, the page behind doesn't
 * scroll, and focus goes back to what opened it when it closes (or to `returnTo`, when that was a
 * menu item that has gone since). Its main button takes focus itself (autoFocus).
 */
function useDialogKeys(panel: React.RefObject<HTMLElement | null>, onClose: () => void, returnTo: HTMLElement | null) {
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
    const scroll = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = scroll
      const to = before && before !== document.body && before.isConnected ? before : returnTo
      if (to?.isConnected) to.focus()
    }
  }, [panel, returnTo])
}

/** The portal's dialog: a sheet up from the bottom on a phone, a card in the middle on bigger screens. */
function PortalSheet({ theme, title, help, onClose, returnTo = null, children }: FrameProps & { theme: PortalTheme; returnTo?: HTMLElement | null }) {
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

/** The pop-up's colours, from the host: the skin's Frame is defined once, so a new theme object never rebuilds it. */
const SheetTheme = createContext<PortalTheme | null>(null)

function PopupFrame(props: FrameProps) {
  const theme = useContext(SheetTheme)
  return theme ? <PortalSheet theme={theme} {...props} /> : null
}

const PORTAL_SKIN: HomeScreenSkin = {
  Frame: PopupFrame,
  primary: portalButton,
  secondary: portalGhostButton,
  quiet: 'rounded-full px-3 py-2.5 text-sm font-semibold text-[var(--hs-muted)] transition hover:text-[var(--hs-ink)]',
}

/* ───────────────────────── the account menu's item ───────────────────────── */

/** A menu's own line: an icon, words, and what a tap does (the shape of the portal menu's item). */
export type MenuItemComponent = (props: { icon: LucideIcon; onClick?: () => void; children: React.ReactNode }) => React.ReactNode

/**
 * "Add to home screen" as one line of an account menu, with its "?" beside it. Nothing at all where it
 * isn't offered (inside the home screen app, a browser that can't install, View as). One tap: the
 * browser's own install where it has one, otherwise the steps (shown by PortalHomeScreen).
 *
 * `useCloseMenu` is the menu's hook for closing it (the portal menu's useCloseProfileMenu), called here
 * because this line is inside the menu: called anywhere outside it, such a hook gets nothing to close.
 */
export function PortalHomeScreenItem({ viewAs, Item, useCloseMenu }: { viewAs: boolean; Item: MenuItemComponent; useCloseMenu: () => () => void }) {
  const closeMenu = useCloseMenu()
  const item = useHomeScreenItem('portal', { off: viewAs })
  const row = useRef<HTMLDivElement>(null)
  if (!item) return null
  return (
    <div ref={row} className="flex items-center">
      <Item
        icon={item.icon}
        onClick={() => {
          // Focus goes back to the menu's button when the steps close: this line goes with the menu.
          const trigger = row.current?.closest('[role="menu"]')?.parentElement?.querySelector<HTMLElement>(':scope > button') ?? null
          closeMenu()
          void item.select(trigger)
        }}
      >
        {item.label}
      </Item>
      <InfoTip label={item.label} help={item.help} size="xs" className="mr-1 shrink-0" />
    </div>
  )
}

/* ───────────────────────── the account menu (until the frame has its own) ───────────────────────── */

/** Closes the stand-in menu, for its items (the same shape as the portal menu's useCloseProfileMenu). */
const CloseStandInMenu = createContext<() => void>(() => {})
const useCloseStandInMenu = () => useContext(CloseStandInMenu)

const MENU_ITEM =
  'flex min-h-11 w-full min-w-0 items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition hover:bg-[color-mix(in_srgb,currentColor_7%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)]'

function MenuItem({ icon: Icon, href, onClick, children }: { icon: LucideIcon; href?: string; onClick?: () => void; children: React.ReactNode }) {
  const body = (
    <>
      <Icon className="h-5 w-5 shrink-0 text-[var(--p-muted)]" />
      <span className="min-w-0 flex-1">{children}</span>
    </>
  )
  return href ? (
    <Link role="menuitem" href={href} onClick={onClick} className={MENU_ITEM}>
      {body}
    </Link>
  ) : (
    <button type="button" role="menuitem" onClick={onClick} className={MENU_ITEM}>
      {body}
    </button>
  )
}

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
  const viewAs = Boolean(viewer.viewAs)
  const offered = useHomeScreenItem('portal', { off: viewAs }) !== null
  const t = viewer.theme
  const avatar = {
    className: 'grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold shadow-[0_8px_20px_-8px_rgba(249,234,28,0.7)]',
    style: { background: t.accent, color: t.surface },
  }
  if (!offered) {
    return (
      <Link href="/portal/account/" title={`${viewer.name} · ${viewer.roleLabel}`} {...avatar}>
        {initials}
      </Link>
    )
  }
  return <MenuButton viewer={viewer} initials={initials} avatar={avatar} />
}

function MenuButton({ viewer, initials, avatar }: { viewer: MenuViewer; initials: string; avatar: { className: string; style: React.CSSProperties } }) {
  // Open on the page it was opened on: a new page closes it (like the admin's drawers).
  const pathname = usePathname()
  const [openAt, setOpenAt] = useState<string | null>(null)
  const open = openAt === pathname
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const m = viewer.theme.content ?? viewer.theme
  const close = () => setOpenAt(null)

  // Open: the first line takes focus. It closes on a tap outside, Escape (focus back on the button),
  // or the keyboard leaving it.
  useEffect(() => {
    if (!open) return
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpenAt(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenAt(null)
        button.current?.focus()
      }
    }
    const left = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && !wrap.current?.contains(e.relatedTarget)) setOpenAt(null)
    }
    const el = wrap.current
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    el?.addEventListener('focusout', left)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', key)
      el?.removeEventListener('focusout', left)
    }
  }, [open])

  return (
    <div ref={wrap} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${viewer.name}: your account, and add to home screen`}
        title={`${viewer.name} · ${viewer.roleLabel}`}
        onClick={() => setOpenAt(open ? null : pathname)}
        className={`${avatar.className} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)] focus-visible:ring-offset-2`}
        style={avatar.style}
      >
        {initials}
      </button>
      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="Your account"
          className="absolute right-0 top-full z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border p-1.5 shadow-[0_24px_50px_-20px_rgba(0,0,0,0.55)]"
          style={{ background: m.raised, borderColor: m.line, color: m.ink }}
        >
          <div className="px-3 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold">{viewer.name}</p>
            <p className="truncate text-xs" style={{ color: m.muted }}>
              {viewer.roleLabel}
            </p>
          </div>
          <CloseStandInMenu.Provider value={close}>
            <div className="border-t pt-1.5" style={{ borderColor: m.line }}>
              <MenuItem icon={CircleUserRound} href="/portal/account/" onClick={close}>
                Your account
              </MenuItem>
              <PortalHomeScreenItem viewAs={false} Item={MenuItem} useCloseMenu={useCloseStandInMenu} />
            </div>
          </CloseStandInMenu.Provider>
        </div>
      )}
    </div>
  )
}

/* ───────────────────────── the host: the steps and the pop-up ───────────────────────── */

/**
 * Mounted once in the portal frame. Shows the steps when the account menu's item asks, and the timed
 * pop-up (core.tsx). `theme`: the page's colours. `paused` while the branded intro plays; `off` in
 * View as, where staff are looking at someone else's portal.
 */
export function PortalHomeScreen({ userKey, theme, paused, off }: { userKey: string; theme: PortalTheme; paused: boolean; off: boolean }) {
  const popup = useHomeScreenPopup('portal', userKey, { paused, off })
  const steps = useStepsRequest('portal')
  const info = useHomeScreen('portal', { remember: !off })
  return (
    <SheetTheme.Provider value={theme}>
      <HomeScreenPopupView app="portal" skin={PORTAL_SKIN} popup={popup} />
      {steps.open && info && !off && (
        <PortalSheet theme={theme} title={addLabel(info)} help={homeScreenHelp('portal')} onClose={closeSteps} returnTo={steps.returnTo}>
          <div className="grid gap-4">
            {wasAdded('portal') && (
              <p className="rounded-xl bg-[var(--hs-soft)] px-3 py-2 text-[13px] leading-snug text-[var(--hs-muted)]">
                Already added it? Open Crazy Seal from your home screen instead of this browser.
              </p>
            )}
            <StepsView app="portal" way={info.way} />
            <div className={BUTTONS}>
              <button type="button" onClick={closeSteps} className={portalGhostButton}>
                Close
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => {
                  rememberAdded('portal')
                  closeSteps()
                }}
                className={portalButton}
              >
                Done, I added it
              </button>
            </div>
          </div>
        </PortalSheet>
      )}
    </SheetTheme.Provider>
  )
}

