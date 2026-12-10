// The dates on the admin's Leads, Warranties, Abandoned carts and Customers pages: which rows each list
// shows for the dates picked, which numbers follow the dates and which (the to-dos) count every date,
// and how abandoned checkouts are asked of Shopify. In-memory database and a stand-in Shopify; the
// clock is pinned to Tuesday, December 8, 2026, midday in New York (store time).
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { setup, json } from '../helpers.mjs'

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T17:00:00Z') })
process.env.SHOPIFY_STORE_DOMAIN = 'lists-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { getLeads } = await import('@/lib/portal/admin/leads')
const { getRegistrations, queuePosition } = await import('@/lib/portal/admin/warranty')
const { getAbandonedCheckouts, ABANDONED_PAGES } = await import('@/lib/portal/admin/catalog')
const { getCustomersPage } = await import('@/lib/portal/admin/sales')
const { parsePeriod, windowFor } = await import('@/lib/portal/admin/ranges')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')

const today = '2026-12-08'
const mtd = () => parsePeriod({}, { today })

function world(tables, fetch) {
  clearAdminCache()
  return setup({ tables, fetch })
}

const lead = (id, created_at, extra = {}) => ({ id, created_at, name: id, email: `${id}@example.com`, lead_type: 'contact', status: null, zoho_lead_id: null, ...extra })
const LEADS = [
  lead('june', '2026-06-01T15:00:00Z', { status: 'new' }),
  // 11:30 PM on Nov 30 in New York (Dec 1 in UTC): a November lead, still New.
  lead('late-nov', '2026-12-01T04:30:00Z', { lead_type: 'quote' }),
  lead('dec1', '2026-12-01T15:00:00Z', { lead_type: 'business', status: 'contacted', zoho_lead_id: 'z1' }),
  lead('dec5', '2026-12-05T15:00:00Z', { lead_type: 'quote' }),
  // 10 PM on Dec 8 in New York: today.
  lead('tonight', '2026-12-09T03:00:00Z', { status: 'spam' }),
]

test('Leads: the list and its numbers follow the dates; leads never followed up count every date', async () => {
  world({ leads: LEADS })
  const r = await getLeads({ type: 'all', status: 'open', page: 1, period: mtd() })
  assert.deepEqual([r.window.from, r.window.to, r.firstDay], ['2026-12-01', '2026-12-08', '2026-06-01'])
  // Open leads in the dates: Dec 1 (contacted) and Dec 5 (new); tonight's is spam.
  assert.deepEqual(r.rows.map((x) => x.id).sort(), ['dec1', 'dec5'])
  assert.equal(r.statusCounts.all, 3)
  assert.deepEqual(r.summary, { total: 3, untouched: 3, untouchedElsewhere: 2, quotes: 1, business: 1, inZoho: 1 })
  // Open leads from other dates (June's and late November's) aren't out of sight.
  assert.equal(r.elsewhere, 2)
  // A search that finds one lead in the dates says another matches on other dates.
  const quote = await getLeads({ type: 'quote', status: 'all', q: 'example.com', page: 1, period: mtd() })
  assert.deepEqual([quote.total, quote.elsewhere], [1, 1])
})

test('Leads: range=all is every lead from the first one, with nothing New elsewhere', async () => {
  world({ leads: LEADS })
  const r = await getLeads({ type: 'all', status: 'all', page: 1, period: parsePeriod({ range: 'all' }, { today }) })
  assert.equal(r.total, 5)
  assert.equal(r.window.from, '2026-06-01')
  assert.equal(r.summary.untouchedElsewhere, 0)
  // No period at all: every lead too.
  assert.equal((await getLeads({ type: 'all', status: 'all', page: 1 })).total, 5)
})

const reg = (id, created_at, extra = {}) => ({ id, created_at, name: id, email: `${id}@example.com`, reviews_for_marketing: null, rating: null, install_type: 'diy', status: 'submitted', ...extra })
const REGISTRATIONS = [
  // Marked for marketing in October, with no edited photos yet.
  reg('oct', '2026-10-01T15:00:00Z', { reviews_for_marketing: 'Use For Marketing/Website', status: 'approved' }),
  reg('nov30', '2026-11-30T15:00:00Z', { rating: 5, install_type: 'contractor' }),
  reg('dec2', '2026-12-02T15:00:00Z', { rating: 3, reviews_for_marketing: 'Use For Marketing/Website', status: 'approved' }),
  reg('tonight', '2026-12-09T03:00:00Z'),
]

test('Warranties, before migration 060: registrations in the dates are listed; the ones to classify count every date', async () => {
  const db = world({ warranty_registrations: REGISTRATIONS })
  delete db.functions.warranty_review_on
  const r = await getRegistrations({ queue: 'review', review: 'needs_review', install: 'all', page: 1, period: mtd() })
  assert.deepEqual(
    r.rows.map((x) => x.id),
    ['tonight'],
  )
  assert.equal(r.reviewCounts.all, 2)
  assert.equal(r.firstDay, '2026-10-01')
  // The one to classify from Nov 30 matches the same filters on another date.
  assert.equal(r.elsewhere, 1)
  const s = r.summary
  assert.deepEqual([s.received, s.total, s.notClassified, s.notClassifiedElsewhere, s.marketing], [2, 4, 2, 1, 2])
  // October's and Dec 2's need edited photos; October's is from another date.
  assert.deepEqual([s.needsEdits, s.needsEditsElsewhere], [2, 1])
  // The quality tiles stay all-time.
  assert.equal(s.avgRating, 4)
  assert.equal(s.contractorShare, 1 / 4)
})

test('Warranties under review: one still waiting shows whatever the dates, in every tab and search; Approved follows the day it was approved', async () => {
  world({
    warranty_registrations: [
      ...REGISTRATIONS,
      // Came in Nov 28, approved Dec 3: this month's approval.
      reg('late', '2026-11-28T15:00:00Z', { status: 'approved', approved_at: '2026-12-03T15:00:00Z', review_required: true }),
    ],
    warranty_review_events: [],
  })
  // Needs review: Nov 30's is waiting too, so the dates never hide it (oldest first).
  const waiting = await getRegistrations({ queue: 'review', review: 'all', install: 'all', page: 1, period: mtd() })
  assert.deepEqual(
    waiting.rows.map((x) => x.id),
    ['nov30', 'tonight'],
  )
  assert.equal(waiting.everyDate, true)
  assert.equal(waiting.elsewhere, 0)
  assert.equal(waiting.summary.waiting, 2)
  // Approved on Month to date: the two approved in December, whenever they came in; October's is elsewhere.
  const approved = await getRegistrations({ queue: 'approved', review: 'all', install: 'all', page: 1, period: mtd() })
  assert.deepEqual(
    approved.rows.map((x) => x.id),
    ['late', 'dec2'],
  )
  assert.equal(approved.everyDate, false)
  assert.equal(approved.elsewhere, 1)
  // All is every waiting one plus the rest on the dates: the tabs add up.
  const all = await getRegistrations({ queue: 'all', review: 'all', install: 'all', page: 1, period: mtd() })
  const c = all.queueCounts
  assert.deepEqual([c.review, c.approved, c.all], [2, 2, 4])
  assert.equal(c.all, c.review + c.info + c.resubmitted + c.approved + c.not_approved)
  assert.equal(all.elsewhere, 1)
  // "Came in" still counts the day they came in (Dec 2 and tonight).
  assert.equal(all.summary.received, 2)
  // A search from the default tab finds Nov 30's, still waiting, on Month to date.
  const searched = await getRegistrations({ queue: 'all', review: 'all', install: 'all', q: 'nov30', page: 1, period: mtd() })
  assert.deepEqual(
    searched.rows.map((x) => x.id),
    ['nov30'],
  )
  assert.equal(searched.elsewhere, 0)
  // The review page's arrows walk the same Approved list as the dates gave.
  assert.equal((await queuePosition('dec2', 'approved', undefined, mtd())).total, 2)
  assert.equal((await queuePosition('dec2', 'approved')).total, 3, 'no dates: every approved one')
})

/** A stand-in Shopify answering each abandoned-checkouts request with the next of `pages`. */
function shop(pages) {
  const sent = []
  world({}, (url, init) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (!url.includes('lists-test.myshopify.com')) return
    const body = JSON.parse(init.body)
    sent.push(body.variables)
    const page = pages[Math.min(sent.length - 1, pages.length - 1)]
    return json({ data: { ...(body.variables.first ? { abandonedCheckoutsCount: { count: 640 } } : {}), abandonedCheckouts: page } })
  })
  return sent
}
const checkout = (createdAt) => ({ id: createdAt, name: '#c', createdAt, abandonedCheckoutUrl: null, totalPriceSet: { shopMoney: { amount: '10.00' } }, customer: null, billingAddress: null, lineItems: { nodes: [] } })

test('Abandoned carts: Shopify is asked for the store days’ instants, and the store day decides', async () => {
  const sent = shop([
    {
      pageInfo: { hasNextPage: true, endCursor: 'c1' },
      // Tonight (Dec 8 in New York), just after midnight on Dec 1, and 11:30 PM on Nov 30: the page reaches back before the dates.
      nodes: [checkout('2026-12-09T03:00:00Z'), checkout('2026-12-01T05:30:00Z'), checkout('2026-12-01T04:30:00Z')],
    },
  ])
  const r = await getAbandonedCheckouts(windowFor(mtd(), { today }))
  assert.equal(sent.length, 1, 'no second page once one reaches back before the dates')
  assert.deepEqual(sent[0], { cursor: null, query: "created_at:>='2026-12-01T05:00:00Z' created_at:<'2026-12-09T05:00:00Z'", first: true })
  assert.deepEqual(
    r.rows.map((x) => x.createdAt),
    ['2026-12-09T03:00:00Z', '2026-12-01T05:30:00Z'],
  )
  assert.equal(r.count, 640)
  assert.equal(r.capped, false)
})

test('Abandoned carts: at most the newest pages are read, and the list says so', async () => {
  const full = { pageInfo: { hasNextPage: true, endCursor: 'next' }, nodes: Array.from({ length: 100 }, () => checkout('2026-12-05T15:00:00Z')) }
  const sent = shop([full])
  const r = await getAbandonedCheckouts(windowFor(mtd(), { today }))
  assert.equal(sent.length, ABANDONED_PAGES)
  assert.deepEqual(
    sent.slice(0, 2).map((v) => [v.cursor, v.first]),
    [
      [null, true],
      ['next', false],
    ],
  )
  assert.equal(r.rows.length, ABANDONED_PAGES * 100)
  assert.equal(r.capped, true)
  assert.equal(r.count, 640)
})

const customer = (id, shopify_created_at) => ({ id, shopify_id: `gid://shopify/Customer/${id}`, display_name: `C${id}`, number_of_orders: 0, amount_spent: null, is_dealer: false, is_commercial: false, tags: [], shopify_created_at, deleted_at: null })

test('Customers: the New tab is the customers who joined on the dates picked; the other tabs list everyone', async () => {
  world({
    shopify_customers: [
      customer(1, '2019-03-01T15:00:00Z'),
      customer(2, '2026-12-01T04:30:00Z'), // 11:30 PM Nov 30 in New York
      customer(3, '2026-12-03T15:00:00Z'),
      customer(4, '2026-12-09T03:00:00Z'), // 10 PM Dec 8 in New York
    ],
  })
  const r = await getCustomersPage({ segment: 'new', period: mtd() })
  assert.deepEqual([r.joined.from, r.joined.to, r.firstDay], ['2026-12-01', '2026-12-08', '2019-03-01'])
  assert.deepEqual(r.rows.map((c) => c.display_name).sort(), ['C3', 'C4'])
  assert.equal(r.counts.all, 4)
  assert.equal(r.counts.new, 2)
  const nov = await getCustomersPage({ segment: 'new', period: parsePeriod({ range: 'custom', from: '2026-11-30', to: '2026-11-30' }, { today }) })
  assert.deepEqual(
    nov.rows.map((c) => c.display_name),
    ['C2'],
  )
  // Without dates (the search page), New is month to date.
  assert.equal((await getCustomersPage({})).counts.new, 2)
})
