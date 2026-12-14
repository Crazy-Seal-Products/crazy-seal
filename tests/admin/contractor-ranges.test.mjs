// The dates on the admin's Contractors pages, Dealer applications and View as: which numbers follow the
// dates picked in the date bar (a contractor's spend in them, the "Ordered in these dates" count, the
// share of all sales, forms received, View as starts) and which always count everything (lifetime and
// history spend). In-memory database; the clock is pinned to Tuesday, December 8, 2026, midday in New
// York (store time), and days are store days.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup } from '../helpers.mjs'

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T17:00:00Z') })

const { getApplications, getContractorDetail, getContractorList, getViewAsLog } = await import('@/lib/portal/admin/dealers')
const { parsePeriod } = await import('@/lib/portal/admin/ranges')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const today = '2026-12-08'
const period = (sp) => parsePeriod(sp, { today })

let n = 0
/** An order placed at `at` (an ISO time) worth `total`, by Shopify customer `customer`. */
function order(at, total, customer, extra = {}) {
  n += 1
  return {
    // The list is read newest first; the fake database sorts by the last order() column (id), so ids count down.
    id: String(100_000_000 - Date.parse(at) / 60_000).padStart(12, '0'),
    shopify_id: `gid://shopify/Order/${n}`,
    legacy_resource_id: String(n),
    name: `#${1000 + n}`,
    email: `buyer${n}@example.com`,
    customer_shopify_id: customer,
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

const ACME = 'gid://shopify/Customer/1'
const OTHER = 'gid://shopify/Customer/2'

function contractor(id, name, customerIds) {
  return {
    id,
    slug: name.toLowerCase(),
    company: name,
    first_name: null,
    goes_by: null,
    last_name: null,
    email: null,
    phone: null,
    phone_alt: null,
    street: null,
    city: 'Tampa',
    state: 'FL',
    zip: null,
    segment: 'rv',
    is_listed: true,
    notes: null,
    service_states: [],
    shopify_customer_ids: customerIds,
    unlinked_customer_ids: [],
    import_key: null,
    source: 'admin',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  }
}

const customer = (shopify_id, amount_spent) => ({
  shopify_id,
  legacy_resource_id: shopify_id.split('/').pop(),
  email: null,
  first_name: 'Pat',
  last_name: shopify_id.endsWith('1') ? 'Acme' : 'Other',
  display_name: null,
  amount_spent,
  number_of_orders: 3,
  tags: [],
  is_dealer: false,
  last_order_at: null,
  shopify_created_at: '2026-01-01T00:00:00Z',
  deleted_at: null,
})

const ORDERS = [
  order('2026-06-10T15:00:00Z', 700, ACME),
  // 11:30 PM on Nov 30 in New York (Dec 1 in UTC): a November order.
  order('2026-12-01T04:30:00Z', 50, ACME),
  order('2026-12-02T15:00:00Z', 200, ACME),
  order('2026-12-03T15:00:00Z', 300, OTHER),
  // A customer who isn't a contractor: in all sales, not in contractor sales.
  order('2026-12-04T15:00:00Z', 500, null),
  // 10 PM on Dec 8 in New York: today.
  order('2026-12-09T03:00:00Z', 100, ACME),
].reverse()

function world(extra = {}) {
  clearAdminCache()
  setup({
    tables: {
      shopify_orders: ORDERS,
      shopify_order_line_items: [],
      shopify_customers: [customer(ACME, 1050), customer(OTHER, 300)],
      contractors: [contractor('00000000-0000-4000-8000-000000000001', 'Acme', [ACME]), contractor('00000000-0000-4000-8000-000000000002', 'Zed', [])],
      pro_users: [],
      warranty_registrations: [],
      contractor_members: [],
      sales_reps: [],
      staff: [],
      zip_centroids: [],
      ...extra,
    },
  })
}

test('Contractors: spend in the dates follows the date bar; lifetime and history count everything', async () => {
  world()
  const mtd = await getContractorList(period({}))
  assert.deepEqual([mtd.window.from, mtd.window.to, mtd.firstDay], ['2026-12-01', '2026-12-08', '2026-06-10'])
  const acme = mtd.contractors.find((c) => c.name === 'Acme')
  // Dec 2 and tonight; the Nov 30 order (Dec 1 in UTC) and June's are outside Month to date.
  assert.deepEqual([acme.rangeSales, acme.rangeOrders], [300, 2])
  assert.deepEqual([acme.historySales, acme.historyOrders, acme.lifetime], [1050, 4, 1050])
  assert.equal(mtd.contractors.find((c) => c.name === 'Zed').rangeOrders, 0)
  // All sales in the dates: Acme's 300, the other customer's 300 and the non-contractor's 500.
  assert.deepEqual([mtd.summary.rangeSales, mtd.summary.allRange, mtd.summary.orderedInRange], [300, 1100, 1])
  assert.equal(mtd.summary.rangeShare, 300 / 1100)

  const today_ = await getContractorList(period({ range: 'today' }))
  assert.deepEqual([today_.contractors.find((c) => c.name === 'Acme').rangeSales, today_.summary.allRange], [100, 100])

  // Custom: the last day of November is the order placed late that night in New York.
  const nov30 = await getContractorList(period({ range: 'custom', from: '2026-11-30', to: '2026-11-30' }))
  assert.deepEqual([nov30.contractors.find((c) => c.name === 'Acme').rangeSales, nov30.summary.allRange], [50, 50])

  // Year to date reaches back to June; no dates at all is Month to date.
  assert.equal((await getContractorList(period({ range: 'ytd' }))).summary.rangeSales, 1050)
  assert.equal((await getContractorList()).summary.rangeSales, 300)
})

test('A contractor’s page: their spend in the dates follows the date bar', async () => {
  world()
  const d = await getContractorDetail('00000000-0000-4000-8000-000000000001', period({ range: 'ytd' }))
  assert.deepEqual([d.contractor.rangeSales, d.contractor.rangeOrders, d.window.from], [1050, 4, '2026-01-01'])
  assert.equal(d.orders.length, 4)
})

const form = (id, created_at) => ({ id, created_at, name: id, email: null, phone: null, business_name: null, business_type: 'Roofer', website: null, location: null, how_heard: null, message: null, status: 'new', first_utm_source: null, lead_type: 'business' })

test('Dealer applications: forms received follow the dates; the list keeps every form', async () => {
  world({ leads: [form('may', '2026-05-01T15:00:00Z'), form('late-nov', '2026-12-01T04:30:00Z'), form('dec3', '2026-12-03T15:00:00Z')] })
  const r = await getApplications(period({}))
  assert.deepEqual([r.summary.inRange, r.summary.total, r.rows.length, r.firstDay], [1, 3, 3, '2026-05-01'])
  assert.equal((await getApplications(period({ range: 'ytd' }))).summary.inRange, 3)
})

test('View as: starts in the dates follow the date bar', async () => {
  const start = (id, created_at, action = 'start') => ({ id, created_at, action, admin_name: 'Sam', admin_email: 'sam@example.com', pro_user_email: 'p@example.com', pro_user_id: null })
  world({ admin_view_as_log: [start('a', '2026-10-02T15:00:00Z'), start('b', '2026-12-01T04:30:00Z'), start('c', '2026-12-05T15:00:00Z'), start('d', '2026-12-05T16:00:00Z', 'end')] })
  const mtd = await getViewAsLog(period({}))
  assert.deepEqual([mtd.inRange, mtd.firstDay, mtd.recent.length], [1, '2026-10-02', 3])
  assert.equal((await getViewAsLog(period({ range: 'ytd' }))).inRange, 3)
})
