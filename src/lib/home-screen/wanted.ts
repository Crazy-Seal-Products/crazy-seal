// "Show me how to add it", carried through signing in. Scanning a computer's code opens a page with
// ?home-screen=1, but a sign-in can lose it on the way: the staff sign-in always opens the admin's
// home (and a role without the overview is sent on from there), and an emailed link or a new password
// opens wherever it opens. So the sign-in pages note it on the device, and the pop-up (core.tsx) shows
// the steps once they're signed in, wherever they land. Forgotten once shown, or after an hour.
import { ADD_PARAM, type HomeScreenApp } from './apps'

export const WANTED_FOR_MS = 60 * 60 * 1000

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const keyFor = (app: HomeScreenApp) => `cs_home_screen_v1:${app}:wanted`

function deviceStore(): Store | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** A sign-in page was opened for the steps: remember it on this device. */
export function noteStepsWanted(app: HomeScreenApp, now = Date.now(), store: Store | null = deviceStore()): void {
  try {
    store?.setItem(keyFor(app), String(now))
  } catch {
    // Private browsing or storage off: the ?home-screen=1 itself still works where it survives.
  }
}

/** Whether the steps were asked for on this device within the last hour (an older note is cleared). */
export function stepsWanted(app: HomeScreenApp, now = Date.now(), store: Store | null = deviceStore()): boolean {
  try {
    const kept = store?.getItem(keyFor(app)) ?? null
    if (kept === null) return false
    const at = Number(kept)
    if (Number.isFinite(at) && at <= now && now - at < WANTED_FOR_MS) return true
    store?.removeItem(keyFor(app))
    return false
  } catch {
    return false
  }
}

export function forgetStepsWanted(app: HomeScreenApp, store: Store | null = deviceStore()): void {
  try {
    store?.removeItem(keyFor(app))
  } catch {
    // Nothing to forget.
  }
}

/** Whether a sign-in page's address asks for the steps: ?home-screen=1 on it, or on the page it opens next. */
export function signInWantsSteps(search: URLSearchParams): boolean {
  if (search.get(ADD_PARAM) === '1') return true
  const next = search.get('next')
  if (!next) return false
  try {
    return new URL(next, 'https://x.invalid').searchParams.get(ADD_PARAM) === '1'
  } catch {
    return false
  }
}
