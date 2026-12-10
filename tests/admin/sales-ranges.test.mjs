// The report numbers behind the admin's date ranges, on orders in the in-memory database: Overview's
// totals and comparisons (the same days last month, the same days last year), the Orders list's date
// filter, and the Sales reps comparisons. The clock is pinned to Tuesday, December 8, 2026, midday in
// the store's time zone (America/New_York), and days are store days, as in Shopify's reports.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

const NOW = Date.parse('2026-12-08T17:00:00Z') // 12:00 in New York
mock.timers.enable({ apis: ['Date'], now: NOW })

const { getSalesOverview, getOrdersPage } = await import('@/lib/portal/admin/sales')
const { getRepReport } = await import('@/lib/portal/admin/reps')
const { parsePeriod } = await import('@/lib/portal/admin/ranges')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

let n = 0
/** An order placed at `at` (an ISO time) worth `total`. */
function order(at, total, extra = {}) {
  n += 1
  return {
    // The list is read newest first; the fake database sorts by the last order() column (id), so ids count down.
    id: String(100_000_000 - Date.parse(at) / 60_000).padStart(12, '0'),
    shopify_id: `gid://shopify/Order/${n}`,
    legacy_resource_id: String(n),
    name: `#${1000 + n}`,
    email: `buyer${n}@example.com`,
    customer_shopify_id: null,
    customer_display_name: `Buyer ${n}`,
    financial_status: 'PAID',
    fulfillment_status: 'FULFILLED',
    cancelled_at: null,
    total_price: total,
    current_total_price: total,
    subtotal_price: total,
    total_tax: 0,
    total_discounts: 0,
    total_shipping: 0,
    total_refunded: 0,
    source_name: 'web',
    shipping_address: { provinceCode: 'FL', city: 'Tampa' },
    discount_codes: [],
    tags: [],
    shopify_created_at: at,
    deleted_at: null,
    test: false,
    ...extra,
  }
}

function world(orders) {
  clearAdminCache()
  setup({
    tables: {
      shopify_orders: orders,
      shopify_order_line_items: [],
      shopify_customers: [],
      sales_reps: [
        { id: 'r1', name: 'Mike', staff_email: null, monthly_goal: null, is_active: true },
        { id: 'r2', name: 'Amber', staff_email: null, monthly_goal: null, is_active: true },
      ],
    },
  })
}

// A year and a bit of history: from Jan 1, 2025.
const HISTORY = [
  order('2025-01-01T15:00:00Z', 5),
  order('2025-06-10T15:00:00Z', 70, { tags: ['Dealer', 'Mike'] }),
  // Same days last year (Dec 1–8, 2025), and a day just outside them.
  order('2025-12-03T15:00:00Z', 30, { tags: ['Mike'] }),
  order('2025-12-08T15:00:00Z', 20),
  order('2025-12-09T15:00:00Z', 500),
  // Same days last month (Nov 1–8, 2026), and a day just outside them.
  order('2026-11-01T15:00:00Z', 40, { tags: ['Mike'] }),
  order('2026-11-08T15:00:00Z', 60),
  order('2026-11-09T15:00:00Z', 1000),
  // 11:30 PM on Nov 30 in New York (already Dec 1 in UTC): a November order.
  order('2026-12-01T04:30:00Z', 7),
  // This month.
  order('2026-12-01T15:00:00Z', 100, { tags: ['Mike'] }),
  order('2026-12-02T15:00:00Z', 999, { cancelled_at: '2026-12-02T16:00:00Z' }),
  order('2026-12-07T15:00:00Z', 25, { tags: ['Amber'] }),
  order('2026-12-08T14:00:00Z', 50, { tags: ['Mike'] }),
  // 10 PM on Dec 8 in New York (Dec 9 in UTC): still today.
  order('2026-12-09T03:00:00Z', 10),
]

const today = '2026-12-08'
const period = (sp, opts = {}) => parsePeriod(sp, { today, ...opts })
const byKind = (compare) => Object.fromEntries(compare.map((c) => [c.kind, c]))

test('month to date: this month so far, against the same days last month and last year', async () => {
  world(HISTORY)
  const o = await getSalesOverview(period({}))
  assert.equal(o.key, 'mtd')
  assert.deepEqual(o.window, { from: '2026-12-01', to: '2026-12-08', days: 8 })
  assert.equal(o.totals.sales, 185) // 100 + 25 + 50 + 10; the cancelled order counts for nothing
  assert.equal(o.totals.orders, 4)
  const c = byKind(o.compare)
  assert.deepEqual([c.previous.window.from, c.previous.window.to], ['2026-11-01', '2026-11-08'])
  assert.equal(c.previous.totals.sales, 100) // Nov 1 and Nov 8, not Nov 9
  assert.deepEqual([c.lastYear.window.from, c.lastYear.window.to], ['2025-12-01', '2025-12-08'])
  assert.equal(c.lastYear.totals.sales, 50) // Dec 3 and Dec 8, 2025, not Dec 9
  assert.equal(o.bucket, 'day')
  assert.equal(o.series.length, 8)
})

test('today: by hour, against yesterday and the same day last year, in store time', async () => {
  world(HISTORY)
  const o = await getSalesOverview(period({ range: 'today' }))
  assert.equal(o.totals.sales, 60) // 9 AM and 10 PM New York time
  assert.equal(o.bucket, 'hour')
  assert.equal(o.series.length, 24)
  assert.equal(o.series.find((p) => p.key === '2026-12-08T22').sales, 10)
  const c = byKind(o.compare)
  assert.equal(c.previous.label, 'vs yesterday')
  assert.equal(c.previous.totals.sales, 25)
  assert.equal(c.lastYear.totals.sales, 20)
})

test('year to date: compared with the same days last year only, by week', async () => {
  world(HISTORY)
  const o = await getSalesOverview(period({ range: 'ytd' }))
  assert.deepEqual(o.window, { from: '2026-01-01', to: '2026-12-08', days: 342 })
  assert.deepEqual(
    o.compare.map((c) => c.kind),
    ['lastYear'],
  )
  assert.equal(o.compare[0].totals.sales, 5 + 70 + 30 + 20) // Jan 1 – Dec 8, 2025
  assert.equal(o.bucket, 'week')
})

test('no comparison with days the saved history doesn’t reach', async () => {
  // History from Jun 15, 2026 only (as before Shopify's older orders are copied).
  world(HISTORY.filter((o) => o.shopify_created_at >= '2026-06-15'))
  const o = await getSalesOverview(period({}))
  const c = byKind(o.compare)
  assert.equal(c.previous.totals.sales, 100)
  assert.equal(c.lastYear.totals, null)
})

test('an old 30-day bookmark shows the same 30 days, compared with the 30 before and last year', async () => {
  world(HISTORY)
  const o = await getSalesOverview(period({ range: '30d' }))
  assert.equal(o.key, 'custom')
  assert.deepEqual(o.window, { from: '2026-11-09', to: '2026-12-08', days: 30 })
  assert.equal(o.totals.sales, 1000 + 7 + 185)
  const c = byKind(o.compare)
  assert.equal(c.previous.label, 'vs prior 30 days')
  assert.deepEqual([c.previous.window.from, c.previous.window.to], ['2026-10-10', '2026-11-08'])
  assert.equal(c.previous.totals.sales, 100)
  assert.equal(c.lastYear.totals.sales, 50) // Nov 9 – Dec 8, 2025: Dec 3 and Dec 8, not Dec 9
})

test('Orders: month to date until other dates are picked; range=all lists every order', async () => {
  world(HISTORY)
  const mtd = await getOrdersPage({ period: period({}) })
  assert.equal(mtd.total, 5) // the cancelled one is listed (at $0)
  assert.equal(mtd.sum, 185)
  assert.deepEqual(mtd.window, { from: '2026-12-01', to: '2026-12-08', days: 8 })
  // The orders waiting to ship and search's See all link with range=all: every order, from the first one.
  const every = await getOrdersPage({ period: period({ range: 'all' }) })
  assert.equal(every.total, HISTORY.length)
  assert.equal(every.window.from, every.firstDay)
  assert.equal((await getOrdersPage({})).total, HISTORY.length) // no period at all
  const oneDay = await getOrdersPage({ period: period({ range: 'day', day: '2026-12-07' }) })
  assert.equal(oneDay.total, 1)
  assert.equal(oneDay.rows[0].current_total_price, 25)
})

test('Sales reps: each rep and the team against the same days last month and last year', async () => {
  world(HISTORY)
  const r = await getRepReport({ period: period({}), type: 'all', rep: 'Mike', page: 1 })
  assert.deepEqual(
    r.compare.map((c) => [c.kind, c.covered]),
    [
      ['previous', true],
      ['lastYear', true],
    ],
  )
  const mike = r.standings.find((s) => s.name === 'Mike')
  assert.equal(mike.sales, 150)
  assert.deepEqual(mike.compareSales, [40, 30])
  assert.deepEqual(r.team.compareSales, [40, 30])
  assert.equal(r.team.sales, 175)
  assert.deepEqual(
    r.rep.compare.map((x) => x?.sales),
    [40, 30],
  )
  // Year to date: last year only.
  const ytd = await getRepReport({ period: period({ range: 'ytd' }), type: 'all', rep: null, page: 1 })
  assert.deepEqual(ytd.standings.find((s) => s.name === 'Mike').compareSales, [100])
})
