'use client'

import { useEffect, useSyncExternalStore } from 'react'
import type { HomeScreenApp } from '@/lib/home-screen/apps'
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

const DISPLAY_MODES = ['(display-mode: standalone)', '(display-mode: fullscreen)', '(display-mode: minimal-ui)']

let held: BeforeInstallPromptEvent | null = null
let addedHere = false
const listeners = new Set<() => void>()
let memo: { key: string; info: HomeScreenInfo } | null = null

function emit() {
  listeners.forEach((l) => l())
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
  try {
    if (DISPLAY_MODES.some((q) => window.matchMedia(q).matches)) return true
  } catch {
    // No matchMedia: fall through to Safari's own flag.
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function snapshot(): HomeScreenInfo {
  const facts = {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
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

/* ───────── remembering, on this device, that it was added (installing is per device, not per person) ───────── */

const addedKey = (app: HomeScreenApp) => `cs_home_screen_v1:${app}:added`

export function rememberAdded(app: HomeScreenApp) {
  try {
    window.localStorage.setItem(addedKey(app), new Date().toISOString())
  } catch {
    // Blocked storage: the pop-up can't count visits there either, so it never appears.
  }
}

export function wasAdded(app: HomeScreenApp): boolean {
  try {
    return window.localStorage.getItem(addedKey(app)) !== null
  } catch {
    return false
  }
}

/**
 * This browser's way to add `app` to the home screen; null on the server and in the first render
 * (the server can't know the device), so both render the same. Opening the app from the home screen,
 * or the browser saying it was just installed, is remembered on this device.
 */
export function useHomeScreen(app: HomeScreenApp): HomeScreenInfo | null {
  const info = useSyncExternalStore(subscribe, snapshot, () => null)
  const added = info !== null && (info.way.kind === 'installed' || info.justAdded)
  useEffect(() => {
    if (added) rememberAdded(app)
  }, [added, app])
  return info
}
