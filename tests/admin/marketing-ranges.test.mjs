// The Marketing page's dates (getMarketingReport): which days each report covers, what it's compared
// with, and how a range that starts before visit tracking began is moved to start on its first day.
// The database's report function (admin_marketing_report, migration 020) is played in memory: every
// tracked day has 10 visits and 1 lead. The clock is pinned to December 8, 2026, midday in New York.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T17:00:00Z') })

const { getMarketingReport } = await import('@/lib/portal/admin/marketing')
const { parsePeriod } = await import('@/lib/portal/admin/ranges')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const TRACKED_FROM = '2025-11-20'
const days = (from, to) => {
  const out = []
  for (let d = from; d <= to; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(d)
  return out
}

function world(trackedFrom = TRACKED_FROM) {
  clearAdminCache()
  const calls = []
  setup({
    tables: { sessions: [{ started_at: `${trackedFrom}T15:00:00Z` }] },
    functions: {
      admin_marketing_report: ({ p_from, p_to }) => {
        calls.push([p_from, p_to])
        const tracked = days(p_from < trackedFrom ? trackedFrom : p_from, p_to).filter((d) => d >= p_from)
        return {
          tracking_since: `${trackedFrom}T15:00:00Z`,
          sources: [{ src: null, med: null, host: null, g: false, f: false, visits: 10 * tracked.length, leads: tracked.length }],
          daily: tracked.map((day) => ({ day, visits: 10 })),
          daily_leads: tracked.map((day) => ({ day, leads: 1 })),
          campaigns: [],
          landing: [],
          devices: [],
          lead_types: [{ lead_type: 'quote', leads: tracked.length }],
          lead_sales: [],
          leads_tracked: tracked.length,
          orders: { total: 0, revenue: 0, online: 0, online_revenue: 0, tagged: 0 },
          order_sources: [],
          codes: [],
          customers: { total: 0, email_subscribed: 0, sms_subscribed: 0, new_customers: 0, new_email_subscribers: 0 },
          warranty: { registrations: 0, rated: 0, avg_rating: null, ratings: [], photo_consent: 0, marketing_ready: 0 },
          marketing_ready_all: 0,
          prev: null,
        }
      },
    },
  })
  return calls
}

const today = '2026-12-08'
const byKind = (compare) => Object.fromEntries(compare.map((c) => [c.kind, c]))

test('month to date: the same days last month and last year, each its own report', async () => {
  const calls = world()
  const r = await getMarketingReport(parsePeriod({}, { today }))
  assert.equal(r.key, 'mtd')
  assert.deepEqual(r.window, { from: '2026-12-01', to: '2026-12-08', days: 8 })
  assert.equal(r.clamped, false)
  assert.equal(r.totals.visits, 80)
  const c = byKind(r.compare)
  assert.deepEqual(c.previous.totals, { visits: 80, leads: 8, leadRate: 0.1 })
  assert.deepEqual([c.lastYear.window.from, c.lastYear.window.to], ['2025-12-01', '2025-12-08'])
  assert.equal(c.lastYear.totals.visits, 80)
  assert.deepEqual(calls, [
    ['2026-12-01', '2026-12-08'],
    ['2026-11-01', '2026-11-08'],
    ['2025-12-01', '2025-12-08'],
  ])
  assert.equal(r.bucket, 'day')
})

test('today: compared with yesterday and last year; the charts show the two weeks up to it', async () => {
  const calls = world()
  const r = await getMarketingReport(parsePeriod({ range: 'today' }, { today }))
  assert.deepEqual(r.window, { from: today, to: today, days: 1 })
  assert.deepEqual(calls[1], ['2026-11-25', '2026-12-08'])
  assert.equal(r.series.length, 14)
  const c = byKind(r.compare)
  assert.equal(c.previous.totals.visits, 10)
  assert.equal(c.lastYear.totals.visits, 10) // Dec 8, 2025: tracked (from Nov 20, 2025)
})

test('a comparison before visit tracking began isn’t shown, and isn’t asked for', async () => {
  const calls = world('2026-07-06')
  const r = await getMarketingReport(parsePeriod({}, { today }))
  const c = byKind(r.compare)
  assert.equal(c.previous.totals.visits, 80)
  assert.equal(c.lastYear.totals, null)
  assert.equal(calls.length, 2)
})

test('year to date before tracking began: moved to its first day and compared by those dates', async () => {
  world('2026-07-06')
  const r = await getMarketingReport(parsePeriod({ range: 'ytd' }, { today }))
  assert.equal(r.key, 'ytd')
  assert.equal(r.clamped, true)
  assert.deepEqual(r.window, { from: '2026-07-06', to: '2026-12-08', days: 156 })
  // Compared like Custom: the 156 days before (untracked) and the same dates last year (untracked).
  assert.deepEqual(
    r.compare.map((c) => [c.kind, c.totals]),
    [
      ['previous', null],
      ['lastYear', null],
    ],
  )
  assert.equal(r.bucket, 'week')
})
