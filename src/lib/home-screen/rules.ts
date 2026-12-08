import { isFinal, type DeviceAnswer } from './finished'
import { HOME_SCREEN_POPUP, QUIET_PARAMS, QUIET_PATHS, type HomeScreenPopupSettings } from './settings'

/**
 * The home screen pop-up's memory for one person on one phone or tablet (kept in the browser's
 * localStorage by the pop-up), and the rule for when it may appear (settings.ts says it in words).
 * Plain functions of the record and the time, so every case is unit-tested
 * (tests/home-screen/rules.test.mjs).
 */
export interface PopupRecord {
  /** When this person first opened it on this device (ms). */
  firstVisitAt: number
  /** How many visits so far, this one included. */
  visits: number
  /** When this visit started. */
  visitStartedAt: number
  /** The last time a page was open: a gap longer than newVisitAfterMinutes starts a new visit. */
  lastSeenAt: number
  /** How many times the pop-up has appeared. */
  times: number
  lastShownAt: number | null
  /** Not before this time: set by "Later", and by every showing in case it goes unanswered. */
  notBefore: number | null
  /** Finished for good: they added it ("added"), or said No thanks or let the last chance go ("declined"). */
  done: 'added' | 'declined' | null
}

export type PopupAnswer = 'added' | 'later' | 'no'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** Counts the visit: the first one makes the record; one after a long enough gap is the next visit. */
export function noteVisit(rec: PopupRecord | null, now: number, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): PopupRecord {
  if (!rec) return { firstVisitAt: now, visits: 1, visitStartedAt: now, lastSeenAt: now, times: 0, lastShownAt: null, notBefore: null, done: null }
  if (now - rec.lastSeenAt > s.newVisitAfterMinutes * MINUTE) return { ...rec, visits: rec.visits + 1, visitStartedAt: now, lastSeenAt: now }
  // A clock set back leaves lastSeenAt where it was, so the gap can't come out negative for long.
  return now > rec.lastSeenAt ? { ...rec, lastSeenAt: now } : rec
}

/**
 * When the pop-up may appear during this visit, or null when it can't this visit (too early a
 * visit, already shown this visit) or ever again (finished, or shown the most times allowed).
 */
export function popupDueAt(rec: PopupRecord, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): number | null {
  if (rec.done || rec.times >= s.maxTimes) return null
  if (rec.visits < s.fromVisit) return null
  // Once per visit at most: the second chance comes on a later visit than the first.
  if (rec.lastShownAt !== null && rec.lastShownAt >= rec.visitStartedAt) return null
  return Math.max(rec.firstVisitAt + s.daysAfterFirstVisit * DAY, rec.visitStartedAt + s.minutesIntoVisit * MINUTE, rec.notBefore ?? 0)
}

/**
 * The record with what the device remembers (the server's cookie, finished.ts) laid over it, for
 * when the browser's storage was wiped (Safari, after a week away): a used first chance makes the
 * next showing the last; an ending stays an ending.
 */
export function withDeviceAnswer(rec: PopupRecord, answer: DeviceAnswer | null): PopupRecord {
  if (isFinal(answer) && !rec.done) return { ...rec, done: answer === 'added' ? 'added' : 'declined' }
  if (answer === 'later' && rec.times < 1) return { ...rec, times: 1 }
  return rec
}

/** What the device should remember for this record (sent again if an earlier send was lost). */
export function deviceAnswerFor(rec: PopupRecord, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): DeviceAnswer | null {
  if (rec.done) return rec.done
  if (rec.times >= s.maxTimes) return 'declined'
  return rec.times >= 1 ? 'later' : null
}

/** Whether this is the last time it will appear (so it offers no "Later"). */
export function isLastChance(rec: PopupRecord, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): boolean {
  return rec.times + 1 >= s.maxTimes
}

/**
 * The pop-up has just appeared. It counts at once, and holds off as if they had said Later, so a
 * showing left unanswered (the tab closed, the phone locked) still uses up a chance.
 */
export function noteShown(rec: PopupRecord, now: number, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): PopupRecord {
  const times = rec.times + 1
  return { ...rec, times, lastShownAt: now, notBefore: now + s.laterDays * DAY }
}

/** What they chose. Later on the last chance, or closing it then, ends it like No thanks. */
export function noteAnswer(rec: PopupRecord, answer: PopupAnswer, now: number, s: HomeScreenPopupSettings = HOME_SCREEN_POPUP): PopupRecord {
  if (answer === 'added') return { ...rec, done: 'added' }
  if (answer === 'no' || rec.times >= s.maxTimes) return { ...rec, done: 'declined' }
  return { ...rec, notBefore: now + s.laterDays * DAY }
}

/**
 * Whether a page is one where the pop-up never appears: getting started and training, or any page
 * opened as an onboarding practice step (?practice=1). `search` is the address's ?… part.
 */
export function isQuietPage(pathname: string, search = '', paths: readonly string[] = QUIET_PATHS, params: Readonly<Record<string, string>> = QUIET_PARAMS): boolean {
  const path = pathname.endsWith('/') ? pathname : `${pathname}/`
  if (paths.some((q) => path.startsWith(q))) return true
  const query = new URLSearchParams(search)
  return Object.entries(params).some(([k, v]) => query.get(k) === v)
}

/** The record as stored, or null for nothing stored or anything that isn't a record (a fresh start). */
export function readRecord(raw: string | null): PopupRecord | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<PopupRecord> | null
    if (!v || typeof v !== 'object') return null
    const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
    const numOrNull = (x: unknown) => x === null || num(x)
    if (!num(v.firstVisitAt) || !num(v.visits) || !num(v.visitStartedAt) || !num(v.lastSeenAt) || !num(v.times)) return null
    if (!numOrNull(v.lastShownAt) || !numOrNull(v.notBefore)) return null
    if (!(v.done === null || v.done === 'added' || v.done === 'declined')) return null
    return {
      firstVisitAt: v.firstVisitAt!,
      visits: v.visits!,
      visitStartedAt: v.visitStartedAt!,
      lastSeenAt: v.lastSeenAt!,
      times: v.times!,
      lastShownAt: v.lastShownAt ?? null,
      notBefore: v.notBefore ?? null,
      done: v.done ?? null,
    }
  } catch {
    return null
  }
}
