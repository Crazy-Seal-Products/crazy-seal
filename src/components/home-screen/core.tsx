'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Check, Copy, MonitorDown, Smartphone, type LucideIcon } from 'lucide-react'
import type { Help } from '@/components/help/HelpTip'
import { tourSeen, useTour } from '@/components/onboarding/tour'
import { HOME_SCREEN_APPS, type HomeScreenApp } from '@/lib/home-screen/apps'
import { canOffer, needsOtherBrowser, type HomeScreenWay } from '@/lib/home-screen/platform'
import {
  deviceAnswerFor,
  isLastChance,
  isQuietPage,
  noteAnswer,
  noteShown,
  noteVisit,
  popupDueAt,
  readRecord,
  withDeviceAnswer,
  type PopupAnswer,
  type PopupRecord,
} from '@/lib/home-screen/rules'
import { HOME_SCREEN_POPUP } from '@/lib/home-screen/settings'
import { homeScreenSteps } from '@/lib/home-screen/steps'
import { StepPicture } from './StepPicture'
import {
  currentHomeScreenInfo,
  deviceAnswer,
  finishedHere,
  installNow,
  rememberAdded,
  rememberOnDevice,
  requestSteps,
  useHomeScreen,
  type HomeScreenInfo,
} from './useHomeScreen'

/**
 * The pieces the contractor portal (portal.tsx) and the admin (admin.tsx) share: the steps with
 * their pictures, the pop-up's question, and the pop-up's timing. Each place brings its own skin:
 * its dialog, its buttons and its "?".
 */

export interface FrameProps {
  title: string
  help: Help
  /** The X, Escape, or a tap outside. */
  onClose: () => void
  children: React.ReactNode
}

export interface HomeScreenSkin {
  /**
   * A dialog in this place's look. A component defined once (not made per render), so a page
   * refresh while it is open doesn't rebuild it and lose the person's place.
   */
  Frame: React.ComponentType<FrameProps>
  primary: string
  secondary: string
  /** A plain text button (No thanks). */
  quiet: string
}

/* ───────────────────────── words ───────────────────────── */

export function addLabel(info: HomeScreenInfo | null): string {
  return info?.way.kind === 'desktop' || (info?.way.kind === 'one-tap' && !info.way.touch) ? 'Install as an app' : 'Add to home screen'
}

/** The "?" beside the menu item and on the steps. */
export function homeScreenHelp(app: HomeScreenApp): { what: string; points: string[] } {
  const portal = app === 'portal'
  return {
    what: portal
      ? 'Puts a Crazy Seal button on your phone’s home screen. Tap it and your portal opens full screen, like an app. There’s nothing to download from an app store, and it’s free.'
      : 'Puts a CS Admin button on your phone’s home screen. Tap it and the admin opens full screen, like an app. There’s nothing to download from an app store.',
    points: [
      'On an Android phone it takes one tap. On an iPhone or iPad you add it from the Share button; the steps show you where.',
      portal
        ? 'It opens already signed in. You stay signed in for 30 days at a time, then it asks you to sign in once more.'
        : 'It opens already signed in, the same as this browser.',
      'On a computer it opens in its own window, like any other program.',
      'To remove it later, press and hold the icon on your home screen and choose Remove.',
    ],
  }
}

/* ───────────────────────── the steps ───────────────────────── */

/** How to add it on this device, a picture for each step. Null when there are no steps to show. */
export function StepsView({ app, way }: { app: HomeScreenApp; way: HomeScreenWay }) {
  const a = HOME_SCREEN_APPS[app]
  // The one tap didn't happen after all (the browser's prompt was used up): its browser's menu steps.
  const steps = homeScreenSteps(way.kind === 'one-tap' ? (way.touch ? { kind: 'android', browser: 'chrome' } : { kind: 'desktop', browser: 'chrome' }) : way, a.labels)
  if (!steps) return null
  return (
    <div className="grid gap-3 text-[var(--hs-ink)]">
      <p className="text-[15px] font-semibold">{steps.title}</p>
      <ol className="grid gap-2.5">
        {steps.steps.map((step, i) => (
          <li key={i} className="flex items-start gap-3">
            {step.picture ? (
              <StepPicture picture={step.picture} iconSrc={a.icons.apple} iconName={a.labels.iconName} />
            ) : (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--hs-mark)_16%,transparent)] text-[12px] font-bold text-[var(--hs-mark)]">
                {i + 1}
              </span>
            )}
            <p className="min-w-0 pt-0.5 text-[14px] leading-snug">
              {step.picture && <span className="mr-1 font-bold text-[var(--hs-mark)]">{i + 1}.</span>}
              {step.text}
            </p>
          </li>
        ))}
      </ol>
      {steps.openIn && <CopyStartLink app={app} browser={steps.openIn} />}
      {steps.note && <p className="text-[13px] leading-snug text-[var(--hs-muted)]">{steps.note}</p>}
    </div>
  )
}

function CopyStartLink({ app, browser }: { app: HomeScreenApp; browser: string }) {
  const [copied, setCopied] = useState(false)
  const url = typeof window === 'undefined' ? HOME_SCREEN_APPS[app].startUrl : new URL(HOME_SCREEN_APPS[app].startUrl, window.location.origin).href
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--hs-line)] bg-[var(--hs-soft)] px-3 py-2">
      <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--hs-muted)]">{url}</span>
      <button
        type="button"
        onClick={() =>
          navigator.clipboard
            ?.writeText(url)
            .then(() => {
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1800)
            })
            .catch(() => undefined)
        }
        className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold text-[var(--hs-mark)] ring-1 ring-[var(--hs-line)] transition hover:bg-[var(--hs-soft)]"
        aria-label={`Copy the link, to open it in ${browser}`}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </div>
  )
}

/* ───────────────────────── the menu item ───────────────────────── */

export interface HomeScreenItem {
  label: string
  icon: LucideIcon
  help: { what: string; points: string[] }
  /**
   * What the item does: the browser's own one tap where it offers one, otherwise the steps, shown by
   * the host mounted once in the frame (a menu's items go when it closes). `returnTo`: where focus
   * goes when the steps close, usually the menu's button.
   */
  select: (returnTo: HTMLElement | null) => Promise<void>
}

/**
 * "Add to home screen" for an account menu, or null where it isn't offered: inside the home screen
 * app, where this browser can't install anything, or in View as (`off`).
 */
export function useHomeScreenItem(app: HomeScreenApp, { off = false }: { off?: boolean } = {}): HomeScreenItem | null {
  const info = useHomeScreen(app, { remember: !off })
  if (off || !info || !canOffer(info.way)) return null
  return {
    label: addLabel(info),
    icon: info.touch ? Smartphone : MonitorDown,
    help: homeScreenHelp(app),
    select: async (returnTo) => {
      if (info.way.kind === 'one-tap') {
        const r = await installNow()
        if (r === 'accepted') return rememberAdded(app)
        if (r === 'dismissed') return
      }
      requestSteps(app, returnTo)
    },
  }
}

/* ───────────────────────── the pop-up ───────────────────────── */

/** The pop-up's buttons: stacked full width on a phone with the main one on top, in a row on bigger screens. */
export const BUTTONS = 'flex flex-col-reverse gap-2 [&>button]:w-full [&>button]:justify-center sm:flex-row sm:flex-wrap sm:items-center sm:justify-end sm:[&>button]:w-auto'

const recordKey = (app: HomeScreenApp, userKey: string) => `cs_home_screen_v1:${app}:popup:${userKey}`

function readStored(key: string): PopupRecord | null {
  try {
    return readRecord(window.localStorage.getItem(key))
  } catch {
    return null
  }
}

/** Saves the record; false when the browser didn't keep it (blocked or full storage). */
function store(key: string, rec: PopupRecord): boolean {
  try {
    const raw = JSON.stringify(rec)
    window.localStorage.setItem(key, raw)
    return window.localStorage.getItem(key) === raw
  } catch {
    // Blocked storage: nothing is counted, so the pop-up never appears (rather than every visit).
    return false
  }
}

/** Something else has the screen: another pop-up, an open menu, or a part of the page that asks for quiet. */
function screenBusy(): boolean {
  if (document.querySelector('[aria-modal="true"], [role="menu"], [data-hold-popups]')) return true
  const el = document.activeElement as HTMLElement | null
  // Typing into a form: don't take the keyboard away.
  if (el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|submit|reset|range|color|file)$/i.test((el as HTMLInputElement).type)))) {
    return true
  }
  return false
}

export interface PopupState {
  info: HomeScreenInfo
  /** The last time it will appear: no Later. */
  lastChance: boolean
  view: 'ask' | 'steps'
}

/**
 * The pop-up's timing for one person (settings.ts has the rule). Counts their visits on this device,
 * and opens the pop-up when it is due and the screen is clear: never during the branded intro
 * (`paused`), before they have closed the welcome tour or while it is open, during another pop-up or
 * an open menu, on getting-started and training pages, while they type, in a browser inside another
 * app, or in View as (`off`).
 */
export function useHomeScreenPopup(app: HomeScreenApp, userKey: string, { paused = false, off = false }: { paused?: boolean; off?: boolean } = {}) {
  const info = useHomeScreen(app, { remember: !off })
  const tour = useTour()
  const tourOpen = Boolean(tour?.open)
  const pathname = usePathname()
  const [state, setState] = useState<PopupState | null>(null)
  const key = recordKey(app, userKey)
  const open = state !== null

  // Count the visit, and keep it going while the page is open (every page, and every 30 seconds).
  // What the device remembers (the server's cookie) is laid over the record, so a wiped one starts
  // where it left off; and anything the device should remember that an earlier send lost is sent again.
  useEffect(() => {
    if (off) return
    const seen = () => {
      if (document.visibilityState === 'visible') store(key, withDeviceAnswer(noteVisit(readStored(key), Date.now()), deviceAnswer(app)))
    }
    seen()
    const rec = readStored(key)
    const owed = rec && deviceAnswerFor(rec)
    if (owed) rememberOnDevice(app, owed)
    const t = window.setInterval(seen, 30_000)
    document.addEventListener('visibilitychange', seen)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [key, off, pathname, app])

  const s = HOME_SCREEN_POPUP
  const eligible = !off && info !== null && canOffer(info.way) && !needsOtherBrowser(info.way) && (!s.phonesAndTabletsOnly || info.touch)

  useEffect(() => {
    if (!eligible || open || paused || tourOpen) return
    // Finished for good (added, declined, or shown the most times): nothing to check.
    const stored = readStored(key)
    if (finishedHere(app) || (stored && (stored.done || stored.times >= s.maxTimes))) return
    const check = () => {
      if (!tourSeen(app, userKey) || finishedHere(app)) return
      if (document.visibilityState !== 'visible' || isQuietPage(window.location.pathname, window.location.search) || screenBusy()) return
      const rec = readStored(key)
      const due = rec ? popupDueAt(rec) : null
      if (!rec || due === null || Date.now() < due) return
      // Count it first, and only show it if that was saved: a browser that won't keep the count
      // would otherwise bring it back after every answer.
      if (!store(key, noteShown(rec, Date.now()))) return
      const lastChance = isLastChance(rec)
      // Showing it uses a chance whatever happens next (even a closed tab): the first leaves one more
      // ("later"), the last ends it ("declined"; adding it afterwards still wins). Kept where Safari
      // won't wipe it.
      rememberOnDevice(app, lastChance ? 'declined' : 'later')
      setState({ info: info!, lastChance, view: 'ask' })
    }
    // A moment after each page settles, then every 15 seconds.
    const first = window.setTimeout(check, 1500)
    const t = window.setInterval(check, 15_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(t)
    }
  }, [eligible, open, paused, tourOpen, app, userKey, key, info, pathname, s.maxTimes])

  const answer = useCallback(
    (a: PopupAnswer) => {
      const rec = readStored(key)
      const next = rec ? noteAnswer(rec, a, Date.now()) : null
      if (next) store(key, next)
      if (a === 'added') rememberAdded(app)
      else {
        const kept = next ? deviceAnswerFor(next) : a === 'no' ? 'declined' : null
        if (kept) rememberOnDevice(app, kept)
      }
      setState(null)
    },
    [key, app],
  )

  // The browser said it was installed (from its own menu, say) while the pop-up was open: it counts
  // as added, and the pop-up goes (below).
  const justAdded = Boolean(info?.justAdded)
  useEffect(() => {
    if (!open || !justAdded) return
    const rec = readStored(key)
    if (rec) store(key, noteAnswer(rec, 'added', Date.now()))
    rememberAdded(app)
  }, [open, justAdded, key, app])

  /** "Add to home screen": the browser's one tap where there is one, otherwise the steps. */
  const add = useCallback(async () => {
    if (!state) return
    if (state.info.way.kind === 'one-tap') {
      const r = await installNow()
      if (r !== 'unavailable') return answer(r === 'accepted' ? 'added' : 'later')
      // The prompt was used up: show this browser's steps instead.
      return setState({ ...state, info: currentHomeScreenInfo(), view: 'steps' })
    }
    setState({ ...state, view: 'steps' })
  }, [state, answer])

  return { state: justAdded ? null : state, add, answer }
}

/** The pop-up itself, in a place's skin. */
export function HomeScreenPopupView({ app, skin, popup }: { app: HomeScreenApp; skin: HomeScreenSkin; popup: ReturnType<typeof useHomeScreenPopup> }) {
  const { state, add, answer } = popup
  if (!state) return null
  const a = HOME_SCREEN_APPS[app]
  const portal = app === 'portal'
  const { Frame } = skin
  return (
    <Frame
      title={portal ? 'Add Crazy Seal to your home screen' : 'Add the admin to your home screen'}
      help={{
        what: homeScreenHelp(app).what,
        points: [
          state.lastChance ? 'This is the last time we’ll ask.' : 'Later asks you once more, in a week or so. No thanks means we won’t ask again.',
          `You can always do it yourself: ${a.labels.findIt}.`,
        ],
      }}
      onClose={() => answer('later')}
    >
      {state.view === 'ask' ? (
        <div className="grid gap-4 text-[var(--hs-ink)]">
          <div className="flex items-center gap-3.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.icons.apple} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-contain shadow-md ring-1 ring-[var(--hs-line)]" />
            <p className="text-[15px] leading-snug">
              {portal
                ? 'Open your portal with one tap, like an app. Quotes, orders and warranties are right there on the job site, and you stay signed in.'
                : 'Open the admin with one tap, like an app, and stay signed in.'}
            </p>
          </div>
          <p className="text-[13px] leading-snug text-[var(--hs-muted)]">
            {state.info.way.kind === 'one-tap' ? 'It takes one tap, and it’s free.' : 'It takes about 10 seconds, and it’s free. We’ll show you how.'}
          </p>
          <div className={BUTTONS}>
            <button type="button" onClick={() => answer('no')} className={skin.quiet}>
              No thanks
            </button>
            {!state.lastChance && (
              <button type="button" onClick={() => answer('later')} className={skin.secondary}>
                Later
              </button>
            )}
            <button type="button" onClick={() => void add()} className={skin.primary} autoFocus>
              {addLabel(state.info)}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4">
          <StepsView app={app} way={state.info.way} />
          <div className={BUTTONS}>
            <button type="button" onClick={() => answer('later')} className={skin.secondary}>
              Close
            </button>
            <button type="button" onClick={() => answer('added')} className={skin.primary} autoFocus>
              Done, I added it
            </button>
          </div>
        </div>
      )}
    </Frame>
  )
}
