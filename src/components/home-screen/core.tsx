'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { Check, Copy, MonitorDown, Smartphone, type LucideIcon } from 'lucide-react'
import type { Help } from '@/components/help/HelpTip'
import { tourSeen, useTour } from '@/components/onboarding/tour'
import { ADD_PARAM, HOME_SCREEN_APPS, phoneLink, type HomeScreenApp } from '@/lib/home-screen/apps'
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
import { forgetStepsWanted, stepsWanted } from '@/lib/home-screen/wanted'
import { StepPicture } from './StepPicture'
import {
  closeSteps,
  currentHomeScreenInfo,
  currentStepsRequest,
  deviceAnswer,
  finishedHere,
  installNow,
  rememberAdded,
  rememberOnDevice,
  requestSteps,
  showInstalled,
  useHomeScreen,
  useStepsRequest,
  wasAdded,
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
  /** Where focus goes when it closes, if what opened it has gone (a menu's item). */
  returnTo?: HTMLElement | null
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

/** The menu item's words: on a computer it offers the phone first (a code to scan), and the computer after. */
export function addLabel(info: HomeScreenInfo | null): string {
  return info && !info.touch ? 'Add to your phone' : 'Add to home screen'
}

/**
 * What this device can be offered, or null for nothing (inside the home screen app, in a browser
 * that can't add it on a phone or tablet). `here`: put it on this device. `phone`: on a computer,
 * put it on their phone, with a code to scan.
 */
export function offerFor(info: HomeScreenInfo | null): { here: boolean; phone: boolean } | null {
  if (!info || info.way.kind === 'installed') return null
  const here = canOffer(info.way)
  const phone = !info.touch
  return here || phone ? { here, phone } : null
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
        ? 'It opens already signed in, and stays signed in as long as you open it at least every 30 days. Once a year it asks you to sign in again.'
        : 'It opens already signed in, the same as this browser.',
      'On a computer, scan the code with your phone’s camera to put it on your phone. You can install it on the computer too: it opens in its own window, like any other program.',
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

/* ───────────────────────── on a computer: the phone ───────────────────────── */

/**
 * A QR code for `text`: dark squares on white, with the white border phone cameras need. The QR
 * library loads only when a code is first shown, not with every portal and admin page.
 */
function QrCode({ text, label, size }: { text: string; label: string; size: string }) {
  const [code, setCode] = useState<{ text: string; n: number; d: string } | null>(null)
  useEffect(() => {
    let live = true
    void import('qrcode-generator').then(({ default: qrcode }) => {
      if (!live) return
      const qr = qrcode(0, 'M')
      qr.addData(text)
      qr.make()
      const n = qr.getModuleCount()
      let d = ''
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`
      setCode({ text, n, d })
    })
    return () => {
      live = false
    }
  }, [text])
  const quiet = 3
  const shown = code?.text === text ? code : null
  const box = (shown?.n ?? 25) + quiet * 2
  return (
    <svg role="img" aria-label={label} viewBox={`${-quiet} ${-quiet} ${box} ${box}`} shapeRendering="crispEdges" className={`${size} shrink-0 rounded-xl ring-1 ring-[var(--hs-line)]`}>
      <rect x={-quiet} y={-quiet} width={box} height={box} fill="#FFFFFF" />
      {shown && <path d={shown.d} fill="#000000" />}
    </svg>
  )
}

/** "crazyseal.com/portal": the start page's address to type, without https:// or the trailing slash. */
function shortAddress(app: HomeScreenApp): string {
  const url = new URL(HOME_SCREEN_APPS[app].startUrl, window.location.origin)
  return `${url.host}${url.pathname}`.replace(/\/$/, '')
}

/**
 * On a computer: put it on their phone (a code to scan, which opens the start page with the steps
 * for that phone), and on this computer where the browser can. `onAddedHere`: it was installed on
 * this computer. `compact`: the smaller size, inside the admin's Your account.
 */
export function PhoneOffer({
  app,
  info,
  buttonClass,
  onAddedHere,
  compact = false,
}: {
  app: HomeScreenApp
  info: HomeScreenInfo
  buttonClass: string
  onAddedHere: () => void
  compact?: boolean
}) {
  const a = HOME_SCREEN_APPS[app]
  const link = phoneLink(app, window.location.origin)
  const address = shortAddress(app)
  const opens = a.labels.opens.charAt(0).toUpperCase() + a.labels.opens.slice(1)
  // Both sign-ins end with the steps: the code opens a page that keeps the request (apps.ts, phonePage).
  const at = <span className="font-semibold text-[var(--hs-ink)]">{address}</span>
  return (
    <div className="grid gap-4 text-[var(--hs-ink)]">
      <div className="flex flex-col items-center gap-4 sm:flex-row">
        <QrCode text={link} label={`A code to scan with your phone. It opens ${a.labels.opens} on your phone.`} size={compact ? 'h-28 w-28' : 'h-36 w-36'} />
        <div className="grid min-w-0 gap-2">
          <p className={compact ? 'text-[13px] leading-snug' : 'text-[15px] leading-snug'}>
            Scan this with your phone’s camera. {opens} opens on your phone (sign in if it asks), and shows you how to add it to the home screen.
          </p>
          <p className={`${compact ? 'text-[12px]' : 'text-[13px]'} leading-snug text-[var(--hs-muted)]`}>
            Or on your phone, go to {at}, then {a.labels.findIt}.
          </p>
        </div>
      </div>
      {canOffer(info.way) && <ComputerInstall app={app} info={info} buttonClass={buttonClass} onAdded={onAddedHere} />}
    </div>
  )
}

/** Installing on this computer too: the browser's one click where it offers one, otherwise its steps, folded away. */
function ComputerInstall({ app, info, buttonClass, onAdded }: { app: HomeScreenApp; info: HomeScreenInfo; buttonClass: string; onAdded: () => void }) {
  if (info.way.kind === 'one-tap') {
    return (
      <div>
        <button
          type="button"
          className={buttonClass}
          onClick={async () => {
            // Used up or cancelled: nothing more here; a used-up prompt turns this into the steps.
            if ((await installNow()) === 'accepted') onAdded()
          }}
        >
          <MonitorDown className="h-4 w-4" />
          Install on this computer too
        </button>
      </div>
    )
  }
  return (
    <details className="rounded-xl border border-[var(--hs-line)] px-3 py-2 [&[open]>summary]:mb-3">
      <summary className="cursor-pointer text-[14px] font-semibold">Or install it on this computer</summary>
      <div className="grid gap-3">
        <StepsView app={app} way={info.way} />
        <div>
          <button type="button" className={buttonClass} onClick={onAdded}>
            <Check className="h-4 w-4" />
            Done, I installed it
          </button>
        </div>
      </div>
    </details>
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
 * "Add to home screen" ("Add to your phone" on a computer) for an account menu, or null where it
 * isn't offered: inside the home screen app, on a phone or tablet whose browser can't add it, or in
 * View as (`off`).
 */
export function useHomeScreenItem(app: HomeScreenApp, { off = false }: { off?: boolean } = {}): HomeScreenItem | null {
  const info = useHomeScreen(app, { remember: !off })
  if (off || !info || !offerFor(info)) return null
  return {
    label: addLabel(info),
    icon: Smartphone,
    help: homeScreenHelp(app),
    select: async (returnTo) => {
      // A phone's or tablet's one tap installs straight away; a computer shows the phone's code first.
      if (info.touch && info.way.kind === 'one-tap') {
        const r = await installNow()
        if (r === 'accepted') {
          rememberAdded(app)
          return showInstalled(app, returnTo)
        }
        if (r === 'dismissed') return
      }
      requestSteps(app, returnTo)
    },
  }
}

/* ───────────────────────── the pop-up ───────────────────────── */

/**
 * After a one-tap install on a phone or tablet. Android puts the app in the apps list, and whether it
 * lands on the home screen too is the phone's choice (Samsung's leaves new apps off it unless "Add new
 * apps to Home screen" is on), so this says how to put it there.
 */
/** Added on a phone or tablet that may have left it in the apps list (not an iPhone or iPad, whose Add to Home Screen puts it there). */
export function mayBeInAppsList(info: HomeScreenInfo): boolean {
  return info.touch && !info.apple
}

/** After it was added on this device: the note on where it went where it may be in the apps list, otherwise the steps just close. */
function afterAdded(app: HomeScreenApp) {
  if (mayBeInAppsList(currentHomeScreenInfo())) showInstalled(app)
  else closeSteps()
}

export function notOnHomeScreen(app: HomeScreenApp): string {
  const name = HOME_SCREEN_APPS[app].labels.iconName
  return `Not there? Some phones, Samsung Galaxy among them, put new apps only in the apps list. Swipe up on your home screen to see all your apps, then press and hold ${name} and tap Add to Home, or drag it onto your home screen.`
}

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
 *
 * It also shows the steps when they're asked for (`asked`): by the account menu's item, or by
 * opening a page with ?home-screen=1 (the code a computer's pop-up shows, scanned with a phone),
 * once the intro and the welcome tour are out of the way.
 */
/**
 * `afterTour`: wait until this person has closed the app's welcome tour, so a first visit is the tour's
 * alone. False where no tour plays by itself (the contractor portal's simple view, whose only
 * introduction is the welcome video): the pop-up then follows its own timing.
 */
export function useHomeScreenPopup(
  app: HomeScreenApp,
  userKey: string,
  { paused = false, off = false, afterTour = true }: { paused?: boolean; off?: boolean; afterTour?: boolean } = {},
) {
  const info = useHomeScreen(app, { remember: !off })
  const tour = useTour()
  const tourOpen = Boolean(tour?.open)
  const pathname = usePathname()
  const [state, setState] = useState<PopupState | null>(null)
  const request = useStepsRequest(app)
  const key = recordKey(app, userKey)
  const open = state !== null || request.open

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
  const offer = off ? null : offerFor(info)
  // A phone or tablet whose browser can add it (not one inside another app); a computer, for the phone.
  const eligible = offer !== null && (info!.touch ? !needsOtherBrowser(info!.way) : s.onComputers)

  useEffect(() => {
    if (!eligible || open || paused || tourOpen) return
    // Finished for good (added, declined, or shown the most times): nothing to check.
    const stored = readStored(key)
    if (finishedHere(app) || (stored && (stored.done || stored.times >= s.maxTimes))) return
    const check = () => {
      if ((afterTour && !tourSeen(app, userKey)) || finishedHere(app)) return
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
      setState({ lastChance, view: 'ask' })
    }
    // A moment after each page settles, then every 15 seconds.
    const first = window.setTimeout(check, 1500)
    const t = window.setInterval(check, 15_000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(t)
    }
  }, [eligible, open, paused, tourOpen, afterTour, app, userKey, key, pathname, s.maxTimes])

  // Opened from the computer's code (?home-screen=1), or signed in after a sign-in page noted it
  // (wanted.ts): the steps for this device once the screen is clear (the welcome tour opens a second
  // after the page, so it goes first). The address loses the ?home-screen=1 and the note is
  // forgotten, so going back or reloading doesn't ask again.
  const hasInfo = info !== null
  useEffect(() => {
    if (off || !hasInfo || open || paused || tourOpen) return
    let every: number | undefined
    const check = (): boolean => {
      const url = new URL(window.location.href)
      const fromLink = url.searchParams.get(ADD_PARAM) === '1'
      if (!fromLink && !stepsWanted(app)) return true
      if (screenBusy()) return false
      forgetStepsWanted(app)
      if (fromLink) {
        url.searchParams.delete(ADD_PARAM)
        // null, as Next's docs do: the router takes the new address in (a state of its own it would skip).
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      }
      if (offerFor(currentHomeScreenInfo())) requestSteps(app, null)
      return true
    }
    const first = window.setTimeout(() => {
      if (!check()) every = window.setInterval(() => check() && window.clearInterval(every), 1000)
    }, 2000)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(every)
    }
  }, [off, hasInfo, open, paused, tourOpen, app, pathname])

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
  // as added, and the pop-up and the steps go (below). Installed while the pop-up or the steps were
  // showing (following the steps through the browser's menu): the note on where it went, on a phone
  // that may have left it in the apps list. Otherwise the note, if it's up, stays.
  const justAdded = Boolean(info?.justAdded)
  useEffect(() => {
    if (!justAdded) return
    const asked = currentStepsRequest()
    const showing = Boolean(state) || (asked?.app === app && asked.kind === 'steps')
    if (state) {
      const rec = readStored(key)
      if (rec) store(key, noteAnswer(rec, 'added', Date.now()))
      rememberAdded(app)
    }
    if (showing && mayBeInAppsList(currentHomeScreenInfo())) showInstalled(app)
    else closeSteps({ keepInstalled: true })
    // Only when the browser says so, not again when the pop-up opens or closes later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [justAdded])

  /** "Add to home screen" on a phone or tablet: the browser's one tap where there is one, otherwise the steps. */
  const add = useCallback(async () => {
    if (!state) return
    if (currentHomeScreenInfo().way.kind === 'one-tap') {
      const r = await installNow()
      if (r === 'accepted') {
        answer('added')
        return showInstalled(app)
      }
      if (r !== 'unavailable') return answer('later')
      // The prompt was used up: this browser's steps instead.
    }
    setState({ ...state, view: 'steps' })
  }, [state, answer, app])

  /** The asked-for steps: closed, or added (from them, or on a computer), or installed by the one tap they offer. */
  const closeAsked = useCallback(() => closeSteps(), [])
  const addedAsked = useCallback(() => {
    rememberAdded(app)
    afterAdded(app)
  }, [app])
  const installedAsked = useCallback(() => {
    rememberAdded(app)
    showInstalled(app)
  }, [app])

  return {
    info: off ? null : info,
    timed: justAdded ? null : state,
    asked: !off && request.open ? { returnTo: request.returnTo, kind: request.kind } : null,
    add,
    answer,
    closeAsked,
    addedAsked,
    installedAsked,
  }
}

/** The pop-up itself, and the asked-for steps, in a place's skin. */
export function HomeScreenPopupView({ app, skin, popup }: { app: HomeScreenApp; skin: HomeScreenSkin; popup: ReturnType<typeof useHomeScreenPopup> }) {
  const { info, timed, asked, add, answer, closeAsked, addedAsked, installedAsked } = popup
  if (!info || (!timed && !asked)) return null
  const a = HOME_SCREEN_APPS[app]
  const portal = app === 'portal'
  const { Frame } = skin
  // On a computer it's about their phone (a code to scan), and the computer second.
  const computer = !info.touch
  const title = computer
    ? portal
      ? 'Get Crazy Seal on your phone'
      : 'Get the admin on your phone'
    : portal
      ? 'Add Crazy Seal to your home screen'
      : 'Add the admin to your home screen'
  const oneTap = info.way.kind === 'one-tap'

  const pitch = (
    <div className="flex items-center gap-3.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={a.icons.apple} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-contain shadow-md ring-1 ring-[var(--hs-line)]" />
      <p className="text-[15px] leading-snug">
        {portal
          ? 'Open your portal with one tap, like an app. Quotes, orders and warranties are right there on the job site, and you stay signed in.'
          : 'Open the admin with one tap, like an app, and stay signed in.'}
      </p>
    </div>
  )

  // After the browser's one tap on a phone or tablet: where it went, and how to put it on the home
  // screen where the phone left it in the apps list.
  if (asked?.kind === 'installed') {
    return (
      <Frame title={`${a.labels.iconName} is installed`} help={homeScreenHelp(app)} onClose={closeAsked} returnTo={asked.returnTo}>
        <div className="grid gap-4 text-[var(--hs-ink)]">
          <div className="flex items-center gap-3.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.icons.apple} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-contain shadow-md ring-1 ring-[var(--hs-line)]" />
            <p className="text-[15px] leading-snug">
              Look for {a.labels.iconName} on your home screen (it can take a few seconds to appear), and open it from there from now on.
            </p>
          </div>
          <p className="text-[13px] leading-snug text-[var(--hs-muted)]">{notOnHomeScreen(app)}</p>
          <div className={BUTTONS}>
            <button type="button" onClick={closeAsked} className={skin.primary} autoFocus>
              Got it
            </button>
          </div>
        </div>
      </Frame>
    )
  }

  if (timed) {
    return (
      <Frame
        title={title}
        help={{
          what: homeScreenHelp(app).what,
          points: [
            timed.lastChance
              ? 'This is the last time we’ll ask.'
              : computer
                ? 'Later asks you once more, in a week or so. Done means we won’t ask again on this computer.'
                : 'Later asks you once more, in a week or so. No thanks means we won’t ask again.',
            `You can always do it yourself: ${computer ? a.labels.findItOnComputer : a.labels.findIt}.`,
          ],
        }}
        onClose={() => answer('later')}
      >
        {computer ? (
          <div className="grid gap-4">
            <PhoneOffer app={app} info={info} buttonClass={skin.secondary} onAddedHere={() => answer('added')} />
            <div className={BUTTONS}>
              {/* Later has the focus: this pops up unasked, and a stray Enter mustn't end it for good. The
                  last showing has only Done, and closing that one ends it anyway. */}
              {!timed.lastChance && (
                <button type="button" onClick={() => answer('later')} className={skin.secondary} autoFocus>
                  Later
                </button>
              )}
              {/* Scanned it, or doesn't want it: finished on this computer, like No thanks on a phone
                  (the phone keeps its own count). One button for both, so there's no second way to end it. */}
              <button type="button" onClick={() => answer('no')} className={skin.primary} autoFocus={timed.lastChance}>
                Done
              </button>
            </div>
          </div>
        ) : timed.view === 'ask' ? (
          <div className="grid gap-4 text-[var(--hs-ink)]">
            {pitch}
            <p className="text-[13px] leading-snug text-[var(--hs-muted)]">
              {oneTap ? 'It takes one tap, and it’s free.' : 'It takes about 10 seconds, and it’s free. We’ll show you how.'}
            </p>
            <div className={BUTTONS}>
              <button type="button" onClick={() => answer('no')} className={skin.quiet}>
                No thanks
              </button>
              {!timed.lastChance && (
                <button type="button" onClick={() => answer('later')} className={skin.secondary}>
                  Later
                </button>
              )}
              <button type="button" onClick={() => void add()} className={skin.primary} autoFocus>
                {addLabel(info)}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-4">
            <StepsView app={app} way={info.way} />
            <div className={BUTTONS}>
              <button type="button" onClick={() => answer('later')} className={skin.secondary}>
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  answer('added')
                  afterAdded(app)
                }}
                className={skin.primary}
                autoFocus
              >
                Done, I added it
              </button>
            </div>
          </div>
        )}
      </Frame>
    )
  }

  // Asked for (the menu item, or the computer's code): no Later or No thanks, and nothing counted.
  return (
    <Frame title={title} help={homeScreenHelp(app)} onClose={closeAsked} returnTo={asked?.returnTo ?? null}>
      {computer ? (
        <div className="grid gap-4">
          <PhoneOffer app={app} info={info} buttonClass={skin.secondary} onAddedHere={addedAsked} />
          <div className={BUTTONS}>
            <button type="button" onClick={closeAsked} className={skin.primary} autoFocus>
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 text-[var(--hs-ink)]">
          {wasAdded(app) && (
            <p className="rounded-xl bg-[var(--hs-soft)] px-3 py-2 text-[13px] leading-snug text-[var(--hs-muted)]">
              Already added it? Open {a.labels.iconName} from your home screen instead of this browser.
            </p>
          )}
          {oneTap ? pitch : <StepsView app={app} way={info.way} />}
          <div className={BUTTONS}>
            <button type="button" onClick={closeAsked} className={skin.secondary}>
              Close
            </button>
            {oneTap ? (
              <button
                type="button"
                autoFocus
                className={skin.primary}
                onClick={async () => {
                  // Cancelled: stays open. Used up: the steps take its place (the info changes).
                  if ((await installNow()) === 'accepted') installedAsked()
                }}
              >
                {addLabel(info)}
              </button>
            ) : (
              <button type="button" onClick={addedAsked} className={skin.primary} autoFocus>
                Done, I added it
              </button>
            )}
          </div>
        </div>
      )}
    </Frame>
  )
}
