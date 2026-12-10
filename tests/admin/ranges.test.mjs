// The admin's date ranges (src/lib/portal/admin/ranges.ts): Today, Month to date, Year to date and
// Custom, what old bookmarks turn into, and what each range is compared with. Plain date maths with
// `today` passed in, so every case pins its own day: month ends, leap years and the 1st of the month.
import test from 'node:test'
import assert from 'node:assert/strict'

const {
  RANGES,
  parsePeriod,
  windowFor,
  previousWindow,
  lastYearWindow,
  comparisonsFor,
  covers,
  sameDayLastYear,
  periodParams,
  periodLabel,
  datesLabel,
  shortDatesLabel,
  comparedWith,
  bucketForPeriod,
  bucketKey,
  parseTypedDate,
  typedDate,
  parseDay,
} = await import('@/lib/portal/admin/ranges')

const win = (from, to) => ({ from, to, days: Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 })

test('every page offers exactly Today, Month to date, Year to date and Custom', () => {
  assert.deepEqual(
    RANGES.map((r) => r.label),
    ['Today', 'Month to date', 'Year to date', 'Custom'],
  )
})

test('the four ranges cover the right days', () => {
  const today = '2026-12-08'
  assert.deepEqual(windowFor({ key: 'today' }, { today }), win('2026-12-08', '2026-12-08'))
  assert.deepEqual(windowFor({ key: 'mtd' }, { today }), win('2026-12-01', '2026-12-08'))
  assert.deepEqual(windowFor({ key: 'ytd' }, { today }), win('2026-01-01', '2026-12-08'))
  assert.deepEqual(windowFor({ key: 'custom', from: '2026-11-03', to: '2026-12-02' }, { today }), win('2026-11-03', '2026-12-02'))
  // Custom without dates: the last 30 days.
  assert.deepEqual(windowFor({ key: 'custom' }, { today }), win('2026-11-09', '2026-12-08'))
  // range=all: Custom from the first day with data (or just today, with none).
  assert.deepEqual(windowFor({ key: 'custom', to: today, sinceStart: true }, { today, firstDay: '2026-06-15' }), win('2026-06-15', '2026-12-08'))
  assert.deepEqual(windowFor({ key: 'custom', to: today, sinceStart: true }, { today, firstDay: null }), win('2026-12-08', '2026-12-08'))
})

test('on the 1st, month to date is one day, and year to date on Jan 1 is one day', () => {
  assert.deepEqual(windowFor({ key: 'mtd' }, { today: '2026-12-01' }), win('2026-12-01', '2026-12-01'))
  assert.deepEqual(windowFor({ key: 'ytd' }, { today: '2027-01-01' }), win('2027-01-01', '2027-01-01'))
  assert.equal(windowFor({ key: 'mtd' }, { today: '2028-02-29' }).days, 29)
  assert.equal(windowFor({ key: 'ytd' }, { today: '2028-12-31' }).days, 366)
  assert.equal(windowFor({ key: 'ytd' }, { today: '2027-12-31' }).days, 365)
})

test('reading the URL: the four keys, Custom dates swapped and checked', () => {
  const today = '2026-12-08'
  assert.deepEqual(parsePeriod({ range: 'today' }, { today }), { key: 'today' })
  assert.deepEqual(parsePeriod({ range: 'mtd' }, { today }), { key: 'mtd' })
  assert.deepEqual(parsePeriod({ range: 'ytd' }, { today }), { key: 'ytd' })
  assert.deepEqual(parsePeriod({ range: 'custom', from: '2026-12-02', to: '2026-11-03' }, { today }), { key: 'custom', from: '2026-11-03', to: '2026-12-02' })
  // Future, impossible and ancient dates are dropped.
  assert.deepEqual(parsePeriod({ range: 'custom', from: '2026-02-31', to: '2027-01-01' }, { today }), { key: 'custom', from: undefined, to: undefined })
  assert.deepEqual(parsePeriod({ range: 'custom', from: '1999-12-31' }, { today }), { key: 'custom', from: undefined, to: undefined })
  assert.equal(parseDay(['2026-12-08', '2026-12-01'], today), '2026-12-08')
  // No range, or one nobody knows: the page's default.
  assert.deepEqual(parsePeriod({}, { today }), { key: 'mtd' })
  assert.deepEqual(parsePeriod({ range: 'bogus' }, { today, fallback: 'ytd' }), { key: 'ytd' })
})

test('old bookmarks still open: rolling days become Custom, Daily becomes Today or one day', () => {
  const today = '2026-12-08'
  const w = (sp, opts = {}) => windowFor(parsePeriod(sp, { today, ...opts }), { today, firstDay: '2026-06-15' })
  assert.deepEqual(w({ range: '7d' }), win('2026-12-02', '2026-12-08'))
  assert.deepEqual(w({ range: '30d' }), win('2026-11-09', '2026-12-08'))
  assert.deepEqual(w({ range: '90d' }), win('2026-09-10', '2026-12-08'))
  assert.equal(parsePeriod({ range: '30d' }, { today }).key, 'custom')
  assert.equal(parsePeriod({ range: '30d' }, { today }).legacy, '30d')
  // Still counted back from the day it's opened.
  assert.deepEqual(windowFor(parsePeriod({ range: '7d' }, { today: '2027-03-01' }), { today: '2027-03-01' }), win('2027-02-23', '2027-03-01'))
  // Daily on today, on no day, and on an earlier day.
  assert.deepEqual(parsePeriod({ range: 'day' }, { today }), { key: 'today', legacy: 'day' })
  assert.deepEqual(parsePeriod({ range: 'day', day: today }, { today }), { key: 'today', legacy: 'day' })
  assert.deepEqual(w({ range: 'day', day: '2026-12-03' }), win('2026-12-03', '2026-12-03'))
  // All history (and the links that need every order): Custom from the first day with data.
  assert.deepEqual(parsePeriod({ range: 'all' }, { today }), { key: 'custom', to: today, sinceStart: true, legacy: 'all' })
  assert.deepEqual(w({ range: 'all' }), win('2026-06-15', '2026-12-08'))
})

test('the AI review page’s old day counts map the same way', () => {
  // ai/page.tsx turns days=1|7|30|90 into the old range keys before reading them.
  const today = '2026-12-08'
  assert.deepEqual(windowFor(parsePeriod({ range: '90d' }, { today }), { today }), win('2026-09-10', '2026-12-08'))
})

test('a period’s URL params reopen it exactly', () => {
  assert.deepEqual(periodParams({ key: 'mtd' }, win('2026-12-01', '2026-12-08')), { range: 'mtd' })
  assert.deepEqual(periodParams({ key: 'custom' }, win('2026-11-03', '2026-12-02')), { range: 'custom', from: '2026-11-03', to: '2026-12-02' })
  // range=all stays range=all, so it still reaches today tomorrow.
  assert.deepEqual(periodParams(parsePeriod({ range: 'all' }, { today: '2026-12-08' }), win('2026-06-15', '2026-12-08')), { range: 'all' })
})

test('month to date is compared with the same days last month', () => {
  const prev = (today) => previousWindow('mtd', windowFor({ key: 'mtd' }, { today }))
  assert.deepEqual(prev('2026-12-08'), win('2026-11-01', '2026-11-08'))
  // The 1st: one day against one day.
  assert.deepEqual(prev('2026-12-01'), win('2026-11-01', '2026-11-01'))
  // January against December of the year before.
  assert.deepEqual(prev('2027-01-05'), win('2026-12-01', '2026-12-05'))
  // A longer month against a shorter one stops at its last day.
  assert.deepEqual(prev('2026-12-31'), win('2026-11-01', '2026-11-30'))
  assert.deepEqual(prev('2027-03-30'), win('2027-02-01', '2027-02-28'))
  assert.deepEqual(prev('2027-03-31'), win('2027-02-01', '2027-02-28'))
  assert.deepEqual(prev('2028-03-31'), win('2028-02-01', '2028-02-29'))
  assert.deepEqual(prev('2028-03-29'), win('2028-02-01', '2028-02-29'))
  assert.deepEqual(prev('2027-03-29'), win('2027-02-01', '2027-02-28'))
  // February against January: same days.
  assert.deepEqual(prev('2028-02-29'), win('2028-01-01', '2028-01-29'))
})

test('today is compared with yesterday, Custom with the same number of days just before', () => {
  assert.deepEqual(previousWindow('today', win('2026-12-01', '2026-12-01')), win('2026-11-30', '2026-11-30'))
  assert.deepEqual(previousWindow('today', win('2027-01-01', '2027-01-01')), win('2026-12-31', '2026-12-31'))
  assert.deepEqual(previousWindow('custom', win('2026-11-03', '2026-12-02')), win('2026-10-04', '2026-11-02'))
  assert.deepEqual(previousWindow('custom', win('2028-03-01', '2028-03-01')), win('2028-02-29', '2028-02-29'))
  // Year to date's comparison is last year, not the days before January.
  assert.equal(previousWindow('ytd', win('2026-01-01', '2026-12-08')), null)
})

test('the same period last year matches day for day, leap days included', () => {
  assert.equal(sameDayLastYear('2026-12-08'), '2025-12-08')
  assert.equal(sameDayLastYear('2028-02-29'), '2027-02-28')
  assert.equal(sameDayLastYear('2029-02-28'), '2028-02-28')
  assert.equal(sameDayLastYear('2027-01-01'), '2026-01-01')
  // Month to date early in the month: only the same few days last year.
  assert.deepEqual(lastYearWindow(win('2026-12-01', '2026-12-03')), win('2025-12-01', '2025-12-03'))
  // Year to date through a leap day.
  assert.deepEqual(lastYearWindow(win('2028-01-01', '2028-02-29')), win('2027-01-01', '2027-02-28'))
  assert.deepEqual(lastYearWindow(win('2028-01-01', '2028-03-10')), win('2027-01-01', '2027-03-10'))
  // February of a leap year to date against all of last February.
  assert.deepEqual(lastYearWindow(win('2028-02-01', '2028-02-29')), win('2027-02-01', '2027-02-28'))
  // Today on a leap day.
  assert.deepEqual(lastYearWindow(win('2028-02-29', '2028-02-29')), win('2027-02-28', '2027-02-28'))
  // Ranges across New Year.
  assert.deepEqual(lastYearWindow(win('2025-12-20', '2026-01-05')), win('2024-12-20', '2025-01-05'))
})

test('each range lists its comparisons, with labels that say which days', () => {
  const list = (key, w) => comparisonsFor(key, w).map((c) => [c.kind, c.label, c.window.from, c.window.to])
  assert.deepEqual(list('today', win('2026-12-08', '2026-12-08')), [
    ['previous', 'vs yesterday', '2026-12-07', '2026-12-07'],
    ['lastYear', 'vs same day last year', '2025-12-08', '2025-12-08'],
  ])
  assert.deepEqual(list('mtd', win('2026-12-01', '2026-12-08')), [
    ['previous', 'vs same days last month', '2026-11-01', '2026-11-08'],
    ['lastYear', 'vs same days last year', '2025-12-01', '2025-12-08'],
  ])
  assert.deepEqual(list('ytd', win('2026-01-01', '2026-12-08')), [['lastYear', 'vs same days last year', '2025-01-01', '2025-12-08']])
  assert.deepEqual(list('custom', win('2026-11-03', '2026-12-02')), [
    ['previous', 'vs prior 30 days', '2026-10-04', '2026-11-02'],
    ['lastYear', 'vs same days last year', '2025-11-03', '2025-12-02'],
  ])
  assert.deepEqual(list('custom', win('2026-12-03', '2026-12-03'))[0].slice(0, 2), ['previous', 'vs the day before'])
  // A Custom range of a year or more has no "last year" (it would share days with it); a leap year to date still does.
  assert.deepEqual(
    comparisonsFor('custom', win('2025-01-01', '2026-06-30')).map((c) => c.kind),
    ['previous'],
  )
  assert.deepEqual(
    comparisonsFor('custom', win('2025-12-08', '2026-12-08')).map((c) => c.kind),
    ['previous'],
  )
  assert.deepEqual(
    comparisonsFor('custom', win('2025-12-09', '2026-12-08')).map((c) => c.kind),
    ['previous', 'lastYear'],
  )
  assert.deepEqual(
    comparisonsFor('ytd', win('2028-01-01', '2028-12-31')).map((c) => c.kind),
    ['lastYear'],
  )
  // Tiles show a short label; the dates compared are named under the page title.
  assert.deepEqual(
    comparisonsFor('mtd', win('2026-12-01', '2026-12-08')).map((c) => c.brief),
    ['vs last month', 'vs last year'],
  )
  assert.deepEqual(
    comparisonsFor('custom', win('2026-11-03', '2026-12-02')).map((c) => c.brief),
    ['vs prior 30 days', 'vs last year'],
  )
})

test('a comparison only counts when the data reaches back to its first day', () => {
  assert.equal(covers('2026-06-15', { from: '2025-12-01' }), false)
  assert.equal(covers('2026-06-15', { from: '2026-06-15' }), true)
  assert.equal(covers(null, { from: '2026-12-01' }), false)
})

test('labels name the dates, with the year only when it isn’t this one', () => {
  const today = '2026-12-08'
  assert.equal(datesLabel('2026-11-03', '2026-12-02', today), 'Nov 3 – Dec 2')
  assert.equal(datesLabel('2025-12-01', '2025-12-08', today), 'Dec 1 – Dec 8, 2025')
  assert.equal(datesLabel('2025-12-20', '2026-01-05', today), 'Dec 20, 2025 – Jan 5, 2026')
  assert.equal(datesLabel('2025-12-08', '2025-12-08', today), 'Dec 8, 2025')
  assert.equal(shortDatesLabel('2026-11-03', '2026-12-02', today), 'Nov 3 – Dec 2')
  assert.equal(shortDatesLabel('2025-12-20', '2026-01-05', today), 'Dec 20 ’25 – Jan 5 ’26')
  assert.equal(periodLabel('mtd', win('2026-12-01', '2026-12-08'), today), 'Month to date')
  assert.equal(periodLabel('custom', win('2026-12-08', '2026-12-08'), today), 'Today')
  assert.equal(periodLabel('custom', win('2026-12-07', '2026-12-07'), today), 'Yesterday')
  assert.equal(periodLabel('custom', win('2026-12-03', '2026-12-03'), today), 'Thu, Dec 3')
  assert.equal(periodLabel('custom', win('2025-12-03', '2025-12-03'), today), 'Wed, Dec 3, 2025')
  assert.equal(
    comparedWith(comparisonsFor('mtd', win('2026-12-01', '2026-12-08')), today),
    'compared with Nov 1 – Nov 8 and Dec 1 – Dec 8, 2025',
  )
  assert.equal(comparedWith([], today), null)
})

test('charts: hours for Today, days for month to date, weeks for year to date', () => {
  assert.equal(bucketForPeriod('today', win('2026-12-08', '2026-12-08')), 'hour')
  assert.equal(bucketForPeriod('custom', win('2026-12-03', '2026-12-03')), 'hour')
  assert.equal(bucketForPeriod('mtd', win('2026-12-01', '2026-12-08')), 'day')
  // The 1st of the month is a single day: by hour.
  assert.equal(bucketForPeriod('mtd', win('2026-12-01', '2026-12-01')), 'hour')
  assert.equal(bucketForPeriod('ytd', win('2026-01-01', '2026-12-08')), 'week')
  assert.equal(bucketForPeriod('ytd', win('2027-01-01', '2027-01-20')), 'day')
  assert.equal(bucketForPeriod('ytd', win('2027-01-01', '2027-02-10')), 'week')
  assert.equal(bucketForPeriod('custom', win('2026-11-03', '2026-12-02')), 'day')
  assert.equal(bucketForPeriod('custom', win('2025-01-01', '2026-12-08')), 'month')
  // Weeks start on Monday.
  assert.equal(bucketKey('2026-12-08', 'week'), '2026-12-07')
  assert.equal(bucketKey('2026-12-06', 'week'), '2026-11-30')
})

test('typed dates: numbers, month names, no year, and the words today and yesterday', () => {
  const today = '2026-12-08'
  const cases = [
    ['12/31/2025', '2025-12-31'],
    ['12/3/26', '2026-12-03'],
    ['12-03-2026', '2026-12-03'],
    ['2026-12-03', '2026-12-03'],
    ['12/3', '2026-12-03'],
    // Not here yet this year, so last year's.
    ['12/20', '2025-12-20'],
    ['Dec 3', '2026-12-03'],
    ['december 3rd, 2025', '2025-12-03'],
    ['Sept 9', '2026-09-09'],
    ['3 Dec 2025', '2025-12-03'],
    ['today', '2026-12-08'],
    ['Yesterday', '2026-12-07'],
    ['2/29/24', '2024-02-29'],
  ]
  for (const [text, want] of cases) assert.equal(parseTypedDate(text, today), want, text)
  for (const bad of ['', 'soon', '13/1/2026', '2/30/2026', '2/29/2027', 'Ju 4', '12//3']) assert.equal(parseTypedDate(bad, today), null, bad)
  // Two-digit years: 20xx up to ten years ahead, else 19xx. A four-digit year is taken as written.
  assert.equal(parseTypedDate('12/31/99', today), '1999-12-31')
  assert.equal(parseTypedDate('1/1/26', today), '2026-01-01')
  assert.equal(parseTypedDate('1/5/27', today), '2027-01-05')
  assert.notEqual(parseTypedDate('1/1/0001', today), '2001-01-01')
  // Feb 29 typed without a year, in a year without one: last year’s, when last year had one.
  assert.equal(parseTypedDate('2/29', '2029-03-01'), '2028-02-29')
  assert.equal(typedDate('2026-12-03'), '12/03/2026')
})
