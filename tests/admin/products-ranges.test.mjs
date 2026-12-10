// The Products page's dates (getProductsWithStats): what each product sold in the dates picked, in the
// windows they're compared with, and all time, from line items in the in-memory database and a
// catalog from a stand-in Shopify. The clock is pinned to December 8, 2026, midday in New York.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T17:00:00Z') })
process.env.SHOPIFY_STORE_DOMAIN = 'products-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { getProductsWithStats } = await import('@/lib/portal/admin/catalog')
const { comparisonsFor, parsePeriod, windowFor } = await import('@/lib/portal/admin/ranges')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const today = '2026-12-08'
const product = (n, title) => ({ id: `gid://shopify/Product/${n}`, legacyResourceId: String(n), title, status: 'ACTIVE' })

let n = 0
const orders = []
const items = []
/** An order placed at `at` with one line of `units` of product `p` (null: no product id) worth `total` (`left` units not refunded). */
function sold(at, p, units, total, { left = units, cancelled = false } = {}) {
  n += 1
  const id = `gid://shopify/Order/${n}`
  orders.push({
    id: String(100_000_000 - Date.parse(at) / 60_000).padStart(12, '0'),
    shopify_id: id,
    legacy_resource_id: String(n),
    name: `#${1000 + n}`,
    cancelled_at: cancelled ? at : null,
    total_price: total,
    current_total_price: total,
    shopify_created_at: at,
    deleted_at: null,
    test: false,
    tags: [],
  })
  items.push({ id: n, order_shopify_id: id, product_shopify_id: p == null ? null : `gid://shopify/Product/${p}`, quantity: units, current_quantity: left, discounted_total: total })
}

// Product 1 (Roof Coat) and 2 (Tape) are in the catalog; product 9 was deleted from Shopify.
sold('2025-12-03T15:00:00Z', 1, 1, 30) // Dec 3, 2025: the same days last year
sold('2025-12-05T15:00:00Z', null, 2, 20) // Dec 5, 2025: a deleted product's line, re-synced without its id
sold('2026-11-02T15:00:00Z', 2, 4, 40) // Nov 2: the same days last month
sold('2026-11-09T15:00:00Z', 1, 1, 1000) // Nov 9: outside both
sold('2026-12-01T04:30:00Z', 2, 1, 7) // 11:30 PM Nov 30 in New York: last month
sold('2026-12-01T15:00:00Z', 1, 2, 200) // this month
sold('2026-12-02T15:00:00Z', 2, 10, 100, { left: 5 }) // half refunded: 5 units, $50
sold('2026-12-03T15:00:00Z', 1, 1, 999, { cancelled: true }) // cancelled: not counted
sold('2026-12-04T15:00:00Z', null, 1, 15) // a custom item on a staff order: no product id
sold('2026-12-07T15:00:00Z', 9, 3, 300) // a product no longer in the catalog
sold('2026-12-09T03:00:00Z', 2, 1, 10) // 10 PM on Dec 8 in New York: today

function world() {
  clearAdminCache()
  setup({
    tables: { shopify_orders: [...orders].sort((a, b) => a.id.localeCompare(b.id)), shopify_order_line_items: items, shopify_customers: [] },
    fetch: (url) => {
      if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
      if (!url.includes('products-test.myshopify.com')) return
      return json({ data: { products: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [product(2, 'Tape'), product(1, 'Roof Coat')] } } })
    },
  })
}

const report = async (sp) => {
  const p = parsePeriod(sp, { today })
  const w = windowFor(p, { today, firstDay: '2025-01-01' })
  const list = comparisonsFor(p.key, w)
  return { w, list, ...(await getProductsWithStats(w, list.map((c) => c.window))) }
}

test('month to date: each product’s sales in the dates, the same days last month and last year, and all time', async () => {
  world()
  const r = await report({})
  assert.deepEqual([r.w.from, r.w.to], ['2026-12-01', '2026-12-08'])
  assert.deepEqual(
    r.list.map((c) => c.kind),
    ['previous', 'lastYear'],
  )
  const [tape, coat] = [r.products.find((p) => p.title === 'Tape'), r.products.find((p) => p.title === 'Roof Coat')]
  // Tape: 5 of 10 units left on Dec 2 ($50) and 1 tonight ($10).
  assert.deepEqual(tape.stats.picked, { units: 6, sales: 60 })
  assert.deepEqual(coat.stats.picked, { units: 2, sales: 200 })
  // The deleted product (9) and the custom item count in the totals but have no row; the cancelled order isn't anywhere.
  assert.deepEqual(r.totals, { units: 12, sales: 575 })
  assert.equal(r.products.length, 2)
  // Same days last month (Nov 1–8, Nov 30's late order is outside) and last year (Dec 1–8, 2025).
  // Last year includes the line that lost its product id.
  assert.deepEqual(r.compared, [
    { units: 4, sales: 40 },
    { units: 3, sales: 50 },
  ])
  // All time, and the best seller in the dates first.
  assert.equal(coat.stats.sales, 1230)
  assert.equal(tape.stats.sales, 107)
  assert.deepEqual(
    r.products.map((p) => p.title),
    ['Roof Coat', 'Tape'],
  )
})

test('today: tonight’s late order counts, and the best seller today comes first', async () => {
  world()
  const r = await report({ range: 'today' })
  assert.deepEqual(r.totals, { units: 1, sales: 10 })
  assert.deepEqual(
    r.products.map((p) => p.title),
    ['Tape', 'Roof Coat'],
  )
  // Yesterday (Dec 7) only had the deleted product, which still counts.
  assert.deepEqual(r.compared[0], { units: 3, sales: 300 })
})
