'use client'

import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { CircleUserRound, LayoutGrid, LogOut, Sparkles, type LucideIcon } from 'lucide-react'
import type { PortalView } from '@/lib/contractor/nav'
import type { PortalTheme } from '@/lib/contractor/theme'
import { useSwitchView } from './ViewSwitch'

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '•'
  )
}

/** Closes the menu: for items added by other parts of the portal (see ProfileMenu's children). */
const CloseMenu = createContext<() => void>(() => {})

/** Closes the profile menu, for an item that opens something of its own (a pop-up, a sheet). */
export function useCloseProfileMenu(): () => void {
  return useContext(CloseMenu)
}

const ITEM = 'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition hover:bg-[color-mix(in_srgb,var(--p-ink)_7%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)] disabled:opacity-50'

/**
 * One line of the profile menu: a link (href) or a button (onClick), with an
 * icon. For items added from elsewhere (children of ProfileMenu), so they look
 * the same.
 */
export function ProfileMenuItem({
  icon: Icon,
  children,
  href,
  onClick,
  disabled,
}: {
  icon: LucideIcon
  children: React.ReactNode
  href?: string
  onClick?: () => void
  disabled?: boolean
}) {
  const close = useCloseProfileMenu()
  const body = (
    <>
      <Icon className="h-4 w-4 shrink-0 text-[var(--p-muted)]" />
      <span className="min-w-0 flex-1">{children}</span>
    </>
  )
  if (href) {
    return (
      <Link role="menuitem" href={href} onClick={close} className={ITEM}>
        {body}
      </Link>
    )
  }
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={() => {
        onClick?.()
      }}
      className={ITEM}
    >
      {body}
    </button>
  )
}

/**
 * The round button with the person's initials at the top right, and the menu
 * it opens: who's signed in, their account, the simple portal or View all,
 * and sign out. Other parts of the portal add their own items as children
 * (built with ProfileMenuItem); they show above Sign out. Closes on Escape, a
 * tap outside, or choosing an item.
 */
export function ProfileMenu({
  name,
  roleLabel,
  companyName,
  view,
  theme: t,
  viewAs,
  onSignOut,
  signingOut,
  children,
}: {
  name: string
  roleLabel: string
  companyName: string
  view: PortalView
  /** The main column's colors (the light look's white, or the sidebar's own). */
  theme: PortalTheme
  /** In View as there's no sign-out here: Back to admin is in the yellow bar. */
  viewAs: boolean
  onSignOut: () => void
  signingOut: boolean
  /** Extra menu items (ProfileMenuItem), shown above Sign out. */
  children?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const { pending, error, switchTo } = useSwitchView(view)
  const close = () => setOpen(false)

  /**
   * Arrow keys, Home and End move between the items. Tab moves on as usual, also to an item's own
   * "?" (Add to home screen has one); the menu closes once focus leaves it (onBlur below).
   */
  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')]
    if (!items.length) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => {
      e.preventDefault()
      items[(i + items.length) % items.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(items.length - 1)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    // The first item, so the keyboard can go straight on.
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div
      ref={box}
      className="relative"
      data-tour="portal-profile"
      onBlur={(e) => {
        // Focus went somewhere outside the button and its menu (Tab past the last item, or a click elsewhere).
        if (open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        aria-label={`${name}: your account, the portal view and sign out`}
        title={`${name} · ${roleLabel}`}
        onClick={() => setOpen((o) => !o)}
        className="tap-target grid h-9 w-9 place-items-center rounded-full text-xs font-bold shadow-[0_8px_20px_-8px_rgba(249,234,28,0.7)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--p-primary)] focus-visible:ring-offset-2"
        style={{ background: '#F9EA1C', color: '#001428' }}
      >
        {initials(name)}
      </button>
      {error && !open && (
        <span role="alert" className="absolute right-0 top-[calc(100%+0.4rem)] z-50 w-56 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-[#fff] shadow-lg">
          {error}
        </span>
      )}
      {open && (
        <CloseMenu.Provider value={close}>
          <div
            id={`${id}-menu`}
            role="menu"
            aria-label="Your account"
            onKeyDown={onMenuKey}
            className="absolute right-0 top-[calc(100%+0.5rem)] z-50 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border p-1.5 shadow-[0_24px_60px_-20px_rgba(0,20,40,0.55)]"
            style={{ background: t.raised, borderColor: t.line, color: t.ink }}
          >
            <div className="px-3 pb-2 pt-2">
              <p className="truncate text-sm font-bold">{name}</p>
              <p className="truncate text-xs" style={{ color: t.muted }}>
                {roleLabel} · {companyName}
              </p>
            </div>
            <div className="my-1 border-t" style={{ borderColor: t.line }} />
            <ProfileMenuItem icon={CircleUserRound} href="/portal/account/">
              Your account
            </ProfileMenuItem>
            <ProfileMenuItem
              icon={view === 'simple' ? LayoutGrid : Sparkles}
              disabled={pending}
              onClick={() => {
                close()
                switchTo(view === 'simple' ? 'full' : 'simple')
              }}
            >
              {view === 'simple' ? 'View all: every page' : 'Back to the simple portal'}
            </ProfileMenuItem>
            {children}
            {!viewAs && (
              <>
                <div className="my-1 border-t" style={{ borderColor: t.line }} />
                <ProfileMenuItem
                  icon={LogOut}
                  disabled={signingOut}
                  onClick={() => {
                    close()
                    onSignOut()
                  }}
                >
                  Sign out
                </ProfileMenuItem>
              </>
            )}
          </div>
        </CloseMenu.Provider>
      )}
    </div>
  )
}
