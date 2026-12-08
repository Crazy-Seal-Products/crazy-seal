// Quotes and contractor account terms: a contractor quote's link can't change it (N6 / G5), the
// business-rule settings default to how the site already worked and are enforced when changed
// (Should-fix 13), staff are emailed once per handoff, and expired invoices are closed only when
// the setting says so.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, json, mail } from '../helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'publishable'
process.env.SHOPIFY_STORE_DOMAIN = 'test-store.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'id'
process.env.SHOPIFY_CLIENT_SECRET = 'secret'

const { POST: info } = await import('@/app/api/quotes/[token]/info/route')
const { POST: refresh } = await import('@/app/api/quotes/[token]/refresh/route')
const { POST: specialist } = await import('@/app/api/quotes/[token]/specialist/route')
const { POST: checkout } = await import('@/app/api/quotes/[token]/checkout/route')
const { requestHandoff } = await import('@/lib/quotes/handoff')
const { runQuoteFollowups } = await import('@/lib/quotes/followups')
const { overrideQuotePrice, linkQuoteOrder, cancelQuote, addQuoteNote } = await import('@/lib/quotes/admin-actions')
const { listAdminQuotes } = await import('@/lib/quotes/data')
const { repSeesQuote } = await import('@/lib/quotes/types')
const { saveContractorAccount } = await import('@/lib/portal/admin/contractor-portal-actions')
const { normalizeSettings, DEFAULT_SETTINGS } = await import('@/lib/pricing/settings')
const { clearAdminCache } = await import('@/lib/portal/admin/cache')
const { resetLocalRateLimits } = await import('@/lib/security/rate-limit')

const TOKEN = 'a'.repeat(32)
const CONTRACTOR = '11111111-1111-4111-8111-111111111111'
const QUOTE = '22222222-2222-4222-8222-222222222222'
const TIER = '33333333-3333-4333-8333-333333333333'
const REP = '44444444-4444-4444-8444-444444444444'
const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString()

const quote = (extra = {}) => ({
  id: QUOTE, number: 'Q-1001', token: TOKEN, audience: 'public', source: 'builder', status: 'open', revision: 2, contractor_id: null, rep_id: null,
  name: 'Dana Lopez', email: 'dana@example.com', phone: '555-0199', inputs: {}, lines: [{ variant_id: 'v1', product_title: 'Crazy Seal', variant_title: '5 gal', quantity: 2, unit_price: 100, line_total: 200 }],
  subtotal_full: 200, discount_pct: 10, discount_total: 20, total: 180, shipping: 'free', shipping_total: 0, missing: [], handoff: null, price_override: null,
  shopify_draft_order_id: null, invoice_url: null, draft_revision: null, shopify_order_id: null, expires_at: hours(48), priced_at: hours(-24), created_at: hours(-24), ...extra,
})

function world({ quotes = [quote()], settings = {}, staff = [], shopify } = {}) {
  resetLocalRateLimits()
  clearAdminCache()
  const db = setup({
    tables: {
      quotes, quote_events: [], pricing_log: [], staff, admin_role_permissions: [], sales_reps: [{ id: REP, name: 'Riley', staff_email: 'riley@crazyseal.com', is_active: true }],
      pricing_settings: [{ id: true, offer_hours: 72, reminder_hours: 0, auto_reoffer: false, rep_max_discount_pct: 99.99, account_terms_admin_only: false, close_expired_checkouts: false, ...settings }],
      pricing_tiers: [{ id: TIER, name: 'Military 20%', audience: 'contractor', active: true }],
      contractors: [{ id: CONTRACTOR, company: 'Roadside RV Repair', first_name: 'Chase', last_name: 'Stiver', pricing_tier_id: null, rep_id: null, payment_terms: 'card' }],
      outbox: [], shopify_orders: [], contractor_projects: [], contractor_project_orders: [],
    },
    unique: { outbox: [['dedupe_key']] },
    fetch: shopify,
  })
  return db
}
const signIn = (role, id = `auth-${role}`) => {
  globalThis.__cs.db.tables.staff.push({ id: `staff-${role}`, auth_user_id: id, name: role === 'sales_rep' ? 'Riley' : 'Sam', email: role === 'sales_rep' ? 'riley@crazyseal.com' : `${role}@crazyseal.com`, role, is_active: true })
  globalThis.__cs.staffUserId = id
}
const withToken = (route, body = {}) => route(Object.assign(new Request(`https://crazyseal.com/api/quotes/${TOKEN}/x/`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body) }), {}), { params: Promise.resolve({ token: TOKEN }) })

test('whoever holds a contractor quote\'s link cannot change it, refresh it, hand it off or check it out', async () => {
  const db = world({ quotes: [quote({ audience: 'contractor', contractor_id: CONTRACTOR, expires_at: hours(-1) })] })
  const before = JSON.stringify(db.tables.quotes)
  for (const [name, route, body] of [['info', info, { phone: '8135550199', shipTo: { street: '1 Evil St', city: 'X', state: 'FL', zip: '33601' } }], ['refresh', refresh], ['specialist', specialist, { message: 'hi' }], ['checkout', checkout]]) {
    const res = await withToken(route, body)
    assert.equal(res.status, 403, name)
  }
  assert.equal(JSON.stringify(db.tables.quotes), before, 'the quote is untouched')
  assert.equal(db.tables.quote_events.length, 0)
  assert.equal(mail().length, 0)
})

test('a public quote\'s buyer can still ask for a specialist, and staff get one email for it', async () => {
  const db = world()
  const [a, b] = await Promise.all([withToken(specialist, { message: 'Can you call me?' }), withToken(specialist, { message: 'Can you call me?' })])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(db.tables.quote_events.filter((e) => e.kind === 'handoff').length, 2, 'both clicks are in the quote\'s history')
  assert.equal(mail().length, 1, 'two clicks at once send staff one email, not two')
  assert.equal(db.tables.quotes[0].handoff, 'specialist', 'with staff until staff act on it (049)')
})

test('a quote that is no longer open is not "sent to a specialist"', async () => {
  world({ quotes: [quote({ status: 'ordered' })] })
  const res = await withToken(specialist)
  assert.equal(res.status, 409)
  assert.equal(mail().length, 0)
  const asked = await requestHandoff(quote({ status: 'cancelled' }), 'terms_order', { actor: 'x' })
  assert.equal(asked.queued, false)
})

test('the three rules default to how the site already worked', () => {
  const before043 = normalizeSettings({ id: true, offer_hours: 72 })
  assert.equal(before043.has_rules, false)
  assert.equal(before043.rep_max_discount_pct, 99.99)
  assert.equal(before043.account_terms_admin_only, false)
  assert.equal(before043.close_expired_checkouts, false)
  assert.deepEqual([DEFAULT_SETTINGS.rep_max_discount_pct, DEFAULT_SETTINGS.account_terms_admin_only, DEFAULT_SETTINGS.close_expired_checkouts], [99.99, false, false])
})

test('changing a contractor\'s tier or terms is written to the change log with who did it', async () => {
  const db = world()
  signIn('staff')
  assert.deepEqual(await saveContractorAccount(CONTRACTOR, { pricingTierId: TIER, repId: REP, paymentTerms: 'terms' }), { ok: true, message: 'Saved' })
  assert.equal(db.tables.contractors[0].pricing_tier_id, TIER)
  assert.equal(db.tables.pricing_log.length, 1)
  const line = db.tables.pricing_log[0]
  assert.equal(line.subject, 'contractor')
  assert.equal(line.actor_email, 'staff@crazyseal.com')
  assert.equal(line.subject_id, CONTRACTOR)
  assert.match(line.summary, /Roadside RV Repair: pricing tier none → Military 20%; payment card → terms; sales rep none → Riley/)
  assert.deepEqual(line.changes.payment_terms, ['card', 'terms'])
  // Saving the same thing again logs nothing.
  assert.deepEqual(await saveContractorAccount(CONTRACTOR, { pricingTierId: TIER, repId: REP, paymentTerms: 'terms' }), { ok: true, message: 'No changes' })
  assert.equal(db.tables.pricing_log.length, 1)
})

test('with "Admins only" on, Staff can change the sales rep but not the tier or terms', async () => {
  const db = world({ settings: { account_terms_admin_only: true } })
  signIn('staff')
  const refused = await saveContractorAccount(CONTRACTOR, { pricingTierId: TIER, repId: '', paymentTerms: 'card' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /Only an Admin/)
  assert.equal(db.tables.contractors[0].pricing_tier_id, null)
  assert.equal((await saveContractorAccount(CONTRACTOR, { pricingTierId: '', repId: '', paymentTerms: 'terms' })).ok, false)
  assert.equal((await saveContractorAccount(CONTRACTOR, { pricingTierId: '', repId: REP, paymentTerms: 'card' })).ok, true, 'the sales rep alone is fine')
  assert.equal(db.tables.pricing_log.length, 1)

  // An Admin can.
  clearAdminCache()
  signIn('admin')
  assert.equal((await saveContractorAccount(CONTRACTOR, { pricingTierId: TIER, repId: REP, paymentTerms: 'terms' })).ok, true)
  assert.equal(db.tables.contractors[0].payment_terms, 'terms')
})

test('a sales rep cannot discount their own quote past the limit', async () => {
  const db = world({ quotes: [quote({ rep_id: REP })], settings: { rep_max_discount_pct: 25 } })
  signIn('sales_rep')
  const refused = await overrideQuotePrice(QUOTE, { discountPct: '60', freight: '', reason: 'Friend of the family' })
  assert.equal(refused.ok, false)
  assert.match(refused.error, /Sales reps can discount up to 25%/)
  assert.equal(db.tables.quotes[0].price_override, null, 'nothing was saved')
  assert.equal(db.tables.quotes[0].revision, 2)
  // Another rep's quote stays out of reach whatever the discount.
  db.tables.quotes[0].rep_id = 'someone-else'
  assert.match((await overrideQuotePrice(QUOTE, { discountPct: '5', freight: '', reason: 'x' })).error, /belongs to another rep/)
})

test('sales reps see and work the website\'s quotes no rep has yet, emailed-only or not, but not another rep\'s', async () => {
  // The rule itself.
  assert.equal(repSeesQuote({ rep_id: null, audience: 'public' }, REP), true, 'a builder quote nobody has')
  assert.equal(repSeesQuote({ rep_id: null, audience: 'public' }, null), true, 'even for a rep with no roster row')
  assert.equal(repSeesQuote({ rep_id: REP, audience: 'contractor' }, REP), true, 'their own')
  assert.equal(repSeesQuote({ rep_id: 'someone-else', audience: 'public' }, REP), false, 'another rep\'s')
  assert.equal(repSeesQuote({ rep_id: null, audience: 'contractor' }, REP), false, 'a contractor quote with no rep stays with staff')

  // An emailed-only builder quote (no handoff): a rep can add a note to it.
  const db = world({ quotes: [quote({ rep_id: null, audience: 'public', handoff: null })] })
  signIn('sales_rep')
  const form = new FormData()
  form.set('note', 'Called, left a message.')
  assert.equal((await addQuoteNote(QUOTE, null, form)).ok, true)
  assert.match(db.tables.quote_events.at(-1).summary, /Called, left a message/)
  // Once another rep has it, it's theirs.
  db.tables.quotes[0].rep_id = 'someone-else'
  assert.match((await addQuoteNote(QUOTE, null, form)).error, /belongs to another rep/)

  // The list: their own and the unassigned builder quotes, not another rep's.
  const OTHER = '66666666-6666-4666-8666-666666666666'
  db.tables.quotes.splice(0, db.tables.quotes.length,
    quote({ id: QUOTE, number: 'Q-1', rep_id: null, audience: 'public' }),
    quote({ id: OTHER, number: 'Q-2', token: 'c'.repeat(32), rep_id: 'someone-else', audience: 'public' }),
    quote({ id: '77777777-7777-4777-8777-777777777777', number: 'Q-3', token: 'd'.repeat(32), rep_id: REP, audience: 'contractor' }),
  )
  const listed = await listAdminQuotes({ status: 'all', audience: 'all', page: 1, repId: REP })
  assert.deepEqual(listed.rows.map((r) => r.number).sort(), ['Q-1', 'Q-3'])
  const everyone = await listAdminQuotes({ status: 'all', audience: 'all', page: 1 })
  assert.equal(everyone.rows.length, 3, 'staff and admins still see every quote')
})

test('expired invoices stay payable unless the setting says to close them', async () => {
  const atCheckout = () => quote({ status: 'checkout', shopify_draft_order_id: 'gid://shopify/DraftOrder/7', invoice_url: 'https://buy.crazyseal.com/invoice/7', draft_revision: 2, expires_at: hours(-3) })
  const calls = []
  const shopify = async (url, init) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (url.includes('/graphql.json')) {
      const { query } = JSON.parse(init.body)
      calls.push(/draftOrderDelete/.test(query) ? 'delete' : 'status')
      return json({ data: /draftOrderDelete/.test(query) ? { draftOrderDelete: { deletedId: 'gid://shopify/DraftOrder/7', userErrors: [] } } : { draftOrder: { id: 'gid://shopify/DraftOrder/7', name: '#D7', status: 'OPEN', order: null } } })
    }
  }
  let db = world({ quotes: [atCheckout()], shopify })
  let run = await runQuoteFollowups()
  assert.equal(run.closed, 0)
  assert.equal(db.tables.quotes[0].status, 'checkout', 'off (the default): nothing changes')
  assert.equal(db.tables.quotes[0].invoice_url, 'https://buy.crazyseal.com/invoice/7')
  assert.deepEqual(calls, [], 'and Shopify is not touched')

  db = world({ quotes: [atCheckout(), quote({ id: '55555555-5555-4555-8555-555555555555', token: 'b'.repeat(32), status: 'checkout', shopify_draft_order_id: 'gid://shopify/DraftOrder/8', invoice_url: 'x', expires_at: hours(5) })], settings: { close_expired_checkouts: true }, shopify })
  run = await runQuoteFollowups()
  assert.equal(run.closed, 1)
  assert.equal(db.tables.quotes[0].status, 'open')
  assert.equal(db.tables.quotes[0].invoice_url, null)
  assert.deepEqual(calls, ['status', 'delete'], 'the draft is checked, then deleted')
  assert.equal(db.tables.quotes[1].status, 'checkout', 'a quote whose offer is still live keeps its invoice')
  assert.match(db.tables.quote_events.at(-1).summary, /the offer ended before the invoice was paid/)
})

// ── Checkout: one Shopify draft order per quote revision ────────────────────────────────────────

/** Shopify, as far as checkout asks: a token, and draft orders that are counted. */
function draftShop({ refuse = null, slowMs = 0 } = {}) {
  const shop = { created: [], inputs: [] }
  shop.fetch = async (url, init) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (!url.includes('/graphql.json')) return
    const { query, variables } = JSON.parse(init.body)
    if (/draftOrderCreate/.test(query)) {
      if (slowMs) await new Promise((r) => setTimeout(r, slowMs))
      if (refuse) return json({ data: { draftOrderCreate: { draftOrder: null, userErrors: [{ field: null, message: refuse }] } } })
      const n = shop.created.length + 1
      shop.created.push(`gid://shopify/DraftOrder/${n}`)
      shop.inputs.push(variables.input)
      return json({ data: { draftOrderCreate: { draftOrder: { id: `gid://shopify/DraftOrder/${n}`, name: `#D${n}`, invoiceUrl: `https://buy.crazyseal.com/invoice/${n}` }, userErrors: [] } } })
    }
    return json({ data: {} })
  }
  return shop
}

test('checkout makes one draft order at the quote\'s prices, and asking again gives the same invoice', async () => {
  const shop = draftShop()
  const db = world({ shopify: shop.fetch })
  let res = await withToken(checkout)
  assert.equal(res.status, 200)
  assert.equal((await res.json()).url, 'https://buy.crazyseal.com/invoice/1')
  const saved = db.tables.quotes[0]
  assert.equal(saved.status, 'checkout')
  assert.equal(saved.shopify_draft_order_id, 'gid://shopify/DraftOrder/1')
  assert.equal(saved.draft_revision, 2)
  // The draft carries the quote and the revision whose prices it has, and those prices.
  assert.deepEqual(shop.inputs[0].customAttributes, [{ key: 'cs_quote', value: QUOTE }, { key: 'cs_quote_rev', value: '2' }])
  assert.deepEqual(shop.inputs[0].lineItems, [{ variantId: 'v1', quantity: 2, priceOverride: { amount: '100.00', currencyCode: 'USD' } }])
  assert.equal(db.tables.quote_events.filter((e) => /Checkout opened/.test(e.summary)).length, 1)

  res = await withToken(checkout)
  assert.equal(res.status, 200)
  assert.equal((await res.json()).url, 'https://buy.crazyseal.com/invoice/1')
  assert.equal(shop.created.length, 1, 'no second draft')
})

test('two clicks at once make one draft order, and both get its invoice', async () => {
  const shop = draftShop({ slowMs: 50 })
  const db = world({ shopify: shop.fetch })
  const [a, b] = await Promise.all([withToken(checkout), withToken(checkout)])
  assert.deepEqual([a.status, b.status], [200, 200])
  assert.equal((await a.json()).url, (await b.json()).url)
  assert.equal(shop.created.length, 1)
  assert.equal(db.tables.quotes[0].shopify_draft_order_id, 'gid://shopify/DraftOrder/1')
})

test('a claim left behind by a request that died can be taken over; one still being worked on cannot', async () => {
  // Claimed three minutes ago and never finished (the server stopped mid-request): free again.
  let shop = draftShop()
  let db = world({ quotes: [quote({ status: 'checkout', checkout_at: new Date(Date.now() - 3 * 60_000).toISOString() })], shopify: shop.fetch })
  assert.equal((await withToken(checkout)).status, 200)
  assert.equal(shop.created.length, 1)
  assert.ok(db.tables.quotes[0].invoice_url)

  // At checkout with no claim time at all (an older row): free.
  shop = draftShop()
  db = world({ quotes: [quote({ status: 'checkout', checkout_at: null })], shopify: shop.fetch })
  assert.equal((await withToken(checkout)).status, 200)
  assert.equal(shop.created.length, 1)

  // Claimed a moment ago by another request that is still talking to Shopify: wait, then say so.
  shop = draftShop()
  db = world({ quotes: [quote({ status: 'checkout', checkout_at: new Date().toISOString() })], shopify: shop.fetch })
  const res = await withToken(checkout)
  assert.equal(res.status, 409)
  assert.equal((await res.json()).busy, true)
  assert.equal(shop.created.length, 0, 'no draft is made over someone else\'s claim')
})

test('when Shopify refuses the draft, the quote goes to staff, the claim is given back and nobody is told it worked', async () => {
  const shop = draftShop({ refuse: 'Variant is not available' })
  const db = world({ shopify: shop.fetch })
  const quiet = console.error
  console.error = () => {}
  let res
  try {
    res = await withToken(checkout)
  } finally {
    console.error = quiet
  }
  assert.equal(res.status, 502)
  const body = await res.json()
  assert.equal(body.handedOff, true)
  assert.match(body.error, /specialist has your quote/)
  const after = db.tables.quotes[0]
  assert.equal(after.status, 'open')
  assert.equal(after.handoff, 'no_access')
  assert.equal(after.shopify_draft_order_id, null)
  assert.equal(mail().length, 1)
  assert.match(mail()[0].subject, /Checkout failed/)
  assert.match(mail()[0].html, /Variant is not available/)
})

test('a quote whose offer has ended, or that is waiting on a specialist, does not go to checkout', async () => {
  for (const [extra, message] of [[{ expires_at: hours(-1) }, /expired/], [{ handoff: 'freight' }, /freight/], [{ missing: ['phone'] }, /first/], [{ status: 'ordered' }, /ordered/]]) {
    const shop = draftShop()
    const db = world({ quotes: [quote(extra)], shopify: shop.fetch })
    const res = await withToken(checkout)
    assert.equal(res.status, 409, JSON.stringify(extra))
    assert.match((await res.json()).error, message)
    assert.equal(shop.created.length, 0)
    assert.equal(db.tables.quotes[0].shopify_draft_order_id, null)
  }
})

test('a rep-only save at the same time as an Admin\'s terms change keeps the Admin\'s terms (R12)', async () => {
  const db = world({ settings: { account_terms_admin_only: true } })
  signIn('staff')
  // The Admin's change lands after the Staff save has read the contractor, before it writes.
  let first = true
  db.hooks.after.push(({ table, op }) => {
    if (table === 'contractors' && op === 'select' && first) {
      first = false
      Object.assign(db.tables.contractors[0], { payment_terms: 'terms', pricing_tier_id: TIER })
    }
  })
  const res = await saveContractorAccount(CONTRACTOR, { pricingTierId: '', repId: REP, paymentTerms: 'card' })
  assert.equal(res.ok, true, 'the rep change is saved')
  assert.equal(db.tables.contractors[0].rep_id, REP)
  assert.equal(db.tables.contractors[0].payment_terms, 'terms', 'the Admin\'s terms are not put back to card')
  assert.equal(db.tables.contractors[0].pricing_tier_id, TIER)
  assert.deepEqual(Object.keys(db.tables.pricing_log.at(-1).changes), ['rep_id'], 'the log line is about the rep only, and so was the write')
})

test('two saves of the same field from stale pages: the second is told to refresh, not applied over the first (R12)', async () => {
  const db = world()
  signIn('admin')
  let first = true
  db.hooks.after.push(({ table, op }) => {
    if (table === 'contractors' && op === 'select' && first) {
      first = false
      Object.assign(db.tables.contractors[0], { payment_terms: 'terms' })
    }
  })
  const res = await saveContractorAccount(CONTRACTOR, { pricingTierId: '', repId: '', paymentTerms: 'terms' })
  // It read card, wanted terms; meanwhile terms was set: nothing to overwrite, but it can't tell, so it says so.
  assert.equal(res.ok, false)
  assert.match(res.error, /Refresh the page/)
  assert.equal(db.tables.pricing_log.length, 0)
})

test('a change is saved only together with its change-log line (R12)', async () => {
  const db = world()
  signIn('admin')
  // The log refuses the line (as the table's check would before migration 043 for 'contractor',
  // here for every subject): nothing is saved.
  db.functions.pricing_change = ((real) => (args, d) => real({ ...args, p_log: { ...args.p_log, subject: 'nope' } }, d))(db.functions.pricing_change)
  const quiet = console.error
  console.error = () => {}
  let res
  try {
    res = await saveContractorAccount(CONTRACTOR, { pricingTierId: TIER, repId: '', paymentTerms: 'card' })
  } finally {
    console.error = quiet
  }
  assert.equal(res.ok, false)
  assert.equal(db.tables.contractors[0].pricing_tier_id, null, 'no change without its log line')
  assert.equal(db.tables.pricing_log.length, 0)
})

// ── Review round 1, R8: quote emails that could be lost ─────────────────────────────────────────

test('an order on terms while Gmail is down: staff\'s email waits in the outbox and goes later (R8)', async () => {
  const { deliverDue } = await import('@/lib/outbox')
  const db = world({ quotes: [quote({ audience: 'contractor', contractor_id: CONTRACTOR })] })
  globalThis.__cs.mailFails = 'ETIMEDOUT'
  const quiet = console.error
  console.error = () => {}
  let asked
  try {
    asked = await requestHandoff(db.tables.quotes[0], 'terms_order', { actor: 'Chase' })
  } finally {
    console.error = quiet
  }
  assert.equal(asked.queued, true)
  assert.equal(mail().length, 0)
  const row = db.tables.outbox.find((r) => r.subject_id === QUOTE)
  assert.ok(row, 'the email is in the outbox')
  assert.equal(row.status, 'pending')
  assert.match(row.payload.subject, /Order on terms: invoice this contractor/)

  // A second click in the same half hour adds nothing; once Gmail is back, the one email goes.
  await requestHandoff(db.tables.quotes[0], 'terms_order', { actor: 'Chase' })
  assert.equal(db.tables.outbox.filter((r) => r.subject_id === QUOTE).length, 1)
  globalThis.__cs.mailFails = false
  row.next_attempt_at = new Date(Date.now() - 1000).toISOString()
  await deliverDue()
  assert.equal(mail().length, 1)
  assert.match(mail()[0].subject, /Order on terms/)
})

test('a reminder run that stops right after marking the quote still gets the reminder out (R8)', async () => {
  const { deliverDue } = await import('@/lib/outbox')
  const db = world({ quotes: [quote({ expires_at: hours(10) })], settings: { reminder_hours: 24 } })
  // The run dies the moment the quote is marked reminded (the server was stopped).
  let die = true
  db.hooks.after.push(({ table, op, query }) => {
    if (die && table === 'quotes' && op === 'update' && JSON.stringify(query.payload ?? query.values ?? {}).includes('reminder_sent_at')) {
      die = false
      throw new Error('fake: the server was stopped')
    }
  })
  await assert.rejects(runQuoteFollowups(), /server was stopped/)
  assert.ok(db.tables.quotes[0].reminder_sent_at, 'marked as reminded')
  // The next run doesn't pick it again (it is marked), but the email was queued first.
  await runQuoteFollowups()
  await deliverDue()
  assert.equal(mail().filter((m) => m.to === 'dana@example.com').length, 1, 'one reminder')
  assert.match(mail()[0].subject, /offer ends soon/)
})

// ── Review round 1, R3: an order closes a quote only when it should ─────────────────────────────

/** Shopify for draft deletion: `deleteFails` makes the delete fail (Shopify down). */
function draftDeleter({ deleteFails = false } = {}) {
  const calls = []
  const fetch = async (url, init) => {
    if (url.includes('/admin/oauth/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
    if (!url.includes('/graphql.json')) return
    const { query } = JSON.parse(init.body)
    if (/draftOrderDelete/.test(query)) {
      calls.push('delete')
      return deleteFails ? new Response('Service Unavailable', { status: 503 }) : json({ data: { draftOrderDelete: { deletedId: 'gid://shopify/DraftOrder/7', userErrors: [] } } })
    }
    calls.push('status')
    return json({ data: { draftOrder: { id: 'gid://shopify/DraftOrder/7', name: '#D7', status: 'OPEN', order: null } } })
  }
  return { calls, fetch }
}
const atCheckout = (extra = {}) => quote({ status: 'checkout', shopify_draft_order_id: 'gid://shopify/DraftOrder/7', invoice_url: 'https://buy.crazyseal.com/invoice/7', draft_revision: 2, ...extra })
const shopOrder = (extra = {}) => ({ shopify_id: 'gid://shopify/Order/9', name: '#1009', legacy_resource_id: '9', total_price: 180, shopify_created_at: hours(-1), test: false, cancelled_at: null, deleted_at: null, financial_status: 'PAID', ...extra })

test('an expired invoice whose Shopify draft could not be deleted keeps its draft, and the next run deletes it (R3)', async () => {
  let shop = draftDeleter({ deleteFails: true })
  const db = world({ quotes: [atCheckout({ expires_at: hours(-3) })], settings: { close_expired_checkouts: true }, shopify: (u, i) => shop.fetch(u, i) })
  const quiet = console.error
  console.error = () => {}
  try {
    assert.equal((await runQuoteFollowups()).closed, 0)
  } finally {
    console.error = quiet
  }
  assert.equal(db.tables.quotes[0].status, 'checkout', 'still at checkout')
  assert.equal(db.tables.quotes[0].shopify_draft_order_id, 'gid://shopify/DraftOrder/7', 'the draft is still known, so it can be tried again')
  shop = draftDeleter()
  assert.equal((await runQuoteFollowups()).closed, 1)
  assert.equal(db.tables.quotes[0].status, 'open')
  assert.equal(db.tables.quotes[0].shopify_draft_order_id, null)
  assert.deepEqual(shop.calls, ['status', 'delete'])
})

test('linking an order by hand: not a test or cancelled order, and not while the quote\'s invoice can\'t be deleted (R3)', async () => {
  let shop = draftDeleter({ deleteFails: true })
  const db = world({ quotes: [atCheckout({ project_id: 'p-1' })], shopify: (u, i) => shop.fetch(u, i) })
  db.tables.contractor_projects.push({ id: 'p-1', stage: 'quoted' })
  signIn('admin')
  db.tables.shopify_orders.push(shopOrder({ shopify_id: 'gid://shopify/Order/1', name: '#1001', legacy_resource_id: '1', test: true }), shopOrder({ shopify_id: 'gid://shopify/Order/2', name: '#1002', legacy_resource_id: '2', cancelled_at: hours(-1) }), shopOrder())
  assert.match((await linkQuoteOrder(QUOTE, '#1001')).error, /test order/)
  assert.match((await linkQuoteOrder(QUOTE, '#1002')).error, /cancelled/)
  const quiet = console.error
  console.error = () => {}
  try {
    const refused = await linkQuoteOrder(QUOTE, '#1009')
    assert.equal(refused.ok, false)
    assert.match(refused.error, /invoice/)
  } finally {
    console.error = quiet
  }
  assert.equal(db.tables.quotes[0].status, 'checkout', 'nothing linked while the old invoice can still be paid')
  assert.equal(db.tables.quotes[0].shopify_order_id, null)

  shop = draftDeleter()
  const linked = await linkQuoteOrder(QUOTE, '#1009')
  assert.equal(linked.ok, true, linked.error)
  const q = db.tables.quotes[0]
  assert.deepEqual([q.status, q.shopify_order_id, q.shopify_draft_order_id], ['ordered', 'gid://shopify/Order/9', null])
  assert.equal(db.tables.contractor_projects[0].stage, 'ordered', 'its project too')
  assert.equal(db.tables.contractor_project_orders.length, 1)
  assert.ok(db.tables.quote_events.some((e) => e.kind === 'ordered' && /Linked by hand to #1009/.test(e.summary)))
})

// ── Final check, R3: a quote lets go of its Shopify draft only once Shopify has deleted it ─────

test('repricing, a buyer\'s new details and cancelling keep the draft when Shopify can\'t delete it, and nothing changes (final check)', async () => {
  let shop = draftDeleter({ deleteFails: true })
  const db = world({ quotes: [atCheckout({ expires_at: hours(-2) })], shopify: (u, i) => shop.fetch(u, i) })
  const quiet = console.error
  console.error = () => {}
  try {
    // The buyer refreshes expired prices.
    const r = await withToken(refresh)
    assert.equal(r.status, 500)
    assert.equal((await r.json()).error, 'Couldn’t refresh prices. Try again.', 'main\'s message for this route')
    // The buyer adds a phone number (the draft carries the old details).
    db.tables.quotes[0].expires_at = hours(24)
    const i = await withToken(info, { phone: '205-555-0101' })
    assert.equal(i.status, 500)
    assert.equal((await i.json()).error, 'Couldn’t save that. Try again.', 'main\'s message for this route')
    // Staff cancel it.
    signIn('admin')
    const c = await cancelQuote(QUOTE, 'Customer went elsewhere')
    assert.equal(c.ok, false)
  } finally {
    console.error = quiet
  }
  const q = db.tables.quotes[0]
  assert.deepEqual([q.status, q.shopify_draft_order_id, q.revision, q.phone], ['checkout', 'gid://shopify/DraftOrder/7', 2, '555-0199'], 'the quote still knows its draft, and nothing else changed')

  // Shopify is back: the same changes go through, and the draft is gone from Shopify first.
  shop = draftDeleter()
  const ok = await withToken(info, { phone: '205-555-0101' })
  assert.equal(ok.status, 200)
  assert.deepEqual(shop.calls, ['status', 'delete'])
  assert.deepEqual([db.tables.quotes[0].status, db.tables.quotes[0].shopify_draft_order_id, db.tables.quotes[0].phone], ['open', null, '205-555-0101'])
})

test('cancelling a quote at checkout deletes its draft in Shopify before the quote lets go of it (final check)', async () => {
  const shop = draftDeleter()
  const db = world({ quotes: [atCheckout()], shopify: shop.fetch })
  signIn('admin')
  assert.equal((await cancelQuote(QUOTE, 'Customer went elsewhere')).ok, true)
  assert.deepEqual(shop.calls, ['status', 'delete'])
  assert.deepEqual([db.tables.quotes[0].status, db.tables.quotes[0].shopify_draft_order_id], ['cancelled', null])
})

test('a hand-off and its staff email are saved together, or neither is (final check, R8)', async () => {
  const db = world({ quotes: [quote({ audience: 'contractor', contractor_id: CONTRACTOR, rep_id: REP })] })
  // The request stops while the staff email is being put together (the rep's address is looked up).
  let stop = true
  db.hooks.before.push(({ table }) => {
    if (stop && table === 'sales_reps') throw new Error('fake: the server stopped')
  })
  await assert.rejects(requestHandoff(db.tables.quotes[0], 'terms_order', { actor: 'Chase' }))
  const handoffs = () => db.tables.quote_events.filter((e) => e.kind === 'handoff').length
  assert.equal(handoffs(), 0, 'no hand-off on record without its email')
  assert.equal(db.tables.outbox.length, 0)
  assert.equal(db.tables.quotes[0].handoff, null)
  // Sent again, both go in together.
  stop = false
  const asked = await requestHandoff(db.tables.quotes[0], 'terms_order', { actor: 'Chase' })
  assert.equal(asked.queued, true)
  assert.equal(handoffs(), 1)
  assert.equal(db.tables.outbox.length, 1)
  assert.equal(db.tables.quotes[0].handoff, 'terms', 'an order on terms (049)')
  assert.ok(db.tables.outbox[0].payload.to.includes('riley@crazyseal.com'), 'to the rep too')
  assert.match(db.tables.outbox[0].payload.subject, /Order on terms: invoice this contractor/)
})

test('when Shopify can\'t delete the draft, the quote\'s history says nothing was changed, not that checkout closed (final check)', async () => {
  const shop = draftDeleter({ deleteFails: true })
  const db = world({ quotes: [atCheckout()], shopify: shop.fetch })
  signIn('admin')
  const quiet = console.error
  console.error = () => {}
  try {
    assert.equal((await cancelQuote(QUOTE, 'Customer went elsewhere')).ok, false)
  } finally {
    console.error = quiet
  }
  const line = db.tables.quote_events.at(-1).summary
  assert.match(line, /couldn’t be deleted .*so nothing was changed \(cancelled\) and the quote keeps its invoice/)
  assert.doesNotMatch(line, /Checkout closed/)
})

// ── Quote mode, 2026-12-07: no checkout on the public site. A quote is emailed with its 72-hour
// price lock, or saved with a request for a sales rep to call. ──

test('"Speak to a sales rep" needs a phone number; "Email me my quote" doesn\'t', async () => {
  const { cleanPublicQuote, quoteLeadRow } = await import('@/lib/quotes/public')
  const inputs = { application: 'rv', installMethod: 'over-existing', rvLengthFt: 32, seamsFt: 0, color: 'White' }
  const base = { inputs, name: 'Dana Lopez', email: 'Dana@Example.com' }
  const email = cleanPublicQuote({ ...base })
  assert.ok(!('error' in email))
  assert.equal(email.rep, false)
  assert.equal(email.email, 'dana@example.com')
  assert.deepEqual(cleanPublicQuote({ ...base, rep: true }), { error: 'Add a phone number so a sales rep can call you.' })
  assert.deepEqual(cleanPublicQuote({ ...base, rep: true, phone: '555' }), { error: 'Check the phone number.' })
  const rep = cleanPublicQuote({ ...base, rep: true, phone: '813-555-0199' })
  assert.equal(rep.rep, true)
  assert.equal(cleanPublicQuote({ ...base, rep: 'yes', phone: '813-555-0199' }).rep, false, 'only a real true asks for a rep')
  assert.match(quoteLeadRow(rep, { sourcePage: '/quote/' }).message, /Wants a sales rep to call\./, 'the lead says so for staff')
  assert.doesNotMatch(quoteLeadRow(email, { sourcePage: '/quote/' }).message, /sales rep/)
})

test('a public buyer\'s email leads with the 72-hour price lock and how to order; a contractor\'s is unchanged', async () => {
  const { quoteBuyerEmail } = await import('@/lib/quotes/emails')
  const q = quote({ inputs: { application: 'rv', installMethod: 'over-existing', rvLengthFt: 32, seamsFt: 0, color: 'White', sqft: null }, priced_at: '2026-12-07T20:15:00Z', expires_at: '2026-12-10T20:15:00Z' })
  const pub = quoteBuyerEmail(q)
  assert.equal(pub.subject, 'Your Crazy Seal quote Q-1001: price locked for 72 hours')
  assert.match(pub.html, /72-hour price lock/)
  assert.match(pub.html, /Your price of \$180\.00 is locked until December 10 at 3:15 PM EST\./)
  assert.match(pub.html, /To order at this price, call your Crazy Seal sales rep/)
  assert.doesNotMatch(pub.html, /checkout/i, 'no checkout to point at')
  const contractor = quoteBuyerEmail({ ...q, audience: 'contractor', contractor_id: CONTRACTOR })
  assert.equal(contractor.subject, 'Your Crazy Seal quote Q-1001')
  assert.doesNotMatch(contractor.html, /price lock/)
  const invoiced = quoteBuyerEmail({ ...q, status: 'checkout', invoice_url: 'https://buy.crazyseal.com/invoice/1' })
  assert.equal(invoiced.subject, 'Your Crazy Seal quote Q-1001', 'an invoice staff sent is paid as before')
})

test('a public quote\'s shipping line says when it\'s added, not "at checkout"', async () => {
  const { shippingCopy } = await import('@/lib/pricing/engine')
  assert.equal(shippingCopy({ shipping: 'free', shipping_total: null }), 'Shipping calculated at checkout')
  assert.equal(shippingCopy({ shipping: 'free', shipping_total: null }, { noCheckout: true }), 'Added when you order')
  assert.equal(shippingCopy({ shipping: 'free', shipping_total: 0 }, { noCheckout: true }), 'Free shipping')
})
