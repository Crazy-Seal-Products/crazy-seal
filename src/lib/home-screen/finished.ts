import type { HomeScreenApp } from './apps'

/**
 * What this device remembers about the home screen pop-up, in a cookie the server sets
 * (/api/home-screen), not only in the browser's storage: Safari on iPhone and iPad wipes a site's
 * storage after seven days of use without a visit, and cookies a page writes for itself last at most
 * seven days there, but a cookie the server sets keeps its full life. So the rule holds for someone
 * who stays away for a while:
 *
 * - 'later': the first chance is used (they said Later, or let it go). It can come once more.
 * - 'declined': No thanks, or the last chance let go. Never again.
 * - 'added': on the home screen. Never again.
 *
 * A stronger answer always wins (added over declined over later), so nothing can bring it back.
 * Per device and app, not per person: on a phone two people share (rare), one's answer counts for
 * both; the menu item is still there for either. Nothing in it is private.
 */
export type DeviceAnswer = 'later' | 'declined' | 'added'

export const DEVICE_ANSWER_DAYS = 400 // the longest a browser keeps any cookie

const RANK: Record<DeviceAnswer, number> = { later: 1, declined: 2, added: 3 }

export function answerCookie(app: HomeScreenApp): string {
  return `cs_home_screen_${app}`
}

export function isHomeScreenApp(v: unknown): v is HomeScreenApp {
  return v === 'portal' || v === 'admin'
}

export function isDeviceAnswer(v: unknown): v is DeviceAnswer {
  return v === 'later' || v === 'declined' || v === 'added'
}

/** The stronger of what's kept and what's new. */
export function strongerAnswer(kept: DeviceAnswer | null, next: DeviceAnswer): DeviceAnswer {
  return kept && RANK[kept] >= RANK[next] ? kept : next
}

/** The app's answer in a document.cookie string, or null. */
export function answerFromCookies(cookies: string, app: HomeScreenApp): DeviceAnswer | null {
  const name = answerCookie(app)
  for (const part of cookies.split(';')) {
    const [k, ...rest] = part.trim().split('=')
    if (k !== name) continue
    const v = decodeURIComponent(rest.join('='))
    return isDeviceAnswer(v) ? v : null
  }
  return null
}

/** Whether `answer` ends the pop-up for good. */
export function isFinal(answer: DeviceAnswer | null): boolean {
  return answer === 'added' || answer === 'declined'
}
