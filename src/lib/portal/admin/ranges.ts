/**
 * Date ranges for the admin's reports. Every page with dates offers the same
 * four (see RangeControl): Today, Month to date, Year to date and Custom.
 *
 * Days are store-time calendar days, YYYY-MM-DD (America/New_York, as in
 * Shopify's reports; see dayKey in ./format). Everything here is plain date
 * maths with `today` passed in, so the server, the browser and the tests all
 * agree, whatever their own clock and time zone.
 */

export const RANGES = [
  { key: 'today', label: 'Today' },
  { key: 'mtd', label: 'Month to date' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'custom', label: 'Custom' },
] as const

export type RangeKey = (typeof RANGES)[number]['key']

/**
 * A page's dates, read from its URL. `all` (no date filter at all) is only
 * for the pages that list everything until dates are picked: Orders and
 * Sales history.
 */
export interface Period {
  key: RangeKey | 'all'
  /** Custom's first and last day, when the URL gives them. */
  from?: string
  to?: string
  /** An old "All history" link on a page without that option: Custom from the first day with data. */
  sinceStart?: boolean
  /** The old key a bookmark used (7d, 30d, 90d, day, all), when it predates the four ranges. */
  legacy?: string
}

export interface Window {
  from: string // YYYY-MM-DD, included
  to: string // YYYY-MM-DD, included
  days: number
}

/** The earliest day a date in a URL may name (the store's history starts in 2019). */
export const MIN_DAY = '2000-01-01'
/** How many days a Custom range covers when the URL leaves its dates off. */
export const CUSTOM_DEFAULT_DAYS = 30

const DAY = /^\d{4}-\d{2}-\d{2}$/

// ─── Day arithmetic ───────────────────────────────────────────────────────

export function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

/** A real calendar day written YYYY-MM-DD (not 2026-02-31). */
export function isDay(v: string): boolean {
  return DAY.test(v) && shiftDay(v, 0) === v
}

/** The same month and day a year earlier; Feb 29 becomes Feb 28. */
export function sameDayLastYear(day: string): string {
  const y = Number(day.slice(0, 4)) - 1
  const md = day.slice(5)
  const key = `${String(y).padStart(4, '0')}-${md}`
  return md === '02-29' && !isDay(key) ? `${key.slice(0, 8)}28` : key
}

/** Days in a month, from its YYYY-MM. */
export function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** YYYY-MM moved by whole months. */
export function shiftMonth(ym: string, months: number): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7)
}

function span(from: string, to: string): Window {
  return { from, to, days: daysBetween(from, to) + 1 }
}

// ─── Reading the URL ──────────────────────────────────────────────────────

type Raw = string | string[] | undefined

function first(v: Raw): string | undefined {
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined
}

/** A `day`, `from` or `to` param: a real day from MIN_DAY to today, else undefined. */
export function parseDay(raw: Raw, today: string): string | undefined {
  const v = first(raw)
  return v && isDay(v) && v >= MIN_DAY && v <= today ? v : undefined
}

/** Rolling ranges the pages used to offer, as days counted back from today. */
const LEGACY_DAYS: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90 }

/**
 * The page's dates from its `range`, `from` and `to` params (`from` and `to`
 * swap when given the wrong way round). `fallback` is the page's default
 * when there's no range: Month to date on most pages; `all` (no date filter)
 * where `all` is allowed.
 *
 * Bookmarks from before the four ranges keep working: 7d, 30d and 90d become
 * a Custom range of the same days (still counted back from today on every
 * visit), Daily (`day`) becomes Today or a one-day Custom range, and All
 * history becomes no date filter, or Custom from the first day with data
 * where there's no such option.
 */
export function parsePeriod(
  sp: Record<string, Raw>,
  opts: { today: string; fallback?: RangeKey | 'all'; all?: boolean },
): Period {
  const { today, fallback = 'mtd', all = false } = opts
  const range = first(sp.range)
  let from = parseDay(sp.from, today)
  let to = parseDay(sp.to, today)
  if (from && to && from > to) [from, to] = [to, from]

  switch (range) {
    case 'today':
    case 'mtd':
    case 'ytd':
      return { key: range }
    case 'custom':
      return { key: 'custom', from, to }
    case 'day': {
      const day = parseDay(sp.day, today)
      return day && day !== today ? { key: 'custom', from: day, to: day, legacy: range } : { key: 'today', legacy: range }
    }
    case '7d':
    case '30d':
    case '90d':
      return { key: 'custom', from: shiftDay(today, -(LEGACY_DAYS[range] - 1)), to: today, legacy: range }
    case 'all':
      return all ? { key: 'all', legacy: range } : { key: 'custom', to: today, sinceStart: true, legacy: range }
  }
  if (fallback === 'all') return all ? { key: 'all' } : { key: 'mtd' }
  return { key: fallback }
}

/** The four ranges' key for a period; no date filter counts as Custom (from the first day with data). */
export function rangeKeyOf(p: Pick<Period, 'key'>): RangeKey {
  return p.key === 'all' ? 'custom' : p.key
}

/**
 * The days a period covers, never past today. `firstDay` is the first day
 * with data: where All history and old "All history" links start.
 */
export function windowFor(p: Period, ctx: { today: string; firstDay?: string | null }): Window {
  const { today, firstDay } = ctx
  switch (p.key) {
    case 'today':
      return span(today, today)
    case 'mtd':
      return span(`${today.slice(0, 7)}-01`, today)
    case 'ytd':
      return span(`${today.slice(0, 4)}-01-01`, today)
    case 'all':
      return span(firstDay && firstDay < today ? firstDay : today, today)
    case 'custom': {
      const to = p.to && p.to <= today ? p.to : today
      let from = p.sinceStart ? (firstDay ?? to) : (p.from ?? shiftDay(to, -(CUSTOM_DEFAULT_DAYS - 1)))
      if (from > to) from = to
      return span(from, to)
    }
  }
}

/** The URL params that reopen a period exactly (old keys come out as their new form). */
export function periodParams(key: RangeKey | 'all', w: Pick<Window, 'from' | 'to'>): { range?: string; from?: string; to?: string } {
  if (key === 'all') return {}
  if (key === 'custom') return { range: 'custom', from: w.from, to: w.to }
  return { range: key }
}

// ─── Comparisons ──────────────────────────────────────────────────────────

export interface Comparison {
  /** `previous`: the time just before (or the same days last month); `lastYear`: the same dates a year earlier. */
  kind: 'previous' | 'lastYear'
  window: Window
  /** What it is, in full: "vs same days last month". */
  label: string
  /** Beside a % change on a small tile, where the dates are named elsewhere: "vs last month". */
  brief: string
  /** A column heading: "Last month". */
  short: string
}

/**
 * The period a range is compared with first: yesterday for Today, the same
 * days of last month for Month to date (Dec 1–8 → Nov 1–8; Mar 1–31 → all of
 * February), the same number of days just before for Custom. Year to date
 * has none: its comparison is the same days last year.
 */
export function previousWindow(key: RangeKey, w: Window): Window | null {
  if (key === 'ytd') return null
  if (key === 'mtd') {
    const from = `${shiftMonth(w.from.slice(0, 7), -1)}-01`
    const last = shiftDay(w.from, -1) // the last day of last month
    const sameDay = `${from.slice(0, 8)}${w.to.slice(8)}`
    // Nov 30 → Oct 30; Mar 31 → Feb 28. A string compare also catches "02-31".
    const to = sameDay > last || !isDay(sameDay) ? last : sameDay
    return span(from, to)
  }
  return span(shiftDay(w.from, -w.days), shiftDay(w.from, -1))
}

/** The same dates a year earlier, day for day (a range ending Feb 29 ends Feb 28). */
export function lastYearWindow(w: Pick<Window, 'from' | 'to'>): Window {
  return span(sameDayLastYear(w.from), sameDayLastYear(w.to))
}

/** Longest range that gets a "same days last year" comparison: anything longer would overlap its own last year. */
export const LAST_YEAR_MAX_DAYS = 366

/**
 * What a range is compared with: the period before it (not for Year to date), then the same dates last
 * year (not for a Custom range longer than a year, which would overlap it).
 */
export function comparisonsFor(key: RangeKey, w: Window): Comparison[] {
  const out: Comparison[] = []
  const prev = previousWindow(key, w)
  if (prev) {
    const one = w.days === 1
    const short = key === 'today' ? 'Yesterday' : key === 'mtd' ? 'Last month' : one ? 'Day before' : `Prior ${w.days} days`
    out.push({
      kind: 'previous',
      window: prev,
      label: key === 'today' ? 'vs yesterday' : key === 'mtd' ? 'vs same days last month' : one ? 'vs the day before' : `vs prior ${w.days} days`,
      brief: `vs ${short.toLowerCase()}`,
      short,
    })
  }
  if (w.days > LAST_YEAR_MAX_DAYS) return out
  out.push({
    kind: 'lastYear',
    window: lastYearWindow(w),
    label: w.days === 1 ? 'vs same day last year' : 'vs same days last year',
    brief: 'vs last year',
    short: 'Last year',
  })
  return out
}

/** Whether data that starts on `firstDay` covers all of `w`, so a comparison with it is fair. */
export function covers(firstDay: string | null | undefined, w: Pick<Window, 'from'>): boolean {
  return firstDay != null && firstDay <= w.from
}

// ─── Labels ───────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** "Dec 8" from YYYY-MM-DD. */
export function monthDay(day: string): string {
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}`
}

/**
 * "Nov 3 – Dec 2" this year; "Nov 3 – Dec 2, 2025" in another year; "Dec 1,
 * 2025 – Jan 4, 2026" across years; one date when from = to.
 */
export function datesLabel(from: string, to: string, today: string): string {
  const year = today.slice(0, 4)
  const y1 = from.slice(0, 4)
  const y2 = to.slice(0, 4)
  if (from === to) return y1 === year ? monthDay(from) : `${monthDay(from)}, ${y1}`
  if (y1 !== y2) return `${monthDay(from)}, ${y1} – ${monthDay(to)}, ${y2}`
  return y1 === year ? `${monthDay(from)} – ${monthDay(to)}` : `${monthDay(from)} – ${monthDay(to)}, ${y1}`
}

/** A compact label for the range control: "Nov 3 – Dec 2", or "Dec 1 ’25 – Jan 4 ’26" outside this year. */
export function shortDatesLabel(from: string, to: string, today: string): string {
  const year = today.slice(0, 4)
  const one = (k: string, withYear: boolean) => (withYear ? `${monthDay(k)} ’${k.slice(2, 4)}` : monthDay(k))
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year
  return from === to ? one(from, withYear) : `${one(from, withYear)} – ${one(to, withYear)}`
}

/** "Today", "Month to date", "Year to date"; for Custom its dates ("Yesterday" or "Thu, Dec 3" for one day). */
export function periodLabel(key: RangeKey | 'all', w: Pick<Window, 'from' | 'to'>, today: string): string {
  if (key === 'all') return 'All dates'
  if (key !== 'custom') return RANGES.find((r) => r.key === key)!.label
  if (w.from !== w.to) return datesLabel(w.from, w.to, today)
  if (w.from === today) return 'Today'
  if (w.from === shiftDay(today, -1)) return 'Yesterday'
  const label = `${WEEKDAYS[weekdayOf(w.from)]}, ${monthDay(w.from)}`
  return w.from.slice(0, 4) === today.slice(0, 4) ? label : `${label}, ${w.from.slice(0, 4)}`
}

/**
 * "compared with Nov 1 – Nov 8 and Dec 1 – Dec 8, 2025", naming the dates of
 * each comparison there's data for, or null when there's none.
 */
export function comparedWith(list: { window: Pick<Window, 'from' | 'to'> }[], today: string): string | null {
  if (!list.length) return null
  return `compared with ${list.map((c) => datesLabel(c.window.from, c.window.to, today)).join(' and ')}`
}

// ─── Charts ───────────────────────────────────────────────────────────────

export type Bucket = 'hour' | 'day' | 'week' | 'month'

/** Hours for a single day, then days, weeks or months as the window grows. */
export function bucketFor(days: number): Bucket {
  return days <= 1 ? 'hour' : days <= 92 ? 'day' : days <= 400 ? 'week' : 'month'
}

/**
 * A chart's bars for a range: hours for Today (or any one day), days for
 * Month to date, weeks for Year to date (days in January, while weeks would
 * be only a bar or two), and Custom by its length.
 */
export function bucketForPeriod(key: RangeKey, w: Pick<Window, 'days'>): Bucket {
  if (w.days <= 1) return 'hour'
  if (key === 'mtd') return 'day'
  if (key === 'ytd') return w.days <= 31 ? 'day' : 'week'
  return bucketFor(w.days)
}

/** The bucket a day falls in (weeks start on Monday). Hour buckets need the order's time: see seriesFor. */
export function bucketKey(day: string, bucket: Bucket): string {
  if (bucket === 'day' || bucket === 'hour') return day
  if (bucket === 'month') return day.slice(0, 7)
  const dow = (weekdayOf(day) + 6) % 7 // Monday = 0
  return shiftDay(day, -dow)
}

// ─── Typed dates (the Custom picker's Start and End boxes) ────────────────

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

function monthFromName(name: string): number | null {
  const n = name.toLowerCase().replace(/\.$/, '')
  if (n.length < 3) return null
  const i = MONTH_NAMES.findIndex((m) => m.startsWith(n))
  return i < 0 ? null : i + 1
}

/** `y` is the year as typed: two digits are this century, or the last one when that's still to come (99 → 1999). */
function build(y: string | null, m: number, d: number, today: string): string | null {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  if (y != null) {
    const n = Number(y)
    const full = y.length === 2 ? (2000 + n > Number(today.slice(0, 4)) ? 1900 + n : 2000 + n) : n
    const key = `${pad(full, 4)}-${pad(m)}-${pad(d)}`
    return isDay(key) ? key : null
  }
  // No year: this year, or last year when that date hasn't come yet (only past dates can be picked).
  const year = Number(today.slice(0, 4))
  const key = `${pad(year, 4)}-${pad(m)}-${pad(d)}`
  if (isDay(key) && key <= today) return key
  const last = `${pad(year - 1, 4)}-${pad(m)}-${pad(d)}`
  return isDay(last) ? last : null
}

/**
 * A date someone typed, as YYYY-MM-DD, or null. Takes 12/31/2026, 12/31/26,
 * 12/31, 12-31-2026, 2026-12-31, Dec 31, December 31st 2026, 31 Dec 2026,
 * "today" and "yesterday". Without a year it's this year, or last year when
 * the date is still to come. Doesn't check the date against any limit.
 */
export function parseTypedDate(text: string, today: string): string | null {
  const t = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')
  if (!t) return null
  if (t === 'today') return today
  if (t === 'yesterday') return shiftDay(today, -1)
  let m: RegExpMatchArray | null
  if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/))) return build(m[1], Number(m[2]), Number(m[3]), today)
  if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/))) return build(m[3] ?? null, Number(m[1]), Number(m[2]), today)
  if ((m = t.match(/^([a-z]+\.?) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{2}|\d{4}))?$/))) {
    const month = monthFromName(m[1])
    return month ? build(m[3] ?? null, month, Number(m[2]), today) : null
  }
  if ((m = t.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+\.?)(?: (\d{2}|\d{4}))?$/))) {
    const month = monthFromName(m[2])
    return month ? build(m[3] ?? null, month, Number(m[1]), today) : null
  }
  return null
}

/** How the Start and End boxes show a day: 12/08/2026. */
export function typedDate(day: string): string {
  return `${day.slice(5, 7)}/${day.slice(8, 10)}/${day.slice(0, 4)}`
}
