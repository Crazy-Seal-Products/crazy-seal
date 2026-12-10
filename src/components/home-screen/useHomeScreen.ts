'use client'

import { useEffect, useSyncExternalStore } from 'react'
import type { HomeScreenApp } from '@/lib/home-screen/apps'
import { answerFromCookies, isFinal, strongerAnswer, type DeviceAnswer } from '@/lib/home-screen/finished'
import { homeScreenWay, isAppleMobile, isPhoneOrTablet, type HomeScreenWay } from '@/lib/home-screen/platform'

/**
 * What this browser can do about putting Crazy Seal on the home screen, for the account menu's
 * item and the pop-up. It catches the browser's own install prompt (`beforeinstallprompt`, Chrome,
 * Edge and Samsung Internet) as soon as this module loads, holds back the browser's banner so the
 * menu and the pop-up offer it at a better moment, and notices when the app gets installed.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface HomeScreenInfo {
  way: HomeScreenWay
  /** A phone or tablet, not a computer. */
  touch: boolean
  /** An iPhone or iPad. */
  apple: boolean
  /** Installed from this page just now (the browser said so). */
  justAdded: boolean
}

// Only standalone, which both manifests ask for. A browser tab in fullscreen (F11, or a video played
// full screen) matches display-mode: fullscreen, and must not count as the installed app.
const DISPLAY_MODES = ['(display-mode: standalone)']

let held: BeforeInstallPromptEvent | null = null
let addedHere = false
const listeners = new Set<() => void>()
let memo: { key: string; info: HomeScreenInfo } | null = null

function emit() {
  listeners.forEach((l) => l())
}

function matches(query: string): boolean {
  try {
    return window.matchMedia(query).matches
  } catch {
    return false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    held = e as BeforeInstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    held = null
    addedHere = true
    emit()
  })
  for (const q of DISPLAY_MODES) {
    try {
      window.matchMedia(q).addEventListener('change', emit)
    } catch {
      // Very old browsers: the snapshot still reads it on every render.
    }
  }
  // Back from another app or tab (maybe after installing from the browser's own menu): look again.
  document.addEventListener('visibilitychange', emit)
}

function standalone(): boolean {
  if (DISPLAY_MODES.some(matches)) return true
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function snapshot(): HomeScreenInfo {
  const facts = {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    coarse: matches('(pointer: coarse)'),
    standalone: standalone(),
    canPrompt: held !== null,
  }
  const key = JSON.stringify([facts, addedHere])
  if (memo?.key !== key) memo = { key, info: { way: homeScreenWay(facts), touch: isPhoneOrTablet(facts), apple: isAppleMobile(facts), justAdded: addedHere } }
  return memo.info
}

/** This browser's way right now, outside React (after the one-tap prompt turned out to be used up, say). */
export function currentHomeScreenInfo(): HomeScreenInfo {
  return snapshot()
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

/**
 * Asks the browser to install it (the one-tap way). Call it straight from a tap: browsers only show
 * the prompt in answer to one. 'unavailable': the prompt was used up or never came; show the steps.
 */
export async function installNow(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const e = held
  if (!e) return 'unavailable'
  // A prompt works once; the browser sends a fresh one later if it's still installable.
  held = null
  try {
    await e.prompt()
    const { outcome } = await e.userChoice
    if (outcome === 'accepted') addedHere = true
    return outcome
  } catch {
    return 'unavailable'
  } finally {
    emit()
  }
}

/* ───────── remembering on this device (installing is per device, not per person) ───────── */

const addedKey = (app: HomeScreenApp) => `cs_home_screen_v1:${app}:added`

/** What this device remembers for `app` in the server's cookie (src/lib/home-screen/finished.ts). */
export function deviceAnswer(app: HomeScreenApp): DeviceAnswer | null {
  return answerFromCookies(document.cookie, app)
}

/**
 * Remembers how it went, in the cookie the server sets, which outlasts Safari's seven-day wipe of a
 * site's storage; "added" also goes in this browser's storage at once. Only ever upgrades (added
 * over declined over later), and asks the server only when that changes something.
 */
export function rememberOnDevice(app: HomeScreenApp, answer: DeviceAnswer) {
  if (answer === 'added') {
    try {
      window.localStorage.setItem(addedKey(app), new Date().toISOString())
    } catch {
      // Blocked storage: the cookie below still holds it.
    }
  }
  // One at a time, each checking the cookie just before it goes: a slow earlier reply ("later") can't
  // land after a stronger one ("declined") and undo it.
  sending = sending.then(() => {
    const kept = deviceAnswer(app)
    if (strongerAnswer(kept, answer) === kept) return
    return fetch('/api/home-screen/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app, done: answer }),
      keepalive: true,
    }).catch(() => undefined)
  })
}

let sending: Promise<unknown> = Promise.resolve()

export function rememberAdded(app: HomeScreenApp) {
  rememberOnDevice(app, 'added')
}

/** Added to the home screen from this device (or the app was opened from it). */
export function wasAdded(app: HomeScreenApp): boolean {
  if (deviceAnswer(app) === 'added') return true
  try {
    return window.localStorage.getItem(addedKey(app)) !== null
  } catch {
    return false
  }
}

/** The pop-up is finished on this device for good: added, or No thanks. */
export function finishedHere(app: HomeScreenApp): boolean {
  return wasAdded(app) || isFinal(deviceAnswer(app))
}

/**
 * Which app this home screen window is, from the first page it opened (recorded when this module
 * first loads in the window, and kept for the window's life): the admin's start page or the staff
 * sign-in it redirects to, or else the contractor portal. Both apps cover /portal/, so staff
 * browsing the admin inside the portal's app don't mark the admin as added. Null in a browser tab.
 */
const LAUNCH_KEY = 'cs_home_screen_launch'
const ADMIN_PAGES = /^\/portal\/(admin|login|reset-password|set-password)(\/|$)/
let launchPath: string | null = null

function recordLaunch() {
  if (!standalone()) return
  launchPath = window.location.pathname
  try {
    const kept = window.sessionStorage.getItem(LAUNCH_KEY)
    if (kept) launchPath = kept
    else window.sessionStorage.setItem(LAUNCH_KEY, launchPath)
  } catch {
    // Blocked storage: this load's first page stands in.
  }
}

function launchedApp(): HomeScreenApp | null {
  if (!standalone() || launchPath === null) return null
  return ADMIN_PAGES.test(launchPath) ? 'admin' : 'portal'
}

// The window's first page, before anything else is opened in it (after the constants above exist).
if (typeof window !== 'undefined') recordLaunch()

/**
 * This browser's way to add `app` to the home screen; null on the server and in the first render
 * (the server can't know the device), so both render the same. Opening the app from the home screen,
 * or the browser saying it was just installed, is remembered on this device, unless `remember` is
 * false (View as: staff looking at someone else's portal, maybe inside their own installed admin).
 */
export function useHomeScreen(app: HomeScreenApp, { remember = true }: { remember?: boolean } = {}): HomeScreenInfo | null {
  const info = useSyncExternalStore(subscribe, snapshot, () => null)
  const installed = info?.way.kind === 'installed'
  const justAdded = Boolean(info?.justAdded)
  useEffect(() => {
    if (!remember || wasAdded(app)) return
    if (justAdded || (installed && launchedApp() === app)) rememberAdded(app)
  }, [remember, installed, justAdded, app])
  return info
}

/* ───────── "show me the steps", from a menu item to the one place that shows them ───────── */

/*
 * A menu shows its items only while it is open, so the steps can't live in the item: it would close
 * with the menu. The item asks; the host mounted once in the portal frame (portal.tsx) shows them.
 */
/**
 * What the host shows: the steps, or (after the browser's one tap on a phone or tablet) where the app
 * went. Android puts an installed app in the apps list; whether it's on the home screen too is up to
 * the phone (Samsung's leaves new apps off it unless a setting says otherwise), and no page can say.
 */
export type StepsKind = 'steps' | 'installed'

let stepsFor: { app: HomeScreenApp; returnTo: HTMLElement | null; kind: StepsKind } | null = null
const stepsListeners = new Set<() => void>()

export function requestSteps(app: HomeScreenApp, returnTo: HTMLElement | null) {
  stepsFor = { app, returnTo, kind: 'steps' }
  stepsListeners.forEach((l) => l())
}

/** The note on where the app went, in place of the steps if they're open (focus goes back where theirs would). */
export function showInstalled(app: HomeScreenApp, returnTo: HTMLElement | null = null) {
  const kept = stepsFor?.app === app ? stepsFor.returnTo : null
  stepsFor = { app, returnTo: returnTo ?? kept, kind: 'installed' }
  stepsListeners.forEach((l) => l())
}

/** Closes the steps; `keepInstalled` leaves the note on where the app went (the browser saying it's installed shouldn't close that). */
export function closeSteps({ keepInstalled = false }: { keepInstalled?: boolean } = {}) {
  if (keepInstalled && stepsFor?.kind === 'installed') return
  stepsFor = null
  stepsListeners.forEach((l) => l())
}

function subscribeSteps(onChange: () => void) {
  stepsListeners.add(onChange)
  return () => {
    stepsListeners.delete(onChange)
  }
}

/** What the host shows right now, if anything. */
export function currentStepsRequest(): { app: HomeScreenApp; returnTo: HTMLElement | null; kind: StepsKind } | null {
  return stepsFor
}

/** Whether the steps (or the installed note) for `app` were asked for, which, and where focus goes back to when they close. */
export function useStepsRequest(app: HomeScreenApp): { open: boolean; returnTo: HTMLElement | null; kind: StepsKind } {
  const req = useSyncExternalStore(subscribeSteps, currentStepsRequest, () => null)
  return req?.app === app ? { open: true, returnTo: req.returnTo, kind: req.kind } : { open: false, returnTo: null, kind: 'steps' }
}
