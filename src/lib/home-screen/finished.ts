import type { HomeScreenApp } from './apps'

/**
 * The pop-up's final answer on this device: added, or No thanks (including a last chance let go).
 * Kept in a cookie the server sets (/api/home-screen), not only in the browser's storage: Safari on
 * iPhone and iPad wipes a site's storage after seven days of use without a visit, and cookies a page
 * writes for itself last at most seven days there, but a cookie the server sets keeps its full life.
 * So "never again" holds for someone who said No thanks and stayed away for a while.
 *
 * Per device and app, not per person: on a phone two people share (rare), one's No thanks quiets it
 * for both; the menu item is still there for either. Nothing in it is private.
 */
export type FinishedAs = 'added' | 'declined'

export const FINISHED_DAYS = 400 // the longest a browser keeps any cookie

export function finishedCookie(app: HomeScreenApp): string {
  return `cs_home_screen_${app}`
}

export function isHomeScreenApp(v: unknown): v is HomeScreenApp {
  return v === 'portal' || v === 'admin'
}

export function isFinishedAs(v: unknown): v is FinishedAs {
  return v === 'added' || v === 'declined'
}

/** The app's final answer in a document.cookie string, or null. */
export function finishedFromCookies(cookies: string, app: HomeScreenApp): FinishedAs | null {
  const name = finishedCookie(app)
  for (const part of cookies.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k !== name) continue
    const v = decodeURIComponent(rest.join('='))
    return isFinishedAs(v) ? v : null
  }
  return null
}
